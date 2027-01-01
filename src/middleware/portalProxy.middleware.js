import { createHash, timingSafeEqual } from 'node:crypto'
import { isIP } from 'node:net'
import { env } from '../config/env.js'
import { check } from '../utils/error.util.js'

const hash = (value) => createHash('sha256').update(value).digest()
const credentialHeader = 'x-schoolhub-proxy-secret'
const addressHeader = 'x-schoolhub-client-ip'

export function portalProxy(req, _res, next) {
  const credential = req.headersDistinct[credentialHeader]
  const address = req.headersDistinct[addressHeader]
  if (env.PORTAL_PROXY_REQUIRED !== '1') {
    check(!credential && !address, 403, 'Request denied')
    return next()
  }
  const secret = env.PORTAL_PROXY_SECRET
  check(typeof secret === 'string' && /^[\x21-\x7e]{32,256}$/.test(secret), 503, 'Authentication temporarily unavailable')
  check(credential?.length === 1 && /^[\x21-\x7e]{32,256}$/.test(credential[0]) &&
    timingSafeEqual(hash(credential[0]), hash(secret)), 403, 'Request denied')
  check(address?.length === 1 && isIP(address[0]), 403, 'Request denied')
  req.schoolNetwork = address[0]
  next()
}
