import * as studentService from '../services/student.service.js'
import { requestContext } from '../utils/context.util.js'
import { applyEffects, sendList, sendSuccess } from '../utils/response.util.js'

export async function getStudentAcademicSessions(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await studentService.getStudentAcademicSessions(input))
}

export async function listStudentLeaves(req, res) {
  const input = requestContext(req, res)
  return sendList(res, 200, await studentService.listStudentLeaves(input))
}

export async function getStudentDashboard(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await studentService.getStudentDashboard(input))
}

export async function getStudentAttendance(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await studentService.getStudentAttendance(input))
}

export async function getStudentTimetable(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await studentService.getStudentTimetable(input))
}

export async function getStudentExams(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await studentService.getStudentExams(input))
}

export async function getStudentResults(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await studentService.getStudentResults(input))
}

export async function getStudentTeachers(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await studentService.getStudentTeachers(input))
}

export async function getStudentAssignments(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await studentService.getStudentAssignments(input))
}

export async function getStudentProfile(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await studentService.getStudentProfile(input))
}

export async function getStudentResources(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await studentService.getStudentResources(input))
}

export async function createStudentSubmission(req, res) {
  const input = requestContext(req, res)
  const outcome = await studentService.createStudentSubmission(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 201, outcome.data)
}
