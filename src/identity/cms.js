import { z } from 'zod'
import { cms } from '../routers/legacy.js'
import { choice, date, get, id, long, model, ref, text } from '../schema.js'

export const Media = model('Media', { url: String, publicId: String })
model('Enquiry', { name: String, email: String, message: String })

const statuses = ['draft', 'published']
const image = {
  fields: { imageId: ref('Media') },
  input: { imageId: id },
  validate: (doc) => get(Media, doc.imageId),
}
const catalog = {
  pages: {
    fields: { slug: String },
    input: { slug: z.string().regex(/^[a-z0-9-]{1,60}$/) },
    keys: ['slug'],
  },
  heroes: image,
  gallery: image,
  notices: {},
  events: {
    fields: { date: String },
    input: { date },
  },
  faqs: {},
  settings: {},
}

for (const [type, { fields, input, keys, validate }] of Object.entries(catalog)) {
  const Model = model(
    'CMS_' + type,
    { title: String, body: String, status: choice(statuses), ...fields },
    keys,
  )
  cms.crud(
    '/admin/cms/' + type,
    Model,
    { title: text, body: long, status: z.enum(statuses), ...input },
    { validate },
  )
}
