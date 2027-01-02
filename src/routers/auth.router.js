import express from 'express'
import * as authController from '../controllers/auth.controller.js'
import { authorize } from '../middleware/auth.middleware.js'
import { limiter } from '../middleware/rateLimit.middleware.js'
import { validateRequest } from '../middleware/validate.middleware.js'
import { requirePortalMarker } from '../middleware/origin.middleware.js'
import {
  acceptInvitationSchema,
  changePasswordSchema,
  confirmEmailChangeSchema,
  emailChangeSchema,
  forgotPasswordSchema,
  loginSchema,
  logoutSchema,
  meSchema,
  refreshSchema,
  resetPasswordSchema,
} from '../validators/auth.validator.js'

export const authRouter = express.Router()

// Count malformed login attempts too by running the limiter before validation.
authRouter.post(
  '/auth/login',
  limiter(15),
  authorize('public'),
  validateRequest(loginSchema),
  authController.login,
)

authRouter.post(
  '/auth/refresh',
  limiter(30),
  authorize('public'),
  validateRequest(refreshSchema),
  authController.refresh,
)

authRouter.post(
  '/auth/logout',
  authorize('any', { currentDeviceLogout: true }),
  validateRequest(logoutSchema),
  authController.logout,
)

authRouter.get(
  '/auth/me',
  authorize('any'),
  validateRequest(meSchema),
  authController.me,
)

authRouter.patch(
  '/auth/password',
  authorize('any'),
  validateRequest(changePasswordSchema),
  authController.changePassword,
)

authRouter.post('/auth/accept-invitation', requirePortalMarker, authorize('public'),
  validateRequest(acceptInvitationSchema), authController.acceptInvitation)
authRouter.post('/auth/forgot-password', requirePortalMarker, authorize('public'),
  validateRequest(forgotPasswordSchema), authController.forgotPassword)
authRouter.post('/auth/reset-password', requirePortalMarker, authorize('public'),
  validateRequest(resetPasswordSchema), authController.resetPassword)
authRouter.post('/auth/email-change', requirePortalMarker, authorize('any'),
  validateRequest(emailChangeSchema), authController.requestEmailChange)
authRouter.post('/auth/confirm-email-change', requirePortalMarker, authorize('public'),
  validateRequest(confirmEmailChangeSchema), authController.confirmEmailChange)
authRouter.post('/auth/logout-all', requirePortalMarker, authorize('any'),
  validateRequest(logoutSchema), authController.logoutAll)
