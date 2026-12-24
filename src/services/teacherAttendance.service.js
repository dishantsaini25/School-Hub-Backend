import { id, date } from '../validators/common.validator.js'
import { check } from '../utils/error.util.js'
import { today } from '../utils/date.util.js'
import { active, get, same } from '../utils/records.util.js'
import { current } from './academicScope.service.js'
import { audit } from './audit.service.js'
import { runWrite } from './write.service.js'
import { teacherAcademicScope, allocationPairs, pairFilter, checkSectionStudents, allowedSection, checkStudentMembership, sectionEnrollmentFilter } from './teacherScope.service.js'
import { Attendance } from '../models/attendance.model.js'
import { AcademicSession } from '../models/academicSession.model.js'
import { Allocation } from '../models/allocation.model.js'
import { Enrollment } from '../models/enrollment.model.js'
import { Section } from '../models/section.model.js'

// Period zero represents section attendance. Subject periods also need a subject for allocation checks.
export function checkAttendancePeriod(period, subjectId) {
  check(Number.isInteger(period) && period >= 0 && period <= 8, 400, 'Invalid attendance period')
  check(
    period === 0 ? subjectId === undefined : id.safeParse(subjectId).success,
    400,
    'Period 0 forbids a subject and periods 1–8 require a subject',
  )
}

async function attendanceSection(teacherId, record) {
  const { sectionId, date: attendanceDate, period, subjectId } = record
  checkAttendancePeriod(period, subjectId === undefined ? undefined : String(subjectId))
  check(date.safeParse(attendanceDate).success, 400, 'Invalid attendance date')
  const section = await allowedSection(teacherId, sectionId, subjectId)
  const session = await current()
  check(same(section.sessionId, session._id), 409, 'Section is not in the current session')
  check(attendanceDate <= today(), 400, 'Attendance date cannot be in the future')
  check(
    attendanceDate >= session.startDate && attendanceDate <= session.endDate,
    400,
    'Attendance date must be within the current academic session',
  )
  return section
}

// Use the same documents written by academic changes so concurrent updates
// conflict and the retried transaction rechecks authority and membership.
async function guardAttendanceScope(section, { id: teacherId }, subjectId, enrollments) {
  const increment = { $inc: { __v: 1 } }
  const options = { timestamps: false }
  const session = await AcademicSession.updateOne(
    { _id: section.sessionId, isCurrent: true, ...active }, increment, options,
  )
  check(session.modifiedCount === 1, 409, 'Academic session changed')
  const sectionWrite = await Section.updateOne(
    { _id: section._id, sessionId: section.sessionId, ...active,
      ...(subjectId === undefined ? { classTeacherId: teacherId } : {}) }, increment, options,
  )
  check(sectionWrite.modifiedCount === 1, 409, 'Attendance section changed')
  if (subjectId !== undefined) {
    const allocation = await Allocation.updateOne(
      { teacherId, sectionId: section._id, subjectId, ...active }, increment, options,
    )
    check(allocation.modifiedCount === 1, 403, 'Subject allocation required')
  }
  const roster = await Enrollment.updateMany(
    { ...sectionEnrollmentFilter(section), _id: { $in: enrollments.map(({ _id }) => _id) } },
    increment, options,
  )
  check(roster.modifiedCount === enrollments.length, 409, 'Attendance roster changed')
}

const revisionOf = (record) => record.__v ?? 0
const attendanceWithRevision = (record) => ({ ...record.toJSON(), revision: revisionOf(record) })

export async function listAttendance({ actor }) {
  const { classTeacherSectionIds, validAllocationsBySection } = await teacherAcademicScope(actor.id)
  const pairs = allocationPairs(validAllocationsBySection).map((pair) => ({
    ...pair,
    period: { $gte: 1, $lte: 8 },
  }))
  if (classTeacherSectionIds.length) {
    pairs.push({
      sectionId: { $in: classTeacherSectionIds },
      period: 0,
      subjectId: { $exists: false },
    })
  }
  const rows = await Attendance.find({ ...active, markedBy: actor.id, ...pairFilter(pairs) })
    .sort({ date: -1, period: 1, _id: -1 })
  return rows.map(attendanceWithRevision)
}

export function createAttendance(input) {
  return runWrite(input, { action: 'POST /teacher/attendance/bulk', auditMode: 'custom' }, async ({ actor, body }) => {
    const { entries, ...scope } = body
    const section = await attendanceSection(actor.id, scope)
    const enrollments = await checkSectionStudents(section, entries.map((entry) => entry.studentId))
    await guardAttendanceScope(section, actor, scope.subjectId, enrollments)
    const rows = await Attendance.insertMany(entries.map((entry) => ({
      ...entry,
      ...scope,
      markedBy: actor.id,
    })))
    await audit(actor, 'POST /teacher/attendance/bulk', String(section._id))
    return rows
  })
}

export function correctAttendance(input) {
  return runWrite(input, { action: 'PATCH /teacher/attendance/:id', auditMode: 'custom' }, async ({ actor, key, body }) => {
    const record = await get(Attendance, key)
    check(same(record.markedBy, actor.id), 403, 'Attendance ownership required')
    const section = await attendanceSection(actor.id, record)
    const enrollment = await checkStudentMembership(section, record.studentId)
    if (body.expectedRevision !== undefined) {
      check(body.expectedRevision === revisionOf(record), 409, 'Attendance revision changed')
    }
    await guardAttendanceScope(section, actor, record.subjectId, [enrollment])
    const before = JSON.stringify({ status: record.status })
    const updated = check(await Attendance.findOneAndUpdate(
      { _id: key, ...active, __v: record.__v ?? { $exists: false } },
      { $set: { status: body.status }, $inc: { __v: 1 } },
      { returnDocument: 'after', runValidators: true },
    ), 409, 'Attendance revision changed')
    await audit(actor, 'PATCH /teacher/attendance/:id', key, body.reason, before)
    return attendanceWithRevision(updated)
  })
}
