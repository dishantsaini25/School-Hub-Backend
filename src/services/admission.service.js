import { check } from '../utils/error.util.js'
import { today } from '../utils/date.util.js'
import { discover } from './resourceDiscovery.service.js'
import { active, get, same, one } from '../utils/records.util.js'
import { makeUser } from './identity.service.js'
import { current, guardAcademicParents, seat } from './academicScope.service.js'
import { runWrite } from './write.service.js'
import { audit } from './audit.service.js'
import { timingSafeEqual } from 'node:crypto'
import { digest } from '../utils/crypto.util.js'
import { Class } from '../models/class.model.js'
import { Enrollment } from '../models/enrollment.model.js'
import { Section } from '../models/section.model.js'
import { ParentLink } from '../models/parentLink.model.js'
import { Application } from '../models/application.model.js'
import { FeeStructure } from '../models/feeStructure.model.js'
import { Invoice } from '../models/invoice.model.js'
import { Payment } from '../models/payment.model.js'
import { User } from '../models/user.model.js'
import { invitationMode } from '../config/env.js'
import { guardIdentityReference, provisionPendingAccount } from './accountProvisioning.service.js'
import { emailDeliveryReady } from './emailOutbox.service.js'
import { admissionClaim, completeIdentityClaim, fenceIdentityEmail, requireIdentityAddress } from './identityClaim.service.js'

const creationAction = 'POST /public/applications'
const guardianAction = 'PUT /admin/applications/:id/guardian-association'
const guardianFields = '+guardianAssociation +guardianNewAuthorization +guardianLegacyPaymentId'
const guardianValidity = 24 * 60 * 60 * 1000
const paymentUnavailable = 'Payment unavailable'

function admissionProvisioning() {
  if (!invitationMode()) return 'legacy'
  return emailDeliveryReady() ? 'invite' : 'unavailable'
}

export function allowsAdmissionProvisioning(guardianMode) {
  const provisioning = admissionProvisioning()
  return provisioning === 'invite' || (provisioning === 'legacy' && guardianMode === 'new')
}

function guardianDecision(application) {
  const existing = application.guardianAssociation
  const verification = existing ?? application.guardianNewAuthorization
  const version = application.guardianAssociationVersion ?? 0
  if (!verification) return null
  return {
    mode: existing ? 'existing' : 'new', version,
    ...(existing && { parentId: String(existing.parentId) }),
    verifiedAt: verification.verifiedAt,
    validUntil: verification.validUntil,
  }
}

export function loadGuardianApplication(id) {
  return Application.findOne({ _id: id, ...active }).select(guardianFields)
}

export async function requireAdmissionGuardian(application) {
  const decision = application && guardianDecision(application)
  check(application?.status === 'approved' && decision && +decision.validUntil > Date.now(), 409, paymentUnavailable)
  if (decision.mode === 'existing') {
    const parent = await guardIdentityReference({
      userId: decision.parentId, role: 'parent',
      expectedIdentityRevision: application.guardianAssociation.parentIdentityRevision,
    })
    check(parent, 409, paymentUnavailable)
    return { ...decision, email: parent.email, parentRevision: parent.identityRevision }
  }
  check(!(await User.exists({ email: application.email })), 409, paymentUnavailable)
  return { ...decision, email: application.email }
}

function verifyApplicant(application, tokenHash) {
  const expected = Buffer.from(application?.tokenHash ?? '', 'hex')
  const actual = Buffer.from(tokenHash, 'hex')
  check(
    application && expected.length === actual.length && timingSafeEqual(expected, actual),
    403,
    'Invalid tracking details',
  )
  return application
}

// Public tracking requires the secret as well as the application ID. Only its digest is stored.
export async function applicant(key, statusToken) {
  check(statusToken, 403, 'Invalid tracking details')
  return verifyApplicant(await Application.findById(key).select('+tokenHash'), digest(statusToken))
}

export function listPublicClasses() {
  return Class.find(active).select('name')
}

function replayApplication(application, tokenHash, body) {
  verifyApplicant(application, tokenHash)
  check(
    application.studentName === body.studentName && application.guardianName === body.guardianName &&
      application.email === body.email && same(application.classId, body.classId),
    409,
    'Submission details do not match',
  )
  return { created: false, applicationId: application.id }
}

export async function createApplication(input) {
  const { actor, body, submissionKey, statusToken } = input
  const submissionKeyHash = digest(submissionKey)
  const tokenHash = digest(statusToken)
  const bySubmissionKey = () => Application.findOne({ submissionKeyHash })
    .select('studentName guardianName email classId +tokenHash')
  try {
    return await runWrite(input, { action: creationAction, auditMode: 'custom' }, async () => {
      const existing = await bySubmissionKey()
      if (existing) return replayApplication(existing, tokenHash, body)

      await get(Class, body.classId)
      const currentSession = await current()
      const session = await guardAcademicParents(currentSession._id, body.classId)
      check(session.isCurrent, 409, 'Academic session changed')
      const application = await Application.create({
        ...body,
        submissionKeyHash,
        tokenHash,
        sessionId: session.id,
        status: 'submitted',
      })
      await audit(actor, creationAction, application.id)
      return { created: true, applicationId: application.id }
    })
  } catch (error) {
    if (error.code !== 11000 || error.keyPattern?.submissionKeyHash !== 1 ||
        Object.keys(error.keyPattern).length !== 1 || error.keyValue?.submissionKeyHash !== submissionKeyHash) {
      throw error
    }
    // The losing transaction has aborted. Verify the committed winner outside that session.
    const winner = await bySubmissionKey().read('primary').readConcern('majority')
    if (!winner) throw new Error('Application submission outcome unavailable')
    return { data: replayApplication(winner, tokenHash, body), effects: [] }
  }
}

export async function recoverApplication({ submissionKey, statusToken }) {
  const application = await Application.findOne({ submissionKeyHash: digest(submissionKey) })
    .select('_id +tokenHash').read('primary').readConcern('majority')
  return { applicationId: verifyApplicant(application, digest(statusToken)).id }
}

export async function getApplicationStatus({ key, statusToken }) {
  const application = await applicant(key, statusToken)
  const status = application.status
  const result = { status, invoice: null }
  if (application.archived || !['approved', 'enrolled'].includes(status)) return result

  const invoice = await Invoice.findOne({ ...active, applicationId: application.id, head: 'Admission' })
    .select('_id amountPaise paid')
  if (!invoice) return result
  result.invoice = { _id: invoice.id, amountPaise: invoice.amountPaise, paid: invoice.paid }
  if (invoice.paid) {
    const payment = await Payment.findOne({
      ...active, invoiceId: invoice.id, status: 'paid', payerId: null,
    }).select('_id')
    if (payment) result.paymentId = payment.id
  }
  return result
}

export async function listApplications({ query }) {
  const result = await discover(Application, query, {
    fields: ['sessionId', 'classId'], filter: query.stage ? { status: query.stage } : {},
    projection: guardianFields,
  })
  const enrollmentProvisioning = admissionProvisioning()
  return { ...result, rows: result.rows.map((application) => ({
    ...application.toJSON(),
    guardianAssociationVersion: application.guardianAssociationVersion ?? 0,
    guardianDecision: guardianDecision(application),
    enrollmentProvisioning,
  })) }
}

export function associateGuardian(input) {
  return runWrite(input, { action: guardianAction, auditMode: 'custom' }, async ({ actor, key, body }) => {
    const application = check(await loadGuardianApplication(key), 404, 'Application unavailable')
    const version = application.guardianAssociationVersion ?? 0
    check(['submitted', 'approved'].includes(application.status), 409, 'Application is no longer editable')
    check(body.expectedVersion === version && version < Number.MAX_SAFE_INTEGER, 409, 'Guardian decision changed')
    check(allowsAdmissionProvisioning(body.mode), 409, 'Account provisioning unavailable for this guardian mode')
    const invoice = await Invoice.findOne({ applicationId: application.id })
    const payment = invoice && await Payment.findOne({ invoiceId: invoice.id })
      .select('+admissionClaimId +admissionAssociationVersion')
    const claim = payment && await admissionClaim(payment, invoice)
    if (payment) {
      if (payment.admissionClaimId) {
        check(claim && (claim.guardianParentId
          ? body.mode === 'existing' && same(body.parentId, claim.guardianParentId)
          : body.mode === 'new'), 409, 'Payment requires guardian reconciliation')
      } else {
        // Old unpaid orders remain available to authoritative capture, but staff
        // cannot assign a payer on an unresolved order.
        check(payment.status === 'paid', 409, 'Payment requires guardian reconciliation')
        const captured = await requireCapturedAdmissionPayment(application.id)
        const previous = guardianDecision(application)
        check(!application.guardianLegacyPaymentId || (!previous || (previous.mode === body.mode &&
          (body.mode === 'new' || same(previous.parentId, body.parentId)))), 409, 'Payment requires guardian reconciliation')
        application.guardianLegacyPaymentId = captured.payment.id
      }
    }

    const verifiedAt = new Date()
    const verification = { verifiedBy: actor.id, verifiedAt, validUntil: new Date(+verifiedAt + guardianValidity) }
    if (body.mode === 'existing') {
      const parent = await guardIdentityReference({ userId: body.parentId, role: 'parent' })
      check(parent, 409, 'Guardian unavailable')
      await fenceIdentityEmail(parent.email)
      application.guardianAssociation = {
        ...verification, ...body.verification, parentId: parent.userId, parentIdentityRevision: parent.identityRevision,
      }
      application.guardianNewAuthorization = undefined
    } else {
      await requireIdentityAddress(application.email, claim?.id)
      check(!(await User.exists({ email: application.email })), 409, 'Guardian unavailable')
      application.guardianAssociation = undefined
      application.guardianNewAuthorization = verification
    }
    application.guardianAssociationVersion = version + 1
    await application.save()
    await audit(actor, guardianAction, application.id, body.mode === 'new' ? body.reason : undefined,
      JSON.stringify({ previousVersion: version, mode: body.mode }))
    return guardianDecision(application)
  })
}

export function reviewApplication(input) {
  return runWrite(input, { action: 'PATCH /admin/applications/:id/status' }, async ({ key, body }) => {
    const application = await get(Application, key)
    check(application.status === 'submitted', 409, 'Already reviewed')
    if (body.status === 'approved') {
      const fee = await one(FeeStructure, {
        classId: application.classId,
        sessionId: application.sessionId,
        head: 'Admission',
      })
      await Invoice.create({
        applicationId: application.id,
        amountPaise: fee.amountPaise,
        head: fee.head,
        dueDate: today(),
        paid: false,
      })
    }
    return application.set(body).save()
  })
}

async function requireCapturedAdmissionPayment(applicationId) {
  const message = 'Approval and payment required'
  const eligibility = { ...active, applicationId, studentId: null, head: 'Admission', paid: true }
  const invoice = await Invoice.findOne(eligibility).select('amountPaise applicationId')
  // Capture verifies the exact invoice amount and INR before updating both rows.
  // The invoice is the amount source and Payment stores only capture identifiers and state.
  check(invoice && Number.isSafeInteger(invoice.amountPaise) && invoice.amountPaise > 0, 409, message)

  // Use version writes to keep both records stable through enrollment. Lock Payment
  // before Invoice in the same order as capture so concurrent changes force a retry.
  const payment = await Payment.findOneAndUpdate({
    ...active,
    invoiceId: invoice._id,
    payerId: null,
    status: 'paid',
    orderId: /^order_[a-zA-Z0-9]+$/,
    providerId: /^pay_[a-zA-Z0-9]+$/,
    paidAt: { $type: 'date' },
  }, { $inc: { __v: 1 } }, { returnDocument: 'after', timestamps: false })
    .select('paidAt admissionClaimId admissionAssociationVersion')
  check(payment && Number.isFinite(payment.paidAt?.getTime()), 409, message)

  const locked = await Invoice.updateOne(
    { ...eligibility, _id: invoice._id, amountPaise: invoice.amountPaise },
    { $inc: { __v: 1 } },
    { timestamps: false },
  )
  check(locked.modifiedCount === 1, 409, message)
  return { payment, invoice }
}

// Create both accounts, their link and the seat in one transaction so a late conflict rolls back all four.
export function enrollApplication(input) {
  return runWrite(input, { action: 'POST /admin/applications/:id/enroll' }, async ({ actor, key, body }) => {
    const application = check(await loadGuardianApplication(key), 404, 'Record unavailable')
    check(application.status === 'approved', 409, 'Approval and payment required')
    const { payment, invoice } = await requireCapturedAdmissionPayment(application.id)
    const decision = await requireAdmissionGuardian(application)
    check(allowsAdmissionProvisioning(decision.mode), 409, 'Account provisioning unavailable for this guardian mode')
    const legacyRequest = body.guardianMode === undefined
    check(legacyRequest
      ? decision.mode === 'new' && !invitationMode()
      : body.guardianMode === decision.mode && body.expectedAssociationVersion === decision.version,
    409, 'Guardian decision changed')
    const claim = await admissionClaim(payment, invoice)
    check(payment.admissionClaimId
      ? claim && (decision.mode === 'existing' ? same(claim.guardianParentId, decision.parentId) : !claim.guardianParentId)
      : same(application.guardianLegacyPaymentId, payment.id),
    409, 'Payment requires guardian reconciliation')
    const section = await get(Section, body.sectionId)
    check(
      same(section.classId, application.classId) &&
        same(section.sessionId, application.sessionId),
    )
    const studentFields = { role: 'student', name: application.studentName, email: body.studentEmail }
    const parentFields = { role: 'parent', name: application.guardianName, email: application.email }
    const invite = (fields, identityClaimId) => provisionPendingAccount({
      ...fields, actor, source: 'admission-enrollment', identityClaimId,
    })
    let studentId
    let parentId = decision.parentId
    if (legacyRequest) {
      await requireIdentityAddress(body.studentEmail)
      await requireIdentityAddress(application.email, claim?.id)
      studentId = (await makeUser({ ...studentFields, password: body.studentPassword })).id
      parentId = (await makeUser({ ...parentFields, password: body.parentPassword })).id
    } else {
      studentId = (await invite(studentFields)).userId
      if (decision.mode === 'new') parentId = (await invite(parentFields, claim?.id)).userId
    }
    await ParentLink.create({
      studentId,
      parentId,
      relation: 'guardian',
    })
    const enrollment = new Enrollment({
      studentId,
      sessionId: application.sessionId,
      sectionId: section.id,
      rollNo: body.rollNo,
    })
    await seat(enrollment)
    await application.set({ studentId, guardianParentId: parentId, status: 'enrolled' }).save()
    await enrollment.save()
    if (claim) await completeIdentityClaim(claim)
    return enrollment
  })
}
