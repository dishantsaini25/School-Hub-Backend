import assert from 'node:assert/strict'
import test from 'node:test'
import '../src/academics/routes.js'
import { contract } from '../src/http.js'
import {
  Attendance,
  Enrollment,
  Exam,
  Mark,
  Timetable,
} from '../src/academics/models.js'

const id = '0123456789abcdef01234567'

test('academic models reject invalid dates, times, weekdays, and scores', async () => {
  assert.equal(Exam.schema.path('durationMinutes').instance, 'Number')
  assert.equal(Exam.schema.path('maxMarks').instance, 'Number')

  const cases = [
    [
      Attendance,
      {
        enrollmentId: id,
        studentId: id,
        sessionId: id,
        sectionId: id,
        subjectId: id,
        date: '2026-02-31',
        status: 'present',
        markedBy: id,
      },
      'date',
    ],
    [
      Timetable,
      {
        sessionId: id,
        sectionId: id,
        subjectId: id,
        teacherId: id,
        dayOfWeek: 8,
        startTime: '25:00',
        endTime: '09:00',
      },
      ['dayOfWeek', 'startTime'],
    ],
    [
      Exam,
      {
        sessionId: id,
        sectionId: id,
        subjectId: id,
        name: 'Midterm',
        date: 'not-a-date',
        startTime: '09:00',
        durationMinutes: 0,
        maxMarks: 100,
      },
      ['date', 'durationMinutes'],
    ],
    [
      Mark,
      {
        examId: id,
        enrollmentId: id,
        studentId: id,
        score: -1,
        gradedBy: id,
      },
      ['score'],
    ],
  ]

  for (const [Model, fields, field] of cases) {
    await assert.rejects(new Model(fields).validate(), (error) => {
      for (const name of Array.isArray(field) ? field : [field])
        assert.ok(error.errors[name], `${Model.modelName}.${name} should fail`)
      return true
    })
  }
})

test('admin CRUD and student academic read routes are registered', () => {
  const registered = new Set(contract.map(({ method, path }) => `${method} ${path}`))
  const adminPaths = [
    '/admin/enrollments',
    '/admin/allocations',
    '/admin/timetables',
    '/admin/exams',
  ]
  for (const path of adminPaths) {
    for (const method of ['GET', 'POST'])
      assert.ok(registered.has(`${method} ${path}`), `${method} ${path}`)
    for (const method of ['GET', 'PATCH', 'DELETE'])
      assert.ok(
        registered.has(`${method} ${path}/:id`),
        `${method} ${path}/:id`,
      )
  }
  for (const path of [
    '/student/dashboard',
    '/student/profile',
    '/student/teachers',
    '/student/attendance',
    '/student/timetable',
    '/student/exams',
    '/student/assignments',
    '/student/resources',
    '/student/results',
    '/student/progress',
  ]) {
    assert.ok(registered.has(`GET ${path}`), `${path} should be registered`)
  }
})

test('active enrollment and roll-number uniqueness are backed by database indexes', () => {
  const uniqueKeys = Enrollment.schema
    .indexes()
    .filter(([, options]) => options.unique)
    .map(([keys]) => Object.keys(keys).join(' '))
  assert.ok(uniqueKeys.includes('studentId sessionId'))
  assert.ok(uniqueKeys.includes('sectionId rollNo'))
})
