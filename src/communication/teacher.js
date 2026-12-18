import { z } from 'zod'
import { Allocation } from '../models/allocation.model.js'
import { Attendance, states } from '../models/attendance.model.js'
import { Class } from '../models/class.model.js'
import { Enrollment } from '../models/enrollment.model.js'
import { Exam } from '../models/exam.model.js'
import { Mark } from '../models/mark.model.js'
import { Section } from '../models/section.model.js'
import { Subject } from '../models/subject.model.js'
import { Timetable } from '../models/timetable.model.js'
import { allowed, current, enrolled } from '../academics/service.js'
import { LeaveRequest } from '../models/leaveRequest.model.js'
import { audit, page } from '../http.js'
import { account } from '../identity/auth.js'
import { teacher } from '../routers/legacy.js'
import {
  active,
  check,
  date,
  get,
  id,
  long,
  one,
  positive,
  reason,
  same,
  text,
  today,
} from '../schema.js'
import { Assignment } from '../models/assignment.model.js'
import { Resource } from '../models/resource.model.js'
import { Submission } from '../models/submission.model.js'
import { notify } from './models.js'

const { route } = teacher

export const assignmentPatchFields = {
  title: text,
  description: long,
  maxMarks: positive,
  dueDate: date,
  status: z.enum(['draft', 'published']),
}

export const assignmentCreateFields = {
  sectionId: id,
  subjectId: id,
  ...assignmentPatchFields,
}

export const resourcePatchFields = {
  title: text,
  description: long,
  url: z.url({ protocol: /^https$/ }).optional(),
}

export const resourceCreateFields = {
  sectionId: id,
  subjectId: id,
  ...resourcePatchFields,
}

export const rosterQueryFields = {
  sectionId: id,
  subjectId: id,
}

export function checkRosterClass(classId, section) {
  check(same(section.classId, classId), 400, 'Section does not belong to the requested class')
}

export function sectionEnrollmentFilter(section) {
  return { ...active, sectionId: section._id, sessionId: section.sessionId }
}

// Pass the Section returned by academic authorization after checking its class.
export async function findTeacherRoster(section) {
  const enrollments = await Enrollment.find(sectionEnrollmentFilter(section)).populate({
    path: 'studentId',
    select: '_id name code',
    match: { ...active, role: 'student' },
  })
  return enrollments.filter((enrollment) => enrollment.studentId)
}

async function teacherAcademicScope(teacherId) {
  const session = await current()
  const allocations = await Allocation.find({ teacherId, ...active })
  const allocationsBySection = Map.groupBy(allocations, (allocation) =>
    String(allocation.sectionId),
  )

  const sections = await Section.find({
    ...active,
    sessionId: session._id,
    $or: [
      { classTeacherId: teacherId },
      { _id: { $in: [...allocationsBySection.keys()] } },
    ],
  })
    .select('name classId classTeacherId')
    .lean()

  const classIds = [...new Set(sections.map((section) => String(section.classId)))]
  const subjectIds = new Set()
  for (const section of sections) {
    for (const allocation of allocationsBySection.get(String(section._id)) ?? []) {
      subjectIds.add(String(allocation.subjectId))
    }
  }

  // This scope is also used inside the leave decision transaction.
  const classes = await Class.find({ _id: { $in: classIds }, ...active })
    .select('_id')
    .lean()
  const subjects = await Subject.find({ _id: { $in: [...subjectIds] }, ...active })
    .select('name classId')
    .lean()
  const subjectsById = new Map(
    subjects.map((subject) => [String(subject._id), subject]),
  )

  const activeClassIds = new Set(classes.map((schoolClass) => String(schoolClass._id)))
  const validAllocationsBySection = new Map()
  const classTeacherSectionIds = []
  for (const section of sections) {
    if (!activeClassIds.has(String(section.classId))) continue
    if (same(section.classTeacherId, teacherId)) classTeacherSectionIds.push(section._id)

    const sectionKey = String(section._id)
    const validAllocations = (allocationsBySection.get(sectionKey) ?? []).filter(
      (allocation) => {
        const subject = subjectsById.get(String(allocation.subjectId))
        return subject && same(subject.classId, section.classId)
      },
    )
    if (validAllocations.length) {
      validAllocationsBySection.set(sectionKey, validAllocations)
    }
  }

  return {
    sessionId: session._id,
    classTeacherSectionIds,
    validAllocationsBySection,
    sections,
    subjectsById,
  }
}

async function assignedClasses({ actor }) {
  const { validAllocationsBySection, sections, subjectsById } = await teacherAcademicScope(actor.id)
  const sectionsById = new Map(sections.map((section) => [String(section._id), section]))
  const reference = ({ _id, name, classId }) => ({ _id, name, classId })

  return [...validAllocationsBySection.values()].flat().map((allocation) => ({
    ...allocation.toJSON(),
    sectionId: reference(sectionsById.get(String(allocation.sectionId))),
    subjectId: reference(subjectsById.get(String(allocation.subjectId))),
  }))
}

function allocationPairs(validAllocationsBySection) {
  return Array.from(validAllocationsBySection, ([sectionId, allocations]) => ({
    sectionId,
    subjectId: { $in: allocations.map((allocation) => allocation.subjectId) },
  }))
}

function pairFilter(pairs) {
  return pairs.length ? { $or: pairs } : { sectionId: { $in: [] } }
}

async function teacherWorkScope({ actor }) {
  const { validAllocationsBySection } = await teacherAcademicScope(actor.id)
  return { ...active, teacherId: actor.id, ...pairFilter(allocationPairs(validAllocationsBySection)) }
}

export async function listTeacherResources(ctx) {
  const scope = await teacherWorkScope(ctx)
  return page(Resource.find(scope), ctx.query)
}

export async function getTeacherResource(ctx) {
  const scope = await teacherWorkScope(ctx)
  return one(Resource, { ...scope, _id: ctx.key })
}

async function listTeacherAssignments(ctx) {
  const scope = await teacherWorkScope(ctx)
  return page(Assignment.find(scope), ctx.query)
}

async function getTeacherAssignment(ctx) {
  const scope = await teacherWorkScope(ctx)
  return one(Assignment, { ...scope, _id: ctx.key })
}

export async function getOwnedAssignment({ actor, key }) {
  const assignment = await get(Assignment, key)
  check(same(assignment.teacherId, actor.id), 403, 'Assignment ownership required')
  return assignment
}

export function findAssignmentSubmissions(assignmentId) {
  return Submission.find({ assignmentId, ...active }).populate('studentId', '_id name')
}

async function checkAssignmentChanges(assignment, changes) {
  const changesMaxMarks = changes.maxMarks !== undefined && changes.maxMarks !== assignment.maxMarks
  const isDraft = (changes.status ?? assignment.status) === 'draft'
  if (!changesMaxMarks && !isDraft) return
  if (!(await Submission.exists({ assignmentId: assignment._id }))) return

  check(!changesMaxMarks, 409, 'Cannot change maximum marks after submissions exist')
  check(!isDraft, 409, 'Cannot set assignment to draft after submissions exist')
}

export async function checkSectionStudents(section, studentIds) {
  const keys = studentIds.map(String)
  check(keys.length > 0, 400, 'Student batch is empty')
  check(new Set(keys).size === keys.length, 400, 'Duplicate student IDs')
  const enrollments = await Enrollment.find({
    ...sectionEnrollmentFilter(section),
    studentId: { $in: keys },
  }).populate({ path: 'studentId', select: '_id', match: { ...active, role: 'student' } })
  const enrolled = new Set(
    enrollments.flatMap((row) => (row.studentId ? [String(row.studentId._id)] : [])),
  )
  check(keys.every((key) => enrolled.has(key)), 400, 'Student is unavailable in this section')
}

export function checkAttendancePeriod(period, subjectId) {
  check(Number.isInteger(period) && period >= 0 && period <= 8, 400, 'Invalid attendance period')
  check(
    period === 0 ? subjectId === undefined : id.safeParse(subjectId).success,
    400,
    'Period 0 forbids a subject and periods 1–8 require a subject',
  )
}

export function checkExamScore(marks, absent, maxMarks) {
  check(Number.isSafeInteger(marks) && marks >= 0 && marks <= maxMarks, 400, 'Invalid exam marks')
  check(!absent || marks === 0, 400, 'Absent students must receive zero marks')
}

async function allowedSection(teacherId, sectionId, subjectId) {
  const section = await allowed(teacherId, sectionId, subjectId)
  await get(Class, section.classId)
  if (subjectId !== undefined) {
    const subject = await get(Subject, subjectId)
    check(same(subject.classId, section.classId), 400, 'Subject class mismatch')
  }
  return section
}

async function allowedSubject(teacherId, sectionId, subjectId) {
  check(subjectId, 400, 'Subject required')
  return allowedSection(teacherId, sectionId, subjectId)
}

async function notifyPublication(doc, section, previousStatus) {
  if (doc.status !== 'published' || previousStatus === 'published') return
  const roster = await findTeacherRoster(section)
  const studentIds = new Set(roster.map((row) => String(row.studentId._id)))
  for (const studentId of studentIds) {
    await notify(studentId, `Assignment published: ${doc.title}`)
  }
}

function registerTeacherWorkWrites(path, Model, createFields, patchFields) {
  const isAssignment = Model === Assignment

  async function loadForWrite({ actor, key }) {
    const doc = isAssignment ? await getOwnedAssignment({ actor, key }) : await get(Model, key)
    if (!isAssignment) check(same(doc.teacherId, actor.id), 403, 'Teacher ownership required')
    const section = await allowedSubject(actor.id, doc.sectionId, doc.subjectId)
    return { doc, section }
  }

  route('POST', path, 'teacher', createFields, Model.modelName, async ({ actor, body }) => {
    const section = await allowedSubject(actor.id, body.sectionId, body.subjectId)
    const doc = await Model.create({ ...body, teacherId: actor.id })
    if (isAssignment) await notifyPublication(doc, section)
    return doc
  })
  route('PATCH', path + '/:id', 'teacher', z.object(patchFields).partial().shape,
    Model.modelName, async (ctx) => {
      check(Object.keys(ctx.body).length, 400, 'Empty edit')
      const { doc, section } = await loadForWrite(ctx)
      const previousStatus = doc.status
      if (isAssignment) await checkAssignmentChanges(doc, ctx.body)
      doc.set(ctx.body)
      await doc.save()
      if (isAssignment) await notifyPublication(doc, section, previousStatus)
      return doc
    })
  route('DELETE', path + '/:id', 'teacher', reason, Model.modelName, async (ctx) => {
    const { doc } = await loadForWrite(ctx)
    doc.archived = true
    doc.archiveReason = ctx.body.reason
    return doc.save()
  })
}

async function checkStudentMembership(section, studentId) {
  const enrollment = await enrolled(studentId, section.sessionId)
  check(same(enrollment.sectionId, section._id), 400, 'Student is outside this section')
  check(await account(studentId, 'student'), 400, 'Student unavailable')
}

async function classTeacherLeaveScope({ sessionId, classTeacherSectionIds }) {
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

const leaveDecisionFields = { status: z.enum(['approved', 'rejected']), note: text }

export async function decideTeacherLeave({ actor, key, body: { status, note } }) {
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
  await notify(leave.parentId, `Leave request ${status}`)
  await audit(actor, 'PATCH /teacher/leaves/:id', key, note, before)
  return leave
}

export async function teacherDashboardCounts({ actor }) {
  const scope = await teacherAcademicScope(actor.id)
  const { validAllocationsBySection } = scope
  let allocations = 0
  for (const sectionAllocations of validAllocationsBySection.values()) {
    allocations += sectionAllocations.length
  }

  const [assignments, pendingLeaves] = await Promise.all([
    Assignment.countDocuments({ teacherId: actor.id, ...active }),
    classTeacherLeaveScope(scope).then((filter) =>
      filter ? LeaveRequest.countDocuments({ ...filter, status: 'pending' }) : 0,
    ),
  ])

  return { allocations, pendingLeaves, assignments }
}

async function listRoster({ actor, key, query }) {
  const section = await allowedSubject(actor.id, query.sectionId, query.subjectId)
  checkRosterClass(key, section)
  return findTeacherRoster(section)
}

async function listTimetable({ actor }) {
  const { sessionId, validAllocationsBySection } = await teacherAcademicScope(actor.id)
  return Timetable.find({
    ...active,
    sessionId,
    teacherId: actor.id,
    ...pairFilter(allocationPairs(validAllocationsBySection)),
  }).sort({ day: 1, period: 1, _id: 1 })
}

async function listExams({ actor }) {
  const { validAllocationsBySection } = await teacherAcademicScope(actor.id)
  return Exam.find({
    ...active,
    ...pairFilter(allocationPairs(validAllocationsBySection)),
  }).sort({ date: 1, _id: 1 })
}

async function listSubmissions(ctx) {
  const assignment = await getOwnedAssignment(ctx)
  await allowedSubject(ctx.actor.id, assignment.sectionId, assignment.subjectId)
  return findAssignmentSubmissions(assignment._id)
}

const attendanceStatus = z.enum(states)
const attendanceBulkFields = {
  sectionId: id,
  date,
  period: z.int().min(0).max(8),
  subjectId: id.optional(),
  entries: z.array(z.strictObject({ studentId: id, status: attendanceStatus })).min(1).max(100),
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

async function listAttendance({ actor }) {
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
  return Attendance.find({ ...active, markedBy: actor.id, ...pairFilter(pairs) })
    .sort({ date: -1, period: 1, _id: -1 })
}

async function createAttendance({ actor, body }) {
  const { entries, ...scope } = body
  const section = await attendanceSection(actor.id, scope)
  await checkSectionStudents(section, entries.map((entry) => entry.studentId))
  const rows = await Attendance.insertMany(entries.map((entry) => ({
    ...entry,
    ...scope,
    markedBy: actor.id,
  })))
  await audit(actor, 'POST /teacher/attendance/bulk', String(section._id))
  return rows
}

async function correctAttendance({ actor, key, body }) {
  const record = await get(Attendance, key)
  check(same(record.markedBy, actor.id), 403, 'Attendance ownership required')
  const section = await attendanceSection(actor.id, record)
  await checkStudentMembership(section, record.studentId)
  const before = JSON.stringify({ status: record.status })
  record.status = body.status
  await record.save()
  await audit(actor, 'PATCH /teacher/attendance/:id', key, body.reason, before)
  return record
}

const scoreFields = { marksObtained: z.int().min(0), isAbsent: z.boolean() }
const marksBulkFields = {
  examId: id,
  entries: z.array(z.strictObject({ studentId: id, ...scoreFields })).min(1).max(100),
}

async function unpublishedExam(teacherId, examId) {
  const exam = await get(Exam, examId)
  const section = await allowedSubject(teacherId, exam.sectionId, exam.subjectId)
  check(!exam.published, 409, 'Published exams cannot receive mark changes')
  return { exam, section }
}

async function lockExamForMarks(exam) {
  // Like seat reservations, write the shared document to force concurrent retries.
  const result = await Exam.updateOne(
    { _id: exam._id, __v: exam.__v, published: false, ...active },
    { $inc: { __v: 1 } },
    { timestamps: false },
  )
  check(result.modifiedCount === 1, 409, 'Exam changed before marks could be saved')
}

async function listMarks({ actor }) {
  const { validAllocationsBySection } = await teacherAcademicScope(actor.id)
  const exams = await Exam.find({
    ...active,
    ...pairFilter(allocationPairs(validAllocationsBySection)),
  }).select('_id')
  return Mark.find({
    ...active,
    enteredBy: actor.id,
    examId: { $in: exams.map((exam) => exam._id) },
  }).sort({ createdAt: -1, _id: -1 })
}

async function createMarks({ actor, body }) {
  const { exam, section } = await unpublishedExam(actor.id, body.examId)
  await checkSectionStudents(section, body.entries.map((entry) => entry.studentId))
  for (const entry of body.entries) checkExamScore(entry.marksObtained, entry.isAbsent, exam.maxMarks)
  await lockExamForMarks(exam)
  const rows = await Mark.insertMany(body.entries.map((entry) => ({
    ...entry,
    examId: exam._id,
    enteredBy: actor.id,
  })))
  await audit(actor, 'POST /teacher/marks/bulk', String(exam._id))
  return rows
}

async function correctMark({ actor, key, body }) {
  const mark = await get(Mark, key)
  check(same(mark.enteredBy, actor.id), 403, 'Mark ownership required')
  const { exam, section } = await unpublishedExam(actor.id, mark.examId)
  await checkStudentMembership(section, mark.studentId)
  checkExamScore(body.marksObtained, body.isAbsent, exam.maxMarks)
  await lockExamForMarks(exam)
  const before = JSON.stringify({ marksObtained: mark.marksObtained, isAbsent: mark.isAbsent })
  mark.marksObtained = body.marksObtained
  mark.isAbsent = body.isAbsent
  await mark.save()
  await audit(actor, 'PATCH /teacher/marks/:id', key, body.reason, before)
  return mark
}

route('GET', '/teacher/classes', 'teacher', {}, 'Allocation[]', assignedClasses)
route('GET', '/teacher/dashboard', 'teacher', {}, 'TeacherDashboard', teacherDashboardCounts)
route('GET', '/teacher/classes/:id/students', 'teacher', {}, 'Enrollment[]', listRoster, {
  query: rosterQueryFields,
})
route('GET', '/teacher/timetable', 'teacher', {}, 'Timetable[]', listTimetable)
route('GET', '/teacher/exams', 'teacher', {}, 'Exam[]', listExams)
route('GET', '/teacher/assignments', 'teacher', {}, 'Assignment[]', listTeacherAssignments, {
  list: true,
})
route('GET', '/teacher/assignments/:id', 'teacher', {}, 'Assignment', getTeacherAssignment)
registerTeacherWorkWrites('/teacher/assignments', Assignment, assignmentCreateFields, assignmentPatchFields)
route('GET', '/teacher/assignments/:id/submissions', 'teacher', {}, 'Submission[]', listSubmissions)
route('GET', '/teacher/resources', 'teacher', {}, 'Resource[]', listTeacherResources, {
  list: true,
})
route('GET', '/teacher/resources/:id', 'teacher', {}, 'Resource', getTeacherResource)
registerTeacherWorkWrites('/teacher/resources', Resource, resourceCreateFields, resourcePatchFields)
route('GET', '/teacher/attendance', 'teacher', {}, 'Attendance[]', listAttendance)
route('POST', '/teacher/attendance/bulk', 'teacher', attendanceBulkFields, 'Attendance[]',
  createAttendance, { skipAudit: true })
route('PATCH', '/teacher/attendance/:id', 'teacher', { status: attendanceStatus, ...reason },
  'Attendance', correctAttendance, { skipAudit: true })
route('GET', '/teacher/marks', 'teacher', {}, 'Mark[]', listMarks)
route('POST', '/teacher/marks/bulk', 'teacher', marksBulkFields, 'Mark[]',
  createMarks, { skipAudit: true })
route('PATCH', '/teacher/marks/:id', 'teacher', { ...scoreFields, ...reason },
  'Mark', correctMark, { skipAudit: true })
route('GET', '/teacher/leaves', 'teacher', {}, 'LeaveRequest[]', listTeacherLeaves)
route(
  'PATCH',
  '/teacher/leaves/:id',
  'teacher',
  leaveDecisionFields,
  'LeaveRequest',
  decideTeacherLeave,
  { skipAudit: true },
)
