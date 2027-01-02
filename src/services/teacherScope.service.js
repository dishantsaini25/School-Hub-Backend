import { check } from '../utils/error.util.js'
import { active, get, same } from '../utils/records.util.js'
import { account } from './identity.service.js'
import { allowed, current, enrolled } from './academicScope.service.js'
import { Allocation } from '../models/allocation.model.js'
import { AcademicSession } from '../models/academicSession.model.js'
import { Class } from '../models/class.model.js'
import { Enrollment } from '../models/enrollment.model.js'
import { Section } from '../models/section.model.js'
import { Subject } from '../models/subject.model.js'

export function checkRosterClass(classId, section) {
  check(same(section.classId, classId), 400, 'Section does not belong to the requested class')
}

export function sectionEnrollmentFilter(section) {
  return { ...active, sectionId: section._id, sessionId: section.sessionId }
}

export async function findTeacherRoster(section) {
  const enrollments = await Enrollment.find(sectionEnrollmentFilter(section)).sort({ _id: 1 }).populate({
    path: 'studentId',
    select: '_id name code',
    match: { ...active, role: 'student' },
  })
  return enrollments.filter((enrollment) => enrollment.studentId)
}

export async function classTeacherSections(teacherId) {
  const session = await AcademicSession.findOne({ isCurrent: true, ...active }).select('_id')
  if (!session) return []
  const sections = await Section.find({ classTeacherId: teacherId, sessionId: session._id, ...active })
    .select('name classId sessionId')
    .sort({ name: 1, _id: 1 })
    .populate({ path: 'classId', match: active, select: '_id name' })
  return sections.filter(({ classId }) => classId).map(({ _id, name, classId, sessionId }) => ({
    _id, name, classId: { _id: classId._id, name: classId.name }, sessionId,
  }))
}

function allocationMatchesSection(allocation, section, subjectsById) {
  const subject = subjectsById.get(String(allocation.subjectId))
  return subject && same(subject.classId, section.classId)
}

export async function teacherAllocationKeys(teacherIds, sectionIds, sessionId) {
  const sections = await Section.find({
    _id: { $in: sectionIds }, sessionId, ...active,
  }).select('classId').lean()
  const classes = await Class.find({
    _id: { $in: sections.map(({ classId }) => classId) }, ...active,
  }).select('_id').lean()
  const activeClasses = new Set(classes.map(({ _id }) => String(_id)))
  const sectionsById = new Map(sections.filter(({ classId }) => activeClasses.has(String(classId)))
    .map((section) => [String(section._id), section]))
  const allocations = await Allocation.find({
    teacherId: { $in: teacherIds }, sectionId: { $in: [...sectionsById.keys()] }, ...active,
  }).select('teacherId sectionId subjectId').lean()
  const subjects = await Subject.find({
    _id: { $in: allocations.map(({ subjectId }) => subjectId) }, ...active,
  }).select('classId').lean()
  const subjectsById = new Map(subjects.map((subject) => [String(subject._id), subject]))
  return new Set(allocations.filter((allocation) =>
    allocationMatchesSection(allocation, sectionsById.get(String(allocation.sectionId)), subjectsById),
  ).map(({ teacherId, sectionId }) => allocationKey(teacherId, sectionId)))
}

export const allocationKey = (teacherId, sectionId) => `${teacherId}:${sectionId}`

// Class leadership and subject allocation grant different access. Keep both relationships scoped to current sections.
export async function teacherAcademicScope(teacherId) {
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
      (allocation) => allocationMatchesSection(allocation, section, subjectsById),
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

export function allocationPairs(validAllocationsBySection) {
  return Array.from(validAllocationsBySection, ([sectionId, allocations]) => ({
    sectionId,
    subjectId: { $in: allocations.map((allocation) => allocation.subjectId) },
  }))
}

export function pairFilter(pairs) {
  return pairs.length ? { $or: pairs } : { sectionId: { $in: [] } }
}

export async function teacherWorkScope({ actor }) {
  const { validAllocationsBySection } = await teacherAcademicScope(actor.id)
  return { ...active, teacherId: actor.id, ...pairFilter(allocationPairs(validAllocationsBySection)) }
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
  return enrollments
}

export async function allowedSection(teacherId, sectionId, subjectId) {
  const section = await allowed(teacherId, sectionId, subjectId)
  await get(Class, section.classId)
  if (subjectId !== undefined) {
    const subject = await get(Subject, subjectId)
    check(same(subject.classId, section.classId), 400, 'Subject class mismatch')
  }
  return section
}

export async function allowedSubject(teacherId, sectionId, subjectId) {
  check(subjectId, 400, 'Subject required')
  return allowedSection(teacherId, sectionId, subjectId)
}

export async function checkStudentMembership(section, studentId) {
  const enrollment = await enrolled(studentId, section.sessionId)
  check(same(enrollment.sectionId, section._id), 400, 'Student is outside this section')
  check(await account(studentId, 'student'), 400, 'Student unavailable')
  return enrollment
}
