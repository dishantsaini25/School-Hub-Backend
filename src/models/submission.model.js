import { model, ref } from '../utils/schema.util.js'
import { user } from '../utils/modelRefs.util.js'

export const Submission = model(
  'Submission',
  {
    assignmentId: ref('Assignment'),
    studentId: user,
    text: String,
    isLate: Boolean,
    'marks?': Number,
    'feedback?': String,
  },
  ['assignmentId studentId'],
)
