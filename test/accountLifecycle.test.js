import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { devNull } from 'node:os'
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
const { User, AccountActionToken, EmailOutbox, Login, Audit } = await import('../src/models/index.js')
const { decryptEmailPayload } = await import('../src/utils/emailPayload.util.js')
const { digest } = await import('../src/utils/crypto.util.js')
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

async function proofFor(userId, purpose) {
  const row = await AccountActionToken.findOne({ userId, purpose, state: 'issued' }).select('+tokenHash')
  assert.ok(row)
  const job = await EmailOutbox.findOne({ actionTokenId: row.id }).select('+payload')
  const { token } = decryptEmailPayload(job, job.payload, process.env)
  assert.equal(row.tokenHash, digest(token))
  assert.ok(!JSON.stringify(job).includes(token))
  return { row, token }
}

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
  const legacyToken = (await post('login', { email: legacy.email, password }).expect(200)).body.data.accessToken

  await api.post(endpoint).send(invitation).expect(401)
  await api.post(endpoint).auth(legacyToken, { type: 'bearer' }).send(invitation).expect(403)
  const issued = await api.post(endpoint).auth(operatorToken, { type: 'bearer' }).send(invitation).expect(201)
  const { userId, activationState } = issued.body.data
  assert.equal(activationState, 'pending')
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
  await post('login', { email: 'new@example.test', password }).expect(200)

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
