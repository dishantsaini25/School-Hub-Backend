import { z } from 'zod'
import { crud, route } from '../http.js'
import { account } from '../identity/auth.js'
import { active, check, date, get, id, positive, same, text } from '../schema.js'
import { Assignment, Resource, Submission } from '../communication/models.js'
import {
  AcademicSession,
  Allocation,
  Attendance,
  Class,
  Enrollment,
  Exam,
  Mark,
  Section,
  Subject,
  Timetable,
} from './models.js'
import {
  seat,
  view as academicView,
} from './service.js'

const period = z.number().int().min(1).max(8)
const day = z.number().int().min(1).max(6)

crud(
  '/admin/sessions',
  AcademicSession,
  {
    name: text,
    startDate: date,
    endDate: date,
    isCurrent: z.boolean(),
  },
  {
    validate: async (doc, ctx) => {
      check(doc.endDate > doc.startDate, 400, 'End date must be later than start date')
      if (ctx.key)
        check(
          !(await Exam.exists({
            sectionId: {
              $in: (
                await Section.find({ sessionId: ctx.key, ...active }).select('_id')
              ).map((section) => section._id),
            },
            ...active,
            $or: [
              { date: { $lt: doc.startDate } },
              { date: { $gt: doc.endDate } },
            ],
          })),
          409,
          'Session dates exclude an active exam',
        )
    },
    remove: async (doc) => {
      check(!doc.isCurrent, 409, 'Cannot archive the current session')
      check(
        !(await Section.exists({ sessionId: doc._id, ...active })),
        409,
        'Session has active sections',
      )
    },
  },
)

crud(
  '/admin/classes',
  Class,
  { name: text },
  {
    remove: async (doc) =>
      check(
        !(await Section.exists({ classId: doc._id, ...active })) &&
          !(await Subject.exists({ classId: doc._id, ...active })),
        409,
        'Class has active sections or subjects',
      ),
  },
)

crud(
  '/admin/sections',
  Section,
  {
    sessionId: id,
    classId: id,
    name: text,
    capacity: positive,
    classTeacherId: id,
  },
  {
    patch: { name: text, capacity: positive, classTeacherId: id },
    validate: async (doc, ctx) => {
      await get(AcademicSession, doc.sessionId)
      await get(Class, doc.classId)
      check(await account(doc.classTeacherId, 'teacher'), 404, 'Teacher unavailable')
      if (ctx.key && ctx.body.capacity !== undefined) {
        const locked = await Section.findOneAndUpdate(
          { _id: doc._id, ...active },
          { $inc: { __v: 1 } },
          { returnDocument: 'after', timestamps: false },
        )
        check(locked, 404, 'Section unavailable')
        doc.set('__v', locked.__v)
        const enrollmentCount = await Enrollment.countDocuments({
          sectionId: doc._id,
          ...active,
        })
        check(
          doc.capacity >= enrollmentCount,
          409,
          'Capacity is below active enrollment count',
        )
      }
    },
    remove: async (doc) =>
      check(
        !(await Enrollment.exists({ sectionId: doc._id, ...active })) &&
          !(await Allocation.exists({ sectionId: doc._id, ...active })) &&
          !(await Timetable.exists({ sectionId: doc._id, ...active })) &&
          !(await Exam.exists({ sectionId: doc._id, ...active })) &&
          !(await Attendance.exists({ sectionId: doc._id, ...active })) &&
          !(await Assignment.exists({ sectionId: doc._id, ...active })) &&
          !(await Resource.exists({ sectionId: doc._id, ...active })),
        409,
        'Section has active academic or communication records',
      ),
  },
)

crud(
  '/admin/subjects',
  Subject,
  { classId: id, name: text, code: text },
  {
    patch: { name: text, code: text },
    validate: (doc) => get(Class, doc.classId),
    remove: async (doc) =>
      check(
        !(await Allocation.exists({ subjectId: doc._id, ...active })) &&
          !(await Timetable.exists({ subjectId: doc._id, ...active })) &&
          !(await Exam.exists({ subjectId: doc._id, ...active })) &&
          !(await Attendance.exists({ subjectId: doc._id, ...active })) &&
          !(await Assignment.exists({ subjectId: doc._id, ...active })) &&
          !(await Resource.exists({ subjectId: doc._id, ...active })),
        409,
        'Subject has active academic or communication records',
      ),
  },
)

crud(
  '/admin/enrollments',
  Enrollment,
  { studentId: id, sessionId: id, sectionId: id, rollNo: text },
  {
    patch: { rollNo: text },
    validate: async (doc) => {
      check(await account(doc.studentId, 'student'), 404, 'Student unavailable')
      await get(AcademicSession, doc.sessionId)
      const section = await get(Section, doc.sectionId)
      check(same(section.sessionId, doc.sessionId), 400, 'Section session mismatch')
      if (doc.isNew) await seat(doc)
    },
    remove: async (doc) => {
      const exams = await Exam.find({ sectionId: doc.sectionId, ...active }).select('_id')
      const assignments = await Assignment.find({
        sectionId: doc.sectionId,
        ...active,
      }).select('_id')
      check(
        !(await Attendance.exists({
          studentId: doc.studentId,
          sectionId: doc.sectionId,
          ...active,
        })) &&
          !(await Mark.exists({
            studentId: doc.studentId,
            examId: { $in: exams.map((exam) => exam._id) },
            ...active,
          })) &&
          !(await Submission.exists({
            studentId: doc.studentId,
            assignmentId: { $in: assignments.map((assignment) => assignment._id) },
            ...active,
          })),
        409,
        'Enrollment has active attendance, results, or submissions',
      )
    },
  },
)

crud(
  '/admin/allocations',
  Allocation,
  { teacherId: id, sectionId: id, subjectId: id },
  {
    patch: { teacherId: id },
    validate: async (doc, ctx) => {
      check(await account(doc.teacherId, 'teacher'), 404, 'Teacher unavailable')
      const [section, subject] = await Promise.all([
        get(Section, doc.sectionId),
        get(Subject, doc.subjectId),
      ])
      check(same(section.classId, subject.classId), 400, 'Subject class mismatch')
      if (ctx.key) {
        const previous = await Allocation.findOne({ _id: ctx.key, ...active })
        if (previous && !same(previous.teacherId, doc.teacherId))
          check(
            !(await Timetable.exists({
              teacherId: previous.teacherId,
              sectionId: previous.sectionId,
              subjectId: previous.subjectId,
              ...active,
            })),
            409,
            'Allocation with timetable entries cannot be changed',
          )
      }
    },
    remove: async (doc) =>
      check(
        !(await Timetable.exists({
          teacherId: doc.teacherId,
          sectionId: doc.sectionId,
          subjectId: doc.subjectId,
          ...active,
        })),
        409,
        'Allocation has active timetable entries',
      ),
  },
)

crud(
  '/admin/timetables',
  Timetable,
  {
    sectionId: id,
    subjectId: id,
    teacherId: id,
    day,
    period,
    room: text,
  },
  {
    patch: { teacherId: id, day, period, room: text },
    validate: async (doc) => {
      const section = await get(Section, doc.sectionId)
      const subject = await get(Subject, doc.subjectId)
      check(same(section.classId, subject.classId), 400, 'Subject class mismatch')
      check(await account(doc.teacherId, 'teacher'), 404, 'Teacher unavailable')
      check(
        await Allocation.exists({
          teacherId: doc.teacherId,
          sectionId: section._id,
          subjectId: subject._id,
          ...active,
        }),
        409,
        'Teacher allocation required',
      )
      doc.sessionId = section.sessionId
    },
  },
)

crud(
  '/admin/exams',
  Exam,
  { sectionId: id, subjectId: id, name: text, date, maxMarks: positive },
  {
    patch: { name: text, date, maxMarks: positive },
    validate: async (doc, ctx) => {
      const section = await get(Section, doc.sectionId)
      const [session, subject] = await Promise.all([
        get(AcademicSession, section.sessionId),
        get(Subject, doc.subjectId),
      ])
      check(same(section.classId, subject.classId), 400, 'Subject class mismatch')
      check(
        doc.date >= session.startDate && doc.date <= session.endDate,
        400,
        'Exam date must be within the academic session',
      )
      if (!ctx.key) {
        doc.published = false
      } else {
        const previous = await get(Exam, ctx.key)
        check(!previous.published, 409, 'Published exams cannot be modified')
        const existingMarks = await Mark.find({
          examId: ctx.key,
          ...active,
        }).select('marksObtained')
        check(
          existingMarks.every((mark) => mark.marksObtained <= doc.maxMarks),
          409,
          'Maximum marks cannot be below an existing result',
        )
      }
    },
    remove: async (doc) => {
      check(!doc.published, 409, 'Published exams cannot be archived')
      check(
        !(await Mark.exists({ examId: doc._id, ...active })),
        409,
        'Exam with results cannot be archived',
      )
    },
  },
)

export const reads = Object.freeze({
  dashboard: (studentId, query = {}) => academicView(studentId, 'dashboard', query),
  attendance: (studentId, query = {}) => academicView(studentId, 'attendance', query),
  results: (studentId, query = {}) => academicView(studentId, 'results', query),
  assignments: (studentId, query = {}) => academicView(studentId, 'assignments', query),
  profile: (studentId, query = {}) => academicView(studentId, 'profile', query),
  teachers: (studentId, query = {}) => academicView(studentId, 'teachers', query),
  timetable: (studentId, query = {}) => academicView(studentId, 'timetable', query),
  exams: (studentId, query = {}) => academicView(studentId, 'exams', query),
  resources: (studentId, query = {}) => academicView(studentId, 'resources', query),
  progress: (studentId, query = {}) => academicView(studentId, 'progress', query),
})

const readQuery = { sessionId: id.optional() }
const dateQuery = {
  ...readQuery,
  fromDate: date.optional(),
  toDate: date.optional(),
}

async function studentRead({ actor, query }, kind) {
  if (kind === 'attendance' && query.fromDate && query.toDate)
    check(query.fromDate <= query.toDate, 400, 'Start date must not follow end date')
  return reads[kind](actor.id, query)
}

const studentRoutes = [
  ['dashboard', 'StudentDashboard'],
  ['attendance', 'AttendanceSummary'],
  ['results', 'StudentResults[]'],
  ['assignments', 'StudentAssignments[]'],
  ['profile', 'StudentProfile'],
  ['teachers', 'TeacherAllocations[]'],
  ['timetable', 'Timetable[]'],
  ['exams', 'Exam[]'],
  ['resources', 'Resource[]'],
]

for (const [kind, output] of studentRoutes) {
  route(
    'GET',
    '/student/' + kind,
    'student',
    {},
    output,
    (ctx) => studentRead(ctx, kind),
    { query: kind === 'attendance' ? dateQuery : readQuery },
  )
}
