import { model, choice } from '../utils/schema.util.js'

export const CMS_notices = model('CMS_notices', {
  title: String,
  body: String,
  status: choice(['draft', 'published']),
})
