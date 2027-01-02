import Razorpay from 'razorpay'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { isUtf8 } from 'node:buffer'
import { applicationConnection } from '../config/database.js'
import { env } from '../config/env.js'
import { Invoice } from '../models/invoice.model.js'
import { Application } from '../models/application.model.js'
import { Login } from '../models/login.model.js'
import { Payment } from '../models/payment.model.js'
import { WebhookEvent } from '../models/webhookEvent.model.js'
import { check } from '../utils/error.util.js'
import { active, get, one, same } from '../utils/records.util.js'
import { text } from '../validators/common.validator.js'
import { allowsAdmissionProvisioning, applicant, loadGuardianApplication, requireAdmissionGuardian } from './admission.service.js'
import { admissionClaim, advanceIdentityClaim, completeIdentityClaim, reserveIdentityClaim } from './identityClaim.service.js'
import { audit } from './audit.service.js'
import { account } from './identity.service.js'
import { linked } from './parentLink.service.js'
import { notify } from './notification.service.js'
import { runWrite } from './write.service.js'

const orderAction = { action: 'POST /payments/orders', auditMode: 'custom' }
const currency = 'INR'
const orderIdPattern = /^order_[a-zA-Z0-9]+$/
const reconciliationMessage = 'Check provider order before retry'
const bindingFields = '+admissionClaimId +admissionAssociationVersion'

async function authorizeInvoice({ actor, statusToken }, invoice, payment) {
  if (invoice.applicationId) {
    const application = await applicant(invoice.applicationId, statusToken)
    check(!application.archived, 403, 'Invalid tracking details')
    check(!payment?.payerId, 403, 'Payment unavailable')
    return
  }

  check(actor?.role === 'parent' && actor.id && actor.sid, 403, 'Payment unavailable')
  check(
    (await account(actor.id, 'parent')) &&
      (await Login.exists({ _id: actor.sid, userId: actor.id, ...active, expiresAt: { $gt: new Date() } })),
    401,
    'Session expired',
  )
  await linked(actor.id, invoice.studentId)
  if (payment) check(same(payment.payerId, actor.id), 403, 'Payment unavailable')
}

function checkoutConfig() {
  return {
    keyId: env.RAZORPAY_KEY_ID,
    keySecret: env.RAZORPAY_KEY_SECRET,
    webhookSecret: env.RAZORPAY_WEBHOOK_SECRET,
  }
}

function requireTestCredentials({ keyId, keySecret }) {
  check(keyId?.startsWith('rzp_test_') && keySecret?.trim(), 409, 'Configure test checkout')
}

function requireCheckout(config) {
  requireTestCredentials(config)
  check(config.webhookSecret?.trim(), 409, 'Configure test checkout')
}

function invoiceAmount(invoice) {
  check(Number.isSafeInteger(invoice.amountPaise) && invoice.amountPaise > 0, 400, 'Invalid invoice amount')
  return invoice.amountPaise
}

function existingReservation(payment, amount) {
  check(
    !payment.archived && payment.status === 'created' &&
      orderIdPattern.test(payment.orderId || '') && !payment.providerId && !payment.paidAt,
    409,
    reconciliationMessage,
  )
  return { paymentId: payment.id, orderId: payment.orderId, amount, reserved: false }
}

async function guardOrderGuardian(invoice) {
  check(invoice.head === 'Admission' && !invoice.studentId, 409, 'Payment unavailable')
  const decision = await requireAdmissionGuardian(await loadGuardianApplication(invoice.applicationId))
  const lock = await Application.updateOne({
    _id: invoice.applicationId, status: 'approved', ...active, guardianAssociationVersion: decision.version,
  }, { $inc: { __v: 1 } }, { timestamps: false })
  check(lock.modifiedCount === 1, 409, 'Payment unavailable')
  return decision
}

function claimMatches(claim, decision) {
  return claim && claim.associationVersion === decision.version &&
    (decision.mode === 'new' ? !claim.guardianParentId :
      same(claim.guardianParentId, decision.parentId) && claim.guardianIdentityRevision === decision.parentRevision)
}

function requireOrderProvisioning(guardianMode) {
  if (guardianMode) check(allowsAdmissionProvisioning(guardianMode), 409, 'Payment unavailable')
}

async function reserveOrder(input, config, existingOnly = false) {
  const outcome = await runWrite(input, orderAction, async (attempt) => {
    const invoice = await get(Invoice, attempt.body.invoiceId)
    const payment = await Payment.findOne({ invoiceId: invoice.id }).select(bindingFields)
    await authorizeInvoice(attempt, invoice, payment)
    check(!invoice.paid, 409, 'Already paid')
    const amount = invoiceAmount(invoice)
    const guardian = invoice.applicationId && await guardOrderGuardian(invoice)
    const guardianMode = guardian ? guardian.mode : undefined
    requireOrderProvisioning(guardianMode)
    requireCheckout(config)

    if (payment) {
      check(attempt.body.checkoutIntent !== 'new-only', 409, reconciliationMessage)
      if (guardian) {
        const claim = await admissionClaim(payment, invoice)
        check(claimMatches(claim, guardian) && claim.state === 'order-created', 409, 'Payment unavailable')
      }
      return { ...existingReservation(payment, amount), guardianMode }
    }
    check(!existingOnly, 409, reconciliationMessage)
    const reserved = await Payment.create({
      invoiceId: invoice.id,
      payerId: invoice.applicationId ? undefined : attempt.actor.id,
      status: 'creating',
    })
    if (!guardian) return { paymentId: reserved.id, amount, reserved: true }
    const claim = await reserveIdentityClaim(guardian, invoice, reserved)
    await reserved.set({ admissionClaimId: claim.id, admissionAssociationVersion: guardian.version }).save()
    return { paymentId: reserved.id, amount, reserved: true, claimId: claim.id, guardianMode }
  })
  return outcome.data
}

function orderResponse(reservation, keyId) {
  return {
    paymentId: reservation.paymentId,
    orderId: reservation.orderId,
    keyId,
    amount: reservation.amount,
    currency,
  }
}

async function requestProviderOrder(config, reservation) {
  let order
  try {
    const client = new Razorpay({ key_id: config.keyId, key_secret: config.keySecret })
    order = await client.orders.create({
      amount: reservation.amount,
      currency,
      receipt: reservation.paymentId,
    })
  } catch {
    // The provider may already have created the order. Retain the reservation for reconciliation.
    check(false, 500, 'Order creation unavailable')
  }
  check(
    typeof order?.id === 'string' && orderIdPattern.test(order.id) &&
      order.amount === reservation.amount && order.currency === currency &&
      order.receipt === reservation.paymentId && order.status === 'created',
    500,
    'Order creation unavailable',
  )
  return order.id
}

async function finalizeOrder(input, reservation, orderId) {
  const outcome = await runWrite(input, orderAction, async (attempt) => {
    const payment = check(await Payment.findOne({ _id: reservation.paymentId, ...active }).select(bindingFields),
      409, reconciliationMessage)
    const invoice = await get(Invoice, payment.invoiceId)
    if (!reservation.claimId) await authorizeInvoice(attempt, invoice, payment)
    check(
      same(invoice.id, attempt.body.invoiceId) && !invoice.paid &&
        invoiceAmount(invoice) === reservation.amount &&
        payment.status === 'creating' && !payment.orderId && !payment.providerId && !payment.paidAt,
      409,
      reconciliationMessage,
    )
    await payment.set({ orderId, status: 'created' }).save()
    await audit(attempt.actor, 'order.created', payment.id)
    let launchable = true
    if (reservation.claimId) {
      const claim = await admissionClaim(payment, invoice)
      check(same(claim?.id, reservation.claimId), 409, reconciliationMessage)
      const updated = await advanceIdentityClaim(claim, 'dispatching', 'order-created')
      check(updated.modifiedCount === 1, 409, reconciliationMessage)
      try {
        await authorizeInvoice(attempt, invoice, payment)
        launchable = claimMatches(claim, await guardOrderGuardian(invoice))
      } catch (error) {
        if (![403, 409].includes(error.http)) throw error
        launchable = false
      }
    }
    return { paymentId: payment.id, orderId: payment.orderId, amount: invoice.amountPaise, launchable }
  })
  return outcome.data
}

async function markDispatch(input, reservation) {
  if (!reservation.claimId) return
  const outcome = await runWrite(input, orderAction, async () => {
    const payment = check(await Payment.findById(reservation.paymentId).select(bindingFields), 409, reconciliationMessage)
    const invoice = await get(Invoice, payment.invoiceId)
    const claim = await admissionClaim(payment, invoice)
    check(same(claim?.id, reservation.claimId) && claim.state === 'reserved', 409, 'Payment unavailable')
    let launchable = false
    try {
      launchable = claimMatches(claim, await guardOrderGuardian(invoice))
    } catch (error) {
      if (error.http !== 409) throw error
    }
    // A provisioning outage does not invalidate the reserved identity or payment.
    requireOrderProvisioning(reservation.guardianMode)
    if (!launchable) {
      const removed = await Payment.deleteOne({
        _id: payment.id, admissionClaimId: claim.id, status: 'creating', orderId: null, providerId: null,
      })
      check(removed.deletedCount === 1, 409, reconciliationMessage)
      await completeIdentityClaim(claim)
      await audit(input.actor, 'order.reservation.released', payment.id, 'Eligibility changed before dispatch')
      return false
    }
    const updated = await advanceIdentityClaim(claim, 'reserved', 'dispatching', { dispatchStartedAt: new Date() })
    check(updated.modifiedCount === 1, 409, reconciliationMessage)
    return true
  })
  check(outcome.data, 409, 'Payment unavailable')
}

export async function createPaymentOrder(input) {
  const config = checkoutConfig()
  let reservation
  try {
    reservation = await reserveOrder(input, config)
  } catch (error) {
    // A competing unique invoice reservation can commit before this attempt inserts.
    // Re-read in a fresh authorized transaction; never initiate another provider order.
    if (error.code === 11000 && ['applicationId', 'guardianParentId'].some((key) => error.keyPattern?.[key] === 1))
      check(false, 409, 'Payment unavailable')
    if (error.code !== 11000 || error.keyPattern?.invoiceId !== 1) throw error
    reservation = await reserveOrder(input, config, true)
  }
  if (!reservation.reserved) {
    requireOrderProvisioning(reservation.guardianMode)
    return orderResponse(reservation, config.keyId)
  }

  await markDispatch(input, reservation)
  requireOrderProvisioning(reservation.guardianMode)
  let orderId
  try {
    orderId = await requestProviderOrder(config, reservation)
  } catch (error) {
    if (reservation.claimId) {
      // A crash or write failure also leaves dispatching held for reconciliation.
      await advanceIdentityClaim({ id: reservation.claimId }, 'dispatching', 'unknown').catch(() => {})
    }
    throw error
  }
  const confirmed = await finalizeOrder(input, reservation, orderId)
  check(confirmed.launchable, 409, 'Payment unavailable')
  requireOrderProvisioning(reservation.guardianMode)
  return orderResponse(confirmed, config.keyId)
}

const verifyAction = { action: 'POST /payments/verify', auditMode: 'custom' }
const webhookAction = { action: 'POST /payments/webhook', auditMode: 'custom' }
const paymentIdPattern = /^pay_[a-zA-Z0-9]+$/
const providerStatuses = ['created', 'authorized', 'captured', 'refunded', 'failed']
const conflictingPayment = 'Reconcile conflicting payment'

export const paymentVerificationProvider = {
  async fetchPayment(providerId) {
    const config = checkoutConfig()
    requireTestCredentials(config)
    try {
      const client = new Razorpay({ key_id: config.keyId, key_secret: config.keySecret })
      return await client.payments.fetch(providerId)
    } catch {
      check(false, 500, 'Payment verification unavailable')
    }
  },
}

function verifySignature(key, orderId, providerId, signature) {
  check(typeof signature === 'string' && /^[\da-f]{64}$/i.test(signature), 400, 'Invalid signature')
  const expected = createHmac('sha256', key).update(orderId + '|' + providerId).digest()
  check(timingSafeEqual(expected, Buffer.from(signature, 'hex')), 400, 'Invalid signature')
}

function checkStoredPayment(payment, invoice) {
  check(orderIdPattern.test(payment.orderId || ''), 409, conflictingPayment)
  const unpaid = payment.status === 'created' && !invoice.paid && !payment.providerId && !payment.paidAt
  const paid = payment.status === 'paid' && invoice.paid &&
    paymentIdPattern.test(payment.providerId || '') && payment.paidAt instanceof Date &&
    Number.isFinite(payment.paidAt.getTime())
  check(unpaid || paid, 409, conflictingPayment)
}

function checkProof(payment, invoice, proof) {
  check(
    same(proof.paymentId, payment.id) && same(proof.invoiceId, invoice.id) &&
      proof.orderId === payment.orderId && paymentIdPattern.test(proof.providerId || '') &&
      proof.amount === invoiceAmount(invoice) && proof.currency === currency &&
      providerStatuses.includes(proof.status) &&
      proof.captured === (proof.status === 'captured'),
    400,
    'Capture mismatch',
  )
}

async function reconcileWebhookEvent(eventId, paymentId) {
  if (!eventId) return
  const event = await WebhookEvent.findOne({ eventId })
  if (event) {
    check(same(event.paymentId, paymentId), 409, 'Conflicting webhook event')
  } else {
    await WebhookEvent.create({ eventId, paymentId })
  }
}

// Both the signed webhook and the callback can supply independently
// verified proof and a service-local authorization check to this transaction.
async function applyVerifiedPaymentProof(input, proof, authorizeCapture, action = verifyAction) {
  const capture = () => runWrite(input, action, async (attempt) => {
    const payment = check(await Payment.findOne({ _id: proof.paymentId, ...active }).select(bindingFields),
      404, 'Record unavailable')
    const invoice = await get(Invoice, payment.invoiceId)
    await authorizeCapture(attempt, invoice, payment)
    checkStoredPayment(payment, invoice)
    checkProof(payment, invoice, proof)

    if (proof.status !== 'captured') {
      check(payment.status === 'created', 409, conflictingPayment)
      return { paymentId: payment.id, status: 'pending' }
    }

    if (payment.status === 'paid') {
      check(payment.providerId === proof.providerId, 409, conflictingPayment)
    } else {
      // Concurrent attempts write the same payment and invoice. A retried
      // transaction re-reads both and takes the idempotent paid branch.
      await payment.set({ providerId: proof.providerId, status: 'paid', paidAt: new Date() }).save()
      await invoice.set({ paid: true }).save()
      await audit(null, 'invoice.paid', invoice.id)
      if (payment.payerId) await notify(payment.payerId, 'Payment received')
    }
    // A new event can arrive after callback capture or an earlier webhook.
    // Reconcile it even when the payment was already paid.
    await reconcileWebhookEvent(proof.eventId, payment.id)
    return { paymentId: payment.id, status: 'paid', claimId: payment.admissionClaimId }
  })
  let result
  try {
    result = (await capture()).data
  } catch (error) {
    // A competing event insert can commit before this attempt. Re-run the
    // transaction with exact proof and ownership checks to reconcile that ID.
    if (!proof.eventId || error.code !== 11000 ||
      !(error.keyPattern?.eventId === 1 || error.keyValue?.eventId === proof.eventId)) throw error
    result = (await capture()).data
  }
  const { paymentId, status, claimId } = result
  if (claimId) {
    // Financial capture is already committed. A stale or unavailable claim record
    // must never turn valid confirmation into a failure.
    await advanceIdentityClaim({ id: claimId }, 'order-created', 'captured').catch(() => {})
  }
  return { paymentId, status }
}

export async function verifyPayment(input) {
  const { razorpay_order_id: orderId, razorpay_payment_id: providerId, razorpay_signature: signature } = input.body
  const payment = await one(Payment, { orderId })
  const invoice = await get(Invoice, payment.invoiceId)
  await authorizeInvoice(input, invoice, payment)
  checkStoredPayment(payment, invoice)
  invoiceAmount(invoice)
  const config = checkoutConfig()
  requireTestCredentials(config)
  verifySignature(config.keySecret, payment.orderId, providerId, signature)
  if (payment.status === 'paid') check(payment.providerId === providerId, 409, conflictingPayment)

  let entity
  try {
    entity = await paymentVerificationProvider.fetchPayment(providerId)
  } catch {
    check(false, 500, 'Payment verification unavailable')
  }
  check(entity?.id === providerId, 400, 'Capture mismatch')
  const proof = Object.freeze({
    paymentId: payment.id,
    invoiceId: invoice.id,
    providerId: entity.id,
    orderId: entity.order_id,
    amount: entity.amount,
    currency: entity.currency,
    status: entity.status,
    captured: entity.captured,
  })
  checkProof(payment, invoice, proof)
  return applyVerifiedPaymentProof(input, proof, authorizeInvoice)
}

function verifyWebhookSignature(body, signature) {
  const key = env.RAZORPAY_WEBHOOK_SECRET
  check(
    typeof key === 'string' && key.trim() &&
      typeof signature === 'string' && /^[\da-f]{64}$/i.test(signature),
    400,
    'Invalid signature',
  )
  const expected = createHmac('sha256', key).update(body).digest()
  check(timingSafeEqual(expected, Buffer.from(signature, 'hex')), 400, 'Invalid signature')
}

export async function handlePaymentWebhook(input) {
  const { body, signature, eventId } = input
  check(Buffer.isBuffer(body) && body.length > 0, 400, 'Invalid webhook body')
  verifyWebhookSignature(body, signature)
  // Razorpay must deliver test-mode events using the configured test webhook secret.
  // The local API key prefix alone cannot establish the incoming event's mode.
  requireTestCredentials(checkoutConfig())
  check(isUtf8(body), 400, 'Invalid webhook body')
  let event
  try {
    event = JSON.parse(body.toString('utf8'))
  } catch {
    check(false, 400, 'Invalid webhook body')
  }
  check(
    event && typeof event === 'object' && !Array.isArray(event) &&
      typeof event.event === 'string' && event.event.trim(),
    400,
    'Invalid webhook body',
  )
  if (event.event !== 'payment.captured') return null

  const verifiedEventId = text.parse(eventId)
  const entity = event.payload?.payment?.entity
  check(
    typeof entity?.id === 'string' && paymentIdPattern.test(entity.id) &&
      typeof entity.order_id === 'string' && orderIdPattern.test(entity.order_id) &&
      Number.isSafeInteger(entity.amount) && entity.amount > 0 &&
      entity.currency === currency && entity.status === 'captured' && entity.captured === true,
    400,
    'Capture mismatch',
  )
  const payment = await one(Payment, { orderId: entity.order_id })
  const proof = Object.freeze({
    paymentId: payment.id,
    invoiceId: String(payment.invoiceId),
    providerId: entity.id,
    orderId: entity.order_id,
    amount: entity.amount,
    currency: entity.currency,
    status: entity.status,
    captured: entity.captured,
    eventId: verifiedEventId,
  })
  // The verified raw signature supplies webhook authority; no bearer context
  // is needed. The shared transaction still checks the local payment and proof.
  return applyVerifiedPaymentProof(input, proof, () => {}, webhookAction)
}

export async function readPaymentReceipt(input) {
  const payment = await get(Payment, input.key)
  const invoice = await get(Invoice, payment.invoiceId)
  await authorizeInvoice(input, invoice, payment)
  check(
    payment.status === 'paid' || (!invoice.paid && !payment.providerId && !payment.paidAt),
    409,
    conflictingPayment,
  )
  check(payment.status === 'paid', 409, 'Awaiting capture')
  checkStoredPayment(payment, invoice)
  return {
    receiptNo: 'TEST-' + payment.id,
    amountPaise: invoiceAmount(invoice),
    paidAt: payment.paidAt,
    currency,
  }
}

function recoveryState(invoice, payment) {
  check(typeof invoice.paid === 'boolean' && Number.isSafeInteger(invoice.amountPaise) &&
    invoice.amountPaise > 0, 409, conflictingPayment)
  if (!payment) {
    check(!invoice.paid, 409, conflictingPayment)
    return 'none'
  }

  check(payment.archived === false, 409, conflictingPayment)
  const noCapture = payment.providerId == null && payment.paidAt == null
  if (payment.status === 'creating') {
    check(!invoice.paid && payment.orderId == null && noCapture, 409, conflictingPayment)
  } else {
    check(typeof payment.orderId === 'string' &&
      (payment.status === 'created' ? noCapture : typeof payment.providerId === 'string'), 409, conflictingPayment)
    checkStoredPayment(payment, invoice)
  }
  return payment.status
}

export function readPaymentStatus(input) {
  // Keep the invoice, its unique payment, and record authorization on one
  // snapshot so a concurrent capture cannot mix pre- and post-commit values.
  return applicationConnection.transaction(async () => {
    const unavailable = 'Payment unavailable'
    const invoice = check(await Invoice.findOne({ _id: input.key, ...active }).lean(), 404, unavailable)
    const payment = await Payment.findOne({ invoiceId: invoice._id }).lean()
    try {
      await authorizeInvoice(input, invoice, payment)
    } catch (error) {
      if (error.http === 403) check(false, 404, unavailable)
      throw error
    }
    return {
      invoiceId: String(invoice._id),
      amountPaise: invoice.amountPaise,
      currency,
      state: recoveryState(invoice, payment),
      paymentId: payment ? String(payment._id) : null,
    }
  }, { readPreference: 'primary', readConcern: { level: 'snapshot' } })
}
