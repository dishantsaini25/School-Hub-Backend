import express from 'express'
import * as teacherController from '../controllers/teacher.controller.js'
import { authorize } from '../middleware/auth.middleware.js'
import { limiter } from '../middleware/rateLimit.middleware.js'
import { validateRequest } from '../middleware/validate.middleware.js'
import {
  listTeacherClassesSchema,
  teacherDashboardCountsSchema,
  listTeacherRosterSchema,
  subjectRosterSchema,
  listTeacherTimetableSchema,
  listTeacherExamsSchema,
  listTeacherAssignmentsSchema,
  getTeacherAssignmentSchema,
  createTeacherAssignmentSchema,
  updateTeacherAssignmentSchema,
  archiveTeacherAssignmentSchema,
  listTeacherSubmissionsSchema,
  listTeacherResourcesSchema,
  getTeacherResourceSchema,
  createTeacherResourceSchema,
  updateTeacherResourceSchema,
  archiveTeacherResourceSchema,
  listAttendanceSchema,
  createAttendanceSchema,
  correctAttendanceSchema,
  listMarksSchema,
  createMarksSchema,
  correctMarkSchema,
  listTeacherLeavesSchema,
  decideTeacherLeaveSchema,
  openConversationSchema,
  listConversationsSchema,
  listMessagesSchema,
  sendMessageSchema,
  markConversationReadSchema,
  listNotificationsSchema,
  markNotificationReadSchema,
  sendAnnouncementSchema,
  listKnowledgeSchema,
  archiveKnowledgeSchema,
  gradeSubmissionSchema,
  ingestKnowledgeSchema,
} from '../validators/teacher.validator.js'

export const teacherRouter = express.Router()
const validateSubjectRoster = validateRequest(subjectRosterSchema)
const validateRosterMode = validateRequest(listTeacherRosterSchema)

teacherRouter.get(
  '/teacher/classes',
  authorize('teacher'),
  validateRequest(listTeacherClassesSchema),
  teacherController.listTeacherClasses,
)

teacherRouter.get(
  '/teacher/class-teacher-sections',
  authorize('teacher'),
  validateRequest(listTeacherClassesSchema),
  teacherController.listClassTeacherSections,
)

teacherRouter.get(
  '/teacher/dashboard',
  authorize('teacher'),
  validateRequest(teacherDashboardCountsSchema),
  teacherController.teacherDashboardCounts,
)

teacherRouter.get(
  '/teacher/classes/:id/students',
  authorize('teacher'),
  (req, res, next) => (req.query.mode === undefined ? validateSubjectRoster : validateRosterMode)(req, res, next),
  teacherController.listTeacherRoster,
)

teacherRouter.get(
  '/teacher/timetable',
  authorize('teacher'),
  validateRequest(listTeacherTimetableSchema),
  teacherController.listTeacherTimetable,
)

teacherRouter.get(
  '/teacher/exams',
  authorize('teacher'),
  validateRequest(listTeacherExamsSchema),
  teacherController.listTeacherExams,
)

teacherRouter.get(
  '/teacher/assignments',
  authorize('teacher'),
  validateRequest(listTeacherAssignmentsSchema),
  teacherController.listTeacherAssignments,
)

teacherRouter.get(
  '/teacher/assignments/:id',
  authorize('teacher'),
  validateRequest(getTeacherAssignmentSchema),
  teacherController.getTeacherAssignment,
)

teacherRouter.post(
  '/teacher/assignments',
  authorize('teacher'),
  validateRequest(createTeacherAssignmentSchema),
  teacherController.createTeacherAssignment,
)

teacherRouter.patch(
  '/teacher/assignments/:id',
  authorize('teacher'),
  validateRequest(updateTeacherAssignmentSchema),
  teacherController.updateTeacherAssignment,
)

teacherRouter.delete(
  '/teacher/assignments/:id',
  authorize('teacher'),
  validateRequest(archiveTeacherAssignmentSchema),
  teacherController.archiveTeacherAssignment,
)

teacherRouter.get(
  '/teacher/assignments/:id/submissions',
  authorize('teacher'),
  validateRequest(listTeacherSubmissionsSchema),
  teacherController.listTeacherSubmissions,
)

teacherRouter.get(
  '/teacher/resources',
  authorize('teacher'),
  validateRequest(listTeacherResourcesSchema),
  teacherController.listTeacherResources,
)

teacherRouter.get(
  '/teacher/resources/:id',
  authorize('teacher'),
  validateRequest(getTeacherResourceSchema),
  teacherController.getTeacherResource,
)

teacherRouter.post(
  '/teacher/resources',
  authorize('teacher'),
  validateRequest(createTeacherResourceSchema),
  teacherController.createTeacherResource,
)

teacherRouter.patch(
  '/teacher/resources/:id',
  authorize('teacher'),
  validateRequest(updateTeacherResourceSchema),
  teacherController.updateTeacherResource,
)

teacherRouter.delete(
  '/teacher/resources/:id',
  authorize('teacher'),
  validateRequest(archiveTeacherResourceSchema),
  teacherController.archiveTeacherResource,
)

teacherRouter.get(
  '/teacher/attendance',
  authorize('teacher'),
  validateRequest(listAttendanceSchema),
  teacherController.listAttendance,
)

teacherRouter.post(
  '/teacher/attendance/bulk',
  authorize('teacher'),
  validateRequest(createAttendanceSchema),
  teacherController.createAttendance,
)

teacherRouter.patch(
  '/teacher/attendance/:id',
  authorize('teacher'),
  validateRequest(correctAttendanceSchema),
  teacherController.correctAttendance,
)

teacherRouter.get(
  '/teacher/marks',
  authorize('teacher'),
  validateRequest(listMarksSchema),
  teacherController.listMarks,
)

teacherRouter.post(
  '/teacher/marks/bulk',
  authorize('teacher'),
  validateRequest(createMarksSchema),
  teacherController.createMarks,
)

teacherRouter.patch(
  '/teacher/marks/:id',
  authorize('teacher'),
  validateRequest(correctMarkSchema),
  teacherController.correctMark,
)

teacherRouter.get(
  '/teacher/leaves',
  authorize('teacher'),
  validateRequest(listTeacherLeavesSchema),
  teacherController.listTeacherLeaves,
)

teacherRouter.patch(
  '/teacher/leaves/:id',
  authorize('teacher'),
  validateRequest(decideTeacherLeaveSchema),
  teacherController.decideTeacherLeave,
)

teacherRouter.post(
  '/chat/conversations',
  authorize('student|parent'),
  validateRequest(openConversationSchema),
  teacherController.openConversation,
)

teacherRouter.get(
  '/chat/conversations',
  authorize('student|parent|teacher'),
  validateRequest(listConversationsSchema),
  teacherController.listConversations,
)

teacherRouter.get(
  '/chat/conversations/:id/messages',
  authorize('student|parent|teacher'),
  validateRequest(listMessagesSchema),
  teacherController.listMessages,
)

teacherRouter.post(
  '/chat/conversations/:id/messages',
  limiter(60),
  authorize('student|parent|teacher'),
  validateRequest(sendMessageSchema),
  teacherController.sendMessage,
)

teacherRouter.patch(
  '/chat/conversations/:id/read',
  authorize('student|parent|teacher'),
  validateRequest(markConversationReadSchema),
  teacherController.markConversationRead,
)

teacherRouter.get(
  '/notifications',
  authorize('any'),
  validateRequest(listNotificationsSchema),
  teacherController.listNotifications,
)

teacherRouter.patch(
  '/notifications/:id/read',
  authorize('any'),
  validateRequest(markNotificationReadSchema),
  teacherController.markNotificationRead,
)

teacherRouter.post(
  '/admin/announcements',
  authorize('admin'),
  validateRequest(sendAnnouncementSchema),
  teacherController.sendAnnouncement,
)

teacherRouter.get(
  '/admin/knowledge',
  authorize('admin'),
  validateRequest(listKnowledgeSchema),
  teacherController.listKnowledge,
)

teacherRouter.delete(
  '/admin/knowledge/:id',
  authorize('admin'),
  validateRequest(archiveKnowledgeSchema),
  teacherController.archiveKnowledge,
)

teacherRouter.patch(
  '/teacher/submissions/:id',
  authorize('teacher'),
  validateRequest(gradeSubmissionSchema),
  teacherController.gradeSubmission,
)

teacherRouter.post(
  '/admin/knowledge',
  limiter(4),
  authorize('admin'),
  validateRequest(ingestKnowledgeSchema),
  teacherController.ingestKnowledge,
)
