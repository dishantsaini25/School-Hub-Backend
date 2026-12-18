import { model } from '../utils/schema.util.js'
import { user } from '../utils/modelRefs.util.js'

export const Audit = model(
  'Audit',
  {
    'actorId?': user,
    action: String,
    'target?': String,
    'reason?': String,
    'before?': String,
  },
  [],
  [[{ createdAt: -1 }, {}]],
)
