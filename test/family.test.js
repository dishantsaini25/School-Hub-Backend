import assert from 'node:assert/strict'
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { devNull } from 'node:os'
import test from 'node:test'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import mongoose from 'mongoose'
import request from 'supertest'
import { z } from 'zod'
import { startReplica } from './replica.js'
import { assertContractParity, excludeAdditions, loadRegression } from './helpers/apiRegression.js'

const signingKey = randomBytes(32).toString('hex')
Object.assign(process.env, {
  DOTENV_PATH: devNull,
  DOTENV_CONFIG_PATH: devNull,
  NODE_ENV: 'test',
  MONGODB_URI: '',
  JWT_SECRET: signingKey,
  PORTAL: 'http://localhost:5173',
  SITE: 'http://localhost:3000',
  RAZORPAY_KEY_ID: '',
  RAZORPAY_KEY_SECRET: '',
  RAZORPAY_WEBHOOK_SECRET: '',
})

const { app } = await import('../src/app.js')
const { contract } = await import('../src/contracts/index.js')
const { familyRouter } = await import('../src/routers/family.router.js')
const { Audit } = await import('../src/models/audit.model.js')
const { User } = await import('../src/models/user.model.js')
const { Login } = await import('../src/models/login.model.js')
const { ParentLink } = await import('../src/models/parentLink.model.js')
const { AcademicSession } = await import('../src/models/academicSession.model.js')
const { Allocation } = await import('../src/models/allocation.model.js')
const { Attendance } = await import('../src/models/attendance.model.js')
const { Class } = await import('../src/models/class.model.js')
const { Enrollment } = await import('../src/models/enrollment.model.js')
const { Exam } = await import('../src/models/exam.model.js')
const { Mark } = await import('../src/models/mark.model.js')
const { Section } = await import('../src/models/section.model.js')
const { Subject } = await import('../src/models/subject.model.js')
const { Timetable } = await import('../src/models/timetable.model.js')
const { Assignment } = await import('../src/models/assignment.model.js')
const { Notification } = await import('../src/models/notification.model.js')
const { Submission } = await import('../src/models/submission.model.js')
const { Application } = await import('../src/models/application.model.js')
const { IdentityClaim } = await import('../src/models/identityClaim.model.js')
const { FeeStructure } = await import('../src/models/feeStructure.model.js')
const { Invoice } = await import('../src/models/invoice.model.js')
const { LeaveRequest } = await import('../src/models/leaveRequest.model.js')
const { Payment } = await import('../src/models/payment.model.js')
const { WebhookEvent } = await import('../src/models/webhookEvent.model.js')
const { email } = await import('../src/validators/identity.validator.js')
const { date, id, password, positive, text } = await import('../src/validators/common.validator.js')
const { today } = await import('../src/utils/date.util.js')
const api = request(app)
const childrenPath = '/api/v1/parent/children'
const leavesPath = (studentId) => childrenPath + '/' + studentId + '/leaves'
const invoicesPath = (studentId) => childrenPath + '/' + studentId + '/invoices'
const dashboardPath = (studentId) => childrenPath + '/' + studentId + '/dashboard'
const publicApplications = '/api/v1/public/applications'
const publicClasses = '/api/v1/public/classes'
const adminApplications = '/api/v1/admin/applications'
const leaveAction = 'POST /parent/children/:id/leaves'
const reviewAction = 'PATCH /admin/applications/:id/status'
const enrollAction = 'POST /admin/applications/:id/enroll'
const applicationAction = 'POST /public/applications'
const badId = 'Invalid string: must match pattern /^[a-f0-9]{24}$/'
const requiredText = 'Invalid input: expected string, received undefined'
const emptyText = 'Too small: expected string to have >=1 characters'
const json = (doc) => JSON.parse(JSON.stringify(doc))
const missingId = () => String(new mongoose.Types.ObjectId())
const statusPath = (key) => publicApplications + '/' + key + '/status'
const reviewPath = (key) => adminApplications + '/' + key + '/status'
const enrollPath = (key) => adminApplications + '/' + key + '/enroll'
const hashToken = (token) => createHash('sha256').update(token).digest('hex')
let requestCount = 0

test('pending Student cannot authenticate while a linked Parent retains eligible access', { timeout: 45000 }, async t => {
  const uri = await startReplica(t)
  if (!uri) return
  assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:[1-9]\d*\/schoolhub_test\?replicaSet=test$/)
  await mongoose.connect(uri)
  const f = await fixtures()
  const child = await User.create({ name: 'Pending Student', role: 'student',
    email: 'pending-student@example.invalid', activationState: 'pending' })
  const link = await ParentLink.create({ parentId: f.parent.id, studentId: child.id, relation: 'guardian' })
  await Enrollment.create({ studentId: child.id, sessionId: f.session.id, sectionId: f.section.id, rollNo: 'P01' })
  const invoice = await Invoice.create({ studentId: child.id, head: 'Synthetic tuition',
    amountPaise: 1500, dueDate: '2026-06-01', paid: false })
  const paymentStatus = '/api/v1/payments/invoices/' + invoice.id + '/status'
  const login = await api.post('/api/v1/auth/login').send({ email: child.email, password: 'Synthetic-password' }).expect(401)
  assert.equal(login.headers['set-cookie'], undefined)
  await read('/api/v1/student/dashboard', await sessionFor(child), 401)
  assert.ok((await read(childrenPath, f.parentToken)).data.some(({ studentId }) => studentId._id === child.id))
  assert.equal((await read(dashboardPath(child.id), f.parentToken)).data.duePaise, 1500)
  assert.equal((await read(invoicesPath(child.id), f.parentToken)).data[0]._id, invoice.id)
  assert.equal((await read(paymentStatus, f.parentToken)).data.invoiceId, invoice.id)
  await read(invoicesPath(child.id), f.otherToken, 403)
  await read(paymentStatus, f.otherToken, 404)
  await read(dashboardPath(child.id), f.teacherToken, 403)
  await ParentLink.updateOne({ _id: link.id }, { archived: true })
  await read(invoicesPath(child.id), f.parentToken, 403)
  await ParentLink.updateOne({ _id: link.id }, { archived: false })
  await User.updateOne({ _id: child.id }, { role: 'teacher' })
  await read(invoicesPath(child.id), f.parentToken, 403)
  await User.updateOne({ _id: child.id }, { role: 'student', archived: true })
  await read(invoicesPath(child.id), f.parentToken, 403)
})

function user(name, role, archived = false) {
  return User.create({
    name,
    role,
    archived,
    email: name.toLowerCase().replaceAll(' ', '.') + '@example.invalid',
    passwordHash: 'synthetic-password-hash',
  })
}

async function sessionFor(userDoc, expiresIn = 60_000) {
  const login = await Login.create({
    userId: userDoc.id,
    tokenHash: randomBytes(32).toString('hex'),
    expiresAt: new Date(Date.now() + expiresIn),
  })
  return jwt.sign({ sub: userDoc.id, sid: login.id }, signingKey, {
    algorithm: 'HS256',
    expiresIn: '15m',
  })
}

async function fixtures() {
  const parent = await user('First Parent', 'parent')
  const otherParent = await user('Second Parent', 'parent')
  const emptyParent = await user('Empty Parent', 'parent')
  const teacher = await user('Class Teacher', 'teacher')
  const child = await user('Shared Child', 'student')
  const noLeaveChild = await user('Child Without Leaves', 'student')
  const archivedLinkChild = await user('Archived Link Child', 'student')
  const archivedStudent = await user('Archived Student', 'student', true)
  const unrelatedChild = await user('Unrelated Child', 'student')
  // References are ObjectIds. Mongoose allows fixtures whose target is absent
  // or has the wrong role, so the HTTP filter can be tested against both.
  const missingId = new mongoose.Types.ObjectId()
  const links = [
    [parent, child.id, false],
    [parent, noLeaveChild.id, false],
    [parent, archivedLinkChild.id, true],
    [parent, archivedStudent.id, false],
    [parent, missingId, false],
    [parent, teacher.id, false],
    [otherParent, child.id, false],
    [otherParent, unrelatedChild.id, false],
    [emptyParent, archivedStudent.id, false],
  ]
  await ParentLink.create(links.map(([owner, studentId, archived]) => ({
    parentId: owner.id, studentId, archived, relation: 'guardian',
  })))
  const session = await AcademicSession.create({
    name: 'Synthetic Year', startDate: '2026-04-01', endDate: '2027-03-31',
    isCurrent: true,
  })
  const classDoc = await Class.create({ name: 'Synthetic Grade' })
  const section = await Section.create({
    sessionId: session.id, classId: classDoc.id, classTeacherId: teacher.id,
    name: 'Synthetic Section', capacity: 10,
  })
  const createLeave = (owner, reason) => LeaveRequest.create({
    parentId: owner.id, studentId: child.id, sectionId: section.id,
    fromDate: '2026-06-01', toDate: '2026-06-02', reason, status: 'pending',
  })
  return {
    parent, child, noLeaveChild, archivedLinkChild, archivedStudent, unrelatedChild,
    teacher, missingId, session, classDoc, section,
    firstLeave: await createLeave(parent, 'First synthetic request'),
    secondLeave: await createLeave(otherParent, 'Second synthetic request'),
    parentToken: await sessionFor(parent),
    otherToken: await sessionFor(otherParent),
    emptyToken: await sessionFor(emptyParent),
    teacherToken: await sessionFor(teacher),
    expiredToken: await sessionFor(parent, -60_000),
  }
}

async function read(path, token, status = 200) {
  requestCount++
  const req = api.get(path)
  if (token) req.auth(token, { type: 'bearer' })
  const response = await req.expect(status).expect('Content-Type', /json/)
  return response.body
}

function expectData(body, data) {
  assert.deepEqual(body, { success: true, message: 'OK', data })
}

function expectError(body, code, message, fieldErrors = {}) {
  assert.deepEqual(Object.keys(body).sort(), ['code', 'fieldErrors', 'message', 'success'])
  assert.equal(body.success, false)
  assert.equal(body.code, code)
  assert.equal(body.message, message)
  assert.deepEqual(body.fieldErrors, fieldErrors)
}

// Find the installed middleware by method and path so quota isolation uses the same store as HTTP requests.
function rateMiddleware(method, path) {
  const layer = familyRouter.stack.find((entry) =>
    entry.route?.path === path && entry.route.methods[method.toLowerCase()],
  )
  return layer?.route.stack.find(({ handle }) => typeof handle.resetKey === 'function')?.handle
}

async function isolatedRate(method, path, run) {
  const limiter = rateMiddleware(method, path)
  assert.ok(limiter)
  // Supertest makes real loopback requests. Clear only this route's test bucket.
  const reset = () => {
    for (const key of ['127.0.0.1', '::ffff:127.0.0.1', '::/56']) limiter.resetKey(key)
  }
  reset()
  try {
    await run()
  } finally {
    reset()
  }
}

async function send(method, path, status, { body, token, tracking, headers } = {}) {
  requestCount++
  const req = api[method](path)
  if (headers) req.set(headers)
  if (body !== undefined) req.send(body)
  if (token) req.auth(token, { type: 'bearer' })
  if (tracking !== undefined) req.set('X-Status-Token', tracking)
  return req.expect(status).expect('Content-Type', /json/)
}

const errorsByStatus = {
  400: 'INVALID', 401: 'UNAUTHORIZED', 403: 'FORBIDDEN', 404: 'NOT_FOUND',
  409: 'CONFLICT', 429: 'LIMIT', 500: 'INTERNAL',
}

async function rejected(method, path, status, message = errorsByStatus[status], options, fields) {
  const response = await send(method, path, status, options)
  expectError(response.body, errorsByStatus[status], message, fields)
  return response
}

async function snapshot(models) {
  const result = []
  // Operations sharing a MongoDB transaction must run sequentially.
  for (const Model of models) result.push(await Model.find().sort('_id').lean())
  return result
}

function added(before, after, count = 1) {
  const ids = new Set(before.map(({ _id }) => String(_id)))
  assert.deepEqual(after.filter(({ _id }) => ids.has(String(_id))), before)
  const rows = after.filter(({ _id }) => !ids.has(String(_id)))
  assert.equal(rows.length, count)
  return rows
}

async function failAudit(t, action, observe, run) {
  const db = mongoose.connection.db
  const name = Audit.collection.collectionName
  const [{ options }] = await db.listCollections({ name }).toArray()
  const {
    validator = {}, validationLevel = 'strict', validationAction = 'error',
  } = options
  const guard = { action: { $ne: action } }
  await db.command({
    collMod: name,
    validator: Object.keys(validator).length ? { $and: [validator, guard] } : guard,
    validationLevel: 'strict',
    validationAction: 'error',
  })
  const create = Audit.create
  let calls = 0
  let failure
  const probe = t.mock.method(Audit, 'create', async function (...args) {
    if (args[0]?.action !== action) return create.apply(this, args)
    calls++
    await observe()
    try {
      return await create.apply(this, args)
    } catch (error) {
      failure = error.code
      throw error
    }
  })
  try {
    await run()
    assert.equal(calls, 1)
    assert.equal(failure, 121)
  } finally {
    probe.mock.restore()
    await db.command({ collMod: name, validator, validationLevel, validationAction })
  }
}

test('normal app startup registers the complete family route contract', () => {
  const shapes = {
    attendance: 'days, percentage, records[]',
    timetable: 'Timetable[]',
    exams: 'Exam[]',
    results: 'published paper scores, percentage, grade[]',
    teachers: 'Allocation[] with names',
    assignments: 'Assignment[] with submission',
    progress: 'results[], monthly[]',
  }
  const childPath = '/parent/children/:id/'
  const expectedPaths = [
    '/parent/children',
    ...['leaves', 'invoices', 'dashboard', ...Object.keys(shapes)].map((kind) => childPath + kind),
  ]
  const operations = contract.map(({ method, path }) => method + ' ' + path)
  const { baseline, additions } = loadRegression()
  assertContractParity(contract, baseline, additions)
  assert.equal(operations.length, 163 + additions.length)
  assert.equal(new Set(operations).size, operations.length)
  assert.deepEqual(
    operations.filter((key) => key.startsWith('GET /parent/children')).sort(),
    expectedPaths.map((path) => 'GET ' + path).sort(),
  )
  for (const [kind, output] of Object.entries(shapes)) {
    const entry = contract.find(({ method, path }) => method === 'GET' && path === childPath + kind)
    assert.equal(entry.access, 'parent')
    assert.equal(entry.status, 200)
    assert.equal(entry.output, output)
    assert.deepEqual(Object.keys(entry.query.properties), ['sessionId'])
    assert.equal(entry.query.properties.sessionId.pattern, '^[a-f0-9]{24}$')
    assert.deepEqual(entry.query.required ?? [], [])
    assert.equal(entry.query.additionalProperties, false)
  }
  const listQuery = {
    page: z.coerce.number().int().min(1).max(10000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(25),
  }
  const financeQuery = {
    page: z.coerce.number().int().min(1).max(10000).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
    status: z.enum(['active', 'archived', 'all']).optional(),
  }
  const feeFields = { sessionId: id, classId: id, head: text, amountPaise: positive }
  const sorts = (...fields) => z.enum(['newest', 'oldest', ...fields]).default('newest')
  const feeBrowse = { ...listQuery, status: z.enum(['active', 'archived', 'all']).default('active'),
    id: id.optional(), sessionId: id.optional(), classId: id.optional(), q: text.optional(), sort: sorts('headAsc') }
  const invoiceBrowse = { ...listQuery, id: id.optional(), studentId: id.optional(), applicationId: id.optional(),
    paid: z.enum(['true', 'false']).optional(), dueFrom: date.optional(), dueTo: date.optional(), sort: sorts('dueAsc') }
  const applicationBrowse = { ...listQuery, id: id.optional(), sessionId: id.optional(), classId: id.optional(),
    stage: z.enum(['submitted', 'approved', 'rejected', 'enrolled']).optional(), sort: sorts() }
  const expected = [
    ['GET', '/parent/children', 'parent', 200, 'ParentLink[] with student name'],
    ['GET', childPath + 'leaves', 'parent', 200, 'LeaveRequest[]'],
    ['GET', childPath + 'invoices', 'parent', 200, 'Invoice[]', {}, {
      ...financeQuery, id: id.optional(), paid: z.enum(['true', 'false']).optional(),
      dueFrom: date.optional(), dueTo: date.optional(), sort: z.enum(['newest', 'oldest', 'dueAsc']).optional(),
    }],
    ['GET', childPath + 'dashboard', 'parent', 200,
      'name, section, rollNo, attendancePercent, latestResult, assignments, duePaise', {}, { sessionId: id.optional() }],
    ...Object.entries(shapes).map(([kind, shape]) =>
      ['GET', childPath + kind, 'parent', 200, shape, {}, { sessionId: id.optional() }],
    ),
    ['POST', childPath + 'leaves', 'parent', 201, 'LeaveRequest', { fromDate: date, toDate: date, reason: text }],
    ['GET', '/parent/payments', 'parent', 200, 'Payment[]', {}, {
      ...financeQuery, state: z.enum(['creating', 'created', 'paid']).optional(),
      createdFrom: date.optional(), createdTo: date.optional(), sort: z.enum(['newest', 'oldest']).optional(),
    }],
    ['GET', '/admin/fee-structures', 'admin', 200, 'FeeStructure[]', {}, feeBrowse, true],
    ['POST', '/admin/fee-structures', 'admin', 201, 'FeeStructure', feeFields],
    ['GET', '/admin/fee-structures/:id', 'admin', 200, 'FeeStructure'],
    ['PATCH', '/admin/fee-structures/:id', 'admin', 200, 'FeeStructure', z.object(feeFields).partial().shape],
    ['DELETE', '/admin/fee-structures/:id', 'admin', 200, 'FeeStructure', { reason: text }],
    ['GET', '/admin/invoices', 'admin', 200, 'Invoice[]', {}, invoiceBrowse, true],
    ['POST', '/admin/invoices', 'admin', 201, 'Invoice', { studentId: id, feeId: id, dueDate: date }],
    ['GET', '/public/classes', 'public', 200, 'Class[]'],
    ['POST', '/public/applications', 'public', 201, 'applicationId',
      { studentName: text, guardianName: text, email, classId: id }, {}, false, 5],
    ['GET', '/public/applications/:id/status', 'applicant', 200,
      'status, invoice (_id, amountPaise, paid) or null, optional paymentId', {}, {}, false, 30],
    ['GET', '/admin/applications', 'admin', 200, 'Application[]', {}, applicationBrowse, true],
    ['PATCH', '/admin/applications/:id/status', 'admin', 200, 'Application',
      { status: z.enum(['approved', 'rejected']), note: text }],
    ['POST', '/admin/applications/:id/enroll', 'admin', 201, 'Enrollment',
      { sectionId: id, rollNo: text, studentEmail: email,
        guardianMode: z.enum(['existing', 'new']).optional(), expectedAssociationVersion: z.int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
        studentPassword: password.optional(), parentPassword: password.optional() }],
  ]
  const schema = (fields) => z.toJSONSchema(z.strictObject(fields), { io: 'input' })
  const familyOperations = excludeAdditions(contract, additions)
    .filter(({ path }) => /^\/(?:parent|public|admin\/(?:fee-structures|invoices|applications))(?:\/|$)/.test(path))
    .map(({ method, path }) => method + ' ' + path)
  assert.equal(expected.length, 26)
  assert.deepEqual(familyOperations.sort(),
    expected.map(([method, path]) => method + ' ' + path).sort())
  for (const [method, path, access, status, output, body = {}, query = {}, list = false, limit] of expected) {
    const submission = method === 'POST' && path === '/admin/invoices' ? {
      headers: { 'Idempotency-Key': 'optional 64 lowercase hexadecimal characters' },
      replayStatus: 200,
    } : method === 'POST' && path === '/public/applications' ? {
      headers: {
        'Idempotency-Key': '64 lowercase hexadecimal characters',
        'X-Status-Token': '64 lowercase hexadecimal characters',
      },
      replayStatus: 200,
    } : {}
    assert.deepEqual(
      contract.find((entry) => entry.method === method && entry.path === path),
      { method, path, access, status, output, body: schema(body), query: schema(query), list, ...submission },
    )
    const middleware = rateMiddleware(method, path)
    assert.equal(Boolean(middleware), Boolean(limit))
  }
})

test('Family endpoint integration', { timeout: 120_000 }, async (t) => {
  const uri = await startReplica(t)
  if (!uri) return
  assert.ok(
    /^mongodb:\/\/127\.0\.0\.1:[1-9]\d*\/schoolhub_test\?replicaSet=test$/.test(uri),
    'Expected only the private loopback test replica URI',
  )
  await mongoose.connect(uri, { autoCreate: false, autoIndex: false })
  assert.equal(mongoose.connection.host, '127.0.0.1')
  assert.equal(mongoose.connection.name, 'schoolhub_test')
  assert.equal(mongoose.connection.db.databaseName, 'schoolhub_test')
  const hello = await mongoose.connection.db.admin().command({ hello: 1 })
  assert.equal(hello.setName, 'test')
  assert.equal(hello.isWritablePrimary, true)
  const endpoint = new URL(uri)
  assert.deepEqual(hello.hosts, [endpoint.host])
  for (const Model of Object.values(mongoose.models)) {
    await Model.createCollection()
    await Model.createIndexes()
  }

  const f = await fixtures()
  const list = () => read(childrenPath, f.parentToken)
  const ids = (body) => body.data.map((link) => link.studentId?._id)

  await t.test('children: returns the active links to active students', async () => {
    assert.deepEqual(ids(await list()).sort(), [f.child.id, f.noLeaveChild.id].sort())
  })
  for (const [label, id] of [
    ['archived link', f.archivedLinkChild.id],
    ['archived student', f.archivedStudent.id],
    ['missing student', String(f.missingId)],
    ['non-student', f.teacher.id],
    ["another parent's child", f.unrelatedChild.id],
  ]) {
    await t.test('children: excludes ' + label, async () => {
      const body = await list()
      assert.equal(ids(body).includes(id), false)
      assert.ok(body.data.every((link) => link.studentId?._id))
    })
  }
  await t.test('children: no qualifying links yields an empty array', async () => {
    expectData(await read(childrenPath, f.emptyToken), [])
  })
  for (const [label, path, token, status, code, message, fieldErrors] of [
    ['missing authentication', childrenPath, undefined, 401, 'UNAUTHORIZED', 'Sign in again'],
    ['expired session', childrenPath, f.expiredToken, 401, 'UNAUTHORIZED', 'Session expired'],
    ['wrong role', childrenPath, f.teacherToken, 403, 'FORBIDDEN', 'Role denied'],
    ['unexpected query', childrenPath + '?parentId=unexpected', f.parentToken, 400, 'INVALID', 'INVALID', {
      '': 'Unrecognized key: "parentId"',
    }],
  ]) {
    await t.test('children: rejects ' + label, async () => {
      expectError(await read(path, token, status), code, message, fieldErrors)
    })
  }
  await t.test('children: preserves the envelope and student projection', async () => {
    const body = await list()
    assert.equal(body.data.length, 2)
    expectData(body, body.data)
    for (const link of body.data) {
      assert.equal(link.parentId, f.parent.id)
      assert.equal(link.relation, 'guardian')
      assert.equal(link.archived, false)
      const student = [f.child, f.noLeaveChild].find((doc) => doc.id === link.studentId._id)
      assert.ok(student)
      assert.deepEqual(link.studentId, { _id: student.id, name: student.name })
    }
  })

  const childLeaves = leavesPath(f.child.id)
  await t.test('leaves: linked parent receives their leave history', async () => {
    expectData(await read(childLeaves, f.parentToken), [json(f.firstLeave)])
  })
  await t.test('leaves: linked child without matching leave yields an empty array', async () => {
    expectData(await read(leavesPath(f.noLeaveChild.id), f.parentToken), [])
  })
  await t.test('leaves: two linked parents only see their own requests', async () => {
    expectData(await read(childLeaves, f.parentToken), [json(f.firstLeave)])
    expectData(await read(childLeaves, f.otherToken), [json(f.secondLeave)])
  })
  for (const [label, path, token, status, code, message, fieldErrors] of [
    ['unrelated child', leavesPath(f.unrelatedChild.id), f.parentToken, 403, 'FORBIDDEN', 'Child unavailable'],
    ['archived link', leavesPath(f.archivedLinkChild.id), f.parentToken, 403, 'FORBIDDEN', 'Child unavailable'],
    ['archived student', leavesPath(f.archivedStudent.id), f.parentToken, 403, 'FORBIDDEN', 'Child unavailable'],
    ['malformed child ID', leavesPath('not-an-id'), f.parentToken, 400, 'INVALID', 'INVALID', {
      '': 'Invalid string: must match pattern /^[a-f0-9]{24}$/',
    }],
    ['missing authentication', childLeaves, undefined, 401, 'UNAUTHORIZED', 'Sign in again'],
    ['wrong role', childLeaves, f.teacherToken, 403, 'FORBIDDEN', 'Role denied'],
  ]) {
    await t.test('leaves: rejects ' + label, async () => {
      expectError(await read(path, token, status), code, message, fieldErrors)
    })
  }

  const application = await Application.create({
    sessionId: f.session.id,
    classId: f.classDoc.id,
    studentName: 'Synthetic Applicant',
    guardianName: 'Synthetic Applicant Guardian',
    email: 'synthetic.applicant@example.invalid',
    tokenHash: randomBytes(32).toString('hex'),
    status: 'approved',
  })
  const invoiceFields = { head: 'Tuition', amountPaise: 25_000, dueDate: '2026-07-15' }
  const [paidInvoice, unpaidInvoice] = await Invoice.create([
    { ...invoiceFields, studentId: f.child.id, paid: true },
    { ...invoiceFields, studentId: f.child.id, paid: false },
  ])
  await Invoice.create([
    { ...invoiceFields, studentId: f.unrelatedChild.id, paid: false },
    { ...invoiceFields, studentId: f.archivedLinkChild.id, paid: false },
    { ...invoiceFields, studentId: f.archivedStudent.id, paid: false },
    { ...invoiceFields, head: 'Admission', applicationId: application.id, paid: false },
  ])

  const childInvoices = invoicesPath(f.child.id)
  const byInvoiceId = (a, b) => a._id.localeCompare(b._id)
  const expectedInvoices = [paidInvoice, unpaidInvoice].map(json).sort(byInvoiceId)
  function expectChildInvoices(body) {
    assert.ok(Array.isArray(body.data))
    assert.deepEqual(
      body.data.map((invoice) => invoice._id).sort(),
      expectedInvoices.map((invoice) => invoice._id),
    )
    expectData({ ...body, data: [...body.data].sort(byInvoiceId) }, expectedInvoices)
    assert.deepEqual(body.data.map((invoice) => invoice.paid).sort(), [false, true])
    assert.ok(body.data.every((invoice) => !Object.hasOwn(invoice, '__v')))
  }

  await t.test('invoices: returns exactly the linked child’s paid and unpaid invoices', async () => {
    expectChildInvoices(await read(childInvoices, f.parentToken))
  })
  await t.test('invoices: an authorized child with no invoices receives an empty array', async () => {
    expectData(await read(invoicesPath(f.noLeaveChild.id), f.parentToken), [])
  })
  await t.test('invoices: both active guardians receive the same child invoice set', async () => {
    expectChildInvoices(await read(childInvoices, f.parentToken))
    expectChildInvoices(await read(childInvoices, f.otherToken))
  })
  for (const [label, path, token, status, code, message, fieldErrors] of [
    ['unrelated parent', childInvoices, f.emptyToken, 403, 'FORBIDDEN', 'Child unavailable'],
    ['archived link', invoicesPath(f.archivedLinkChild.id), f.parentToken, 403, 'FORBIDDEN', 'Child unavailable'],
    ['archived student', invoicesPath(f.archivedStudent.id), f.parentToken, 403, 'FORBIDDEN', 'Child unavailable'],
    ['malformed child ID', invoicesPath('not-an-id'), f.parentToken, 400, 'INVALID', 'INVALID', {
      '': 'Invalid string: must match pattern /^[a-f0-9]{24}$/',
    }],
    ['unexpected parentId query', childInvoices + '?parentId=' + f.parent.id, f.otherToken, 400, 'INVALID', 'INVALID', {
      '': 'Unrecognized key: "parentId"',
    }],
    ['missing authentication', childInvoices, undefined, 401, 'UNAUTHORIZED', 'Sign in again'],
    ['expired session', childInvoices, f.expiredToken, 401, 'UNAUTHORIZED', 'Session expired'],
    ['wrong role', childInvoices, f.teacherToken, 403, 'FORBIDDEN', 'Role denied'],
  ]) {
    await t.test('invoices: rejects ' + label, async () => {
      expectError(await read(path, token, status), code, message, fieldErrors)
    })
  }

  const alternateSession = await AcademicSession.create({
    name: 'Synthetic Previous Year', startDate: '2025-04-01', endDate: '2026-03-31',
    isCurrent: false,
  })
  const alternateSection = await Section.create({
    sessionId: alternateSession.id, classId: f.classDoc.id, classTeacherId: f.teacher.id,
    name: 'Previous Section', capacity: 10,
  })
  await Enrollment.create([
    { studentId: f.child.id, sessionId: f.session.id, sectionId: f.section.id, rollNo: 'CUR-01' },
    { studentId: f.noLeaveChild.id, sessionId: f.session.id, sectionId: f.section.id, rollNo: 'CUR-02' },
    { studentId: f.unrelatedChild.id, sessionId: f.session.id, sectionId: f.section.id, rollNo: 'CUR-03' },
    { studentId: f.archivedLinkChild.id, sessionId: f.session.id, sectionId: f.section.id, rollNo: 'CUR-04' },
    { studentId: f.archivedStudent.id, sessionId: f.session.id, sectionId: f.section.id, rollNo: 'CUR-05' },
    { studentId: f.child.id, sessionId: alternateSession.id, sectionId: alternateSection.id, rollNo: 'PREV-08' },
  ])
  const daily = { studentId: f.child.id, markedBy: f.teacher.id, period: 0 }
  const [currentPresent, currentAbsent, previousAbsent] = await Attendance.create([
    { ...daily, sectionId: f.section.id, date: '2026-06-01', status: 'present' },
    { ...daily, sectionId: f.section.id, date: '2026-06-02', status: 'absent' },
    { ...daily, sectionId: alternateSection.id, date: '2025-06-01', status: 'absent' },
  ])
  const subject = await Subject.create({ classId: f.classDoc.id, name: 'Mathematics', code: 'MAT' })
  const exam = await Exam.create({
    sectionId: f.section.id, subjectId: subject.id, name: 'June Assessment',
    date: '2026-06-03', maxMarks: 50, published: true,
  })
  await Mark.create({
    examId: exam.id, studentId: f.child.id, marksObtained: 40,
    isAbsent: false, enteredBy: f.teacher.id,
  })
  const currentAssignment = await Assignment.create({
    sectionId: f.section.id, subjectId: subject.id, teacherId: f.teacher.id,
    title: 'Practice', description: 'Synthetic published practice',
    maxMarks: 10, dueDate: '2026-06-10', status: 'published',
  })
  await Invoice.create([
    { ...invoiceFields, studentId: f.child.id, head: 'Books', amountPaise: 12_501, paid: false },
    { ...invoiceFields, studentId: f.child.id, head: 'Archived unpaid fee', amountPaise: 5_000, paid: false, archived: true },
    { ...invoiceFields, studentId: f.noLeaveChild.id, head: 'Archived unpaid fee', amountPaise: 7_000, paid: false, archived: true },
    { ...invoiceFields, studentId: f.noLeaveChild.id, head: 'Paid fee', amountPaise: 9_000, paid: true },
  ])

  const childDashboard = dashboardPath(f.child.id)
  // Expected values come from the seed data and V4, independently of view().
  const currentDashboard = {
    name: 'Shared Child', section: 'Synthetic Section', rollNo: 'CUR-01',
    attendancePercent: 50,
    latestResult: {
      name: 'June Assessment', subject: 'Mathematics', date: '2026-06-03',
      marksObtained: 40, maxMarks: 50, isAbsent: false, percentage: 80, grade: 'A',
    },
    assignments: 1,
    duePaise: 37_501,
  }

  await t.test('dashboard: sums only active unpaid invoices in the child’s mixed collection', async () => {
    expectData(await read(childDashboard, f.parentToken), currentDashboard)
  })
  await t.test('dashboard: a child with only archived unpaid and paid invoices owes zero paise', async () => {
    expectData(await read(dashboardPath(f.noLeaveChild.id), f.parentToken), {
      name: 'Child Without Leaves', section: 'Synthetic Section', rollNo: 'CUR-02',
      attendancePercent: null, latestResult: null, assignments: 1, duePaise: 0,
    })
  })
  await t.test('dashboard: two active guardians receive the same view and total', async () => {
    expectData(await read(childDashboard, f.parentToken), currentDashboard)
    expectData(await read(childDashboard, f.otherToken), currentDashboard)
  })
  await t.test('dashboard: alternate session changes academic data and preserves child-wide fees', async () => {
    expectData(await read(childDashboard + '?sessionId=' + alternateSession.id, f.parentToken), {
      ...currentDashboard,
      section: 'Previous Section', rollNo: 'PREV-08', attendancePercent: 0,
      latestResult: null, assignments: 0,
    })
  })

  const invalidId = 'Invalid string: must match pattern /^[a-f0-9]{24}$/'
  const withoutAlternateEnrollment = dashboardPath(f.noLeaveChild.id) + '?sessionId=' + alternateSession.id
  for (const [label, path, token, status, code, message, fieldErrors] of [
    ['malformed session ID', childDashboard + '?sessionId=not-an-id', f.parentToken, 400, 'INVALID', 'INVALID', {
      sessionId: invalidId,
    }],
    ['unavailable session', childDashboard + '?sessionId=' + new mongoose.Types.ObjectId(), f.parentToken,
      404, 'NOT_FOUND', 'Academic session unavailable'],
    ['missing enrollment', withoutAlternateEnrollment, f.parentToken,
      404, 'NOT_FOUND', 'Student is not enrolled in this academic session'],
    ['unexpected parentId query', childDashboard + '?parentId=' + f.parent.id, f.otherToken,
      400, 'INVALID', 'INVALID', { '': 'Unrecognized key: "parentId"' }],
    ['unrelated parent', childDashboard, f.emptyToken, 403, 'FORBIDDEN', 'Child unavailable'],
    ['archived link', dashboardPath(f.archivedLinkChild.id), f.parentToken, 403, 'FORBIDDEN', 'Child unavailable'],
    ['archived student', dashboardPath(f.archivedStudent.id), f.parentToken, 403, 'FORBIDDEN', 'Child unavailable'],
    ['missing authentication', childDashboard, undefined, 401, 'UNAUTHORIZED', 'Sign in again'],
    ['expired session', childDashboard, f.expiredToken, 401, 'UNAUTHORIZED', 'Session expired'],
    ['wrong role', childDashboard, f.teacherToken, 403, 'FORBIDDEN', 'Role denied'],
    ['malformed child ID', dashboardPath('not-an-id'), f.parentToken, 400, 'INVALID', 'INVALID', { '': invalidId }],
  ]) {
    await t.test('dashboard: rejects ' + label, async () => {
      expectError(await read(path, token, status), code, message, fieldErrors)
    })
  }

  const otherSection = await Section.create({
    sessionId: f.session.id, classId: f.classDoc.id, classTeacherId: f.teacher.id,
    name: 'Other Current Section', capacity: 10,
  })
  const alternateSubject = await Subject.create({
    classId: f.classDoc.id, name: 'Science', code: 'SCI',
  })
  const currentScope = { sectionId: f.section.id, subjectId: subject.id, teacherId: f.teacher.id }
  const previousScope = {
    sectionId: alternateSection.id, subjectId: alternateSubject.id, teacherId: f.teacher.id,
  }
  const otherScope = { ...currentScope, sectionId: otherSection.id }

  const [lateAttendance, periodAttendance] = await Attendance.create([
    { ...daily, sectionId: f.section.id, date: '2026-07-01', status: 'late' },
    { ...daily, sectionId: f.section.id, subjectId: subject.id, date: '2026-06-02', period: 1, status: 'present' },
    { ...daily, studentId: f.noLeaveChild.id, sectionId: f.section.id, date: '2026-06-02', status: 'present' },
    { ...daily, sectionId: f.section.id, date: '2026-06-04', status: 'present', archived: true },
    { ...daily, sectionId: otherSection.id, date: '2026-06-05', status: 'present' },
  ])

  const [laterSlot, earlierSlot, previousSlot] = await Timetable.create([
    { ...currentScope, sessionId: f.session.id, day: 3, period: 2, room: 'CUR-32' },
    { ...currentScope, sessionId: f.session.id, day: 1, period: 1, room: 'CUR-11' },
    { ...previousScope, sessionId: alternateSession.id, day: 2, period: 1, room: 'PREV-21' },
    { ...otherScope, sessionId: f.session.id, day: 2, period: 1, room: 'OTHER-21' },
    { ...currentScope, sessionId: f.session.id, day: 4, period: 1, room: 'ARCHIVED-41', archived: true },
  ])

  const examFields = { sectionId: f.section.id, subjectId: subject.id, maxMarks: 50, published: true }
  const [draftExam, absentExam, otherChildExam, previousExam, archivedExam, otherSectionExam] =
    await Exam.create([
      { ...examFields, name: 'Draft Assessment', date: '2026-06-04', published: false },
      { ...examFields, name: 'Missed Assessment', date: '2026-06-05' },
      { ...examFields, name: 'Other Child Assessment', date: '2026-06-06' },
      {
        ...examFields, sectionId: alternateSection.id, subjectId: alternateSubject.id,
        name: 'Previous Assessment', date: '2025-06-03',
      },
      { ...examFields, name: 'Archived Assessment', date: '2026-06-07', archived: true },
      { ...examFields, sectionId: otherSection.id, name: 'Other Section Assessment', date: '2026-06-08' },
    ])
  const markFields = { studentId: f.child.id, enteredBy: f.teacher.id, isAbsent: false }
  await Mark.create([
    { ...markFields, examId: draftExam.id, marksObtained: 50 },
    { ...markFields, examId: absentExam.id, marksObtained: 0, isAbsent: true },
    { ...markFields, examId: otherChildExam.id, studentId: f.noLeaveChild.id, marksObtained: 45 },
    { ...markFields, examId: otherChildExam.id, marksObtained: 50, archived: true },
    { ...markFields, examId: previousExam.id, marksObtained: 30 },
    { ...markFields, examId: archivedExam.id, marksObtained: 50 },
    { ...markFields, examId: otherSectionExam.id, marksObtained: 50 },
  ])

  const [currentAllocation, previousAllocation] = await Allocation.create([
    currentScope,
    previousScope,
    otherScope,
    { ...currentScope, archived: true },
  ])

  const assignmentFields = { description: 'Synthetic academic exercise', maxMarks: 10, status: 'published' }
  const [withoutSubmission, previousAssignment] = await Assignment.create([
    { ...assignmentFields, ...currentScope, title: 'Extra Practice', dueDate: '2026-06-12' },
    { ...assignmentFields, ...previousScope, title: 'Previous Practice', dueDate: '2025-06-12' },
    { ...assignmentFields, ...currentScope, title: 'Draft Practice', dueDate: '2026-06-13', status: 'draft' },
    { ...assignmentFields, ...currentScope, title: 'Archived Practice', dueDate: '2026-06-14', archived: true },
    { ...assignmentFields, ...otherScope, title: 'Other Section Practice', dueDate: '2026-06-15' },
  ])
  const submissionFields = { text: 'Synthetic submission', isLate: false }
  const [childSubmission] = await Submission.create([
    { ...submissionFields, assignmentId: currentAssignment.id, studentId: f.child.id },
    { ...submissionFields, assignmentId: currentAssignment.id, studentId: f.noLeaveChild.id, text: 'Other child' },
    { ...submissionFields, assignmentId: withoutSubmission.id, studentId: f.noLeaveChild.id },
    { ...submissionFields, assignmentId: withoutSubmission.id, studentId: f.child.id, archived: true },
  ])

  const named = (doc) => ({ _id: doc.id, name: doc.name })
  const withSubject = (doc, course) => ({ ...json(doc), subjectId: named(course) })
  const withTeacher = (doc, course) => ({ ...withSubject(doc, course), teacherId: named(f.teacher) })
  const currentResults = [
    {
      name: 'June Assessment', subject: 'Mathematics', date: '2026-06-03',
      marksObtained: 40, maxMarks: 50, isAbsent: false, percentage: 80, grade: 'A',
    },
    {
      name: 'Missed Assessment', subject: 'Mathematics', date: '2026-06-05',
      marksObtained: 0, maxMarks: 50, isAbsent: true, percentage: 0, grade: 'F',
    },
  ]
  const alternateResults = [{
    name: 'Previous Assessment', subject: 'Science', date: '2025-06-03',
    marksObtained: 30, maxMarks: 50, isAbsent: false, percentage: 60, grade: 'B',
  }]
  const academicCases = {
    attendance: [
      {
        days: 3, percentage: 66.67,
        records: [currentPresent, currentAbsent, periodAttendance, lateAttendance].map(json),
      },
      { days: 1, percentage: 0, records: [json(previousAbsent)] },
    ],
    timetable: [
      [withTeacher(earlierSlot, subject), withTeacher(laterSlot, subject)],
      [withTeacher(previousSlot, alternateSubject)],
    ],
    exams: [
      [exam, draftExam, absentExam, otherChildExam].map((doc) => withSubject(doc, subject)),
      [withSubject(previousExam, alternateSubject)],
    ],
    results: [currentResults, alternateResults],
    teachers: [[withTeacher(currentAllocation, subject)], [withTeacher(previousAllocation, alternateSubject)]],
    assignments: [
      [
        { ...json(currentAssignment), submission: json(childSubmission) },
        { ...json(withoutSubmission), submission: null },
      ],
      [{ ...json(previousAssignment), submission: null }],
    ],
    progress: [
      { results: currentResults, monthly: [{ month: '2026-06', percentage: 50 }, { month: '2026-07', percentage: 100 }] },
      { results: alternateResults, monthly: [{ month: '2025-06', percentage: 0 }] },
    ],
  }

  const unavailableSessionId = new mongoose.Types.ObjectId()
  const alternateQuery = '?sessionId=' + alternateSession.id
  for (const [kind, [currentData, alternateData]] of Object.entries(academicCases)) {
    const academicPath = (studentId) => childrenPath + '/' + studentId + '/' + kind
    const path = academicPath(f.child.id)
    for (const [label, url, token, data] of [
      ['selects current session', path, f.parentToken, currentData],
      ['selects alternate session', path + alternateQuery, f.parentToken, alternateData],
      ['returns the same child data to the second guardian', path, f.otherToken, currentData],
    ]) {
      await t.test(kind + ': ' + label, async () => {
        expectData(await read(url, token), data)
      })
    }

    for (const [label, url, token, status, code, message, fieldErrors] of [
      ['unavailable session', path + '?sessionId=' + unavailableSessionId, f.parentToken,
        404, 'NOT_FOUND', 'Academic session unavailable'],
      ['missing enrollment', academicPath(f.noLeaveChild.id) + alternateQuery, f.parentToken,
        404, 'NOT_FOUND', 'Student is not enrolled in this academic session'],
      ['malformed child ID', academicPath('not-an-id'), f.parentToken,
        400, 'INVALID', 'INVALID', { '': invalidId }],
      ['malformed session ID', path + '?sessionId=not-an-id', f.parentToken,
        400, 'INVALID', 'INVALID', { sessionId: invalidId }],
      ['unexpected parentId query', path + '?parentId=' + f.parent.id, f.otherToken,
        400, 'INVALID', 'INVALID', { '': 'Unrecognized key: "parentId"' }],
      ['unrelated parent', path, f.emptyToken, 403, 'FORBIDDEN', 'Child unavailable'],
      ['archived link', academicPath(f.archivedLinkChild.id), f.parentToken, 403, 'FORBIDDEN', 'Child unavailable'],
      ['archived student', academicPath(f.archivedStudent.id), f.parentToken, 403, 'FORBIDDEN', 'Child unavailable'],
      ['wrong role', path, f.teacherToken, 403, 'FORBIDDEN', 'Role denied'],
      ['missing authentication', path, undefined, 401, 'UNAUTHORIZED', 'Sign in again'],
      ['expired session', path, f.expiredToken, 401, 'UNAUTHORIZED', 'Session expired'],
    ]) {
      await t.test(kind + ': rejects ' + label, async () => {
        expectError(await read(url, token, status), code, message, fieldErrors)
      })
    }
  }
  t.diagnostic('Existing read scenarios: 145, HTTP requests: ' + requestCount)
  await t.test('Leave submission HTTP', (st) => leaveSubmission(st, f))
  await t.test('Admission HTTP', (st) => admission(st, f, alternateSession, alternateSection))
  await t.test('Payment history and fee management HTTP', (st) => billing(st, f, alternateSession))
  t.diagnostic('Total family HTTP requests: ' + requestCount)
})

async function leaveSubmission(t, f) {
  const start = requestCount
  const path = leavesPath(f.child.id)
  const models = [LeaveRequest, Notification, User, Audit]
  const dates = (fromDate, toDate, reason = 'Synthetic leave') => ({ fromDate, toDate, reason })
  const body = dates('2026-09-10', '2026-09-12')
  const post = (payload, token = f.parentToken, url = path, status = 201) =>
    send('post', url, status, { body: payload, token })
  const seed = (payload, changes) => LeaveRequest.create({
    ...payload,
    studentId: f.child.id, parentId: f.parent.id, sectionId: f.section.id, status: 'pending',
    ...changes,
  })
  function committed(before, after, payload, owner, audited = true) {
    const [leave] = added(before[0], after[0])
    const [notice] = added(before[1], after[1])
    const [audit] = added(before[3], after[3], audited ? 1 : 0)
    assert.deepEqual(
      after[2],
      before[2].map((doc) => {
        if (String(doc._id) !== f.child.id) return doc
        const updated = after[2].find(({ _id }) => String(_id) === f.child.id)
        return { ...doc, __v: doc.__v + 1, updatedAt: updated.updatedAt }
      }),
    )
    assert.deepEqual({
      fromDate: leave.fromDate, toDate: leave.toDate, reason: leave.reason,
      studentId: String(leave.studentId), parentId: String(leave.parentId),
      sectionId: String(leave.sectionId), status: leave.status, archived: leave.archived,
    }, { ...payload, studentId: f.child.id, parentId: owner, sectionId: f.section.id,
      status: 'pending', archived: false })
    assert.deepEqual([String(notice.userId), notice.text, notice.read], [f.teacher.id, 'Leave pending', false])
    if (audited) {
      assert.deepEqual([String(audit.actorId), audit.action, audit.target, audit.reason],
        [owner, leaveAction, f.child.id, payload.reason])
    }
    return leave
  }

  for (const [label, payload, previous] of [
    ['multi-day', dates('2026-08-01', '2026-08-03', '  trimmed reason  ')],
    ['same-day and minimum reason', dates('2026-08-05', '2026-08-05', 'x')],
    ['non-overlap and maximum reason', dates('2026-08-07', '2026-08-08', 'x'.repeat(180))],
    ['overlapping approved leave', dates('2026-08-10', '2026-08-12'), { status: 'approved' }],
    ['overlapping rejected leave', dates('2026-08-15', '2026-08-16'), { status: 'rejected' }],
    ['another child has a pending leave', dates('2026-08-19', '2026-08-20'), { studentId: f.noLeaveChild.id }],
  ]) {
    await t.test(label, async () => {
      if (previous) await seed(payload, previous)
      const before = await snapshot(models)
      const response = await post(payload)
      const leave = committed(before, await snapshot(models),
        { ...payload, reason: payload.reason.trim() }, f.parent.id)
      expectData(response.body, json(LeaveRequest.hydrate(leave)))
    })
  }

  for (const [field, value, message] of [
    ['fromDate', undefined, requiredText], ['toDate', undefined, requiredText],
    ['reason', undefined, requiredText], ['fromDate', '2026-02-30', 'Invalid ISO date'],
    ['toDate', '10/09/2026', 'Invalid ISO date'], ['reason', ' ', emptyText],
    ['reason', 'x'.repeat(181), 'Too big: expected string to have <=180 characters'],
    ['reason', 5, 'Invalid input: expected string, received number'],
    ['parentId', f.parent.id, 'Unrecognized key: "parentId"'],
    ['studentId', f.child.id, 'Unrecognized key: "studentId"'],
    ['status', 'approved', 'Unrecognized key: "status"'],
  ]) {
    await t.test('validates ' + field + ' (' + message + ')', async () => {
      const before = await snapshot(models)
      await rejected('post', path, 400, 'INVALID', { body: { ...body, [field]: value }, token: f.parentToken },
        { [field in body ? field : '']: message })
      assert.deepEqual(await snapshot(models), before)
    })
  }
  for (const [label, url, payload, token, status, message, fields] of [
    ['reversed dates', path, dates('2026-09-13', '2026-09-12'), f.parentToken, 400, 'Invalid request'],
    ['unexpected query', path + '?parentId=x', body, f.parentToken, 400, 'INVALID', { '': 'Unrecognized key: "parentId"' }],
    ['malformed child id', leavesPath('invalid'), body, f.parentToken, 400, 'INVALID', { '': badId }],
    ['unrelated child', leavesPath(f.unrelatedChild.id), body, f.parentToken, 403, 'Child unavailable'],
    ['archived link', leavesPath(f.archivedLinkChild.id), body, f.parentToken, 403, 'Child unavailable'],
    ['archived student', leavesPath(f.archivedStudent.id), body, f.parentToken, 403, 'Child unavailable'],
    ['wrong role', path, body, f.teacherToken, 403, 'Role denied'],
    ['anonymous', path, body, undefined, 401, 'Sign in again'],
    ['expired', path, body, f.expiredToken, 401, 'Session expired'],
  ]) {
    await t.test('rejects ' + label, async () => {
      const before = await snapshot(models)
      await rejected('post', url, status, message, { body: payload, token }, fields)
      assert.deepEqual(await snapshot(models), before)
    })
  }
  await t.test('rejects an authorized child without current enrollment', async () => {
    const enrollment = await Enrollment.findOne({ studentId: f.noLeaveChild.id, sessionId: f.session.id })
    await Enrollment.updateOne({ _id: enrollment.id }, { archived: true }, { timestamps: false })
    try {
      const before = await snapshot(models)
      await rejected('post', leavesPath(f.noLeaveChild.id), 404, 'Student is not enrolled in this academic session',
        { body, token: f.parentToken })
      assert.deepEqual(await snapshot(models), before)
    } finally {
      await Enrollment.updateOne({ _id: enrollment.id }, { archived: false }, { timestamps: false })
    }
  })
  await seed(body)
  await seed(dates('2026-10-10', '2026-10-12'), { archived: true })
  for (const [label, payload, token] of [
    ['duplicate', body],
    ['left partial', dates('2026-09-09', '2026-09-11')],
    ['right partial', dates('2026-09-11', '2026-09-13')],
    ['contained', dates('2026-09-11', '2026-09-11')],
    ['enclosing', dates('2026-09-09', '2026-09-13')],
    ['inclusive start', dates('2026-09-08', '2026-09-10')],
    ['inclusive end', dates('2026-09-12', '2026-09-14')],
    ['another guardian', body, f.otherToken],
    ['archived pending (V4 still blocks)', dates('2026-10-11', '2026-10-11')],
  ]) {
    await t.test('overlap: ' + label, async () => {
      const before = await snapshot(models)
      await rejected('post', path, 409, 'Overlapping leave', { body: payload, token: token ?? f.parentToken })
      assert.deepEqual(await snapshot(models), before)
    })
  }
  await t.test('rolls back after leave, notification, and version writes', async (st) => {
    const payload = dates('2026-11-01', '2026-11-02')
    const before = await snapshot(models)
    await failAudit(st, leaveAction, async () => {
      committed(before, await snapshot(models), payload, f.parent.id, false)
    }, () => rejected('post', path, 500, 'INTERNAL', { body: payload, token: f.parentToken }))
    assert.deepEqual(await snapshot(models), before)
    await post(payload)
    committed(before, await snapshot(models), payload, f.parent.id)
  })
  await t.test('concurrent guardian submissions commit one leave and preserve private history', async () => {
    const payload = dates('2026-11-05', '2026-11-06')
    const before = await snapshot(models)
    const callers = [f.parentToken, f.otherToken]
    const responses = await Promise.all(callers.map((token) => {
      requestCount++
      return api.post(path).auth(token, { type: 'bearer' }).send(payload).expect('Content-Type', /json/)
    }))
    assert.deepEqual(responses.map(({ status }) => status).sort(), [201, 409])
    expectError(responses.find(({ status }) => status === 409).body, 'CONFLICT', 'Overlapping leave')
    const winner = responses.findIndex(({ status }) => status === 201)
    const owner = winner === 0 ? f.parent.id : f.secondLeave.parentId.toString()
    const leave = committed(before, await snapshot(models), payload, owner)
    const data = json(LeaveRequest.hydrate(leave))
    expectData(responses[winner].body, data)
    const [own, other] = await Promise.all([read(path, callers[winner]), read(path, callers[1 - winner])])
    assert.deepEqual(own.data.find(({ _id }) => _id === data._id), data)
    assert.equal(other.data.some(({ _id }) => _id === data._id), false)
  })
  t.diagnostic('Leave submission HTTP requests: ' + (requestCount - start))
}

async function admission(t, f, alternateSession, alternateSection) {
  const admin = await user('Admission Admin', 'admin')
  const adminToken = await sessionFor(admin, 600_000)
  const auth = { token: adminToken }
  const stateModels = [Application, Invoice, User, ParentLink, Enrollment, Section, Audit, Payment, WebhookEvent, IdentityClaim]
  const archivedClass = await Class.create({ name: 'Archived admission class', archived: true })
  const otherClass = await Class.create({ name: 'Alternative admission class' })
  const makeSection = (name, changes) => Section.create({
    name, classId: f.classDoc.id, sessionId: f.session.id,
    classTeacherId: f.teacher.id, capacity: 20, ...changes,
  })
  const admissionsSection = await makeSection('Admission section')
  const wrongClass = await makeSection('Different class', { classId: otherClass.id })
  const archivedSection = await makeSection('Archived section', { archived: true })
  const fullSection = await makeSection('Full section', { capacity: 1 })
  const occupiedSeat = await user('Synthetic Full Section Student', 'student')
  await Enrollment.create({
    studentId: occupiedSeat.id, sessionId: f.session.id, sectionId: fullSection.id, rollNo: 'full-1',
  })
  let sequence = 0
  const newBody = () => ({
    studentName: 'Synthetic Applicant', guardianName: 'Synthetic Guardian',
    classId: f.classDoc.id, email: 'admission-' + ++sequence + '@example.invalid',
  })
  const approve = { status: 'approved', note: 'Admission reviewed' }
  const reject = { status: 'rejected', note: 'Admission declined' }
  const makeInvoice = (application, paid = false) => Invoice.create({
    applicationId: application.id, head: 'Admission', amountPaise: 225000, dueDate: today(), paid,
  })
  const seedApplicant = async (status = 'submitted', changes = {}) => {
    const privateToken = randomBytes(32).toString('hex')
    const application = await Application.create({
      ...newBody(), sessionId: f.session.id, tokenHash: hashToken(privateToken), status, ...changes,
    })
    return { application, privateToken }
  }
  const credentials = () => ({
    'Idempotency-Key': randomBytes(32).toString('hex'),
    'X-Status-Token': randomBytes(32).toString('hex'),
  })
  const submit = (body, status = 201, headers = credentials()) => {
    requestCount++
    return api.post(publicApplications).set(headers).send(body).expect(status).expect('Content-Type', /json/)
  }
  const review = (key, body = approve, status = 200) =>
    send('patch', reviewPath(key), status, { ...auth, body })
  const enroll = (key, body, status = 201) =>
    send('post', enrollPath(key), status, { ...auth, body })
  const track = (key, tracking, status = 200) =>
    send('get', statusPath(key), status, { tracking })
  const enrollmentBody = (changes) => {
    const number = ++sequence
    return {
      sectionId: admissionsSection.id, rollNo: 'admission-' + number,
      studentEmail: 'new-student-' + number + '@example.invalid',
      studentPassword: 'test-student/' + number + '!2026',
      parentPassword: 'test-guardian/' + number + '!2026',
      ...changes,
    }
  }
  const noWrites = async (run) => {
    const before = await snapshot(stateModels)
    await run()
    assert.deepEqual(await snapshot(stateModels), before)
  }
  const endpoint = (name, run) => t.test(name, async (st) => {
    const start = requestCount
    await run(st)
    st.diagnostic('HTTP requests: ' + (requestCount - start))
  })

  await endpoint('Public classes', async (st) => {
    await st.test('active classes, public access, and exact name projection', async () => {
      const classes = (await send('get', publicClasses, 200)).body
      expectData(classes, classes.data)
      assert.deepEqual(classes.data.sort((a, b) => a._id.localeCompare(b._id)),
        [f.classDoc, otherClass].sort((a, b) => a.id.localeCompare(b.id))
          .map((doc) => ({ _id: doc.id, name: doc.name })))
    })
    await st.test('empty array with no active classes', async () => {
      const filter = { _id: { $in: [f.classDoc.id, otherClass.id] } }
      await Class.updateMany(filter, { archived: true }, { timestamps: false })
      try {
        expectData((await send('get', publicClasses, 200)).body, [])
      } finally {
        await Class.updateMany(filter, { archived: false }, { timestamps: false })
      }
    })
    await st.test('unexpected query', () =>
      rejected('get', publicClasses + '?archived=true', 400, 'INVALID', {}, { '': 'Unrecognized key: "archived"' }))
  })

  await endpoint('Public application submission', async (st) => {
    await st.test('normalizes email, tracks the active session, and stores only the digest', async () => {
      const body = newBody()
      const headers = credentials()
      const response = await submit({ ...body, email: body.email.toUpperCase(), studentName: '  ' + body.studentName + ' ' }, 201, headers)
      const { applicationId } = response.body.data
      assert.match(applicationId, /^[a-f0-9]{24}$/)
      expectData(response.body, { applicationId })
      const record = await Application.findById(applicationId).select('+tokenHash +submissionKeyHash')
      assert.deepEqual([record.studentName, record.guardianName, record.email, String(record.classId),
        String(record.sessionId), record.status],
      [body.studentName, body.guardianName, body.email, f.classDoc.id, f.session.id, 'submitted'])
      assert.equal(record.tokenHash, hashToken(headers['X-Status-Token']))
      assert.equal(record.submissionKeyHash, hashToken(headers['Idempotency-Key']))
      assert.equal((await Application.findById(applicationId)).tokenHash, undefined)
      assert.equal((await Application.findById(applicationId)).submissionKeyHash, undefined)
      assert.equal(Object.hasOwn(json(record), 'tokenHash'), false)
      assert.equal(Object.hasOwn(json(record), 'submissionKeyHash'), false)
      assert.equal(await Audit.countDocuments({ action: applicationAction, target: applicationId }), 1)
    })
    await st.test('known and unknown guardian emails follow the same public flow without associating accounts', () =>
      isolatedRate('POST', '/public/applications', async () => {
        const related = [User, ParentLink, Enrollment, Invoice]
        const before = await snapshot(related)
        const fresh = newBody()
        const receipts = []
        for (const email of [f.parent.email, fresh.email]) {
          const headers = credentials()
          const body = { ...fresh, email: email.toUpperCase() }
          const response = await submit(body, 201, headers)
          const { applicationId } = response.body.data
          assert.match(applicationId, /^[a-f0-9]{24}$/)
          expectData(response.body, { applicationId })
          const record = await Application.findById(applicationId).lean()
          assert.equal(record.email, email)
          assert.equal(record.status, 'submitted')
          assert.equal(record.studentId, undefined)
          assert.ok(!JSON.stringify(record).includes(f.parent.id))
          receipts.push({ applicationId, body, headers })
        }
        assert.notEqual(receipts[0].applicationId, receipts[1].applicationId)
        assert.deepEqual(await snapshot(related), before)

        await noWrites(async () => {
          const recoveryPath = publicApplications + '/recovery'
          for (const [index, { applicationId, body, headers }] of receipts.entries()) {
            const otherToken = receipts[1 - index].headers['X-Status-Token']
            expectData((await submit(body, 200, headers)).body, { applicationId })
            expectData((await send('get', recoveryPath, 200, { headers })).body, { applicationId })
            expectData((await track(applicationId, headers['X-Status-Token'])).body, { status: 'submitted', invoice: null })
            await rejected('get', recoveryPath, 403, 'Invalid tracking details',
              { headers: { ...headers, 'X-Status-Token': otherToken } })
            await rejected('get', statusPath(applicationId), 403, 'Invalid tracking details', { tracking: otherToken })
          }
        })
      }))

    for (const [field, value, expected] of [
      ...['studentName', 'guardianName', 'email', 'classId'].map((key) => [key, undefined, requiredText]),
      ['studentName', ' ', emptyText], ['guardianName', 99, 'Invalid input: expected string, received number'],
      ['email', 'not-an-email', 'Invalid email address'], ['classId', 'invalid', badId],
      ['tokenHash', 'caller-supplied', 'Unrecognized key: "tokenHash"'],
      ['sessionId', f.session.id, 'Unrecognized key: "sessionId"'],
    ]) {
      await st.test('validates ' + field + ' (' + expected + ')', () =>
        isolatedRate('POST', '/public/applications', () => noWrites(() => rejected(
          'post', publicApplications, 400, 'INVALID', { body: { ...newBody(), [field]: value }, headers: credentials() },
          { [['tokenHash', 'sessionId'].includes(field) ? '' : field]: expected },
        ))))
    }
    for (const [label, changes, status, message] of [
      ['missing class', { classId: missingId() }, 404, 'Record unavailable'],
      ['archived class', { classId: archivedClass.id }, 404, 'Record unavailable'],
    ]) {
      await st.test('rejects ' + label, () =>
        isolatedRate('POST', '/public/applications', () => noWrites(() =>
          rejected('post', publicApplications, status, message, { body: { ...newBody(), ...changes }, headers: credentials() }))))
    }
    await st.test('missing current session', async () => {
      await AcademicSession.updateOne({ _id: f.session.id }, { isCurrent: false }, { timestamps: false })
      try {
        await isolatedRate('POST', '/public/applications', () => noWrites(() =>
          rejected('post', publicApplications, 404, 'No current academic session', { body: newBody(), headers: credentials() })))
      } finally {
        await AcademicSession.updateOne({ _id: f.session.id }, { isCurrent: true }, { timestamps: false })
      }
    })
    await st.test('5/minute blocks request six without writing', () =>
      isolatedRate('POST', '/public/applications', async () => {
        const before = await Application.countDocuments()
        for (let i = 0; i < 5; i++) {
          const response = await submit(newBody())
          assert.equal(response.headers['x-ratelimit-limit'], '5')
          assert.equal(response.headers['x-ratelimit-remaining'], String(4 - i))
        }
        await noWrites(() =>
          rejected('post', publicApplications, 429, 'Try again later', { body: newBody(), headers: credentials() }))
        assert.equal(await Application.countDocuments(), before + 5)
      }))
  })

  await endpoint('Private application status', async (st) => {
    const seeds = {}
    for (const status of ['submitted', 'approved', 'rejected', 'enrolled']) {
      seeds[status] = await seedApplicant(status, status === 'submitted' ? {} : { note: 'Synthetic ' + status })
    }
    const invoice = await makeInvoice(seeds.approved.application)
    for (const [status, { application, privateToken }] of Object.entries(seeds)) {
      await st.test('returns only permitted fields for ' + status, async () => {
        const expected = { status, invoice: null }
        if (status === 'approved') expected.invoice = { _id: invoice.id, amountPaise: invoice.amountPaise, paid: false }
        expectData((await track(application.id, privateToken)).body, expected)
      })
    }
    const { application, privateToken } = seeds.submitted
    for (const [label, key, token, status, message, fields] of [
      ['missing token', application.id, undefined, 403, 'Invalid tracking details'],
      ['incorrect token', application.id, 'incorrect', 403, 'Invalid tracking details'],
      ['another application token', application.id, seeds.approved.privateToken, 403, 'Invalid tracking details'],
      ['nonexistent application', missingId(), privateToken, 403, 'Invalid tracking details'],
      ['malformed ID', 'invalid', privateToken, 400, 'INVALID', { '': badId }],
    ]) {
      await st.test('rejects ' + label, () =>
        rejected('get', statusPath(key), status, message, { tracking: token }, fields))
    }
    await st.test('30/minute allows thirty status reads, then blocks request 31', () =>
      isolatedRate('GET', '/public/applications/:id/status', async () => {
        for (let i = 0; i < 30; i++) {
          const response = await track(application.id, privateToken)
          assert.equal(response.headers['x-ratelimit-limit'], '30')
          assert.equal(response.headers['x-ratelimit-remaining'], String(29 - i))
          expectData(response.body, { status: 'submitted', invoice: null })
        }
        await rejected('get', statusPath(application.id), 429, 'Try again later', { tracking: privateToken })
      }))
  })

  await endpoint('Admin application listing', async (st) => {
    const expected = await Application.find().sort({ createdAt: -1, _id: -1 })
    await st.test('exact sorted pages, response envelope, and no token hash', async () => {
      for (const page of [1, 2]) {
        const response = await send('get', adminApplications + '?page=' + page + '&limit=2', 200, auth)
        assert.deepEqual(response.body, {
          success: true, message: 'OK', data: expected.slice((page - 1) * 2, page * 2).map((row) => ({
            ...json(row), guardianAssociationVersion: 0, guardianDecision: null, enrollmentProvisioning: 'legacy',
          })),
          pagination: { page, limit: 2, total: expected.length, totalPages: Math.ceil(expected.length / 2) },
        })
        assert.ok(response.body.data.every((doc) =>
          !Object.hasOwn(doc, 'tokenHash') && !Object.hasOwn(doc, 'submissionKeyHash')))
      }
    })
    await st.test('empty out-of-range page preserves total', async () => {
      const response = await send('get', adminApplications + '?page=10000&limit=1', 200, auth)
      assert.deepEqual(response.body, {
        success: true, message: 'OK', data: [],
        pagination: { page: 10000, limit: 1, total: expected.length, totalPages: expected.length },
      })
    })
    for (const [query, fields] of [
      ['page=0', { page: 'Too small: expected number to be >=1' }],
      ['limit=101', { limit: 'Too big: expected number to be <=100' }],
      ['status=submitted', { '': 'Unrecognized key: "status"' }],
    ]) {
      await st.test('rejects ' + query, () =>
        rejected('get', adminApplications + '?' + query, 400, 'INVALID', auth, fields))
    }
    await st.test('denies absent authentication and parent role', async () => {
      await rejected('get', adminApplications, 401, 'Sign in again')
      await rejected('get', adminApplications, 403, 'Role denied', { token: f.parentToken })
    })
  })
  await admissionWrites({
    f, alternateSession, alternateSection, admin, auth, stateModels, otherClass, wrongClass,
    archivedSection, fullSection, newBody, seedApplicant, makeInvoice, approve, reject, submit, review,
    enroll, track, enrollmentBody, endpoint, noWrites, credentials,
  })
}

async function admissionWrites({
  f, alternateSession, alternateSection, admin, auth, stateModels, otherClass, wrongClass,
  archivedSection, fullSection, newBody, seedApplicant, makeInvoice, approve, reject, submit, review,
  enroll, track, enrollmentBody, endpoint, noWrites, credentials,
}) {
  const applicationRows = (key) => Invoice.find({ applicationId: key }).sort('_id')
  const feeFields = { classId: f.classDoc.id, sessionId: f.session.id, head: 'Admission' }
  const reviewRequest = (key, body, token = auth.token) => ({
    http: reviewPath(key), options: { body, token },
  })
  const reviewRejected = (key, status, message, body = approve, token = auth.token, errors) => {
    const { http, options } = reviewRequest(key, body, token)
    return noWrites(() => rejected('patch', http, status, message, options, errors))
  }
  const enrollRejected = (key, status, message, body, token = auth.token, errors) =>
    noWrites(() => rejected('post', enrollPath(key), status, message, { body, token }, errors))
  const nowDates = () => [...new Set([today(), initialDueDate])]
  const initialDueDate = today()
  const authorizeLegacy = (applicationId) => send('put', adminApplications + '/' + applicationId + '/guardian-association',
    200, { ...auth, body: { mode: 'new', expectedVersion: 0, reason: 'Staff verified a synthetic legacy admission' } })

  await endpoint('Admin admission review', async (st) => {
    await FeeStructure.create([
      { ...feeFields, classId: otherClass.id, amountPaise: 111000 },
      { ...feeFields, sessionId: alternateSession.id, amountPaise: 112000 },
      { ...feeFields, head: 'Tuition', amountPaise: 113000 },
    ])
    const { application } = await seedApplicant()
    await st.test('missing exact matching fee despite other classes, sessions, and heads', () =>
      reviewRejected(application.id, 404, 'Record unavailable'))
    await FeeStructure.create({ ...feeFields, amountPaise: 114000, archived: true })
    await st.test('archived matching fee is unavailable', () =>
      reviewRejected(application.id, 404, 'Record unavailable'))
    const matchingFee = await FeeStructure.create({ ...feeFields, amountPaise: 225000 })

    await st.test('approval creates exactly one unpaid invoice with matching amount and IST due date', async () => {
      const response = await review(application.id)
      const approved = await Application.findById(application.id)
      expectData(response.body, json(approved))
      assert.deepEqual([approved.status, approved.note], [approve.status, approve.note])
      const [invoice, extra] = await applicationRows(application.id)
      assert.equal(extra, undefined)
      assert.deepEqual([String(invoice.applicationId), invoice.amountPaise, invoice.head, invoice.paid, invoice.studentId],
        [application.id, matchingFee.amountPaise, 'Admission', false, undefined])
      assert.ok(nowDates().includes(invoice.dueDate))
      assert.equal(await Audit.countDocuments({ action: reviewAction, target: application.id, actorId: admin.id }), 1)
    })
    await st.test('duplicate review is denied without changing the invoice', () =>
      reviewRejected(application.id, 409, 'Already reviewed', reject))
    await st.test('rejection creates no invoice', async () => {
      const { application: rejectedApplication } = await seedApplicant()
      const response = await review(rejectedApplication.id, reject)
      const stored = await Application.findById(rejectedApplication.id)
      expectData(response.body, json(stored))
      assert.deepEqual([stored.status, stored.note], [reject.status, reject.note])
      assert.deepEqual(await applicationRows(stored.id), [])
    })

    const { application: pending } = await seedApplicant()
    const { application: archived } = await seedApplicant('submitted', { archived: true })
    for (const [label, key, status, message, body, token, fields] of [
      ['nonexistent application', missingId(), 404, 'Record unavailable'],
      ['archived application', archived.id, 404, 'Record unavailable'],
      ['anonymous request', pending.id, 401, 'Sign in again', approve, null],
      ['parent role', pending.id, 403, 'Role denied', approve, f.parentToken],
      ['invalid status', pending.id, 400, 'INVALID', { ...approve, status: 'enrolled' }, auth.token,
        { status: 'Invalid option: expected one of "approved"|"rejected"' }],
      ['missing note', pending.id, 400, 'INVALID', { status: 'approved' }, auth.token,
        { note: requiredText }],
      ['blank note', pending.id, 400, 'INVALID', { ...approve, note: ' ' }, auth.token,
        { note: emptyText }],
    ]) {
      await st.test('rejects ' + label, () => reviewRejected(key, status, message, body, token, fields))
    }
    await st.test('rolls back after the invoice and application status have been written', async (rt) => {
      const { application: rollbackApp } = await seedApplicant()
      const before = await snapshot(stateModels)
      await failAudit(rt, reviewAction, async () => {
        const stored = await Application.findById(rollbackApp.id)
        assert.equal(stored.status, 'approved')
        const invoices = await applicationRows(rollbackApp.id)
        assert.equal(invoices.length, 1)
        assert.equal(invoices[0].paid, false)
      }, () => review(rollbackApp.id, approve, 500).then(({ body }) => expectError(body, 'INTERNAL', 'INTERNAL')))
      assert.deepEqual(await snapshot(stateModels), before)
    })
    await st.test('concurrent approvals leave one invoice, review, and audit row', async () => {
      const { application: contested } = await seedApplicant()
      const responses = await Promise.all([1, 2].map(() => {
        requestCount++
        return api.patch(reviewPath(contested.id)).auth(auth.token, { type: 'bearer' }).send(approve)
          .expect('Content-Type', /json/)
      }))
      assert.deepEqual(responses.map(({ status }) => status).sort(), [200, 409])
      const losing = responses.find(({ status }) => status === 409)
      assert.ok(['Already reviewed', 'CONFLICT'].includes(losing.body.message))
      expectError(losing.body, 'CONFLICT', losing.body.message)
      const stored = await Application.findById(contested.id)
      expectData(responses.find(({ status }) => status === 200).body, json(stored))
      assert.equal(stored.status, 'approved')
      const invoices = await applicationRows(contested.id)
      assert.equal(invoices.length, 1)
      assert.equal(invoices[0].paid, false)
      assert.equal(await Audit.countDocuments({ action: reviewAction, target: contested.id }), 1)
    })
  })

  async function expectEnrollment(applicationId, payload) {
    const stored = await Application.findById(applicationId)
    assert.equal(stored.status, 'enrolled')
    const student = await User.findOne({ email: payload.studentEmail.toLowerCase() }).select('+passwordHash')
    const parent = await User.findOne({ email: stored.email }).select('+passwordHash')
    assert.ok(student && parent)
    assert.deepEqual([student.name, student.role, parent.name, parent.role],
      [stored.studentName, 'student', stored.guardianName, 'parent'])
    assert.equal(String(stored.studentId), student.id)
    assert.equal(String(stored.guardianParentId), parent.id)
    assert.equal(bcrypt.getRounds(student.passwordHash), 12)
    assert.equal(bcrypt.getRounds(parent.passwordHash), 12)
    assert.ok(await bcrypt.compare(payload.studentPassword, student.passwordHash))
    assert.ok(await bcrypt.compare(payload.parentPassword, parent.passwordHash))
    const links = await ParentLink.find({ studentId: student.id })
    assert.equal(links.length, 1)
    assert.deepEqual([String(links[0].parentId), links[0].relation, links[0].archived], [parent.id, 'guardian', false])
    const enrollments = await Enrollment.find({ studentId: student.id })
    assert.equal(enrollments.length, 1)
    const [enrollment] = enrollments
    assert.deepEqual([String(enrollment.studentId), String(enrollment.sessionId), String(enrollment.sectionId),
      enrollment.rollNo, enrollment.archived],
    [student.id, String(stored.sessionId), payload.sectionId, payload.rollNo, false])
    return { parent, student, enrollment, link: links[0], stored }
  }

  const capturedPayment = (invoice, changes) => Payment.create({
    invoiceId: invoice.id, status: 'paid', orderId: 'order_' + invoice.id,
    providerId: 'pay_' + invoice.id, paidAt: new Date(), ...changes,
  })

  await endpoint('Admin paid enrollment', async (st) => {
    const { application: candidate } = await seedApplicant('approved')
    const invoice = await makeInvoice(candidate, true)
    const payment = await capturedPayment(invoice)
    await authorizeLegacy(candidate.id)
    const payload = enrollmentBody({ studentEmail: 'UPPERCASE-ADMISSION-STUDENT@EXAMPLE.INVALID' })
    await st.test('creates hashed accounts, guardian link, and the requested enrollment', async () => {
      const response = await enroll(candidate.id, payload)
      const { enrollment, student } = await expectEnrollment(candidate.id, payload)
      expectData(response.body, json(enrollment))
      assert.equal(student.email, payload.studentEmail.toLowerCase())
      for (const secret of [payload.studentPassword, payload.parentPassword, 'passwordHash']) {
        assert.equal(response.text.includes(secret), false)
      }
      assert.equal(await Audit.countDocuments({ action: enrollAction, target: candidate.id, actorId: admin.id }), 1)
      assert.deepEqual(json(await Invoice.findById(invoice.id)), json(invoice))
      assert.deepEqual(json(await Payment.findById(payment.id)), json(payment))
    })

    for (const [name, status, invoicePaid] of [
      ['submitted with paid invoice', 'submitted', true],
      ['rejected with paid invoice', 'rejected', true],
      ['approved but unpaid', 'approved', false],
      ['approved with no invoice', 'approved', undefined],
    ]) {
      await st.test('denies ' + name, async () => {
        const { application } = await seedApplicant(status)
        if (invoicePaid !== undefined) {
          const candidateInvoice = await makeInvoice(application, invoicePaid)
          if (invoicePaid) await capturedPayment(candidateInvoice)
        }
        await enrollRejected(application.id, 409, 'Approval and payment required', enrollmentBody())
      })
    }
    const foreignPayer = await user('Unrelated admission payment payer', 'parent')
    for (const [name, invoiceChanges, paymentChanges] of [
      ['paid invoice without a payment', {}, null],
      ['archived admission invoice', { archived: true }, {}],
      ['invoice with another fee head', { head: 'Tuition' }, {}],
      ['invoice with student ownership', { studentId: f.child.id }, {}],
      ['invoice with a fractional amount', { amountPaise: 225000.5 }, {}],
      ['unpaid invoice with a paid payment', { paid: false }, {}],
      ['archived capture record', {}, { archived: true }],
      ['creating payment', {}, { status: 'creating', orderId: undefined, providerId: undefined, paidAt: undefined }],
      ['created payment awaiting capture', {}, { status: 'created', providerId: undefined, paidAt: undefined }],
      ['payment with a recorded parent payer', {}, { payerId: foreignPayer.id }],
      ['payment without a provider order', {}, { orderId: undefined }],
      ['payment without a valid provider ID', {}, { providerId: 'invalid' }],
      ['payment without a capture timestamp', {}, { paidAt: undefined }],
    ]) {
      await st.test('denies ' + name, async () => {
        const { application } = await seedApplicant('approved')
        const invalidInvoice = await makeInvoice(application, true)
        await invalidInvoice.set(invoiceChanges).save()
        if (paymentChanges) await capturedPayment(invalidInvoice, paymentChanges)
        await enrollRejected(application.id, 409, 'Approval and payment required', enrollmentBody())
      })
    }
    await st.test('denies a captured payment associated with a different application invoice', async () => {
      const { application } = await seedApplicant('approved')
      const { application: foreign } = await seedApplicant('approved')
      await makeInvoice(application, true)
      await capturedPayment(await makeInvoice(foreign, true))
      await enrollRejected(application.id, 409, 'Approval and payment required', enrollmentBody())
    })

    for (const [Model, method] of [[Payment, 'findOneAndUpdate'], [Invoice, 'updateOne']]) {
      await st.test('denies enrollment when ' + Model.modelName + ' is archived concurrently', async (rt) => {
        const { application } = await seedApplicant('approved')
        const guardedInvoice = await makeInvoice(application, true)
        const guardedPayment = await capturedPayment(guardedInvoice)
        const record = Model === Invoice ? guardedInvoice : guardedPayment
        const entered = Promise.withResolvers()
        const release = Promise.withResolvers()
        const write = Model[method]
        let paused = false
        rt.mock.method(Model, method, function (filter, ...args) {
          const query = write.call(this, filter, ...args)
          const invoiceId = Model === Invoice ? filter._id : filter.invoiceId
          if (paused || String(invoiceId) !== guardedInvoice.id) return query
          paused = true
          const exec = query.exec
          rt.mock.method(query, 'exec', async function (...args) {
            entered.resolve()
            await release.promise
            return exec.apply(this, args)
          })
          return query
        })
        const response = enroll(application.id, enrollmentBody(), 409)
          .then(({ body }) => expectError(body, 'CONFLICT', 'Approval and payment required'))
        let afterArchive
        try {
          await Promise.race([entered.promise, response.then(() => assert.fail('Enrollment did not reach the write guard'))])
          const archived = await Model.collection.updateOne({ _id: record._id }, { $set: { archived: true } })
          assert.equal(archived.modifiedCount, 1)
          afterArchive = await snapshot(stateModels)
        } finally {
          release.resolve()
          await response
        }
        assert.deepEqual(await snapshot(stateModels), afterArchive)
      })
    }

    await st.test('denies re-enrollment after success', () =>
      enrollRejected(candidate.id, 409, 'Approval and payment required', enrollmentBody()))
    const { application: waiting } = await seedApplicant('approved')
    await capturedPayment(await makeInvoice(waiting, true))
    await authorizeLegacy(waiting.id)
    for (const [label, overrides, status, message] of [
      ['wrong section class', { sectionId: wrongClass.id }, 400, 'Invalid request'],
      ['wrong section session', { sectionId: alternateSection.id }, 400, 'Invalid request'],
      ['archived section', { sectionId: archivedSection.id }, 404, 'Record unavailable'],
      ['missing section', { sectionId: missingId() }, 404, 'Record unavailable'],
      ['full section', { sectionId: fullSection.id }, 409, 'Section is full'],
      ['duplicate active roll number in the same section', { rollNo: payload.rollNo }, 409, 'CONFLICT'],
      ['student email already belongs to a User', { studentEmail: f.child.email }, 409, 'CONFLICT'],
    ]) {
      await st.test('denies ' + label, () =>
        enrollRejected(waiting.id, status, message, enrollmentBody(overrides)))
    }
    await st.test('email collision never links an existing guardian or leaves a partial student account', async () => {
      const { application } = await seedApplicant('approved', { email: f.parent.email })
      await capturedPayment(await makeInvoice(application, true))
      await enrollRejected(application.id, 409, 'Payment unavailable', enrollmentBody())
    })
    await st.test('rolls back both new accounts and the link after a real ParentLink uniqueness failure', async (rt) => {
      const data = enrollmentBody()
      const create = ParentLink.create
      const probe = rt.mock.method(ParentLink, 'create', async function (fields) {
        assert.equal(await User.countDocuments({ _id: fields.studentId, email: data.studentEmail }), 1)
        assert.equal(await User.countDocuments({ _id: fields.parentId, email: waiting.email }), 1)
        const link = await create.call(this, fields)
        assert.equal(await ParentLink.countDocuments({ _id: link._id }), 1)
        return create.call(this, fields)
      })
      await enrollRejected(waiting.id, 409, 'CONFLICT', data)
      assert.equal(probe.mock.calls.length, 1)
    })
    for (const [field, value, message] of [
      ['sectionId', 'invalid', badId], ['rollNo', ' ', emptyText], ['studentEmail', 'invalid', 'Invalid email address'],
      ['studentPassword', 'short', 'Too small: expected string to have >=12 characters'],
      ['parentPassword', undefined, requiredText], ['parentId', f.parent.id, 'Unrecognized key: "parentId"'],
    ]) {
      await st.test('validates ' + field, () =>
        enrollRejected(waiting.id, 400, 'INVALID', enrollmentBody({ [field]: value }), auth.token,
          { [field === 'parentId' ? '' : field]: message }))
    }
    await st.test('denies anonymous and parent callers', async () => {
      await enrollRejected(waiting.id, 401, 'Sign in again', enrollmentBody(), null)
      await enrollRejected(waiting.id, 403, 'Role denied', enrollmentBody(), f.parentToken)
    })
    await st.test('rollback removes accounts, link, enrollment, status, and section reservation', async (rt) => {
      const data = enrollmentBody()
      const before = await snapshot(stateModels)
      await failAudit(rt, enrollAction, async () => {
        await expectEnrollment(waiting.id, data)
        const section = await Section.findById(data.sectionId)
        assert.equal(section.__v, before[5].find(({ _id }) => String(_id) === data.sectionId).__v + 1)
      }, () => enroll(waiting.id, data, 500).then(({ body }) => expectError(body, 'INTERNAL', 'INTERNAL')))
      assert.deepEqual(await snapshot(stateModels), before)
    })
    await st.test('concurrent enrollments commit one set of related records', async () => {
      const data = [enrollmentBody(), enrollmentBody()]
      const before = await snapshot(stateModels)
      const responses = await Promise.all(data.map((body) => {
        requestCount++
        return api.post(enrollPath(waiting.id)).auth(auth.token, { type: 'bearer' }).send(body)
          .expect('Content-Type', /json/)
      }))
      assert.deepEqual(responses.map(({ status }) => status).sort(), [201, 409])
      const winner = responses.findIndex(({ status }) => status === 201)
      const losing = responses[1 - winner]
      assert.ok(['Approval and payment required', 'CONFLICT'].includes(losing.body.message))
      expectError(losing.body, 'CONFLICT', losing.body.message)
      const { enrollment } = await expectEnrollment(waiting.id, data[winner])
      expectData(responses[winner].body, json(enrollment))
      const after = await snapshot(stateModels)
      added(before[2], after[2], 2)
      added(before[3], after[3])
      added(before[4], after[4])
      const [audit] = added(before[6], after[6])
      assert.deepEqual([audit.action, audit.target], [enrollAction, waiting.id])
    })
  })

  await endpoint('Combined synthetic admission workflow', async (st) => {
    await st.test('classes, apply, track, approve, verified capture, enroll, sign in, and list child', async (rt) => {
      const availableClasses = (await send('get', publicClasses, 200)).body.data
      assert.ok(availableClasses.some(({ _id }) => _id === f.classDoc.id))
      const headers = credentials()
      const statusToken = headers['X-Status-Token']
      const { applicationId } = (await submit(newBody(), 201, headers)).body.data
      expectData((await track(applicationId, statusToken)).body, { status: 'submitted', invoice: null })
      await review(applicationId)
      const [invoice, extra] = await applicationRows(applicationId)
      assert.equal(extra, undefined)
      expectData((await track(applicationId, statusToken)).body,
        { status: 'approved', invoice: { _id: invoice.id, amountPaise: invoice.amountPaise, paid: false } })
      const data = enrollmentBody()
      await enrollRejected(applicationId, 409, 'Approval and payment required', data)
      const payment = await Payment.create({ invoiceId: invoice.id, status: 'created', orderId: 'order_' + invoice.id })
      const secret = randomBytes(32).toString('hex')
      Object.assign(process.env, {
        RAZORPAY_KEY_ID: 'rzp_test_synthetic',
        RAZORPAY_KEY_SECRET: randomBytes(32).toString('hex'),
        RAZORPAY_WEBHOOK_SECRET: secret,
      })
      rt.after(() => Object.assign(process.env, {
        RAZORPAY_KEY_ID: '', RAZORPAY_KEY_SECRET: '', RAZORPAY_WEBHOOK_SECRET: '',
      }))
      // Exercise local verification using a signed fixture. No provider request is involved.
      const webhook = '/api/v1/payments/webhook'
      const capture = (eventId, changes) => {
        const body = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: {
          id: 'pay_' + invoice.id, order_id: payment.orderId, status: 'captured', captured: true,
          amount: invoice.amountPaise, currency: 'INR', ...changes,
        } } } })
        return { body, headers: {
          'Content-Type': 'application/json',
          'X-Razorpay-Event-Id': eventId,
          'X-Razorpay-Signature': createHmac('sha256', secret).update(body).digest('hex'),
        } }
      }
      for (const [eventId, mismatch] of [
        ['evt_admission_amount', { amount: invoice.amountPaise + 1 }],
        ['evt_admission_currency', { currency: 'USD' }],
      ]) {
        await noWrites(() => rejected('post', webhook, 400, 'Capture mismatch', capture(eventId, mismatch)))
        await enrollRejected(applicationId, 409, 'Approval and payment required', data)
      }
      expectData((await send('post', webhook, 200, capture('evt_admission_capture'))).body,
        { paymentId: payment.id, status: 'paid' })
      expectData((await track(applicationId, statusToken)).body, {
        status: 'approved', paymentId: payment.id, invoice: { _id: invoice.id, amountPaise: invoice.amountPaise, paid: true },
      })
      await authorizeLegacy(applicationId)
      const response = await enroll(applicationId, data)
      const { parent, student, enrollment, link } = await expectEnrollment(applicationId, data)
      expectData(response.body, json(enrollment))
      const login = await send('post', '/api/v1/auth/login', 200,
        { body: { email: parent.email, password: data.parentPassword } })
      assert.equal(login.body.data.user._id, parent.id)
      assert.equal(Object.hasOwn(login.body.data.user, 'passwordHash'), false)
      expectData(await read(childrenPath, login.body.data.accessToken),
        [{ ...json(link), studentId: { _id: student.id, name: student.name } }])
    })
    await st.test('rejected application remains private, has no invoice, and cannot enroll', async () => {
      const headers = credentials()
      const statusToken = headers['X-Status-Token']
      const { applicationId } = (await submit(newBody(), 201, headers)).body.data
      await review(applicationId, reject)
      expectData((await track(applicationId, statusToken)).body,
        { status: 'rejected', invoice: null })
      assert.deepEqual(await applicationRows(applicationId), [])
      await enrollRejected(applicationId, 409, 'Approval and payment required', enrollmentBody())
    })
  })
}

async function billing(t, f, alternateSession) {
  const start = requestCount
  let scenarios = 0
  const scenario = (name, run) => {
    scenarios++
    return t.test(name, run)
  }
  const admin = await user('Billing Admin', 'admin')
  const adminToken = await sessionFor(admin)
  const parentPayments = '/api/v1/parent/payments'
  const fees = '/api/v1/admin/fee-structures'
  const invoices = '/api/v1/admin/invoices'
  const invoiceAction = 'POST /admin/invoices'
  const shortPath = (path) => path.slice('/api/v1'.length)
  const submit = (method, path, status, body) => send(method, path, status, { body, token: adminToken })
  const noWrites = async (run) => {
    const models = [FeeStructure, Invoice, Payment, Audit]
    const before = await snapshot(models)
    await run()
    assert.deepEqual(await snapshot(models), before)
  }
  const deny = (method, path, status, message, body, fields, token = adminToken) =>
    noWrites(() => rejected(method, path, status, message, { body, token }, fields))
  const otherClass = await Class.create({ name: 'Billing Other Class' })
  const archivedClass = await Class.create({ name: 'Billing Archived Class', archived: true })
  const archivedSession = await AcademicSession.create({
    name: 'Billing Archived Session', startDate: '2024-04-01', endDate: '2025-03-31',
    archived: true, isCurrent: false,
  })
  const feeBody = { sessionId: f.session.id, classId: f.classDoc.id, head: 'Billing Tuition', amountPaise: 36000 }
  const archivedFee = await FeeStructure.create({ ...feeBody, head: 'Billing Archived Fee', archived: true })
  await scenario('workflow discovery is scoped, paginated and read-only', async () => {
    const application = await Application.create({
      classId: f.classDoc.id, sessionId: f.session.id, studentName: 'Synthetic Applicant',
      guardianName: 'Synthetic Guardian', email: 'discovery@school.test', tokenHash: 'synthetic-digest', status: 'rejected',
    })
    const paid = await Invoice.create({
      studentId: f.child.id, head: 'Discovery fee', amountPaise: 100, dueDate: '2027-02-07', paid: true,
    })
    const readOnly = await snapshot([FeeStructure, Application, Invoice, Audit])
    const filtered = (await submit('get', fees + '?status=archived&id=' + archivedFee.id + '&q=billing%20archived', 200)).body
    assert.deepEqual(filtered.data.map(({ _id }) => _id), [archivedFee.id])
    assert.equal(filtered.pagination.total, 1)
    const applications = (await submit('get', adminApplications + '?stage=rejected&id=' + application.id, 200)).body.data
    assert.equal(applications[0]._id, application.id)
    assert.ok(!Object.hasOwn(applications[0], 'tokenHash'))
    const invoice = (await submit('get', invoices + '?paid=true&id=' + paid.id + '&dueFrom=2027-02-07&dueTo=2027-02-07', 200)).body
    assert.deepEqual(invoice.data.map(({ _id }) => _id), [paid.id])
    await submit('get', invoices + '?paid=unknown', 400)
    await submit('get', invoices + '?dueFrom=2027-05-01&dueTo=2027-02-01', 400)
    await submit('get', adminApplications + '?email=example', 400)
    await send('get', fees + '?status=all', 403, { token: f.parentToken })
    assert.deepEqual(await snapshot([FeeStructure, Application, Invoice, Audit]), readOnly)
  })
  const invoiceFixture = { studentId: f.child.id, head: 'Billing fixture', amountPaise: 2500, dueDate: '2027-01-01', paid: false }
  const payments = []
  for (const [payerId, status, archived] of [
    [f.parent.id, 'created', false],
    [f.parent.id, 'paid', true],
    [f.secondLeave.parentId, 'paid', false],
    [undefined, 'creating', false],
  ]) {
    const invoice = await Invoice.create(invoiceFixture)
    payments.push(await Payment.create({ payerId, invoiceId: invoice.id, status, archived }))
  }
  await scenario('payments: returns all own records and excludes other or unset payers', async () => {
    const result = await read(parentPayments, f.parentToken)
    const sort = (rows) => rows.sort((a, b) => a._id.localeCompare(b._id))
    expectData({ ...result, data: sort(result.data) }, sort(payments.slice(0, 2).map(json)))
    expectData(await read(parentPayments, f.otherToken), [json(payments[2])])
  })
  await scenario('payments: empty authenticated history', async () => {
    expectData(await read(parentPayments, f.emptyToken), [])
  })
  for (const [query, token, status, message, fields] of [
    ['', undefined, 401, 'Sign in again'],
    ['', f.expiredToken, 401, 'Session expired'],
    ['', f.teacherToken, 403, 'Role denied'],
    ['?payerId=' + f.parent.id, f.otherToken, 400, 'INVALID', { '': 'Unrecognized key: "payerId"' }],
    ['?parentId=' + f.parent.id, f.otherToken, 400, 'INVALID', { '': 'Unrecognized key: "parentId"' }],
  ]) {
    await scenario('payments: rejects ' + (query.split('=')[0] || message), () =>
      rejected('get', parentPayments + query, status, message, { token }, fields))
  }

  const checkList = async (path, Model, filter) => {
    const rows = await Model.find(filter).sort({ createdAt: -1, _id: -1 })
    assert.ok(rows.length >= 2)
    for (const page of [1, 2]) {
      const response = await submit('get', path + '?page=' + page + '&limit=1', 200)
      assert.deepEqual(response.body, {
        success: true, message: 'OK', data: [json(rows[page - 1])],
        pagination: { page, limit: 1, total: rows.length, totalPages: rows.length },
      })
    }
  }
  const checkAudit = async (action, key, reason) => {
    const rows = await Audit.find({ action, actorId: admin.id, ...(key ? { target: key } : {}) })
    assert.ok(rows.some((row) => row.reason === reason))
  }

  let fee
  let second
  await scenario('fees: creates and retrieves the persisted fee', async () => {
    const response = await submit('post', fees, 201, { ...feeBody, head: ' ' + feeBody.head + ' ' })
    fee = await FeeStructure.findById(response.body.data._id)
    expectData(response.body, json(fee))
    assert.deepEqual([String(fee.sessionId), String(fee.classId), fee.head, fee.amountPaise, fee.archived],
      [feeBody.sessionId, feeBody.classId, feeBody.head, feeBody.amountPaise, false])
    expectData((await submit('get', fees + '/' + fee.id, 200)).body, json(fee))
    await checkAudit('POST ' + shortPath(fees), fee.id)
    second = await FeeStructure.create({ ...feeBody, head: 'Billing Second Fee' })
  })
  const feePath = fees + '/' + fee.id
  const secondPath = fees + '/' + second.id
  await scenario('fees: active-only pagination and archive exclusion', async () => {
    await checkList(fees, FeeStructure, { archived: false })
    await deny('get', fees + '/' + archivedFee.id, 404, 'Record unavailable')
  })
  await scenario('fees: partial update persists and retains class, session, and head', async () => {
    const response = await submit('patch', feePath, 200, { amountPaise: 41000 })
    fee = await FeeStructure.findById(fee.id)
    expectData(response.body, json(fee))
    assert.deepEqual([fee.amountPaise, fee.head, String(fee.classId), String(fee.sessionId)],
      [41000, feeBody.head, feeBody.classId, feeBody.sessionId])
    await checkAudit('PATCH ' + shortPath(fees) + '/:id', fee.id)
  })
  for (const [label, method, path, status, message, body, fields] of [
    ['duplicate create', 'post', fees, 409, 'CONFLICT', feeBody],
    ['duplicate patch', 'patch', secondPath, 409, 'CONFLICT', { head: fee.head }],
    ['empty patch', 'patch', feePath, 400, 'Empty edit', {}],
    ['missing archive reason', 'delete', feePath, 400, 'INVALID', {}, { reason: requiredText }],
    ['malformed fee ID', 'get', fees + '/invalid', 400, 'INVALID', undefined, { '': badId }],
    ['unavailable fee ID', 'get', fees + '/' + missingId(), 404, 'Record unavailable'],
    ['invalid list page', 'get', fees + '?page=0', 400, 'INVALID', undefined, { page: 'Too small: expected number to be >=1' }],
    ['unexpected field', 'post', fees, 400, 'INVALID', { ...feeBody, archived: true }, { '': 'Unrecognized key: "archived"' }],
  ]) {
    await scenario('fees: denies ' + label, () => deny(method, path, status, message, body, fields))
  }
  for (const [field, label, value, status, message, fields] of [
    ['classId', 'invalid class ID', 'invalid', 400, 'INVALID', { classId: badId }],
    ['sessionId', 'invalid session ID', 'invalid', 400, 'INVALID', { sessionId: badId }],
    ['classId', 'unavailable class', missingId(), 404, 'Record unavailable'],
    ['sessionId', 'unavailable session', missingId(), 404, 'Record unavailable'],
    ['classId', 'archived class', archivedClass.id, 404, 'Record unavailable'],
    ['sessionId', 'archived session', archivedSession.id, 404, 'Record unavailable'],
    ...[
      ['zero', 0, 'Too small: expected number to be >=1'],
      ['negative', -1, 'Too small: expected number to be >=1'],
      ['fractional', 12.5, 'Invalid input: expected int, received number'],
      ['string', 'bad', 'Invalid input: expected number, received string'],
    ].map(([name, amount, error]) => ['amountPaise', name + ' amount', amount, 400, 'INVALID', { amountPaise: error }]),
  ]) {
    await scenario('fees: validates ' + label, () =>
      deny('post', fees, status, message, { ...feeBody, [field]: value }, fields))
  }
  await scenario('fees: patch validates references and preserves the record on failure', () =>
    deny('patch', feePath, 404, 'Record unavailable', { sessionId: archivedSession.id }))
  await scenario('fees: archives with reason, hides the old record, and allows reuse', async () => {
    const reason = 'Replace billing schedule'
    const response = await submit('delete', secondPath, 200, { reason: ' ' + reason + ' ' })
    const archived = await FeeStructure.findById(second.id)
    expectData(response.body, json(archived))
    assert.equal(archived.archived, true)
    assert.equal(archived.archiveReason, reason)
    await checkAudit('DELETE ' + shortPath(fees) + '/:id', second.id, reason)
    await deny('get', secondPath, 404, 'Record unavailable')
    const replacement = (await submit('post', fees, 201, { ...feeBody, head: second.head })).body.data
    assert.notEqual(replacement._id, second.id)
    assert.equal((await FeeStructure.findById(replacement._id)).archived, false)
    const listing = await submit('get', fees, 200)
    assert.ok(listing.body.data.some(({ _id }) => _id === replacement._id))
    assert.ok(listing.body.data.every(({ _id, archived }) => _id !== second.id && !archived))
  })

  const invoiceBody = { studentId: f.child.id, feeId: fee.id, dueDate: '2027-01-03' }
  for (const [method, path, payload] of [
    ['get', fees], ['post', fees, feeBody], ['get', feePath],
    ['patch', feePath, { head: 'Never saved' }], ['delete', feePath, { reason: 'Never saved' }],
    ['get', invoices], ['post', invoices, invoiceBody],
  ]) {
    await scenario('billing admin authorization: ' + method + ' ' + path.replace(/\/[a-f0-9]{24}$/, '/:id'), async () => {
      await deny(method, path, 401, 'Sign in again', payload, undefined, null)
      await deny(method, path, 403, 'Role denied', payload, undefined, f.parentToken)
    })
  }
  await scenario('invoices: paginated listing includes archived invoices as in V4', async () => {
    const archived = await Invoice.create({ ...invoiceFixture, archived: true })
    await checkList(invoices, Invoice, {})
    const list = await submit('get', invoices + '?limit=100', 200)
    assert.ok(list.body.data.some(({ _id }) => _id === archived.id))
  })
  await scenario('invoices: issue with server-derived pricing, audit, parent visibility and snapshot', async () => {
    const response = await submit('post', invoices, 201, invoiceBody)
    const invoice = await Invoice.findById(response.body.data._id)
    expectData(response.body, json(invoice))
    assert.deepEqual([String(invoice.studentId), invoice.head, invoice.amountPaise, invoice.dueDate,
      invoice.paid, invoice.applicationId], [f.child.id, fee.head, fee.amountPaise, invoiceBody.dueDate, false, undefined])
    await checkAudit(invoiceAction, invoice.id)
    await submit('patch', feePath, 200, { amountPaise: fee.amountPaise + 1000 })
    const listed = await read(invoicesPath(f.child.id), f.parentToken)
    assert.deepEqual(listed.data.find(({ _id }) => _id === invoice.id), json(invoice))
    assert.equal((await Invoice.findById(invoice.id)).amountPaise, fee.amountPaise)
  })
  await scenario('invoice issuance keys serialize retries and recovery is private, including archived invoices', async () => {
    const issuanceKey = randomBytes(32).toString('hex')
    const issue = (body = invoiceBody, key = issuanceKey) =>
      api.post(invoices).auth(adminToken, { type: 'bearer' }).set('Idempotency-Key', key).send(body)
    const recover = (key = issuanceKey, token = adminToken) =>
      api.get(invoices + '/issuance').auth(token, { type: 'bearer' }).set('Idempotency-Key', key)

    const replies = await Promise.all([issue(), issue()])
    assert.deepEqual(replies.map(({ status }) => status).sort(), [200, 201])
    const invoiceId = replies[0].body.data._id
    assert.equal(replies[1].body.data._id, invoiceId)
    await checkAudit(invoiceAction, invoiceId)
    const hashes = await Invoice.findById(invoiceId).select('+issuedById +issuanceKeyHash +issuanceRequestHash')
    assert.equal(String(hashes.issuedById), admin.id)
    assert.equal(hashes.issuanceKeyHash, hashToken(issuanceKey))
    assert.match(hashes.issuanceRequestHash, /^[a-f0-9]{64}$/)
    assert.ok(['issuedById', 'issuanceKeyHash', 'issuanceRequestHash'].every((key) => !Object.hasOwn(replies[0].body.data, key)))

    await issue({ ...invoiceBody, dueDate: '2027-01-04' }).expect(409)
    await issue(invoiceBody, 'invalid').expect(400)
    const otherAdmin = await User.create({ name: 'Other issuance Admin', email: 'other-issuance@example.invalid',
      role: 'admin', passwordHash: 'synthetic-only' })
    const foreign = await recover(issuanceKey, await sessionFor(otherAdmin)).expect(404)
    const missing = await recover(randomBytes(32).toString('hex')).expect(404)
    assert.deepEqual(foreign.body, missing.body)
    await recover(issuanceKey, f.parentToken).expect(403)
    await Invoice.updateOne({ _id: invoiceId }, { archived: true })
    const current = (await recover().expect('Cache-Control', 'no-store').expect(200)).body.data
    assert.equal(current.archived, true)
    assert.deepEqual((await issue().expect(200)).body.data, current)
    await checkAudit(invoiceAction, invoiceId)
    const distinct = await issue(invoiceBody, randomBytes(32).toString('hex')).expect(201)
    assert.notEqual(distinct.body.data._id, invoiceId)
  })
  await scenario('parent finance pages preserve ownership, archived history, totals and legacy reads', async () => {
    const url = invoicesPath(f.child.id)
    const legacy = (await read(url, f.parentToken)).data
    const totalPaise = legacy.reduce((sum, row) => sum + row.amountPaise, 0)
    const paidPaise = legacy.reduce((sum, row) => sum + (row.paid ? row.amountPaise : 0), 0)
    const activeOutstandingPaise = legacy.reduce((sum, row) => sum + (!row.paid && !row.archived ? row.amountPaise : 0), 0)
    const page = await read(url + '?page=1&limit=1&sort=dueAsc', f.parentToken)
    assert.equal(page.data.length, 1)
    assert.deepEqual(page.pagination, { page: 1, limit: 1, total: legacy.length, totalPages: legacy.length })
    assert.deepEqual(page.totals, { totalPaise, paidPaise, activeOutstandingPaise })
    const second = await read(url + '?page=2&limit=1&sort=dueAsc', f.parentToken)
    assert.notEqual(second.data[0]._id, page.data[0]._id)
    await api.get(url + '?limit=1').auth(f.emptyToken, { type: 'bearer' }).expect(403)
    await api.get(url + '?paid=false').auth(f.parentToken, { type: 'bearer' }).expect(400)
    await api.get(url + '?limit=1&dueFrom=2027-01-03&dueTo=2027-01-02').auth(f.parentToken, { type: 'bearer' }).expect(400)
    const paymentInvoice = await Invoice.create({ ...invoiceFixture, studentId: f.child.id })
    const recorded = await Payment.create({ invoiceId: paymentInvoice.id, payerId: f.parent.id, status: 'created',
      orderId: 'order_projectionfixture', archived: true })
    const payerPage = await read('/api/v1/parent/payments?limit=5&state=created&status=archived', f.parentToken)
    const row = payerPage.data.find(({ _id }) => _id === recorded.id)
    assert.ok(row)
    assert.equal(row.payerId, f.parent.id)
    assert.equal(row.paidAt, null)
    assert.equal(Object.hasOwn(row, 'orderId'), false)
    const foreign = await read('/api/v1/parent/payments?limit=5&state=created&status=archived', f.otherToken)
    assert.ok(foreign.data.every(({ _id }) => _id !== recorded.id))
    await recorded.deleteOne()
    await paymentInvoice.deleteOne()
  })
  const wrongClassFee = await FeeStructure.create({ ...feeBody, classId: otherClass.id })
  const otherSessionFee = await FeeStructure.create({ ...feeBody, sessionId: alternateSession.id })
  const archivedSessionFee = await FeeStructure.create({ ...feeBody, sessionId: archivedSession.id })
  for (const [label, body, status, message, fields] of [
    ['unavailable fee', { feeId: missingId() }, 404, 'Record unavailable'],
    ['archived fee', { feeId: archivedFee.id }, 404, 'Record unavailable'],
    ['missing enrollment', { studentId: missingId() }, 404, 'Student is not enrolled in this academic session'],
    ['wrong session for student', { studentId: f.noLeaveChild.id, feeId: otherSessionFee.id }, 404, 'Student is not enrolled in this academic session'],
    ['wrong class', { feeId: wrongClassFee.id }, 400, 'Invalid request'],
    ['archived academic session', { feeId: archivedSessionFee.id }, 404, 'Academic session unavailable'],
    ['invalid student ID', { studentId: 'invalid' }, 400, 'INVALID', { studentId: badId }],
    ['invalid fee ID', { feeId: 'invalid' }, 400, 'INVALID', { feeId: badId }],
    ['invalid date', { dueDate: '2027-02-30' }, 400, 'INVALID', { dueDate: 'Invalid ISO date' }],
    ...Object.entries({ amountPaise: 1, head: 'Fake', paid: true, applicationId: missingId(), extra: 1 })
      .map(([key, value]) => ['client-supplied ' + key, { [key]: value }, 400, 'INVALID', { '': 'Unrecognized key: "' + key + '"' }]),
  ]) {
    await scenario('invoices: denies ' + label, () =>
      deny('post', invoices, status, message, { ...invoiceBody, ...body }, fields))
  }
  await scenario('invoices: denies an unavailable enrollment section', async () => {
    await Section.updateOne({ _id: f.section.id }, { archived: true }, { timestamps: false })
    try {
      await deny('post', invoices, 404, 'Record unavailable', invoiceBody)
    } finally {
      await Section.updateOne({ _id: f.section.id }, { archived: false }, { timestamps: false })
    }
  })
  await scenario('invoices: rolls back insertion when the later audit write fails', async (st) => {
    const match = { studentId: f.child.id, dueDate: '2027-02-01' }
    await noWrites(() => failAudit(st, invoiceAction, async () => {
      assert.equal(await Invoice.countDocuments(match), 1)
    }, () => rejected('post', invoices, 500, 'INTERNAL', {
      body: { ...invoiceBody, dueDate: match.dueDate }, token: adminToken,
    })))
  })
  t.diagnostic('Step 23 HTTP scenarios: ' + scenarios + ', requests: ' + (requestCount - start))
}
