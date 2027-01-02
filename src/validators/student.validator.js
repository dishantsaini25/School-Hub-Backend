import { z } from 'zod'
import { id, long, pages } from './common.validator.js'

const readQuery = { sessionId: id.optional() }

export const getStudentAcademicSessionsSchema = {
  body: z.strictObject({}),
  query: z.strictObject({ ...pages, limit: z.coerce.number().int().min(1).max(50).default(25) }),
}

export const listStudentLeavesSchema = {
  body: z.strictObject({}),
  query: z.strictObject({ ...pages, ...readQuery, limit: z.coerce.number().int().min(1).max(50).default(25) }),
}

export const getStudentDashboardSchema = {
  body: z.strictObject({}),
  query: z.strictObject(readQuery),
}

export const getStudentAttendanceSchema = {
  body: z.strictObject({}),
  query: z.strictObject(readQuery),
}

export const getStudentTimetableSchema = {
  body: z.strictObject({}),
  query: z.strictObject(readQuery),
}

export const getStudentExamsSchema = {
  body: z.strictObject({}),
  query: z.strictObject(readQuery),
}

export const getStudentResultsSchema = {
  body: z.strictObject({}),
  query: z.strictObject(readQuery),
}

export const getStudentTeachersSchema = {
  body: z.strictObject({}),
  query: z.strictObject(readQuery),
}

export const getStudentAssignmentsSchema = {
  body: z.strictObject({}),
  query: z.strictObject(readQuery),
}

export const getStudentProfileSchema = {
  body: z.strictObject({}),
  query: z.strictObject(readQuery),
}

export const getStudentResourcesSchema = {
  body: z.strictObject({}),
  query: z.strictObject(readQuery),
}

export const createStudentSubmissionSchema = {
  body: z.strictObject({ text: long }),
  query: z.strictObject({}),
}
