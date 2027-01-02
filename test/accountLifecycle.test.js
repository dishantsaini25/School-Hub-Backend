import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { devNull } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import bcrypt from 'bcryptjs'
import mongoose from 'mongoose'
import request from 'supertest'
import { startReplica } from './replica.js'

const random = () => randomBytes(32).toString('hex')
Object.assign(process.env, {
  DOTENV_CONFIG_PATH: devNull, NODE_ENV: 'test', MONGODB_URI: '', JWT_SECRET: random(),
  AUTH_RATE_KEY: random(), ACCOUNT_PROVISIONING_MODE: 'invite', EMAIL_TRANSPORT: 'mock',
  EMAIL_ACTIVE_KEY_ID: 'test', EMAIL_OUTBOX_KEYS: JSON.stringify({ test: random() }),
  PORTAL: 'http://localhost:5173', SITE: 'http://localhost:3000', RAZORPAY_KEY_ID: '',
})
const { app } = await import('../src/app.js')
const { User, AccountActionToken, EmailOutbox, Login, Audit, ParentLink, IdentityClaim } = await import('../src/models/index.js')
const { decryptEmailPayload } = await import('../src/utils/emailPayload.util.js')
const { digest } = await import('../src/utils/crypto.util.js')
const { takeAuthQuota } = await import('../src/services/authRateLimit.service.js')
const api = request(app)
const password = 'Synthetic-password-2027'
const replacement = 'Synthetic-password-replaced'
const auth = '/api/v1/auth'
const admin = '/api/v1/admin/users'
const post = (operation, body, bearer) => {
  const call = api.post(auth + '/' + operation).set('X-Portal', '1').send(body)
  return bearer ? call.auth(bearer, { type: 'bearer' }) : call
}
const profile = (bearer) => api.get(auth + '/me').auth(bearer, { type: 'bearer' })
const cookie = (response) => response.headers['set-cookie'][0].split(';')[0]
const refresh = (value) => post('refresh', {}).set('Cookie', value)
const signIn = async (user) => (await post('login', { email: user.email, password }).expect(200)).body.data.accessToken
const changeOwn = (bearer) => api.patch(auth + '/password').auth(bearer, { type: 'bearer' })
  .send({ currentPassword: password, newPassword: replacement })

function assertLifecycle(account, expected) {
  assert.deepEqual({ activationState: account.activationState, emailVerified: account.emailVerified }, expected)
  for (const key of ['passwordHash', 'activatedAt', 'emailVerifiedAt', 'pendingEmail', 'identityRevision', 'tokenHash', '__v']) {
    assert.ok(!Object.hasOwn(account, key), 'account response exposes ' + key)
  }
}

async function proofFor(userId, purpose) {
  const row = await AccountActionToken.findOne({ userId, purpose, state: 'issued' }).select('+tokenHash')
  assert.ok(row)
  const job = await EmailOutbox.findOne({ actionTokenId: row.id }).select('+payload')
  const { token } = decryptEmailPayload(job, job.payload, process.env)
  assert.equal(row.tokenHash, digest(token))
  assert.ok(!JSON.stringify(job).includes(token))
  return { row, token }
}

test('verified and Admin-assisted recovery leave exhausted login budgets intact', { timeout: 60000 }, async t => {
  const uri = await startReplica(t)
  if (!uri) return
  assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:\d+\/schoolhub_test\?replicaSet=test$/)
  await mongoose.connect(uri)
  for (const model of [User, AccountActionToken, EmailOutbox, Login, Audit]) await model.init()
  const gatewayKey = random()
  process.env.PORTAL_PROXY_REQUIRED = '1'
  process.env.PORTAL_PROXY_SECRET = gatewayKey
  t.after(() => {
    delete process.env.PORTAL_PROXY_REQUIRED
    delete process.env.PORTAL_PROXY_SECRET
  })
  const schoolNetwork = '192.0.2.50'
  const independentNetwork = '198.51.100.50'
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const gateway = (request, network = schoolNetwork) => request
    .set('Origin', process.env.PORTAL).set('X-SchoolHub-Proxy-Secret', gatewayKey)
    .set('X-SchoolHub-Client-IP', network)
  const action = (operation, body, network) => gateway(post(operation, body), network)
  const signInFrom = (user, password, network) => action('login', { email: user.email, password }, network)
  const passwordHash = await bcrypt.hash(password, 4)
  const createUser = (label, role, verified = false) => User.create({
    role, name: label, email: label + '@example.test', passwordHash, emailVerifiedAt: verified ? new Date() : undefined,
  })
  const verified = await createUser('verified-recovery', 'teacher', true)
  const legacy = await createUser('legacy-recovery', 'teacher')
  const operator = await createUser('operator-recovery', 'admin')
  const sessions = []
  for (const user of [verified, legacy, operator]) sessions.push(await signInFrom(user, password).expect(200))
  const staff = sessions[2].body.data.accessToken
  // Fill only the disposable replica's current anonymous buckets.
  for (const user of [verified, legacy]) {
    for (let n = 1; n < 10; n++) assert.ok(await takeAuthQuota('login-email', user.email, 10, 900_000))
  }
  for (let n = 3; n < 15; n++) assert.ok(await takeAuthQuota('login-network', schoolNetwork, 15, 60_000))
  await signInFrom(verified, password).expect(429)
  await signInFrom(verified, password, independentNetwork).expect(401)

  await action('forgot-password', { email: legacy.email }).expect(200)
  assert.equal(await AccountActionToken.countDocuments({ userId: legacy.id }), 0)
  await action('forgot-password', { email: verified.email }).expect(200)
  const expired = await proofFor(verified.id, 'password-reset')
  await AccountActionToken.updateOne({ _id: expired.row.id }, { expiresAt: new Date(0) })
  const reset = token => action('reset-password', { token, newPassword: replacement })
  await reset(expired.token).expect(400)
  await reset(random()).expect(400)
  await action('forgot-password', { email: verified.email }).expect(200)
  const proof = await proofFor(verified.id, 'password-reset')
  const result = await reset(proof.token).expect(200)
  assert.equal(result.headers['set-cookie'], undefined)
  await reset(proof.token).expect(400)

  const staffReset = bearer => {
    const call = api.patch(admin + '/' + legacy.id + '/password')
      .send({ newPassword: replacement, reason: 'Synthetic recovery' })
    return bearer ? call.auth(bearer, { type: 'bearer' }) : call
  }
  await staffReset().expect(401)
  await staffReset(sessions[1].body.data.accessToken).expect(403)
  await staffReset(staff).expect(200)
  assert.equal((await User.findById(legacy.id)).emailVerifiedAt, undefined)
  for (const [index, user] of [verified, legacy].entries()) {
    await signInFrom(user, replacement, independentNetwork).expect(401)
    await gateway(profile(sessions[index].body.data.accessToken)).expect(401)
  }
  await signInFrom(verified, replacement).expect(429)

  // Advance to the next fixed window. Recovery does not alter the current counters.
  now = (Math.floor(now / 900_000) + 1) * 900_000 + 1000
  for (const user of [verified, legacy]) {
    await signInFrom(user, password, independentNetwork).expect(401)
    await signInFrom(user, replacement, independentNetwork).expect(200)
  }
})

test('invitation, mailbox proof, password reset and account revocation on the isolated replica', { timeout: 90000 }, async (t) => {
  const uri = await startReplica(t)
  if (!uri) return
  assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:\d+\/schoolhub_test\?replicaSet=test$/)
  await mongoose.connect(uri)
  for (const model of [User, AccountActionToken, EmailOutbox, Login, Audit]) await model.init()
  const hash = await bcrypt.hash(password, 4)
  const operator = await User.create({ role: 'admin', name: 'Synthetic Staff', email: 'operator@example.test', passwordHash: hash })
  const legacy = await User.create({ role: 'teacher', name: 'Synthetic Teacher', email: 'legacy@example.test', passwordHash: hash })
  const endpoint = admin + '/invitations'
  const invitation = { role: 'student', name: 'Synthetic Student', email: 'invitee@example.test' }
  const operatorToken = (await post('login', { email: operator.email, password }).expect(200)).body.data.accessToken
  const legacyLogin = await post('login', { email: legacy.email, password }).expect(200)
  const legacyToken = legacyLogin.body.data.accessToken
  assertLifecycle(legacyLogin.body.data.user, { activationState: 'active', emailVerified: false })
  assertLifecycle((await profile(legacyToken).expect(200)).body.data, { activationState: 'active', emailVerified: false })

  await api.post(endpoint).send(invitation).expect(401)
  await api.post(endpoint).auth(legacyToken, { type: 'bearer' }).send(invitation).expect(403)
  const issued = await api.post(endpoint).auth(operatorToken, { type: 'bearer' }).send(invitation).expect(201)
  const { userId, activationState } = issued.body.data
  assert.equal(activationState, 'pending')
  const adminBearer = { type: 'bearer' }
  const account = await api.get(admin + '/' + userId).auth(operatorToken, adminBearer).expect(200)
  assertLifecycle(account.body.data, { activationState: 'pending', emailVerified: false })
  const students = await api.get('/api/v1/admin/students').auth(operatorToken, adminBearer).expect(200)
  assertLifecycle(students.body.data.find(({ _id }) => _id === userId), { activationState: 'pending', emailVerified: false })
  await post('login', { email: invitation.email, password }).expect(401)
  const invitedParent = await api.post(endpoint).auth(operatorToken, { type: 'bearer' })
    .send({ ...invitation, role: 'parent', email: 'guardian@example.test' }).expect(201)
  await api.post('/api/v1/admin/parent-links').auth(operatorToken, { type: 'bearer' })
    .send({ parentId: invitedParent.body.data.userId, studentId: userId, relation: 'guardian' }).expect(201)
  const first = await proofFor(userId, 'invite')
  await api.get(auth + '/accept-invitation').expect(404)
  await AccountActionToken.collection.updateOne({ _id: first.row._id }, {
    $set: { expiresAt: new Date(0), createdAt: new Date(0) },
  })
  await post('accept-invitation', { token: first.token, newPassword: password }).expect(400)
  const resend = () => api.post(admin + '/' + userId + '/invitations/resend')
    .auth(operatorToken, { type: 'bearer' }).send({})
  const competingResends = await Promise.all([resend(), resend()])
  assert.deepEqual(competingResends.map(({ status }) => status).sort(), [200, 429])
  assert.equal((await AccountActionToken.findById(first.row.id)).state, 'revoked')
  const next = await proofFor(userId, 'invite')
  assert.notEqual(next.token, first.token)
  await post('reset-password', { token: next.token, newPassword: password }).expect(400)
  await post('accept-invitation', { token: next.token, newPassword: 'weak' }).expect(400)
  const activate = () => post('accept-invitation', { token: next.token, newPassword: password })
  const activations = await Promise.all([activate(), activate()])
  assert.deepEqual(activations.map(({ status }) => status).sort(), [200, 400])
  assert.ok(activations.every((response) => !response.headers['set-cookie']))
  assert.equal(await Audit.countDocuments({ action: 'POST /auth/accept-invitation', actorId: userId }), 1)

  const accepted = await post('forgot-password', { email: invitation.email }).expect(200)
  for (const email of [legacy.email, 'unknown@example.test']) {
    const response = await post('forgot-password', { email }).expect(200)
    assert.deepEqual(response.body, accepted.body)
  }
  assert.equal(await AccountActionToken.countDocuments({ userId: legacy.id, purpose: 'password-reset' }), 0)
  const reset = await proofFor(userId, 'password-reset')
  const session = await post('login', { email: invitation.email, password }).expect(200)
  assertLifecycle(session.body.data.user, { activationState: 'active', emailVerified: true })
  const link = await ParentLink.findOne({ studentId: userId }).populate('studentId', 'name')
  assert.deepEqual(JSON.parse(JSON.stringify(link)).studentId, { _id: userId, name: invitation.name })
  const rotated = refresh(cookie(session))
  const attempt = () => post('reset-password', { token: reset.token, newPassword: replacement })
  const results = await Promise.all([attempt(), attempt(), rotated])
  assert.deepEqual(results.slice(0, 2).map(({ status }) => status).sort(), [200, 400])
  await profile(session.body.data.accessToken).expect(401)
  if (results[2].status === 200) {
    await profile(results[2].body.data.accessToken).expect(401)
    await refresh(cookie(results[2])).expect(401)
  } else assert.equal(results[2].status, 401)
  assert.equal(await Login.countDocuments({ userId, archived: false }), 0)
  await post('login', { email: invitation.email, password }).expect(401)
  await post('login', { email: invitation.email, password: replacement }).expect(200)

  await post('email-change', { newEmail: 'new@example.test', currentPassword: password }, legacyToken).expect(409)
  await post('email-change', { newEmail: legacy.email, currentPassword: password }, legacyToken).expect(200)
  const verify = await proofFor(legacy.id, 'email-change')
  await post('confirm-email-change', { token: verify.token }).expect(200)
  await profile(legacyToken).expect(200)
  await post('email-change', { newEmail: 'new@example.test', currentPassword: password }, legacyToken).expect(200)
  const change = await proofFor(legacy.id, 'email-change')
  await post('confirm-email-change', { token: change.token }).expect(200)
  await profile(legacyToken).expect(401)
  const newSession = await post('login', { email: 'new@example.test', password }).expect(200)
  const renewed = await refresh(cookie(newSession)).expect(200)
  assertLifecycle(renewed.body.data.user, { activationState: 'active', emailVerified: true })

  const pending = await api.post(endpoint).auth(operatorToken, { type: 'bearer' })
    .send({ ...invitation, email: 'pending@example.test' }).expect(201)
  const pendingId = pending.body.data.userId
  const pendingToken = await proofFor(pendingId, 'invite')
  await api.delete(admin + '/' + pendingId).auth(operatorToken, { type: 'bearer' }).send({ reason: 'Test archive' }).expect(200)
  await post('accept-invitation', { token: pendingToken.token, newPassword: password }).expect(400)
  const restored = await api.post(admin + '/' + pendingId + '/restore').auth(operatorToken, { type: 'bearer' })
    .send({ reason: 'Test restore' }).expect(200)
  assert.equal(restored.body.data.activationState, 'pending')
  await post('login', { email: 'pending@example.test', password }).expect(401)
})

test('password replacement invalidates pending mailbox changes as one transaction', { timeout: 90000 }, async (t) => {
  const uri = await startReplica(t)
  if (!uri) return
  assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:\d+\/schoolhub_test\?replicaSet=test$/)
  await mongoose.connect(uri)
  for (const model of [User, AccountActionToken, EmailOutbox, Login, Audit]) await model.init()
  const passwordHash = await bcrypt.hash(password, 4)
  const createUser = (name, role = 'teacher') => User.create({
    role, name, email: name + '@example.test', passwordHash, emailVerifiedAt: new Date(),
  })
  const operator = await signIn(await createUser('operator', 'admin'))
  const staffReset = (user) => api.patch(admin + '/' + user.id + '/password')
    .auth(operator, { type: 'bearer' }).send({ newPassword: replacement, reason: 'Synthetic recovery' })
  const pendingChange = async (label) => {
    const user = await createUser(label)
    const bearer = await signIn(user)
    const newEmail = label + '@destination.example.test'
    await post('email-change', { newEmail, currentPassword: password }, bearer).expect(200)
    return { user, bearer, newEmail, ...await proofFor(user.id, 'email-change') }
  }
  const confirm = (token) => post('confirm-email-change', { token })

  await t.test('held admission claims preserve password recovery and address departure but protect a reserved destination', async () => {
    const parent = await createUser('claimparent', 'parent')
    const held = await IdentityClaim.create({ emailKey: parent.email, state: 'dispatching', guardianParentId: parent.id })
    await post('forgot-password', { email: parent.email }).expect(200)
    const reset = await proofFor(parent.id, 'password-reset')
    await post('reset-password', { token: reset.token, newPassword: replacement }).expect(200)
    const active = (await post('login', { email: parent.email, password: replacement }).expect(200)).body.data.accessToken

    const reserved = 'claim-reserved@example.test'
    await IdentityClaim.create({ emailKey: reserved, state: 'order-created' })
    await post('email-change', { newEmail: reserved, currentPassword: replacement }, active).expect(200)
    const blocked = await proofFor(parent.id, 'email-change')
    await confirm(blocked.token).expect(400)
    assert.equal((await AccountActionToken.findById(blocked.row.id)).state, 'issued')
    assert.equal((await User.findById(parent.id)).email, parent.email)

    const next = 'claim-departure@example.test'
    await post('email-change', { newEmail: next, currentPassword: replacement }, active).expect(200)
    const permitted = await proofFor(parent.id, 'email-change')
    await confirm(permitted.token).expect(200)
    assert.equal((await User.findById(parent.id)).email, next)
    assert.equal((await IdentityClaim.findById(held.id)).state, 'dispatching')
    await profile(active).expect(401)
  })

  for (const flow of ['public reset', 'signed-in change', 'staff reset']) {
    await t.test(flow + ' revokes the previous mailbox proof', async () => {
      const { user, bearer, row, token } = await pendingChange(flow.replaceAll(' ', '-'))
      if (flow === 'public reset') {
        await post('forgot-password', { email: user.email }).expect(200)
        const reset = await proofFor(user.id, 'password-reset')
        await post('reset-password', { token: reset.token, newPassword: replacement }).expect(200)
      } else if (flow === 'signed-in change') {
        await changeOwn(bearer).expect(200)
      } else {
        await staffReset(user).expect(200)
      }
      await confirm(token).expect(400)
      await profile(bearer).expect(401)
      const saved = await User.findById(user.id).select('+pendingEmail')
      assert.equal(saved.email, user.email)
      assert.equal(saved.pendingEmail, undefined)
      assert.equal((await AccountActionToken.findById(row.id)).state, 'revoked')
    })
  }

  await t.test('mailbox confirmation and staff password replacement serialize', async () => {
    const { user, bearer, newEmail, row, token } = await pendingChange('overlap')
    const [confirmation, reset] = await Promise.all([confirm(token), staffReset(user)])
    assert.equal(reset.status, 200)
    assert.ok([200, 400].includes(confirmation.status))
    const saved = await User.findById(user.id).select('+passwordHash +pendingEmail')
    assert.equal(saved.pendingEmail, undefined)
    assert.equal(saved.email, confirmation.status === 200 ? newEmail : user.email)
    assert.equal((await AccountActionToken.findById(row.id)).state, confirmation.status === 200 ? 'consumed' : 'revoked')
    assert.equal(await bcrypt.compare(replacement, saved.passwordHash), true)
    await confirm(token).expect(400)
    await profile(bearer).expect(401)
  })

  await t.test('audit failure rolls back password, pending proof, notice and revocations', async (st) => {
    const { user, bearer, newEmail, row, token } = await pendingChange('rollback')
    const create = Audit.create
    const audit = st.mock.method(Audit, 'create', function (entry) {
      if (entry.action === 'PATCH /auth/password') throw new Error('Synthetic audit fault')
      return create.call(this, entry)
    })
    const jobs = await EmailOutbox.countDocuments({ userId: user.id })
    const result = await changeOwn(bearer).expect(500)
    audit.mock.restore()
    assert.equal(result.headers['set-cookie'], undefined)
    assert.equal(await EmailOutbox.countDocuments({ userId: user.id }), jobs)
    await profile(bearer).expect(200)
    const saved = await User.findById(user.id).select('+passwordHash +pendingEmail')
    assert.equal(saved.passwordHash, passwordHash)
    assert.equal(saved.pendingEmail.email, newEmail)
    assert.equal((await AccountActionToken.findById(row.id)).state, 'issued')
    await confirm(token).expect(200)
    assert.equal((await User.findById(user.id)).email, newEmail)
  })
})

test('recovery distinguishes scoped issuance conflicts from shared transaction failures', { timeout: 90000 }, async (t) => {
  const uri = await startReplica(t)
  if (!uri) return
  assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:\d+\/schoolhub_test\?replicaSet=test$/)
  await mongoose.connect(uri)
  for (const model of [User, AccountActionToken, EmailOutbox, Login, Audit]) await model.init()
  const passwordHash = await bcrypt.hash(password, 4)
  const createUser = (label, verified = true) => User.create({
    role: 'teacher', name: label, email: label + '@example.test', passwordHash,
    emailVerifiedAt: verified ? new Date() : undefined,
  })
  const requestRecovery = async (email, status = 200) => {
    const start = Date.now()
    const { body } = await post('forgot-password', { email }).expect(status)
    assert.ok(Date.now() - start >= 250, 'Branch should receive the common delay floor')
    return body
  }
  const unknown = await requestRecovery('unknown@example.test')
  const unverified = await createUser('unverified', false)
  const eligible = await createUser('eligible')
  assert.deepEqual(unknown, { success: true, message: 'OK', data: { accepted: true } })
  assert.deepEqual(await requestRecovery(unverified.email), unknown)
  assert.deepEqual(await requestRecovery(eligible.email), unknown)
  assert.equal(await AccountActionToken.countDocuments({ userId: unverified.id }), 0)
  assert.equal(await AccountActionToken.countDocuments({ userId: eligible.id, state: 'issued' }), 1)
  assert.equal(await EmailOutbox.countDocuments({ userId: eligible.id }), 1)

  const { ClientSession, MongoNetworkError, MongoServerError } = mongoose.mongo
  const internal = { success: false, code: 'INTERNAL', message: 'INTERNAL', fieldErrors: {} }
  const assertRecoveryRows = async (user, count = 0) => {
    assert.equal(await AccountActionToken.countDocuments({ userId: user.id }), count)
    assert.equal(await EmailOutbox.countDocuments({ userId: user.id }), count)
    assert.equal(await Audit.countDocuments({ target: user.id }), count)
  }
  t.beforeEach(() => { process.env.AUTH_RATE_KEY = random() })
  for (const [label, model, uniqueKey] of [
    ['token', AccountActionToken, ({ userId, purpose }) => ({ userId, purpose })],
    ['outbox', EmailOutbox, ({ eventKey }) => ({ eventKey })],
  ]) await t.test(label + ' failure rolls back and acknowledges', async (st) => {
    const user = await createUser('fault-' + label)
    const fault = st.mock.method(model, 'create', async (record) => {
      await delay(25)
      const keyValue = uniqueKey(record)
      const keyPattern = Object.fromEntries(Object.keys(keyValue).map((field) => [field, 1]))
      throw new MongoServerError({ code: 11000, keyPattern, keyValue, message: 'Synthetic detail ' + user.email })
    })
    const log = st.mock.method(console, 'error', () => {})
    assert.deepEqual(await requestRecovery(user.email), unknown)
    assert.equal(fault.mock.callCount(), 1)
    assert.deepEqual(log.mock.calls.map(({ arguments: args }) => args), [['Account recovery issuance conflict', label]])
    await assertRecoveryRows(user)
  })

  async function sharedFailure(st, label, { committed = false } = {}) {
    const verified = await createUser(label)
    const log = st.mock.method(console, 'error', () => {})
    for (const user of [verified, unverified]) {
      assert.deepEqual(await requestRecovery(user.email, 500), internal)
      await assertRecoveryRows(user, user === verified && committed ? 1 : 0)
    }
    assert.deepEqual(log.mock.calls.map(({ arguments: args }) => args.slice(0, 2)),
      [['POST', '/auth/forgot-password'], ['POST', '/auth/forgot-password']])
  }

  function failTransactionWork(st, afterWork) {
    const withTransaction = ClientSession.prototype.withTransaction
    return st.mock.method(ClientSession.prototype, 'withTransaction', function (work, ...options) {
      return withTransaction.call(this, async (session) => {
        await work(session)
        assert.ok(session.inTransaction())
        afterWork(session)
      }, ...options)
    })
  }

  function transactionClock(st) {
    const now = globalThis.performance.now.bind(globalThis.performance)
    let offset = 0
    st.mock.method(globalThis.performance, 'now', () => now() + offset)
    // Advance the driver's monotonic deadline without altering the endpoint's wall-clock delay.
    return () => { offset += 121_000 }
  }

  await t.test('shared account lookup outage remains an infrastructure error', async (st) => {
    const lookup = st.mock.method(User.collection, 'findOne', (_filter, { session }) => {
      assert.ok(session.inTransaction())
      throw new MongoNetworkError('Synthetic shared lookup failure')
    })
    await sharedFailure(st, 'lookup')
    assert.equal(lookup.mock.callCount(), 2)
  })

  await t.test('shared transaction execution failure rolls back either eligibility path', async (st) => {
    const fault = failTransactionWork(st, () => { throw new MongoNetworkError('Synthetic execution failure') })
    await sharedFailure(st, 'execution')
    assert.equal(fault.mock.callCount(), 2)
  })

  await t.test('shared commit failure after either lookup uses the same error envelope', async (st) => {
    const commit = st.mock.method(ClientSession.prototype, 'commitTransaction', async function () {
      assert.ok(this.inTransaction())
      await this.abortTransaction()
      throw new MongoServerError({ code: 251, message: 'Synthetic shared commit failure' })
    })
    await sharedFailure(st, 'commit')
    assert.equal(commit.mock.callCount(), 2)
  })

  await t.test('exhausting transient retries propagates through the real transaction boundary', async (st) => {
    const expire = transactionClock(st)
    const attempts = new WeakMap()
    let total = 0
    failTransactionWork(st, (session) => {
      total++
      if (attempts.has(session)) expire()
      attempts.set(session, true)
      const error = new MongoServerError({ code: 112, message: 'Synthetic transient conflict' })
      error.addErrorLabel('TransientTransactionError')
      throw error
    })
    await sharedFailure(st, 'transient')
    assert.equal(total, 4)
  })

  await t.test('unknown commit outcome retries only commit and reports a shared failure', async (st) => {
    const expire = transactionClock(st)
    const commitTransaction = ClientSession.prototype.commitTransaction
    const attempts = new WeakMap()
    const commit = st.mock.method(ClientSession.prototype, 'commitTransaction', async function () {
      if (attempts.has(this)) expire()
      else await commitTransaction.call(this)
      attempts.set(this, true)
      const error = new MongoNetworkError('Synthetic lost commit acknowledgement')
      error.addErrorLabel('UnknownTransactionCommitResult')
      throw error
    })
    await sharedFailure(st, 'unknown-commit', { committed: true })
    assert.equal(commit.mock.callCount(), 4)
  })

  await t.test('an outbox network failure is still infrastructure failure inside issuance', async (st) => {
    const user = await createUser('outbox-unavailable')
    const log = st.mock.method(console, 'error', () => {})
    st.mock.method(EmailOutbox, 'create', () => { throw new MongoNetworkError('Synthetic outbox outage') })
    assert.deepEqual(await requestRecovery(user.email, 500), internal)
    await assertRecoveryRows(user)
    assert.deepEqual(log.mock.calls[0].arguments, ['POST', '/auth/forgot-password', 'MongoNetworkError'])
  })
})
