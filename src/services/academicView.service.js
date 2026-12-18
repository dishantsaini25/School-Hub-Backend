import { User } from '../models/user.model.js'
import { AcademicSession } from '../models/academicSession.model.js'
import { Allocation } from '../models/allocation.model.js'
import { Attendance } from '../models/attendance.model.js'
import { Class } from '../models/class.model.js'
import { Enrollment } from '../models/enrollment.model.js'
import { Exam } from '../models/exam.model.js'
import { Mark } from '../models/mark.model.js'
import { Section } from '../models/section.model.js'
import { Timetable } from '../models/timetable.model.js'
import { Assignment } from '../models/assignment.model.js'
import { Resource } from '../models/resource.model.js'
import { Submission } from '../models/submission.model.js'
import { active, get, same } from '../utils/records.util.js'
import { check } from '../utils/error.util.js'
import { enrolled } from './academicScope.service.js'
import { linked } from './parentLink.service.js'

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

async function attendanceRead(studentId, context) {
  const filter = {
    studentId,
    sectionId: context.section._id,
    ...active,
  }
  const records = await Attendance.find(filter).sort({ date: 1, period: 1, _id: 1 })
  const dailyRecords = records.filter((record) => record.period === 0)
  const attended = dailyRecords.filter((record) =>
    ['present', 'late'].includes(record.status),
  ).length
  return {
    days: dailyRecords.length,
    percentage: dailyRecords.length
      ? Math.round((attended / dailyRecords.length) * 10000) / 100
      : null,
    records,
  }
}

// Start from published exams in this section so draft marks never enter the student or guardian results.
async function resultsRead(studentId, context) {
  const exams = await Exam.find({
    sectionId: context.section._id,
    published: true,
    ...active,
  })
    .populate('subjectId', 'name')
    .sort({ date: 1, _id: 1 })
  const marks = await Mark.find({
    studentId,
    examId: { $in: exams.map((exam) => exam._id) },
    ...active,
  })
  const byExam = new Map(marks.map((mark) => [String(mark.examId?._id), mark]))
  const results = exams.flatMap((exam) => {
    const mark = byExam.get(String(exam._id))
    if (!mark) return []
    // Grades use the rounded percentage, so rounding can move a result across a cutoff.
    const percentage = mark.isAbsent
      ? 0
      : Math.round((mark.marksObtained / exam.maxMarks) * 10000) / 100
    return [
      {
        name: exam.name,
        subject: exam.subjectId?.name,
        date: exam.date,
        marksObtained: mark.marksObtained,
        maxMarks: exam.maxMarks,
        isAbsent: mark.isAbsent,
        percentage,
        grade: grade(percentage),
      },
    ]
  })
  return results
}

function grade(percentage) {
  if (percentage >= 90) return 'A+'
  if (percentage >= 80) return 'A'
  if (percentage >= 60) return 'B'
  if (percentage >= 40) return 'C'
  return 'F'
}

async function assignmentsRead(studentId, context) {
  const assignments = await Assignment.find({
    sectionId: context.section._id,
    status: 'published',
    ...active,
  })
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
    .populate('teacherId', 'name')
    .populate('subjectId', 'name')
    .sort({ createdAt: 1, _id: 1 })
}

async function monthlyAttendanceRead(studentId, context) {
  const records = await Attendance.find({
    studentId,
    sectionId: context.section._id,
    period: 0,
    ...active,
  }).sort({ date: 1, _id: 1 })
  const months = new Map()
  for (const record of records) {
    const month = record.date.slice(0, 7)
    const summary = months.get(month) || { month, days: 0, attended: 0 }
    summary.days += 1
    if (['present', 'late'].includes(record.status)) summary.attended += 1
    months.set(month, summary)
  }
  return [...months.values()].map(({ month, days, attended }) => ({
    month,
    percentage: Math.round((attended / days) * 10000) / 100,
  }))
}

async function progressRead(studentId, context) {
  const [results, monthly] = await Promise.all([
    resultsRead(studentId, context),
    monthlyAttendanceRead(studentId, context),
  ])
  return { results, monthly }
}

export async function view(studentId, kind, query = {}) {
  const context = await academicContext(studentId, query)
  const { student, enrollment, section } = context
  switch (kind) {
    case 'profile':
      return {
        student,
        enrollment,
        section,
      }
    case 'attendance':
      return attendanceRead(studentId, context)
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
        .populate('subjectId', 'name')
        .sort({ day: 1, period: 1 })
    case 'exams':
      return Exam.find({
        sectionId: section._id,
        ...active,
      })
        .populate('subjectId', 'name')
        .sort({ date: 1, _id: 1 })
    case 'resources':
      return Resource.find({ sectionId: section._id, ...active })
        .sort({ createdAt: -1, _id: -1 })
    case 'dashboard': {
      const [attendance, results, assignments] = await Promise.all([
        attendanceRead(studentId, context),
        resultsRead(studentId, context),
        assignmentsRead(studentId, context),
      ])
      return {
        name: student.name,
        section: section.name,
        rollNo: enrollment.rollNo,
        attendancePercent: attendance.percentage,
        latestResult: results.at(-1) || null,
        assignments: assignments.length,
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
