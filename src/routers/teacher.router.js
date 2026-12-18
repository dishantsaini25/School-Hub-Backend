import express from 'express'
import * as teacherController from '../controllers/teacher.controller.js'
import { authorize } from '../middleware/auth.middleware.js'
import { validateRequest } from '../middleware/validate.middleware.js'
import {
  listTeacherClassesSchema,
  teacherDashboardCountsSchema,
  listTeacherRosterSchema,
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
} from '../validators/teacher.validator.js'

export const teacherRouter = express.Router()

teacherRouter.get(
  '/teacher/classes',
  authorize('teacher'),
  validateRequest(listTeacherClassesSchema),
  teacherController.listTeacherClasses,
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
  validateRequest(listTeacherRosterSchema),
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
