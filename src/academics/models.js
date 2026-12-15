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

export const Enrollment = model(
  'Enrollment',
  {
    studentId: user,
    sessionId: ref('AcademicSession'),
    sectionId: ref('Section'),
    rollNo: String,
  },
  ['studentId sessionId', 'sectionId rollNo'],
)

export const Allocation = model(
  'Allocation',
  {
    teacherId: user,
    sectionId: ref('Section'),
    subjectId: ref('Subject'),
  },
  ['teacherId sectionId subjectId'],
)
