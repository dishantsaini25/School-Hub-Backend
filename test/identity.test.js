import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { devNull } from 'node:os'
import test from 'node:test'
import bcrypt from 'bcryptjs'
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
const { connect, env } = await import('../src/config.js')
const { contract } = await import('../src/http.js')
const { makeUser } = await import('../src/identity/routes.js')
const { Audit, ParentLink, User } = await import('../src/identity/models.js')
const { AcademicSession, Allocation, Class, Enrollment, Section, Subject } =
  await import('../src/academics/models.js')

const api = request(app)
const auth = '/api/v1/auth'
const groups = {
  users: 'admin',
  students: 'student',
  teachers: 'teacher',
  parents: 'parent',
}
const adminPath = (group) => '/api/v1/admin/' + group
const profile = () => ({
  name: 'Test account',
  email: secret() + '@school.test',
  password: secret(),
  phone: '1234567890',
})
const login = ({ email, password }) =>
  api.post(auth + '/login').send({ email, password })
const send = (method, path, token, body) => {
  const req = api[method](path).auth(token, { type: 'bearer' })
  return body === undefined ? req : req.send(body)
}
const assertPrivate = (account) => {
  for (const field of ['password', 'passwordHash', 'tokenHash'])
    assert.ok(!Object.hasOwn(account, field), field + ' must stay private')
}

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

test('account management with isolated transactions', { timeout: 90000 }, async (t) => {
  const uri = await startReplica(t)
  if (!uri) return
  env.MONGODB_URI = uri
  await connect()

  const admin = profile()
  const actor = await makeUser({ ...admin, role: 'admin', passwordHash: 'override' })
  const token = (await login(admin).expect(200)).body.data.accessToken
  const call = (method, group, id, body) =>
    send(method, adminPath(group) + (id ? '/' + id : ''), token, body)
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
  })

  await t.test('rolls back creation when the required audit write fails', async (t) => {
    const input = profile()
    t.mock.method(Audit, 'create', async () => {
      throw Object.assign(new Error('Audit unavailable'), { http: 409 })
    })
    await call('post', 'teachers', null, input).expect(409)
    assert.equal(await User.countDocuments({ email: input.email }), 0)
  })
})
