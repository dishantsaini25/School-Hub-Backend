import assert from 'node:assert/strict'
import { devNull } from 'node:os'
import test from 'node:test'
import mongoose from 'mongoose'
import { startReplica } from './replica.js'
import * as models from '../src/models/index.js'

process.env.DOTENV_CONFIG_PATH = devNull
const { bootstrapAdmin } = await import('../src/services/adminBootstrap.service.js')
const password = 'Synthetic-bootstrap-2027'
const credentials = { name: 'Synthetic Admin', email: 'bootstrap@example.test', password }

test('bootstrap validates credentials before using a database', async () => {
  await assert.rejects(bootstrapAdmin({ ...credentials, password: 'weak' }), { name: 'ZodError' })
})

test('bootstrap serializes concurrent attempts, audits once and refuses archived Admins', { timeout: 45000 }, async (t) => {
  const uri = await startReplica(t)
  if (!uri) return
  assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:\d+\/schoolhub_test\?replicaSet=test$/)
  await mongoose.connect(uri)
  await models.User.init()
  await models.Audit.init()
  const results = await Promise.allSettled([
    bootstrapAdmin(credentials),
    bootstrapAdmin({ ...credentials, email: 'competing@example.test' }),
  ])
  const active = await models.User.findOne({ role: 'admin' })
  assert.ok(active)
  assert.equal(active.activationState, 'active')
  assert.equal(active.emailVerifiedAt, undefined)
  assert.equal(results.filter(({ status }) => status === 'fulfilled').length, 1)
  assert.equal(results.find(({ status }) => status === 'rejected').reason.http, 409)
  assert.equal(await models.Audit.countDocuments({ action: 'cli.admin.bootstrap' }), 1)
  assert.ok(!JSON.stringify(await models.Audit.find()).includes(password))
  await assert.rejects(bootstrapAdmin(credentials), { http: 409 })
  await models.User.updateOne({ _id: active._id }, { $set: { archived: true } })
  await assert.rejects(bootstrapAdmin(credentials), { http: 409 })
})
