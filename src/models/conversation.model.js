import { model } from '../utils/schema.util.js'
import { user } from '../utils/modelRefs.util.js'

export const Conversation = model(
  'Conversation',
  {
    studentId: user,
    teacherId: user,
    otherId: user,
  },
  ['studentId teacherId otherId'],
)
