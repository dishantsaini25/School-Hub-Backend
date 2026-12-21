import { z } from 'zod'
import { date, id, pages, positive, reason, text } from './common.validator.js'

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

export const listAcademicSessionsSchema = {
  body: z.strictObject({}),
  query: z.strictObject(pages),
}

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

export const listClassesSchema = {
  body: z.strictObject({}),
  query: z.strictObject(pages),
}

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

export const listSectionsSchema = {
  body: z.strictObject({}),
  query: z.strictObject(pages),
}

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

export const listSubjectsSchema = {
  body: z.strictObject({}),
  query: z.strictObject(pages),
}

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

export const listEnrollmentsSchema = {
  body: z.strictObject({}),
  query: z.strictObject(pages),
}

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

export const listAllocationsSchema = {
  body: z.strictObject({}),
  query: z.strictObject(pages),
}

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

export const listTimetablesSchema = {
  body: z.strictObject({}),
  query: z.strictObject(pages),
}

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

export const listExamsSchema = {
  body: z.strictObject({}),
  query: z.strictObject(pages),
}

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
