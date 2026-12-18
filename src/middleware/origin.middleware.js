import { env, origins } from '../config/env.js'
import { check } from '../utils/error.util.js'

export function allowOrigin(req, res, next) {
  const origin = req.get('Origin')
  check(!origin || origins.includes(origin), 403, 'Origin denied')
  res.set('Cache-Control', 'no-store')
  next()
}

// The public site is an allowed origin elsewhere, but browser auth requests belong to the portal.
export function authOrigin(req, res, next) {
  const origin = req.get('Origin')
  check(!origin || origin === env.PORTAL, 403)
  next()
}
