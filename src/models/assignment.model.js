import { model, choice } from '../utils/schema.util.js'
import { user, sectionId, subjectId } from '../utils/modelRefs.util.js'
import { date, positive } from '../validators/common.validator.js'

// The teacher owns the work. Section and subject identify the allocation checked on edits.
export const Assignment = model('Assignment', {
  sectionId,
  subjectId,
  teacherId: user,
  title: String,
  description: String,
  maxMarks: {
    type: Number,
    validate: {
      validator: (value) => positive.safeParse(value).success,
      message: 'Maximum marks must be a positive integer no greater than 100000000',
    },
  },
  dueDate: {
    type: String,
    validate: {
      validator: (value) => date.safeParse(value).success,
      message: 'Due date must be a valid ISO calendar date',
    },
  },
  status: choice(['draft', 'published']),
})
