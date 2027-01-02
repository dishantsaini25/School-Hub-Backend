import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { devNull } from 'node:os'
import test from 'node:test'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import mongoose from 'mongoose'
import request from 'supertest'
import { startReplica } from './replica.js'

const secret = () => randomBytes(24).toString('hex')
Object.assign(process.env, {
  DOTENV_CONFIG_PATH: devNull,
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
const { authRouter } = await import('../src/routers/auth.router.js')
const { connect } = await import('../src/config/database.js')
const { env } = await import('../src/config/env.js')
const { User } = await import('../src/models/user.model.js')
const { Login } = await import('../src/models/login.model.js')
const { Audit } = await import('../src/models/audit.model.js')
const { digest } = await import('../src/utils/crypto.util.js')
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

test('durable login quotas bound concurrent comparisons across normalized networks', { timeout: 45000 }, async t => {
  const uri = await startReplica(t)
  if (!uri) return
  assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:[1-9]\d*\/schoolhub_test\?replicaSet=test$/)
  Object.assign(env, { MONGODB_URI: uri, AUTH_RATE_KEY: secret(),
    PORTAL_PROXY_REQUIRED: '1', PORTAL_PROXY_SECRET: secret() })
  t.after(() => {
    for (const key of ['AUTH_RATE_KEY', 'PORTAL_PROXY_REQUIRED', 'PORTAL_PROXY_SECRET']) delete env[key]
  })
  await connect()
  const now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const password = 'Synthetic-correct-password'
  const wrong = 'Synthetic-wrong-password'
  const passwordHash = await bcrypt.hash(password, 12)
  const user = await User.create({ role: 'student', name: 'Synthetic Student', email: 'victim@example.test', passwordHash })
  await User.create({ role: 'student', name: 'Pending Student', email: 'pending@example.test', activationState: 'pending', passwordHash })
  await User.create({ role: 'student', name: 'Archived Student', email: 'archived@example.test', archived: true, passwordHash })
  const signIn = (network, email = user.email, input = wrong) =>
    api.post(auth + '/login').set('Origin', env.PORTAL).set('X-Portal', '1')
      .set('X-SchoolHub-Proxy-Secret', env.PORTAL_PROXY_SECRET).set('X-SchoolHub-Client-IP', network)
      .set('X-Forwarded-For', '198.51.100.1').send({ email, password: input })
  const compare = t.mock.method(bcrypt, 'compare')
  const first = await Promise.all(Array.from({ length: 8 }, (_, index) =>
    signIn(index % 2 ? '192.0.2.1' : '::ffff:192.0.2.1').expect(401)))
  assert.equal(compare.mock.callCount(), 5)
  const distributed = await Promise.all(Array.from({ length: 16 }, (_, index) =>
    signIn('198.51.100.' + (index + 1)).expect(401)))
  assert.equal(compare.mock.callCount(), 10)
  const denied = await signIn('203.0.113.1', user.email, password).expect(401)
  assert.equal(compare.mock.callCount(), 10)
  assert.deepEqual(denied.body, first[0].body)
  for (const response of distributed) assert.deepEqual(response.body, first[0].body)
  await Promise.all(Array.from({ length: 7 }, (_, index) =>
    signIn(index % 2 ? '2001:db8:1234:ab00::1' : '2001:db8:1234:abff::2', 'ipv6@example.test').expect(401)))
  assert.equal(compare.mock.callCount(), 15)
  for (const email of ['unknown@example.test', 'pending@example.test', 'archived@example.test']) {
    const denied = await signIn('192.0.2.5', email, password).expect(401)
    assert.deepEqual(denied.body, first[0].body)
  }
  assert.equal(compare.mock.callCount(), 18)
})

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
  assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/schoolhub_test\?replicaSet=test$/)
  env.MONGODB_URI = uri
  await connect()
  assert.equal(User.db.name, 'schoolhub_test')
  const password = secret()
  const replacement = secret()
  let user
  t.beforeEach(async () => {
    for (const path of ['/auth/login', '/auth/refresh']) {
      const layer = authRouter.stack.find(({ route }) => route?.path === path)
      const { handle } = layer.route.stack.find(({ handle }) => typeof handle.resetKey === 'function')
      for (const key of ['127.0.0.1', '::ffff:127.0.0.1', '::/56']) handle.resetKey(key)
    }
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

  await t.test('rotation zero is compatible and earlier bearers can revoke only their own device', async () => {
    const oldCookie = secret()
    const legacy = await Login.create({ userId: user.id, tokenHash: digest(oldCookie),
      expiresAt: new Date(Date.now() + 60_000) })
    const bearer = jwt.sign({ sub: user.id, sid: legacy.id }, env.JWT_SECRET, { expiresIn: '1m' })
    await profile(bearer).expect(200)
    const rotated = await refresh('school=' + oldCookie).expect(200)
    assert.equal(jwt.decode(rotated.body.data.accessToken).sid, legacy.id)
    await profile(bearer).expect(401)
    await change(bearer, password).expect(401)
    await api.post(auth + '/logout-all').set('X-Portal', '1').auth(bearer, { type: 'bearer' }).send({}).expect(401)
    const other = await login().expect(200)
    await api.post(auth + '/logout').auth(bearer, { type: 'bearer' }).send({}).expect(200)
    await profile(rotated.body.data.accessToken).expect(401)
    await profile(other.body.data.accessToken).expect(200)
  })

  await t.test('concurrent rotation and logout leave no usable successor', async () => {
    const session = await login().expect(200)
    const bearer = session.body.data.accessToken
    const [rotation] = await Promise.all([
      refresh(cookieOf(session)),
      api.post(auth + '/logout').auth(bearer, { type: 'bearer' }).send({}).expect(200),
    ])
    assert.ok([200, 401].includes(rotation.status))
    assert.equal(await active(), 0)
    if (rotation.status === 200) await profile(rotation.body.data.accessToken).expect(401)
  })

  await t.test('logout-all requires the rotated bearer and revokes the other device', async () => {
    const first = await login().expect(200)
    const other = await login().expect(200)
    const latest = await refresh(cookieOf(first)).expect(200)
    const revoke = (response) => api.post(auth + '/logout-all').set('X-Portal', '1')
      .auth(response.body.data.accessToken, { type: 'bearer' }).send({})
    const refused = await revoke(first).expect(401)
    assert.equal(refused.headers['set-cookie'], undefined)
    await profile(other.body.data.accessToken).expect(200)
    await revoke(latest).expect(200)
    await profile(other.body.data.accessToken).expect(401)
    await refresh(cookieOf(other)).expect(401)
    await profile(latest.body.data.accessToken).expect(401)
    assert.equal(await active(), 0)
  })

  await t.test('logout-all revokes a login that commits before its serialization point', async (st) => {
    const first = await login().expect(200)
    const update = User.updateOne
    let second
    let logoutWrites = 0
    st.mock.method(User, 'updateOne', async function (filter, ...args) {
      if (filter.passwordHash && ++logoutWrites === 1) second = await login().expect(200)
      return update.call(this, filter, ...args)
    })
    await api.post(auth + '/logout-all').set('X-Portal', '1')
      .auth(first.body.data.accessToken, { type: 'bearer' }).send({}).expect(200)
    assert.ok(logoutWrites >= 2)
    assert.equal(await active(), 0)
    await profile(second.body.data.accessToken).expect(401)
    await refresh(cookieOf(second)).expect(401)
    await login().expect(200)
  })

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
      const compare = t.mock.method(bcrypt, 'compare')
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
      assert.equal(compare.mock.callCount(), 1)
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
      const lookup = t.mock.method(User, 'findOne')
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
      assert.equal(lookup.mock.calls.filter(({ arguments: [filter] }) => filter.email === user.email).length, 2)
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

  await t.test('wrong current password preserves both sessions, and a valid change clears the cookie and audits the actor', async () => {
    const first = await login().expect(200)
    const second = await login().expect(200)
    const token = first.body.data.accessToken
    const denied = await change(token, secret()).expect(400)
    assert.equal(denied.body.message, 'Current password incorrect')
    assert.ok(!denied.headers['set-cookie'])
    assert.equal(await active(), 2)
    await profile(token).expect(200)
    await profile(second.body.data.accessToken).expect(200)
    assert.equal(await Audit.countDocuments({ actorId: user.id, action: 'PATCH /auth/password' }), 0)

    const changed = await change(token, password).expect(200)
    assert.deepEqual(changed.body, { success: true, message: 'OK', data: null })
    assert.equal(cookieOf(changed), 'school=')
    assert.match(changed.headers['set-cookie'][0], /Path=\/api\/v1\/auth/)
    assert.match(changed.headers['set-cookie'][0], /SameSite=Strict/)
    assert.equal(await active(), 0)
    for (const previous of [first, second]) {
      await profile(previous.body.data.accessToken).expect(401)
      await refresh(cookieOf(previous)).expect(401)
    }
    await login().expect(401)
    await login(replacement).expect(200)
    const events = await Audit.find({ action: 'PATCH /auth/password', actorId: user.id })
    assert.equal(events.length, 1)
    assert.equal(events[0].target, user.id)
    assert.equal(events[0].before, undefined)
    for (const sensitive of [password, replacement, token])
      assert.ok(!JSON.stringify(events[0]).includes(sensitive))
  })

  for (const changeFirst of [true, false]) {
    await t.test(`self-change and refresh serialize when ${changeFirst ? 'change' : 'refresh'} commits first`, async (t) => {
      const current = await login().expect(200)
      const other = await login().expect(200)
      const token = current.body.data.accessToken
      let attempts = 0
      if (changeFirst) {
        const claim = Login.findOneAndUpdate
        t.mock.method(Login, 'findOneAndUpdate', async function (...args) {
          if (++attempts === 1) {
            assert.equal(await active(), 2)
            await change(token, password).expect(200)
          }
          return claim.apply(this, args)
        })
        const denied = await refresh(cookieOf(other)).expect(401)
        assert.ok(!denied.headers['set-cookie'])
      } else {
        const revoke = Login.updateMany
        let rotated
        t.mock.method(Login, 'updateMany', async function (...args) {
          if (++attempts === 1) rotated = await refresh(cookieOf(other)).expect(200)
          return revoke.apply(this, args)
        })
        await change(token, password).expect(200)
        await profile(rotated.body.data.accessToken).expect(401)
        await refresh(cookieOf(rotated)).expect(401)
      }
      assert.equal(attempts, 2)
      assert.equal(await active(), 0)
      await profile(token).expect(401)
      await refresh(cookieOf(other)).expect(401)
    })
  }
})
