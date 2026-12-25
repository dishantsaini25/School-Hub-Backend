import { model } from '../utils/schema.util.js'

export const Media = model('Media', { url: String, publicId: String }, [], [
  // Catalog pages filter by visibility and break creation-time ties by ID.
  [{ archived: 1, createdAt: -1, _id: -1 }, {}],
])
