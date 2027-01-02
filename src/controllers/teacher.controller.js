import * as teacherService from '../services/teacher.service.js'
import * as teacherWorkService from '../services/teacherWork.service.js'
import * as teacherAttendanceService from '../services/teacherAttendance.service.js'
import * as teacherMarksService from '../services/teacherMarks.service.js'
import * as teacherLeaveService from '../services/teacherLeave.service.js'
import {
  openConversation as openConversationService,
  listConversations as listConversationsService,
  listConversationPage,
  listMessages as listMessagesService,
  sendMessage as sendMessageService,
  markConversationRead as markConversationReadService,
} from '../services/chat.service.js'
import {
  listNotifications as listNotificationsService,
  markNotificationRead as markNotificationReadService,
} from '../services/inbox.service.js'
import {
  sendAnnouncement as sendAnnouncementService,
} from '../services/announcement.service.js'
import {
  listKnowledge as listKnowledgeService,
  archiveKnowledge as archiveKnowledgeService,
  ingestKnowledge as ingestKnowledgeService,
} from '../services/knowledge.service.js'
import { requestContext } from '../utils/context.util.js'
import { gradeSubmission as gradeSubmissionService } from '../services/grading.service.js'
import { applyEffects, sendList, sendSuccess } from '../utils/response.util.js'

export async function listTeacherClasses(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await teacherService.listTeacherClasses(input))
}

export async function listClassTeacherSections(req, res) {
  return sendSuccess(res, 200, await teacherService.listClassTeacherSections(requestContext(req, res)))
}

export async function teacherDashboardCounts(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await teacherService.teacherDashboardCounts(input))
}

export async function listTeacherRoster(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await teacherService.listTeacherRoster(input))
}

export async function listTeacherTimetable(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await teacherService.listTeacherTimetable(input))
}

export async function listTeacherExams(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await teacherService.listTeacherExams(input))
}

export async function listTeacherAssignments(req, res) {
  const input = requestContext(req, res)
  return sendList(res, 200, await teacherWorkService.listTeacherAssignments(input))
}

export async function getTeacherAssignment(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await teacherWorkService.getTeacherAssignment(input))
}

export async function createTeacherAssignment(req, res) {
  const input = requestContext(req, res)
  const outcome = await teacherWorkService.createTeacherAssignment(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 201, outcome.data)
}

export async function updateTeacherAssignment(req, res) {
  const input = requestContext(req, res)
  const outcome = await teacherWorkService.updateTeacherAssignment(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function archiveTeacherAssignment(req, res) {
  const input = requestContext(req, res)
  const outcome = await teacherWorkService.archiveTeacherAssignment(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function listTeacherSubmissions(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await teacherService.listTeacherSubmissions(input))
}

export async function listTeacherResources(req, res) {
  const input = requestContext(req, res)
  return sendList(res, 200, await teacherWorkService.listTeacherResources(input))
}

export async function getTeacherResource(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await teacherWorkService.getTeacherResource(input))
}

export async function createTeacherResource(req, res) {
  const input = requestContext(req, res)
  const outcome = await teacherWorkService.createTeacherResource(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 201, outcome.data)
}

export async function updateTeacherResource(req, res) {
  const input = requestContext(req, res)
  const outcome = await teacherWorkService.updateTeacherResource(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function archiveTeacherResource(req, res) {
  const input = requestContext(req, res)
  const outcome = await teacherWorkService.archiveTeacherResource(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function listAttendance(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await teacherAttendanceService.listAttendance(input))
}

export async function createAttendance(req, res) {
  const input = requestContext(req, res)
  const outcome = await teacherAttendanceService.createAttendance(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 201, outcome.data)
}

export async function correctAttendance(req, res) {
  const input = requestContext(req, res)
  const outcome = await teacherAttendanceService.correctAttendance(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function listMarks(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await teacherMarksService.listMarks(input))
}

export async function createMarks(req, res) {
  const input = requestContext(req, res)
  const outcome = await teacherMarksService.createMarks(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 201, outcome.data)
}

export async function correctMark(req, res) {
  const input = requestContext(req, res)
  const outcome = await teacherMarksService.correctMark(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function listTeacherLeaves(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await teacherLeaveService.listTeacherLeaves(input))
}

export async function decideTeacherLeave(req, res) {
  const input = requestContext(req, res)
  const outcome = await teacherLeaveService.decideTeacherLeave(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function openConversation(req, res) {
  const input = requestContext(req, res)
  const outcome = await openConversationService(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 201, outcome.data)
}

export async function listConversations(req, res) {
  const input = requestContext(req, res)
  if (Object.keys(input.query).length) return sendList(res, 200, await listConversationPage(input))
  return sendSuccess(res, 200, await listConversationsService(input))
}

export async function listMessages(req, res) {
  const input = requestContext(req, res)
  return sendList(res, 200, await listMessagesService(input))
}

export async function sendMessage(req, res) {
  const input = requestContext(req, res)
  const outcome = await sendMessageService(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 201, outcome.data)
}

export async function markConversationRead(req, res) {
  const input = requestContext(req, res)
  const outcome = await markConversationReadService(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function listNotifications(req, res) {
  const input = requestContext(req, res)
  return sendList(res, 200, await listNotificationsService(input))
}

export async function markNotificationRead(req, res) {
  const input = requestContext(req, res)
  const outcome = await markNotificationReadService(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function sendAnnouncement(req, res) {
  const input = requestContext(req, res)
  const outcome = await sendAnnouncementService(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 201, outcome.data)
}

export async function listKnowledge(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await listKnowledgeService(input))
}

export async function archiveKnowledge(req, res) {
  const input = requestContext(req, res)
  const outcome = await archiveKnowledgeService(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function gradeSubmission(req, res) {
  const outcome = await gradeSubmissionService(requestContext(req, res))
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function ingestKnowledge(req, res) {
  const outcome = await ingestKnowledgeService(requestContext(req, res))
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 201, outcome.data)
}
