import { z } from 'zod'
import { check } from '../utils/error.util.js'

const errorCodes = {
  400: 'INVALID',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  429: 'LIMIT',
  500: 'INTERNAL',
  503: 'UNAVAILABLE',
}

// Duplicate keys and stale document versions both signal a conflict the client must resolve.
function errorStatus(error) {
  if (error.http) return error.http
  if (error.code === 11000 || error.name === 'VersionError') return 409
  if (
    error instanceof z.ZodError ||
    ['ValidationError', 'MulterError', 'CastError'].includes(error.name) ||
    [400, 413].includes(error.status)
  )
    return 400
  return 500
}

export function errors(error, req, res, next) {
  if (res.headersSent) return next(error)
  const status = errorStatus(error)
  const code = errorCodes[status]
  const fieldErrors = Object.fromEntries(
    (error.issues || []).map((issue) => [issue.path.join('.'), issue.message]),
  )
  if (status === 500) console.error(req.method, req.route?.path, error.name)
  res.status(status).json({
    success: false,
    code,
    message: error.http ? error.message : code,
    fieldErrors,
  })
}

export const notFound = () => check(false, 404, 'Unknown route')
