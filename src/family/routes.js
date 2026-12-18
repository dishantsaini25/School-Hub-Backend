import { timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { AcademicSession } from '../models/academicSession.model.js'
import { Class } from '../models/class.model.js'
import { Enrollment } from '../models/enrollment.model.js'
import { Section } from '../models/section.model.js'
import { reads } from '../academics/routes.js'
import { current, enrolled, seat, view } from '../academics/service.js'
import { notify } from '../communication/models.js'
import { digest, linked, secret } from '../identity/auth.js'
import { ParentLink } from '../models/parentLink.model.js'
import { User } from '../models/user.model.js'
import { email, makeUser } from '../identity/routes.js'
import { page } from '../http.js'
import { family } from '../routers/legacy.js'
import { active, check, date, get, id, one, password, positive, same, text, today } from '../schema.js'
import { Application } from '../models/application.model.js'
import { FeeStructure } from '../models/feeStructure.model.js'
import { Invoice } from '../models/invoice.model.js'
import { LeaveRequest } from '../models/leaveRequest.model.js'
import { Payment } from '../models/payment.model.js'

const { crud, route } = family

route(
  'GET',
  '/parent/children',
  'parent',
  {},
  'ParentLink[] with student name',
  async ({ actor }) => {
    const links = await ParentLink.find({ parentId: actor.id, ...active }).populate({
      path: 'studentId',
      select: 'name',
      match: { role: 'student', ...active },
    })
    return links.filter((link) => link.studentId)
  },
)

route(
  'GET',
  '/parent/children/:id/leaves',
  'parent',
  {},
  'LeaveRequest[]',
  async ({ actor, key }) => {
    await linked(actor.id, key)
    return LeaveRequest.find({ parentId: actor.id, studentId: key })
  },
)

route(
  'GET',
  '/parent/children/:id/invoices',
  'parent',
  {},
  'Invoice[]',
  async ({ actor, key }) => {
    await linked(actor.id, key)
    return Invoice.find({ studentId: key })
  },
)

route(
  'GET',
  '/parent/children/:id/dashboard',
  'parent',
  {},
  'name, section, rollNo, attendancePercent, latestResult, assignments, duePaise',
  async ({ actor, key, query }) => {
    await linked(actor.id, key)
    const dashboard = await view(key, 'dashboard', query)
    const unpaid = await Invoice.find({ studentId: key, paid: false }).select('amountPaise')
    const duePaise = unpaid.reduce((total, invoice) => total + invoice.amountPaise, 0)
    return { ...dashboard, duePaise }
  },
  { query: { sessionId: id.optional() } },
)

const parentAcademicReads = {
  attendance: reads.attendance,
  timetable: reads.timetable,
  exams: reads.exams,
  results: reads.results,
  teachers: reads.teachers,
  assignments: reads.assignments,
  progress: 'results[], monthly[]',
}

for (const [kind, shape] of Object.entries(parentAcademicReads)) {
  route(
    'GET',
    '/parent/children/:id/' + kind,
    'parent',
    {},
    shape,
    async ({ actor, key, query }) => {
      await linked(actor.id, key)
      return view(key, kind, query)
    },
    { query: { sessionId: id.optional() } },
  )
}

route(
  'POST',
  '/parent/children/:id/leaves',
  'parent',
  { fromDate: date, toDate: date, reason: text },
  'LeaveRequest',
  async ({ actor, key, body }) => {
    await linked(actor.id, key)
    const enrollment = await enrolled(key)
    const section = await get(Section, enrollment.sectionId)
    // Concurrent submissions for this child contend on the same transaction write.
    await User.updateOne({ _id: key }, { $inc: { __v: 1 } })
    check(body.fromDate <= body.toDate)
    check(
      !(await LeaveRequest.exists({
        studentId: key,
        status: 'pending',
        fromDate: { $lte: body.toDate },
        toDate: { $gte: body.fromDate },
      })),
      409,
      'Overlapping leave',
    )
    await notify(section.classTeacherId, 'Leave pending')
    return LeaveRequest.create({
      ...body,
      studentId: key,
      parentId: actor.id,
      sectionId: section.id,
      status: 'pending',
    })
  },
)

route('GET', '/parent/payments', 'parent', {}, 'Payment[]', ({ actor }) =>
  Payment.find({ payerId: actor.id }),
)

crud(
  '/admin/fee-structures',
  FeeStructure,
  { sessionId: id, classId: id, head: text, amountPaise: positive },
  {
    validate: async (fee) => {
      await get(Class, fee.classId)
      await get(AcademicSession, fee.sessionId)
    },
  },
)

route(
  'GET',
  '/admin/invoices',
  'admin',
  {},
  'Invoice[]',
  ({ query }) => page(Invoice.find(), query),
  { list: true },
)

route(
  'POST',
  '/admin/invoices',
  'admin',
  { studentId: id, feeId: id, dueDate: date },
  'Invoice',
  async ({ body }) => {
    const fee = await get(FeeStructure, body.feeId)
    const enrollment = await enrolled(body.studentId, fee.sessionId)
    const section = await get(Section, enrollment.sectionId)
    check(same(section.classId, fee.classId))
    return Invoice.create({
      studentId: body.studentId,
      dueDate: body.dueDate,
      head: fee.head,
      amountPaise: fee.amountPaise,
      paid: false,
    })
  },
)

route('GET', '/public/classes', 'public', {}, 'Class[]', () =>
  Class.find(active).select('name'),
)

route(
  'POST',
  '/public/applications',
  'public',
  { studentName: text, guardianName: text, email, classId: id },
  'applicationId, statusToken',
  async ({ body }) => {
    await get(Class, body.classId)
    check(
      !(await User.exists({ email: body.email })),
      409,
      'Use a fresh demo email',
    )
    const statusToken = secret()
    const application = await Application.create({
      ...body,
      tokenHash: digest(statusToken),
      sessionId: (await current()).id,
      status: 'submitted',
    })
    return { applicationId: application.id, statusToken }
  },
  { limit: 5 },
)

export async function applicant(key, req) {
  const statusToken = req.get('X-Status-Token')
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

route(
  'GET',
  '/public/applications/:id/status',
  'applicant',
  {},
  'status, note, invoice, paymentId',
  async ({ key, req }) => {
    const application = await applicant(key, req)
    const invoice = await Invoice.findOne({ applicationId: application.id })
    const payment =
      invoice && (await Payment.findOne({ invoiceId: invoice.id }).select('_id'))
    return {
      status: application.status,
      note: application.note,
      invoice,
      paymentId: payment?.id,
    }
  },
  { limit: 30 },
)

route(
  'GET',
  '/admin/applications',
  'admin',
  {},
  'Application[]',
  ({ query }) => page(Application.find(), query),
  { list: true },
)

route(
  'PATCH',
  '/admin/applications/:id/status',
  'admin',
  { status: z.enum(['approved', 'rejected']), note: text },
  'Application',
  async ({ key, body }) => {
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
  },
)

route(
  'POST',
  '/admin/applications/:id/enroll',
  'admin',
  {
    sectionId: id,
    rollNo: text,
    studentEmail: email,
    studentPassword: password,
    parentPassword: password,
  },
  'Enrollment',
  async ({ key, body }) => {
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
  },
)
