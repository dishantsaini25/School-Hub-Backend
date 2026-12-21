import { model, choice } from '../utils/schema.util.js'

export const CMS_events = model('CMS_events', {
  title: String,
  body: String,
  status: choice(['draft', 'published']),
  date: String,
})
