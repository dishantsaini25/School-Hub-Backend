import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { devNull } from 'node:os'
import test from 'node:test'
import jwt from 'jsonwebtoken'
import mongoose from 'mongoose'
import request from 'supertest'
import { startReplica } from './replica.js'

const site = 'http://localhost:3000'
Object.assign(process.env, {
  DOTENV_CONFIG_PATH: devNull,
  DOTENV_PATH: devNull,
  NODE_ENV: 'test',
  MONGODB_URI: '',
  JWT_SECRET: randomBytes(32).toString('hex'),
  PORTAL: 'http://localhost:5173',
  SITE: site,
  RAZORPAY_KEY_ID: '',
  ACCOUNT_PROVISIONING_MODE: 'invite',
  EMAIL_TRANSPORT: 'mock',
  EMAIL_ACTIVE_KEY_ID: 'test',
  EMAIL_OUTBOX_KEYS: JSON.stringify({ test: randomBytes(32).toString('hex') }),
  AUTH_RATE_KEY: randomBytes(32).toString('hex'),
})

const { app } = await import('../src/app.js')
const { familyRouter } = await import('../src/routers/family.router.js')
const { Application, Audit, AcademicSession, Class, EmailOutbox, Enrollment, IdentityClaim, Invoice, Login,
  ParentLink, Payment, Section, User } = await import('../src/models/index.js')
const { createApplication } = await import('../src/services/admission.service.js')
const { digest } = await import('../src/utils/crypto.util.js')
const { applicationSubmissionHeaders, createApplicationSchema } = await import('../src/validators/family.validator.js')
const api = request(app)
const applications = '/api/v1/public/applications'
const recovery = applications + '/recovery'
const action = 'POST /public/applications'
const randomHex = () => randomBytes(32).toString('hex')
const credentials = () => ({ 'Idempotency-Key': randomHex(), 'X-Status-Token': randomHex() })
const payload = {
  studentName: 'Synthetic Student',
  guardianName: 'Synthetic Guardian',
  email: 'synthetic@example.invalid',
  classId: '1'.repeat(24),
}
const invalidTracking = {
  success: false, code: 'FORBIDDEN', message: 'Invalid tracking details', fieldErrors: {},
}
const envelope = (data) => ({ success: true, message: 'OK', data })
const submit = (body, headers) => api.post(applications).set(headers).send(body)
const recover = (headers) => api.get(recovery).set(headers)
const track = (id, token) => api.get(applications + '/' + id + '/status').set('X-Status-Token', token)

function resetRate(method, path) {
  const { route } = familyRouter.stack.find(({ route }) =>
    route?.path === path && route.methods[method])
  const { handle } = route.stack.find(({ handle }) => typeof handle.resetKey === 'function')
  for (const key of ['127.0.0.1', '::ffff:127.0.0.1', '::/56']) handle.resetKey(key)
}

test('offline public submission does not look up accounts and preserves its credential-bound replay', async (t) => {
  const known = 'existing-parent@example.invalid'
  const session = { id: '2'.repeat(24), isCurrent: true }
  const rows = new Map()
  t.mock.method(mongoose.connection, 'transaction', async (work) => work())
  const accountLookup = t.mock.method(User, 'exists', async ({ email }) => email === known ? { _id: '3'.repeat(24) } : null)
  t.mock.method(User, 'findOne', () => assert.fail('Public submission must not load an account'))
  t.mock.method(Class, 'findOne', async ({ _id }) => _id === payload.classId ? { id: _id } : null)
  t.mock.method(Class, 'findOneAndUpdate', async () => ({ id: payload.classId }))
  t.mock.method(AcademicSession, 'findOne', async () => ({ _id: session.id }))
  t.mock.method(AcademicSession, 'findOneAndUpdate', async () => session)
  t.mock.method(Application, 'findOne', ({ submissionKeyHash }) => ({
    select: async () => rows.get(submissionKeyHash),
  }))
  const create = t.mock.method(Application, 'create', async (fields) => {
    const application = new Application(fields)
    await application.validate()
    rows.set(fields.submissionKeyHash, application)
    return application
  })
  const audits = t.mock.method(Audit, 'create', async () => {})

  const ids = []
  for (const email of [known, 'new-parent@example.invalid']) {
    const body = createApplicationSchema.body.parse({ ...payload, email: email.toUpperCase() })
    const input = { body, submissionKey: randomHex(), statusToken: randomHex() }
    const { data } = await createApplication(input)
    const { applicationId } = data
    assert.deepEqual(data, { created: true, applicationId })
    ids.push(applicationId)
    const stored = rows.get(digest(input.submissionKey))
    assert.equal(stored.email, email)
    assert.equal(stored.tokenHash, digest(input.statusToken))
    assert.equal(stored.studentId, undefined)
    assert.deepEqual((await createApplication(input)).data, { created: false, applicationId })
    await assert.rejects(createApplication({ ...input, statusToken: randomHex() }),
      { http: 403, message: 'Invalid tracking details' })
    await assert.rejects(createApplication({ ...input, body: { ...body, guardianName: 'Changed name' } }),
      { http: 409, message: 'Submission details do not match' })
  }
  await assert.rejects(createApplication({
    body: { ...payload, classId: '4'.repeat(24) }, submissionKey: randomHex(), statusToken: randomHex(),
  }), { http: 404, message: 'Record unavailable' })
  assert.equal(new Set(ids).size, 2)
  assert.equal(accountLookup.mock.callCount(), 0)
  assert.equal(create.mock.callCount(), 2)
  assert.deepEqual(audits.mock.calls.map(({ arguments: [row] }) => [row.action, row.target]),
    ids.map((id) => [action, id]))
})

test('offline admissions validation rejects forged guardian fields and non-independent credentials', () => {
  const body = createApplicationSchema.body
  for (const fields of [{ parentId: '3'.repeat(24) }, { guardianId: '4'.repeat(24) }, { email: 'invalid' }]) {
    assert.equal(body.safeParse({ ...payload, ...fields }).success, false)
  }
  assert.equal(createApplicationSchema.query.safeParse({ email: payload.email }).success, false)
  const key = 'a'.repeat(64)
  const token = 'b'.repeat(64)
  const valid = { 'idempotency-key': [key], 'x-status-token': [token] }
  assert.deepEqual(applicationSubmissionHeaders.parse(valid), valid)
  for (const invalid of [{ ...valid, 'x-status-token': [key] }, { 'idempotency-key': [key] }]) {
    assert.equal(applicationSubmissionHeaders.safeParse(invalid).success, false)
  }
})

test('admissions credential headers are validated without any credential values in errors', async () => {
  const key = 'a'.repeat(64)
  const token = 'b'.repeat(64)
  const original = { 'Idempotency-Key': key, 'X-Status-Token': token }
  const cases = [
    { 'X-Status-Token': token },
    { 'Idempotency-Key': key },
    { ...original, 'Idempotency-Key': key.toUpperCase() },
    { ...original, 'X-Status-Token': token.slice(1) },
    { ...original, 'Idempotency-Key': 'g'.repeat(64) },
    { ...original, 'X-Status-Token': key },
    { ...original, 'Idempotency-Key': [key, key] },
    { ...original, 'X-Status-Token': [token, token] },
    { ...original, 'Idempotency-Key': key + ', ' + token },
  ]
  for (const headers of cases) {
    resetRate('post', '/public/applications')
    for (const req of [submit(payload, headers), recover(headers)]) {
      const response = await req.expect(400).expect('Cache-Control', 'no-store')
      assert.equal(response.body.success, false)
      assert.equal(response.body.code, 'INVALID')
      assert.ok(Object.keys(response.body.fieldErrors).length > 0)
      assert.doesNotMatch(response.text, /[a-zA-Z\d]{63,}/)
    }
  }
})

test('admissions preserves strict POST inputs and requires empty recovery inputs', async () => {
  resetRate('post', '/public/applications')
  const headers = credentials()
  for (const req of [
    submit({ ...payload, statusToken: 'unexpected' }, headers),
    submit(payload, headers).query({ search: 'unexpected' }),
    recover(headers).send({ email: 'synthetic@example.invalid' }),
    recover(headers).query({ email: 'synthetic@example.invalid' }),
  ]) {
    const response = await req.expect(400)
    assert.equal(response.body.code, 'INVALID')
  }
})

test('the configured website origin can preflight credential headers for application creation and recovery', async () => {
  for (const [path, method] of [[applications, 'POST'], [recovery, 'GET']]) {
    const requested = method === 'POST'
      ? 'content-type,idempotency-key,x-status-token'
      : 'idempotency-key,x-status-token'
    await api.options(path)
      .set('Origin', site)
      .set('Access-Control-Request-Method', method)
      .set('Access-Control-Request-Headers', requested)
      .expect(204)
      .expect('Access-Control-Allow-Origin', site)
      .expect('Access-Control-Allow-Headers', requested)
      .expect('Cache-Control', 'no-store')
  }
})

test('admissions privacy, recovery and transactions on an isolated replica set', { timeout: 120_000 }, async (t) => {
  const uri = await startReplica(t)
  if (!uri) return
  assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/schoolhub_test\?replicaSet=test$/)
  await mongoose.connect(uri, { autoCreate: false, autoIndex: false })
  assert.equal(mongoose.connection.host, '127.0.0.1')
  assert.equal(mongoose.connection.name, 'schoolhub_test')
  assert.equal(mongoose.connection.db.databaseName, 'schoolhub_test')
  const hello = await mongoose.connection.db.admin().command({ hello: 1 })
  assert.equal(hello.setName, 'test')
  assert.equal(hello.isWritablePrimary, true)
  assert.deepEqual(hello.hosts, [new URL(uri).host])
  for (const Model of Object.values(mongoose.models)) {
    await Model.createCollection()
    await Model.createIndexes()
  }
  const session = await AcademicSession.create({ name: 'Synthetic session', startDate: '2026-01-01',
    endDate: '2026-12-31', isCurrent: true })
  const klass = await Class.create({ name: 'Synthetic class' })
  const applicationBody = { ...payload, classId: klass.id }
  const snapshot = async () => {
    const applications = await Application.collection.find().sort({ _id: 1 }).toArray()
    const audits = await Audit.collection.find().sort({ _id: 1 }).toArray()
    return { applications, audits }
  }
  const counts = async () => [await Application.countDocuments(), await Audit.countDocuments({ action })]
  const assertAudit = async (applicationId) => {
    const rows = await Audit.find({ action, target: applicationId }).lean()
    assert.equal(rows.length, 1)
    for (const field of ['actorId', 'before', 'reason', 'studentName', 'guardianName', 'email', 'submissionKeyHash', 'tokenHash']) {
      assert.equal(Object.hasOwn(rows[0], field), false)
    }
  }

  await t.test('the live index is unique, partial and retains archived identities', async () => {
    const indexes = await Application.collection.indexes()
    const index = indexes.find(({ name }) => name === 'application_submission_key_hash_unique')
    assert.deepEqual(index.key, { submissionKeyHash: 1 })
    assert.equal(index.unique, true)
    assert.deepEqual(index.partialFilterExpression, { submissionKeyHash: { $type: 'string' } })
  })

  await t.test('lost response can be recovered without writes, credentials or personal information', async () => {
    resetRate('post', '/public/applications')
    resetRate('get', '/public/applications/recovery')
    const headers = credentials()
    // Await commit but discard the creation response as a caller that lost it would.
    await submit(applicationBody, headers).expect(201)
    const before = await snapshot()
    const stored = before.applications.find(({ submissionKeyHash }) =>
      submissionKeyHash === digest(headers['Idempotency-Key']))
    assert.equal(stored.tokenHash, digest(headers['X-Status-Token']))
    for (const value of Object.values(headers)) assert.ok(!JSON.stringify(stored).includes(value))
    const applicationId = String(stored._id)
    await recover(headers).set('Origin', site).expect('Cache-Control', 'no-store')
      .expect(200, envelope({ applicationId }))
    for (const invalid of [
      { ...headers, 'X-Status-Token': randomHex() },
      { ...headers, 'Idempotency-Key': randomHex() },
    ]) await recover(invalid).expect(403, invalidTracking)
    await track(applicationId, headers['X-Status-Token']).expect(200, envelope({ status: 'submitted', invoice: null }))
    await assertAudit(applicationId)
    assert.deepEqual(await snapshot(), before)
  })

  await t.test('authorized replay normalizes all fields, enforces proof and leaves the original untouched', async () => {
    resetRate('post', '/public/applications')
    const headers = credentials()
    const response = await submit(applicationBody, headers).expect(201)
    const { applicationId } = response.body.data
    assert.deepEqual(response.body, envelope({ applicationId }))
    const before = await snapshot()
    await submit({
      ...applicationBody, studentName: ' Synthetic Student ', guardianName: ' Synthetic Guardian ',
      email: applicationBody.email.toUpperCase(),
    }, headers).expect(200, envelope({ applicationId }))
    await submit({ ...applicationBody, guardianName: 'Changed' }, {
      ...headers, 'X-Status-Token': randomHex(),
    }).expect(403, invalidTracking)
    const conflict = { success: false, code: 'CONFLICT', message: 'Submission details do not match', fieldErrors: {} }
    for (const [field, value] of Object.entries({
      studentName: 'Different Student', guardianName: 'Different Guardian',
      email: 'different@example.invalid', classId: '2'.repeat(24),
    })) {
      resetRate('post', '/public/applications')
      await submit({ ...applicationBody, [field]: value }, headers).expect(409, conflict)
    }
    assert.deepEqual(await snapshot(), before)
    await assertAudit(applicationId)
    await Application.updateOne({ _id: applicationId }, { archived: true })
    await Class.updateOne({ _id: klass.id }, { archived: true })
    try {
      await submit(applicationBody, headers).expect(200, envelope({ applicationId }))
      await submit(applicationBody, credentials()).expect(404)
      await assertAudit(applicationId)
      assert.equal(await Application.countDocuments({ submissionKeyHash: digest(headers['Idempotency-Key']) }), 1)
    } finally {
      await Class.updateOne({ _id: klass.id }, { archived: false })
    }
  })

  await t.test('independent siblings can submit under the same guardian email', async () => {
    resetRate('post', '/public/applications')
    const first = await submit(applicationBody, credentials()).expect(201)
    const sibling = await submit({ ...applicationBody, studentName: 'Synthetic Sibling' }, credentials()).expect(201)
    assert.notEqual(first.body.data.applicationId, sibling.body.data.applicationId)
  })

  for (const scenario of ['identical', 'different payload', 'different token']) {
    await t.test('concurrent submissions with ' + scenario + ' converge on one application and audit', async () => {
      resetRate('post', '/public/applications')
      const headers = credentials()
      const body = scenario === 'different payload' ? { ...applicationBody, studentName: 'Changed' } : applicationBody
      const proof = scenario === 'different token' ? { ...headers, 'X-Status-Token': randomHex() } : headers
      const [applicationsBefore, auditsBefore] = await counts()
      const replies = await Promise.all([submit(applicationBody, headers), submit(body, proof)])
      const expected = { identical: [200, 201], 'different payload': [201, 409], 'different token': [201, 403] }
      assert.deepEqual(replies.map(({ status }) => status).sort(), expected[scenario])
      const winner = replies.find(({ status }) => status === 201).body.data.applicationId
      if (scenario === 'identical') assert.deepEqual(replies.find(({ status }) => status === 200).body, envelope({ applicationId: winner }))
      if (scenario === 'different token') assert.deepEqual(replies.find(({ status }) => status === 403).body, invalidTracking)
      assert.deepEqual(await counts(), [applicationsBefore + 1, auditsBefore + 1])
      await assertAudit(winner)
    })
  }

  await t.test('a real index collision aborts the transaction before primary majority reconciliation', async (st) => {
    resetRate('post', '/public/applications')
    const headers = credentials()
    const { body: { data } } = await submit(applicationBody, headers).expect(201)
    const before = await snapshot()
    const findOne = Application.findOne
    const create = Application.create
    let caughtDuplicate
    let lookups = 0
    st.mock.method(Application, 'findOne', function (filter) {
      assert.equal(filter.submissionKeyHash, digest(headers['Idempotency-Key']))
      if (++lookups === 1) {
        assert.ok(mongoose.transactionAsyncLocalStorage.getStore()?.session.inTransaction())
        // Force a stale first lookup so that MongoDB exercises the actual unique-index error.
        return { select: async () => null }
      }
      assert.equal(mongoose.transactionAsyncLocalStorage.getStore(), undefined)
      const query = findOne.call(this, filter)
      const exec = query.exec
      st.mock.method(query, 'exec', function () {
        assert.equal(this.getOptions().readPreference.mode, 'primary')
        assert.equal(this.getOptions().readConcern.level, 'majority')
        return exec.call(this)
      })
      return query
    })
    st.mock.method(Application, 'create', async function (...args) {
      try {
        return await create.apply(this, args)
      } catch (error) {
        caughtDuplicate = error
        throw error
      }
    })
    await submit(applicationBody, headers).expect(200, envelope(data))
    assert.equal(lookups, 2)
    assert.equal(caughtDuplicate.code, 11000)
    assert.deepEqual(caughtDuplicate.keyPattern, { submissionKeyHash: 1 })
    assert.deepEqual(await snapshot(), before)
  })

  await t.test('unrelated duplicate keys and ambiguous winners do not cause another write', async (st) => {
    resetRate('post', '/public/applications')
    const before = await snapshot()
    const headers = credentials()
    const unexpected = st.mock.method(Application, 'create', async () => {
      throw Object.assign(new Error('Unrelated unique index'), { code: 11000, keyPattern: { _id: 1 } })
    })
    await submit(applicationBody, headers).expect(409)
    assert.equal(unexpected.mock.callCount(), 1)
    unexpected.mock.restore()
    const ambiguous = st.mock.method(Application, 'create', async () => {
      throw Object.assign(new Error('Synthetic matching duplicate'), {
        code: 11000, keyPattern: { submissionKeyHash: 1 },
        keyValue: { submissionKeyHash: digest(headers['Idempotency-Key']) },
      })
    })
    const response = await submit(applicationBody, headers).expect(500)
    assert.equal(response.body.code, 'INTERNAL')
    assert.equal(ambiguous.mock.callCount(), 1)
    assert.deepEqual(await snapshot(), before)
  })

  await t.test('a real audit write failure rolls back the new application', async () => {
    resetRate('post', '/public/applications')
    const before = await snapshot()
    const name = Audit.collection.collectionName
    await mongoose.connection.db.command({ collMod: name, validator: { action: { $ne: action } } })
    try {
      await submit(applicationBody, credentials()).expect(500)
      assert.deepEqual(await snapshot(), before)
    } finally {
      await mongoose.connection.db.command({ collMod: name, validator: {} })
    }
  })

  await t.test('the driver retries a transient transaction and discards the first application and audit', async (st) => {
    resetRate('post', '/public/applications')
    const [applicationsBefore, auditsBefore] = await counts()
    const create = Audit.create
    const attempted = []
    st.mock.method(Audit, 'create', async function (data) {
      assert.ok(mongoose.transactionAsyncLocalStorage.getStore()?.session.inTransaction())
      const result = await create.call(this, data)
      attempted.push(data.target)
      if (attempted.length === 1) {
        const error = new mongoose.mongo.MongoServerError({ message: 'Synthetic transient transaction failure', code: 112 })
        error.addErrorLabel('TransientTransactionError')
        throw error
      }
      return result
    })
    const { body: { data: { applicationId } } } = await submit(applicationBody, credentials()).expect(201)
    assert.deepEqual(attempted, [attempted[0], applicationId])
    assert.notEqual(attempted[0], applicationId)
    assert.equal(await Application.exists({ _id: attempted[0] }), null)
    assert.equal(await Audit.exists({ action, target: attempted[0] }), null)
    assert.deepEqual(await counts(), [applicationsBefore + 1, auditsBefore + 1])
    await assertAudit(applicationId)
  })

  await t.test('recovery has a separate 30-per-minute quota and never reconciles by email', async () => {
    resetRate('get', '/public/applications/recovery')
    const headers = credentials()
    const before = await snapshot()
    for (let i = 0; i < 30; i++) {
      await recover(headers).expect(403, invalidTracking).expect('x-ratelimit-limit', '30')
    }
    const response = await recover(headers).expect(429)
    assert.equal(response.body.code, 'LIMIT')
    assert.deepEqual(await snapshot(), before)
  })

  await t.test('legacy tracking exposes only current applicant status and eligible financial fields', async () => {
    const token = randomHex()
    const legacy = await Application.create({
      ...applicationBody, sessionId: session.id, tokenHash: digest(token), status: 'approved', note: 'Private note',
    })
    const invoice = await Invoice.create({
      applicationId: legacy.id, head: 'Admission', amountPaise: 225000, dueDate: '2026-12-02',
      paid: false, archiveReason: 'Private archive reason',
    })
    const approved = (paid) => ({ status: 'approved', invoice: { _id: invoice.id, amountPaise: 225000, paid } })
    const result = (data) => track(legacy.id, token).expect(200, envelope(data))
    await result(approved(false))
    await Invoice.updateOne({ _id: invoice.id }, { paid: true })
    await result(approved(true))
    const payment = await Payment.create({ invoiceId: invoice.id, status: 'created', orderId: 'order_synthetic' })
    await result(approved(true))
    await Payment.updateOne({ _id: payment.id }, { status: 'paid', providerId: 'pay_synthetic', paidAt: new Date() })
    const paid = { ...approved(true), paymentId: payment.id }
    await result(paid)
    await Payment.updateOne({ _id: payment.id }, { payerId: '3'.repeat(24) })
    await result(approved(true))
    await Payment.updateOne({ _id: payment.id }, { $unset: { payerId: 1 }, archived: true })
    await result(approved(true))
    await Payment.updateOne({ _id: payment.id }, { archived: false })
    await Application.updateOne({ _id: legacy.id }, { status: 'enrolled' })
    await result({ ...paid, status: 'enrolled' })
    await Application.updateOne({ _id: legacy.id }, { archived: true })
    await result({ status: 'enrolled', invoice: null })
    await Application.updateOne({ _id: legacy.id }, { archived: false })
    await Invoice.updateOne({ _id: invoice.id }, { archived: true })
    await result({ status: 'enrolled', invoice: null })
    await Invoice.deleteOne({ _id: invoice.id })
    await result({ status: 'enrolled', invoice: null })
    await track(legacy.id, randomHex()).expect(403, invalidTracking)
    await track(String(new mongoose.Types.ObjectId()), token).expect(403, invalidTracking)
    resetRate('get', '/public/applications/recovery')
    await recover({ ...credentials(), 'X-Status-Token': token }).expect(403, invalidTracking)
  })

  await t.test('invoice payment status binds tracking credentials to the invoice application', async () => {
    const token = randomHex()
    const otherToken = randomHex()
    const [application, otherApplication] = await Application.create([
      { ...applicationBody, sessionId: session.id, tokenHash: digest(token), status: 'approved', note: 'Synthetic private note' },
      { ...applicationBody, sessionId: session.id, tokenHash: digest(otherToken), status: 'approved' },
    ])
    const invoice = await Invoice.create({
      applicationId: application.id, head: 'Admission', amountPaise: 225000, dueDate: '2026-12-02', paid: false,
    })
    const payment = await Payment.create({ invoiceId: invoice.id, status: 'created', orderId: 'order_trackingfixture' })
    const unavailable = { success: false, code: 'NOT_FOUND', message: 'Payment unavailable', fieldErrors: {} }
    const read = (id, credential) => {
      const req = api.get('/api/v1/payments/invoices/' + id + '/status').expect('Cache-Control', 'no-store')
      if (credential !== undefined) req.set('X-Status-Token', credential)
      return req
    }
    async function financialSnapshot() {
      return {
        admission: await snapshot(),
        invoices: await Invoice.find().sort('_id').lean(),
        payments: await Payment.find().sort('_id').lean(),
      }
    }
    const before = await financialSnapshot()
    await read(invoice.id, token).set('Origin', site).expect(200, envelope({
      invoiceId: invoice.id, amountPaise: 225000, currency: 'INR', state: 'created', paymentId: payment.id,
    }))
    for (const credential of [randomHex(), otherToken, 'malformed']) {
      await read(invoice.id, credential).expect(404, unavailable)
    }
    await read(otherApplication.id, token).expect(404, unavailable)
    await read(invoice.id).expect(401)
    assert.deepEqual(await financialSnapshot(), before)

    await Application.updateOne({ _id: application.id }, { archived: true })
    const archived = await financialSnapshot()
    await read(invoice.id, token).expect(404, unavailable)
    assert.deepEqual(await financialSnapshot(), archived)
  })

  await t.test('staff verification and invitation enrollment preserve existing accounts and transact new accounts', async (st) => {
    const staff = await User.create({ name: 'Synthetic Admin', role: 'admin', email: 'guardian-review-admin@example.invalid',
      passwordHash: 'synthetic-test-only' })
    const parent = await User.create({ name: 'Verified Parent', role: 'parent', email: 'existing-parent@example.invalid',
      passwordHash: 'synthetic-test-only', identityRevision: 3 })
    const loginFor = (account) => Login.create({
      userId: account.id, tokenHash: randomHex(), expiresAt: new Date(Date.now() + 600_000),
    })
    const adminLogin = await loginFor(staff)
    const oldParentLogin = await loginFor(parent)
    const section = await Section.create({
      sessionId: session.id, classId: klass.id, capacity: 20, name: 'Synthetic enrollment', classTeacherId: staff.id,
    })
    const bearer = jwt.sign({ sub: staff.id, sid: adminLogin.id }, process.env.JWT_SECRET, { expiresIn: '10m' })
    const candidate = (label) => Application.create({
      ...applicationBody, email: label + '@example.invalid', sessionId: session.id, tokenHash: digest(randomHex()), status: 'approved',
    })
    const paid = async (application) => {
      const invoice = await Invoice.create({ applicationId: application.id, head: 'Admission', amountPaise: 500,
        dueDate: '2026-12-30', paid: true })
      const payment = await Payment.create({ invoiceId: invoice.id, orderId: 'order_' + invoice.id,
        providerId: 'pay_' + invoice.id, status: 'paid', paidAt: new Date() })
      return { invoice, payment }
    }
    const root = (application) => '/api/v1/admin/applications/' + application.id
    const associate = (application, body) => api.put(root(application) + '/guardian-association').auth(bearer, { type: 'bearer' }).send(body)
    const enroll = (application, body) => api.post(root(application) + '/enroll').auth(bearer, { type: 'bearer' }).send(body)
    const newBody = { mode: 'new', expectedVersion: 0, reason: 'Verified new family from school records' }
    const existingBody = { mode: 'existing', expectedVersion: 0, parentId: parent.id,
      verification: { method: 'school-record', evidenceRef: 'SCH-CASE-17' } }
    const placement = (mode) => ({ sectionId: section.id, rollNo: 'roll-' + mode, studentEmail: 'student-' + mode + '@example.invalid',
      guardianMode: mode, expectedAssociationVersion: 1 })

    const existing = await candidate('returning-family')
    await paid(existing)
    await enroll(existing, placement('existing')).expect(409)
    const originalTransport = process.env.EMAIL_TRANSPORT
    const provisioning = async () => {
      const response = await api.get('/api/v1/admin/applications').query({ id: existing.id, limit: 1 })
        .auth(bearer, { type: 'bearer' }).expect(200)
      return response.body.data[0].enrollmentProvisioning
    }
    try {
      process.env.ACCOUNT_PROVISIONING_MODE = 'legacy'
      assert.equal(await provisioning(), 'legacy')
      await associate(existing, existingBody).expect(409)
      process.env.ACCOUNT_PROVISIONING_MODE = 'invite'
      process.env.EMAIL_TRANSPORT = ''
      assert.equal(await provisioning(), 'unavailable')
      await associate(existing, existingBody).expect(409)
      assert.equal((await Application.findById(existing.id)).guardianAssociationVersion ?? 0, 0)
    } finally {
      process.env.ACCOUNT_PROVISIONING_MODE = 'invite'
      process.env.EMAIL_TRANSPORT = originalTransport
    }
    assert.equal(await provisioning(), 'invite')
    await associate(existing, { ...existingBody, verification: { ...existingBody.verification, evidenceRef: '1234-5678-9012' } }).expect(400)
    const decisions = await Promise.all([associate(existing, existingBody), associate(existing, existingBody)])
    assert.deepEqual(decisions.map(({ status }) => status).sort(), [200, 409])
    const confirmed = decisions.find(({ status }) => status === 200).body.data
    assert.deepEqual(Object.keys(confirmed).sort(), ['mode', 'parentId', 'validUntil', 'verifiedAt', 'version'])
    assert.equal(Date.parse(confirmed.validUntil) - Date.parse(confirmed.verifiedAt), 86_400_000)
    await associate(existing, existingBody).expect(409)
    process.env.ACCOUNT_PROVISIONING_MODE = 'legacy'
    try {
      const before = await ParentLink.countDocuments({ parentId: parent.id })
      const denied = await enroll(existing, placement('existing')).expect(409)
      assert.equal(denied.body.message, 'Account provisioning unavailable for this guardian mode')
      assert.equal((await Application.findById(existing.id)).status, 'approved')
      assert.equal(await ParentLink.countDocuments({ parentId: parent.id }), before)
    } finally {
      process.env.ACCOUNT_PROVISIONING_MODE = 'invite'
    }
    const modern = await enroll(existing, placement('existing')).expect(201)
    const child = await User.findById(modern.body.data.studentId)
    assert.equal(child.activationState, 'pending')
    assert.equal(await EmailOutbox.countDocuments({ userId: child.id, templateKey: 'invite', state: 'queued' }), 1)
    assert.equal(await EmailOutbox.countDocuments({ userId: parent.id }), 0)
    assert.equal((await User.findById(parent.id).select('+passwordHash')).passwordHash, 'synthetic-test-only')
    assert.equal((await User.findById(parent.id)).identityRevision, 3)
    assert.equal((await Login.findById(oldParentLogin.id)).archived, false)
    assert.equal(String((await Application.findById(existing.id)).guardianParentId), parent.id)
    assert.ok(await ParentLink.exists({ parentId: parent.id, studentId: child.id }))

    const fresh = await candidate('new-family')
    await associate(fresh, newBody).expect(200)
    const { invoice, payment } = await paid(fresh)
    const claim = await IdentityClaim.findOne({ emailKey: fresh.email })
    await claim.set({
      state: 'captured', applicationId: fresh.id, invoiceId: invoice.id,
      paymentId: payment.id, associationVersion: 1, reservedAt: new Date(),
    }).save()
    await payment.set({ admissionClaimId: claim.id, admissionAssociationVersion: 1 }).save()
    const count = async () => Promise.all([User, ParentLink, Enrollment, EmailOutbox, Audit].map((model) => model.countDocuments()))
    const before = await count()
    const late = st.mock.method(Enrollment.prototype, 'save', async function () { throw new Error('Synthetic late failure') })
    const interrupted = await enroll(fresh, placement('new'))
    assert.equal(interrupted.status, 500, interrupted.body.message)
    late.mock.restore()
    assert.deepEqual(await count(), before)
    assert.equal((await IdentityClaim.findById(claim.id)).state, 'captured')
    await enroll(fresh, placement('new')).expect(201)
    const newParent = await User.findOne({ email: fresh.email })
    assert.equal(newParent.activationState, 'pending')
    assert.equal(await EmailOutbox.countDocuments({ userId: newParent.id, templateKey: 'invite' }), 1)
    assert.equal((await IdentityClaim.findById(claim.id)).state, 'idle')
    assert.equal((await Payment.findById(payment.id)).status, 'paid')

    process.env.ACCOUNT_PROVISIONING_MODE = 'legacy'
    try {
      const legacy = await candidate('legacy-new-family')
      await paid(legacy)
      await associate(legacy, newBody).expect(200)
      const response = await enroll(legacy, { sectionId: section.id, rollNo: 'roll-legacy',
        studentEmail: 'student-legacy-new@example.invalid',
        studentPassword: 'synthetic-student-pass', parentPassword: 'synthetic-parent-pass' }).expect(201)
      const enrolled = await Application.findById(legacy.id)
      assert.equal(enrolled.status, 'enrolled')
      assert.ok(await ParentLink.exists({ parentId: enrolled.guardianParentId, studentId: response.body.data.studentId }))
      assert.equal(await EmailOutbox.countDocuments({ userId: { $in: [enrolled.guardianParentId, enrolled.studentId] } }), 0)
    } finally {
      process.env.ACCOUNT_PROVISIONING_MODE = 'invite'
    }
  })
})
