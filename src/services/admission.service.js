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
import { User } from '../models/user.model.js'
import { Application } from '../models/application.model.js'
import { FeeStructure } from '../models/feeStructure.model.js'
import { Invoice } from '../models/invoice.model.js'
import { Payment } from '../models/payment.model.js'

const creationAction = 'POST /public/applications'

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
      check(!(await User.exists({ email: body.email })), 409, 'Use a fresh demo email')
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

export function listApplications({ query }) {
  return discover(Application, query, {
    fields: ['sessionId', 'classId'], filter: query.stage ? { status: query.stage } : {},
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
  const invoice = await Invoice.findOne(eligibility).select('amountPaise')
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
  }, { $inc: { __v: 1 } }, { returnDocument: 'after', timestamps: false }).select('paidAt')
  check(payment && Number.isFinite(payment.paidAt?.getTime()), 409, message)

  const locked = await Invoice.updateOne(
    { ...eligibility, _id: invoice._id, amountPaise: invoice.amountPaise },
    { $inc: { __v: 1 } },
    { timestamps: false },
  )
  check(locked.modifiedCount === 1, 409, message)
}

// Create both accounts, their link and the seat in one transaction so a late conflict rolls back all four.
export function enrollApplication(input) {
  return runWrite(input, { action: 'POST /admin/applications/:id/enroll' }, async ({ key, body }) => {
    const application = await get(Application, key)
    check(application.status === 'approved', 409, 'Approval and payment required')
    await requireCapturedAdmissionPayment(application.id)
    const section = await get(Section, body.sectionId)
    check(
      same(section.classId, application.classId) &&
        same(section.sessionId, application.sessionId),
    )
    const student = await makeUser({
      role: 'student',
      name: application.studentName,
      email: body.studentEmail,
      password: body.studentPassword,
    })
    const parent = await makeUser({
      role: 'parent',
      name: application.guardianName,
      email: application.email,
      password: body.parentPassword,
    })
    await ParentLink.create({
      studentId: student.id,
      parentId: parent.id,
      relation: 'guardian',
    })
    const enrollment = new Enrollment({
      studentId: student.id,
      sessionId: application.sessionId,
      sectionId: section.id,
      rollNo: body.rollNo,
    })
    await seat(enrollment)
    await application.set({ studentId: student.id, status: 'enrolled' }).save()
    return enrollment.save()
  })
}
