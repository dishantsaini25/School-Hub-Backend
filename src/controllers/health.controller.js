import { sendSuccess } from '../utils/response.util.js'
import { databaseReady } from '../config/database.js'
import { check } from '../utils/error.util.js'

export function health(req, res) {
  return sendSuccess(res, 200, { status: 'up' })
}

export async function ready(req, res) {
  check(await databaseReady(), 503, 'Service unavailable')
  return sendSuccess(res, 200, { status: 'ready' })
}
