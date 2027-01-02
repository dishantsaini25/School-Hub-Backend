import { IdentityClaim } from '../models/identityClaim.model.js'
import { check } from '../utils/error.util.js'
import { same } from '../utils/records.util.js'

const normalize = (email) => email.trim().toLowerCase()
const unavailable = 'Payment unavailable'

export async function fenceIdentityEmail(email) {
  try {
    return await IdentityClaim.findOneAndUpdate(
      { emailKey: normalize(email) }, { $inc: { revision: 1 }, $setOnInsert: { state: 'idle' } },
      { upsert: true, returnDocument: 'after' },
    )
  } catch (error) {
    // Concurrent first use of an email may race on the upsert. Retry the whole transaction.
    if (error.code === 11000 && error.keyPattern?.emailKey === 1) {
      error.addErrorLabel('TransientTransactionError')
    }
    throw error
  }
}

export async function requireIdentityAddress(email, ownerClaimId) {
  const claim = await fenceIdentityEmail(email)
  check(claim.state === 'idle' || same(claim.id, ownerClaimId), 409, 'Account address unavailable')
}

export async function moveIdentityAddress(previous, next) {
  const oldKey = normalize(previous)
  const newKey = normalize(next)
  if (oldKey === newKey) return
  for (const key of [oldKey, newKey].sort()) {
    if (key === newKey) await requireIdentityAddress(key)
    else await fenceIdentityEmail(key)
  }
}

export async function reserveIdentityClaim(decision, invoice, payment) {
  const claim = await fenceIdentityEmail(decision.email)
  check(claim.state === 'idle', 409, unavailable)
  await claim.set({
    state: 'reserved',
    applicationId: invoice.applicationId,
    invoiceId: invoice.id,
    paymentId: payment.id,
    associationVersion: decision.version,
    guardianParentId: decision.parentId,
    guardianIdentityRevision: decision.parentRevision,
    reservedAt: new Date(),
  }).save()
  return claim
}

export function admissionClaim(payment, invoice) {
  if (!payment.admissionClaimId) return null
  return IdentityClaim.findOne({
    _id: payment.admissionClaimId, paymentId: payment.id, invoiceId: invoice.id,
    applicationId: invoice.applicationId, associationVersion: payment.admissionAssociationVersion,
    state: { $ne: 'idle' },
  })
}

export function advanceIdentityClaim(claim, from, to, extra = {}) {
  return IdentityClaim.updateOne({ _id: claim.id, state: from }, {
    $set: { state: to, ...extra }, $inc: { revision: 1 },
  })
}

export async function completeIdentityClaim(claim) {
  const released = await IdentityClaim.updateOne({ _id: claim.id, paymentId: claim.paymentId, state: { $ne: 'idle' } }, {
    $set: { state: 'idle' },
    $inc: { revision: 1 },
    $unset: {
      applicationId: 1, invoiceId: 1, paymentId: 1, associationVersion: 1, guardianParentId: 1,
      guardianIdentityRevision: 1, reservedAt: 1, dispatchStartedAt: 1,
    },
  })
  check(released.modifiedCount === 1, 409, unavailable)
}
