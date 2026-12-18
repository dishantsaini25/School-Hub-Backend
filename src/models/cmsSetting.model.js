import { model, choice } from '../utils/schema.util.js'

export const CMS_settings = model('CMS_settings', {
  title: String,
  body: String,
  status: choice(['draft', 'published']),
})
