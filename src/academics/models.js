import { model, ref, date, positive, choice } from '../schema.js'
import { user } from '../identity/models.js'

export const sessionId = ref('AcademicSession')
export const classId = ref('Class')
export const sectionId = ref('Section')
export const subjectId = ref('Subject')

const positiveInteger = {
  type: Number,
  validate: {
    validator: (value) => positive.safeParse(value).success,
    message: 'Value must be a positive integer no greater than 100000000',
  },
}

export const AcademicSession = model(
  'AcademicSession',
  {
    name: String,
    startDate: {
      type: String,
      validate: {
        validator: (value) => date.safeParse(value).success,
        message: 'Start date must be a valid ISO calendar date',
      },
    },
    endDate: {
      type: String,
      validate: [
        {
          validator: (value) => date.safeParse(value).success,
          message: 'End date must be a valid ISO calendar date',
        },
        {
          validator: function (value) {
            const startDateIsValid = date.safeParse(this.startDate).success
            const endDateIsValid = date.safeParse(value).success
            return !startDateIsValid || !endDateIsValid || value > this.startDate
          },
          message: 'End date must be later than start date',
        },
      ],
    },
    isCurrent: Boolean,
  },
  ['name'],
  [
    [
      { isCurrent: 1 },
      {
        unique: true,
        partialFilterExpression: { isCurrent: true, archived: false },
      },
    ],
  ],
)

export const Class = model(
  'Class',
  {
    name: String,
  },
  ['name'],
)

export const Section = model(
  'Section',
  {
    sessionId,
    classId,
    name: String,
    capacity: {
      type: Number,
      validate: {
        validator: (value) => positive.safeParse(value).success,
        message: 'Capacity must be a positive integer no greater than 100000000',
      },
    },
    classTeacherId: user,
  },
  ['sessionId classId name'],
)

export const Subject = model(
  'Subject',
  {
    classId,
    name: String,
    code: String,
  },
  ['classId code'],
)

export const Enrollment = model(
  'Enrollment',
  {
    studentId: user,
    sessionId,
    sectionId,
    rollNo: String,
  },
  ['studentId sessionId', 'sectionId rollNo'],
)

export const Allocation = model(
  'Allocation',
  {
    teacherId: user,
    sectionId,
    subjectId,
  },
  ['teacherId sectionId subjectId'],
)

export const attendanceStates = ['present', 'absent', 'late', 'leave']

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
    status: choice(attendanceStates),
    markedBy: user,
  },
  ['studentId date period'],
  [[{ sectionId: 1, date: -1 }, {}]],
)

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
      { sessionId: 1, teacherId: 1, day: 1, period: 1 },
      { unique: true, partialFilterExpression: { archived: false } },
    ],
    [
      { sessionId: 1, sectionId: 1, day: 1, period: 1 },
      { unique: true, partialFilterExpression: { archived: false } },
    ],
  ],
)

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
