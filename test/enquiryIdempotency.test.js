import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { devNull } from 'node:os'
import test from 'node:test'
import mongoose from 'mongoose'
import request from 'supertest'
import { startReplica } from './replica.js'

const random = () => randomBytes(32).toString('hex')
Object.assign(process.env, { DOTENV_CONFIG_PATH: devNull, NODE_ENV: 'test', JWT_SECRET: random(),
  PORTAL: 'http://localhost:5173', SITE: 'http://localhost:3000', ENQUIRY_IDEMPOTENCY_REQUIRED: '1' })
const { app } = await import('../src/app.js')
const { Enquiry, Audit } = await import('../src/models/index.js')
const { digest } = await import('../src/utils/crypto.util.js')
const api = request(app)
const path = '/api/v1/public/enquiries'

test('Enquiry creation and replay share a ticket with proof-gated read-only recovery', { timeout: 45000 }, async (t) => {
  const uri = await startReplica(t)
  if (!uri) return
  assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:\d+\/schoolhub_test\?replicaSet=test$/)
  await mongoose.connect(uri)
  await Enquiry.init()
  await Audit.init()
  const key = random()
  const token = random()
  const proof = (call, other = token) => call.set('Idempotency-Key', key).set('X-Enquiry-Token', other)
  const body = { name: 'Synthetic Enquiry', email: 'visitor@example.test', message: 'Please send information.' }
  await proof(api.get(path + '/recovery')).expect(404)
  await api.post(path).send(body).expect(400)
  const responses = await Promise.all([proof(api.post(path)).send(body), proof(api.post(path)).send(body)])
  assert.deepEqual(responses.map(({ status }) => status).sort(), [200, 201])
  const [first, second] = responses
  assert.deepEqual(first.body, second.body)
  assert.deepEqual(Object.keys(first.body.data), ['ticketId'])
  await proof(api.post(path)).send({ ...body, message: 'Unrelated request' }).expect(409)
  await proof(api.get(path + '/recovery'), random()).expect(404)
  const receipt = await proof(api.get(path + '/recovery')).expect(200)
  assert.deepEqual(receipt.body, first.body)
  assert.equal(await Enquiry.countDocuments(), 1)
  assert.equal(await Audit.countDocuments({ action: 'POST /public/enquiries' }), 1)
  const saved = await Enquiry.findById(receipt.body.data.ticketId).select('+submissionKeyHash +recoveryTokenHash')
  assert.notEqual(saved.submissionKeyHash, key)
  assert.notEqual(saved.recoveryTokenHash, token)
  assert.ok(!Object.hasOwn(saved.toJSON(), 'recoveryTokenHash'))

  const collisionKey = random()
  const collisionId = digest('schoolhub/enquiry/key/' + collisionKey).slice(0, 24)
  const legacyRow = await Enquiry.create({ _id: collisionId, ...body, message: 'Original legacy enquiry' })
  const collision = (call) => call.set('Idempotency-Key', collisionKey).set('X-Enquiry-Token', random())
  for (const response of [
    await collision(api.get(path + '/recovery')).expect(404),
    await collision(api.post(path)).send(body).expect(404),
  ]) assert.ok(!JSON.stringify(response.body).includes(collisionId))
  assert.equal((await Enquiry.findById(collisionId)).message, legacyRow.message)
  assert.equal(await Enquiry.countDocuments(), 2)
  assert.equal(await Audit.countDocuments({ action: 'POST /public/enquiries' }), 1)
})
