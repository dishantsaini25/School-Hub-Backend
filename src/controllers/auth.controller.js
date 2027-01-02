import { accountResponse } from '../models/user.model.js'
import * as authService from '../services/auth.service.js'
import * as accountAction from '../services/accountAction.service.js'
import { requestContext } from '../utils/context.util.js'
import { applyEffects, sendSuccess } from '../utils/response.util.js'

// Wait for the session and audit to commit before sending the refresh cookie.
export async function login(req, res) {
  const input = requestContext(req, res)
  const outcome = await authService.login(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, { ...outcome.data, user: accountResponse(outcome.data.user) })
}

export async function refresh(req, res) {
  const input = requestContext(req, res, { refresh: true })
  const outcome = await authService.refresh(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, { ...outcome.data, user: accountResponse(outcome.data.user) })
}

export async function logout(req, res) {
  const input = requestContext(req, res)
  const outcome = await authService.logout(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function me(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, accountResponse(await authService.me(input)))
}

export async function changePassword(req, res) {
  const input = requestContext(req, res)
  const outcome = await authService.changePassword(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function acceptInvitation(req, res) {
  const outcome = await accountAction.acceptInvitation(requestContext(req, res))
  return sendSuccess(res, 200, outcome.data)
}

export async function forgotPassword(req, res) {
  return sendSuccess(res, 200, await accountAction.forgotPassword(requestContext(req, res)))
}

export async function resetPassword(req, res) {
  const outcome = await accountAction.resetPassword(requestContext(req, res))
  return sendSuccess(res, 200, outcome.data)
}

export async function requestEmailChange(req, res) {
  const outcome = await accountAction.requestEmailChange(requestContext(req, res))
  return sendSuccess(res, 200, outcome.data)
}

export async function confirmEmailChange(req, res) {
  const outcome = await accountAction.confirmEmailChange(requestContext(req, res))
  return sendSuccess(res, 200, outcome.data)
}

export async function logoutAll(req, res) {
  const outcome = await authService.logoutAll(requestContext(req, res))
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}
