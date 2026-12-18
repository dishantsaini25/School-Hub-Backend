import { model, ref, choice } from '../utils/schema.util.js'

export const CMS_gallery = model('CMS_gallery', {
  title: String,
  body: String,
  status: choice(['draft', 'published']),
  imageId: ref('Media'),
})
