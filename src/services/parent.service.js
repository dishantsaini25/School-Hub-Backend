import { check } from '../utils/error.util.js'
import { active, get } from '../utils/records.util.js'
import { enrolled } from './academicScope.service.js'
import { view } from './academicView.service.js'
import { linked } from './parentLink.service.js'
import { runWrite } from './write.service.js'
import { notify } from './notification.service.js'
import { Section } from '../models/section.model.js'
import { ParentLink } from '../models/parentLink.model.js'
import { User } from '../models/user.model.js'
import { Invoice } from '../models/invoice.model.js'
import { LeaveRequest } from '../models/leaveRequest.model.js'
import { invoiceTotals, readChildInvoicePage } from './billing.service.js'

export async function listChildren({ actor }) {
  const links = await ParentLink.find({ parentId: actor.id, ...active }).populate({
    path: 'studentId',
    select: 'name',
    match: { role: 'student', ...active },
  })
  return links.filter((link) => link.studentId)
}

// Guardians share access to the child but each sees only their own leave requests.
export async function listChildLeaves({ actor, key }) {
  await linked(actor.id, key)
  return LeaveRequest.find({ parentId: actor.id, studentId: key })
}

export async function listChildInvoices({ actor, key, query = {} }) {
  if (query.page !== undefined || query.limit !== undefined) {
    return readChildInvoicePage({ key, query }, () => linked(actor.id, key))
  }
  await linked(actor.id, key)
  return Invoice.find({ studentId: key })
}

export async function getChildDashboard({ actor, key, query }) {
  await linked(actor.id, key)
  const dashboard = await view(key, 'dashboard', query)
  // Session selection changes the academic view. Active dues remain child-wide.
  const { activeOutstandingPaise } = await invoiceTotals(key)
  return { ...dashboard, duePaise: activeOutstandingPaise }
}

export async function getChildAttendance({ actor, key, query }) {
  await linked(actor.id, key)
  return view(key, 'attendance', query)
}

export async function getChildTimetable({ actor, key, query }) {
  await linked(actor.id, key)
  return view(key, 'timetable', query)
}

export async function getChildExams({ actor, key, query }) {
  await linked(actor.id, key)
  return view(key, 'exams', query)
}

export async function getChildResults({ actor, key, query }) {
  await linked(actor.id, key)
  return view(key, 'results', query)
}

export async function getChildTeachers({ actor, key, query }) {
  await linked(actor.id, key)
  return view(key, 'teachers', query)
}

export async function getChildAssignments({ actor, key, query }) {
  await linked(actor.id, key)
  return view(key, 'assignments', query)
}

export async function getChildProgress({ actor, key, query }) {
  await linked(actor.id, key)
  return view(key, 'progress', query)
}

export function createChildLeave(input) {
  return runWrite(input, { action: 'POST /parent/children/:id/leaves' }, async ({ actor, key, body }) => {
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
    // Route the request to the class teacher for the child's current enrollment.
    await notify(section.classTeacherId, 'Leave pending')
    return LeaveRequest.create({
      ...body,
      studentId: key,
      parentId: actor.id,
      sectionId: section.id,
      status: 'pending',
    })
  })
}
