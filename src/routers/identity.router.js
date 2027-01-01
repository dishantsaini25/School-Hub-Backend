import express from 'express'
import * as identityController from '../controllers/identity.controller.js'
import { authorize } from '../middleware/auth.middleware.js'
import { validateRequest } from '../middleware/validate.middleware.js'
import {
  listUsersSchema,
  getUserSchema,
  createUserSchema,
  updateUserSchema,
  archiveUserSchema,
  restoreUserSchema,
  resetUserPasswordSchema,
  inviteAccountSchema,
  resendInvitationSchema,
  listStudentsSchema,
  getStudentSchema,
  createStudentSchema,
  updateStudentSchema,
  archiveStudentSchema,
  listTeachersSchema,
  getTeacherSchema,
  createTeacherSchema,
  updateTeacherSchema,
  archiveTeacherSchema,
  listParentsSchema,
  getParentSchema,
  createParentSchema,
  updateParentSchema,
  archiveParentSchema,
  createParentLinkSchema,
  listParentLinksSchema,
  browseParentLinksSchema,
  archiveParentLinkSchema,
  updateParentLinkSchema,
} from '../validators/identity.validator.js'

export const identityRouter = express.Router()

identityRouter.get(
  '/admin/users',
  authorize('admin'),
  validateRequest(listUsersSchema),
  identityController.listUsers,
)

identityRouter.get(
  '/admin/users/:id',
  authorize('admin'),
  validateRequest(getUserSchema),
  identityController.getUser,
)

identityRouter.post(
  '/admin/users',
  authorize('admin'),
  validateRequest(createUserSchema),
  identityController.createUser,
)

identityRouter.patch(
  '/admin/users/:id',
  authorize('admin'),
  validateRequest(updateUserSchema),
  identityController.updateUser,
)

identityRouter.delete(
  '/admin/users/:id',
  authorize('admin'),
  validateRequest(archiveUserSchema),
  identityController.archiveUser,
)

identityRouter.post(
  '/admin/users/:id/restore',
  authorize('admin'),
  validateRequest(restoreUserSchema),
  identityController.restoreUser,
)

identityRouter.patch(
  '/admin/users/:id/password',
  authorize('admin'),
  validateRequest(resetUserPasswordSchema),
  identityController.resetUserPassword,
)

identityRouter.post('/admin/users/invitations', authorize('admin'),
  validateRequest(inviteAccountSchema), identityController.inviteAccount)
identityRouter.post('/admin/users/:id/invitations/resend', authorize('admin'),
  validateRequest(resendInvitationSchema), identityController.resendInvitation)

identityRouter.get(
  '/admin/students',
  authorize('admin'),
  validateRequest(listStudentsSchema),
  identityController.listStudents,
)

identityRouter.get(
  '/admin/students/:id',
  authorize('admin'),
  validateRequest(getStudentSchema),
  identityController.getStudent,
)

identityRouter.post(
  '/admin/students',
  authorize('admin'),
  validateRequest(createStudentSchema),
  identityController.createStudent,
)

identityRouter.patch(
  '/admin/students/:id',
  authorize('admin'),
  validateRequest(updateStudentSchema),
  identityController.updateStudent,
)

identityRouter.delete(
  '/admin/students/:id',
  authorize('admin'),
  validateRequest(archiveStudentSchema),
  identityController.archiveStudent,
)

identityRouter.get(
  '/admin/teachers',
  authorize('admin'),
  validateRequest(listTeachersSchema),
  identityController.listTeachers,
)

identityRouter.get(
  '/admin/teachers/:id',
  authorize('admin'),
  validateRequest(getTeacherSchema),
  identityController.getTeacher,
)

identityRouter.post(
  '/admin/teachers',
  authorize('admin'),
  validateRequest(createTeacherSchema),
  identityController.createTeacher,
)

identityRouter.patch(
  '/admin/teachers/:id',
  authorize('admin'),
  validateRequest(updateTeacherSchema),
  identityController.updateTeacher,
)

identityRouter.delete(
  '/admin/teachers/:id',
  authorize('admin'),
  validateRequest(archiveTeacherSchema),
  identityController.archiveTeacher,
)

identityRouter.get(
  '/admin/parents',
  authorize('admin'),
  validateRequest(listParentsSchema),
  identityController.listParents,
)

identityRouter.get(
  '/admin/parents/:id',
  authorize('admin'),
  validateRequest(getParentSchema),
  identityController.getParent,
)

identityRouter.post(
  '/admin/parents',
  authorize('admin'),
  validateRequest(createParentSchema),
  identityController.createParent,
)

identityRouter.patch(
  '/admin/parents/:id',
  authorize('admin'),
  validateRequest(updateParentSchema),
  identityController.updateParent,
)

identityRouter.delete(
  '/admin/parents/:id',
  authorize('admin'),
  validateRequest(archiveParentSchema),
  identityController.archiveParent,
)

identityRouter.post(
  '/admin/parent-links',
  authorize('admin'),
  validateRequest(createParentLinkSchema),
  identityController.createParentLink,
)

identityRouter.get(
  '/admin/parent-links',
  authorize('admin'),
  validateRequest(listParentLinksSchema),
  identityController.listParentLinks,
)

identityRouter.get(
  '/admin/parent-links/browse',
  authorize('admin'),
  validateRequest(browseParentLinksSchema),
  identityController.browseParentLinks,
)

identityRouter.delete(
  '/admin/parent-links/:id',
  authorize('admin'),
  validateRequest(archiveParentLinkSchema),
  identityController.archiveParentLink,
)

identityRouter.patch(
  '/admin/parent-links/:id',
  authorize('admin'),
  validateRequest(updateParentLinkSchema),
  identityController.updateParentLink,
)

identityRouter.post(
  '/admin/parent-links/:id/restore',
  authorize('admin'),
  validateRequest(archiveParentLinkSchema),
  identityController.restoreParentLink,
)
