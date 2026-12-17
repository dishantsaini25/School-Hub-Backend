import { active, check, get, same } from '../schema.js'
import { account, linked } from '../identity/auth.js'
import { User } from '../identity/models.js'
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
import { Assignment, Resource, Submission } from '../communication/models.js'

export async function current() {
  return check(
    await AcademicSession.findOne({ isCurrent: true, ...active }),
    404,
    'No current academic session',
  )
}

export async function enrolled(studentId, sessionId) {
  const session = sessionId
    ? await AcademicSession.findOne({ _id: sessionId, ...active })
    : await current()
  check(session, 404, 'Academic session unavailable')
  return check(
    await Enrollment.findOne({
      studentId,
      sessionId: session._id,
      ...active,
    }),
    404,
    'Student is not enrolled in this academic session',
  )
}

export async function guardSection(sectionId) {
  const section = await get(Section, sectionId)
  const session = await current()
  check(same(section.sessionId, session._id), 409, 'Section is not in the current session')
  return section
}

export async function allowed(teacherId, sectionId, subjectId = undefined) {
  const section = await guardSection(sectionId)
  check(await account(teacherId, 'teacher'), 403, 'Teacher unavailable')

  if (!subjectId) {
    check(same(section.classTeacherId, teacherId), 403, 'Class teacher required')
    return section
  }
  check(
    await Allocation.exists({
      teacherId,
      sectionId: section._id,
      subjectId,
      ...active,
    }),
    403,
    'Subject allocation required',
  )
  return section
}

export async function seat(doc) {
  check(doc, 400, 'Enrollment required')
  check(await account(doc.studentId, 'student'), 404, 'Student unavailable')
  const session = await get(AcademicSession, doc.sessionId)
  const section = await get(Section, doc.sectionId)
  check(same(section.sessionId, session._id), 400, 'Section session mismatch')

  const currentEnrollment = { _id: { $ne: doc._id } }
  check(
    !(await Enrollment.exists({
      studentId: doc.studentId,
      sessionId: session._id,
      ...currentEnrollment,
      ...active,
    })),
    409,
    'Student is already enrolled in this academic session',
  )

  // A shared Section write makes concurrent reservations conflict and retry
  // before the enrollment count is checked inside the surrounding transaction.
  const locked = await Section.updateOne(
    { _id: section._id, ...active },
    { $inc: { __v: 1 } },
    { timestamps: false },
  )
  check(locked.modifiedCount === 1, 404, 'Section unavailable')

  const enrollmentCount = await Enrollment.countDocuments({
    sectionId: section._id,
    ...currentEnrollment,
    ...active,
  })
  check(enrollmentCount < section.capacity, 409, 'Section is full')
  return section
}

async function academicContext(studentId, query) {
  const enrollment = await enrolled(studentId, query.sessionId)
  const [student, section] = await Promise.all([
    User.findOne({ _id: studentId, role: 'student', ...active }),
    get(Section, enrollment.sectionId),
  ])
  check(student, 404, 'Student unavailable')
  check(same(section.sessionId, enrollment.sessionId), 400, 'Enrollment session mismatch')
  const [session, classRecord] = await Promise.all([
    AcademicSession.findOne({ _id: enrollment.sessionId, ...active }),
    get(Class, section.classId),
  ])
  return { student, enrollment, section, session, classRecord }
}

async function attendanceRead(studentId, query, context) {
  const filter = {
    studentId,
    sectionId: context.section._id,
    ...active,
    ...(query.fromDate || query.toDate
      ? {
          date: {
            ...(query.fromDate ? { $gte: query.fromDate } : {}),
            ...(query.toDate ? { $lte: query.toDate } : {}),
          },
        }
      : {}),
  }
  const records = await Attendance.find(filter).sort({ date: -1, period: 1 })
  const daily = records.filter((record) => record.period === 0)
  const relevant = daily.length ? daily : records
  const days = new Set(relevant.map((record) => record.date)).size
  const attended = relevant.filter((record) =>
    ['present', 'late'].includes(record.status),
  ).length
  return {
    days,
    percentage: relevant.length
      ? Math.round((attended / relevant.length) * 10000) / 100
      : 0,
    records,
  }
}

async function resultsRead(studentId, context) {
  const exams = await Exam.find({
    sectionId: context.section._id,
    published: true,
    ...active,
  })
    .populate('subjectId', 'name code')
    .sort({ date: -1, _id: -1 })
  const marks = await Mark.find({
    studentId,
    examId: { $in: exams.map((exam) => exam._id) },
    ...active,
  }).populate('examId')
  const byExam = new Map(marks.map((mark) => [String(mark.examId?._id), mark]))
  const results = exams.flatMap((exam) => {
    const mark = byExam.get(String(exam._id))
    if (!mark) return []
    const percentage = mark.isAbsent
      ? 0
      : Math.round((mark.marksObtained / exam.maxMarks) * 10000) / 100
    return [
      {
        exam,
        marksObtained: mark.marksObtained,
        maxMarks: exam.maxMarks,
        isAbsent: mark.isAbsent,
        percentage,
        grade: mark.isAbsent ? 'Absent' : grade(percentage),
      },
    ]
  })
  return results
}

function grade(percentage) {
  if (percentage >= 90) return 'A+'
  if (percentage >= 80) return 'A'
  if (percentage >= 70) return 'B'
  if (percentage >= 60) return 'C'
  if (percentage >= 50) return 'D'
  return 'F'
}

async function assignmentsRead(studentId, context) {
  const assignments = await Assignment.find({
    sectionId: context.section._id,
    status: 'published',
    ...active,
  })
    .populate('subjectId', 'name code')
    .populate('teacherId', 'name')
    .sort({ dueDate: 1, _id: 1 })
  const submissions = await Submission.find({
    studentId,
    assignmentId: { $in: assignments.map((assignment) => assignment._id) },
    ...active,
  })
  const byAssignment = new Map(
    submissions.map((submission) => [String(submission.assignmentId), submission]),
  )
  return assignments.map((assignment) => ({
    ...assignment.toJSON(),
    submission: byAssignment.get(String(assignment._id)) || null,
  }))
}

async function teachersRead(context) {
  return Allocation.find({ sectionId: context.section._id, ...active })
    .populate('teacherId', 'name code phone')
    .populate('subjectId', 'name code')
    .sort({ createdAt: 1, _id: 1 })
}

async function progressRead(studentId, context) {
  const results = await resultsRead(studentId, context)
  const subjects = new Map()
  for (const result of results) {
    const subject = result.exam.subjectId
    const key = String(subject?._id)
    const summary = subjects.get(key) || {
      subjectId: subject?._id,
      subject: subject?.name,
      marksObtained: 0,
      maxMarks: 0,
      exams: 0,
    }
    summary.marksObtained += result.isAbsent ? 0 : result.marksObtained
    summary.maxMarks += result.maxMarks
    summary.exams += 1
    subjects.set(key, summary)
  }
  return [...subjects.values()].map((summary) => ({
    ...summary,
    percentage: summary.maxMarks
      ? Math.round((summary.marksObtained / summary.maxMarks) * 10000) / 100
      : 0,
  }))
}

export async function view(studentId, kind, query = {}) {
  const context = await academicContext(studentId, query)
  const { student, enrollment, section, classRecord } = context
  switch (kind) {
    case 'profile':
      return {
        student: {
          id: student.id,
          name: student.name,
          email: student.email,
          code: student.code,
          phone: student.phone,
        },
        enrollment,
        section: { ...section.toJSON(), class: classRecord },
      }
    case 'attendance':
      return attendanceRead(studentId, query, context)
    case 'results':
      return resultsRead(studentId, context)
    case 'assignments':
      return assignmentsRead(studentId, context)
    case 'teachers':
      return teachersRead(context)
    case 'timetable':
      return Timetable.find({
        sessionId: enrollment.sessionId,
        sectionId: section._id,
        ...active,
      })
        .populate('teacherId', 'name')
        .populate('subjectId', 'name code')
        .sort({ day: 1, period: 1 })
    case 'exams':
      return Exam.find({
        sectionId: section._id,
        published: true,
        ...active,
      })
        .populate('subjectId', 'name code')
        .sort({ date: 1, _id: 1 })
    case 'resources':
      return Resource.find({ sectionId: section._id, ...active })
        .populate('subjectId', 'name code')
        .populate('teacherId', 'name')
        .sort({ createdAt: -1, _id: -1 })
    case 'dashboard': {
      const [attendance, results, assignments] = await Promise.all([
        attendanceRead(studentId, query, context),
        resultsRead(studentId, context),
        assignmentsRead(studentId, context),
      ])
      return {
        name: student.name,
        section: { ...section.toJSON(), class: classRecord },
        rollNo: enrollment.rollNo,
        attendancePercent: attendance.percentage,
        latestResult: results[0] || null,
        assignments,
      }
    }
    case 'progress':
      return progressRead(studentId, context)
    default:
      check(false, 400, 'Unknown academic view')
  }
}

export async function parentView(parentId, studentId, kind, query = {}) {
  await linked(parentId, studentId)
  return view(studentId, kind, query)
}
