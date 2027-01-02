import assert from 'node:assert/strict'
import { devNull } from 'node:os'
import test from 'node:test'
import mongoose from 'mongoose'
import { startReplica } from './replica.js'

Object.assign(process.env, { DOTENV_PATH: devNull, DOTENV_CONFIG_PATH: devNull, NODE_ENV: 'test', MONGODB_URI: '' })
const { view, parentView } = await import('../src/services/academicView.service.js')
await import('../src/models/index.js')

test('scoped academic reads retain results and avoid redundant queries', { timeout: 60000 }, async (t) => {
  const uri = await startReplica(t)
  if (!uri) return
  assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/schoolhub_test\?replicaSet=test$/)
  await mongoose.connect(uri)
  const { User, AcademicSession, Class, Section, Subject, Enrollment, Attendance, Exam, Mark, Assignment, ParentLink } = mongoose.models
  const makeUser = (role, name) => User.create({ role, name, email: `${name.toLowerCase()}@school.test`, passwordHash: 'synthetic' })
  const [student, teacher, parent, stranger] = await Promise.all([
    makeUser('student', 'Student'), makeUser('teacher', 'Teacher'),
    makeUser('parent', 'Parent'), makeUser('parent', 'Stranger'),
  ])
  const [current, historical, grade] = await Promise.all([
    AcademicSession.create({ name: 'Current', startDate: '2026-04-01', endDate: '2027-03-31', isCurrent: true }),
    AcademicSession.create({ name: 'Historical', startDate: '2025-04-01', endDate: '2026-03-31', isCurrent: false }),
    Class.create({ name: 'Grade 7' }),
  ])
  const sectionFor = (session) => Section.create({
    sessionId: session.id, classId: grade.id, name: session.name, classTeacherId: teacher.id, capacity: 10,
  })
  const [section, formerSection, subject] = await Promise.all([
    sectionFor(current), sectionFor(historical), Subject.create({ classId: grade.id, name: 'Maths', code: 'MATH' }),
  ])
  await Enrollment.create([{ sectionId: section.id, sessionId: current.id, studentId: student.id, rollNo: '01' },
    { sectionId: formerSection.id, sessionId: historical.id, studentId: student.id, rollNo: '02' }])
  await ParentLink.create({ parentId: parent.id, studentId: student.id, relation: 'guardian' })
  await Attendance.create([
    { studentId: student.id, sectionId: section.id, date: '2026-06-05', period: 0, status: 'late', markedBy: teacher.id },
    { studentId: student.id, sectionId: section.id, date: '2026-06-05', period: 1, status: 'absent', subjectId: subject.id, markedBy: teacher.id },
  ])
  const examFields = { sectionId: section.id, subjectId: subject.id, maxMarks: 20, date: '2026-06-05' }
  const [exam, draft] = await Exam.create([
    { ...examFields, name: 'Published paper', published: true },
    { ...examFields, name: 'Unpublished paper', published: false },
  ])
  await Mark.create([exam, draft].map(({ id }) => ({
    examId: id, studentId: student.id, marksObtained: 18, isAbsent: false, enteredBy: teacher.id,
  })))
  await Assignment.create({ teacherId: teacher.id, sectionId: section.id, subjectId: subject.id,
    title: 'Practice', description: 'Read the chapter', dueDate: '2026-06-10', status: 'published', maxMarks: 10 })

  async function measured(callback) {
    const calls = []
    mongoose.set('debug', (collection, method) => {
      if (method.startsWith('find') || method === 'countDocuments') calls.push(`${collection}.${method}`)
    })
    try {
      return { response: await callback(), calls }
    } finally {
      mongoose.set('debug', false)
    }
  }
  const score = { name: 'Published paper', subject: 'Maths', date: '2026-06-05',
    marksObtained: 18, maxMarks: 20, isAbsent: false, percentage: 90, grade: 'A+' }
  const dashboard = await measured(() => view(student.id, 'dashboard'))
  assert.deepEqual(dashboard.response, { name: 'Student', section: 'Current', rollNo: '01',
    attendancePercent: 100, latestResult: score, assignments: 1 })

  const history = await measured(() => parentView(parent.id, student.id, 'results', { sessionId: historical.id }))
  assert.deepEqual(history.response, [])
  assert.deepEqual(await parentView(parent.id, student.id, 'results'), [score])
  await assert.rejects(parentView(stranger.id, student.id, 'results'), { http: 403 })
  await assert.rejects(view(teacher.id, 'results', { sessionId: historical.id }), { http: 404 })
  const profile = await view(student.id, 'profile', { sessionId: historical.id })
  assert.equal(profile.enrollment.rollNo, '02')
  assert.equal(String(profile.section.classId), grade.id)
  await Class.updateOne({ _id: grade.id }, { archived: true })
  await assert.rejects(view(student.id, 'results', { sessionId: historical.id }), { http: 404 })

  t.diagnostic(`Dashboard queries (${dashboard.calls.length}): ${dashboard.calls.join(', ')}`)
  t.diagnostic(`Historical linked Parent queries (${history.calls.length}): ${history.calls.join(', ')}`)
  assert.equal(dashboard.calls.length, 10)
  assert.equal(dashboard.calls.filter((call) => call.startsWith('academicsessions.')).length, 1)
  assert.ok(dashboard.calls.includes('assignments.countDocuments'))
  assert.ok(!dashboard.calls.includes('submissions.find'))
  assert.equal(history.calls.length, 8)
  assert.ok(!history.calls.includes('marks.find'))
})
