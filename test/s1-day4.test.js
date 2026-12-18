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
      { url: 'https://media.school.test/public.png', publicId: 'private-id', ...internal },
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
