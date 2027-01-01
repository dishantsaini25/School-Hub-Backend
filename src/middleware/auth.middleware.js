import { identify, identifyForCurrentDeviceLogout } from '../services/auth.service.js'
import { check } from '../utils/error.util.js'

// Role checks admit callers to a route. Services still enforce access to individual records.
export function authorize(access, { currentDeviceLogout = false } = {}) {
  return async (req, res, next) => {
    // Handlers with their own signature or status token verify it separately.
    if (['public', 'signed', 'applicant'].includes(access)) return next()
    if (access === 'payer' && req.get('X-Status-Token')) return next()

    const token = req.get('Authorization')?.match(/^Bearer (.+)$/)?.[1]
    req.actor = await (currentDeviceLogout ? identifyForCurrentDeviceLogout(token) : identify(token))
    const roles = access === 'payer' ? ['parent'] : access.split('|')
    check(
      access === 'any' || roles.includes(req.actor.role),
      403,
      'Role denied',
    )
    next()
  }
}
