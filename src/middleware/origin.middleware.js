import { env, origins } from '../config/env.js'
import { check } from '../utils/error.util.js'

export function allowOrigin(req, res, next) {
  const originsSent = req.headersDistinct.origin
  check(!originsSent || (originsSent.length === 1 && origins.includes(originsSent[0])), 403, 'Origin denied')
  res.set('Cache-Control', 'no-store')
  next()
}

// The public site is an allowed origin elsewhere, but browser auth requests belong to the portal.
export function authOrigin(req, res, next) {
  const origin = req.get('Origin')
  check(!origin || origin === env.PORTAL, 403)
  if (env.PORTAL_PROXY_REQUIRED === '1' && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    check(origin === env.PORTAL, 403, 'Origin denied')
    return requirePortalMarker(req, res, next)
  }
  next()
}

export function requirePortalMarker(req, res, next) {
  const marker = req.headersDistinct['x-portal']
  check(marker?.length === 1 && marker[0] === '1', 403, 'Portal header required')
  next()
}
