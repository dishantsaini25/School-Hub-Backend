import { sendSuccess } from '../utils/response.util.js'

export function health(req, res) {
  return sendSuccess(res, 200, { status: 'up' })
}
