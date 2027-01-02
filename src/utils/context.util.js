import { env } from '../config/env.js'
import { enquiryHeadersSchema } from '../validators/cms.validator.js'
import { check } from './error.util.js'

// Keep authenticated identity separate from client input. Only opt-in flows receive token material.
export function requestContext(req, res, options = {}) {
  const { key, body, query } = res.locals.validated
  const input = { actor: req.actor, key, body, query, network: req.schoolNetwork ?? req.ip ?? 'unknown' }
  if (options.refresh === true) {
    input.refreshToken = req.cookies?.school || ''
    input.portalHeader = req.get('X-Portal')
  }
  if (options.applicant === true) {
    input.statusToken = req.get('X-Status-Token')
  }
  if (options.enquiry === true) {
    const headers = {
      'idempotency-key': req.headersDistinct['idempotency-key'],
      'x-enquiry-token': req.headersDistinct['x-enquiry-token'],
    }
    if (Object.values(headers).some(Boolean) || req.method === 'GET' || env.ENQUIRY_IDEMPOTENCY_REQUIRED === '1') {
      const result = enquiryHeadersSchema.safeParse(headers)
      check(result.success, req.method === 'GET' ? 404 : 400, 'Enquiry unavailable')
      input.enquiryProof = { key: headers['idempotency-key'][0], token: headers['x-enquiry-token'][0] }
    }
  }
  return input
}
