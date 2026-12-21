import { model } from '../utils/schema.util.js'
import { sessionId, classId } from '../utils/modelRefs.util.js'

export const FeeStructure = model(
  'FeeStructure',
  { sessionId, classId, head: String, amountPaise: Number },
  ['sessionId classId head'],
)
