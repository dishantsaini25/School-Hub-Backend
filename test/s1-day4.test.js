import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { devNull } from 'node:os'
import test from 'node:test'
import mongoose from 'mongoose'
import request from 'supertest'
import { startReplica } from './replica.js'

Object.assign(process.env, {
  DOTENV_CONFIG_PATH: devNull,
  DOTENV_PATH: devNull,
  NODE_ENV: 'test',
  MONGODB_URI: '',
  JWT_SECRET: randomBytes(32).toString('hex'),
  PORTAL: 'http://localhost:5173',
  SITE: 'http://localhost:3000',
  RAZORPAY_KEY_ID: '',
})

const { app } = await import('../src/app.js')
const { connect } = await import('../src/config/database.js')
const { env } = await import('../src/config/env.js')
const { Media } = await import('../src/models/media.model.js')

const read = (path) => request(app).get('/api/v1/public/' + path)
const lists = ['gallery', 'notices', 'events', 'faqs', 'settings']
const cms = (name) => mongoose.model('CMS_' + name)
const content = { title: 'School update', body: 'Public school content', status: 'published' }
const when = new Date('2026-01-02T00:00:00Z')
const older = new Date('2026-01-01T00:00:00Z')
const internal = { archiveReason: 'Internal note' }
const providerIdentity = {
  accountScope: 'synthetic-school', assetId: 'synthetic-stable-asset',
  resourceType: 'image', deliveryType: 'upload',
}

function publicContent(row) {
  return {
    _id: row.id,
    title: row.title,
    body: row.body,
    status: 'published',
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

async function expectData(path, data) {
  const { body } = await read(path).expect(200)
  assert.deepEqual(body, { success: true, message: 'OK', data })
}

function orderedRows(fields = {}) {
  return [
    { ...content, ...fields, ...internal, updatedAt: when },
    { ...content, ...fields, ...internal, updatedAt: when },
    { ...content, ...fields, ...internal, updatedAt: older },
    { ...content, ...fields, status: 'draft' },
    { ...content, ...fields, archived: true, ...internal },
  ]
}

test('public CMS reads on an isolated replica', { timeout: 90000 }, async (t) => {
  const uri = await startReplica(t)
  assert.ok(uri, 'The public CMS integration tests require a disposable replica')
  assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/schoolhub_test\?replicaSet=test$/)
  env.MONGODB_URI = uri
  await connect()

  await t.test('empty lists and independent homepage categories', async () => {
    for (const path of lists) await expectData(path, [])
    await expectData('home', { heroes: [], notices: [], events: [] })
    const event = await cms('events').create({ ...content, date: '2026-03-01', ...internal })
    await expectData('home', {
      heroes: [], notices: [], events: [{ ...publicContent(event), date: event.date }],
    })
    await cms('events').deleteOne({ _id: event._id })
  })

  await t.test('all seven reads reject extra body and query fields', async () => {
    for (const path of [...lists, 'home', 'pages/school']) {
      await read(path).query({ extra: 'invalid' }).expect(400)
      await read(path).send({ extra: 'invalid' }).expect(400)
    }
  })

  await t.test('page lookup is strict and never exposes unavailable pages', async () => {
    const [page] = await cms('pages').insertMany([
      { ...content, slug: 'school', ...internal },
      { ...content, slug: 'draft', status: 'draft' },
      { ...content, slug: 'archived', archived: true, ...internal },
      { ...content, slug: 'school', archived: true, ...internal },
    ])
    await expectData('pages/school', { ...publicContent(page), slug: 'school' })
    await read('pages/Invalid_Slug').expect(400)
    await read('pages/' + 'a'.repeat(61)).expect(400)
    for (const slug of ['draft', 'archived', 'missing']) await read('pages/' + slug).expect(404)
  })

  let notices
  await t.test('notices, FAQs and settings filter and sort with timestamp ties', async () => {
    for (const name of ['notices', 'faqs', 'settings']) {
      const [first, second, third] = await cms(name).insertMany(orderedRows())
      const expected = [second, first, third].map(publicContent)
      await expectData(name, expected)
      if (name === 'notices') notices = expected
    }
  })

  let events
  await t.test('events sort by update time and ID while retaining event date', async () => {
    const dates = ['2026-04-01', '2026-02-01', '2026-12-01', '2026-03-01', '2026-05-01']
    const rows = await cms('events').insertMany(orderedRows().map((row, index) =>
      ({ ...row, date: dates[index] })))
    events = [rows[1], rows[0], rows[2]].map((row) => ({ ...publicContent(row), date: row.date }))
    await expectData('events', events)
  })

  await t.test('gallery and home include only active linked images with URL projection', async () => {
    const [image, archived] = await Media.insertMany([
      { url: 'https://media.school.test/public.png', publicId: 'private-id', providerIdentity, ...internal },
      { url: 'https://media.school.test/archived.png', publicId: 'archived-id', archived: true },
    ])
    const [gallery, heroes] = await Promise.all(['gallery', 'heroes'].map(async (name) => {
      const [first, second, third] = await cms(name).insertMany([
        ...orderedRows({ imageId: image._id }),
        { ...content, imageId: archived._id },
        { ...content, imageId: new mongoose.Types.ObjectId() },
      ])
      return [second, first, third].map((row) => ({
        ...publicContent(row),
        imageId: { url: image.url },
      }))
    }))
    await expectData('gallery', gallery)
    await expectData('home', { heroes, notices, events })
  })
})

test('admin media management on an isolated replica', { timeout: 90000 }, async (t) => {
  env.MONGODB_URI = await startReplica(t)
  assert.ok(env.MONGODB_URI)
  assert.match(env.MONGODB_URI, /^mongodb:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/schoolhub_test\?replicaSet=test$/)
  await connect()
  const indexes = await Media.collection.indexes()
  assert.deepEqual(indexes.map(({ key }) => key), [{ _id: 1 }, { archived: 1, createdAt: -1, _id: -1 }])

  const { v2: cloudinary } = await import('cloudinary')
  const { Writable } = await import('node:stream')
  const { Audit } = await import('../src/models/audit.model.js')
  const { cmsRouter } = await import('../src/routers/cms.router.js')
  const { makeUser } = await import('../src/services/identity.service.js')
  const mediaPath = '/api/v1/admin/media'
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aQZsAAAAASUVORK5CYII=',
    'base64',
  )

  let providerResult = { secure_url: 'https://media.school.test/upload.png', public_id: 'synthetic-asset' }
  let providerError
  let accountScope = providerIdentity.accountScope
  t.mock.method(cloudinary, 'config', () => ({
    cloud_name: accountScope, api_key: 'synthetic-config-key', api_secret: 'synthetic-config-secret',
  }))
  const providerMetadata = {
    asset_id: providerIdentity.assetId, resource_type: providerIdentity.resourceType, type: providerIdentity.deliveryType,
  }
  const uploads = t.mock.method(cloudinary.uploader, 'upload_stream', (options, callback) =>
    new Writable({
      write(chunk, encoding, done) {
        assert.deepEqual(chunk, png)
        assert.deepEqual(options, { resource_type: 'image', asset_folder: 'schoolhub' })
        callback(providerError, providerResult)
        done()
      },
    }),
  ).mock
  const deletes = t.mock.method(cloudinary.uploader, 'destroy', () => {
    assert.fail('Media management must never delete a provider asset')
  }).mock

  async function signIn(role) {
    const credentials = { email: role + '@school.test', password: randomBytes(32).toString('hex') }
    const actor = await makeUser({ ...credentials, name: 'Media test account', role })
    const { body } = await request(app).post('/api/v1/auth/login').send(credentials).expect(200)
    return { actor, token: body.data.accessToken }
  }

  const admin = await signIn('admin')
  const teacher = await signIn('teacher')
  const route = cmsRouter.stack.find(({ route }) => route.path === '/admin/media' && route.methods.post)
  const quota = route.route.stack[0].handle
  function resetQuota() {
    for (const key of ['127.0.0.1', '::ffff:127.0.0.1', '::/56']) quota.resetKey(key)
  }

  const send = (method, path = mediaPath, token = admin.token) => {
    const call = request(app)[method](path)
    return token ? call.auth(token, { type: 'bearer' }) : call
  }
  const attach = (call, field = 'file', bytes = png, contentType = 'image/png') =>
    call.attach(field, bytes, { filename: 'synthetic.png', contentType })
  const upload = () => attach(send('post'))
  const internalError = { success: false, code: 'INTERNAL', message: 'INTERNAL', fieldErrors: {} }
  const uploadAudit = { action: 'POST /admin/media' }
  const providerDiagnostics = (logs) => logs.calls
    .map(({ arguments: args }) => args)
    .filter(([label]) => label === 'Media provider diagnostic')

  await t.test('auth precedes multipart parsing for guests and non-admins', async () => {
    for (const [token, status] of [['', 401], [teacher.token, 403]]) {
      await attach(send('post', mediaPath, token), 'wrong-field').expect(status)
      await send('get', mediaPath, token).expect(status)
      await send('delete', mediaPath + '/invalid', token).expect(status)
    }
    assert.equal(uploads.callCount(), 0)
  })

  await t.test('rejects malformed multipart, fields, sizes, MIME and query before uploading', async () => {
    resetQuota()
    await send('post').set('Content-Type', 'multipart/form-data').send('bad framing').expect(400)
    await send('post').expect(400)
    await attach(send('post'), 'wrong-field').expect(400)
    await attach(attach(send('post'))).expect(400)
    await attach(send('post').field('title', 'unexpected')).expect(400)
    await attach(send('post'), 'file', Buffer.alloc(0)).expect(400)
    await attach(send('post'), 'file', Buffer.alloc(5000001)).expect(400)
    await attach(send('post'), 'file', png, 'image/gif').expect(400)
    await attach(send('post'), 'file', Buffer.from('fake PNG')).expect(400)
    await attach(send('post').query({ extra: 'invalid' })).expect(400)
    assert.equal(uploads.callCount(), 0)
      assert.equal(await Media.countDocuments(), 0)
  })

  await t.test('enforces exactly ten requests per upload window', async () => {
    resetQuota()
    for (let attempt = 0; attempt < 10; attempt++) {
      await send('post').expect(400)
    }
    const { body } = await upload().expect(429)
    assert.equal(body.code, 'LIMIT')
    assert.equal(uploads.callCount(), 0)
  })

  await t.test('provider failure and invalid provider results never persist or disclose details', async (failure) => {
    const privateDetail = 'synthetic-private-provider-sentinel'
    const valid = providerResult
    const rejected = (properties) => Object.assign(new Error(privateDetail), properties)
    const cases = [
      ['provider rejection', rejected({ http_code: 400 }), 'provider-rejection', 400],
      ['authorization rejection', rejected({ http_code: 403 }), 'authorization-rejection', 403],
      ['connection reset', rejected({ code: 'ECONNRESET' }), 'connection-reset'],
      ['DNS failure', rejected({ code: 'ENOTFOUND' }), 'dns-failure'],
      ['timeout', rejected({ name: 'TimeoutError', http_code: 499 }), 'timeout', 499],
      ['unknown code', rejected({ code: privateDetail }), 'unknown-failure'],
      ...[99, 600, 500.5, '401'].map((status) => [
        'invalid status ' + JSON.stringify(status),
        rejected({ http_code: status }),
        'unknown-failure',
      ]),
    ]

    async function verifyFailure(context, expected, { error, result = valid, loggerFails = false } = {}) {
      resetQuota()
      const logs = context.mock.method(console, 'error', (label) => {
        if (loggerFails && label === 'Media provider diagnostic') throw new Error(privateDetail)
      }).mock
      const before = uploads.callCount()
      providerError = error
      providerResult = result
      try {
        const response = await upload().expect(500, internalError)
        assert.deepEqual(providerDiagnostics(logs), [['Media provider diagnostic', expected]])
        assert.doesNotMatch(response.text, new RegExp(privateDetail))
        assert.doesNotMatch(JSON.stringify(logs.calls.map(({ arguments: args }) => args)), new RegExp(privateDetail))
        assert.equal(uploads.callCount(), before + 1)
        assert.equal(await Media.countDocuments(), 0)
        assert.equal(await Audit.countDocuments(uploadAudit), 0)
      } finally {
        providerError = undefined
        providerResult = valid
      }
    }

    for (const [label, error, category, upstreamStatus] of cases) {
      await failure.test(label, async (context) => {
        const expected = { stage: 'upload', category }
        if (upstreamStatus !== undefined) expected.upstreamStatus = upstreamStatus
        await verifyFailure(context, expected, { error })
      })
    }

    await failure.test('invalid provider responses use the response-validation stage', async (context) => {
      for (const result of [
        { ...valid, secure_url: 'http://media.school.test/upload.png' },
        { ...valid, secure_url: 'https://test:' + privateDetail + '@media.school.test/upload.png' },
        { ...valid, public_id: ' ' },
        { public_id: valid.public_id },
      ]) {
        await context.test('rejects invalid metadata', (attempt) =>
          verifyFailure(attempt, { stage: 'response-validation', category: 'invalid-response' }, { result }),
        )
      }
    })

    for (const [kind, classification] of [['resource', { resource_type: 'video' }], ['delivery', { type: 'authenticated' }]]) {
      await failure.test('rejects unsupported provider ' + kind + ' classification without exposing identity', async (context) => {
        await verifyFailure(context, {
          stage: 'response-validation', category: 'unsupported-classification', outcome: 'potential-orphan',
        }, { result: { ...valid, ...providerMetadata, asset_id: privateDetail, ...classification } })
      })
    }

    await failure.test('a throwing logger cannot replace the provider failure', (context) =>
      verifyFailure(context, { stage: 'upload', category: 'unknown-failure' }, {
        error: rejected({}),
        loggerFails: true,
      }),
    )
  })

  let media
  await t.test('commits one Media row and audit after a retried transaction and one upload', async (retry) => {
    resetQuota()
    const logs = retry.mock.method(console, 'error', () => {}).mock
    const before = uploads.callCount()
    let auditCalls = 0
    const create = Audit.create
    const attempts = retry.mock.method(Audit, 'create', function (doc) {
      if (++auditCalls === 1) {
        const error = new mongoose.mongo.MongoServerError({ message: 'synthetic retry' })
        error.addErrorLabel('TransientTransactionError')
        throw error
      }
      return create.call(this, doc)
    }).mock
    providerResult = { ...providerResult, ...providerMetadata, cloud_name: 'untrusted-response-scope' }
    const { body } = await upload().expect(201)
    assert.equal(uploads.callCount() - before, 1)
    assert.deepEqual(providerDiagnostics(logs), [])
    assert.equal(attempts.callCount(), 2)
    assert.equal(await Media.countDocuments(), 1)
    media = await Media.findById(body.data._id)
    assert.equal(media.url, providerResult.secure_url)
    assert.equal(media.publicId, providerResult.public_id)
    assert.deepEqual(body, { success: true, message: 'OK', data: JSON.parse(JSON.stringify(media)) })
    const stored = await Media.findById(media.id).select('+providerIdentity').lean()
    assert.deepEqual(stored.providerIdentity, providerIdentity)
    const audits = await Audit.find(uploadAudit)
    assert.equal(audits.length, 1)
    assert.equal(audits[0].target, media.id)
    assert.equal(String(audits[0].actorId), admin.actor.id)
  })

  await t.test('rolls back a failed write and logs only a redacted orphan identity', async (failure) => {
    resetQuota()
    const before = uploads.callCount()
    failure.mock.method(Audit, 'create', () => {
      throw new Error('synthetic audit failure')
    })
    const logs = failure.mock.method(console, 'error', () => {}).mock
    const valid = providerResult
    providerResult = { ...valid, public_id: 'synthetic-orphan' }
    try {
      await upload().expect(500, internalError)
      assert.equal(uploads.callCount() - before, 1)
      assert.equal(await Media.countDocuments(), 1)
      assert.equal(await Audit.countDocuments(uploadAudit), 1)
      assert.deepEqual(providerDiagnostics(logs), [])
      const orphanLogs = logs.calls.filter(({ arguments: args }) =>
        args[0] === 'Media upload requires reconciliation')
      const { digest } = await import('../src/utils/crypto.util.js')
      assert.equal(orphanLogs.length, 1)
      assert.deepEqual(orphanLogs[0].arguments, [
        'Media upload requires reconciliation', digest(providerResult.public_id),
      ])
    } finally {
      providerResult = valid
    }
  })

  await t.test('keeps uploads compatible when provider identity cannot be established', async (compatibility) => {
    const valid = providerResult
    const trustedScope = accountScope
    const { asset_id, resource_type, type, ...legacy } = valid
    const cases = [
      ['absent metadata', legacy, trustedScope],
      ['partial metadata', { ...legacy, asset_id }, trustedScope],
      ['malformed identifier and classifications', { ...legacy, asset_id: 123, resource_type: [], type: {} }, trustedScope],
      ['malformed asset identifier alone', { ...valid, asset_id: ' bad value ' }, trustedScope],
      ['missing trusted account scope', { ...legacy, asset_id, resource_type, type }, undefined],
    ]
    for (const [label, response, scope] of cases) {
      await compatibility.test(label, async () => {
        resetQuota()
        providerResult = response
        accountScope = scope
        const prior = uploads.callCount()
        try {
          const { body } = await upload().expect(201)
          const record = await Media.findById(body.data._id).select('+providerIdentity')
          assert.equal(record.providerIdentity, undefined)
          assert.deepEqual(body.data, JSON.parse(JSON.stringify(record)))
          assert.equal(uploads.callCount(), prior + 1)
          assert.equal(await Audit.countDocuments({ ...uploadAudit, target: record.id }), 1)
          await record.deleteOne()
        } finally {
          providerResult = valid
          accountScope = trustedScope
        }
      })
    }
  })

  await t.test('validates internal identity without defaulting or coercing malformed values', async () => {
    const requiredFields = { url: media.url, publicId: media.publicId }
    for (const invalid of [null, {}, { assetId: 'partial' }, { ...providerIdentity, assetId: 123 }]) {
      await assert.rejects(new Media({ ...requiredFields, providerIdentity: invalid }).validate(), { name: 'ValidationError' })
    }
  })

  await t.test('lists active Media and audits database-only archive after references are resolved', async () => {
    const beforeUploads = uploads.callCount()
    const previouslyArchived = await Media.create({
      url: 'https://media.school.test/old.png', publicId: 'old', archived: true,
    })
    const gallery = await cms('gallery').create({ ...content, imageId: media._id })
    const hero = await cms('heroes').create({ ...content, imageId: media._id })
    const publicImage = (row) => ({ ...publicContent(row), imageId: { url: media.url } })
    await expectData('gallery', [publicImage(gallery)])
    await expectData('home', { heroes: [publicImage(hero)], notices: [], events: [] })
    await send('get').expect(200, { success: true, message: 'OK', data: [JSON.parse(JSON.stringify(media))] })
    const { publicId, ...catalogRow } = JSON.parse(JSON.stringify(media))
    assert.equal(publicId, media.publicId)
    await send('get', mediaPath + '/catalog').query({ id: media.id }).expect(200, {
      success: true, message: 'OK', data: [catalogRow], pagination: { page: 1, limit: 25, total: 1, totalPages: 1 },
    })
    await send('get').query({ page: 1 }).expect(400)
    await send('get').send({ extra: true }).expect(400)

    const remove = (id) => send('delete', mediaPath + '/' + id)
    const reason = { reason: 'Replace the school photo' }
    await remove('invalid').send(reason).expect(400)
    await remove(media.id).send({}).expect(400)
    await remove(media.id).send({ reason: ' ' }).expect(400)
    await remove(media.id).send({ reason: 'a'.repeat(181) }).expect(400)
    await remove(media.id).send({ ...reason, extra: true }).expect(400)
    await remove(media.id).query({ extra: true }).send(reason).expect(400)
    await remove(new mongoose.Types.ObjectId()).send(reason).expect(404)
    await remove(previouslyArchived.id).send(reason).expect(404)

    await remove(media.id).send(reason).expect(409)
    await send('delete', '/api/v1/admin/cms/heroes/' + hero.id).send(reason).expect(200)
    await remove(media.id).send(reason).expect(409)
    await send('patch', '/api/v1/admin/cms/gallery/' + gallery.id).send({ status: 'draft' }).expect(200)
    await remove(media.id).send(reason).expect(409)
    await send('delete', '/api/v1/admin/cms/gallery/' + gallery.id).send(reason).expect(200)
    assert.equal(await Audit.countDocuments({ action: 'DELETE /admin/media/:id' }), 0)
    const { body } = await remove(media.id).send(reason).expect(200)
    const archived = await Media.findById(media.id)
    const storedArchive = await Media.findById(media.id).select('+providerIdentity').lean()
    assert.deepEqual(storedArchive.providerIdentity, providerIdentity)
    assert.equal(archived.archived, true)
    assert.equal(archived.archiveReason, reason.reason)
    assert.deepEqual(body, { success: true, message: 'OK', data: JSON.parse(JSON.stringify(archived)) })
    const audits = await Audit.find({ action: 'DELETE /admin/media/:id' })
    assert.equal(audits.length, 1)
    assert.equal(audits[0].target, media.id)
    assert.equal(audits[0].reason, reason.reason)
    assert.equal(String(audits[0].actorId), admin.actor.id)
    for (const [kind, entry] of [['heroes', hero], ['gallery', gallery]]) {
      await send('post', '/api/v1/admin/cms/' + kind + '/' + entry.id + '/restore').send(reason).expect(409)
      assert.equal((await cms(kind).findById(entry.id)).archived, true)
    }
    await remove(media.id).send(reason).expect(404)
    const legacy = await Media.create({ url: media.url, publicId: 'legacy-active' })
    const legacyData = JSON.parse(JSON.stringify(legacy))
    await send('get').expect(200, { success: true, message: 'OK', data: [legacyData] })
    const { body: legacyArchive } = await remove(legacy.id).send(reason).expect(200)
    assert.equal(legacyArchive.data._id, legacy.id)
    assert.equal(legacyArchive.data.publicId, legacy.publicId)
    assert.equal(legacyArchive.data.archived, true)
    assert.equal(legacyArchive.data.providerIdentity, undefined)
    await send('get').expect(200, { success: true, message: 'OK', data: [] })
    await expectData('gallery', [])
    await expectData('home', { heroes: [], notices: [], events: [] })
    assert.equal(await cms('gallery').countDocuments(), 1)
    assert.equal(await cms('heroes').countDocuments(), 1)
    assert.equal(uploads.callCount(), beforeUploads)
    assert.equal(deletes.callCount(), 0)
  })
})

test('public enquiry submission and admin listing on an isolated replica', { timeout: 90000 }, async (t) => {
  env.MONGODB_URI = await startReplica(t)
  assert.ok(env.MONGODB_URI)
  await connect()

  const { Audit } = await import('../src/models/audit.model.js')
  const { Enquiry } = await import('../src/models/enquiry.model.js')
  const { cmsRouter } = await import('../src/routers/cms.router.js')
  const { makeUser } = await import('../src/services/identity.service.js')
  const api = request(app)
  const publicPath = '/api/v1/public/enquiries'
  const adminPath = '/api/v1/admin/enquiries'
  const example = {
    name: '  School Visitor  ',
    email: 'VISITOR@school.test',
    message: '  Please share the office hours.  ',
  }
  const normalized = { name: 'School Visitor', email: 'visitor@school.test', message: 'Please share the office hours.' }
  const action = 'POST /public/enquiries'
  const layer = cmsRouter.stack.find(({ route }) => route.path === '/public/enquiries' && route.methods.post)
  const quota = layer.route.stack[0].handle

  function resetQuota() {
    for (const key of ['127.0.0.1', '::ffff:127.0.0.1', '::/56']) quota.resetKey(key)
  }

  async function signIn(role) {
    const credentials = { email: role + '@enquiry.school.test', password: randomBytes(32).toString('hex') }
    await makeUser({ ...credentials, name: 'Enquiry test account', role })
    const { body } = await api.post('/api/v1/auth/login').send(credentials).expect(200)
    return body.data.accessToken
  }

  function list(token) {
    const call = api.get(adminPath)
    return token ? call.auth(token, { type: 'bearer' }) : call
  }

  const admin = await signIn('admin')
  const teacher = await signIn('teacher')
  const post = (body = example) => api.post(publicPath).send(body)
  const ok = (data, pagination) => ({ success: true, message: 'OK', data, pagination })

  await t.test('lists only for admins, with an empty paginated result and no public read', async () => {
    const auditCount = await Audit.countDocuments()
    await list().expect(401)
    await list(teacher).expect(403)
    await api.get(publicPath).expect(404)
    await list(admin).expect(200, ok([], { page: 1, limit: 25, total: 0, totalPages: 0 }))
    assert.equal(await Audit.countDocuments(), auditCount)
  })

  await t.test('rejects invalid and client-managed fields without persisting or auditing', async () => {
    for (const key of ['name', 'email', 'message']) {
      const missing = { ...example }
      delete missing[key]
      await post(missing).expect(400)
    }

    resetQuota()
    for (const patch of [
      { name: ' ' },
      { name: 'a'.repeat(181) },
      { email: 'invalid-email' },
      { email: 'a'.repeat(155) + '@school.test' },
      { message: ' ' },
    ]) {
      await post({ ...example, ...patch }).expect(400)
    }

    resetQuota()
    await post({ ...example, message: 'a'.repeat(2001) }).expect(400)
    await post({ ...example, phone: '1234567890' }).expect(400)
    await post({ ...example, archived: true, createdAt: '2026-01-01', actorId: admin }).expect(400)
    await post().query({ limit: 1 }).expect(400)
    assert.equal(await Enquiry.countDocuments(), 0)
    assert.equal(await Audit.countDocuments({ action }), 0)
  })

  await t.test('anon submission returns only a ticket and audits the committed retry once', async (retry) => {
    resetQuota()
    let auditCalls = 0
    const create = Audit.create
    retry.mock.method(Audit, 'create', function (doc) {
      if (++auditCalls === 1) {
        const error = new mongoose.mongo.MongoServerError({ message: 'synthetic enquiry retry' })
        error.addErrorLabel('TransientTransactionError')
        throw error
      }
      return create.call(this, doc)
    })
    const { body } = await post().expect(201)
    assert.match(body.data.ticketId, /^[a-f0-9]{24}$/)
    assert.deepEqual(body, { success: true, message: 'OK', data: { ticketId: body.data.ticketId } })
    const row = await Enquiry.findById(body.data.ticketId).lean()
    const { name, email, message, archived } = row
    assert.deepEqual({ name, email, message }, normalized)
    assert.equal(archived, false)
    assert.equal(await Enquiry.countDocuments(), 1)
    assert.equal(auditCalls, 2)
    const [audit] = await Audit.find({ action }).lean()
    assert.equal(await Audit.countDocuments({ action }), 1)
    assert.equal(audit.actorId, undefined)
    assert.equal(audit.target, undefined)
    assert.equal(audit.reason, undefined)
    assert.equal(audit.before, undefined)
    assert.deepEqual(Object.keys(audit).sort(), ['__v', '_id', 'action', 'archived', 'createdAt', 'updatedAt'])
  })

  await t.test('a failed persistence transaction rolls back and returns INTERNAL', async (failure) => {
    resetQuota()
    failure.mock.method(Audit, 'create', () => {
      throw new Error('synthetic audit persistence failure')
    })
    await post({ ...example, message: 'Abort this write.' }).expect(500, {
      success: false, code: 'INTERNAL', message: 'INTERNAL', fieldErrors: {},
    })
    assert.equal(await Enquiry.countDocuments(), 1)
    assert.equal(await Audit.countDocuments({ action }), 1)
  })

  await t.test('allows five submissions per window and rate-limits the sixth', async () => {
    resetQuota()
    for (let index = 0; index < 5; index++) await post().expect(201)
    const { body } = await post().expect(429)
    assert.equal(body.code, 'LIMIT')
    assert.equal(await Enquiry.countDocuments(), 6)
    assert.equal(await Audit.countDocuments({ action }), 6)
  })

  await t.test('validates paging and preserves newest-first ordering and reference archive eligibility', async () => {
    const timestamp = new Date('2099-01-01T00:00:00Z')
    const [first, second] = await Enquiry.insertMany([
      { ...normalized, name: 'First', createdAt: timestamp },
      { ...normalized, name: 'Second', createdAt: timestamp, archived: true },
    ])
    const auditCount = await Audit.countDocuments()
    for (const query of [{ page: 0 }, { page: 10001 }, { page: 1.5 }, { limit: 0 }, { limit: 101 }, { sort: 'asc' }]) {
      await list(admin).query(query).expect(400)
    }
    await list(admin).send({ unexpected: true }).expect(400)
    const expected = (row) => ({
      _id: row.id,
      archived: row.archived,
      name: row.name,
      email: normalized.email,
      message: normalized.message,
      createdAt: timestamp.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    })
    const paging = { limit: 1, total: 8, totalPages: 8 }
    await list(admin).query({ limit: 1 }).expect(200, ok([expected(second)], { page: 1, ...paging }))
    await list(admin).query({ limit: 1, page: 2 }).expect(200, ok([expected(first)], { page: 2, ...paging }))
    await list(admin).query({ limit: 1, page: 9 }).expect(200, ok([], { page: 9, ...paging }))
    assert.equal(await Audit.countDocuments(), auditCount)
  })
})

test('admin audit and dashboard reads on an isolated replica', { timeout: 90000 }, async (t) => {
  env.MONGODB_URI = await startReplica(t)
  assert.ok(env.MONGODB_URI)
  await connect()

  const { default: jwt } = await import('jsonwebtoken')
  const { Application } = await import('../src/models/application.model.js')
  const { Audit } = await import('../src/models/audit.model.js')
  const { Invoice } = await import('../src/models/invoice.model.js')
  const { Login } = await import('../src/models/login.model.js')
  const { User } = await import('../src/models/user.model.js')
  const syntheticSecret = 'synthetic-secret-must-never-appear'
  const objectId = () => new mongoose.Types.ObjectId()
  const api = request(app)

  async function actor(role) {
    const user = await User.create({
      name: 'Current ' + role + ' name',
      role,
      email: role + '@private.school.test',
      passwordHash: syntheticSecret,
    })
    const login = await Login.create({
      userId: user.id,
      tokenHash: randomBytes(32).toString('hex'),
      expiresAt: new Date(Date.now() + 3600000),
    })
    const token = jwt.sign({ sub: user.id, sid: login.id }, env.JWT_SECRET, {
      algorithm: 'HS256', expiresIn: '15m',
    })
    return { user, token }
  }

  const admin = await actor('admin')
  const teacher = await actor('teacher')
  function readAdmin(path, token = admin.token) {
    const call = api.get('/api/v1/admin/' + path)
    return token ? call.auth(token, { type: 'bearer' }) : call
  }

  const success = (data) => ({ success: true, message: 'OK', data })
  const paged = (rows, page, limit, total) => ({
    ...success(rows), pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  })

  await t.test('both reads enforce admin authorization and strict input', async () => {
    for (const path of ['audit-logs', 'dashboard']) {
      await readAdmin(path, '').expect(401)
      await readAdmin(path, teacher.token).expect(403)
      await readAdmin(path).send({ internal: true }).expect(400)
    }
    await readAdmin('dashboard').query({ action: 'unapproved' }).expect(400)
    await readAdmin('audit-logs').query({ action: 'unapproved' }).expect(200, paged([], 1, 25, 0))
    await readAdmin('audit-logs').query({ action: ' ' }).expect(400)
    await readAdmin('audit-logs').query({ action: 'x'.repeat(181) }).expect(400)
    await readAdmin('dashboard').query({ page: 1 }).expect(400)
    for (const query of [{ page: 0 }, { page: 10001 }, { page: 1.5 }, { limit: 0 }, { limit: 101 }]) {
      await readAdmin('audit-logs').query(query).expect(400)
    }
    assert.equal(await Audit.countDocuments(), 0)
  })

  await t.test('returns exact empty responses and supports inclusive pagination boundaries', async () => {
    await readAdmin('dashboard').expect(200, success({ students: 0, pending: 0, unpaid: 0, recent: [] }))
    await readAdmin('audit-logs').expect(200, paged([], 1, 25, 0))
    await readAdmin('audit-logs').query({ page: 10000, limit: 100 }).expect(200, paged([], 10000, 100, 0))
    await readAdmin('audit-logs').query({ page: 1, limit: 1 }).expect(200, paged([], 1, 1, 0))
    assert.equal(await Audit.countDocuments(), 0)
  })

  const [archivedActor] = await User.insertMany([
    { name: 'Archived actor name', email: 'archived@private.school.test', role: 'student', passwordHash: syntheticSecret, archived: true },
    { name: 'Active student name', email: 'active@private.school.test', role: 'student', passwordHash: syntheticSecret },
  ])
  // Resolve names at read time, including for archived users.
  await User.updateOne({ _id: admin.user._id }, { name: 'Renamed admin' })
  const missingActor = objectId()
  const auditInput = [
    { actorId: teacher.user._id, createdAt: '2026-01-03' },
    { actorId: admin.user._id, target: 'target-1', createdAt: '2026-01-03' },
    { actorId: archivedActor._id, target: 'target-2', createdAt: '2026-01-01', archived: true },
    { createdAt: '2026-01-04' },
    { actorId: missingActor, createdAt: '2026-01-01' },
    { actorId: admin.user._id, createdAt: '2026-01-02' },
  ]
  const audits = await Audit.insertMany(auditInput.map((row, index) => ({
    ...row,
    action: 'synthetic-action-' + index,
    reason: syntheticSecret,
    before: JSON.stringify({ nested: { passwordHash: syntheticSecret, refreshToken: syntheticSecret } }),
    archiveReason: syntheticSecret,
  })))
  const originalAudits = await Audit.collection.find().sort({ _id: 1 }).toArray()
  const labels = [
    'Current teacher name', 'Renamed admin', 'Archived actor name',
    'Anonymous / System', 'Unknown actor', 'Renamed admin',
  ]
  const expectedRows = audits.map((row, index) => ({
    _id: row.id,
    actorId: auditInput[index].actorId?.toString() ?? null,
    actorLabel: labels[index],
    action: 'synthetic-action-' + index,
    target: auditInput[index].target ?? null,
    createdAt: new Date(auditInput[index].createdAt).toISOString(),
  }))
  const newest = [3, 1, 0, 5, 4, 2].map((index) => expectedRows[index])
  const recent = [5, 4, 3, 2, 1].map((index) => expectedRows[index])

  await t.test('audit action filtering matches literally and preserves the projected page', async () => {
    await readAdmin('audit-logs').query({ action: expectedRows[1].action, limit: 1 })
      .expect(200, paged([expectedRows[1]], 1, 1, 1))
    await readAdmin('audit-logs').query({ action: 'unapproved', limit: 1 })
      .expect(200, paged([], 1, 1, 0))
  })

  await t.test('audit list uses the six-field DTO, both sort keys and the approved eligibility', async () => {
    await readAdmin('audit-logs').expect(200, paged(newest, 1, 25, 6))
    await readAdmin('audit-logs').query({ page: 2, limit: 2 }).expect(200, paged(newest.slice(2, 4), 2, 2, 6))
    await readAdmin('audit-logs').query({ page: 4, limit: 2 }).expect(200, paged([], 4, 2, 6))
  })

  await t.test('dashboard limits recent to five by descending ID and counts each metric independently', async () => {
    const expectDashboard = (students, pending, unpaid) =>
      readAdmin('dashboard').expect(200, success({ students, pending, unpaid, recent }))

    await expectDashboard(1, 0, 0)
    const application = {
      sessionId: objectId(),
      classId: objectId(),
      studentName: 'Synthetic student',
      guardianName: 'Synthetic guardian',
      email: 'applicant@private.school.test',
      tokenHash: syntheticSecret,
    }
    await Application.insertMany([
      { ...application, status: 'submitted' },
      { ...application, status: 'submitted', archived: true },
      { ...application, status: 'approved' },
      { ...application, status: 'rejected' },
      { ...application, status: 'enrolled' },
    ])
    await expectDashboard(1, 2, 0)

    const invoice = { head: 'Synthetic invoice', amountPaise: 3000, dueDate: '2026-12-10' }
    await Invoice.insertMany([
      { ...invoice, paid: false },
      { ...invoice, paid: false, archived: true },
      { ...invoice, paid: true },
    ])
    await expectDashboard(1, 2, 2)
  })

  await t.test('neither response leaks audit snapshots or user fields and neither read mutates records', async () => {
    const collections = [User, Login, Application, Invoice, Audit].map((model) => model.collection)
    const snapshot = () => Promise.all(collections.map((collection) => collection.find().sort({ _id: 1 }).toArray()))
    const before = await snapshot()
    const [list, dashboard] = await Promise.all([
      readAdmin('audit-logs').expect(200),
      readAdmin('dashboard').expect(200),
    ])
    assert.deepEqual(list.body.data, newest)
    assert.deepEqual(dashboard.body.data.recent, recent)
    for (const { text } of [list, dashboard]) {
      assert.ok(!text.includes(syntheticSecret))
      assert.ok(!text.includes('@private.school.test'))
      for (const key of ['reason', 'before', 'updatedAt', 'archived', '__v', 'email', 'role', 'passwordHash', 'refreshToken']) {
        assert.ok(!text.includes(JSON.stringify(key)))
      }
    }
    assert.deepEqual(await snapshot(), before)
    assert.deepEqual(await Audit.collection.find().sort({ _id: 1 }).toArray(), originalAudits)
  })
})
