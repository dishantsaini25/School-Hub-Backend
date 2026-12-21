import express from 'express'
import * as authController from '../controllers/auth.controller.js'
import { authorize } from '../middleware/auth.middleware.js'
import { limiter } from '../middleware/rateLimit.middleware.js'
import { validateRequest } from '../middleware/validate.middleware.js'
import {
  changePasswordSchema,
  loginSchema,
  logoutSchema,
  meSchema,
  refreshSchema,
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
  authorize('any'),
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
