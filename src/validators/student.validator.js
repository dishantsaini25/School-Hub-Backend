import { z } from 'zod'
import { id, long } from './common.validator.js'

const readQuery = { sessionId: id.optional() }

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
