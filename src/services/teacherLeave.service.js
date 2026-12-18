import { check } from '../utils/error.util.js'
import { active, one } from '../utils/records.util.js'
import { audit } from './audit.service.js'
import { runWrite } from './write.service.js'
import { notify } from './notification.service.js'
import { teacherAcademicScope, allowedSection, checkStudentMembership } from './teacherScope.service.js'
import { Enrollment } from '../models/enrollment.model.js'
import { LeaveRequest } from '../models/leaveRequest.model.js'

// Pair each student with their enrolled section so a transfer cannot expose a previous section's requests.
export async function classTeacherLeaveScope({ sessionId, classTeacherSectionIds }) {
  if (!classTeacherSectionIds.length) return null

  const enrollments = await Enrollment.find({
    ...active,
    sessionId,
    sectionId: { $in: classTeacherSectionIds },
  })
    .select('sectionId studentId')
    .populate({ path: 'studentId', select: '_id', match: { ...active, role: 'student' } })
    .lean()

  const eligible = enrollments.filter((enrollment) => enrollment.studentId)
  if (!eligible.length) return null

  const bySection = Map.groupBy(eligible, (enrollment) => String(enrollment.sectionId))
  return {
    ...active,
    $or: Array.from(bySection, ([sectionId, sectionEnrollments]) => ({
      sectionId,
      studentId: { $in: sectionEnrollments.map((enrollment) => enrollment.studentId._id) },
    })),
  }
}

export async function listTeacherLeaves({ actor }) {
  const filter = await classTeacherLeaveScope(await teacherAcademicScope(actor.id))
  return filter ? LeaveRequest.find({ ...filter, status: 'pending' }) : []
}

export function decideTeacherLeave(input) {
  return runWrite(input, { action: 'PATCH /teacher/leaves/:id', auditMode: 'custom' }, async ({ actor, key, body: { status, note } }) => {
    const filter = await classTeacherLeaveScope(await teacherAcademicScope(actor.id))
    check(filter, 404, 'Leave request unavailable')
    const leave = await one(LeaveRequest, { ...filter, _id: key })
    const section = await allowedSection(actor.id, leave.sectionId)
    await checkStudentMembership(section, leave.studentId)
    check(leave.status === 'pending', 409, 'Leave request has already been decided')
    const before = JSON.stringify({ status: leave.status, note: leave.note })
    leave.status = status
    leave.note = note
    await leave.save()
    // The submitting guardian receives the decision, even when the student has other active links.
    await notify(leave.parentId, `Leave request ${status}`)
    await audit(actor, 'PATCH /teacher/leaves/:id', key, note, before)
    return leave
  })
}
