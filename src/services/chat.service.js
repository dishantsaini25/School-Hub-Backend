import { Conversation } from '../models/conversation.model.js'
import { Message } from '../models/message.model.js'
import { check } from '../utils/error.util.js'
import { page } from '../utils/pagination.util.js'
import { active, get, same } from '../utils/records.util.js'
import { enrolled } from './academicScope.service.js'
import { audit } from './audit.service.js'
import { account } from './identity.service.js'
import { notify } from './notification.service.js'
import { linked } from './parentLink.service.js'
import { teacherAcademicScope } from './teacherScope.service.js'
import { runWrite } from './write.service.js'

const conversationFields = ['studentId', 'teacherId', 'otherId']
const messageFields = ['conversationId', 'senderId', 'clientMsgId']

function isIdentityDuplicate(error, fields) {
  const pattern = error.keyPattern
  return error.code === 11000 && pattern &&
    Object.keys(pattern).length === fields.length &&
    fields.every((field) => pattern[field] === 1)
}

async function authorizeConversation(actor, { studentId, teacherId, otherId }) {
  const isTeacher = actor.role === 'teacher' && same(actor.id, teacherId)
  const isStudent = same(studentId, otherId)
  const otherRole = isStudent ? 'student' : 'parent'
  const isOther = actor.role === otherRole && same(actor.id, otherId)
  check(isTeacher || isOther, 403, 'Conversation membership required')
  check(await account(teacherId, 'teacher'), 403, 'Teacher unavailable')
  if (isStudent) {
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
  return isTeacher ? otherId : teacherId
}

async function conversationFor({ actor, key }) {
  const conversation = await get(Conversation, key)
  const counterpart = await authorizeConversation(actor, conversation)
  return { conversation, counterpart }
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

export async function listConversations({ actor }) {
  const participant = actor.role === 'teacher' ? { teacherId: actor.id } : { otherId: actor.id }
  const rows = await Conversation.find({ ...active, ...participant }).sort({ createdAt: -1, _id: -1 })
  const authorized = []
  for (const conversation of rows) {
    try {
      await authorizeConversation(actor, conversation)
      authorized.push(conversation)
    } catch (error) {
      if (![403, 404].includes(error.http)) throw error
    }
  }
  return authorized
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
      const { counterpart } = await conversationFor(input)
      const existing = await find()
      if (existing) return replay(existing, text)
      const message = await Message.create({ ...identity, text, read: false })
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
