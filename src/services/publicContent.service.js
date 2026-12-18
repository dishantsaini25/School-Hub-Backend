import { CMS_events } from '../models/cmsEvent.model.js'
import { CMS_faqs } from '../models/cmsFaq.model.js'
import { CMS_gallery } from '../models/cmsGallery.model.js'
import { CMS_heroes } from '../models/cmsHero.model.js'
import { CMS_notices } from '../models/cmsNotice.model.js'
import { CMS_pages } from '../models/cmsPage.model.js'
import { CMS_settings } from '../models/cmsSetting.model.js'
import { check } from '../utils/error.util.js'
import { active } from '../utils/records.util.js'

const published = { ...active, status: 'published' }
const publicFields = '_id title body status createdAt updatedAt'

function publishedList(Model, fields = publicFields) {
  return Model.find(published).select(fields).sort({ updatedAt: -1, _id: -1 }).lean()
}

async function publishedImages(Model) {
  const rows = await publishedList(Model, publicFields + ' imageId').populate({
    path: 'imageId',
    match: active,
    select: 'url -_id',
  })
  return rows.filter(({ imageId }) => imageId)
}

export function listPublicGallery() {
  return publishedImages(CMS_gallery)
}

export function listPublicNotices() {
  return publishedList(CMS_notices).exec()
}

export function listPublicEvents() {
  return publishedList(CMS_events, publicFields + ' date').exec()
}

export function listPublicFaqs() {
  return publishedList(CMS_faqs).exec()
}

export function listPublicSettings() {
  return publishedList(CMS_settings).exec()
}

export async function readPublicHome() {
  const [heroes, notices, events] = await Promise.all([
    publishedImages(CMS_heroes),
    listPublicNotices(),
    listPublicEvents(),
  ])
  return { heroes, notices, events }
}

export async function readPublicPage({ slug }) {
  const row = await CMS_pages.findOne({ ...published, slug }).select(publicFields + ' slug').lean()
  return check(row, 404, 'Page not found')
}
