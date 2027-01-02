import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { env } from '../config/env.js'
import { Conversation } from '../models/conversation.model.js'
import { Message } from '../models/message.model.js'
import { AcademicSession } from '../models/academicSession.model.js'
import { Enrollment } from '../models/enrollment.model.js'
import { ParentLink } from '../models/parentLink.model.js'
import { User } from '../models/user.model.js'
import { check } from '../utils/error.util.js'
import { page } from '../utils/pagination.util.js'
import { active, get, same } from '../utils/records.util.js'
import { enrolled } from './academicScope.service.js'
import { audit } from './audit.service.js'
import { account } from './identity.service.js'
import { notify } from './notification.service.js'
import { linked } from './parentLink.service.js'
import { allocationKey, teacherAcademicScope, teacherAllocationKeys } from './teacherScope.service.js'
import { deferCommittedEvent, runWrite } from './write.service.js'
import { realtimeEvents } from '../realtime/events.js'

const conversationFields = ['studentId', 'teacherId', 'otherId']
const messageFields = ['conversationId', 'senderId', 'clientMsgId']

function isIdentityDuplicate(error, fields) {
  const pattern = error.keyPattern
  return error.code === 11000 && pattern &&
    Object.keys(pattern).length === fields.length &&
    fields.every((field) => pattern[field] === 1)
}

const counterpartRole = ({ studentId, otherId }) => same(studentId, otherId) ? 'student' : 'parent'

function isConversationParticipant(actor, conversation) {
  return (actor.role === 'teacher' && same(actor.id, conversation.teacherId)) ||
    (actor.role === counterpartRole(conversation) && same(actor.id, conversation.otherId))
}

async function authorizeConversation(actor, conversation) {
  const { studentId, teacherId, otherId } = conversation
  check(isConversationParticipant(actor, conversation), 403, 'Conversation membership required')
  check(await account(teacherId, 'teacher'), 403, 'Teacher unavailable')
  if (counterpartRole(conversation) === 'student') {
    check(await account(studentId, 'student'), 403, 'Student unavailable')
  } else {
    check(await account(otherId, 'parent'), 403, 'Parent unavailable')
    await linked(otherId, studentId)
  }

  const enrollment = await enrolled(studentId)
  const scope = await teacherAcademicScope(teacherId)
  check(
    same(enrollment.sessionId, scope.sessionId) &&
      scope.validAllocationsBySection.has(String(enrollment.sectionId)),
    403,
    'Teacher allocation required',
  )
  return actor.role === 'teacher' ? otherId : teacherId
}

async function conversationFor({ actor, key }) {
  const conversation = await get(Conversation, key)
  const counterpart = await authorizeConversation(actor, conversation)
  return { conversation, counterpart }
}

export async function requireConversationAccess(actor, key) {
  await conversationFor({ actor, key })
}

export async function openConversation(input) {
  const { actor, body: { studentId, teacherId } } = input
  const identity = { studentId, teacherId, otherId: actor.id }
  const action = 'POST /chat/conversations'
  const find = () => Conversation.findOne({ ...identity, ...active })

  try {
    return await runWrite(input, { action, auditMode: 'custom' }, async () => {
      await authorizeConversation(actor, identity)
      const existing = await find()
      if (existing) return existing
      const conversation = await Conversation.create(identity)
      await audit(actor, action, conversation.id)
      return conversation
    })
  } catch (error) {
    if (!isIdentityDuplicate(error, conversationFields)) throw error
    // The failed transaction cannot read the winner. Reauthorize outside it.
    await authorizeConversation(actor, identity)
    const existing = await find()
    if (!existing) throw error
    return { data: existing, effects: [] }
  }
}

const parentLinkKey = (parentId, studentId) => `${parentId}:${studentId}`
const candidateBatchSize = 100
// At most three database batches, including for a page with no authorized rows.
const candidateScanBudget = candidateBatchSize * 3

async function authorizedCandidates(actor, rows, sessionId) {
  const participants = rows.filter((row) => isConversationParticipant(actor, row))
  if (!participants.length) return []

  const userIds = new Set(participants.flatMap(({ teacherId, studentId, otherId }) =>
    [String(teacherId), String(studentId), String(otherId)]))
  const users = await User.find({ _id: { $in: [...userIds] }, ...active }).select('role').lean()
  const roles = new Map(users.map(({ _id, role }) => [String(_id), role]))
  const available = participants.filter(({ teacherId, studentId, otherId }) =>
    roles.get(String(teacherId)) === 'teacher' && roles.get(String(studentId)) === 'student' &&
      (same(studentId, otherId) || roles.get(String(otherId)) === 'parent'))

  const pairs = new Map()
  for (const { studentId, otherId } of available) {
    if (!same(studentId, otherId)) pairs.set(parentLinkKey(otherId, studentId), { parentId: otherId, studentId })
  }
  const links = pairs.size
    ? await ParentLink.find({ ...active, $or: [...pairs.values()] }).select('parentId studentId').lean()
    : []
  const linkedPairs = new Set(links.map(({ parentId, studentId }) => parentLinkKey(parentId, studentId)))
  const related = available.filter(({ studentId, otherId }) =>
    same(studentId, otherId) || linkedPairs.has(parentLinkKey(otherId, studentId)))
  if (!related.length) return []

  const studentIds = new Set(related.map(({ studentId }) => String(studentId)))
  const enrollments = await Enrollment.find({
    studentId: { $in: [...studentIds] }, sessionId, ...active,
  }).select('studentId sectionId').lean()
  const sectionsByStudent = new Map(enrollments.map(({ studentId, sectionId }) => [String(studentId), sectionId]))
  if (!sectionsByStudent.size) return []

  const teacherIds = new Set(related.map(({ teacherId }) => String(teacherId)))
  const sectionIds = new Set(enrollments.map(({ sectionId }) => String(sectionId)))
  const allocations = await teacherAllocationKeys([...teacherIds], [...sectionIds], sessionId)
  return related.filter(({ studentId, teacherId }) =>
    sectionsByStudent.has(String(studentId)) &&
    allocations.has(allocationKey(teacherId, sectionsByStudent.get(String(studentId)))))
}

export async function listConversations({ actor }) {
  const participant = actor.role === 'teacher' ? { teacherId: actor.id } : { otherId: actor.id }
  const rows = await Conversation.find({ ...active, ...participant }).sort({ createdAt: -1, _id: -1 })
  if (!rows.length) return []

  const session = await AcademicSession.findOne({ isCurrent: true, ...active }).select('_id').lean()
  if (!session) return []

  const authorized = []
  for (let offset = 0; offset < rows.length; offset += candidateBatchSize) {
    authorized.push(...await authorizedCandidates(actor, rows.slice(offset, offset + candidateBatchSize), session._id))
  }
  return authorized
}

function conversationCursorMac(scope, position) {
  return createHmac('sha256', env.JWT_SECRET)
    .update(JSON.stringify(['schoolhub-conversations-v1', scope, position]))
    .digest('base64url')
}

function cursorKey() {
  return createHmac('sha256', env.JWT_SECRET).update('schoolhub-conversation-position-v2').digest()
}

function parseConversationCursor(cursor, scope) {
  if (cursor === undefined) return null
  if (!cursor.startsWith('v2.')) return parseLegacyCursor(cursor, scope)
  const encoded = cursor.slice(3)
  const packed = Buffer.from(encoded, 'base64url')
  check(packed.length === 48 && packed.toString('base64url') === encoded)
  let position
  try {
    const decipher = createDecipheriv('aes-256-gcm', cursorKey(), packed.subarray(0, 12))
    decipher.setAAD(Buffer.from(JSON.stringify(scope)))
    decipher.setAuthTag(packed.subarray(32))
    position = Buffer.concat([decipher.update(packed.subarray(12, 32)), decipher.final()])
  } catch {
    check(false)
  }
  return { createdAt: new Date(Number(position.readBigInt64BE())), _id: position.subarray(8).toString('hex') }
}

function parseLegacyCursor(cursor, scope) {
  if (cursor === undefined) return null
  const [position, signature] = cursor.split('.')
  const expected = conversationCursorMac(scope, position)
  check(signature?.length === expected.length && timingSafeEqual(Buffer.from(signature), Buffer.from(expected)))
  const [milliseconds, _id] = JSON.parse(Buffer.from(position, 'base64url').toString('utf8'))
  return { createdAt: new Date(milliseconds), _id }
}

function encodeConversationCursor(scope, { createdAt, id }) {
  const nonce = randomBytes(12)
  const position = Buffer.alloc(20)
  position.writeBigInt64BE(BigInt(+createdAt))
  Buffer.from(id, 'hex').copy(position, 8)
  const cipher = createCipheriv('aes-256-gcm', cursorKey(), nonce)
  cipher.setAAD(Buffer.from(JSON.stringify(scope)))
  const ciphertext = Buffer.concat([cipher.update(position), cipher.final()])
  return 'v2.' + Buffer.concat([nonce, ciphertext, cipher.getAuthTag()]).toString('base64url')
}

async function readConversationCandidates(filter, boundary) {
  const batch = (range, limit) => Conversation.find({ ...filter, ...range })
    .sort({ createdAt: -1, _id: -1 }).limit(limit)
  if (!boundary) return batch({}, candidateBatchSize)

  // Separate contiguous index ranges so a continuation does not reread the
  // earlier part of a large tied timestamp group in the planner's OR branch.
  const tied = await batch({ createdAt: boundary.createdAt, _id: { $lt: boundary._id } }, candidateBatchSize)
  const remaining = candidateBatchSize - tied.length
  if (!remaining) return tied
  const older = await batch({ createdAt: { $lt: boundary.createdAt } }, remaining)
  return [...tied, ...older]
}

export async function listConversationPage({ actor, query }) {
  const { limit = 25, cursor, studentId, teacherId } = query
  const scope = [actor.id, actor.role, studentId ?? null, teacherId ?? null]
  let boundary = parseConversationCursor(cursor, scope)
  check(
    (!studentId && !teacherId) ||
    (actor.role === 'parent' && Boolean(studentId)) ||
    (actor.role === 'student' && same(studentId, actor.id) && Boolean(teacherId)),
  )
  if (actor.role === 'parent' && studentId) await linked(actor.id, studentId)

  const filter = {
    ...active,
    ...(actor.role === 'teacher' ? { teacherId: actor.id } : { otherId: actor.id }),
    ...(studentId && { studentId }),
    ...(teacherId && { teacherId }),
  }
  const session = await AcademicSession.findOne({ isCurrent: true, ...active }).select('_id').lean()
  const authorized = []
  let scanned = 0
  let continuation = null
  while (session && scanned < candidateScanBudget) {
    const candidates = await readConversationCandidates(filter, boundary)
    scanned += candidates.length
    const eligible = await authorizedCandidates(actor, candidates, session._id)
    const remaining = limit - authorized.length
    authorized.push(...eligible.slice(0, remaining))
    if (eligible.length > remaining) {
      // Revisit the unreturned authorized candidate on the next page.
      continuation = authorized.at(-1)
      break
    }
    if (candidates.length < candidateBatchSize) break
    boundary = candidates.at(-1)
    if (scanned === candidateScanBudget) continuation = boundary
  }
  return { rows: authorized, pagination: {
    limit, hasMore: continuation !== null,
    nextCursor: continuation ? encodeConversationCursor(scope, continuation) : null,
  } }
}

export async function listMessages(input) {
  const { conversation } = await conversationFor(input)
  return page(Message.find({ conversationId: conversation.id, ...active }), input.query)
}

function replay(message, text) {
  check(message.text === text, 409, 'Client message ID already used with different text')
  return message
}

export async function sendMessage(input) {
  const { actor, key, body: { text, clientMsgId } } = input
  const action = 'POST /chat/conversations/:id/messages'
  const identity = { conversationId: key, senderId: actor.id, clientMsgId }
  const find = () => Message.findOne({ ...identity, ...active })

  try {
    return await runWrite(input, { action, auditMode: 'custom' }, async () => {
      const { conversation, counterpart } = await conversationFor(input)
      const existing = await find()
      if (existing) return replay(existing, text)
      const message = await Message.create({ ...identity, text, read: false })
      deferCommittedEvent(realtimeEvents.message, { conversationId: conversation.id, messageId: message.id })
      await notify(counterpart, 'New chat message')
      await audit(actor, action, message.id)
      return message
    })
  } catch (error) {
    if (!isIdentityDuplicate(error, messageFields)) throw error
    await conversationFor(input)
    const existing = await find()
    if (!existing) throw error
    return { data: replay(existing, text), effects: [] }
  }
}

export function markConversationRead(input) {
  const action = 'PATCH /chat/conversations/:id/read'
  return runWrite(input, { action, auditMode: 'custom' }, async ({ actor, key }) => {
    const { counterpart } = await conversationFor(input)
    const result = await Message.updateMany(
      { conversationId: key, senderId: counterpart, read: false, ...active },
      { $set: { read: true } },
    )
    if (result.modifiedCount) await audit(actor, action, key)
    return { updated: result.modifiedCount }
  })
}
