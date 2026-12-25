import express from 'express'
import * as academicsController from '../controllers/academics.controller.js'
import { authorize } from '../middleware/auth.middleware.js'
import { validateRequest } from '../middleware/validate.middleware.js'
import {
  listAcademicSessionsSchema,
  getAcademicSessionSchema,
  createAcademicSessionSchema,
  updateAcademicSessionSchema,
  archiveAcademicSessionSchema,
  listClassesSchema,
  getClassSchema,
  createClassSchema,
  updateClassSchema,
  archiveClassSchema,
  listSectionsSchema,
  getSectionSchema,
  createSectionSchema,
  updateSectionSchema,
  archiveSectionSchema,
  listSubjectsSchema,
  getSubjectSchema,
  createSubjectSchema,
  updateSubjectSchema,
  archiveSubjectSchema,
  restoreResourceSchema,
  restoreSectionSchema,
  listEnrollmentsSchema,
  getEnrollmentSchema,
  createEnrollmentSchema,
  updateEnrollmentSchema,
  archiveEnrollmentSchema,
  listAllocationsSchema,
  getAllocationSchema,
  createAllocationSchema,
  updateAllocationSchema,
  archiveAllocationSchema,
  listTimetablesSchema,
  getTimetableSchema,
  createTimetableSchema,
  updateTimetableSchema,
  archiveTimetableSchema,
  listExamsSchema,
  getExamSchema,
  createExamSchema,
  updateExamSchema,
  archiveExamSchema,
  publishExamSchema,
} from '../validators/academics.validator.js'

export const academicsRouter = express.Router()

academicsRouter.get(
  '/admin/sessions',
  authorize('admin'),
  validateRequest(listAcademicSessionsSchema),
  academicsController.listAcademicSessions,
)

academicsRouter.get(
  '/admin/sessions/:id',
  authorize('admin'),
  validateRequest(getAcademicSessionSchema),
  academicsController.getAcademicSession,
)

academicsRouter.post(
  '/admin/sessions',
  authorize('admin'),
  validateRequest(createAcademicSessionSchema),
  academicsController.createAcademicSession,
)

academicsRouter.patch(
  '/admin/sessions/:id',
  authorize('admin'),
  validateRequest(updateAcademicSessionSchema),
  academicsController.updateAcademicSession,
)

academicsRouter.delete(
  '/admin/sessions/:id',
  authorize('admin'),
  validateRequest(archiveAcademicSessionSchema),
  academicsController.archiveAcademicSession,
)

academicsRouter.post(
  '/admin/sessions/:id/restore',
  authorize('admin'),
  validateRequest(restoreResourceSchema),
  academicsController.restoreAcademicSession,
)

academicsRouter.get(
  '/admin/classes',
  authorize('admin'),
  validateRequest(listClassesSchema),
  academicsController.listClasses,
)

academicsRouter.get(
  '/admin/classes/:id',
  authorize('admin'),
  validateRequest(getClassSchema),
  academicsController.getClass,
)

academicsRouter.post(
  '/admin/classes',
  authorize('admin'),
  validateRequest(createClassSchema),
  academicsController.createClass,
)

academicsRouter.patch(
  '/admin/classes/:id',
  authorize('admin'),
  validateRequest(updateClassSchema),
  academicsController.updateClass,
)

academicsRouter.delete(
  '/admin/classes/:id',
  authorize('admin'),
  validateRequest(archiveClassSchema),
  academicsController.archiveClass,
)

academicsRouter.post(
  '/admin/classes/:id/restore',
  authorize('admin'),
  validateRequest(restoreResourceSchema),
  academicsController.restoreClass,
)

academicsRouter.get(
  '/admin/sections',
  authorize('admin'),
  validateRequest(listSectionsSchema),
  academicsController.listSections,
)

academicsRouter.get(
  '/admin/sections/:id',
  authorize('admin'),
  validateRequest(getSectionSchema),
  academicsController.getSection,
)

academicsRouter.post(
  '/admin/sections',
  authorize('admin'),
  validateRequest(createSectionSchema),
  academicsController.createSection,
)

academicsRouter.patch(
  '/admin/sections/:id',
  authorize('admin'),
  validateRequest(updateSectionSchema),
  academicsController.updateSection,
)

academicsRouter.delete(
  '/admin/sections/:id',
  authorize('admin'),
  validateRequest(archiveSectionSchema),
  academicsController.archiveSection,
)

academicsRouter.post(
  '/admin/sections/:id/restore',
  authorize('admin'),
  validateRequest(restoreSectionSchema),
  academicsController.restoreSection,
)

academicsRouter.get(
  '/admin/subjects',
  authorize('admin'),
  validateRequest(listSubjectsSchema),
  academicsController.listSubjects,
)

academicsRouter.get(
  '/admin/subjects/:id',
  authorize('admin'),
  validateRequest(getSubjectSchema),
  academicsController.getSubject,
)

academicsRouter.post(
  '/admin/subjects',
  authorize('admin'),
  validateRequest(createSubjectSchema),
  academicsController.createSubject,
)

academicsRouter.patch(
  '/admin/subjects/:id',
  authorize('admin'),
  validateRequest(updateSubjectSchema),
  academicsController.updateSubject,
)

academicsRouter.delete(
  '/admin/subjects/:id',
  authorize('admin'),
  validateRequest(archiveSubjectSchema),
  academicsController.archiveSubject,
)

academicsRouter.post(
  '/admin/subjects/:id/restore',
  authorize('admin'),
  validateRequest(restoreResourceSchema),
  academicsController.restoreSubject,
)

academicsRouter.get(
  '/admin/enrollments',
  authorize('admin'),
  validateRequest(listEnrollmentsSchema),
  academicsController.listEnrollments,
)

academicsRouter.get(
  '/admin/enrollments/:id',
  authorize('admin'),
  validateRequest(getEnrollmentSchema),
  academicsController.getEnrollment,
)

academicsRouter.post(
  '/admin/enrollments',
  authorize('admin'),
  validateRequest(createEnrollmentSchema),
  academicsController.createEnrollment,
)

academicsRouter.patch(
  '/admin/enrollments/:id',
  authorize('admin'),
  validateRequest(updateEnrollmentSchema),
  academicsController.updateEnrollment,
)

academicsRouter.delete(
  '/admin/enrollments/:id',
  authorize('admin'),
  validateRequest(archiveEnrollmentSchema),
  academicsController.archiveEnrollment,
)

academicsRouter.get(
  '/admin/allocations',
  authorize('admin'),
  validateRequest(listAllocationsSchema),
  academicsController.listAllocations,
)

academicsRouter.get(
  '/admin/allocations/:id',
  authorize('admin'),
  validateRequest(getAllocationSchema),
  academicsController.getAllocation,
)

academicsRouter.post(
  '/admin/allocations',
  authorize('admin'),
  validateRequest(createAllocationSchema),
  academicsController.createAllocation,
)

academicsRouter.patch(
  '/admin/allocations/:id',
  authorize('admin'),
  validateRequest(updateAllocationSchema),
  academicsController.updateAllocation,
)

academicsRouter.delete(
  '/admin/allocations/:id',
  authorize('admin'),
  validateRequest(archiveAllocationSchema),
  academicsController.archiveAllocation,
)

academicsRouter.get(
  '/admin/timetables',
  authorize('admin'),
  validateRequest(listTimetablesSchema),
  academicsController.listTimetables,
)

academicsRouter.get(
  '/admin/timetables/:id',
  authorize('admin'),
  validateRequest(getTimetableSchema),
  academicsController.getTimetable,
)

academicsRouter.post(
  '/admin/timetables',
  authorize('admin'),
  validateRequest(createTimetableSchema),
  academicsController.createTimetable,
)

academicsRouter.patch(
  '/admin/timetables/:id',
  authorize('admin'),
  validateRequest(updateTimetableSchema),
  academicsController.updateTimetable,
)

academicsRouter.delete(
  '/admin/timetables/:id',
  authorize('admin'),
  validateRequest(archiveTimetableSchema),
  academicsController.archiveTimetable,
)

academicsRouter.get(
  '/admin/exams',
  authorize('admin'),
  validateRequest(listExamsSchema),
  academicsController.listExams,
)

academicsRouter.get(
  '/admin/exams/:id',
  authorize('admin'),
  validateRequest(getExamSchema),
  academicsController.getExam,
)

academicsRouter.post(
  '/admin/exams',
  authorize('admin'),
  validateRequest(createExamSchema),
  academicsController.createExam,
)

academicsRouter.patch(
  '/admin/exams/:id',
  authorize('admin'),
  validateRequest(updateExamSchema),
  academicsController.updateExam,
)

academicsRouter.delete(
  '/admin/exams/:id',
  authorize('admin'),
  validateRequest(archiveExamSchema),
  academicsController.archiveExam,
)

academicsRouter.patch(
  '/admin/exams/:id/publish',
  authorize('admin'),
  validateRequest(publishExamSchema),
  academicsController.publishExam,
)
