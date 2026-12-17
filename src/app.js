import express from 'express'
import helmet from 'helmet'
import cors from 'cors'
import cookieParser from 'cookie-parser'
import { env, origins } from './config.js'
import { errors, limiter, router } from './http.js'
import { check } from './schema.js'
import './identity/routes.js'
import './identity/cms.js'
import './academics/routes.js'
import './communication/teacher.js'
import './family/routes.js'

export const app = express()
app.use(helmet(), cookieParser())
app.use((req, res, next) => {
  const origin = req.get('Origin')
  check(!origin || origins.includes(origin), 403, 'Origin denied')
  res.set('Cache-Control', 'no-store')
  next()
})
// Use Express path matching so the portal restriction follows the auth routes.
app.use('/api/v1/auth', (req, res, next) => {
  const origin = req.get('Origin')
  check(!origin || origin === env.PORTAL, 403)
  next()
})
app.use(cors({ origin: origins, credentials: true }), limiter(500))

// Preserve the original bytes for future webhook signature verification.
app.use(
  '/api/v1/payments/webhook',
  express.raw({ type: 'application/json', limit: '256kb' }),
)
app.use(express.json({ limit: '96kb' }))
app.use('/api/v1', router)
app.use(() => check(false, 404, 'Unknown route'))
app.use(errors)
