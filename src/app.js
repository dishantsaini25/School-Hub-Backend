import './models/index.js'
import express from 'express'
import helmet from 'helmet'
import cors from 'cors'
import cookieParser from 'cookie-parser'
import { origins } from './config/env.js'
import { errors, notFound } from './middleware/error.middleware.js'
import { allowOrigin, authOrigin } from './middleware/origin.middleware.js'
import { limiter } from './middleware/rateLimit.middleware.js'
import { portalProxy } from './middleware/portalProxy.middleware.js'
import { router } from './routers/index.js'

export const app = express()
app.use(helmet(), cookieParser())
app.use(allowOrigin)
// Use Express path matching so the portal restriction follows the auth routes.
app.use('/api/v1/auth', portalProxy, authOrigin)
app.use(cors({ origin: origins, credentials: true }), limiter(500))

// Preserve the original bytes for future webhook signature verification.
app.use(
  '/api/v1/payments/webhook',
  express.raw({ type: 'application/json', limit: '256kb' }),
)
app.use(express.json({ limit: '96kb' }))
// Domain routers declare paths relative to this single API prefix.
app.use('/api/v1', router)
app.use(notFound)
app.use(errors)
