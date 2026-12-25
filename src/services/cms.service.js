import { active } from '../utils/records.util.js'
import { check } from '../utils/error.util.js'
import { discover, inclusiveDates } from './resourceDiscovery.service.js'
import { Media } from '../models/media.model.js'
import { CMS_pages } from '../models/cmsPage.model.js'
import { CMS_heroes } from '../models/cmsHero.model.js'
import { CMS_gallery } from '../models/cmsGallery.model.js'
import { CMS_notices } from '../models/cmsNotice.model.js'
import { CMS_events } from '../models/cmsEvent.model.js'
import { CMS_faqs } from '../models/cmsFaq.model.js'
import { CMS_settings } from '../models/cmsSetting.model.js'
import { archiveRecord, restoreRecord, saveRecord, scopedFind } from './crud.service.js'
import { runWrite } from './write.service.js'

// A syntactically valid image ID can still refer to missing or archived media.
async function validateMediaReference(doc, status = 404) {
  const result = await Media.updateOne({ _id: doc.imageId, ...active }, { $inc: { __v: 1 } }, { timestamps: false })
  check(result.modifiedCount === 1, status, 'Media unavailable')
}

function discoverEditorial(Model, query, { slug = false, events = false } = {}) {
  const filter = query.publication ? { status: query.publication } : {}
  if (events && (query.dateFrom || query.dateTo)) filter.date = inclusiveDates(query.dateFrom, query.dateTo)
  return discover(Model, query, {
    filter, prefixFields: slug ? ['title', 'slug'] : ['title'],
    sorts: { titleAsc: { title: 1, _id: 1 }, ...(events && { dateAsc: { date: 1, _id: 1 } }) },
  })
}

export function listCmsPages({ query }) {
  return discoverEditorial(CMS_pages, query, { slug: true })
}

export function getCmsPage(input) {
  return scopedFind(CMS_pages, input)
}

export function createCmsPage(input) {
  return runWrite(input, { action: 'POST /admin/cms/pages' }, (attempt) =>
    saveRecord(CMS_pages, attempt),
  )
}

export function updateCmsPage(input) {
  return runWrite(input, { action: 'PATCH /admin/cms/pages/:id' }, (attempt) =>
    saveRecord(CMS_pages, attempt),
  )
}

export function archiveCmsPage(input) {
  return runWrite(input, { action: 'DELETE /admin/cms/pages/:id' }, (attempt) =>
    archiveRecord(CMS_pages, attempt),
  )
}

export function listCmsHeroes({ query }) {
  return discoverEditorial(CMS_heroes, query)
}

export function getCmsHero(input) {
  return scopedFind(CMS_heroes, input)
}

export function createCmsHero(input) {
  return runWrite(input, { action: 'POST /admin/cms/heroes' }, (attempt) =>
    saveRecord(CMS_heroes, attempt, { validate: (doc) => validateMediaReference(doc) }),
  )
}

export function updateCmsHero(input) {
  return runWrite(input, { action: 'PATCH /admin/cms/heroes/:id' }, (attempt) =>
    saveRecord(CMS_heroes, attempt, { validate: (doc) => validateMediaReference(doc) }),
  )
}

export function archiveCmsHero(input) {
  return runWrite(input, { action: 'DELETE /admin/cms/heroes/:id' }, (attempt) =>
    archiveRecord(CMS_heroes, attempt),
  )
}

export function listCmsGalleryItems({ query }) {
  return discoverEditorial(CMS_gallery, query)
}

export function getCmsGalleryItem(input) {
  return scopedFind(CMS_gallery, input)
}

export function createCmsGalleryItem(input) {
  return runWrite(input, { action: 'POST /admin/cms/gallery' }, (attempt) =>
    saveRecord(CMS_gallery, attempt, { validate: (doc) => validateMediaReference(doc) }),
  )
}

export function updateCmsGalleryItem(input) {
  return runWrite(input, { action: 'PATCH /admin/cms/gallery/:id' }, (attempt) =>
    saveRecord(CMS_gallery, attempt, { validate: (doc) => validateMediaReference(doc) }),
  )
}

export function archiveCmsGalleryItem(input) {
  return runWrite(input, { action: 'DELETE /admin/cms/gallery/:id' }, (attempt) =>
    archiveRecord(CMS_gallery, attempt),
  )
}

export function listCmsNotices({ query }) {
  return discoverEditorial(CMS_notices, query)
}

export function getCmsNotice(input) {
  return scopedFind(CMS_notices, input)
}

export function createCmsNotice(input) {
  return runWrite(input, { action: 'POST /admin/cms/notices' }, (attempt) =>
    saveRecord(CMS_notices, attempt),
  )
}

export function updateCmsNotice(input) {
  return runWrite(input, { action: 'PATCH /admin/cms/notices/:id' }, (attempt) =>
    saveRecord(CMS_notices, attempt),
  )
}

export function archiveCmsNotice(input) {
  return runWrite(input, { action: 'DELETE /admin/cms/notices/:id' }, (attempt) =>
    archiveRecord(CMS_notices, attempt),
  )
}

export function listCmsEvents({ query }) {
  return discoverEditorial(CMS_events, query, { events: true })
}

export function getCmsEvent(input) {
  return scopedFind(CMS_events, input)
}

export function createCmsEvent(input) {
  return runWrite(input, { action: 'POST /admin/cms/events' }, (attempt) =>
    saveRecord(CMS_events, attempt),
  )
}

export function updateCmsEvent(input) {
  return runWrite(input, { action: 'PATCH /admin/cms/events/:id' }, (attempt) =>
    saveRecord(CMS_events, attempt),
  )
}

export function archiveCmsEvent(input) {
  return runWrite(input, { action: 'DELETE /admin/cms/events/:id' }, (attempt) =>
    archiveRecord(CMS_events, attempt),
  )
}

export function listCmsFaqs({ query }) {
  return discoverEditorial(CMS_faqs, query)
}

export function getCmsFaq(input) {
  return scopedFind(CMS_faqs, input)
}

export function createCmsFaq(input) {
  return runWrite(input, { action: 'POST /admin/cms/faqs' }, (attempt) =>
    saveRecord(CMS_faqs, attempt),
  )
}

export function updateCmsFaq(input) {
  return runWrite(input, { action: 'PATCH /admin/cms/faqs/:id' }, (attempt) =>
    saveRecord(CMS_faqs, attempt),
  )
}

export function archiveCmsFaq(input) {
  return runWrite(input, { action: 'DELETE /admin/cms/faqs/:id' }, (attempt) =>
    archiveRecord(CMS_faqs, attempt),
  )
}

export function listCmsSettings({ query }) {
  return discoverEditorial(CMS_settings, query)
}

export function getCmsSetting(input) {
  return scopedFind(CMS_settings, input)
}

export function createCmsSetting(input) {
  return runWrite(input, { action: 'POST /admin/cms/settings' }, (attempt) =>
    saveRecord(CMS_settings, attempt),
  )
}

export function updateCmsSetting(input) {
  return runWrite(input, { action: 'PATCH /admin/cms/settings/:id' }, (attempt) =>
    saveRecord(CMS_settings, attempt),
  )
}

export function archiveCmsSetting(input) {
  return runWrite(input, { action: 'DELETE /admin/cms/settings/:id' }, (attempt) =>
    archiveRecord(CMS_settings, attempt),
  )
}

export function restoreCmsPage(input) {
  return restoreRecord(CMS_pages, input, 'POST /admin/cms/pages/:id/restore', (doc) => {
    doc.status = 'draft'
  })
}

export function restoreCmsHero(input) {
  return restoreRecord(CMS_heroes, input, 'POST /admin/cms/heroes/:id/restore', async (doc) => {
    await validateMediaReference(doc, 409)
    doc.status = 'draft'
  })
}

export function restoreCmsGalleryItem(input) {
  return restoreRecord(CMS_gallery, input, 'POST /admin/cms/gallery/:id/restore', async (doc) => {
    await validateMediaReference(doc, 409)
    doc.status = 'draft'
  })
}

export function restoreCmsNotice(input) {
  return restoreRecord(CMS_notices, input, 'POST /admin/cms/notices/:id/restore', (doc) => {
    doc.status = 'draft'
  })
}

export function restoreCmsEvent(input) {
  return restoreRecord(CMS_events, input, 'POST /admin/cms/events/:id/restore', (doc) => {
    doc.status = 'draft'
  })
}

export function restoreCmsFaq(input) {
  return restoreRecord(CMS_faqs, input, 'POST /admin/cms/faqs/:id/restore', (doc) => {
    doc.status = 'draft'
  })
}
