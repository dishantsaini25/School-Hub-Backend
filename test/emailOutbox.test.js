import assert from 'node:assert/strict'
import { devNull } from 'node:os'
import test from 'node:test'
import mongoose from 'mongoose'
import { startReplica } from './replica.js'

process.env.DOTENV_CONFIG_PATH = devNull
const { EmailOutbox } = await import('../src/models/emailOutbox.model.js')
const { AccountActionToken } = await import('../src/models/accountActionToken.model.js')
const { enqueueEmail } = await import('../src/services/emailOutbox.service.js')
const { createEmailWorker } = await import('../src/services/emailWorker.service.js')
const { transaction } = await import('../src/config/database.js')
const config = { NODE_ENV: 'test', EMAIL_TRANSPORT: 'mock', PORTAL: 'http://localhost:5173',
  EMAIL_ACTIVE_KEY_ID: 'test', EMAIL_OUTBOX_KEYS: JSON.stringify({ test: '1'.repeat(64) }) }

test('outbox abort, lease contention, retries and explicit payload expiry', { timeout: 45000 }, async (t) => {
  const uri = await startReplica(t)
  if (!uri) return
  assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:\d+\/schoolhub_test\?replicaSet=test$/)
  await mongoose.connect(uri)
  await EmailOutbox.init()
  const enqueue = (eventKey, expiresAt) => enqueueEmail({
    eventKey, templateKey: 'password-changed', recipient: 'synthetic@example.test', expiresAt,
  }, config)
  await assert.rejects(transaction(async () => {
    await enqueue('rollback')
    throw new Error('rollback')
  }), /rollback/)
  assert.equal(await EmailOutbox.countDocuments(), 0)

  let transactionAttempts = 0
  await transaction(async () => {
    await enqueue('accepted')
    await enqueue('expired', new Date(0))
    if (++transactionAttempts === 1) {
      const retry = new mongoose.mongo.MongoServerError({ message: 'Synthetic write conflict', code: 112 })
      retry.addErrorLabel('TransientTransactionError')
      throw retry
    }
  })
  assert.equal(transactionAttempts, 2)
  assert.equal(await EmailOutbox.countDocuments(), 2)
  let calls = 0
  const transport = { async sendEmail() {
    calls++
    return { kind: 'accepted', providerMessageId: 'synthetic-1' }
  } }
  await Promise.all([createEmailWorker({ config, transport }).drain(), createEmailWorker({ config, transport }).drain()])
  assert.equal(calls, 1)
  const expired = await EmailOutbox.findOne({ eventKey: 'expired' }).select('+payload')
  assert.equal(expired.state, 'cancelled')
  assert.equal(expired.payload, undefined)
  assert.ok(expired.purgeAt > new Date())
  const delivered = await EmailOutbox.findOne({ eventKey: 'accepted' }).select('+payload')
  assert.equal(delivered.state, 'accepted')
  assert.equal(delivered.payload, undefined)

  await enqueue('retry-then-ambiguous')
  let time = Date.now()
  let attempts = 0
  const retrying = createEmailWorker({ config, clock: () => time, transport: { async sendEmail() {
    return ++attempts === 1 ? { kind: 'retryable', code: 'provider-quota' } : { kind: 'ambiguous', code: 'timeout' }
  } } })
  assert.equal(await retrying.drain(), 1)
  assert.equal(await retrying.drain(), 0)
  time += 30_001
  assert.equal(await retrying.drain(), 1)
  const ambiguous = await EmailOutbox.findOne({ eventKey: 'retry-then-ambiguous' }).select('+payload')
  assert.equal(ambiguous.state, 'ambiguous')
  assert.equal(ambiguous.payload, undefined)
  assert.equal(await retrying.drain(), 0)

  const proof = await AccountActionToken.create({
    userId: new mongoose.Types.ObjectId(), purpose: 'email-change', destinationEmail: 'synthetic@example.test',
    identityRevision: 0, tokenHash: 'test-revoked-digest', state: 'revoked', revokedAt: new Date(),
    expiresAt: new Date(Date.now() + 60_000), purgeAt: new Date(Date.now() + 120_000),
  })
  const { outboxId } = await transaction(() => enqueueEmail({
    eventKey: 'obsolete-proof', templateKey: 'email-change', recipient: 'synthetic@example.test',
    userId: proof.userId, actionTokenId: proof.id, token: 'b'.repeat(64), expiresAt: proof.expiresAt,
  }, config))
  const processed = await createEmailWorker({ config, transport }).drain()
  assert.equal(processed, 1)
  assert.equal(calls, 1)
  const obsolete = await EmailOutbox.findById(outboxId).select('+payload')
  assert.equal(obsolete.state, 'cancelled')
  assert.equal(obsolete.failureCode, 'proof-unavailable')
  assert.equal(obsolete.payload, undefined)
})
