import { model } from '../utils/schema.util.js'
import { user, sectionId, subjectId } from '../utils/modelRefs.util.js'
import { date, positive } from '../validators/common.validator.js'

const positiveInteger = {
  type: Number,
  validate: {
    validator: (value) => positive.safeParse(value).success,
    message: 'Value must be a positive integer no greater than 100000000',
  },
}

export const Exam = model(
  'Exam',
  {
    sectionId,
    subjectId,
    name: String,
    date: {
      type: String,
      validate: {
        validator: (value) => date.safeParse(value).success,
        message: 'Exam date must be a valid ISO calendar date',
      },
    },
    maxMarks: positiveInteger,
    published: { type: Boolean, default: false },
    'publishedBy?': user,
  },
  ['sectionId subjectId name'],
  [[{ sectionId: 1, date: 1 }, {}]],
)
