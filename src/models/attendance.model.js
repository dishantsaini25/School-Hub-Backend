import { model, choice } from '../utils/schema.util.js'
import { user, sectionId, subjectId } from '../utils/modelRefs.util.js'
import { date } from '../validators/common.validator.js'
import { states } from '../utils/attendanceStates.util.js'

// Keep the model export for callers while validators import the registration-free definition.
export { states }

export const Attendance = model(
  'Attendance',
  {
    studentId: user,
    sectionId,
    'subjectId?': subjectId,
    date: {
      type: String,
      validate: {
        validator: (value) => date.safeParse(value).success,
        message: 'Attendance date must be a valid ISO calendar date',
      },
    },
    period: {
      type: Number,
      validate: [
        {
          validator: (value) =>
            Number.isInteger(value) && value >= 0 && value <= 8,
          message: 'Period must be between 0 and 8',
        },
        {
          validator: function (value) {
            return value === 0 ? !this.subjectId : Boolean(this.subjectId)
          },
          message: 'Subject must only be set for subject attendance',
        },
      ],
    },
    status: choice(states),
    markedBy: user,
  },
  ['studentId date period'],
  [[{ sectionId: 1, date: -1 }, {}]],
)
