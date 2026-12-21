import { model } from '../utils/schema.util.js'
import { user } from '../utils/modelRefs.util.js'

export const Knowledge = model('Knowledge', {
  title: String,
  category: String,
  audience: String,
  chunks: [String],
  vectors: { type: [[Number]], select: false },
  uploadedBy: user,
})
