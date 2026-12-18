import { z } from 'zod'
import { cms } from '../routers/legacy.js'
import { date, get, id, long, text } from '../schema.js'
import { Media } from '../models/media.model.js'
import { CMS_pages } from '../models/cmsPage.model.js'
import { CMS_heroes } from '../models/cmsHero.model.js'
import { CMS_gallery } from '../models/cmsGallery.model.js'
import { CMS_notices } from '../models/cmsNotice.model.js'
import { CMS_events } from '../models/cmsEvent.model.js'
import { CMS_faqs } from '../models/cmsFaq.model.js'
import { CMS_settings } from '../models/cmsSetting.model.js'

export { Media }

const statuses = ['draft', 'published']
const image = {
  input: { imageId: id },
  validate: (doc) => get(Media, doc.imageId),
}
const catalog = {
  pages: {
    Model: CMS_pages,
    input: { slug: z.string().regex(/^[a-z0-9-]{1,60}$/) },
  },
  heroes: { Model: CMS_heroes, ...image },
  gallery: { Model: CMS_gallery, ...image },
  notices: { Model: CMS_notices },
  events: {
    Model: CMS_events,
    input: { date },
  },
  faqs: { Model: CMS_faqs },
  settings: { Model: CMS_settings },
}

for (const [type, { Model, input, validate }] of Object.entries(catalog)) {
  cms.crud(
    '/admin/cms/' + type,
    Model,
    { title: text, body: long, status: z.enum(statuses), ...input },
    { validate },
  )
}
