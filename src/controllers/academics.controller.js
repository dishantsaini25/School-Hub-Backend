import * as academicsService from '../services/academics.service.js'
import { requestContext } from '../utils/context.util.js'
import { applyEffects, sendList, sendSuccess } from '../utils/response.util.js'

export async function restoreAcademicSession(req, res) {
  const outcome = await academicsService.restoreAcademicSession(requestContext(req, res))
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function listAcademicSessions(req, res) {
  const input = requestContext(req, res)
  return sendList(res, 200, await academicsService.listAcademicSessions(input))
}

export async function getAcademicSession(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await academicsService.getAcademicSession(input))
}

export async function createAcademicSession(req, res) {
  const input = requestContext(req, res)
  const outcome = await academicsService.createAcademicSession(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 201, outcome.data)
}

export async function updateAcademicSession(req, res) {
  const input = requestContext(req, res)
  const outcome = await academicsService.updateAcademicSession(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function archiveAcademicSession(req, res) {
  const input = requestContext(req, res)
  const outcome = await academicsService.archiveAcademicSession(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function restoreClass(req, res) {
  const outcome = await academicsService.restoreClass(requestContext(req, res))
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function listClasses(req, res) {
  const input = requestContext(req, res)
  return sendList(res, 200, await academicsService.listClasses(input))
}

export async function getClass(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await academicsService.getClass(input))
}

export async function createClass(req, res) {
  const input = requestContext(req, res)
  const outcome = await academicsService.createClass(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 201, outcome.data)
}

export async function updateClass(req, res) {
  const input = requestContext(req, res)
  const outcome = await academicsService.updateClass(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function archiveClass(req, res) {
  const input = requestContext(req, res)
  const outcome = await academicsService.archiveClass(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function restoreSection(req, res) {
  const outcome = await academicsService.restoreSection(requestContext(req, res))
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function listSections(req, res) {
  const input = requestContext(req, res)
  return sendList(res, 200, await academicsService.listSections(input))
}

export async function getSection(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await academicsService.getSection(input))
}

export async function createSection(req, res) {
  const input = requestContext(req, res)
  const outcome = await academicsService.createSection(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 201, outcome.data)
}

export async function updateSection(req, res) {
  const input = requestContext(req, res)
  const outcome = await academicsService.updateSection(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function archiveSection(req, res) {
  const input = requestContext(req, res)
  const outcome = await academicsService.archiveSection(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function restoreSubject(req, res) {
  const outcome = await academicsService.restoreSubject(requestContext(req, res))
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function listSubjects(req, res) {
  const input = requestContext(req, res)
  return sendList(res, 200, await academicsService.listSubjects(input))
}

export async function getSubject(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await academicsService.getSubject(input))
}

export async function createSubject(req, res) {
  const input = requestContext(req, res)
  const outcome = await academicsService.createSubject(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 201, outcome.data)
}

export async function updateSubject(req, res) {
  const input = requestContext(req, res)
  const outcome = await academicsService.updateSubject(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function archiveSubject(req, res) {
  const input = requestContext(req, res)
  const outcome = await academicsService.archiveSubject(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function listEnrollments(req, res) {
  const input = requestContext(req, res)
  return sendList(res, 200, await academicsService.listEnrollments(input))
}

export async function getEnrollment(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await academicsService.getEnrollment(input))
}

export async function createEnrollment(req, res) {
  const input = requestContext(req, res)
  const outcome = await academicsService.createEnrollment(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 201, outcome.data)
}

export async function updateEnrollment(req, res) {
  const input = requestContext(req, res)
  const outcome = await academicsService.updateEnrollment(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function archiveEnrollment(req, res) {
  const input = requestContext(req, res)
  const outcome = await academicsService.archiveEnrollment(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function listAllocations(req, res) {
  const input = requestContext(req, res)
  return sendList(res, 200, await academicsService.listAllocations(input))
}

export async function getAllocation(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await academicsService.getAllocation(input))
}

export async function createAllocation(req, res) {
  const input = requestContext(req, res)
  const outcome = await academicsService.createAllocation(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 201, outcome.data)
}

export async function updateAllocation(req, res) {
  const input = requestContext(req, res)
  const outcome = await academicsService.updateAllocation(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function archiveAllocation(req, res) {
  const input = requestContext(req, res)
  const outcome = await academicsService.archiveAllocation(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function listTimetables(req, res) {
  const input = requestContext(req, res)
  return sendList(res, 200, await academicsService.listTimetables(input))
}

export async function getTimetable(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await academicsService.getTimetable(input))
}

export async function createTimetable(req, res) {
  const input = requestContext(req, res)
  const outcome = await academicsService.createTimetable(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 201, outcome.data)
}

export async function updateTimetable(req, res) {
  const input = requestContext(req, res)
  const outcome = await academicsService.updateTimetable(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function archiveTimetable(req, res) {
  const input = requestContext(req, res)
  const outcome = await academicsService.archiveTimetable(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function listExams(req, res) {
  const input = requestContext(req, res)
  return sendList(res, 200, await academicsService.listExams(input))
}

export async function getExam(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await academicsService.getExam(input))
}

export async function createExam(req, res) {
  const input = requestContext(req, res)
  const outcome = await academicsService.createExam(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 201, outcome.data)
}

export async function updateExam(req, res) {
  const input = requestContext(req, res)
  const outcome = await academicsService.updateExam(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function archiveExam(req, res) {
  const input = requestContext(req, res)
  const outcome = await academicsService.archiveExam(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function publishExam(req, res) {
  const input = requestContext(req, res)
  const outcome = await academicsService.publishExam(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}
