import { id, date, long, positive, reason, text, pages } from '../validators/common.validator.js'
import { z } from 'zod'
import { states } from '../utils/attendanceStates.util.js'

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

const leaveDecisionFields = { status: z.enum(['approved', 'rejected']), note: text }

const attendanceStatus = z.enum(states)

const attendanceBulkFields = {
  sectionId: id,
  date,
  period: z.int().min(0).max(8),
  subjectId: id.optional(),
  entries: z.array(z.strictObject({ studentId: id, status: attendanceStatus })).min(1).max(100),
}

// The service checks the upper bound against the selected exam and enforces zero for absences.
const scoreFields = { marksObtained: z.int().min(0), isAbsent: z.boolean() }

const marksBulkFields = {
  examId: id,
  entries: z.array(z.strictObject({ studentId: id, ...scoreFields })).min(1).max(100),
}

export const listTeacherClassesSchema = {
  body: z.strictObject({}),
  query: z.strictObject({}),
}

export const teacherDashboardCountsSchema = {
  body: z.strictObject({}),
  query: z.strictObject({}),
}

export const listTeacherRosterSchema = {
  body: z.strictObject({}),
  query: z.strictObject(rosterQueryFields),
}

export const listTeacherTimetableSchema = {
  body: z.strictObject({}),
  query: z.strictObject({}),
}

export const listTeacherExamsSchema = {
  body: z.strictObject({}),
  query: z.strictObject({}),
}

export const listTeacherAssignmentsSchema = {
  body: z.strictObject({}),
  query: z.strictObject(pages),
}

export const getTeacherAssignmentSchema = {
  body: z.strictObject({}),
  query: z.strictObject({}),
}

export const createTeacherAssignmentSchema = {
  body: z.strictObject(assignmentCreateFields),
  query: z.strictObject({}),
}

export const updateTeacherAssignmentSchema = {
  body: z.strictObject(z.object(assignmentPatchFields).partial().shape),
  query: z.strictObject({}),
}

export const archiveTeacherAssignmentSchema = {
  body: z.strictObject(reason),
  query: z.strictObject({}),
}

export const listTeacherSubmissionsSchema = {
  body: z.strictObject({}),
  query: z.strictObject({}),
}

export const listTeacherResourcesSchema = {
  body: z.strictObject({}),
  query: z.strictObject(pages),
}

export const getTeacherResourceSchema = {
  body: z.strictObject({}),
  query: z.strictObject({}),
}

export const createTeacherResourceSchema = {
  body: z.strictObject(resourceCreateFields),
  query: z.strictObject({}),
}

export const updateTeacherResourceSchema = {
  body: z.strictObject(z.object(resourcePatchFields).partial().shape),
  query: z.strictObject({}),
}

export const archiveTeacherResourceSchema = {
  body: z.strictObject(reason),
  query: z.strictObject({}),
}

export const listAttendanceSchema = {
  body: z.strictObject({}),
  query: z.strictObject({}),
}

export const createAttendanceSchema = {
  body: z.strictObject(attendanceBulkFields),
  query: z.strictObject({}),
}

export const correctAttendanceSchema = {
  body: z.strictObject({ status: attendanceStatus, ...reason }),
  query: z.strictObject({}),
}

export const listMarksSchema = {
  body: z.strictObject({}),
  query: z.strictObject({}),
}

export const createMarksSchema = {
  body: z.strictObject(marksBulkFields),
  query: z.strictObject({}),
}

export const correctMarkSchema = {
  body: z.strictObject({ ...scoreFields, ...reason }),
  query: z.strictObject({}),
}

export const listTeacherLeavesSchema = {
  body: z.strictObject({}),
  query: z.strictObject({}),
}

export const decideTeacherLeaveSchema = {
  body: z.strictObject(leaveDecisionFields),
  query: z.strictObject({}),
}
