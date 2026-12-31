import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { devNull } from 'node:os'
import test from 'node:test'
import bcrypt from 'bcryptjs'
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
const { connect } = await import('../src/config/database.js')
const { env } = await import('../src/config/env.js')
const { contract } = await import('../src/contracts/index.js')
const { updateParentLinkSchema, archiveParentLinkSchema } = await import('../src/validators/identity.validator.js')
const { authRouter } = await import('../src/routers/auth.router.js')
const { linked } = await import('../src/services/parentLink.service.js')
const { makeUser } = await import('../src/services/identity.service.js')
const { Audit } = await import('../src/models/audit.model.js')
const { Login } = await import('../src/models/login.model.js')
const { ParentLink } = await import('../src/models/parentLink.model.js')
const { User } = await import('../src/models/user.model.js')
const { AcademicSession } = await import('../src/models/academicSession.model.js')
const { Allocation } = await import('../src/models/allocation.model.js')
const { Class } = await import('../src/models/class.model.js')
const { Enrollment } = await import('../src/models/enrollment.model.js')
const { Section } = await import('../src/models/section.model.js')
const { Subject } = await import('../src/models/subject.model.js')

const api = request(app)
const auth = '/api/v1/auth'
const groups = {
  users: 'admin',
  students: 'student',
  teachers: 'teacher',
  parents: 'parent',
}
const adminPath = (group) => '/api/v1/admin/' + group
const parentLinksPath = adminPath('parent-links')
const absentId = '000000000000000000000001'
const profile = () => ({
  name: 'Test account',
  email: secret() + '@school.test',
  password: secret(),
  phone: '1234567890',
})
const login = ({ email, password }) =>
  api.post(auth + '/login').send({ email, password })
const restorePath = (id) => adminPath('users') + '/' + id + '/restore'
const resetPath = (id) => adminPath('users') + '/' + id + '/password'
const refresh = (cookie) => api.post(auth + '/refresh').set('X-Portal', '1').set('Cookie', cookie).send({})
const cookieOf = (res) => res.headers['set-cookie'][0].split(';')[0]
const tokenOf = (res) => res.body.data.accessToken
const activeLogins = (userId) => Login.countDocuments({ userId, archived: false })
const send = (method, path, token, body) => {
  const req = api[method](path).auth(token, { type: 'bearer' })
  return body === undefined ? req : req.send(body)
}
const assertPrivate = (account) => {
  for (const field of ['password', 'passwordHash', 'tokenHash', '__v'])
    assert.ok(!Object.hasOwn(account, field), field + ' must stay private')
}

test('the restore operation requires admin authentication', async () => {
  const route = contract.find((r) => r.method === 'POST' && r.path === '/admin/users/:id/restore')
  assert.equal(route?.access, 'admin')
  await api.post(restorePath(absentId)).send({ reason: 'Review' }).expect(401)
})

test('the password reset operation requires admin authentication', async () => {
  const route = contract.find((r) => r.method === 'PATCH' && r.path === '/admin/users/:id/password')
  assert.equal(route?.access, 'admin')
  await api.patch(resetPath(absentId)).send({ newPassword: secret(), reason: 'Review' }).expect(401)
})

test('all 20 account operations are registered once and require authentication', async () => {
  for (const group of Object.keys(groups)) {
    const path = '/admin/' + group
    const routes = contract.filter((r) => [path, path + '/:id'].includes(r.path))
    assert.deepEqual(
      routes.map((r) => r.method + ' ' + r.path).sort(),
      [
        'GET ' + path,
        'POST ' + path,
        'GET ' + path + '/:id',
        'PATCH ' + path + '/:id',
        'DELETE ' + path + '/:id',
      ].sort(),
    )
    for (const route of routes) {
      assert.equal(route.access, 'admin')
      await api[route.method.toLowerCase()](
        '/api/v1' + route.path.replace(':id', '000000000000000000000001'),
      ).expect(401)
    }
  }
})

test('all six ParentLink operations require admin authentication', async () => {
  const path = '/admin/parent-links'
  const routes = contract.filter((r) => r.path === path || r.path.startsWith(path + '/'))
  assert.deepEqual(routes.map((r) => r.method + ' ' + r.path).sort(), [
    'DELETE ' + path + '/:id',
    'GET ' + path,
    'GET ' + path + '/browse',
    'PATCH ' + path + '/:id',
    'POST ' + path,
    'POST ' + path + '/:id/restore',
  ])
  for (const route of routes) {
    assert.equal(route.access, 'admin')
    await api[route.method.toLowerCase()](
      '/api/v1' + route.path.replace(':id', absentId),
    ).expect(401)
  }
})

test('ParentLink lifecycle contracts accept bounded relations and reasons without identity fields', () => {
  const edit = updateParentLinkSchema.body
  const restore = archiveParentLinkSchema.body
  const body = { relation: ' Family contact ', expectedRelation: 'guardian', reason: ' Review ' }
  assert.deepEqual(edit.parse(body), { ...body, relation: 'Family contact', reason: 'Review' })
  for (const extra of [{ parentId: absentId }, { studentId: absentId }, { relation: '' },
    { expectedRelation: undefined }, { relation: 'x'.repeat(181) }, { reason: undefined }, { reason: ' ' }]) {
    assert.equal(edit.safeParse({ ...body, ...extra }).success, false)
  }
  assert.deepEqual(restore.parse({ reason: ' verified ' }), { reason: 'verified' })
  assert.equal(restore.safeParse({}).success, false)
  assert.equal(restore.safeParse({ reason: 'verified', studentId: absentId }).success, false)
})

test('account management with isolated transactions', { timeout: 90000 }, async (t) => {
  const uri = await startReplica(t)
  if (!uri) return
  assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/schoolhub_test\?replicaSet=test$/)
  env.MONGODB_URI = uri
  await connect()
  assert.equal(User.db.name, 'schoolhub_test')

  const admin = profile()
  const actor = await makeUser({ ...admin, role: 'admin', passwordHash: 'override' })
  const token = (await login(admin).expect(200)).body.data.accessToken
  const call = (method, group, id, body) =>
    send(method, adminPath(group) + (id ? '/' + id : ''), token, body)
  const restore = (id, body = { reason: 'Approved return' }) => send('post', restorePath(id), token, body)
  const users = {}

  await t.test('makeUser persists a User with a generated bcrypt cost-12 hash', async () => {
    assert.ok(actor instanceof User)
    const stored = await User.findById(actor.id).select('+passwordHash')
    assert.ok(stored)
    assert.equal(bcrypt.getRounds(stored.passwordHash), 12)
    assert.ok(await bcrypt.compare(admin.password, stored.passwordHash))
    assert.equal(stored.get('password'), undefined)
    assertPrivate(actor.toJSON())
  })

  await t.test('creates and reads accounts in all four groups', async () => {
    for (const [group, role] of Object.entries(groups)) {
      const input = profile()
      input.email = input.email.toUpperCase()
      const body = group === 'users' ? { ...input, role } : input
      const created = (await call('post', group, null, body).expect(201)).body.data
      users[group] = created
      assert.equal(created.role, role)
      assert.equal(created.email, input.email.toLowerCase())
      assertPrivate(created)
      const read = await call('get', group, created._id).expect(200)
      assert.equal(read.body.data._id, created._id)
      assertPrivate(read.body.data)
      const list = await call('get', group + '?page=1&limit=100').expect(200)
      assert.equal(list.body.pagination.limit, 100)
      assert.ok(list.body.data.some((row) => row._id === created._id))
      for (const row of list.body.data) {
        if (group !== 'users') assert.equal(row.role, role)
        assertPrivate(row)
      }
    }
  })

  await t.test('lists and reads account states with literal search, role scope and stable pages', async () => {
    const createdAt = new Date('2025-01-01T00:00:00Z')
    const sample = (name, role, extra = {}) => User.create({
      name, role, createdAt, email: secret() + '@school.test', passwordHash: 'test-only', ...extra,
    })
    const a = await sample('Pilot[1] Alpha', 'student', { code: 'AB-Exact' })
    const b = await sample('Pilot[1] Bravo', 'student', { archived: true })
    const c = await sample('Pilot[1] Alpha', 'teacher')
    await sample('Prefix Pilot[1]', 'student')
    await sample('Pilot1 wrong regex match', 'student')
    const list = async (query, group = 'users') => {
      const res = await call('get', group).query(query).expect(200)
      res.body.data.forEach(assertPrivate)
      return { ids: res.body.data.map((row) => row._id), pagination: res.body.pagination }
    }
    const q = '  pILOT[1]  '
    const all = { q, status: 'all' }
    assert.deepEqual(await list({ q }), {
      ids: [c.id, a.id], pagination: { page: 1, limit: 25, total: 2, totalPages: 1 },
    })
    assert.deepEqual((await list(all)).ids, [c.id, b.id, a.id])
    assert.deepEqual((await list({ ...all, sort: 'oldest' })).ids, [a.id, b.id, c.id])
    assert.deepEqual((await list({ ...all, sort: 'nameAsc' })).ids, [a.id, c.id, b.id])
    assert.deepEqual((await list({ ...all, sort: 'nameDesc' })).ids, [b.id, c.id, a.id])
    assert.deepEqual(await list({ ...all, role: 'student', limit: 1, page: 2 }), {
      ids: [a.id], pagination: { page: 2, limit: 1, total: 2, totalPages: 2 },
    })
    assert.deepEqual(await list({ ...all, limit: 2, page: 3 }), {
      ids: [], pagination: { page: 3, limit: 2, total: 3, totalPages: 2 },
    })
    assert.deepEqual((await list({ q, status: 'archived' }, 'students')).ids, [b.id])
    assert.deepEqual((await list(all, 'students')).ids, [b.id, a.id])
    assert.deepEqual((await list({ q: ` ${a.email.toUpperCase()} ` })).ids, [a.id])
    assert.deepEqual((await list({ q: ' AB-Exact ' })).ids, [a.id])
    for (const missing of ['AB-exact', 'AB-Ex', a.email.slice(0, -1), '.*'])
      assert.deepEqual(await list({ q: missing }), {
        ids: [], pagination: { page: 1, limit: 25, total: 0, totalPages: 0 },
      })

    await call('get', 'students', b.id).expect(404)
    await call('get', 'teachers', b.id).query({ status: 'all' }).expect(404)
    await call('get', 'users', a.id).query({ status: 'archived' }).expect(404)
    for (const status of ['archived', 'all']) {
      const { body } = await call('get', 'students', b.id).query({ status }).expect(200)
      assert.equal(body.data._id, b.id)
      assertPrivate(body.data)
    }
    await call('get', 'users', b.id).query({ status: 'deleted' }).expect(400)
    for (const invalid of [
      { status: 'deleted' }, { role: 'principal' }, { sort: 'email' }, { q: ' ' },
      { q: ['x', 'y'] }, 'q[$ne]=x', { q: 'x'.repeat(181) }, { page: 0 }, { limit: 101 },
    ]) await call('get', 'users').query(invalid).expect(400)
    await call('get', 'students').query({ role: 'teacher' }).expect(400)
  })

  await t.test('rejects another role on create and wrong-role IDs for every scoped group', async () => {
    const wrongId = users.users._id
    for (const group of ['students', 'teachers', 'parents']) {
      await call('post', group, null, { ...profile(), role: 'admin' }).expect(400)
      await call('get', group, wrongId).expect(404)
      await call('patch', group, wrongId, { name: 'Wrong role' }).expect(404)
      await call('delete', group, wrongId, { reason: 'Wrong role' }).expect(404)
    }
    const unchanged = await User.findById(wrongId)
    assert.equal(unchanged.name, users.users.name)
    assert.equal(unchanged.archived, false)
  })

  await t.test('rejects duplicate emails across roles and concurrent creation', async () => {
    await call('post', 'parents', null, {
      ...profile(),
      email: users.students.email.toUpperCase(),
    }).expect(409)
    const input = profile()
    const responses = await Promise.all([
      call('post', 'students', null, input),
      call('post', 'teachers', null, input),
    ])
    assert.deepEqual(responses.map((r) => r.status).sort(), [201, 409])
    assert.equal(await User.countDocuments({ email: input.email }), 1)
  })

  await t.test('rejects invalid inputs and protects profile updates', async () => {
    for (const invalid of [
      { email: 'invalid' },
      { password: 'short' },
      { password: 'é'.repeat(37) },
      { name: ' ' },
      { code: '' },
      { phone: '+911234567890' },
      { role: 'unknown' },
      { passwordHash: 'override' },
    ]) {
      await call('post', 'users', null, { ...profile(), role: 'student', ...invalid })
        .expect(400)
    }
    const id = users.students._id
    for (const invalid of [
      {},
      { role: 'admin' },
      { password: secret() },
      { passwordHash: 'override' },
      { phone: '12345' },
    ]) {
      await call('patch', 'students', id, invalid).expect(400)
    }
    const updated = await call('patch', 'students', id, {
      name: ' Updated student ',
      code: 'ST-001',
      phone: '9876543210',
    }).expect(200)
    assert.equal(updated.body.data.name, 'Updated student')
    assert.equal(updated.body.data.code, 'ST-001')
    assert.equal(updated.body.data.phone, '9876543210')
    assert.equal(updated.body.data.role, 'student')
    assertPrivate(updated.body.data)
  })

  await t.test('denies non-admin access and blocks self-archival', async () => {
    const input = profile()
    await makeUser({ ...input, role: 'student' })
    const session = (await login(input).expect(200)).body.data.accessToken
    for (const group of Object.keys(groups))
      await send('get', adminPath(group), session).expect(403)
    await send('post', restorePath(actor.id), session, { reason: 'Review' }).expect(403)
    await call('delete', 'users', actor.id, { reason: 'Self archive' }).expect(409)
    assert.equal((await User.findById(actor.id)).archived, false)
  })

  await t.test('each active reference independently prevents archive', async () => {
    const studentId = users.students._id
    const teacherId = users.teachers._id
    const parentId = users.parents._id
    const session = await AcademicSession.create({
      name: 'Test year', startDate: '2026-04-01', endDate: '2027-03-31', isCurrent: true,
    })
    const classroom = await Class.create({ name: 'Test class' })
    const subject = await Subject.create({
      classId: classroom.id, name: 'Math', code: 'MATH',
    })
    const otherTeacher = await makeUser({ ...profile(), role: 'teacher' })
    const section = await Section.create({
      sessionId: session.id,
      classId: classroom.id,
      name: 'A',
      capacity: 30,
      classTeacherId: otherTeacher.id,
    })
    const enrollment = await Enrollment.create({
      studentId, sessionId: session.id, sectionId: section.id, rollNo: '1',
    })
    await call('delete', 'students', studentId, { reason: 'Enrollment' }).expect(409)
    await enrollment.set({ archived: true }).save()

    const allocation = await Allocation.create({
      teacherId, sectionId: section.id, subjectId: subject.id,
    })
    await call('delete', 'teachers', teacherId, { reason: 'Allocation' }).expect(409)
    await allocation.set({ archived: true }).save()

    await section.set({ classTeacherId: teacherId }).save()
    await call('delete', 'teachers', teacherId, { reason: 'Class teacher' }).expect(409)

    const link = await ParentLink.create({ studentId, parentId, relation: 'guardian' })
    await call('delete', 'students', studentId, { reason: 'Student link' }).expect(409)
    await call('delete', 'parents', parentId, { reason: 'Parent link' }).expect(409)
    assert.equal(await User.countDocuments({
      _id: { $in: [studentId, teacherId, parentId] }, archived: false,
    }), 3)
    await link.set({ archived: true }).save()
    await call('delete', 'students', studentId, { reason: 'No active links' }).expect(200)
  })

  await t.test('archives with a reason and denies login, bearer access and refresh', async () => {
    const input = profile()
    const user = await makeUser({ ...input, role: 'parent' })
    const loggedIn = await login(input).expect(200)
    const accessToken = loggedIn.body.data.accessToken
    const cookie = loggedIn.headers['set-cookie'][0].split(';')[0]
    await call('delete', 'parents', user.id, {}).expect(400)
    const result = await call('delete', 'parents', user.id, { reason: 'Left school' })
      .expect(200)
    assertPrivate(result.body.data)
    const stored = await User.findById(user.id)
    assert.equal(stored.archived, true)
    assert.equal(stored.archiveReason, 'Left school')
    await call('get', 'parents', user.id).expect(404)
    const list = await call('get', 'parents').expect(200)
    assert.ok(list.body.data.every((row) => row._id !== user.id))
    await send('get', auth + '/me', accessToken).expect(401)
    await login(input).expect(401)
    await api.post(auth + '/refresh').set('X-Portal', '1').set('Cookie', cookie)
      .send({}).expect(401)
    await call('post', 'parents', null, input).expect(409)
    assert.equal(await Login.countDocuments({ userId: user.id, archived: false }), 0)
    await restore(user.id).expect(200)
    await send('get', auth + '/me', accessToken).expect(401)
    await refresh(cookie).expect(401)
    await login(input).expect(200)
    await send('get', auth + '/me', token).expect(200)
  })

  await t.test('a historical bearer cannot authorize across a concurrent restore', async (t) => {
    const input = profile()
    const user = await makeUser({ ...input, role: 'parent' })
    const session = await login(input).expect(200)
    await send('get', auth + '/me', tokenOf(session)).expect(200)
    await User.updateOne({ _id: user.id }, { archived: true, archiveReason: 'Legacy archive' })
    assert.equal(await Login.countDocuments({ userId: user.id, archived: false }), 1)
    await send('get', auth + '/me', tokenOf(session)).expect(401)

    const findOne = User.findOne
    let restored = false
    t.mock.method(User, 'findOne', function (filter, ...args) {
      const query = findOne.call(this, filter, ...args)
      if (restored || String(filter._id) !== user.id || filter.archived !== false) return query
      restored = true
      // Complete a real restore after authorization reaches its active-User read.
      return restore(user.id).expect(200).then(() => query)
    })
    const result = await send('get', auth + '/me', tokenOf(session))
    assert.ok(restored)
    assert.equal(result.status, 401)
    await refresh(cookieOf(session)).expect(401)
  })

  await t.test('restore retires a historical cookie before a competing refresh can rotate it', async (t) => {
    const input = profile()
    const user = await makeUser({ ...input, role: 'student' })
    const session = await login(input).expect(200)
    await User.updateOne({ _id: user.id }, { archived: true })
    const claim = Login.findOneAndUpdate
    let attempts = 0
    t.mock.method(Login, 'findOneAndUpdate', async function (...args) {
      if (++attempts === 1) {
        assert.equal(await activeLogins(user.id), 1)
        await restore(user.id).expect(200)
      }
      return claim.apply(this, args)
    })
    const denied = await refresh(cookieOf(session)).expect(401)
    assert.ok(!denied.headers['set-cookie'])
    assert.equal(attempts, 2)
    assert.equal(await activeLogins(user.id), 0)
    await send('get', auth + '/me', tokenOf(session)).expect(401)
  })

  await t.test('restores the same account with a safe audit and leaves related archives intact', async () => {
    const input = { ...profile(), code: 'AB1-RESTORE' }
    const user = await makeUser({ ...input, role: 'parent' })
    const link = await ParentLink.create({
      studentId: users.students._id, parentId: user.id, relation: 'guardian', archived: true,
    })
    await call('delete', 'parents', user.id, { reason: 'Prior decision' }).expect(200)
    await call('post', 'students', null, input).expect(409)
    await call('post', 'parents', null, { ...profile(), code: input.code }).expect(409)
    await restore(absentId).expect(404)
    await restore('invalid').expect(400)
    await restore(user.id, {}).expect(400)
    await restore(user.id, { reason: 'x'.repeat(181) }).expect(400)
    await restore(user.id, { reason: ' ' }).expect(400)
    const result = await restore(user.id, { reason: '  Review complete  ' }).expect(200)
    assertPrivate(result.body.data)
    assert.equal(result.body.data._id, user.id)
    assert.equal(result.body.data.email, input.email)
    assert.equal(result.body.data.role, 'parent')
    assert.equal(result.body.data.code, input.code)
    assert.equal(result.body.data.archived, false)
    assert.ok(!Object.hasOwn(result.body.data, 'archiveReason'))
    assert.ok(!result.headers['set-cookie'])
    assert.equal((await ParentLink.findById(link.id)).archived, true)
    assert.equal(await Login.countDocuments({ userId: user.id }), 0)
    const events = await Audit.find({ target: user.id }).sort({ _id: 1 })
    assert.deepEqual(events.map((event) => event.action), [
      'DELETE /admin/parents/:id', 'POST /admin/users/:id/restore',
    ])
    assert.equal(events[0].reason, 'Prior decision')
    assert.equal(String(events[1].actorId), actor.id)
    assert.equal(events[1].reason, 'Review complete')
    assert.deepEqual(JSON.parse(events[1].before), { archived: true })
    await restore(user.id).expect(409)
  })

  await t.test('competing restores commit one lifecycle change and audit', async (t) => {
    const user = await makeUser({ ...profile(), role: 'teacher', archived: true })
    const save = User.prototype.save
    let second
    let attempts = 0
    t.mock.method(User.prototype, 'save', async function (...args) {
      if (this.id === user.id && !this.archived && this.isModified('archived') && ++attempts === 1) {
        second = await restore(user.id, { reason: 'Second request' }).expect(200)
      }
      return save.apply(this, args)
    })
    await restore(user.id, { reason: 'First request' }).expect(409)
    assert.equal(second.body.data.archived, false)
    assert.equal(attempts, 2)
    const events = await Audit.find({ target: user.id, action: 'POST /admin/users/:id/restore' })
    assert.deepEqual(events.map((event) => event.reason), ['Second request'])
  })

  await t.test('archive and restore audit failures roll back session revocation', async (t) => {
    const input = profile()
    const user = await makeUser({ ...input, role: 'teacher' })
    const session = await login(input).expect(200)
    const createAudit = Audit.create
    t.mock.method(Audit, 'create', async function (event) {
      if (event.target === user.id) {
        assert.equal(await activeLogins(user.id), 0)
        throw Object.assign(new Error('Audit unavailable'), { http: 409 })
      }
      return createAudit.call(this, event)
    })
    await call('delete', 'users', user.id, { reason: 'Archive rollback' }).expect(409)
    assert.equal((await User.findById(user.id)).archived, false)
    assert.equal(await activeLogins(user.id), 1)
    await send('get', auth + '/me', tokenOf(session)).expect(200)

    await User.updateOne({ _id: user.id }, { archived: true, archiveReason: 'Legacy archive' })
    await restore(user.id).expect(409)
    const stored = await User.findById(user.id)
    assert.equal(stored.archived, true)
    assert.equal(stored.archiveReason, 'Legacy archive')
    assert.equal(await activeLogins(user.id), 1)
    assert.equal(await Audit.countDocuments({ target: user.id }), 0)
  })

  for (const archiveFirst of [true, false]) {
    await t.test(`archive and login serialize when ${archiveFirst ? 'archive' : 'login'} commits first`, async (t) => {
      const input = profile()
      const user = await makeUser({ ...input, role: 'teacher' })
      const archive = () => call('delete', 'teachers', user.id, { reason: 'Review' }).expect(200)
      if (archiveFirst) {
        const compare = bcrypt.compare
        let archived = false
        t.mock.method(bcrypt, 'compare', async (...args) => {
          const valid = await compare(...args)
          assert.equal(valid, true)
          await archive()
          archived = true
          return valid
        }, { times: 1 })
        const denied = await login(input).expect(401)
        assert.ok(archived)
        assert.ok(!denied.headers['set-cookie'])
      } else {
        const save = User.prototype.save
        let session
        let attempts = 0
        t.mock.method(User.prototype, 'save', async function (...args) {
          if (this.id === user.id && this.archived && ++attempts === 1) {
            session = await login(input).expect(200)
          }
          return save.apply(this, args)
        })
        await archive()
        assert.equal(attempts, 2)
        await restore(user.id).expect(200)
        await send('get', auth + '/me', tokenOf(session)).expect(401)
        await refresh(cookieOf(session)).expect(401)
      }
      assert.equal(await activeLogins(user.id), 0)
    })

    await t.test(`archive and rotation serialize when ${archiveFirst ? 'archive' : 'refresh'} commits first`, async (t) => {
      const input = profile()
      const user = await makeUser({ ...input, role: 'teacher' })
      const session = await login(input).expect(200)
      const archive = () => call('delete', 'teachers', user.id, { reason: 'Review' }).expect(200)
      let rotated
      let attempts = 0
      if (archiveFirst) {
        const claim = Login.findOneAndUpdate
        t.mock.method(Login, 'findOneAndUpdate', async function (...args) {
          if (++attempts === 1) {
            assert.equal(await activeLogins(user.id), 1)
            await archive()
          }
          return claim.apply(this, args)
        })
        const denied = await refresh(cookieOf(session)).expect(401)
        assert.ok(!denied.headers['set-cookie'])
      } else {
        const revoke = Login.updateMany
        t.mock.method(Login, 'updateMany', async function (filter, ...args) {
          if (String(filter.userId) === user.id && ++attempts === 1) {
            rotated = await refresh(cookieOf(session)).expect(200)
          }
          return revoke.call(this, filter, ...args)
        })
        await archive()
      }
      assert.equal(attempts, 2)
      assert.equal(await activeLogins(user.id), 0)
      await restore(user.id).expect(200)
      for (const retired of [session, rotated].filter(Boolean)) {
        await send('get', auth + '/me', tokenOf(retired)).expect(401)
        await refresh(cookieOf(retired)).expect(401)
      }
    })
  }

  await t.test('rolls back creation when the required audit write fails', async (t) => {
    const input = profile()
    t.mock.method(Audit, 'create', async () => {
      throw Object.assign(new Error('Audit unavailable'), { http: 409 })
    })
    await call('post', 'teachers', null, input).expect(409)
    assert.equal(await User.countDocuments({ email: input.email }), 0)
  })

  for (const role of ['parent', 'student']) {
    for (const archiveFirst of [true, false]) {
      await t.test(`ParentLink and ${role} archive serialize when ${archiveFirst ? 'archive' : 'link'} commits first`, async (t) => {
        const parent = await makeUser({ ...profile(), role: 'parent' })
        const student = await makeUser({ ...profile(), role: 'student' })
        const target = role === 'parent' ? parent : student
        const pair = { parentId: parent.id, studentId: student.id }
        const prior = await ParentLink.create({ ...pair, relation: 'guardian', archived: true })
        const link = () => send('post', parentLinksPath, token, { ...pair, relation: 'guardian' })
        const archive = () => call('delete', 'users', target.id, { reason: 'Archive reference race' })
        if (archiveFirst) {
          const update = User.updateOne
          let attempts = 0
          t.mock.method(User, 'updateOne', async function (filter, ...args) {
            if (String(filter._id) === target.id && ++attempts === 1) {
              // Establish the reference transaction's snapshot before the competing archive.
              assert.ok(await User.exists(filter))
              await archive().expect(200)
            }
            return update.call(this, filter, ...args)
          })
          await link().expect(400)
          assert.equal(attempts, 2)
          assert.equal(await ParentLink.countDocuments(pair), 1)
          assert.equal((await User.findById(target.id)).archived, true)
          const other = role === 'parent' ? student : parent
          assert.equal((await User.findById(other.id)).__v, other.__v)
        } else {
          const save = User.prototype.save
          let created
          t.mock.method(User.prototype, 'save', async function (...args) {
            if (this.id === target.id && this.archived && !created) {
              created = await link().expect(201)
            }
            return save.apply(this, args)
          })
          await archive().expect(409)
          assert.ok(created)
          assert.notEqual(created.body.data._id, prior.id)
          assert.equal(await ParentLink.countDocuments({ ...pair, archived: false }), 1)
          assert.equal((await User.findById(target.id)).archived, false)
          assert.deepEqual((await User.findById(target.id)).updatedAt, target.updatedAt)
          assert.equal((await User.findById(target.id)).__v, target.__v + 1)
        }
      })
    }
  }

})

test('ParentLink operations with isolated transactions', { timeout: 90000 }, async (t) => {
  const uri = await startReplica(t)
  if (!uri) return
  assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/schoolhub_test\?replicaSet=test$/)
  env.MONGODB_URI = uri
  await connect()
  assert.equal(ParentLink.db.name, 'schoolhub_test')
  const admin = profile()
  const actor = await makeUser({ ...admin, role: 'admin' })
  const token = (await login(admin).expect(200)).body.data.accessToken

  const parentInput = profile()
  const parent = await makeUser({ ...parentInput, role: 'parent' })
  const student = await makeUser({ ...profile(), role: 'student' })
  const pair = { parentId: parent.id, studentId: student.id }
  const body = { ...pair, relation: 'guardian' }
  const create = (input = body) => send('post', parentLinksPath, token, input)
  const list = () => send('get', parentLinksPath, token)
  const archive = (id, reason) =>
    send('delete', parentLinksPath + '/' + id, token, { reason })
  const editLink = (id, body) => send('patch', parentLinksPath + '/' + id, token, body)
  const restoreLink = (id, body = { reason: 'Checked' }) => send('post', parentLinksPath + '/' + id + '/restore', token, body)

  await t.test('denies non-admin access to all six operations', async () => {
    const nonAdmin = (await login(parentInput).expect(200)).body.data.accessToken
    await send('get', parentLinksPath, nonAdmin).expect(403)
    await send('get', parentLinksPath + '/browse', nonAdmin).expect(403)
    await send('post', parentLinksPath, nonAdmin, body).expect(403)
    await send('delete', parentLinksPath + '/' + absentId, nonAdmin, {
      reason: 'Not allowed',
    }).expect(403)
    await send('patch', parentLinksPath + '/' + absentId, nonAdmin, {
      relation: 'guardian', expectedRelation: 'parent', reason: 'Not allowed',
    }).expect(403)
    await send('post', parentLinksPath + '/' + absentId + '/restore', nonAdmin, {
      reason: 'Not allowed',
    }).expect(403)
    assert.equal(await ParentLink.countDocuments(pair), 0)
  })

  await t.test('edits and restores a link with reasoned audit and active-pair enforcement', async () => {
    const target = { parentId: (await makeUser({ ...profile(), role: 'parent' })).id, studentId: student.id }
    const original = (await create({ ...target, relation: 'guardian' }).expect(201)).body.data
    const url = parentLinksPath + '/' + original._id
    const edit = { relation: 'Family contact', expectedRelation: 'guardian', reason: 'Verified relationship' }
    await send('patch', url, token, { ...edit, parentId: parent.id }).expect(400)
    const updated = (await send('patch', url, token, edit).expect(200)).body.data
    assert.equal(updated.parentId, target.parentId)
    assert.equal(updated.studentId, target.studentId)
    assert.equal(updated.relation, edit.relation)
    await send('patch', url, token, edit).expect(409)
    const audit = await Audit.findOne({ target: original._id, action: 'PATCH /admin/parent-links/:id', reason: edit.reason })
    assert.deepEqual(JSON.parse(audit.before), { relation: 'guardian' })
    const beforeNoop = await ParentLink.findById(original._id)
    await editLink(original._id, { ...edit, expectedRelation: edit.relation }).expect(200)
    const afterNoop = await ParentLink.findById(original._id)
    assert.equal(afterNoop.__v, beforeNoop.__v)
    assert.deepEqual(afterNoop.updatedAt, beforeNoop.updatedAt)
    assert.equal(await Audit.countDocuments({ target: original._id, action: 'PATCH /admin/parent-links/:id' }), 1)
    await archive(original._id, 'Archived for review').expect(200)
    await send('patch', url, token, { ...edit, expectedRelation: edit.relation }).expect(409)
    const duplicate = (await create({ ...target, relation: 'guardian' }).expect(201)).body.data
    await send('post', url + '/restore', token, { reason: 'Reviewed' }).expect(409)
    await archive(duplicate._id, 'Duplicate archived').expect(200)
    const restored = (await send('post', url + '/restore', token, { reason: 'Reviewed' }).expect(200)).body.data
    assert.equal(restored.archived, false)
    assert.equal(restored.archiveReason, undefined)
    assert.equal(restored.relation, edit.relation)
    await send('post', url + '/restore', token, { reason: 'Reviewed' }).expect(409)
    assert.equal(await Audit.countDocuments({ target: original._id, action: 'POST /admin/parent-links/:id/restore', reason: 'Reviewed' }), 1)
    await archive(original._id, 'Fixture cleanup').expect(200)
  })

  await t.test('rejects bad requests, missing links and ineligible linked accounts', async () => {
    const edit = { relation: 'Caregiver', expectedRelation: 'guardian', reason: 'Checked' }
    await editLink('bad-id', edit).expect(400)
    await restoreLink('bad-id').expect(400)
    await editLink(absentId, edit).expect(404)
    await restoreLink(absentId).expect(404)
    for (const invalid of [{ relation: ' ' }, { reason: undefined }, { studentId: student.id }]) {
      await editLink(absentId, { ...edit, ...invalid }).expect(400)
    }
    await restoreLink(absentId, {}).expect(400)
    await restoreLink(absentId, { reason: 'Checked', parentId: parent.id }).expect(400)
    const inactive = await makeUser({ ...profile(), role: 'parent', archived: true })
    for (const parentId of [inactive.id, student.id, absentId]) {
      const link = await ParentLink.create({ parentId, studentId: student.id, relation: 'guardian' })
      await editLink(link.id, edit).expect(404)
      await archive(link.id, 'Invalid fixture archived').expect(200)
      await restoreLink(link.id).expect(404)
      assert.equal((await ParentLink.findById(link.id)).archived, true)
    }
  })

  await t.test('competing edits from the same relation cannot overwrite the winning edit', async () => {
    const guardian = await makeUser({ ...profile(), role: 'parent' })
    const { _id } = (await create({ ...body, parentId: guardian.id }).expect(201)).body.data
    const responses = await Promise.all(['Guardian A', 'Guardian B'].map((relation) =>
      editLink(_id, { relation, expectedRelation: 'guardian', reason: 'Concurrent edit' })))
    assert.deepEqual(responses.map(({ status }) => status).sort(), [200, 409])
    assert.equal((await ParentLink.findById(_id)).relation, responses.find(({ status }) => status === 200).body.data.relation)
    assert.equal(await Audit.countDocuments({ target: _id, action: 'PATCH /admin/parent-links/:id' }), 1)
  })

  await t.test('an archive committed before edit save prevents the edit from succeeding', async (testContext) => {
    const guardian = await makeUser({ ...profile(), role: 'parent' })
    const { _id } = (await create({ ...body, parentId: guardian.id }).expect(201)).body.data
    const save = ParentLink.prototype.save
    let archived = false
    testContext.mock.method(ParentLink.prototype, 'save', async function (...args) {
      if (this.id === _id && !this.archived && !archived) {
        archived = true
        await archive(_id, 'Concurrent archive').expect(200)
      }
      return save.apply(this, args)
    })
    await editLink(_id, { relation: 'Caregiver', expectedRelation: 'guardian', reason: 'Concurrent edit' }).expect(409)
    const final = await ParentLink.findById(_id)
    assert.equal(final.archived, true)
    assert.equal(final.relation, 'guardian')
    assert.equal(await Audit.countDocuments({ target: _id, action: 'PATCH /admin/parent-links/:id' }), 0)
  })

  await t.test('an account archived during restoration leaves the relationship archived', async (testContext) => {
    const guardian = await makeUser({ ...profile(), role: 'parent' })
    const link = await ParentLink.create({ parentId: guardian.id, studentId: student.id, relation: 'guardian', archived: true, archiveReason: 'Held' })
    const update = User.updateOne
    let attempts = 0
    testContext.mock.method(User, 'updateOne', async function (filter, ...args) {
      if (String(filter._id) === guardian.id && ++attempts === 1) {
        assert.ok(await User.exists(filter))
        await send('delete', adminPath('parents') + '/' + guardian.id, token, { reason: 'Concurrent account archive' }).expect(200)
      }
      return update.call(this, filter, ...args)
    })
    await restoreLink(link.id).expect(404)
    assert.equal(attempts, 2)
    assert.equal((await ParentLink.findById(link.id)).archived, true)
    assert.equal(await Audit.countDocuments({ target: link.id, action: 'POST /admin/parent-links/:id/restore' }), 0)
  })

  await t.test('rolls back edit and restore when auditing fails', async (testContext) => {
    const target = { parentId: (await makeUser({ ...profile(), role: 'parent' })).id, studentId: student.id }
    const { _id: id } = (await create({ ...target, relation: 'guardian' }).expect(201)).body.data
    const url = parentLinksPath + '/' + id
    const writeAudit = Audit.create
    testContext.mock.method(Audit, 'create', function (event) {
      if (event.target === id && event.reason === 'Simulate audit failure') throw new Error('Synthetic audit failure')
      return writeAudit.call(this, event)
    })
    const reason = 'Simulate audit failure'
    await send('patch', url, token, { relation: 'Parent', expectedRelation: 'guardian', reason }).expect(500)
    assert.equal((await ParentLink.findById(id)).relation, 'guardian')
    await archive(id, 'Archiving fixture').expect(200)
    await send('post', url + '/restore', token, { reason }).expect(500)
    assert.equal((await ParentLink.findById(id)).archived, true)
  })

  await t.test('concurrent restore and create preserve a single active pair', async () => {
    const target = { parentId: (await makeUser({ ...profile(), role: 'parent' })).id, studentId: student.id }
    const { _id: id } = (await create({ ...target, relation: 'guardian' }).expect(201)).body.data
    await archive(id, 'Archiving fixture').expect(200)
    const responses = await Promise.all([
      send('post', parentLinksPath + '/' + id + '/restore', token, { reason: 'Reviewed' }),
      create({ ...target, relation: 'guardian' }),
    ])
    assert.equal(responses.filter((response) => [200, 201].includes(response.status)).length, 1)
    assert.equal(responses.filter((response) => response.status === 409).length, 1)
    const active = await ParentLink.find({ ...target, archived: false })
    assert.equal(active.length, 1)
    await archive(active[0].id, 'Fixture cleanup').expect(200)
  })

  await t.test('rejects invalid IDs, roles, unavailable accounts and relation input', async () => {
    const inactive = await makeUser({ ...profile(), role: 'parent', archived: true })
    for (const input of [
      { ...body, parentId: 'bad-id' },
      { ...body, studentId: 'bad-id' },
      { ...body, parentId: student.id },
      { ...body, studentId: parent.id },
      { ...body, studentId: absentId },
      { ...body, parentId: inactive.id },
      { ...body, relation: ' ' },
      pair,
      { ...body, archived: true },
    ]) {
      await create(input).expect(400)
    }
    assert.equal(await ParentLink.countDocuments(pair), 0)
    await archive('bad-id', 'Invalid ID').expect(400)
    await archive(absentId, 'Missing relationship').expect(404)
  })

  await t.test('creates, lists, audits, archives and recreates the relationship', async () => {
    const created = (await create({ ...body, relation: ' guardian ' }).expect(201))
      .body.data
    const stored = await ParentLink.findById(created._id)
    assert.ok(stored)
    assert.equal(String(stored.parentId), pair.parentId)
    assert.equal(String(stored.studentId), pair.studentId)
    assert.equal(stored.relation, 'guardian')
    assert.equal(stored.archived, false)
    assertPrivate(created)
    await linked(pair.parentId, pair.studentId)
    await create().expect(409)

    const activeList = (await list().expect(200)).body
    assert.ok(Array.isArray(activeList.data))
    assert.ok(!Object.hasOwn(activeList, 'pagination'))
    assert.ok(activeList.data.some((row) => row._id === created._id))
    assert.ok(activeList.data.every((row) => row.archived === false))
    await send('get', parentLinksPath + '?page=1', token).expect(400)

    await archive(created._id).expect(400)
    await archive(created._id, ' ').expect(400)
    const archived = await archive(created._id, ' Relationship ended ').expect(200)
    assert.equal(archived.body.data.archived, true)
    assert.equal(archived.body.data.archiveReason, 'Relationship ended')
    await archive(created._id, 'Do not replace history').expect(404)
    const history = await ParentLink.findById(created._id)
    assert.equal(history.archived, true)
    assert.equal(history.archiveReason, 'Relationship ended')
    const current = (await list().expect(200)).body.data
    assert.ok(current.every((row) => row._id !== created._id))
    await assert.rejects(() => linked(pair.parentId, pair.studentId), { http: 403 })

    const audits = await Audit.find({ target: created._id })
    assert.equal(audits.length, 2)
    const byAction = new Map(audits.map((entry) => [entry.action, entry]))
    for (const action of ['POST /admin/parent-links', 'DELETE /admin/parent-links/:id']) {
      assert.equal(String(byAction.get(action)?.actorId), actor.id)
    }
    assert.equal(byAction.get('DELETE /admin/parent-links/:id').reason, 'Relationship ended')

    const replacement = (await create().expect(201)).body.data
    assert.notEqual(replacement._id, created._id)
    assert.equal(await ParentLink.countDocuments({ ...pair, archived: false }), 1)
    assert.equal(await ParentLink.countDocuments({ ...pair, archived: true }), 1)
    await linked(pair.parentId, pair.studentId)
    const browse = (query) => send('get', parentLinksPath + '/browse', token).query(query)
    const archivedPage = (await browse({ ...pair, id: created._id, status: 'archived' }).expect(200)).body
    assert.deepEqual(archivedPage.data.map(({ _id }) => _id), [created._id])
    assert.equal(archivedPage.pagination.total, 1)
    const first = (await browse({ ...pair, status: 'all', sort: 'oldest', limit: 1 }).expect(200)).body
    assert.deepEqual(first.data.map(({ _id }) => _id), [created._id])
    assert.equal(first.pagination.totalPages, 2)
    const second = (await browse({ ...pair, status: 'all', sort: 'oldest', limit: 1, page: 2 }).expect(200)).body
    assert.deepEqual(second.data.map(({ _id }) => _id), [replacement._id])
    assert.deepEqual((await browse({ id: absentId }).expect(200)).body.data, [])
    await browse({ relation: 'guardian' }).expect(400)
  })

  await t.test('concurrent duplicate requests leave exactly one active link', async () => {
    const other = await makeUser({ ...profile(), role: 'student' })
    const input = { ...body, studentId: other.id }
    // Race the same guardian pair to check active-link uniqueness across transactions.
    const responses = await Promise.all([create(input), create(input)])
    assert.deepEqual(responses.map((response) => response.status).sort(), [201, 409])
    assert.equal(await ParentLink.countDocuments({
      parentId: pair.parentId, studentId: other.id, archived: false,
    }), 1)
  })

  await t.test('audit failure rolls back link creation and archival', async (t) => {
    const other = await makeUser({ ...profile(), role: 'student' })
    const activeLink = (await create({ ...body, studentId: other.id }).expect(201))
      .body.data
    const fresh = await makeUser({ ...profile(), role: 'student' })
    t.mock.method(Audit, 'create', async () => {
      throw Object.assign(new Error('Audit unavailable'), { http: 409 })
    })
    await create({ ...body, studentId: fresh.id }).expect(409)
    assert.equal(await ParentLink.countDocuments({
      parentId: pair.parentId, studentId: fresh.id,
    }), 0)
    await archive(activeLink._id, 'Audit should fail').expect(409)
    const unchanged = await ParentLink.findById(activeLink._id)
    assert.equal(unchanged.archived, false)
    assert.equal(unchanged.archiveReason, undefined)
  })
})

test('administrative credential resets on an isolated replica', { timeout: 90000 }, async (t) => {
  const uri = await startReplica(t)
  if (!uri) return
  assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/schoolhub_test\?replicaSet=test$/)
  env.MONGODB_URI = uri
  await connect()
  assert.equal(User.db.name, 'schoolhub_test')

  const getLimiter = (path) => authRouter.stack.find(({ route }) => route?.path === path)
    .route.stack.find(({ handle }) => typeof handle.resetKey === 'function').handle
  t.beforeEach(() => {
    for (const path of ['/auth/login', '/auth/refresh']) {
      const limiter = getLimiter(path)
      for (const key of ['127.0.0.1', '::ffff:127.0.0.1', '::/56']) limiter.resetKey(key)
    }
  })

  async function fixture(role = 'student', options = {}) {
    const { password, ...fields } = profile()
    const user = await User.create({
      ...fields, role, passwordHash: await bcrypt.hash(password, 4), ...options,
    })
    return { user, email: user.email, password }
  }

  const admin = await fixture('admin')
  const adminSession = await login(admin).expect(200)
  const adminToken = tokenOf(adminSession)
  const newPassword = secret()
  const resetBody = { newPassword, reason: '  Approved reset  ' }
  const reset = (target, body = resetBody, token = adminToken) => send('patch', resetPath(target), token, body)
  const profileFor = (session) => send('get', auth + '/me', tokenOf(session))
  const archive = (target) => send('delete', adminPath('users') + '/' + target, adminToken, { reason: 'Archive race' })
  const selfChange = (session, target, password) => send('patch', auth + '/password', tokenOf(session), {
    currentPassword: target.password, newPassword: password,
  })

  async function assertRetired(session) {
    await profileFor(session).expect(401)
    await refresh(cookieOf(session)).expect(401)
  }

  function beforeUserSave(testContext, target, field, competingOperation) {
    const save = User.prototype.save
    let attempts = 0
    testContext.mock.method(User.prototype, 'save', async function (...args) {
      if (this.id === target && this.isModified(field) && ++attempts === 1) await competingOperation()
      return save.apply(this, args)
    })
    return () => assert.ok(attempts > 0, 'The competing operation must run at the User write boundary')
  }

  for (const role of ['student', 'teacher', 'parent']) {
    await t.test(`resets an active ${role} and retires only the target sessions`, async () => {
      const target = await fixture(role)
      const unrelated = await fixture('parent')
      const unrelatedSession = await login(unrelated).expect(200)
      const before = await login(target).expect(200)
      const another = await login(target).expect(200)
      const result = await reset(target.user.id).expect(200)
      assert.deepEqual(result.body, { success: true, message: 'OK', data: null })
      assert.ok(!result.headers['set-cookie'])
      const stored = await User.findById(target.user.id)
      for (const key of ['id', 'role', 'name', 'email', 'phone', 'archived', 'archiveReason'])
        assert.equal(stored[key], target.user[key])
      assert.equal(await activeLogins(target.user.id), 0)
      await assertRetired(before)
      await assertRetired(another)
      await profileFor(adminSession).expect(200)
      await profileFor(unrelatedSession).expect(200)
      await login(target).expect(401)
      await login({ ...target, password: newPassword }).expect(200)
      const events = await Audit.find({ action: 'PATCH /admin/users/:id/password', target: target.user.id })
      assert.equal(events.length, 1)
      const [event] = events
      assert.equal(String(event.actorId), admin.user.id)
      assert.equal(event.reason, 'Approved reset')
      assert.equal(event.before, undefined)
      const record = JSON.stringify(event)
      for (const material of [target.password, newPassword, tokenOf(before), cookieOf(before).split('=')[1]])
        assert.ok(!record.includes(material))
    })
  }

  await t.test('enforces authorization, target state and strict credentials and reason', async () => {
    const target = await fixture()
    const peer = await fixture('admin')
    const archived = await fixture('student', { archived: true })
    const studentSession = await login(target).expect(200)
    await reset(target.user.id, resetBody, tokenOf(studentSession)).expect(403)
    await reset(admin.user.id).expect(403)
    await reset(peer.user.id).expect(403)
    await reset(archived.user.id).expect(404)
    await reset(absentId).expect(404)
    await reset('malformed').expect(400)
    for (const body of [
      { newPassword },
      { ...resetBody, reason: ' ' },
      { ...resetBody, reason: false },
      { ...resetBody, reason: 'x'.repeat(181) },
      { ...resetBody, reason: 'Note: ' + newPassword },
      { ...resetBody, newPassword: ' ' + newPassword + ' ', reason: newPassword },
      { ...resetBody, newPassword: 'x'.repeat(11) },
      { ...resetBody, newPassword: 'é'.repeat(37) },
      { ...resetBody, confirmation: newPassword },
    ]) await reset(target.user.id, body).expect(400)
    await reset(target.user.id).query({ reason: 'unsupported' }).expect(400)
    await profileFor(studentSession).expect(200)
    assert.equal(await Audit.countDocuments({
      action: 'PATCH /admin/users/:id/password',
      target: { $in: [target.user.id, peer.user.id, archived.user.id, admin.user.id, absentId] },
    }), 0)
  })

  await t.test('audit failure rolls back the credential and revocation together', async (t) => {
    const target = await fixture()
    const before = await login(target).expect(200)
    const create = Audit.create
    t.mock.method(Audit, 'create', async function (event) {
      if (event.action === 'PATCH /admin/users/:id/password') {
        assert.equal(await activeLogins(target.user.id), 0)
        throw Object.assign(new Error('Audit unavailable'), { http: 409 })
      }
      return create.call(this, event)
    })
    await reset(target.user.id).expect(409)
    await profileFor(before).expect(200)
    await refresh(cookieOf(before)).expect(200)
    await login(target).expect(200)
    await login({ ...target, password: newPassword }).expect(401)
    assert.equal(await Audit.countDocuments({ target: target.user.id, action: 'PATCH /admin/users/:id/password' }), 0)
  })

  for (const resetFirst of [true, false]) {
    await t.test(`reset and login serialize when ${resetFirst ? 'reset' : 'login'} commits first`, async (t) => {
      const target = await fixture()
      if (resetFirst) {
        const compare = bcrypt.compare
        let resetCommitted = false
        t.mock.method(bcrypt, 'compare', async (...args) => {
          const valid = await compare(...args)
          assert.equal(valid, true)
          await reset(target.user.id).expect(200)
          resetCommitted = true
          return valid
        }, { times: 1 })
        const denied = await login(target).expect(401)
        assert.ok(resetCommitted)
        assert.ok(!denied.headers['set-cookie'])
      } else {
        let signedIn
        const crossed = beforeUserSave(t, target.user.id, 'passwordHash', async () => {
          signedIn = await login(target).expect(200)
        })
        await reset(target.user.id).expect(200)
        crossed()
        await assertRetired(signedIn)
      }
      assert.equal(await activeLogins(target.user.id), 0)
      await login({ ...target, password: newPassword }).expect(200)
    })

    await t.test(`reset and refresh serialize when ${resetFirst ? 'reset' : 'refresh'} commits first`, async (t) => {
      const target = await fixture()
      const before = await login(target).expect(200)
      let attempts = 0
      if (resetFirst) {
        const claim = Login.findOneAndUpdate
        t.mock.method(Login, 'findOneAndUpdate', async function (...args) {
          if (++attempts === 1) {
            assert.equal(await activeLogins(target.user.id), 1)
            await reset(target.user.id).expect(200)
          }
          return claim.apply(this, args)
        })
        const denied = await refresh(cookieOf(before)).expect(401)
        assert.ok(!denied.headers['set-cookie'])
      } else {
        const revoke = Login.updateMany
        let rotated
        t.mock.method(Login, 'updateMany', async function (filter, ...args) {
          if (String(filter.userId) === target.user.id && ++attempts === 1) {
            rotated = await refresh(cookieOf(before)).expect(200)
          }
          return revoke.call(this, filter, ...args)
        })
        await reset(target.user.id).expect(200)
        await assertRetired(rotated)
      }
      assert.equal(attempts, 2)
      assert.equal(await activeLogins(target.user.id), 0)
      await assertRetired(before)
    })

    await t.test(`self-change and reset serialize when ${resetFirst ? 'reset' : 'self-change'} commits first`, async (t) => {
      const target = await fixture()
      const before = await login(target).expect(200)
      const selfPassword = secret()
      const crossed = beforeUserSave(t, target.user.id, 'passwordHash', async () => {
        if (resetFirst) await reset(target.user.id).expect(200)
        else await selfChange(before, target, selfPassword).expect(200)
      })
      if (resetFirst) await selfChange(before, target, selfPassword).expect(401)
      else await reset(target.user.id).expect(409)
      crossed()
      await assertRetired(before)
      const accepted = resetFirst ? newPassword : selfPassword
      const rejected = resetFirst ? selfPassword : newPassword
      await login({ ...target, password: rejected }).expect(401)
      await login({ ...target, password: accepted }).expect(200)
    })

    await t.test(`archive and reset serialize when ${resetFirst ? 'reset' : 'archive'} commits first`, async (t) => {
      const target = await fixture()
      const before = await login(target).expect(200)
      const crossed = beforeUserSave(t, target.user.id, resetFirst ? 'archived' : 'passwordHash', async () => {
        if (resetFirst) await reset(target.user.id).expect(200)
        else await archive(target.user.id).expect(200)
      })
      if (resetFirst) await archive(target.user.id).expect(200)
      else await reset(target.user.id).expect(404)
      crossed()
      const stored = await User.findById(target.user.id).select('+passwordHash')
      assert.equal(stored.archived, true)
      assert.equal(await bcrypt.compare(resetFirst ? newPassword : target.password, stored.passwordHash), true)
      await assertRetired(before)
    })
  }

  await t.test('a competing reset cannot overwrite the credential committed by another reset', async (t) => {
    const target = await fixture()
    const winner = secret()
    const crossed = beforeUserSave(t, target.user.id, 'passwordHash', () =>
      reset(target.user.id, { newPassword: winner, reason: 'Winning reset' }).expect(200))
    await reset(target.user.id).expect(409)
    crossed()
    await login({ ...target, password: newPassword }).expect(401)
    await login({ ...target, password: winner }).expect(200)
    const events = await Audit.find({ target: target.user.id, action: 'PATCH /admin/users/:id/password' })
    assert.deepEqual(events.map(({ reason }) => reason), ['Winning reset'])
  })
})
