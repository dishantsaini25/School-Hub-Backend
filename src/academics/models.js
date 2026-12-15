import { model, ref, choice } from '../schema.js'
import { user } from '../identity/models.js'

export const AcademicSession = model(
  'AcademicSession',
  {
    name: String,
    startDate: String,
    endDate: String,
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
    sessionId: ref('AcademicSession'),
    classId: ref('Class'),
    name: String,
    capacity: Number,
    classTeacherId: user,
  },
  ['sessionId classId name'],
)

export const Subject = model(
  'Subject',
  {
    classId: ref('Class'),
    name: String,
    code: String,
  },
  ['classId code'],
)
