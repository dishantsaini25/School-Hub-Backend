import { model } from '../utils/schema.util.js'
import { user } from '../utils/modelRefs.util.js'

export const ParentLink = model(
  'ParentLink',
  { studentId: user, parentId: user, relation: String },
  // Each active guardian pair is unique, while siblings and multiple guardians remain possible.
  ['studentId parentId'],
)
