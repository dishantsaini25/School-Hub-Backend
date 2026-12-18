import { model } from '../utils/schema.util.js'
import { classId } from '../utils/modelRefs.util.js'

export const Subject = model(
  'Subject',
  {
    classId,
    name: String,
    code: String,
  },
  ['classId code'],
)
