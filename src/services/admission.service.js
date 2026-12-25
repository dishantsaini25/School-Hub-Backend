import { check } from '../utils/error.util.js'
import { today } from '../utils/date.util.js'
import { discover } from './resourceDiscovery.service.js'
import { active, get, same, one } from '../utils/records.util.js'
import { makeUser } from './identity.service.js'
import { current, guardAcademicParents, seat } from './academicScope.service.js'
import { runWrite } from './write.service.js'
import { timingSafeEqual } from 'node:crypto'
import { digest, secret } from '../utils/crypto.util.js'
import { Class } from '../models/class.model.js'
import { Enrollment } from '../models/enrollment.model.js'
import { Section } from '../models/section.model.js'
import { ParentLink } from '../models/parentLink.model.js'
import { User } from '../models/user.model.js'
import { Application } from '../models/application.model.js'
import { FeeStructure } from '../models/feeStructure.model.js'
import { Invoice } from '../models/invoice.model.js'
import { Payment } from '../models/payment.model.js'

// Public tracking requires the secret as well as the application ID. Only its digest is stored.
export async function applicant(key, statusToken) {
  check(statusToken, 403, 'Invalid tracking details')
  const application = await Application.findById(key).select('+tokenHash')
  const expected = Buffer.from(application?.tokenHash ?? '', 'hex')
  const actual = Buffer.from(digest(statusToken), 'hex')
  check(
    expected.length === actual.length && timingSafeEqual(expected, actual),
    403,
    'Invalid tracking details',
  )
  return application
}

export function listPublicClasses() {
  return Class.find(active).select('name')
}

export function createApplication(input) {
  return runWrite(input, { action: 'POST /public/applications' }, async ({ body }) => {
    await get(Class, body.classId)
    check(
      !(await User.exists({ email: body.email })),
      409,
      'Use a fresh demo email',
    )
    const currentSession = await current()
    const session = await guardAcademicParents(currentSession._id, body.classId)
    check(session.isCurrent, 409, 'Academic session changed')
    const statusToken = secret()
    const application = await Application.create({
      ...body,
      tokenHash: digest(statusToken),
      sessionId: session.id,
      status: 'submitted',
    })
    return { applicationId: application.id, statusToken }
  })
}

export async function getApplicationStatus({ key, statusToken }) {
  const application = await applicant(key, statusToken)
  const invoice = await Invoice.findOne({ applicationId: application.id })
  const payment =
    invoice && (await Payment.findOne({ invoiceId: invoice.id }).select('_id'))
  return {
    status: application.status,
    note: application.note,
    invoice,
    paymentId: payment?.id,
  }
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

// Create both accounts, their link and the seat in one transaction so a late conflict rolls back all four.
export function enrollApplication(input) {
  return runWrite(input, { action: 'POST /admin/applications/:id/enroll' }, async ({ key, body }) => {
    const application = await get(Application, key)
    check(
      application.status === 'approved' &&
        (await Invoice.exists({ applicationId: key, paid: true })),
      409,
      'Approval and payment required',
    )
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
