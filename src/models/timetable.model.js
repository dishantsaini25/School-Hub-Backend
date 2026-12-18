import { model } from '../utils/schema.util.js'
import { user, sessionId, sectionId, subjectId } from '../utils/modelRefs.util.js'

// Separate active-slot indexes prevent clashes for both the teacher and the section.
export const Timetable = model(
  'Timetable',
  {
    sessionId,
    teacherId: user,
    sectionId,
    subjectId,
    day: {
      type: Number,
      validate: {
        validator: (value) => Number.isInteger(value) && value >= 1 && value <= 6,
        message: 'Day must be between 1 and 6',
      },
    },
    period: {
      type: Number,
      validate: {
        validator: (value) => Number.isInteger(value) && value >= 1 && value <= 8,
        message: 'Period must be between 1 and 8',
      },
    },
    room: String,
  },
  [],
  [
    [
      { teacherId: 1, sessionId: 1, day: 1, period: 1 },
      { unique: true, partialFilterExpression: { archived: false } },
    ],
    [
      { sectionId: 1, day: 1, period: 1 },
      { unique: true, partialFilterExpression: { archived: false } },
    ],
  ],
)
