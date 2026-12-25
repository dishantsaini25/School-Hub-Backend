import { active } from '../utils/records.util.js'
import { checkRosterClass, findTeacherRoster, teacherAcademicScope, classTeacherSections, allocationPairs, pairFilter, allowedSection, allowedSubject } from './teacherScope.service.js'
import { getOwnedAssignment, findAssignmentSubmissions } from './teacherWork.service.js'
import { classTeacherLeaveScope } from './teacherLeave.service.js'
import { Exam } from '../models/exam.model.js'
import { Timetable } from '../models/timetable.model.js'
import { LeaveRequest } from '../models/leaveRequest.model.js'
import { Assignment } from '../models/assignment.model.js'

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
  const section = query.mode === 'daily'
    ? await allowedSection(actor.id, query.sectionId)
    : await allowedSubject(actor.id, query.sectionId, query.subjectId)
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

export function listTeacherClasses(input) {
  return assignedClasses(input)
}

export function listClassTeacherSections({ actor }) {
  return classTeacherSections(actor.id)
}

export function listTeacherRoster(input) {
  return listRoster(input)
}

export function listTeacherTimetable(input) {
  return listTimetable(input)
}

export function listTeacherExams(input) {
  return listExams(input)
}

export function listTeacherSubmissions(input) {
  return listSubmissions(input)
}
