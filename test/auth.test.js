import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { devNull } from 'node:os'
import test from 'node:test'
import bcrypt from 'bcryptjs'
import mongoose from 'mongoose'
import request from 'supertest'
import { startReplica } from './replica.js'

const secret = () => randomBytes(24).toString('hex')
Object.assign(process.env, {
  DOTENV_PATH: devNull,
  NODE_ENV: 'test',
  MONGODB_URI: '',
  JWT_SECRET: secret(),
  PORTAL: 'http://localhost:5173',
  SITE: 'http://localhost:3000',
  RAZORPAY_KEY_ID: '',
})
const { app } = await import('../src/app.js')
const { contract } = await import('../src/contracts/index.js')
const { connect } = await import('../src/config/database.js')
const { env } = await import('../src/config/env.js')
const { User } = await import('../src/models/user.model.js')
const { Login } = await import('../src/models/login.model.js')
const { Audit } = await import('../src/models/audit.model.js')
const api = request(app)
const auth = '/api/v1/auth'
const profile = (token) => api.get(auth + '/me').auth(token, { type: 'bearer' })
const refresh = (cookie) =>
  api
    .post(auth + '/refresh')
    .set('X-Portal', '1')
    .set('Cookie', cookie)
    .send({})
const cookieOf = (response) => {
  const cookies = response.headers['set-cookie']
  assert.equal(cookies.length, 1)
  assert.ok(cookies[0].includes('HttpOnly'))
  return cookies[0].split(';')[0]
}

test('health is registered once and all academic operations require admin', async () => {
  const keys = contract.map((r) => r.method + ' ' + r.path)
  assert.equal(new Set(keys).size, keys.length)
  assert.equal(keys.filter((k) => k === 'GET /health').length, 1)
  for (const name of ['sessions', 'classes', 'sections', 'subjects']) {
    const path = '/admin/' + name
    const routes = contract.filter(
      (r) => r.path === path || r.path === path + '/:id',
    )
    assert.equal(routes.length, 5)
    assert.ok(routes.every((r) => r.access === 'admin'))
    await api.get('/api/v1' + path).expect(401)
  }
  await api.get('/api/v1/health').expect(200)
  await api
    .post(auth + '/login')
    .send({ email: 'bad' })
    .expect(400)
  await api.post('/api/v1/AUTH/login').set('Origin', env.SITE).expect(403)
})

test('session transactions', { timeout: 90000 }, async (t) => {
  const uri = await startReplica(t)
  if (!uri) return
  env.MONGODB_URI = uri
  await connect()
  const password = secret()
  const replacement = secret()
  let user
  t.beforeEach(async () => {
    user = await User.create({
      email: secret() + '@school.test',
      name: 'Teacher',
      role: 'teacher',
      passwordHash: await bcrypt.hash(password, 4),
    })
  })
  const login = (value = password) =>
    api.post(auth + '/login').send({ email: user.email, password: value })
  const change = (token, currentPassword) =>
    api
      .patch(auth + '/password')
      .auth(token, { type: 'bearer' })
      .send({ currentPassword, newPassword: replacement })
  const active = () =>
    Login.countDocuments({ userId: user.id, archived: false })

  await t.test(
    'rotation retires the old session and logout retires the new one',
    async () => {
      await api
        .post(auth + '/refresh')
        .send({})
        .expect(403)
      const a = await login().expect(200)
      assert.ok(!('passwordHash' in a.body.data.user))
      const old = cookieOf(a)
      const b = await refresh(old).expect(200)
      const fresh = cookieOf(b)
      assert.ok(old !== fresh)
      await refresh(old).expect(401)
      await profile(a.body.data.accessToken).expect(401)
      const token = b.body.data.accessToken
      await profile(token).expect(200)
      await api
        .get('/api/v1/admin/classes')
        .auth(token, { type: 'bearer' })
        .expect(403)
      await api
        .post(auth + '/logout')
        .auth(token, { type: 'bearer' })
        .send({})
        .expect(200)
      await profile(token).expect(401)
      await refresh(fresh).expect(401)
      assert.equal(await active(), 0)
    },
  )

  await t.test(
    'two simultaneous refreshes can rotate a session only once',
    async () => {
      const session = await login().expect(200)
      const cookie = cookieOf(session)
      // Both requests present the same credential. Only one transaction may claim it and issue a successor.
      const responses = await Promise.all([refresh(cookie), refresh(cookie)])
      const [winner, retired] = responses.sort((a, b) => a.status - b.status)
      assert.equal(winner.status, 200)
      assert.equal(retired.status, 401)
      assert.ok(!retired.headers['set-cookie'])
      assert.equal(await active(), 1)
      await profile(session.body.data.accessToken).expect(401)
      await profile(winner.body.data.accessToken).expect(200)
    },
  )

  await t.test(
    'failed auditing rolls back login and discards the cookie',
    async (t) => {
      t.mock.method(Audit, 'create', async () => {
        throw Object.assign(new Error('Audit unavailable'), { http: 409 })
      })
      const r = await login().expect(409)
      assert.ok(!r.headers['set-cookie'])
      assert.equal(await active(), 0)
    },
  )

  await t.test(
    'a failed logout preserves the cookie and the session',
    async (t) => {
      const session = await login().expect(200)
      const token = session.body.data.accessToken
      t.mock.method(Audit, 'create', async () => {
        throw Object.assign(new Error('Audit unavailable'), { http: 409 })
      })
      const denied = await api
        .post(auth + '/logout')
        .auth(token, { type: 'bearer' })
        .send({})
        .expect(409)
      assert.ok(!denied.headers['set-cookie'])
      await profile(token).expect(200)
    },
  )

  await t.test(
    'a retried login only sends the committed refresh cookie',
    async (t) => {
      t.mock.method(
        Audit,
        'create',
        async () => {
          const error = new mongoose.mongo.MongoServerError({
            message: 'retry',
          })
          error.addErrorLabel('TransientTransactionError')
          throw error
        },
        { times: 1 },
      )
      const session = await login().expect(200)
      assert.equal(await active(), 1)
      const next = await refresh(cookieOf(session)).expect(200)
      await api
        .post(auth + '/logout')
        .auth(next.body.data.accessToken, { type: 'bearer' })
        .send({})
        .expect(200)
    },
  )

  await t.test(
    'a password change retried after logout cannot use the retired session',
    async (t) => {
      const session = await login().expect(200)
      const token = session.body.data.accessToken
      const hash = bcrypt.hash
      t.mock.method(
        bcrypt,
        'hash',
        async (...args) => {
          await api
            .post(auth + '/logout')
            .auth(token, { type: 'bearer' })
            .send({})
            .expect(200)
          return hash(...args)
        },
        { times: 1 },
      )
      const denied = await change(token, password).expect(401)
      assert.ok(!denied.headers['set-cookie'])
      assert.equal(await active(), 0)
    },
  )

  await t.test(
    'a password change revokes a login that commits during verification',
    async (t) => {
      const first = await login().expect(200)
      const compare = bcrypt.compare
      let second
      t.mock.method(
        bcrypt,
        'compare',
        async (...args) => {
          const valid = await compare(...args)
          second = await login().expect(200)
          return valid
        },
        { times: 1 },
      )
      const changed = await change(
        first.body.data.accessToken,
        password,
      ).expect(200)
      assert.equal(changed.headers['set-cookie'].length, 1)
      assert.equal(await active(), 0)
      await profile(second.body.data.accessToken).expect(401)
      await refresh(cookieOf(second)).expect(401)
    },
  )

  await t.test(
    'a login verified before a password change cannot survive its commit',
    async (t) => {
      const a = await login().expect(200)
      const b = await login().expect(200)
      const token = a.body.data.accessToken
      await change(token, secret()).expect(400)
      assert.equal(await active(), 2)

      // Order the two real transactions without depending on timing or sleeps.
      const compare = bcrypt.compare
      let changed = false
      t.mock.method(
        bcrypt,
        'compare',
        async (...args) => {
          const valid = await compare(...args)
          if (valid) {
            await change(token, password).expect(200)
            changed = true
          }
          return valid
        },
        { times: 1 },
      )
      const pending = await login()
      assert.ok(changed)
      assert.equal(pending.status, 401)
      assert.ok(!pending.headers['set-cookie'])
      assert.equal(await active(), 0)
      for (const session of [a, b]) {
        await profile(session.body.data.accessToken).expect(401)
        await refresh(cookieOf(session)).expect(401)
      }
      await login().expect(401)
      const fresh = await login(replacement).expect(200)
      await profile(fresh.body.data.accessToken).expect(200)
    },
  )
})
