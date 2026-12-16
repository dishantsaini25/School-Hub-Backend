import { model, ref, date, positive } from '../schema.js'
import { user } from '../identity/models.js'

export const sessionId = ref('AcademicSession')
export const classId = ref('Class')
export const sectionId = ref('Section')
export const subjectId = ref('Subject')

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
