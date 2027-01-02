import express from 'express'
import * as studentController from '../controllers/student.controller.js'
import { authorize } from '../middleware/auth.middleware.js'
import { validateRequest } from '../middleware/validate.middleware.js'
import {
  getStudentAcademicSessionsSchema,
  listStudentLeavesSchema,
  getStudentDashboardSchema,
  getStudentAttendanceSchema,
  getStudentTimetableSchema,
  getStudentExamsSchema,
  getStudentResultsSchema,
  getStudentTeachersSchema,
  getStudentAssignmentsSchema,
  getStudentProfileSchema,
  getStudentResourcesSchema,
  createStudentSubmissionSchema,
} from '../validators/student.validator.js'

export const studentRouter = express.Router()

studentRouter.get(
  '/student/academic-sessions',
  authorize('student'),
  validateRequest(getStudentAcademicSessionsSchema),
  studentController.getStudentAcademicSessions,
)

studentRouter.get(
  '/student/leaves',
  authorize('student'),
  validateRequest(listStudentLeavesSchema),
  studentController.listStudentLeaves,
)

studentRouter.get(
  '/student/dashboard',
  authorize('student'),
  validateRequest(getStudentDashboardSchema),
  studentController.getStudentDashboard,
)

studentRouter.get(
  '/student/attendance',
  authorize('student'),
  validateRequest(getStudentAttendanceSchema),
  studentController.getStudentAttendance,
)

studentRouter.get(
  '/student/timetable',
  authorize('student'),
  validateRequest(getStudentTimetableSchema),
  studentController.getStudentTimetable,
)

studentRouter.get(
  '/student/exams',
  authorize('student'),
  validateRequest(getStudentExamsSchema),
  studentController.getStudentExams,
)

studentRouter.get(
  '/student/results',
  authorize('student'),
  validateRequest(getStudentResultsSchema),
  studentController.getStudentResults,
)

studentRouter.get(
  '/student/teachers',
  authorize('student'),
  validateRequest(getStudentTeachersSchema),
  studentController.getStudentTeachers,
)

studentRouter.get(
  '/student/assignments',
  authorize('student'),
  validateRequest(getStudentAssignmentsSchema),
  studentController.getStudentAssignments,
)

studentRouter.get(
  '/student/profile',
  authorize('student'),
  validateRequest(getStudentProfileSchema),
  studentController.getStudentProfile,
)

studentRouter.get(
  '/student/resources',
  authorize('student'),
  validateRequest(getStudentResourcesSchema),
  studentController.getStudentResources,
)

studentRouter.post(
  '/student/assignments/:id/submissions',
  authorize('student'),
  validateRequest(createStudentSubmissionSchema),
  studentController.createStudentSubmission,
)
