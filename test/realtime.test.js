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
const { createSaturationReporter, realtimeEvents: events } = await import('../src/realtime/events.js')
const { realtimeCapacity } = await import('../src/config/env.js')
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

  await t.test('saturated post-commit hints leave the committed notification available through REST', async (subtest) => {
    const release = Promise.withResolvers()
    const warn = subtest.mock.method(console, 'warn', () => {})
    let started = 0
    setCommittedEventPublisher(async () => { started++; await release.promise })
    try {
      const announce = (text) => httpClient.post('/api/v1/admin/announcements').set('Authorization', auth(admin))
        .send({ role: 'parent', text }).expect(201)
      for (let i = 0; i < 8; i++) await announce('Synthetic occupied publisher ' + i)
      assert.equal(started, 8)
      await announce('Synthetic recovered notification')
      const inbox = await httpClient.get('/api/v1/notifications').set('Authorization', auth(parent)).expect(200)
      assert.ok(inbox.body.data.some(({ text }) => text === 'Synthetic recovered notification'))
      const foreign = await httpClient.get('/api/v1/notifications').set('Authorization', auth(other)).expect(200)
      assert.ok(foreign.body.data.every(({ text }) => text !== 'Synthetic recovered notification'))
      assert.deepEqual(warn.mock.calls[0].arguments, [
        'Realtime hints dropped due to capacity', { stage: 'post-commit-publication', dropped: 1 },
      ])
    } finally {
      release.resolve()
      await delay(0)
      setCommittedEventPublisher(realtime.publish)
    }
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

const capacityTest = {
  REALTIME_CONNECTION_LIMIT: '4', REALTIME_ACCOUNT_LIMIT: '2',
  REALTIME_SESSION_LIMIT: '1', REALTIME_HANDSHAKE_LIMIT: '2', REALTIME_HANDSHAKE_TIMEOUT_MS: '350',
}
const socketId = (value) => value.toString(16).padStart(24, '0')
const socketIdentity = (user, session) => ({ userId: socketId(user), sessionId: socketId(session),
  role: 'student', rotation: 0, expiresAt: new Date(Date.now() + 60_000) })

async function capacityHarness(t, identify, config = capacityTest) {
  const http = createServer()
  const server = attachRealtime(http, { origin: portal, config, identify })
  const clients = []
  http.listen(0, '127.0.0.1')
  await once(http, 'listening')
  const url = 'http://127.0.0.1:' + http.address().port
  function socket(token) {
    const client = io(url, { autoConnect: false, reconnection: false, transports: ['websocket'],
      extraHeaders: { Origin: portal }, auth: { accessToken: token } })
    clients.push(client)
    return client
  }
  async function connectAs(token, accepted = true) {
    const client = socket(token)
    const outcome = once(client, accepted ? 'connect' : 'connect_error')
    client.connect()
    const [error] = await outcome
    if (!accepted) client.disconnect()
    return accepted ? client : error.data?.code
  }
  t.after(async () => {
    for (const client of clients) client.disconnect()
    await server.io.close()
    assert.equal(server.io.sockets.sockets.size, 0)
  })
  return { ...server, socket, connectAs }
}

test('realtime capacity settings require bounded canonical values and safe relationships', () => {
  assert.deepEqual(realtimeCapacity({}), { global: 128, account: 4, session: 2, handshakes: 16, timeoutMs: 5000 })
  assert.deepEqual(realtimeCapacity(capacityTest), { global: 4, account: 2, session: 1, handshakes: 2, timeoutMs: 350 })
  for (const override of [{ REALTIME_CONNECTION_LIMIT: 'Infinity' }, { REALTIME_ACCOUNT_LIMIT: '04' },
    { REALTIME_ACCOUNT_LIMIT: '4' }, { REALTIME_SESSION_LIMIT: '3' },
    { REALTIME_HANDSHAKE_LIMIT: '5' }, { REALTIME_HANDSHAKE_TIMEOUT_MS: '7001' }])
    assert.throws(() => realtimeCapacity({ ...capacityTest, ...override }), /Invalid realtime capacity/)
})

test('concurrent reservations enforce session, account and global limits and release on disconnect', { timeout: 15000 }, async (t) => {
  const h = await capacityHarness(t, async (token) => socketIdentity(...token.split('-').map(Number)))
  const first = await h.connectAs('11-1')
  assert.equal(await h.connectAs('11-1', false), 'UNAVAILABLE')

  const sameAccountA = h.socket('11-2')
  const sameAccountB = h.socket('11-3')
  function result(socket) {
    return new Promise((resolve) => {
      socket.once('connect', () => resolve('connected'))
      socket.once('connect_error', ({ data }) => resolve(data?.code))
      socket.connect()
    })
  }
  const results = await Promise.all([result(sameAccountA), result(sameAccountB)])
  assert.deepEqual([...results].sort(), ['UNAVAILABLE', 'connected'])
  await h.connectAs('12-4')
  await h.connectAs('13-5')
  assert.equal(await h.connectAs('14-6', false), 'UNAVAILABLE')
  const serverDisconnect = once(h.io.sockets.sockets.get(first.id), 'disconnect')
  first.disconnect()
  await serverDisconnect
  await h.connectAs('14-6')
})

test('handshake rejection and timeout cannot create ghost reservations or exceed running auth limits', { timeout: 15000 }, async (t) => {
  const held = Promise.withResolvers()
  const entered = Promise.withResolvers()
  let active = 0
  let peak = 0
  const h = await capacityHarness(t, async (token) => {
    active++
    peak = Math.max(peak, active)
    try {
      if (token.startsWith('slow')) {
        if (active === 2) entered.resolve()
        await held.promise
      }
      if (token === 'invalid') throw Object.assign(new Error('Synthetic denial'), { http: 401 })
      return socketIdentity(31, Number(token.at(-1)))
    } finally {
      active--
    }
  })
  t.after(() => held.resolve())
  const first = h.socket('slow1')
  const second = h.socket('slow2')
  const timeout = once(second, 'connect_error')
  first.connect()
  second.connect()
  await entered.promise
  assert.equal(await h.connectAs('good3', false), 'UNAVAILABLE')
  first.disconnect()
  assert.equal((await timeout)[0].data.code, 'UNAVAILABLE')
  assert.equal(await h.connectAs('good3', false), 'UNAVAILABLE')
  held.resolve()
  await delay(20)
  assert.equal(h.io.sockets.sockets.size, 0)
  assert.equal(await h.connectAs('invalid', false), 'UNAUTHORIZED')
  await h.connectAs('good3')
  assert.equal(peak, 2)
  assert.equal(active, 0)
})

test('delivery saturation and rate-limited telemetry report aggregate counts only', { timeout: 15000 }, async (t) => {
  const entered = Promise.withResolvers()
  const unblock = Promise.withResolvers()
  let verifySlowly = false
  const warn = t.mock.method(console, 'warn', () => {})
  const h = await capacityHarness(t, async () => {
    if (verifySlowly) {
      entered.resolve()
      await unblock.promise
    }
    return socketIdentity(32, 4)
  })
  t.after(() => unblock.resolve())
  await h.connectAs('recipient')
  verifySlowly = true
  const recipient = socketId(32)
  const first = Array.from({ length: 8 }, (_, i) => h.publish(events.notification, { notificationId: socketId(100 + i) }, recipient))
  await entered.promise
  await h.publish(events.notification, { notificationId: socketId(109) }, recipient)
  await h.publish(events.notification, { notificationId: socketId(110) }, recipient)
  assert.deepEqual(warn.mock.calls.map(({ arguments: args }) => args), [
    ['Realtime hints dropped due to capacity', { stage: 'socket-delivery', dropped: 1 }],
  ])
  unblock.resolve()
  await Promise.all(first)

  let now = 1000
  const output = []
  const report = createSaturationReporter('test-stage', { now: () => now, warn: (...args) => output.push(args) })
  report()
  report(3)
  now += 60_000
  report()
  assert.deepEqual(output.map(([, detail]) => detail), [
    { stage: 'test-stage', dropped: 1 }, { stage: 'test-stage', dropped: 4 },
  ])
})
