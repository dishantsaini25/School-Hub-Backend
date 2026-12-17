import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { devNull } from 'node:os'
import test from 'node:test'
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
const { connect, env } = await import('../src/config.js')
const { contract } = await import('../src/http.js')
const { Media } = await import('../src/identity/cms.js')
const { Audit } = await import('../src/identity/models.js')
const { makeUser } = await import('../src/identity/routes.js')

const api = request(app)
const prefix = '/admin/cms/'
const groups = ['pages', 'heroes', 'gallery', 'notices', 'events', 'faqs', 'settings']
const absentId = '000000000000000000000001'
const draft = { title: 'School update', body: 'The school office is open.', status: 'draft' }
const send = (method, path, token, body) => {
  const req = api[method]('/api/v1' + path)
  if (token) req.auth(token, { type: 'bearer' })
  return body === undefined ? req : req.send(body)
}

test('CMS adds exactly 35 administrator routes and preserves one health route', async () => {
  const keys = contract.map(({ method, path }) => method + ' ' + path)
  assert.equal(keys.length, 84)
  assert.equal(new Set(keys).size, 84)
  assert.equal(keys.filter((key) => key === 'GET /health').length, 1)
  assert.ok(mongoose.models.Media)
  assert.ok(mongoose.models.Enquiry)
  const cms = contract.filter(({ path }) => path.startsWith(prefix))
  const expected = groups.flatMap((group) => {
    assert.ok(mongoose.models['CMS_' + group])
    const path = prefix + group
    return [
      'GET ' + path,
      'POST ' + path,
      'GET ' + path + '/:id',
      'PATCH ' + path + '/:id',
      'DELETE ' + path + '/:id',
    ]
  })
  assert.deepEqual(cms.map(({ method, path }) => method + ' ' + path).sort(), expected.sort())
  for (const { method, path, access } of cms) {
    assert.equal(access, 'admin')
    await send(method.toLowerCase(), path.replace(':id', absentId)).expect(401)
  }
})

test('CMS management with isolated transactions', { timeout: 90000 }, async (t) => {
  const uri = await startReplica(t)
  if (!uri) return
  env.MONGODB_URI = uri
  await connect()

  async function signIn(role) {
    const credentials = { email: secret() + '@school.test', password: secret() }
    const user = await makeUser({ name: 'CMS test user', role, ...credentials })
    const response = await send('post', '/auth/login', null, credentials).expect(200)
    return { user, token: response.body.data.accessToken }
  }

  const admin = await signIn('admin')
  const notices = prefix + 'notices'
  const pages = prefix + 'pages'
  const Notice = mongoose.model('CMS_notices')
  const Page = mongoose.model('CMS_pages')
  const call = (method, path, body) => send(method, path, admin.token, body)

  await t.test('denies non-admin requests and preserves existing content', async () => {
    const pupil = await signIn('student')
    const created = (await call('post', notices, draft).expect(201)).body.data
    const path = notices + '/' + created._id
    for (const [method, target, body] of [
      ['get', notices],
      ['get', path],
      ['post', notices, { ...draft, title: 'Unauthorized notice' }],
      ['patch', path, { title: 'Unauthorized edit' }],
      ['delete', path, { reason: 'Unauthorized archive' }],
    ]) {
      await send(method, target, pupil.token, body).expect(403)
    }
    await send('patch', path, null, { title: 'Anonymous edit' }).expect(401)
    await send('delete', path, null, { reason: 'Anonymous archive' }).expect(401)
    const stored = await Notice.findById(created._id)
    assert.equal(stored.title, draft.title)
    assert.equal(stored.archived, false)
    assert.equal(await Notice.countDocuments({ title: 'Unauthorized notice' }), 0)
    assert.equal(await Audit.countDocuments({ target: created._id }), 1)
  })

  await t.test('creates drafts and published content, updates, archives and audits', async () => {
    const created = (await call('post', notices, { ...draft, title: 'Draft notice' })
      .expect(201)).body.data
    assert.equal(created.status, 'draft')
    const published = (await call('post', notices, {
      ...draft, title: 'Published notice', status: 'published',
    }).expect(201)).body.data
    assert.equal(published.status, 'published')
    const path = notices + '/' + created._id
    assert.equal((await call('get', path).expect(200)).body.data.status, 'draft')
    const before = (await call('get', notices + '?page=1&limit=100').expect(200)).body
    assert.equal(before.pagination.limit, 100)
    assert.ok(before.data.some((row) => row._id === created._id))
    assert.ok(before.data.some((row) => row._id === published._id))

    const updated = (await call('patch', path, { status: 'published' }).expect(200)).body.data
    assert.equal(updated.status, 'published')
    assert.equal(updated.title, 'Draft notice')
    assert.equal(updated.body, draft.body)
    const archived = (await call('delete', path, { reason: '  Outdated  ' })
      .expect(200)).body.data
    assert.equal(archived.archived, true)
    assert.equal(archived.archiveReason, 'Outdated')
    await call('get', path).expect(404)
    await call('delete', path, { reason: 'Do not change history' }).expect(404)
    assert.equal((await Notice.findById(created._id)).archiveReason, 'Outdated')
    const after = (await call('get', notices).expect(200)).body.data
    assert.ok(after.every((row) => row._id !== created._id && row.archived === false))

    const audits = await Audit.find({ target: created._id })
    const byAction = new Map(audits.map((entry) => [entry.action, entry]))
    assert.equal(audits.length, 3)
    for (const action of [
      'POST ' + notices, 'PATCH ' + notices + '/:id', 'DELETE ' + notices + '/:id',
    ]) {
      assert.equal(String(byAction.get(action)?.actorId), admin.user.id)
    }
    assert.equal(byAction.get('DELETE ' + notices + '/:id').reason, 'Outdated')
  })

  await t.test('rejects invalid content and query input without content or audit writes', async () => {
    const record = (await call('post', notices, draft).expect(201)).body.data
    const path = notices + '/' + record._id
    const rows = await Notice.countDocuments()
    const audits = await Audit.countDocuments()
    for (const input of [
      { ...draft, title: ' ' },
      { ...draft, title: undefined },
      { ...draft, body: ' ' },
      { ...draft, body: undefined },
      { ...draft, status: 'hidden' },
      { ...draft, status: undefined },
      { ...draft, archived: true },
    ]) {
      await call('post', notices, input).expect(400)
    }
    await call('patch', path, {}).expect(400)
    await call('patch', path, { archived: true }).expect(400)
    await call('delete', path, {}).expect(400)
    await call('get', notices + '?limit=101').expect(400)
    await call('get', notices + '?status=draft').expect(400)
    await call('post', pages, { ...draft, slug: 'Invalid Slug' }).expect(400)
    await call('post', prefix + 'events', { ...draft, date: '2026-02-30' }).expect(400)
    assert.equal(await Notice.countDocuments(), rows)
    assert.equal(await Page.countDocuments(), 0)
    assert.equal(await mongoose.model('CMS_events').countDocuments(), 0)
    assert.equal(await Audit.countDocuments(), audits)
    assert.equal((await Notice.findById(record._id)).archived, false)
    const event = (await call('post', prefix + 'events', { ...draft, date: '2028-02-29' })
      .expect(201)).body.data
    assert.equal(event.date, '2028-02-29')
  })

  await t.test('enforces active slug uniqueness and allows reuse after archival', async () => {
    const page = { ...draft, slug: 'office-hours' }
    const created = (await call('post', pages, page).expect(201)).body.data
    assert.equal(created.slug, page.slug)
    await call('post', pages, page).expect(409)

    const race = { ...draft, slug: 'term-dates' }
    const responses = await Promise.all([call('post', pages, race), call('post', pages, race)])
    assert.deepEqual(responses.map((response) => response.status).sort(), [201, 409])
    assert.equal(await Page.countDocuments({ slug: race.slug, archived: false }), 1)

    await call('delete', pages + '/' + created._id, { reason: 'Replaced' }).expect(200)
    const replacement = (await call('post', pages, page).expect(201)).body.data
    assert.notEqual(replacement._id, created._id)
    assert.equal(await Page.countDocuments({ slug: page.slug, archived: false }), 1)
    assert.equal(await Page.countDocuments({ slug: page.slug, archived: true }), 1)
    assert.equal((await Page.findById(created._id)).archiveReason, 'Replaced')
  })

  await t.test('heroes and gallery require active Media on creation and update', async () => {
    const media = await Media.create({ url: 'https://media.example.test/image', publicId: 'image' })
    const replacement = await Media.create({
      url: 'https://media.example.test/replacement', publicId: 'replacement',
    })
    const archived = await Media.create({
      url: 'https://media.example.test/archived', publicId: 'archived', archived: true,
    })
    for (const group of ['heroes', 'gallery']) {
      const path = prefix + group
      await call('post', path, draft).expect(400)
      await call('post', path, { ...draft, imageId: 'bad-id' }).expect(400)
      await call('post', path, { ...draft, imageId: absentId }).expect(404)
      await call('post', path, { ...draft, imageId: archived.id }).expect(404)
      const created = (await call('post', path, { ...draft, imageId: media.id })
        .expect(201)).body.data
      assert.equal(created.imageId, media.id)
      const detail = path + '/' + created._id
      await call('patch', detail, { imageId: 'bad-id' }).expect(400)
      await call('patch', detail, { imageId: absentId }).expect(404)
      await call('patch', detail, { imageId: archived.id }).expect(404)
      assert.equal((await call('get', detail).expect(200)).body.data.imageId, media.id)
      const updated = (await call('patch', detail, { imageId: replacement.id })
        .expect(200)).body.data
      assert.equal(updated.imageId, replacement.id)
    }
  })

  await t.test('audit failure rolls back creation and archival', async (t) => {
    const existing = (await call('post', notices, draft).expect(201)).body.data
    const title = 'Rolled back notice'
    const audits = await Audit.countDocuments()
    t.mock.method(Audit, 'create', async () => {
      throw Object.assign(new Error('Audit unavailable'), { http: 409 })
    })
    await call('post', notices, { ...draft, title }).expect(409)
    assert.equal(await Notice.countDocuments({ title }), 0)
    await call('delete', notices + '/' + existing._id, { reason: 'Audit should fail' })
      .expect(409)
    const stored = await Notice.findById(existing._id)
    assert.equal(stored.archived, false)
    assert.equal(stored.archiveReason, undefined)
    assert.equal(await Audit.countDocuments(), audits)
  })
})
