import { model, ref, choice } from '../utils/schema.util.js'

export const CMS_heroes = model('CMS_heroes', {
  title: String,
  body: String,
  status: choice(['draft', 'published']),
  imageId: ref('Media'),
})
