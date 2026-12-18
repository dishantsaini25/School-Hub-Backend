import { get } from '../utils/records.util.js'
import { Media } from '../models/media.model.js'
import { CMS_pages } from '../models/cmsPage.model.js'
import { CMS_heroes } from '../models/cmsHero.model.js'
import { CMS_gallery } from '../models/cmsGallery.model.js'
import { CMS_notices } from '../models/cmsNotice.model.js'
import { CMS_events } from '../models/cmsEvent.model.js'
import { CMS_faqs } from '../models/cmsFaq.model.js'
import { CMS_settings } from '../models/cmsSetting.model.js'
import { archiveRecord, saveRecord, scopedFind, scopedList } from './crud.service.js'
import { runWrite } from './write.service.js'

// A syntactically valid image ID can still refer to missing or archived media.
function validateMediaReference(doc) {
  return get(Media, doc.imageId)
}

export function listCmsPages(input) {
  return scopedList(CMS_pages, input)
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

export function listCmsHeroes(input) {
  return scopedList(CMS_heroes, input)
}

export function getCmsHero(input) {
  return scopedFind(CMS_heroes, input)
}

export function createCmsHero(input) {
  return runWrite(input, { action: 'POST /admin/cms/heroes' }, (attempt) =>
    saveRecord(CMS_heroes, attempt, { validate: validateMediaReference }),
  )
}

export function updateCmsHero(input) {
  return runWrite(input, { action: 'PATCH /admin/cms/heroes/:id' }, (attempt) =>
    saveRecord(CMS_heroes, attempt, { validate: validateMediaReference }),
  )
}

export function archiveCmsHero(input) {
  return runWrite(input, { action: 'DELETE /admin/cms/heroes/:id' }, (attempt) =>
    archiveRecord(CMS_heroes, attempt),
  )
}

export function listCmsGalleryItems(input) {
  return scopedList(CMS_gallery, input)
}

export function getCmsGalleryItem(input) {
  return scopedFind(CMS_gallery, input)
}

export function createCmsGalleryItem(input) {
  return runWrite(input, { action: 'POST /admin/cms/gallery' }, (attempt) =>
    saveRecord(CMS_gallery, attempt, { validate: validateMediaReference }),
  )
}

export function updateCmsGalleryItem(input) {
  return runWrite(input, { action: 'PATCH /admin/cms/gallery/:id' }, (attempt) =>
    saveRecord(CMS_gallery, attempt, { validate: validateMediaReference }),
  )
}

export function archiveCmsGalleryItem(input) {
  return runWrite(input, { action: 'DELETE /admin/cms/gallery/:id' }, (attempt) =>
    archiveRecord(CMS_gallery, attempt),
  )
}

export function listCmsNotices(input) {
  return scopedList(CMS_notices, input)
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

export function listCmsEvents(input) {
  return scopedList(CMS_events, input)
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

export function listCmsFaqs(input) {
  return scopedList(CMS_faqs, input)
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

export function listCmsSettings(input) {
  return scopedList(CMS_settings, input)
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
