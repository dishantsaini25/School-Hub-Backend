import assert from 'node:assert/strict'
import { devNull } from 'node:os'
import test from 'node:test'
import mongoose from 'mongoose'
import { startReplica } from './replica.js'
import * as models from '../src/models/index.js'
import { enforceIndexes, requiredIndexes } from '../src/config/indexPolicy.js'

process.env.DOTENV_CONFIG_PATH = devNull
const { databasePolicy, ensureTransactionTopology, connectVerifiedTarget, validateStartupConfiguration } =
  await import('../src/config/database.js')
const manifest = requiredIndexes(models)

test('startup policy refuses production auto-creation, out-of-scope names and nonloopback initialization', () => {
  assert.throws(() => databasePolicy('mongodb://127.0.0.1/demo', 'local-init', 'demo', true))
  assert.throws(() => databasePolicy('mongodb://127.0.0.1/demo', 'verify', 'other', false))
  assert.throws(() => databasePolicy('mongodb://example.test/demo', 'local-init', 'demo', false))
  assert.throws(() => databasePolicy('mongodb://127.0.0.1/admin', 'verify', 'admin', false))
  assert.equal(databasePolicy('mongodb://127.0.0.1/demo', 'verify', 'demo', false).create, false)
  assert.deepEqual(manifest.find(({ collection }) => collection === models.Enquiry.collection.name).indexes, [])
  const conversationIndexes = manifest.find(({ collection }) => collection === models.Conversation.collection.name).indexes
  assert.deepEqual(conversationIndexes.map(({ name, key }) => [name, key]), [
    ['studentId_1_teacherId_1_otherId_1', { studentId: 1, teacherId: 1, otherId: 1 }],
    ['conversation_teacher_cursor', { teacherId: 1, createdAt: -1, _id: -1 }],
    ['conversation_participant_cursor', { otherId: 1, createdAt: -1, _id: -1 }],
    ['conversation_child_cursor', { otherId: 1, studentId: 1, createdAt: -1, _id: -1 }],
  ])
  assert.equal(conversationIndexes.filter(({ unique }) => unique).length, 1)
  assert.ok(conversationIndexes.every(({ partialFilterExpression }) => partialFilterExpression.archived === false))
  assert.deepEqual(manifest.find(({ collection }) => collection === models.EmailOutbox.collection.name)
    .indexes.filter(index => index.expireAfterSeconds !== undefined).map(index => index.key), [{ purgeAt: 1 }])
})

test('startup validates local invitation prerequisites without contacting a provider', () => {
  const legacy = { NODE_ENV: 'test', SITE: 'http://localhost:3000', PORTAL: 'http://localhost:5173',
    JWT_SECRET: 'j'.repeat(48), MONGODB_URI: 'mongodb://127.0.0.1:1/schoolhub_test', EMAIL_TRANSPORT: 'off' }
  const mock = { ...legacy, ACCOUNT_PROVISIONING_MODE: 'invite', EMAIL_TRANSPORT: 'mock',
    AUTH_RATE_KEY: 'r'.repeat(32), EMAIL_ACTIVE_KEY_ID: 'test', EMAIL_OUTBOX_KEYS: JSON.stringify({ test: 'a'.repeat(64) }) }
  const brevo = { ...mock, EMAIL_TRANSPORT: 'brevo', EMAIL_FROM_ADDRESS: 'office@example.test',
    EMAIL_FROM_NAME: 'Synthetic School', BREVO_API_KEY: 'synthetic-provider-key',
    BREVO_TRACKING_OPTOUT_CONFIRMED: '1', EMAIL_TEST_RECIPIENTS: 'approved@example.test' }
  const production = { NODE_ENV: 'production', SITE: 'https://school.example.test', PORTAL: 'https://portal.example.test',
    PORTAL_PROXY_REQUIRED: '1', PORTAL_PROXY_SECRET: 'p'.repeat(48) }
  assert.doesNotThrow(() => validateStartupConfiguration(legacy))
  assert.doesNotThrow(() => validateStartupConfiguration(mock))
  assert.doesNotThrow(() => validateStartupConfiguration(brevo))
  assert.doesNotThrow(() => validateStartupConfiguration({ ...brevo, ...production, EMAIL_TEST_RECIPIENTS: undefined }))
  for (const change of [
    { EMAIL_TRANSPORT: 'off' }, { EMAIL_TRANSPORT: 'unknown' }, { EMAIL_OUTBOX_KEYS: undefined },
    { EMAIL_OUTBOX_KEYS: '{"test":"invalid"}' }, { EMAIL_ACTIVE_KEY_ID: 'missing' }, production,
  ]) assert.throws(() => validateStartupConfiguration({ ...mock, ...change }), /requires email delivery/)
  assert.throws(() => validateStartupConfiguration({ ...mock, AUTH_RATE_KEY: ' '.repeat(40) }), /rate key/)
  assert.throws(() => validateStartupConfiguration({ ...mock, AUTH_RATE_KEY: undefined }), /rate key/)
  assert.throws(() => validateStartupConfiguration({ ...mock, PORTAL: 'http://localhost:5173/activate' }), /PORTAL/)
  for (const change of [
    { BREVO_API_KEY: undefined }, { EMAIL_FROM_ADDRESS: undefined }, { BREVO_TRACKING_OPTOUT_CONFIRMED: '0' },
    { EMAIL_FROM_ADDRESS: 'invalid' }, { BREVO_API_KEY: 'invalid key' }, { EMAIL_FROM_NAME: ' ' },
    { EMAIL_TEST_RECIPIENTS: 'not-an-address' },
  ]) assert.throws(() => validateStartupConfiguration({ ...brevo, ...change }), /email delivery|Check Brevo/)
})

test('production startup requires authenticated portal network forwarding', () => {
  const config = { NODE_ENV: 'production', PORTAL: 'https://portal.example.test', SITE: 'https://school.example.test',
    JWT_SECRET: 'j'.repeat(48), AUTH_RATE_KEY: 'r'.repeat(32), MONGODB_URI: 'mongodb://127.0.0.1:1/schoolhub_test',
    PORTAL_PROXY_REQUIRED: '1', PORTAL_PROXY_SECRET: 'p'.repeat(48) }
  assert.doesNotThrow(() => validateStartupConfiguration(config))
  for (const overrides of [{ PORTAL_PROXY_REQUIRED: undefined }, { PORTAL_PROXY_REQUIRED: '0' },
    { PORTAL_PROXY_SECRET: undefined }, { PORTAL_PROXY_SECRET: ' '.repeat(48) }, { PORTAL_PROXY_SECRET: 'short' }]) {
    assert.throws(() => validateStartupConfiguration({ ...config, ...overrides }), /PORTAL_PROXY/)
  }
  assert.throws(() => validateStartupConfiguration({ ...config, PORTAL: config.PORTAL + '/' }), /PORTAL/)
})

test('verify-mode refuses a fresh disposable target and performs no DDL', { timeout: 45000 }, async (t) => {
  const uri = await startReplica(t)
  if (!uri) return
  assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:\d+\/schoolhub_test\?replicaSet=test$/)
  await assert.rejects(connectVerifiedTarget(uri, 'schoolhub_test'), /Required collection missing/)
  const client = await new mongoose.mongo.MongoClient(uri).connect()
  try {
    const db = client.db()
    assert.deepEqual(await db.listCollections().toArray(), [])
    await ensureTransactionTopology(db)
    await enforceIndexes(db, manifest, { create: true })
    await enforceIndexes(db, manifest)
    const indexes = await db.collection(models.Enquiry.collection.name).listIndexes().toArray()
    assert.deepEqual(indexes.map(({ name }) => name), ['_id_'])
    await connectVerifiedTarget(uri, 'schoolhub_test')

    const outbox = db.collection(models.EmailOutbox.collection.name)
    await outbox.createIndex({ providerRequestId: 1 }, { name: 'ordinary_provider_lookup' })
    await enforceIndexes(db, manifest)
    for (const [name, key] of [
      ['unapproved_payload_ttl', { payloadExpiresAt: 1 }],
      ['unapproved_created_ttl', { createdAt: 1 }],
    ]) {
      await outbox.createIndex(key, { name, expireAfterSeconds: 0 })
      const before = await outbox.listIndexes().toArray()
      await assert.rejects(enforceIndexes(db, manifest), /allows TTL only on purgeAt/)
      assert.deepEqual(await outbox.listIndexes().toArray(), before)
      await outbox.dropIndex(name)
    }
    await outbox.dropIndex('purgeAt_1')
    await outbox.createIndex({ purgeAt: 1 }, { expireAfterSeconds: 60 })
    const wrong = await outbox.listIndexes().toArray()
    await assert.rejects(enforceIndexes(db, manifest), /Required index differs: .*\.purgeAt_1/)
    assert.deepEqual(await outbox.listIndexes().toArray(), wrong)
  } finally {
    await client.close()
  }
})
