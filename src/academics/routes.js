import { z } from 'zod'
import { crud, page, route } from '../http.js'
import { account } from '../identity/auth.js'
import { User } from '../identity/models.js'
import {
  active,
  check,
  date,
  get,
  id,
  positive,
  same,
  text,
} from '../schema.js'
import {
  AcademicSession,
  Allocation,
  Assignment,
  Attendance,
  Class,
  Exam,
  Enrollment,
  Mark,
  Resource,
  Section,
  Subject,
  Timetable,
} from './models.js'
import {
  allowed,
  current,
  enrolled,
  guardSection,
  releaseSeat,
  seat,
  view,
} from './services.js'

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
      check(
        doc.endDate > doc.startDate,
        400,
        'End date must be later than start date',
      )
      if (ctx.key)
        check(
          !(await Exam.exists({
            sessionId: ctx.key,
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
  {
    name: text,
  },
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
      check(
        await account(doc.classTeacherId, 'teacher'),
        404,
        'Teacher unavailable',
      )

      if (ctx.key && ctx.body.capacity !== undefined) {
        const previous = check(
          await Section.findOne({ _id: doc._id, ...active }),
          404,
          'Section unavailable',
        )
        if (doc.capacity < previous.capacity) {
          const enrollments = await Enrollment.countDocuments({
            sectionId: doc._id,
            ...active,
          })
          check(
            doc.capacity >= enrollments,
            409,
            'Capacity is below active enrollment count',
          )
        }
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
        'Section has active academic records',
      ),
  },
)

crud(
  '/admin/subjects',
  Subject,
  {
    classId: id,
    name: text,
    code: text,
  },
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
        'Subject has active academic records',
      ),
  },
)

crud(
  '/admin/enrollments',
  Enrollment,
  {
    studentId: id,
    sessionId: id,
    sectionId: id,
    rollNo: text,
  },
  {
    patch: { sectionId: id, rollNo: text },
    validate: async (doc, ctx) => {
      check(await account(doc.studentId, 'student'), 404, 'Student unavailable')
      await get(AcademicSession, doc.sessionId)
      const section = await get(Section, doc.sectionId)
      check(same(section.sessionId, doc.sessionId), 400, 'Section session mismatch')

      const identityFilter = {
        studentId: doc.studentId,
        sessionId: doc.sessionId,
        ...active,
        ...(ctx.key ? { _id: { $ne: ctx.key } } : {}),
      }
      check(
        !(await Enrollment.exists(identityFilter)),
        409,
        'Student is already enrolled in this session',
      )
      check(
        !(await Enrollment.exists({
          sectionId: doc.sectionId,
          rollNo: doc.rollNo,
          ...active,
          ...(ctx.key ? { _id: { $ne: ctx.key } } : {}),
        })),
        409,
        'Roll number is already in use in this section',
      )

      if (ctx.key) {
        ctx.previousEnrollment = await Enrollment.findOne({
          _id: ctx.key,
          ...active,
        })
        if (
          ctx.previousEnrollment &&
          !same(ctx.previousEnrollment.sectionId, doc.sectionId)
        )
          check(
            !(await Attendance.exists({
              enrollmentId: ctx.key,
              ...active,
            })) &&
              !(await Mark.exists({ enrollmentId: ctx.key, ...active })),
            409,
            'Enrollment with academic records cannot change sections',
          )
      }
      if (
        !ctx.previousEnrollment ||
        !same(ctx.previousEnrollment.sectionId, doc.sectionId)
      )
        await seat(section._id)
    },
    after: async (doc, _, ctx) => {
      if (
        ctx.previousEnrollment &&
        !same(ctx.previousEnrollment.sectionId, doc.sectionId)
      )
        await releaseSeat(ctx.previousEnrollment.sectionId)
    },
    remove: async (doc) => {
      check(
        !(await Attendance.exists({ enrollmentId: doc._id, ...active })) &&
          !(await Mark.exists({ enrollmentId: doc._id, ...active })),
        409,
        'Enrollment has attendance or results',
      )
      await releaseSeat(doc.sectionId)
    },
  },
)

crud(
  '/admin/allocations',
  Allocation,
  {
    teacherId: id,
    sectionId: id,
    subjectId: id,
  },
  {
    validate: async (doc, ctx) => {
      check(await account(doc.teacherId, 'teacher'), 404, 'Teacher unavailable')
      const section = await get(Section, doc.sectionId)
      const subject = await get(Subject, doc.subjectId)
      check(same(section.classId, subject.classId), 400, 'Subject class mismatch')
      if (ctx.key) {
        const previous = await Allocation.findOne({
          _id: ctx.key,
          ...active,
        })
        if (
          previous &&
          (!same(previous.teacherId, doc.teacherId) ||
            !same(previous.sectionId, doc.sectionId) ||
            !same(previous.subjectId, doc.subjectId))
        )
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
    sessionId: id,
    sectionId: id,
    subjectId: id,
    teacherId: id,
    dayOfWeek: z.number().int().min(1).max(7),
    startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    endTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    room: text.optional(),
    isPublished: z.boolean().optional(),
  },
  {
    patch: {
      sessionId: id,
      sectionId: id,
      subjectId: id,
      teacherId: id,
      dayOfWeek: z.number().int().min(1).max(7),
      startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
      endTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
      room: text,
      isPublished: z.boolean(),
    },
    validate: async (doc, ctx) => {
      check(doc.startTime < doc.endTime, 400, 'End time must follow start time')
      const section = await get(Section, doc.sectionId)
      const subject = await get(Subject, doc.subjectId)
      check(same(section.sessionId, doc.sessionId), 400, 'Section session mismatch')
      check(same(section.classId, subject.classId), 400, 'Subject class mismatch')
      check(await account(doc.teacherId, 'teacher'), 404, 'Teacher unavailable')
      check(
        await Allocation.exists({
          teacherId: doc.teacherId,
          sectionId: doc.sectionId,
          subjectId: doc.subjectId,
          ...active,
        }),
        409,
        'Teacher allocation required',
      )

      // These writes serialize concurrent schedule checks for the same section or teacher.
      await Section.updateOne(
        { _id: section._id, ...active },
        { $inc: { timetableVersion: 1 } },
      )
      await User.updateOne(
        { _id: doc.teacherId, ...active },
        { $inc: { academicScheduleVersion: 1 } },
      )
      check(
        !(await Timetable.exists({
          dayOfWeek: doc.dayOfWeek,
          startTime: { $lt: doc.endTime },
          endTime: { $gt: doc.startTime },
          $or: [{ sectionId: doc.sectionId }, { teacherId: doc.teacherId }],
          ...active,
          ...(ctx.key ? { _id: { $ne: ctx.key } } : {}),
        })),
        409,
        'Timetable conflicts with an existing class or teacher schedule',
      )
    },
  },
)

crud(
  '/admin/exams',
  Exam,
  {
    sessionId: id,
    sectionId: id,
    subjectId: id,
    name: text,
    date,
    startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    durationMinutes: positive,
    maxMarks: positive,
    isPublished: z.boolean().optional(),
  },
  {
    patch: {
      sessionId: id,
      sectionId: id,
      subjectId: id,
      name: text,
      date,
      startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
      durationMinutes: positive,
      maxMarks: positive,
      isPublished: z.boolean(),
    },
    validate: async (doc, ctx) => {
      const session = await get(AcademicSession, doc.sessionId)
      const section = await get(Section, doc.sectionId)
      const subject = await get(Subject, doc.subjectId)
      check(same(section.sessionId, doc.sessionId), 400, 'Section session mismatch')
      check(same(section.classId, subject.classId), 400, 'Subject class mismatch')
      check(
        doc.date >= session.startDate && doc.date <= session.endDate,
        400,
        'Exam date must be within the academic session',
      )
      check(
        await Allocation.exists({
          sectionId: doc.sectionId,
          subjectId: doc.subjectId,
          ...active,
        }),
        409,
        'Subject allocation required',
      )
      if (ctx.key) {
        const hasMarks = await Mark.exists({ examId: ctx.key, ...active })
        if (hasMarks) {
          const previous = await Exam.findOne({ _id: ctx.key, ...active })
          check(
            same(previous.sectionId, doc.sectionId) &&
              same(previous.subjectId, doc.subjectId) &&
              same(previous.sessionId, doc.sessionId),
            409,
            'Exam with results cannot change its academic scope',
          )
          check(
            !(await Mark.exists({
              examId: ctx.key,
              score: { $gt: doc.maxMarks },
              ...active,
            })),
            409,
            'Maximum marks cannot be below an existing result',
          )
        }
      }
    },
    remove: async (doc) =>
      check(
        !(await Mark.exists({ examId: doc._id, ...active })),
        409,
        'Exam has active results',
      ),
  },
)

async function studentAcademic(actor) {
  await allowed(actor, actor.id)
  const session = await current()
  const enrollment = await enrolled(actor.id, session)
  const section = await guardSection(enrollment.sectionId, actor, session)
  return { session, enrollment, section }
}

function studentList(handler, output, query = {}) {
  route('GET', '/student' + output.path, 'student', {}, output.name, handler, {
    list: true,
    query: { ...query },
  })
}

studentList(
  async ({ actor, query }) => {
    const { session, enrollment, section } = await studentAcademic(actor)
    const dateFilter = {}
    if (query.fromDate || query.toDate) {
      check(
        !query.fromDate || !query.toDate || query.fromDate <= query.toDate,
        400,
        'Start date must not follow end date',
      )
      dateFilter.date = {
        ...(query.fromDate ? { $gte: query.fromDate } : {}),
        ...(query.toDate ? { $lte: query.toDate } : {}),
      }
    }
    return page(
      view(Attendance, {
        enrollmentId: enrollment._id,
        sectionId: section._id,
        sessionId: session._id,
        isPublished: true,
        ...dateFilter,
      }).sort({ date: -1, _id: -1 }),
      query,
      { date: -1, _id: -1 },
    )
  },
  { path: '/attendance', name: 'Attendance[]' },
  { fromDate: date.optional(), toDate: date.optional() },
)

studentList(
  async ({ actor, query }) => {
    const { session, section } = await studentAcademic(actor)
    return page(
      view(Timetable, {
        sessionId: session._id,
        sectionId: section._id,
        isPublished: true,
      }),
      query,
      { dayOfWeek: 1, startTime: 1 },
    )
  },
  { path: '/timetable', name: 'Timetable[]' },
)

studentList(
  async ({ actor, query }) => {
    const { session, section } = await studentAcademic(actor)
    return page(
      view(Exam, {
        sessionId: session._id,
        sectionId: section._id,
        isPublished: true,
      }),
      query,
      { date: 1, startTime: 1 },
    )
  },
  { path: '/exams', name: 'Exam[]' },
)

studentList(
  async ({ actor, query }) => {
    const { session, section } = await studentAcademic(actor)
    return page(
      view(Assignment, {
        sessionId: session._id,
        sectionId: section._id,
        isPublished: true,
      }),
      query,
      { dueDate: 1, _id: 1 },
    )
  },
  { path: '/assignments', name: 'Assignment[]' },
)

studentList(
  async ({ actor, query }) => {
    const { session, section } = await studentAcademic(actor)
    return page(
      view(Resource, {
        sessionId: session._id,
        sectionId: section._id,
        isPublished: true,
      }),
      query,
    )
  },
  { path: '/resources', name: 'Resource[]' },
)

async function publishedExamIds(session, section) {
  const exams = await view(Exam, {
    sessionId: session._id,
    sectionId: section._id,
    isPublished: true,
  })
    .select('_id')
  return exams.map((exam) => exam._id)
}

function publishedMarksQuery(enrollment, examIds) {
  return view(Mark, {
    enrollmentId: enrollment._id,
    studentId: enrollment.studentId,
    examId: { $in: examIds },
    isPublished: true,
  }).populate('examId', 'name date maxMarks subjectId')
}

studentList(
  async ({ actor, query }) => {
    const { session, enrollment, section } = await studentAcademic(actor)
    const examIds = await publishedExamIds(session, section)
    return page(
      publishedMarksQuery(enrollment, examIds),
      query,
    )
  },
  { path: '/results', name: 'Mark[]' },
)

route(
  'GET',
  '/student/progress',
  'student',
  {},
  'StudentProgress[]',
  async ({ actor }) => {
    const { session, enrollment, section } = await studentAcademic(actor)
    const examIds = await publishedExamIds(session, section)
    const marks = await publishedMarksQuery(enrollment, examIds)
    const subjects = new Map()
    for (const mark of marks) {
      const exam = mark.examId
      if (!exam) continue
      const subjectKey = String(exam.subjectId)
      const summary = subjects.get(subjectKey) || {
        subjectId: exam.subjectId,
        score: 0,
        maxMarks: 0,
        assessments: 0,
      }
      summary.score += mark.score
      summary.maxMarks += exam.maxMarks
      summary.assessments += 1
      subjects.set(subjectKey, summary)
    }
    return [...subjects.values()].map((summary) => ({
      ...summary,
      percentage: summary.maxMarks
        ? Math.round((summary.score / summary.maxMarks) * 10000) / 100
        : 0,
    }))
  },
)

route(
  'GET',
  '/student/profile',
  'student',
  {},
  'StudentProfile',
  async ({ actor }) => {
    const { session, enrollment, section } = await studentAcademic(actor)
    const user = await User.findOne({
      _id: actor.id,
      role: 'student',
      ...active,
    }).select('name email code phone')
    return {
      user,
      enrollment: {
        id: enrollment.id,
        rollNo: enrollment.rollNo,
        session: { id: session.id, name: session.name },
        section: { id: section.id, name: section.name, classId: section.classId },
      },
    }
  },
)

route(
  'GET',
  '/student/dashboard',
  'student',
  {},
  'StudentDashboard',
  async ({ actor }) => {
    const { session, enrollment, section } = await studentAcademic(actor)
    const academicScope = { sessionId: session._id, sectionId: section._id }
    const [attendance, assignments, exams, results] = await Promise.all([
      Attendance.countDocuments({
        ...academicScope,
        enrollmentId: enrollment._id,
        isPublished: true,
        ...active,
      }),
      Assignment.countDocuments({
        ...academicScope,
        isPublished: true,
        ...active,
      }),
      Exam.countDocuments({
        ...academicScope,
        isPublished: true,
        ...active,
      }),
      publishedExamIds(session, section).then((examIds) =>
        Mark.countDocuments({
          enrollmentId: enrollment._id,
          studentId: actor.id,
          examId: { $in: examIds },
          isPublished: true,
          ...active,
        }),
      ),
    ])
    return {
      session: { id: session.id, name: session.name },
      section: { id: section.id, name: section.name, classId: section.classId },
      counts: { attendance, assignments, exams, results },
    }
  },
)

studentList(
  async ({ actor, query }) => {
    const { section } = await studentAcademic(actor)
    const allocations = await Allocation.find({
      sectionId: section._id,
      ...active,
    }).select('teacherId')
    const teacherIds = [
      ...new Set([section.classTeacherId, ...allocations.map((item) => item.teacherId)].map(String)),
    ]
    return page(
      User.find({
        _id: { $in: teacherIds },
        role: 'teacher',
        ...active,
      }).select('name code phone'),
      query,
    )
  },
  { path: '/teachers', name: 'Teacher[]' },
)
