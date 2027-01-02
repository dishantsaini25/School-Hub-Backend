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
const { connect } = await import('../src/config/database.js')
const { env } = await import('../src/config/env.js')
const { contract } = await import('../src/contracts/index.js')
const { Media } = await import('../src/models/media.model.js')
const { Audit } = await import('../src/models/audit.model.js')
const { Enquiry } = await import('../src/models/enquiry.model.js')
const { listEnquiries } = await import('../src/services/enquiry.service.js')
const { listEnquiriesSchema } = await import('../src/validators/cms.validator.js')
const { makeUser } = await import('../src/services/identity.service.js')

test('Enquiry search normalizes exact inputs and filters before bounded pagination', async (t) => {
  const reference = 'ABCDEF'.repeat(4)
  const row = { _id: reference.toLowerCase(), email: 'sender@example.test', archived: true }
  const find = t.mock.method(Enquiry, 'find', () => {
    const query = {
      clone: () => ({ countDocuments: async () => 3 }),
      sort: (value) => { assert.deepEqual(value, { createdAt: -1, _id: -1 }); return query },
      skip: (value) => { assert.equal(value, 2); return query },
      limit: (value) => { assert.equal(value, 2); return Promise.resolve([row]) },
    }
    return query
  })
  const params = listEnquiriesSchema.query.parse({
    reference, email: ' SENDER@example.test ', status: 'archived', page: '2', limit: '2',
  })
  assert.deepEqual(await listEnquiries({ query: params }), {
    rows: [row], pagination: { page: 2, limit: 2, total: 3, totalPages: 2 },
  })
  assert.deepEqual(find.mock.calls[0].arguments, [row])
  assert.deepEqual(listEnquiriesSchema.query.parse({}), { page: 1, limit: 25, status: 'all' })
})

test('Enquiry search rejects malformed, unsupported and oversized filters', () => {
  for (const invalid of [{ reference: '.*' }, { reference: { $ne: null } }, { email: ['x@y.test'] },
    { email: 'not-email' }, { email: 'a'.repeat(161) + '@example.test' }, { status: 'draft' },
    { namePrefix: 'test' }, { page: 10001 }, { limit: 0 }, { limit: 101 }]) {
    assert.equal(listEnquiriesSchema.query.safeParse(invalid).success, false)
  }
})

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

function enquiryPlan(explain) {
  const cursor = explain.stages?.find((stage) => stage.$cursor)?.$cursor ?? explain
  const plan = cursor.queryPlanner.winningPlan.queryPlan ?? cursor.queryPlanner.winningPlan
  const steps = []
  function visit(node) {
    if (!node || typeof node !== 'object') return
    if (node.stage) steps.push(node.indexName ? node.stage + ':' + node.indexName : node.stage)
    for (const value of Object.values(node)) visit(value)
  }
  visit(plan)
  const { totalKeysExamined: keys, totalDocsExamined: docs, nReturned: returned } = cursor.executionStats
  return { steps, keys, docs, returned, resultRows: explain.stages?.at(-1)?.nReturned ?? returned }
}

test('Enquiry discovery with an isolated replica', { timeout: 90000 }, async (t) => {
  const uri = await startReplica(t)
  if (!uri) return
  assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/schoolhub_test\?replicaSet=test$/)
  env.MONGODB_URI = uri
  await connect()
  assert.equal(Enquiry.db.name, 'schoolhub_test')
  assert.equal(Enquiry.db.host, '127.0.0.1')
  // Exercise the deferred query indexes explicitly on this owned replica only.
  await Enquiry.createIndexes()

  async function signIn(role) {
    const credentials = { email: secret() + '@school.test', password: secret() }
    await makeUser({ name: 'Enquiry test user', role, ...credentials })
    return (await send('post', '/auth/login', null, credentials).expect(200)).body.data.accessToken
  }
  const admin = await signIn('admin')
  const student = await signIn('student')
  const route = '/admin/enquiries'
  const search = (params = {}) => send('get', route, admin).query(params)
  const email = 'visitor@example.test'
  const subject = { name: 'Synthetic visitor', email: 'VISITOR@example.test', message: 'Test enquiry' }
  const created = await send('post', '/public/enquiries', null, subject).expect(201)
  const reference = created.body.data.ticketId
  assert.match(reference, /^[a-f0-9]{24}$/)
  const saved = await Enquiry.findById(reference)
  assert.equal(saved.email, email)
  assert.equal(saved.name, subject.name)
  const createdAt = new Date('2026-01-01T00:00:00.000Z')
  const fixtures = Array.from({ length: 3000 }, (_, i) => ({
    name: 'Synthetic visitor ' + i, email: i < 12 ? email : 'other' + i + '@example.test',
    archived: i % 3 === 0, createdAt, updatedAt: createdAt, message: 'Synthetic enquiry',
  }))
  await Enquiry.collection.insertMany(fixtures)
  const legacy = await Enquiry.collection.insertOne({
    name: 'Legacy import', email: 'VISITOR@EXAMPLE.TEST', archived: false,
    createdAt, updatedAt: createdAt, message: 'Imported outside the public API',
  })

  await t.test('applies exact filters before pagination and preserves default visibility and order', async () => {
    const baseline = (await search().expect(200)).body
    assert.equal(baseline.pagination.total, 3002)
    assert.equal(baseline.data.length, 25)
    assert.equal(baseline.data[0]._id, reference)
    assert.ok(baseline.data.some((row) => row.archived))
    const exact = (await search({ reference: reference.toUpperCase() }).expect(200)).body
    assert.deepEqual(exact.data.map(({ _id }) => _id), [reference])
    const any = (await search({ email: '  VISITOR@EXAMPLE.TEST  ' }).expect(200)).body
    assert.equal(any.pagination.total, 13)
    assert.ok(any.data.every((row) => row.email === email))
    const matches = fixtures.slice(0, 12).filter((row) => row.archived).map((row) => String(row._id)).sort().reverse()
    const subset = (await search({ email, status: 'archived', page: 2, limit: 2 }).expect(200)).body
    assert.deepEqual(subset.pagination, { page: 2, limit: 2, total: 4, totalPages: 2 })
    assert.deepEqual(subset.data.map(({ _id }) => _id), matches.slice(2))
    const active = (await search({ email, status: 'active' }).expect(200)).body
    assert.equal(active.pagination.total, 9)
    assert.ok(active.data.every((row) => !row.archived))
    const empty = (await search({ reference, email: 'unmatched@example.test' }).expect(200)).body
    assert.deepEqual(empty.data, [])
    assert.equal(empty.pagination.totalPages, 0)
    assert.equal((await search({ reference: String(legacy.insertedId) }).expect(200)).body.data[0].email, 'VISITOR@EXAMPLE.TEST')
    assert.ok(!any.data.some((row) => row._id === String(legacy.insertedId)))
  })

  await t.test('denies unauthorized readers and rejects unsupported query input', async () => {
    await send('get', route, null).expect(401)
    await send('get', route, student).expect(403)
    for (const invalid of [{ reference: '.*' }, { email: 'invalid' }, { 'email[$ne]': 'x' },
      { status: 'draft' }, { namePrefix: 'Vis' }, { page: 10001 }, { limit: 101 }]) {
      await search(invalid).expect(400)
    }
  })

  await t.test('verifies the created indexes and captures execution plans without hints', async (testContext) => {
    const indexes = await Enquiry.collection.indexes()
    assert.deepEqual(indexes.map(({ key }) => key), [
      { _id: 1 }, { email: 1, createdAt: -1, _id: -1 },
      { archived: 1, createdAt: -1, _id: -1 }, { createdAt: -1, _id: -1 },
    ])
    const cases = [
      ['default', {}, 'createdAt_-1__id_-1'],
      ['reference', { _id: saved._id }, null],
      ['email', { email }, 'email_1_createdAt_-1__id_-1'],
      ['active', { archived: false }, 'archived_1_createdAt_-1__id_-1'],
      ['archived', { archived: true }, 'archived_1_createdAt_-1__id_-1'],
      ['combined-active', { email, archived: false }, 'email_1_createdAt_-1__id_-1'],
      ['combined-archived', { email, archived: true }, 'email_1_createdAt_-1__id_-1'],
    ]
    for (const [name, filter, index] of cases) {
      const list = enquiryPlan(await Enquiry.find(filter).sort({ createdAt: -1, _id: -1 }).limit(25).explain('executionStats'))
      const count = enquiryPlan(await Enquiry.aggregate([{ $match: filter }, { $count: 'total' }]).explain('executionStats'))
      testContext.diagnostic(JSON.stringify({ name, list, count }))
      if (index) assert.ok(list.steps.some((step) => step === 'IXSCAN:' + index), JSON.stringify(list))
      assert.ok(!list.steps.includes('COLLSCAN'), JSON.stringify(list))
      if (name === 'reference') assert.deepEqual([list.docs, list.returned], [1, 1])
      else assert.ok(!list.steps.includes('SORT'), JSON.stringify(list))
    }
  })
})

test('CMS retains its 35 administrator routes and adds six editorial restores', async () => {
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
      ...(group === 'settings' ? [] : ['POST ' + path + '/:id/restore']),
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
    // Concurrent creates exercise the database uniqueness constraint even if both requests pass validation.
    const responses = await Promise.all([call('post', pages, race), call('post', pages, race)])
    assert.deepEqual(responses.map((response) => response.status).sort(), [201, 409])
    assert.equal(await Page.countDocuments({ slug: race.slug, archived: false }), 1)

    await call('delete', pages + '/' + created._id, { reason: 'Replaced' }).expect(200)
    const replacement = (await call('post', pages, page).expect(201)).body.data
    assert.notEqual(replacement._id, created._id)
    assert.equal(await Page.countDocuments({ slug: page.slug, archived: false }), 1)
    assert.equal(await Page.countDocuments({ slug: page.slug, archived: true }), 1)
    assert.equal((await Page.findById(created._id)).archiveReason, 'Replaced')
    await call('post', pages + '/' + created._id + '/restore', { reason: 'Restore original' }).expect(409)
  })

  await t.test('six editorial restorations preserve IDs and require separate publication', async () => {
    const media = await Media.create({ url: 'https://media.example.test/fixture', publicId: 'editorial-fixture' })
    for (const group of groups.filter((item) => item !== 'settings')) {
      const collection = prefix + group
      const body = { ...draft, title: 'Review.[fixture]', status: 'published' }
      if (group === 'pages') body.slug = 'restoration-fixture'
      if (group === 'heroes' || group === 'gallery') body.imageId = media.id
      if (group === 'events') body.date = '2026-09-10'
      const { data } = (await call('post', collection, body).expect(201)).body
      const detail = collection + '/' + data._id
      await call('delete', detail, { reason: 'Archive for review' }).expect(200)
      const page = await call('get', collection).query({
        status: 'archived', publication: 'published', q: 'review.[', id: data._id, sort: 'titleAsc',
      }).expect(200)
      assert.deepEqual(page.body.data.map(({ _id }) => _id), [data._id])
      const restored = (await call('post', detail + '/restore', { reason: 'Reopen draft' }).expect(200)).body.data
      assert.equal(restored._id, data._id)
      assert.equal(restored.status, 'draft')
      assert.equal(restored.archived, false)
      assert.equal(restored.archiveReason, undefined)
      await call('post', detail + '/restore', { reason: 'Duplicate' }).expect(409)
      assert.equal(await Audit.countDocuments({ action: 'POST ' + collection + '/:id/restore', target: data._id }), 1)
    }
    await send('get', '/public/pages/restoration-fixture').expect(404)
    const publicGallery = await send('get', '/public/gallery').expect(200)
    assert.ok(!publicGallery.body.data.some(({ title }) => title === 'Review.[fixture]'))
    await call('get', prefix + 'events').query({ dateFrom: '2026-10-01', dateTo: '2026-09-01' }).expect(400)
  })

  await t.test('Media catalog and audit discovery expose safe projections and retain the active Media array', async () => {
    const media = await Media.create({ url: 'https://media.example.test/catalog', publicId: 'fixture-private-id' })
    const archived = await Media.create({ url: 'https://media.example.test/old', publicId: 'old', archived: true })
    const existing = (await call('get', '/admin/media').expect(200)).body
    assert.ok(Array.isArray(existing.data))
    assert.equal(existing.pagination, undefined)
    assert.ok(existing.data.every((row) => !row.archived))
    const catalog = (await call('get', '/admin/media/catalog').query({ status: 'all', id: archived.id }).expect(200)).body
    assert.equal(catalog.pagination.total, 1)
    assert.equal(catalog.data[0]._id, archived.id)
    assert.equal(catalog.data[0].publicId, undefined)
    await call('get', '/admin/media/catalog').query({ q: 'private' }).expect(400)
    const action = 'GET /synthetic-audit'
    await Audit.create({ actorId: admin.user.id, action, reason: 'private', before: 'private' })
    const audit = (await call('get', '/admin/audit-logs').query({ actorId: admin.user.id, action, sort: 'oldest' }).expect(200)).body
    assert.equal(audit.pagination.total, 1)
    assert.equal(audit.data[0].actorLabel, admin.user.name)
    assert.equal(audit.data[0].before, undefined)
    assert.equal(audit.data[0].reason, undefined)
    await call('get', '/admin/audit-logs').query({ dateFrom: '2026-02-01', dateTo: '2026-01-01' }).expect(400)
    const hero = (await call('post', prefix + 'heroes', { ...draft, imageId: media.id }).expect(201)).body.data
    await call('delete', '/admin/media/' + media.id, { reason: 'Blocked by draft' }).expect(409)
    await call('patch', prefix + 'heroes/' + hero._id, { status: 'published' }).expect(200)
    await call('delete', '/admin/media/' + media.id, { reason: 'Blocked by publication' }).expect(409)
    const pupil = await signIn('student')
    await send('get', '/admin/media/catalog', pupil.token).expect(403)
    await send('get', '/admin/audit-logs', pupil.token).expect(403)
  })

  for (const group of ['heroes', 'gallery']) {
    for (const mutation of ['create', 'edit', 'restore']) {
      for (const archiveFirst of [true, false]) {
        await t.test(`Media archive versus ${group} ${mutation}, ${archiveFirst ? 'archive' : 'editorial write'} first`, async (st) => {
          const catalog = prefix + group
          const media = await Media.create({ url: 'https://media.example.test/race', publicId: secret() })
          const previous = await Media.create({ url: 'https://media.example.test/earlier', publicId: secret() })
          const Model = mongoose.model('CMS_' + group)
          const record = mutation !== 'create' && await Model.create({
            ...draft, imageId: mutation === 'restore' ? media.id : previous.id, archived: mutation === 'restore',
          })
          const archive = () => call('delete', '/admin/media/' + media.id, { reason: 'Archive race' })
          const write = () => mutation === 'create' ? call('post', catalog, { ...draft, imageId: media.id })
            : mutation === 'edit' ? call('patch', catalog + '/' + record.id, { imageId: media.id })
              : call('post', catalog + '/' + record.id + '/restore', { reason: 'Restore race' })
          if (archiveFirst) {
            const update = Media.updateOne
            st.mock.method(Media, 'updateOne', async function (...args) {
              await archive().expect(200)
              return update.apply(this, args)
            }, { times: 1 })
            await write().expect(mutation === 'restore' ? 409 : 404)
          } else {
            const save = Media.prototype.save
            st.mock.method(Media.prototype, 'save', async function (...args) {
              await write().expect(mutation === 'create' ? 201 : 200)
              return save.apply(this, args)
            }, { times: 1 })
            await archive().expect(409)
          }
          assert.equal(await Model.countDocuments({ imageId: media.id, archived: false }), archiveFirst ? 0 : 1)
        })
      }
    }
  }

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
    const archived = await Notice.create({ ...draft, status: 'published', archived: true })
    const audits = await Audit.countDocuments()
    t.mock.method(Audit, 'create', async () => {
      throw Object.assign(new Error('Audit unavailable'), { http: 409 })
    })
    await call('post', notices, { ...draft, title }).expect(409)
    assert.equal(await Notice.countDocuments({ title }), 0)
    await call('delete', notices + '/' + existing._id, { reason: 'Audit should fail' })
      .expect(409)
    await call('post', notices + '/' + archived.id + '/restore', { reason: 'Restore audit should fail' }).expect(409)
    const unrestored = await Notice.findById(archived.id)
    assert.equal(unrestored.archived, true)
    assert.equal(unrestored.status, 'published')
    const stored = await Notice.findById(existing._id)
    assert.equal(stored.archived, false)
    assert.equal(stored.archiveReason, undefined)
    assert.equal(await Audit.countDocuments(), audits)
  })
})
