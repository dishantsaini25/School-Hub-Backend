import * as authService from '../services/auth.service.js'
import { requestContext } from '../utils/context.util.js'
import { applyEffects, sendSuccess } from '../utils/response.util.js'

// Wait for the session and audit to commit before sending the refresh cookie.
export async function login(req, res) {
  const input = requestContext(req, res)
  const outcome = await authService.login(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function refresh(req, res) {
  const input = requestContext(req, res, { refresh: true })
  const outcome = await authService.refresh(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function logout(req, res) {
  const input = requestContext(req, res)
  const outcome = await authService.logout(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function me(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await authService.me(input))
}

export async function changePassword(req, res) {
  const input = requestContext(req, res)
  const outcome = await authService.changePassword(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}
