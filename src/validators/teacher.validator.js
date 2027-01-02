import { id, date, long, positive, reason, role, text, pages } from '../validators/common.validator.js'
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
  url: z.url({ protocol: /^https$/ }).refine((value) => {
    const url = URL.parse(value)
    return url?.protocol !== 'https:' || (!url.username && !url.password)
  }, 'HTTPS URL must not contain credentials').optional(),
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

export const subjectRosterSchema = {
  body: z.strictObject({}),
  query: z.strictObject(rosterQueryFields),
}

export const listTeacherRosterSchema = {
  body: subjectRosterSchema.body,
  query: z.union([
    subjectRosterSchema.query,
    z.strictObject({ sectionId: id, mode: z.literal('daily') }),
  ]),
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
  body: z.strictObject({ status: attendanceStatus, ...reason, expectedRevision: z.int().nonnegative().optional() }),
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

// Day 4 routes share the strict empty body/query schema where no fields are accepted.
const empty = z.strictObject({})
const pageQuery = z.strictObject(pages)

export const openConversationSchema = {
  body: z.strictObject({ studentId: id, teacherId: id }),
  query: empty,
}
export const listConversationsSchema = {
  body: empty,
  query: z.strictObject({
    limit: z.string().regex(/^(?:[1-9][0-9]?|100)$/).transform(Number).optional(),
    cursor: z.string().regex(/^(?:v2\.[A-Za-z0-9_-]{64}|[A-Za-z0-9_-]{1,96}\.[A-Za-z0-9_-]{43})$/).optional(),
    studentId: id.optional(),
    teacherId: id.optional(),
  }),
}
export const listMessagesSchema = { body: empty, query: pageQuery }
export const sendMessageSchema = {
  body: z.strictObject({ text: long, clientMsgId: text }),
  query: empty,
}
export const markConversationReadSchema = { body: empty, query: empty }
export const listNotificationsSchema = { body: empty, query: pageQuery }
export const markNotificationReadSchema = { body: empty, query: empty }
export const sendAnnouncementSchema = {
  body: z.strictObject({ role, text: long }),
  query: empty,
}
export const listKnowledgeSchema = { body: empty, query: empty }
export const archiveKnowledgeSchema = { body: z.strictObject(reason), query: empty }

export const ingestKnowledgeSchema = {
  body: z.strictObject({
    title: text,
    category: z.enum(['faq', 'admission', 'fee', 'calendar', 'notice']),
    audience: z.enum(['admin', 'teacher', 'student', 'parent', 'all']),
    approved: z.literal(true),
    text: z.string().trim().min(10).max(12000),
  }),
  query: empty,
}

export const gradeSubmissionSchema = {
  body: z.strictObject({ marks: z.int().min(0).max(Number.MAX_SAFE_INTEGER), feedback: long }),
  query: empty,
}
