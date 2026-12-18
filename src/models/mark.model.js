import { model, ref } from '../utils/schema.util.js'
import { user } from '../utils/modelRefs.util.js'

// The document enforces absence and nonnegative scores. The service reads the exam to check the maximum.
export const Mark = model(
  'Mark',
  {
    examId: ref('Exam'),
    studentId: user,
    marksObtained: {
      type: Number,
      validate: {
        validator: function (value) {
          return (
            Number.isFinite(value) &&
            value >= 0 &&
            (!this.isAbsent || value === 0)
          )
        },
        message: 'Marks must be non-negative and absent students must have zero marks',
      },
    },
    isAbsent: Boolean,
    enteredBy: user,
  },
  ['examId studentId'],
)
