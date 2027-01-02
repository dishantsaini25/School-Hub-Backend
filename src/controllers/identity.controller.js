import { accountResponse } from '../models/user.model.js'
import * as identityService from '../services/identity.service.js'
import * as accountAction from '../services/accountAction.service.js'
import * as parentLinkService from '../services/parentLink.service.js'
import { requestContext } from '../utils/context.util.js'
import { applyEffects, sendList, sendSuccess } from '../utils/response.util.js'

function sendAccountList(res, { rows, pagination }) {
  return sendList(res, 200, { rows: rows.map(accountResponse), pagination })
}

export async function listUsers(req, res) {
  const input = requestContext(req, res)
  return sendAccountList(res, await identityService.listUsers(input))
}

export async function getUser(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, accountResponse(await identityService.getUser(input)))
}

export async function createUser(req, res) {
  const input = requestContext(req, res)
  const outcome = await identityService.createUser(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 201, accountResponse(outcome.data))
}

export async function inviteAccount(req, res) {
  const outcome = await accountAction.inviteAccount(requestContext(req, res))
  return sendSuccess(res, 201, outcome.data)
}

export async function resendInvitation(req, res) {
  const outcome = await accountAction.resendInvitation(requestContext(req, res))
  return sendSuccess(res, 200, outcome.data)
}

export async function updateUser(req, res) {
  const input = requestContext(req, res)
  const outcome = await identityService.updateUser(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, accountResponse(outcome.data))
}

export async function archiveUser(req, res) {
  const input = requestContext(req, res)
  const outcome = await identityService.archiveUser(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, accountResponse(outcome.data))
}

export async function restoreUser(req, res) {
  const outcome = await identityService.restoreUser(requestContext(req, res))
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, accountResponse(outcome.data))
}

export async function resetUserPassword(req, res) {
  const outcome = await identityService.resetUserPassword(requestContext(req, res))
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function listStudents(req, res) {
  const input = requestContext(req, res)
  return sendAccountList(res, await identityService.listStudents(input))
}

export async function getStudent(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, accountResponse(await identityService.getStudent(input)))
}

export async function createStudent(req, res) {
  const input = requestContext(req, res)
  const outcome = await identityService.createStudent(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 201, accountResponse(outcome.data))
}

export async function updateStudent(req, res) {
  const input = requestContext(req, res)
  const outcome = await identityService.updateStudent(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, accountResponse(outcome.data))
}

export async function archiveStudent(req, res) {
  const input = requestContext(req, res)
  const outcome = await identityService.archiveStudent(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, accountResponse(outcome.data))
}

export async function listTeachers(req, res) {
  const input = requestContext(req, res)
  return sendAccountList(res, await identityService.listTeachers(input))
}

export async function getTeacher(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, accountResponse(await identityService.getTeacher(input)))
}

export async function createTeacher(req, res) {
  const input = requestContext(req, res)
  const outcome = await identityService.createTeacher(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 201, accountResponse(outcome.data))
}

export async function updateTeacher(req, res) {
  const input = requestContext(req, res)
  const outcome = await identityService.updateTeacher(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, accountResponse(outcome.data))
}

export async function archiveTeacher(req, res) {
  const input = requestContext(req, res)
  const outcome = await identityService.archiveTeacher(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, accountResponse(outcome.data))
}

export async function listParents(req, res) {
  const input = requestContext(req, res)
  return sendAccountList(res, await identityService.listParents(input))
}

export async function getParent(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, accountResponse(await identityService.getParent(input)))
}

export async function createParent(req, res) {
  const input = requestContext(req, res)
  const outcome = await identityService.createParent(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 201, accountResponse(outcome.data))
}

export async function updateParent(req, res) {
  const input = requestContext(req, res)
  const outcome = await identityService.updateParent(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, accountResponse(outcome.data))
}

export async function archiveParent(req, res) {
  const input = requestContext(req, res)
  const outcome = await identityService.archiveParent(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, accountResponse(outcome.data))
}

export async function createParentLink(req, res) {
  const input = requestContext(req, res)
  const outcome = await parentLinkService.createParentLink(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 201, outcome.data)
}

export async function listParentLinks(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await parentLinkService.listParentLinks(input))
}

export async function browseParentLinks(req, res) {
  return sendList(res, 200, await parentLinkService.browseParentLinks(requestContext(req, res)))
}

export async function archiveParentLink(req, res) {
  const input = requestContext(req, res)
  const outcome = await parentLinkService.archiveParentLink(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function updateParentLink(req, res) {
  const outcome = await parentLinkService.updateParentLink(requestContext(req, res))
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function restoreParentLink(req, res) {
  const outcome = await parentLinkService.restoreParentLink(requestContext(req, res))
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}
