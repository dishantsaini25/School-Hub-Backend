import express from 'express'
import { health, ready } from '../controllers/health.controller.js'
import { authorize } from '../middleware/auth.middleware.js'
import { validateRequest } from '../middleware/validate.middleware.js'
import { healthSchema } from '../validators/health.validator.js'

export const healthRouter = express.Router()

healthRouter.get('/health', authorize('public'), validateRequest(healthSchema), health)
healthRouter.get('/ready', authorize('public'), validateRequest(healthSchema), ready)
