import assert from 'node:assert/strict'
import { devNull } from 'node:os'
import test from 'node:test'
import mongoose from 'mongoose'
import { startReplica } from './replica.js'
import * as models from '../src/models/index.js'
import { enforceIndexes, requiredIndexes } from '../src/config/indexPolicy.js'

process.env.DOTENV_CONFIG_PATH = devNull
const { databasePolicy, ensureTransactionTopology, connectVerifiedTarget } = await import('../src/config/database.js')
const manifest = requiredIndexes(models)

test('startup policy refuses production auto-creation, out-of-scope names and nonloopback initialization', () => {
  assert.throws(() => databasePolicy('mongodb://127.0.0.1/demo', 'local-init', 'demo', true))
  assert.throws(() => databasePolicy('mongodb://127.0.0.1/demo', 'verify', 'other', false))
  assert.throws(() => databasePolicy('mongodb://example.test/demo', 'local-init', 'demo', false))
  assert.throws(() => databasePolicy('mongodb://127.0.0.1/admin', 'verify', 'admin', false))
  assert.equal(databasePolicy('mongodb://127.0.0.1/demo', 'verify', 'demo', false).create, false)
  assert.deepEqual(manifest.find(({ collection }) => collection === models.Enquiry.collection.name).indexes, [])
  assert.deepEqual(manifest.find(({ collection }) => collection === models.EmailOutbox.collection.name)
    .indexes.filter(index => index.expireAfterSeconds !== undefined).map(index => index.key), [{ purgeAt: 1 }])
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
  } finally {
    await client.close()
  }
})
