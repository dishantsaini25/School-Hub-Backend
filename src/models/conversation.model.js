import { model } from '../utils/schema.util.js'
import { user } from '../utils/modelRefs.util.js'

const activeOnly = { partialFilterExpression: { archived: false } }

export const Conversation = model(
  'Conversation',
  {
    studentId: user,
    teacherId: user,
    otherId: user,
  },
  ['studentId teacherId otherId'],
  [
    [{ teacherId: 1, createdAt: -1, _id: -1 }, { ...activeOnly, name: 'conversation_teacher_cursor' }],
    [{ otherId: 1, createdAt: -1, _id: -1 }, { ...activeOnly, name: 'conversation_participant_cursor' }],
    [{ otherId: 1, studentId: 1, createdAt: -1, _id: -1 }, { ...activeOnly, name: 'conversation_child_cursor' }],
  ],
)
