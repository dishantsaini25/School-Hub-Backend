import express from 'express'
import helmet from 'helmet'
import cors from 'cors'
import cookieParser from 'cookie-parser'
import { env, origins } from './config.js'
import { errors, limiter, route, router } from './http.js'
import { check } from './schema.js'

route('GET', '/health', 'public', {}, 'status', () => ({ status: 'up' }))

export const app = express()
app.use(helmet(), cookieParser())
app.use((req, res, next) => {
  const origin = req.get('Origin')
  check(!origin || origins.includes(origin), 403, 'Origin denied')
  if (req.path.startsWith('/api/v1/auth/'))
    check(!origin || origin === env.PORTAL, 403)
  res.set('Cache-Control', 'no-store')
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
