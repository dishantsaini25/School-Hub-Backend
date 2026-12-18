import { model, choice } from '../utils/schema.util.js'

export const CMS_faqs = model('CMS_faqs', {
  title: String,
  body: String,
  status: choice(['draft', 'published']),
})
