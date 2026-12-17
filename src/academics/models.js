import { model, ref, date, positive, choice } from '../schema.js'
import { user } from '../identity/models.js'

export const sessionId = ref('AcademicSession')
export const classId = ref('Class')
export const sectionId = ref('Section')
export const subjectId = ref('Subject')
export const enrollmentId = ref('Enrollment')

const clockTime = {
  type: String,
  validate: {
    validator: (value) => /^([01]\d|2[0-3]):[0-5]\d$/.test(value),
    message: 'Time must use 24-hour HH:MM format',
  },
}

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
    enrolledCount: { type: Number, default: 0, min: 0 },
    timetableVersion: { type: Number, default: 0 },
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

export const Attendance = model(
  'Attendance',
  {
    enrollmentId,
    studentId: user,
    sessionId,
    sectionId,
    subjectId,
    date: {
      type: String,
      validate: {
        validator: (value) => date.safeParse(value).success,
        message: 'Attendance date must be a valid ISO calendar date',
      },
    },
    status: choice(['present', 'absent', 'late', 'excused']),
    markedBy: user,
    'remarks?': String,
    'isPublished?': { type: Boolean, default: false },
  },
  ['enrollmentId subjectId date'],
  [[{ sectionId: 1, date: -1 }, {}]],
)

export const Timetable = model(
  'Timetable',
  {
    sessionId,
    sectionId,
    subjectId,
    teacherId: user,
    dayOfWeek: {
      type: Number,
      validate: {
        validator: (value) => Number.isInteger(value) && value >= 1 && value <= 7,
        message: 'Day of week must be between 1 and 7',
      },
    },
    startTime: clockTime,
    endTime: clockTime,
    'room?': String,
    'isPublished?': { type: Boolean, default: false },
  },
  [],
  [[{ sectionId: 1, dayOfWeek: 1, startTime: 1 }, {}]],
)

export const Exam = model(
  'Exam',
  {
    sessionId,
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
    startTime: clockTime,
    durationMinutes: positiveInteger,
    maxMarks: positiveInteger,
    'isPublished?': { type: Boolean, default: false },
  },
  ['sectionId subjectId name'],
  [[{ sectionId: 1, date: 1 }, {}]],
)

export const Mark = model(
  'Mark',
  {
    examId: ref('Exam'),
    enrollmentId,
    studentId: user,
    score: {
      type: Number,
      validate: {
        validator: (value) => Number.isFinite(value) && value >= 0,
        message: 'Score must be a non-negative number',
      },
    },
    gradedBy: user,
    'feedback?': String,
    'isPublished?': { type: Boolean, default: false },
  },
  ['examId enrollmentId'],
  [[{ studentId: 1, examId: 1 }, {}]],
)

export const Assignment = model(
  'Assignment',
  {
    sessionId,
    sectionId,
    subjectId,
    title: String,
    description: String,
    dueDate: {
      type: String,
      validate: {
        validator: (value) => date.safeParse(value).success,
        message: 'Due date must be a valid ISO calendar date',
      },
    },
    'isPublished?': { type: Boolean, default: false },
  },
  ['sectionId subjectId title'],
  [[{ sectionId: 1, dueDate: 1 }, {}]],
)

export const Resource = model(
  'Resource',
  {
    sessionId,
    sectionId,
    subjectId,
    title: String,
    url: String,
    'description?': String,
    'isPublished?': { type: Boolean, default: false },
  },
  ['sectionId subjectId title'],
  [[{ sectionId: 1, createdAt: -1 }, {}]],
)
