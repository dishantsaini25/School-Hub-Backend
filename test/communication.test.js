import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { devNull } from 'node:os'
import { performance } from 'node:perf_hooks'
import test from 'node:test'
import jwt from 'jsonwebtoken'
import mongoose from 'mongoose'
import OpenAI from 'openai'
import request from 'supertest'
import { startReplica } from './replica.js'

Object.assign(process.env, {
  DOTENV_PATH: devNull,
  NODE_ENV: 'test',
  MONGODB_URI: '',
  JWT_SECRET: randomBytes(32).toString('hex'),
  SITE: 'http://localhost:3000',
  PORTAL: 'http://localhost:5173',
  RAZORPAY_KEY_ID: '',
  OPENAI_API_KEY: 'synthetic-key-for-local-stubs',
  AI_MIN_SCORE: '',
})

const { app } = await import('../src/app.js')
const { connect } = await import('../src/config/database.js')
const { teacherRouter } = await import('../src/routers/teacher.router.js')
const {
  User, Login, Audit, AcademicSession, Class, Section, Subject, Enrollment, Allocation,
  ParentLink, Conversation, Message, Notification, Knowledge,
} = await import('../src/models/index.js')

const api = request(app)
const chats = '/chat/conversations'
const inbox = '/notifications'
const knowledge = '/admin/knowledge'
const announcements = '/admin/announcements'

const ingestAction = 'POST /admin/knowledge'
const ingest = (actor, overrides = {}) => call('post', knowledge, actor, {
  title: ' Library policy ', category: 'faq', audience: 'teacher',
  approved: true, text: 'The library opens on school days.', ...overrides,
})
const embedding = (value) => Array(512).fill(value)

const ingestLimiter = teacherRouter.stack.find(({ route }) =>
  route.path === knowledge && route.methods.post).route.stack[0].handle

function resetIngestQuota() {
  for (const ip of ['127.0.0.1', '::ffff:127.0.0.1', '::/56']) ingestLimiter.resetKey(ip)
}

function mockKnowledgeProvider(t, reply = ({ input }) => ({
  data: input.map((_, index) => ({ index, embedding: embedding(index + 1) })).reverse(),
})) {
  const network = t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('Unexpected network call')
  })
  t.after(() => assert.equal(network.mock.calls.length, 0))
  return t.mock.method(OpenAI.Embeddings.prototype, 'create', async (args) => {
    assert.equal(mongoose.transactionAsyncLocalStorage.getStore(), undefined)
    return reply(args)
  })
}


function call(method, path, user, body) {
  const req = api[method]('/api/v1' + path)
  if (user) req.auth(user.token, { type: 'bearer' })
  return body === undefined ? req : req.send(body)
}

async function success(req, status) {
  const { body } = await req.expect(status)
  assert.equal(body.success, true)
  assert.equal(body.message, 'OK')
  assert.ok(Object.hasOwn(body, 'data'))
  return body
}

let sequence = 0
async function user(role, values = {}) {
  const record = await User.create({
    name: role, email: 'phase1-' + (++sequence) + '@school.test',
    role, passwordHash: 'synthetic-test-hash', ...values,
  })
  const login = await Login.create({
    userId: record.id, tokenHash: randomBytes(32).toString('hex'),
    expiresAt: new Date(Date.now() + 3600000),
  })
  return { id: record.id, token: jwt.sign({ sub: record.id, sid: login.id },
    process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '15m' }) }
}

async function fixture() {
  const student = await user('student')
  const stranger = await user('student')
  const parent = await user('parent')
  const teacher = await user('teacher')
  const admin = await user('admin')
  const session = await AcademicSession.create({
    name: 'Phase 1', startDate: '2026-01-01', endDate: '2026-12-31', isCurrent: true,
  })
  const schoolClass = await Class.create({ name: 'Phase 1' })
  const sectionFields = {
    sessionId: session.id, classId: schoolClass.id, capacity: 10, classTeacherId: teacher.id,
  }
  const section = await Section.create({ ...sectionFields, name: 'A' })
  const otherSection = await Section.create({ ...sectionFields, name: 'B' })
  const subject = await Subject.create({ name: 'Math', code: 'M', classId: schoolClass.id })
  const allocation = await Allocation.create({ teacherId: teacher.id, sectionId: section.id, subjectId: subject.id })
  const enrollment = await Enrollment.create({
    studentId: student.id, sessionId: session.id, sectionId: section.id, rollNo: '1',
  })
  const link = await ParentLink.create({ parentId: parent.id, studentId: student.id, relation: 'guardian' })
  return { student, stranger, parent, teacher, admin, allocation, enrollment, link, otherSection }
}

function open(f, as = f.student) {
  return call('post', chats, as, { studentId: f.student.id, teacherId: f.teacher.id })
}

async function auditCount(action) {
  return Audit.countDocuments({ action })
}

test('Day 4 communication HTTP operations on a disposable replica', { timeout: 180000 }, async (t) => {
  const uri = await startReplica(t)
  if (!uri) return
  assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:\d+\/schoolhub_test\?replicaSet=test$/)
  assert.equal(mongoose.connection.readyState, 0)
  process.env.MONGODB_URI = uri
  await connect()
  assert.equal(mongoose.connection.name, 'schoolhub_test')

  async function scenario(name, testCase) {
    await t.test(name, async (subtest) => {
      resetIngestQuota()
      for (const model of Object.values(mongoose.models)) await model.deleteMany({})
      await testCase(await fixture(), subtest)
    })
  }

  await scenario('conversation identity, concurrent creation, and live membership', async (f) => {
    await open(f, null).expect(401)
    await open(f, f.teacher).expect(403)
    await open(f, f.stranger).expect(403)
    const unrelated = await user('parent')
    await open(f, unrelated).expect(403)
    await call('post', chats, f.student, { studentId: f.student.id, teacherId: f.teacher.id, otherId: f.stranger.id })
      .expect(400)
    const [a, b] = await Promise.all([success(open(f), 201), success(open(f), 201)])
    assert.equal(a.data._id, b.data._id)
    assert.equal(a.data.otherId, f.student.id)
    assert.equal((await success(open(f), 201)).data._id, a.data._id)
    assert.equal(await Conversation.countDocuments(), 1)
    assert.equal(await auditCount('POST /chat/conversations'), 1)
    const parentChat = (await success(open(f, f.parent), 201)).data
    assert.equal(parentChat.otherId, f.parent.id)
    assert.equal(parentChat.studentId, f.student.id)
    const teacherList = await success(call('get', chats, f.teacher), 200)
    assert.deepEqual(teacherList.data.map((row) => row._id).sort(), [a.data._id, parentChat._id].sort())
    assert.deepEqual((await success(call('get', chats, f.stranger), 200)).data, [])
    const parentPath = chats + '/' + parentChat._id
    await f.link.set({ archived: true }).save()
    assert.deepEqual((await success(call('get', chats, f.parent), 200)).data, [])
    await call('get', parentPath + '/messages', f.teacher).expect(403)
    await call('post', parentPath + '/messages', f.parent, { text: 'Blocked', clientMsgId: 'x' }).expect(403)
    await call('patch', parentPath + '/read', f.teacher).expect(403)
    const path = chats + '/' + a.data._id
    await f.enrollment.set({ sectionId: f.otherSection.id }).save()
    await call('get', path + '/messages', f.student).expect(403)
    await f.enrollment.set({ sectionId: f.allocation.sectionId }).save()
    await f.allocation.set({ archived: true }).save()
    await open(f).expect(403)
    assert.deepEqual((await success(call('get', chats, f.teacher), 200)).data, [])
    assert.equal(await Message.countDocuments(), 0)
  })

  await scenario('conversation pages bind actor and child and recover exact tuples', async (f) => {
    const older = (await success(open(f, f.student), 201)).data
    const parentChat = (await success(open(f, f.parent), 201)).data
    const deniedRows = Array.from({ length: 101 }, () => ({
      studentId: f.student.id, teacherId: f.teacher.id, otherId: new mongoose.Types.ObjectId(),
      createdAt: new Date('2099-01-01T00:00:00.000Z'),
    }))
    await Conversation.insertMany(deniedRows)
    const url = chats + '?limit=1'
    const first = await success(call('get', url, f.teacher), 200)
    assert.deepEqual(first.data.map(({ _id }) => _id), [parentChat._id])
    assert.equal(first.pagination.limit, 1)
    assert.equal(first.pagination.hasMore, true)
    const { nextCursor } = first.pagination
    const next = await success(call('get', url + '&cursor=' + nextCursor, f.teacher), 200)
    assert.deepEqual(next.data.map(({ _id }) => _id), [older._id])
    assert.deepEqual(next.pagination, { limit: 1, hasMore: false, nextCursor: null })
    await call('get', url + '&cursor=' + nextCursor, f.parent).expect(400)
    await call('get', url + '&cursor=' + nextCursor + 'x', f.teacher).expect(400)
    await call('get', chats + '?limit=101', f.teacher).expect(400)
    await call('get', chats + '?studentId=' + f.student.id, f.teacher).expect(400)
    const exact = chats + '?studentId=' + f.student.id + '&teacherId=' + f.teacher.id
    assert.deepEqual((await success(call('get', exact, f.parent), 200)).data.map(({ _id }) => _id), [parentChat._id])
    assert.deepEqual((await success(call('get', exact, f.student), 200)).data.map(({ _id }) => _id), [older._id])
    const legacy = await success(call('get', chats, f.teacher), 200)
    assert.equal(Object.hasOwn(legacy, 'pagination'), false)
    await f.link.set({ archived: true }).save()
    await call('get', exact, f.parent).expect(403)
  })

  await scenario('bounded cursors cross empty and short tied pages using participant indexes', async (f, subtest) => {
    const validPositions = new Set([330, 598, 630])
    const tiedAt = new Date('2099-01-01T00:00:00.000Z')
    const candidates = Array.from({ length: 660 }, () => ({ _id: new mongoose.Types.ObjectId() })).reverse()
    const expected = []
    for (let i = 0; i < candidates.length; i++) {
      let studentId = f.student.id
      let otherId = new mongoose.Types.ObjectId()
      if (validPositions.has(i)) {
        studentId = (await user('student')).id
        otherId = studentId
        await Enrollment.create({ studentId, sessionId: f.enrollment.sessionId,
          sectionId: f.enrollment.sectionId, rollNo: String(i) })
        expected.push(String(candidates[i]._id))
      }
      Object.assign(candidates[i], { studentId, otherId, teacherId: f.teacher.id, createdAt: tiedAt })
    }
    await Conversation.insertMany(candidates)
    async function getPage(cursor, limit = 3) {
      const database = mongoose.connection.getClient()
      const previousMonitoring = database.monitorCommands
      const requests = new Set()
      let reads = 0
      let candidateReads = 0
      let fetched = 0
      function started({ requestId, commandName, command }) {
        if (!['find', 'getMore'].includes(commandName)) return
        reads++
        if ((command.find ?? command.collection) === 'conversations') {
          requests.add(requestId)
          candidateReads++
        }
      }
      function succeeded({ requestId, reply }) {
        if (requests.delete(requestId)) fetched += (reply.cursor?.firstBatch ?? reply.cursor?.nextBatch ?? []).length
      }
      database.monitorCommands = true
      database.on('commandStarted', started)
      database.on('commandSucceeded', succeeded)
      try {
        const body = await success(call('get', chats + '?limit=' + limit + (cursor ? '&cursor=' + cursor : ''), f.teacher), 200)
        assert.ok(candidateReads <= 6)
        assert.ok(fetched <= 300)
        assert.ok(reads <= 32)
        return body
      } finally {
        database.off('commandStarted', started)
        database.off('commandSucceeded', succeeded)
        database.monitorCommands = previousMonitoring
      }
    }

    const first = await getPage()
    assert.deepEqual(first.data, [])
    assert.equal(first.pagination.hasMore, true)
    const cursor = first.pagination.nextCursor
    assert.match(cursor, /^v2\.[A-Za-z0-9_-]{64}$/)
    assert.equal(Buffer.from(cursor.slice(3), 'base64url').includes(candidates[299]._id.id), false)
    const lastChar = cursor.endsWith('A') ? 'B' : 'A'
    await call('get', chats + '?cursor=' + cursor.slice(0, -1) + lastChar, f.teacher).expect(400)
    await call('get', chats + '?cursor=' + cursor, f.parent).expect(400)
    const middle = await getPage(cursor)
    assert.deepEqual(middle.data.map(({ _id }) => _id), expected.slice(0, 2))
    assert.equal(middle.pagination.hasMore, true)
    const last = await getPage(middle.pagination.nextCursor)
    assert.deepEqual(last.data.map(({ _id }) => _id), expected.slice(2))
    assert.deepEqual(last.pagination, { limit: 3, hasMore: false, nextCursor: null })
    const one = await getPage(cursor, 1)
    const two = await getPage(one.pagination.nextCursor, 1)
    assert.deepEqual([...one.data, ...two.data].map(({ _id }) => _id), expected.slice(0, 2))

    const parentRows = Array.from({ length: 260 }, (_, i) => ({
      _id: new mongoose.Types.ObjectId(),
      otherId: f.parent.id,
      studentId: i % 2 ? f.student.id : f.stranger.id,
      teacherId: new mongoose.Types.ObjectId(),
      createdAt: tiedAt,
    })).reverse()
    await Conversation.insertMany(parentRows)
    const queries = [
      ['conversation_teacher_cursor', { teacherId: f.teacher.id }, candidates[299]._id],
      ['conversation_participant_cursor', { otherId: f.parent.id }, parentRows[29]._id],
      ['conversation_child_cursor', { otherId: f.parent.id, studentId: f.student.id }, parentRows[29]._id],
    ]
    for (const [index, scope, boundaryId] of queries) {
      const ranges = [
        ['first', {}],
        ['tied', { createdAt: tiedAt, _id: { $lt: boundaryId } }],
        ['older', { createdAt: { $lt: tiedAt } }],
      ]
      for (const [range, predicate] of ranges) {
        const explain = await Conversation.find({ ...scope, archived: false, ...predicate })
          .sort({ createdAt: -1, _id: -1 }).limit(100).explain('executionStats')
        const winning = explain.queryPlanner.winningPlan.queryPlan ?? explain.queryPlanner.winningPlan
        const plan = JSON.stringify(winning)
        assert.match(plan, new RegExp(index))
        assert.doesNotMatch(plan, /"stage":"(?:COLLSCAN|SORT)"/)
        const { totalKeysExamined, totalDocsExamined, nReturned } = explain.executionStats
        assert.ok(totalKeysExamined <= 101 && totalDocsExamined <= 100)
        subtest.diagnostic(JSON.stringify({ index, range, totalKeysExamined, totalDocsExamined, nReturned,
          blockingSort: false, collectionScan: false }))
      }
    }
  })

  await scenario('messages replay safely, paginate, and mark incoming messages only', async (f) => {
    const conversation = (await success(open(f), 201)).data
    const path = chats + '/' + conversation._id
    const send = (actor, text, clientMsgId) => call('post', path + '/messages', actor, { text, clientMsgId })
    const [first, second] = await Promise.all([
      success(send(f.student, ' Hello ', ' retry '), 201),
      success(send(f.student, 'Hello', 'retry'), 201),
    ])
    assert.equal(first.data._id, second.data._id)
    assert.equal(first.data.senderId, f.student.id)
    assert.equal(first.data.text, 'Hello')
    assert.equal(first.data.read, false)
    assert.equal((await success(send(f.student, 'Hello', 'retry'), 201)).data._id, first.data._id)
    assert.equal(await Message.countDocuments(), 1)
    assert.equal(await auditCount('POST /chat/conversations/:id/messages'), 1)
    assert.deepEqual((await Notification.find().lean()).map((row) => String(row.userId)), [f.teacher.id])
    await send(f.student, 'Different text', 'retry').expect(409)
    await send(f.stranger, 'Not a member', 'x').expect(403)
    await call('get', path + '/messages?limit=0', f.student).expect(400)
    await call('post', path + '/messages', f.student, { text: 'a', clientMsgId: 'b', senderId: f.teacher.id })
      .expect(400)
    const reply = (await success(send(f.teacher, 'Reply', 'retry'), 201)).data
    const newest = await success(call('get', path + '/messages?limit=1', f.student), 200)
    assert.deepEqual(newest.data.map((row) => row._id), [reply._id])
    assert.deepEqual(newest.pagination, { page: 1, limit: 1, total: 2, totalPages: 2 })
    assert.deepEqual((await success(call('patch', path + '/read', f.student), 200)).data, { updated: 1 })
    assert.deepEqual((await success(call('patch', path + '/read', f.student), 200)).data, { updated: 0 })
    assert.equal((await Message.findById(reply._id)).read, true)
    assert.equal((await Message.findById(first.data._id)).read, false)
    assert.equal(await auditCount('PATCH /chat/conversations/:id/read'), 1)
  })

  await scenario('message and announcement audit failures roll back related writes', async (f, subtest) => {
    const conversation = (await success(open(f), 201)).data
    const original = Audit.create
    let injected = 0
    let unrelatedDuplicate = false
    subtest.mock.method(Audit, 'create', async function (record, ...args) {
      if (['POST /chat/conversations/:id/messages', 'POST /admin/announcements'].includes(record.action)) {
        assert.equal(await Notification.countDocuments(), 1)
        injected += 1
        if (unrelatedDuplicate) {
          throw Object.assign(new Error('Test duplicate on another index'), {
            code: 11000, keyPattern: { target: 1 },
          })
        }
        throw new Error('Test audit failure')
      }
      return original.call(this, record, ...args)
    })
    await call('post', chats + '/' + conversation._id + '/messages', f.student,
      { text: 'Rollback', clientMsgId: 'rollback' }).expect(500)
    await call('post', announcements, f.admin, { role: 'teacher', text: 'Rollback' }).expect(500)
    unrelatedDuplicate = true
    await call('post', chats + '/' + conversation._id + '/messages', f.student,
      { text: 'Unrelated duplicate', clientMsgId: 'another-key' }).expect(409)
    assert.equal(injected, 3)
    assert.equal(await Message.countDocuments(), 0)
    assert.equal(await Notification.countDocuments(), 0)
    assert.equal(await Audit.countDocuments(), 1)
  })

  await scenario('announcements target active role recipients and inbox is private', async (f) => {
    const archived = await user('teacher', { archived: true })
    await call('post', announcements, f.teacher, { role: 'student', text: 'Denied' }).expect(403)
    await call('post', announcements, f.admin, { role: 'all', text: 'Invalid' }).expect(400)
    assert.deepEqual((await success(call('post', announcements, f.admin,
      { role: 'teacher', text: ' Announcement ' }), 201)).data, { sent: 1 })
    const { data, pagination } = await success(call('get', inbox + '?limit=1', f.teacher), 200)
    assert.equal(data.length, 1)
    assert.equal(data[0].text, 'Announcement')
    assert.equal(data[0].userId, f.teacher.id)
    assert.equal(data[0].read, false)
    assert.equal(pagination.total, 1)
    assert.deepEqual((await success(call('get', inbox, f.student), 200)).data, [])
    assert.deepEqual((await success(call('get', inbox, f.admin), 200)).data, [])
    assert.deepEqual((await success(call('get', inbox, f.parent), 200)).data, [])
    await call('get', inbox + '?userId=' + archived.id, f.teacher).expect(400)
    const path = inbox + '/' + data[0]._id + '/read'
    await call('patch', path, f.student).expect(404)
    assert.equal((await success(call('patch', path, f.teacher), 200)).data.read, true)
    assert.equal((await success(call('patch', path, f.teacher), 200)).data.read, true)
    assert.equal(await auditCount('PATCH /notifications/:id/read'), 1)
    assert.equal(await auditCount('POST /admin/announcements'), 1)
    assert.equal(await Notification.countDocuments(), 1)
    await Notification.updateOne({ _id: data[0]._id }, { $set: { archived: true } })
    await call('patch', path, f.teacher).expect(404)
    assert.deepEqual((await success(call('get', inbox, f.teacher), 200)).data, [])
    assert.equal(await Conversation.countDocuments(), 0)
    assert.equal(await Message.countDocuments(), 0)
    assert.equal(await Knowledge.countDocuments(), 0)
  })

  await scenario('knowledge metadata is private and archival preserves chunks', async (f) => {
    const chunks = ['Historical policy chunk']
    const record = await Knowledge.create({
      title: 'Policy', category: 'faq', audience: 'all', chunks,
      vectors: [Array.from({ length: 512 }, () => 0)], uploadedBy: f.admin.id,
    })
    const path = knowledge + '/' + record.id
    await call('get', knowledge).expect(401)
    await call('get', knowledge, f.teacher).expect(403)
    await call('delete', path, f.teacher, { reason: 'Denied' }).expect(403)
    await call('delete', path, f.admin, {}).expect(400)
    await call('get', knowledge + '?page=1', f.admin).expect(400)
    const listed = await success(call('get', knowledge, f.admin), 200)
    assert.equal(listed.data.length, 1)
    const archived = await success(call('delete', path, f.admin, { reason: ' Superseded ' }), 200)
    for (const metadata of [listed.data[0], archived.data]) {
      assert.equal(metadata._id, record.id)
      assert.ok(!Object.hasOwn(metadata, 'chunks'))
      assert.ok(!Object.hasOwn(metadata, 'vectors'))
    }
    assert.equal(archived.data.archived, true)
    assert.equal(archived.data.archiveReason, 'Superseded')
    const saved = await Knowledge.findById(record.id).select('+vectors').lean()
    assert.deepEqual(saved.chunks, chunks)
    assert.deepEqual(saved.vectors, [])
    assert.deepEqual((await success(call('get', knowledge, f.admin), 200)).data, [])
    assert.equal(await auditCount('DELETE /admin/knowledge/:id'), 1)
  })

  await scenario('the 60-per-minute message limiter is independent of reads', async (f) => {
    const conversation = (await success(open(f), 201)).data
    const path = chats + '/' + conversation._id + '/messages'
    const first = await call('post', path, f.student, {}).expect(400)
    assert.equal(Number(first.headers['x-ratelimit-limit']), 60)
    const remaining = Number(first.headers['x-ratelimit-remaining'])
    assert.ok(Number.isInteger(remaining) && remaining >= 0 && remaining < 60)
    for (let i = 0; i < remaining; i++) await call('post', path, f.student, {}).expect(400)
    const rejected = await call('post', path, f.student, {}).expect(429)
    assert.equal(rejected.body.code, 'LIMIT')
    assert.deepEqual((await success(call('get', path, f.student), 200)).data, [])
    assert.deepEqual((await success(call('get', inbox, f.student), 200)).data, [])
    assert.equal(await Message.countDocuments(), 0)
  })

  await scenario('ingestion normalizes text and persists ordered embeddings at the input limit', async (f, st) => {
    const provider = mockKnowledgeProvider(st)
    const source = 'abcdefghijklmnopqrstuvwxyz'.repeat(462).slice(0, 12000)
    const exactLimit = await success(ingest(f.admin, { text: source }), 201)
    assert.match(exactLimit.data.docId, /^[a-f0-9]{24}$/)
    assert.deepEqual(exactLimit.data, { docId: exactLimit.data.docId, chunkCount: 17 })
    const saved = await Knowledge.findById(exactLimit.data.docId).select('+vectors').lean()
    const expected = Array.from({ length: 17 }, (_, i) => source.slice(i * 700, i * 700 + 800))
    assert.deepEqual(saved.chunks, expected)
    assert.equal(saved.chunks.at(-1).length, 800)
    assert.equal(saved.chunks[0].slice(-100), saved.chunks[1].slice(0, 100))
    assert.deepEqual(saved.vectors, expected.map((_, index) => embedding(index + 1)))
    assert.deepEqual(provider.mock.calls[0].arguments[0].input, expected)
    assert.equal(saved.title, 'Library policy')
    assert.equal(saved.category, 'faq')
    assert.equal(saved.audience, 'teacher')
    assert.equal(String(saved.uploadedBy), f.admin.id)
    assert.ok(!Object.hasOwn(saved, 'text'))
    assert.ok(!Object.hasOwn(saved, 'approved'))
    const savedAudit = await Audit.findOne({ action: ingestAction, target: exactLimit.data.docId })
    assert.equal(String(savedAudit.actorId), f.admin.id)

    const text = 'a'.repeat(799) + ' \t\n b'
    const shortTail = await success(ingest(f.admin, { text }), 201)
    assert.equal(shortTail.data.chunkCount, 2)
    const normalized = 'a'.repeat(799) + ' b'
    assert.deepEqual(provider.mock.calls[1].arguments[0].input, [
      normalized.slice(0, 800), normalized.slice(700),
    ])
    assert.equal((await success(ingest(f.admin, { text: 'The library opens on school days.' }), 201)).data.chunkCount, 1)
    assert.equal(await auditCount(ingestAction), 3)
  })

  await scenario('ingestion rejects unauthorized, malformed and prohibited input before embedding', async (f, st) => {
    const provider = mockKnowledgeProvider(st)
    await ingest(null).expect(401)
    await ingest(f.teacher).expect(403)
    for (const invalid of [
      { title: ' ' }, { title: 'x'.repeat(181) }, { category: 'unknown' }, { audience: 'unknown' },
      { approved: false }, { approved: undefined }, { approved: 'true' }, { text: 'x'.repeat(9) },
      { text: 'x'.repeat(12001) }, { uploadedBy: f.teacher.id }, { vectors: [] },
    ]) {
      resetIngestQuota()
      await ingest(f.admin, invalid).expect(400)
    }
    resetIngestQuota()
    await ingest(f.admin).query({ scope: 'all' }).expect(400)
    for (const blocked of [{ title: 'Student ID policy' }, { text: 'Policy for payment \n\t id records' }]) {
      const { body } = await ingest(f.admin, blocked).expect(400)
      assert.equal(body.message, 'Use anonymous policy text only')
    }
    assert.equal(provider.mock.calls.length, 0)
    assert.equal(await Knowledge.countDocuments(), 0)
    assert.equal(await auditCount(ingestAction), 0)
  })

  await scenario('provider rejection and invalid vectors persist no Knowledge or audit', async (f, st) => {
    let reply
    const provider = mockKnowledgeProvider(st, (args) => reply(args))
    for (const failure of [
      () => { throw new Error('Synthetic private diagnostic') },
      () => ({ data: [] }),
      () => ({ data: [{ index: 0, embedding: Array(511).fill(0) }] }),
      () => ({ data: [{ index: 0, embedding: embedding(Infinity) }] }),
      () => ({ data: [{ index: 1, embedding: embedding(0) }] }),
    ]) {
      resetIngestQuota()
      reply = failure
      const { body } = await ingest(f.admin).expect(500)
      assert.deepEqual(body, {
        success: false, code: 'INTERNAL', message: 'Embedding unavailable', fieldErrors: {},
      })
      assert.equal(await Knowledge.countDocuments(), 0)
      assert.equal(await auditCount(ingestAction), 0)
    }
    assert.equal(provider.mock.calls.length, 5)
  })

  await scenario('audit failure rolls back ingestion and retry reuses one embedding call', async (f, st) => {
    const provider = mockKnowledgeProvider(st)
    const original = Audit.create
    let mode = 'fail'
    let attempts = 0
    st.mock.method(Audit, 'create', async function (row, ...args) {
      if (row.action !== ingestAction) return original.call(this, row, ...args)
      assert.equal(await Knowledge.countDocuments(), 1)
      attempts++
      if (mode === 'fail') throw new Error('Synthetic audit failure')
      if (attempts === 2) {
        const error = new mongoose.mongo.MongoServerError({ message: 'Synthetic retry' })
        error.addErrorLabel('TransientTransactionError')
        throw error
      }
      return original.call(this, row, ...args)
    })
    await ingest(f.admin).expect(500)
    assert.equal(await Knowledge.countDocuments(), 0)
    assert.equal(await auditCount(ingestAction), 0)
    mode = 'retry'
    const { data } = await success(ingest(f.admin), 201)
    assert.equal(attempts, 3)
    assert.equal(provider.mock.calls.length, 2)
    assert.equal(await Knowledge.countDocuments(), 1)
    assert.equal(await Audit.countDocuments({ action: ingestAction, target: data.docId }), 1)
  })

  await scenario('ingested metadata, S4 audience scope and historical archive interoperate', async (f, st) => {
    const sentence = 'The library opens on school days.'
    const provider = mockKnowledgeProvider(st, ({ input }) => ({
      data: input.map((_, index) => ({ index, embedding: embedding(1) })),
    }))
    const responses = st.mock.method(OpenAI.Responses.prototype, 'create', async ({ input }) => {
      assert.deepEqual(JSON.parse(input).passages, [sentence])
      return { output_text: sentence }
    })
    const { data } = await success(ingest(f.admin, { text: sentence }), 201)
    const listed = (await success(call('get', knowledge, f.admin), 200)).data
    assert.equal(listed.length, 1)
    assert.equal(listed[0]._id, data.docId)
    const query = (actor) => success(call('post', '/ai/query', actor, { question: 'When does the library open?' }), 200)
    assert.deepEqual((await query(f.student)).data.sources, [])
    assert.equal(provider.mock.calls.length, 1)
    const teacherAnswer = (await query(f.teacher)).data
    assert.equal(teacherAnswer.grounded, true)
    assert.deepEqual(teacherAnswer.sources, [{ title: 'Library policy', docId: data.docId, excerpt: sentence }])
    const archived = (await success(call('delete', knowledge + '/' + data.docId, f.admin,
      { reason: 'Superseded' }), 200)).data
    for (const metadata of [listed[0], archived]) {
      assert.ok(!Object.hasOwn(metadata, 'chunks'))
      assert.ok(!Object.hasOwn(metadata, 'vectors'))
    }
    const saved = await Knowledge.findById(data.docId).select('+vectors').lean()
    assert.equal(saved.archived, true)
    assert.deepEqual(saved.chunks, [sentence])
    assert.deepEqual(saved.vectors, [])
    assert.deepEqual((await query(f.teacher)).data.sources, [])
    assert.equal(provider.mock.calls.length, 2)
    assert.equal(responses.mock.calls.length, 1)
  })

  await scenario('the ingestion quota is four per minute and separate from metadata reads', async (f, st) => {
    const provider = mockKnowledgeProvider(st)
    for (let attempt = 0; attempt < 4; attempt++) {
      const response = await ingest(f.admin, { approved: false }).expect(400)
      assert.equal(Number(response.headers['x-ratelimit-limit']), 4)
    }
    const limited = await ingest(f.admin).expect(429)
    assert.equal(limited.body.code, 'LIMIT')
    assert.deepEqual((await success(call('get', knowledge, f.admin), 200)).data, [])
    assert.equal(provider.mock.calls.length, 0)
  })
})

test('conversation list preserves authorization and creation order across candidate counts', { timeout: 60000 }, async (t) => {
  const uri = await startReplica(t)
  assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:\d+\/schoolhub_test\?replicaSet=test$/)
  await mongoose.connect(uri, { monitorCommands: true })
  const { listConversations } = await import('../src/services/chat.service.js')
  const f = await fixture()
  const actor = { id: f.parent.id, role: 'parent' }
  const sessionId = f.enrollment.sessionId
  const sectionId = f.enrollment.sectionId
  const subjectId = f.allocation.subjectId
  const matched = []
  const client = mongoose.connection.getClient()
  const rows = []

  for (const candidates of [1, 25, 100]) {
    for (let index = rows.length; index < candidates; index++) {
      const student = index % 3 === 0 ? f.student : await user('student')
      const teacher = index === 0 || index % 3 === 1 ? f.teacher : await user('teacher')
      if (student !== f.student) {
        const enrollment = { studentId: student.id, sessionId, sectionId, rollNo: String(index + 2) }
        await Enrollment.create(enrollment)
        await ParentLink.create({
          studentId: student.id, parentId: f.parent.id, relation: 'guardian', archived: index % 5 === 3,
        })
      }
      if (teacher !== f.teacher) {
        await Allocation.create({ teacherId: teacher.id, sectionId, subjectId, archived: index % 5 === 2 })
      }
      const row = await Conversation.create({
        studentId: student.id, teacherId: teacher.id, otherId: f.parent.id,
        createdAt: new Date(Date.UTC(2026, 0, Math.floor(index / 2) + 1)),
      })
      rows.push(row)
      const linked = student === f.student || index % 5 !== 3
      const allocated = teacher === f.teacher || index % 5 !== 2
      if (linked && allocated) matched.unshift(row.id)
    }

    await listConversations({ actor })
    const reads = {}
    const observe = ({ commandName, command }) => {
      const collection = commandName === 'find' ? command.find : command.collection
      if (collection && ['find', 'getMore'].includes(commandName)) {
        reads[collection] = (reads[collection] ?? 0) + 1
      }
    }
    client.on('commandStarted', observe)
    const start = performance.now()
    let actual
    try {
      actual = await listConversations({ actor })
    } finally {
      client.off('commandStarted', observe)
    }
    const elapsed = performance.now() - start
    assert.deepEqual(actual.map(({ id }) => id), matched)
    const total = Object.values(reads).reduce((sum, count) => sum + count, 0)
    assert.ok(total <= 10, `Expected at most 10 database reads, measured ${total}`)
    t.diagnostic(JSON.stringify({
      candidates, authorized: actual.length, denied: candidates - actual.length, total, reads,
      elapsedMs: Number(elapsed.toFixed(2)),
    }))
  }
})
