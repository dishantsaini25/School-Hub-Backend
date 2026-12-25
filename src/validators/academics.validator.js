import { z } from 'zod'
import { date, id, positive, reason, text } from './common.validator.js'
import { booleanFilter, dateRange, discoverySchema, exactId, prefix, restoreResourceSchema, visibility } from './resourceDiscovery.validator.js'

const period = z.number().int().min(1).max(8)
const day = z.number().int().min(1).max(6)

const sessionsFields = {
  name: text,
  startDate: date,
  endDate: date,
  isCurrent: z.boolean(),
}

const classesFields = { name: text }

const sectionsFields = {
  sessionId: id,
  classId: id,
  name: text,
  capacity: positive,
  classTeacherId: id,
}

const sectionsFieldsPatch = { name: text, capacity: positive, classTeacherId: id }

const subjectsFields = { classId: id, name: text, code: text }

const subjectsFieldsPatch = { name: text, code: text }

const enrollmentsFields = { studentId: id, sessionId: id, sectionId: id, rollNo: text }

const enrollmentsFieldsPatch = { rollNo: text }

const allocationsFields = { teacherId: id, sectionId: id, subjectId: id }

const allocationsFieldsPatch = { teacherId: id }

const timetablesFields = {
  sectionId: id,
  subjectId: id,
  teacherId: id,
  day,
  period,
  room: text,
}

const timetablesFieldsPatch = {
  sectionId: id,
  subjectId: id,
  teacherId: id,
  day,
  period,
  room: text,
}

const examsFields = { sectionId: id, subjectId: id, name: text, date, maxMarks: positive }

const examsFieldsPatch = {
  sectionId: id,
  subjectId: id,
  name: text,
  date,
  maxMarks: positive,
}

export const listAcademicSessionsSchema = discoverySchema(
  { ...visibility, id: exactId, q: prefix, isCurrent: booleanFilter },
  ['nameAsc'],
)

export const getAcademicSessionSchema = {
  body: z.strictObject({}),
  query: z.strictObject({}),
}

export const createAcademicSessionSchema = {
  body: z.strictObject(sessionsFields),
  query: z.strictObject({}),
}

export const updateAcademicSessionSchema = {
  body: z.strictObject(z.object(sessionsFields).partial().shape),
  query: z.strictObject({}),
}

export const archiveAcademicSessionSchema = {
  body: z.strictObject(reason),
  query: z.strictObject({}),
}

export const listClassesSchema = discoverySchema(
  { ...visibility, id: exactId, q: prefix },
  ['nameAsc'],
)

export const getClassSchema = {
  body: z.strictObject({}),
  query: z.strictObject({}),
}

export const createClassSchema = {
  body: z.strictObject(classesFields),
  query: z.strictObject({}),
}

export const updateClassSchema = {
  body: z.strictObject(z.object(classesFields).partial().shape),
  query: z.strictObject({}),
}

export const archiveClassSchema = {
  body: z.strictObject(reason),
  query: z.strictObject({}),
}

export const listSectionsSchema = discoverySchema(
  { ...visibility, id: exactId, sessionId: exactId, classId: exactId, classTeacherId: exactId, q: prefix },
  ['nameAsc'],
)

export const getSectionSchema = {
  body: z.strictObject({}),
  query: z.strictObject({}),
}

export const createSectionSchema = {
  body: z.strictObject(sectionsFields),
  query: z.strictObject({}),
}

export const updateSectionSchema = {
  body: z.strictObject(z.object(sectionsFieldsPatch).partial().shape),
  query: z.strictObject({}),
}

export const archiveSectionSchema = {
  body: z.strictObject(reason),
  query: z.strictObject({}),
}

export const listSubjectsSchema = discoverySchema(
  { ...visibility, id: exactId, classId: exactId, q: prefix },
  ['nameAsc', 'codeAsc'],
)

export const getSubjectSchema = {
  body: z.strictObject({}),
  query: z.strictObject({}),
}

export const createSubjectSchema = {
  body: z.strictObject(subjectsFields),
  query: z.strictObject({}),
}

export const updateSubjectSchema = {
  body: z.strictObject(z.object(subjectsFieldsPatch).partial().shape),
  query: z.strictObject({}),
}

export const archiveSubjectSchema = {
  body: z.strictObject(reason),
  query: z.strictObject({}),
}

export const listEnrollmentsSchema = discoverySchema(
  { ...visibility, id: exactId, sectionId: exactId, studentId: exactId, sessionId: exactId, q: prefix },
  ['rollNoAsc'],
)

export const getEnrollmentSchema = {
  body: z.strictObject({}),
  query: z.strictObject({}),
}

export const createEnrollmentSchema = {
  body: z.strictObject(enrollmentsFields),
  query: z.strictObject({}),
}

export const updateEnrollmentSchema = {
  body: z.strictObject(z.object(enrollmentsFieldsPatch).partial().shape),
  query: z.strictObject({}),
}

export const archiveEnrollmentSchema = {
  body: z.strictObject(reason),
  query: z.strictObject({}),
}

export const listAllocationsSchema = discoverySchema(
  { ...visibility, id: exactId, sectionId: exactId, teacherId: exactId, subjectId: exactId },
)

export const getAllocationSchema = {
  body: z.strictObject({}),
  query: z.strictObject({}),
}

export const createAllocationSchema = {
  body: z.strictObject(allocationsFields),
  query: z.strictObject({}),
}

export const updateAllocationSchema = {
  body: z.strictObject(z.object(allocationsFieldsPatch).partial().shape),
  query: z.strictObject({}),
}

export const archiveAllocationSchema = {
  body: z.strictObject(reason),
  query: z.strictObject({}),
}

export const listTimetablesSchema = discoverySchema({
  ...visibility, id: exactId, sectionId: exactId, subjectId: exactId, sessionId: exactId, teacherId: exactId,
  day: z.enum(['1', '2', '3', '4', '5', '6']).transform(Number).optional(),
  period: z.enum(['1', '2', '3', '4', '5', '6', '7', '8']).transform(Number).optional(),
}, ['slotAsc'])

export const getTimetableSchema = {
  body: z.strictObject({}),
  query: z.strictObject({}),
}

export const createTimetableSchema = {
  body: z.strictObject(timetablesFields),
  query: z.strictObject({}),
}

export const updateTimetableSchema = {
  body: z.strictObject(z.object(timetablesFieldsPatch).partial().shape),
  query: z.strictObject({}),
}

export const archiveTimetableSchema = {
  body: z.strictObject(reason),
  query: z.strictObject({}),
}

export const listExamsSchema = dateRange(discoverySchema({
  ...visibility, id: exactId, sectionId: exactId, subjectId: exactId, published: booleanFilter,
  dateFrom: date.optional(), dateTo: date.optional(), q: prefix,
}, ['dateAsc']))

export const getExamSchema = {
  body: z.strictObject({}),
  query: z.strictObject({}),
}

export const createExamSchema = {
  body: z.strictObject(examsFields),
  query: z.strictObject({}),
}

export const updateExamSchema = {
  body: z.strictObject(z.object(examsFieldsPatch).partial().shape),
  query: z.strictObject({}),
}

export const archiveExamSchema = {
  body: z.strictObject(reason),
  query: z.strictObject({}),
}

export const publishExamSchema = {
  body: z.strictObject({}),
  query: z.strictObject({}),
}

export { restoreResourceSchema }
export const restoreSectionSchema = {
  body: z.strictObject({ ...reason, confirmedClassTeacherId: id.optional() }),
  query: z.strictObject({}),
}
