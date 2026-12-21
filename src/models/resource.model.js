import { model } from '../utils/schema.util.js'
import { user, sectionId, subjectId } from '../utils/modelRefs.util.js'

export const Resource = model('Resource', {
  sectionId,
  subjectId,
  teacherId: user,
  title: String,
  description: String,
  'url?': String,
})
