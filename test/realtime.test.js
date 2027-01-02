import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { devNull } from 'node:os'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import jwt from 'jsonwebtoken'
import mongoose from 'mongoose'
import { io } from 'socket.io-client'
import request from 'supertest'
import { startReplica } from './replica.js'

const portal = 'http://127.0.0.1:5173'
Object.assign(process.env, {
  DOTENV_CONFIG_PATH: devNull, NODE_ENV: 'test', MONGODB_URI: '',
  JWT_SECRET: randomBytes(32).toString('hex'), SITE: 'http://127.0.0.1:3000', PORTAL: portal,
})

const { app } = await import('../src/app.js')
const { connect } = await import('../src/config/database.js')
const { attachRealtime } = await import('../src/realtime/socket.js')
const { realtimeEvents: events } = await import('../src/realtime/events.js')
const { setCommittedEventPublisher } = await import('../src/services/write.service.js')
const {
  User, Login, AcademicSession, Class, Section, Enrollment, Subject, Allocation, ParentLink, Conversation,
} = await import('../src/models/index.js')
const conversationPath = '/api/v1/chat/conversations'

test('local sockets enforce origin, live identity, commit visibility and recipient scope', { timeout: 60000 }, async (t) => {
  const uri = await startReplica(t)
  assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:\d+\/schoolhub_test\?replicaSet=test$/)
  process.env.MONGODB_URI = uri
  await connect()

  const http = createServer(app)
  const problems = []
  const realtime = attachRealtime(http, { origin: portal, reportFailure: () => problems.push('unavailable') })
  setCommittedEventPublisher(realtime.publish)
  http.listen(0, '127.0.0.1')
  await once(http, 'listening')
  const base = 'http://127.0.0.1:' + http.address().port
  const clients = new Set()
  t.after(async () => {
    setCommittedEventPublisher(undefined)
    for (const socket of clients) socket.disconnect()
    await realtime.io.close()
    assert.equal(mongoose.connections.length, 1)
  })

  let userNumber = 0
  async function createIdentity(role, tokenSeconds = 120, props = {}) {
    const user = await User.create({
      name: role, role, email: 'realtime-' + ++userNumber + '@school.test', passwordHash: 'synthetic', ...props,
    })
    const login = await Login.create({
      userId: user.id, tokenHash: randomBytes(32).toString('hex'), expiresAt: new Date(Date.now() + 120_000), rotation: 0,
    })
    const token = jwt.sign({ sub: user.id, sid: login.id, rot: 0 }, process.env.JWT_SECRET, {
      algorithm: 'HS256', expiresIn: tokenSeconds,
    })
    return { id: user.id, login, token }
  }
  const teacher = await createIdentity('teacher')
  const parent = await createIdentity('parent')
  const other = await createIdentity('teacher')
  const admin = await createIdentity('admin')
  const student = await createIdentity('student')
  const session = await AcademicSession.create({ name: 'Realtime', startDate: '2026-01-01', endDate: '2026-12-31', isCurrent: true })
  const grade = await Class.create({ name: 'Realtime' })
  const section = await Section.create({ name: 'A', classId: grade.id, sessionId: session.id, capacity: 10, classTeacherId: teacher.id })
  const subject = await Subject.create({ name: 'Science', code: 'SCI', classId: grade.id })
  await Allocation.create({ sectionId: section.id, teacherId: teacher.id, subjectId: subject.id })
  await Enrollment.create({ sessionId: session.id, studentId: student.id, sectionId: section.id, rollNo: '01' })
  const link = await ParentLink.create({ studentId: student.id, parentId: parent.id, relation: 'guardian' })
  const conversation = await Conversation.create({ studentId: student.id, teacherId: teacher.id, otherId: parent.id })

  function socketFor(token, origin = portal, transport = 'websocket') {
    const socket = io(base, {
      autoConnect: false, reconnection: false, transports: [transport],
      auth: { accessToken: token }, extraHeaders: origin ? { Origin: origin } : undefined,
    })
    clients.add(socket)
    return socket
  }
  async function connectSocket(person, transport) {
    const socket = socketFor(person.token, portal, transport)
    const connected = once(socket, 'connect')
    socket.connect()
    await connected
    return socket
  }
  async function rejectSocket(socket) {
    const denied = once(socket, 'connect_error')
    socket.connect()
    const [error] = await denied
    socket.disconnect()
    return error
  }
  const auth = (actor) => 'Bearer ' + actor.token
  const httpClient = request(http)
  const send = (actor, key, text = 'Synthetic chat') => httpClient.post(conversationPath + '/' + conversation.id + '/messages')
    .set('Authorization', auth(actor)).send({ clientMsgId: key, text })

  await t.test('both transports deny missing, null and foreign origins and poll only for configured origin', async () => {
    for (const transport of ['polling', 'websocket']) {
      for (const origin of ['', 'null', 'http://127.0.0.1:3000']) {
        const socket = socketFor(teacher.token, origin, transport)
        await rejectSocket(socket)
        assert.equal(socket.connected, false)
      }
    }
    const poll = await connectSocket(teacher, 'polling')
    poll.disconnect()
    const expired = await createIdentity('teacher', -1)
    assert.equal((await rejectSocket(socketFor(expired.token))).data.code, 'UNAUTHORIZED')
    const archived = await createIdentity('teacher', 120, { archived: true })
    assert.equal((await rejectSocket(socketFor(archived.token))).data.code, 'UNAUTHORIZED')
  })

  const teacherSocket = await connectSocket(teacher)
  const parentSocket = await connectSocket(parent)
  const strangerSocket = await connectSocket(other)
  const target = { conversationId: conversation.id }
  const wrong = { conversationId: 'f'.repeat(24) }
  const received = []
  const unrelated = []
  const onMessage = (payload) => received.push(payload)
  const onForeign = (payload) => unrelated.push(payload)
  teacherSocket.on(events.message, onMessage)
  strangerSocket.on(events.message, onForeign)
  strangerSocket.on(events.notification, onForeign)

  await t.test('strict subscriptions issue equivalent denials and idempotent acknowledgements', async () => {
    const emit = (socket, name, payload) => socket.timeout(3000).emitWithAck(name, payload)
    assert.deepEqual(await emit(strangerSocket, events.subscribe, target), { ok: false, code: 'FORBIDDEN' })
    assert.deepEqual(await emit(strangerSocket, events.subscribe, wrong), { ok: false, code: 'FORBIDDEN' })
    assert.deepEqual(await emit(teacherSocket, events.subscribe, { ...target, room: 'spoof' }), { ok: false, code: 'INVALID' })
    assert.deepEqual(await emit(teacherSocket, events.subscribe, target), { ok: true })
    assert.deepEqual(await emit(teacherSocket, events.subscribe, target), { ok: true })
    assert.deepEqual(await emit(parentSocket, events.unsubscribe, target), { ok: true })
    assert.deepEqual(await emit(parentSocket, events.subscribe, target), { ok: true })
  })

  await t.test('committed chat and announcement deliver identifiers once with isolated recipients', async () => {
    const messageEvent = once(teacherSocket, events.message)
    const notificationEvent = once(teacherSocket, events.notification)
    const { body } = await send(parent, 'valid').expect(201)
    assert.deepEqual(await messageEvent, [{ conversationId: conversation.id, messageId: body.data._id }])
    const [notification] = await notificationEvent
    const inbox = await httpClient.get('/api/v1/notifications').set('Authorization', auth(teacher)).expect(200)
    assert.ok(inbox.body.data.some(({ _id }) => _id === notification.notificationId))
    await send(parent, 'valid').expect(201)
    const announcement = once(parentSocket, events.notification)
    await httpClient.post('/api/v1/admin/announcements').set('Authorization', auth(admin))
      .send({ role: 'parent', text: 'Synthetic announcement' }).expect(201)
    const [notice] = await announcement
    assert.deepEqual(Object.keys(notice), ['notificationId'])
    await delay(70)
    assert.equal(received.length, 1)
    assert.deepEqual(unrelated, [])
  })

  await t.test('a revoked link is rechecked before delivery and rotated bearers disconnect', async () => {
    await link.set({ archived: true }).save()
    const revoked = once(parentSocket, events.revoked)
    const deniedDelivery = []
    parentSocket.on(events.message, (message) => deniedDelivery.push(message))
    const hint = { conversationId: conversation.id, messageId: 'a'.repeat(24) }
    await realtime.publish(events.message, hint)
    assert.deepEqual(await revoked, [target])
    assert.deepEqual(deniedDelivery, [])
    const disconnected = once(teacherSocket, 'disconnect')
    await teacher.login.updateOne({ $inc: { rotation: 1 } })
    await realtime.publish(events.notification, { notificationId: 'b'.repeat(24) }, teacher.id)
    await disconnected
    assert.equal((await rejectSocket(socketFor(teacher.token))).data.code, 'UNAUTHORIZED')
  })

  await t.test('REST logout invalidates the connected device before protected delivery', async () => {
    const person = await createIdentity('teacher')
    const socket = await connectSocket(person)
    const disconnected = once(socket, 'disconnect')
    await httpClient.post('/api/v1/auth/logout').set('Authorization', auth(person)).send({}).expect(200)
    await realtime.publish(events.notification, { notificationId: 'd'.repeat(24) }, person.id)
    await disconnected
    assert.equal((await rejectSocket(socketFor(person.token))).data.code, 'UNAUTHORIZED')
  })

  await t.test('account archival prevents delivery and idle sessions disconnect at expiry', async () => {
    const short = await createIdentity('teacher', 3)
    const expiring = await connectSocket(short)
    const expired = once(expiring, events.invalidated)
    const disconnected = once(expiring, 'disconnect')
    await User.updateOne({ _id: other.id }, { $set: { archived: true } })
    const stale = once(strangerSocket, 'disconnect')
    await realtime.publish(events.notification, { notificationId: 'c'.repeat(24) }, other.id)
    await stale
    assert.deepEqual(await expired, [{ code: 'SESSION_EXPIRED' }])
    await disconnected
    assert.deepEqual(unrelated, [])
  })
  assert.deepEqual(problems, [])
})
