import { model, choice } from '../utils/schema.util.js'

export const CMS_pages = model('CMS_pages', {
  title: String,
  body: String,
  status: choice(['draft', 'published']),
  slug: String,
}, ['slug'])
