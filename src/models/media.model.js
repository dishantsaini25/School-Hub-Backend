import { model } from '../utils/schema.util.js'

export const Media = model('Media', { url: String, publicId: String })
