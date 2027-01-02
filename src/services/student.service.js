import { view } from './academicView.service.js'
import { Assignment } from '../models/assignment.model.js'
import { Class } from '../models/class.model.js'
import { Enrollment } from '../models/enrollment.model.js'
import { LeaveRequest } from '../models/leaveRequest.model.js'
import { Submission } from '../models/submission.model.js'
import { Section } from '../models/section.model.js'
import { active, get, same } from '../utils/records.util.js'
import { check } from '../utils/error.util.js'
import { current, discoverStudentSessions, enrolled } from './academicScope.service.js'
import { runWrite } from './write.service.js'
import { today } from '../utils/date.util.js'
import { page } from '../utils/pagination.util.js'

// Student views take identity from the authenticated actor. Session selection only changes the academic scope.
export function getStudentAcademicSessions(input) {
  return discoverStudentSessions(input.actor.id, input.query)
}

export async function listStudentLeaves({ actor, query }) {
  const studentId = actor.id
  const enrollment = await enrolled(studentId, query.sessionId)
  const sessionId = enrollment.sessionId
  const section = await get(Section, enrollment.sectionId)
  check(same(section.sessionId, sessionId), 400, 'Enrollment session mismatch')
  await get(Class, section.classId)

  // An active placement grants access to the session. Earlier placements only identify
  // the sections the student actually attended before a same-session transfer.
  const placedSectionIds = await Enrollment.distinct('sectionId', { studentId, sessionId })
  const sections = await Section.find({ _id: { $in: placedSectionIds }, sessionId, ...active })
    .select('classId').lean()
  const classIds = await Class.distinct('_id', { _id: { $in: sections.map(({ classId }) => classId) }, ...active })
  const eligibleClasses = new Set(classIds.map(String))
  const eligibleSectionIds = sections.filter(({ classId }) => eligibleClasses.has(String(classId)))
    .map(({ _id }) => _id)
  const records = LeaveRequest.find({ studentId, sectionId: { $in: eligibleSectionIds }, ...active })
    .select('_id fromDate toDate reason status').lean()
  return page(records, query, { fromDate: -1, _id: -1 })
}

export function getStudentDashboard(input) {
  return view(input.actor.id, 'dashboard', input.query)
}

export function getStudentAttendance(input) {
  return view(input.actor.id, 'attendance', input.query)
}

export function getStudentTimetable(input) {
  return view(input.actor.id, 'timetable', input.query)
}

export function getStudentExams(input) {
  return view(input.actor.id, 'exams', input.query)
}

export function getStudentResults(input) {
  return view(input.actor.id, 'results', input.query)
}

export function getStudentTeachers(input) {
  return view(input.actor.id, 'teachers', input.query)
}

export function getStudentAssignments(input) {
  return view(input.actor.id, 'assignments', input.query)
}

export function getStudentProfile(input) {
  return view(input.actor.id, 'profile', input.query)
}

export function getStudentResources(input) {
  return view(input.actor.id, 'resources', input.query)
}

async function lockPublishedAssignment(assignment) {
  const result = await Assignment.updateOne(
    {
      _id: assignment._id,
      __v: assignment.__v,
      status: 'published',
      ...active,
    },
    { $inc: { __v: 1 } },
    { timestamps: false },
  )
  check(result.modifiedCount === 1, 409, 'Assignment changed before submission')
}

async function lockEnrollment(enrollment) {
  const result = await Enrollment.updateOne(
    {
      _id: enrollment._id,
      __v: enrollment.__v,
      ...active,
    },
    { $inc: { __v: 1 } },
    { timestamps: false },
  )
  check(result.modifiedCount === 1, 409, 'Enrollment changed before submission')
}

export function createStudentSubmission(input) {
  return runWrite(
    input,
    { action: 'POST /student/assignments/:id/submissions' },
    async ({ actor, key, body }) => {
      const assignment = await get(Assignment, key)
      check(assignment.status === 'published', 409, 'Assignment is not published')

      const section = await get(Section, assignment.sectionId)
      const session = await current()
      check(same(section.sessionId, session._id), 404, 'Assignment is outside the current session')
      const enrollment = await enrolled(actor.id, session._id)
      check(
        same(enrollment.sectionId, section._id),
        404,
        'Student is not enrolled in this assignment section',
      )

      // Seat changes share the Section lock; this Enrollment lock also covers transfers away and archives.
      const lockedSection = await Section.updateOne(
        { _id: section._id, __v: section.__v, ...active },
        { $inc: { __v: 1 } },
        { timestamps: false },
      )
      check(lockedSection.modifiedCount === 1, 409, 'Section roster changed before submission')
      await lockEnrollment(enrollment)
      await lockPublishedAssignment(assignment)
      check(
        !(await Submission.exists({
          assignmentId: assignment._id,
          studentId: actor.id,
          ...active,
        })),
        409,
        'Student has already submitted this assignment',
      )

      return Submission.create({
        assignmentId: assignment._id,
        studentId: actor.id,
        text: body.text,
        isLate: today() > assignment.dueDate,
      })
    },
  )
}
