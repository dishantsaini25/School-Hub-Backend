import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { devNull } from 'node:os'
import test from 'node:test'
import jwt from 'jsonwebtoken'
import mongoose from 'mongoose'
import request from 'supertest'
import { startReplica } from './replica.js'
import { errors } from '../src/middleware/error.middleware.js'
import { validateRequest } from '../src/middleware/validate.middleware.js'
import { createTeacherResourceSchema, updateTeacherResourceSchema } from '../src/validators/teacher.validator.js'

Object.assign(process.env, {
  DOTENV_CONFIG_PATH: devNull,
  DOTENV_PATH: devNull,
  NODE_ENV: 'test',
  MONGODB_URI: '',
  JWT_SECRET: randomBytes(32).toString('hex'),
  PORTAL: 'http://localhost:5173',
  SITE: 'http://localhost:3000',
  RAZORPAY_KEY_ID: '',
})

const { app } = await import('../src/app.js')
const { contract } = await import('../src/contracts/index.js')
const { connect } = await import('../src/config/database.js')
const { env } = await import('../src/config/env.js')
const { today } = await import('../src/utils/date.util.js')
const { Audit } = await import('../src/models/audit.model.js')
const { Login } = await import('../src/models/login.model.js')
const { ParentLink } = await import('../src/models/parentLink.model.js')
const { User } = await import('../src/models/user.model.js')
const { Assignment } = await import('../src/models/assignment.model.js')
const { Notification } = await import('../src/models/notification.model.js')
const { Resource } = await import('../src/models/resource.model.js')
const { Submission } = await import('../src/models/submission.model.js')
const { AcademicSession } = await import('../src/models/academicSession.model.js')
const { Allocation } = await import('../src/models/allocation.model.js')
const { Attendance } = await import('../src/models/attendance.model.js')
const { Class } = await import('../src/models/class.model.js')
const { Enrollment } = await import('../src/models/enrollment.model.js')
const { Exam } = await import('../src/models/exam.model.js')
const { Mark } = await import('../src/models/mark.model.js')
const { Section } = await import('../src/models/section.model.js')
const { Subject } = await import('../src/models/subject.model.js')
const { Timetable } = await import('../src/models/timetable.model.js')
const { LeaveRequest } = await import('../src/models/leaveRequest.model.js')

const api = request(app)
const covered = new Set()
const expectedRoutes = [
  'GET /teacher/classes',
  'GET /teacher/class-teacher-sections',
  'GET /teacher/dashboard',
  'GET /teacher/classes/:id/students',
  'GET /teacher/timetable',
  'GET /teacher/exams',
  'GET /teacher/assignments',
  'POST /teacher/assignments',
  'GET /teacher/assignments/:id',
  'PATCH /teacher/assignments/:id',
  'DELETE /teacher/assignments/:id',
  'GET /teacher/assignments/:id/submissions',
  'GET /teacher/resources',
  'POST /teacher/resources',
  'GET /teacher/resources/:id',
  'PATCH /teacher/resources/:id',
  'DELETE /teacher/resources/:id',
  'GET /teacher/attendance',
  'POST /teacher/attendance/bulk',
  'PATCH /teacher/attendance/:id',
  'GET /teacher/marks',
  'POST /teacher/marks/bulk',
  'PATCH /teacher/marks/:id',
  'GET /teacher/leaves',
  'PATCH /teacher/leaves/:id',
]

const resourceCreateBody = {
  sectionId: '1'.repeat(24),
  subjectId: '2'.repeat(24),
  title: 'Resource title',
  description: 'Resource description',
}
const resourcePatchId = '3'.repeat(24)

for (const [method, schema, params, fields] of [
  ['POST', createTeacherResourceSchema, {}, resourceCreateBody],
  ['PATCH', updateTeacherResourceSchema, { id: resourcePatchId }, { title: 'Updated title' }],
]) {
  const validate = validateRequest(schema)

  function fieldError(body, field) {
    assert.throws(() => validate({ params, body, query: {} }, { locals: {} }, () => {}), (error) => {
      let status
      let response
      errors(error, { method }, {
        status(code) {
          status = code
          return this
        },
        json(value) { response = value },
      })
      assert.equal(status, 400)
      assert.deepEqual(response, {
        success: false,
        code: 'INVALID',
        message: 'INVALID',
        fieldErrors: { [field]: response.fieldErrors[field] },
      })
      assert.equal(typeof response.fieldErrors[field], 'string')
      return true
    })
  }

  test(`resource URL validation (${method}) rejects embedded credentials`, () => {
    for (const url of [
      'https://example-user@school.test/lesson',
      'https://example-user:example-password@school.test/lesson',
      'https://:example-password@school.test/lesson',
      'https://%75ser:p%40ss@school.test/lesson',
    ]) fieldError({ ...fields, url }, 'url')
  })

  test(`resource URL validation (${method}) preserves existing input rules`, () => {
    for (const url of [
      undefined,
      'https://school.test/lesson?contact=example@school.test',
      'https://school.test/' + 'a'.repeat(4096),
    ]) {
      const body = url === undefined ? fields : { ...fields, url }
      const res = { locals: {} }
      let advanced = false
      validate({ params, body, query: {} }, res, () => { advanced = true })
      assert.equal(advanced, true)
      assert.deepEqual(res.locals.validated.body, body)
    }
    for (const url of ['http://school.test/lesson', 'ftp://school.test/lesson', 'https://[bad', '', null]) {
      fieldError({ ...fields, url }, 'url')
    }
    fieldError({ ...fields, title: 'a'.repeat(181) }, 'title')
    fieldError({ ...fields, description: 'a'.repeat(2001) }, 'description')
  })
}

function call(method, path, who, body, query) {
  const req = api[method.toLowerCase()]('/api/v1' + path)
  if (who) req.auth(who.token, { type: 'bearer' })
  if (body !== undefined) req.send(body)
  if (query) req.query(query)
  return req
}

function success(response, method, path, shape) {
  assert.equal(response.status, method === 'POST' ? 201 : 200)
  assert.equal(response.body.success, true)
  assert.equal(response.body.message, 'OK')
  const { data } = response.body
  if (shape === 'array') {
    assert.ok(Array.isArray(data))
  } else {
    assert.ok(data && typeof data === 'object' && !Array.isArray(data))
    if (shape === 'document') assert.match(data._id, /^[a-f0-9]{24}$/)
  }
  covered.add(method + ' ' + path.replace(/\/[a-f0-9]{24}(?=\/|$)/g, '/:id'))
  return data
}

async function ok(method, path, who, shape, { body, query } = {}) {
  const response = await call(method, path, who, body, query)
    .expect(method === 'POST' ? 201 : 200)
  return { data: success(response, method, path, shape), pagination: response.body.pagination }
}

function shiftDate(value, days) {
  const date = new Date(value)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

let sequence = 0
async function account(role, name = role) {
  sequence += 1
  const user = await User.create({
    name, role, email: role + '-' + sequence + '@school.test',
    passwordHash: 'test-password-hash',
    ...(role === 'student' ? { code: 'ST-' + sequence, phone: 'test-private-phone' } : {}),
  })
  const login = await Login.create({
    userId: user.id,
    tokenHash: randomBytes(32).toString('hex'),
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  })
  const token = jwt.sign({ sub: user.id, sid: login.id }, env.JWT_SECRET, {
    algorithm: 'HS256', expiresIn: '15m',
  })
  return { user, token }
}

async function fixture() {
  const [admin, lead, teacher, other, student, peer, outsider, inactive, parent] =
    await Promise.all([
      account('admin'), account('teacher', 'Class lead'), account('teacher', 'Subject teacher'),
      account('teacher', 'Other teacher'), account('student', 'Student One'),
      account('student', 'Student Two'), account('student', 'Outside student'),
      account('student', 'Archived student'), account('parent'),
    ])
  const day = today()
  const session = await AcademicSession.create({
    name: 'Current session', startDate: shiftDate(day, -30),
    endDate: shiftDate(day, 30), isCurrent: true,
  })
  const historical = await AcademicSession.create({
    name: 'Historical session', startDate: shiftDate(day, -100),
    endDate: shiftDate(day, -31), isCurrent: false,
  })
  const [schoolClass, anotherClass] = await Class.create([{ name: 'Grade A' }, { name: 'Grade B' }])
  const [section, otherSection, emptySection, oldSection] = await Section.create([
    { name: 'A', classId: schoolClass.id, sessionId: session.id, capacity: 20, classTeacherId: lead.user.id },
    { name: 'B', classId: schoolClass.id, sessionId: session.id, capacity: 20, classTeacherId: other.user.id },
    { name: 'C', classId: schoolClass.id, sessionId: session.id, capacity: 20, classTeacherId: other.user.id },
    { name: 'Old', classId: schoolClass.id, sessionId: historical.id, capacity: 20, classTeacherId: lead.user.id },
  ])
  const [subject, otherSubject] = await Subject.create([
    { classId: schoolClass.id, code: 'MATH', name: 'Mathematics' },
    { classId: schoolClass.id, code: 'SCI', name: 'Science' },
  ])
  const [allocation] = await Allocation.create([
    { teacherId: teacher.user.id, sectionId: section.id, subjectId: subject.id },
    { teacherId: teacher.user.id, sectionId: emptySection.id, subjectId: subject.id },
    { teacherId: teacher.user.id, sectionId: oldSection.id, subjectId: subject.id },
    { teacherId: other.user.id, sectionId: otherSection.id, subjectId: otherSubject.id },
  ])
  const enrollment = (studentId, target, rollNo, archived = false) => ({
    studentId, sectionId: target.id, sessionId: target.sessionId, rollNo, archived,
  })
  const missingId = new mongoose.Types.ObjectId()
  await Enrollment.create([
    enrollment(student.user.id, section, '1'),
    enrollment(peer.user.id, section, '2'),
    enrollment(outsider.user.id, otherSection, '1'),
    enrollment(inactive.user.id, section, '3'),
    enrollment(student.user.id, oldSection, '1'),
    enrollment(parent.user.id, section, '4'),
    enrollment(missingId, section, '5'),
  ])
  const archived = await account('student', 'Archived enrollment')
  await Enrollment.create(enrollment(archived.user.id, section, '6', true))
  await User.updateOne({ _id: inactive.user.id }, { $set: { archived: true } })
  await ParentLink.create({ parentId: parent.user.id, studentId: student.user.id, relation: 'guardian' })
  return {
    admin, lead, teacher, other, student, peer, outsider, inactive, parent, archived, missingId,
    day, session, schoolClass, anotherClass, section, otherSection, emptySection, oldSection,
    subject, otherSubject, allocation,
  }
}

function work(f) {
  return { sectionId: f.section.id, subjectId: f.subject.id, title: 'School work', description: 'Instructions' }
}

function assignment(f, values = {}) {
  return {
    ...work(f), teacherId: f.teacher.user.id, maxMarks: 100,
    dueDate: shiftDate(f.day, 1), status: 'draft', ...values,
  }
}

function exam(f, values = {}) {
  return Exam.create({
    sectionId: f.section.id, subjectId: f.subject.id, name: 'Assessment', date: f.day,
    maxMarks: 100, published: false, ...values,
  })
}

function leave(f, studentId, values = {}) {
  return LeaveRequest.create({
    studentId, parentId: f.parent.user.id, sectionId: f.section.id,
    fromDate: f.day, toDate: f.day, reason: 'Appointment', status: 'pending', ...values,
  })
}

function ids(rows) {
  return rows.map((row) => row._id).sort()
}

test('teacher workflows on a disposable replica set', { timeout: 180000 }, async (t) => {
  const uri = await startReplica(t)
  if (!uri) return
  assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:\d+\/schoolhub_test\?replicaSet=test$/)
  assert.equal(mongoose.connection.readyState, 0)
  env.MONGODB_URI = uri
  await connect()
  assert.equal(mongoose.connection.name, 'schoolhub_test')

  const teacherRoutes = contract.filter(({ path }) => path.startsWith('/teacher/'))
  assert.deepEqual(teacherRoutes.map(({ method, path }) => method + ' ' + path).sort(), [...expectedRoutes, 'PATCH /teacher/submissions/:id'].sort())
  assert.ok(teacherRoutes.every(({ access }) => access === 'teacher'))

  async function scenario(name, run) {
    await t.test(name, async (subtest) => {
      for (const Model of Object.values(mongoose.models)) await Model.deleteMany({})
      await run(await fixture(), subtest)
    })
  }

  await scenario('overview, roster and academic reads enforce current subject scope', async (f) => {
    await call('GET', '/teacher/classes').expect(401)
    await call('GET', '/teacher/classes', f.student).expect(403)
    await call('GET', '/teacher/classes', f.teacher, undefined, { extra: 1 }).expect(400)
    const [archivedSection, archivedSubject, unrelatedSubject] = await Promise.all([
      Section.create({
        sessionId: f.session.id,
        classId: f.schoolClass.id,
        classTeacherId: f.lead.user.id,
        name: 'Archived section',
        capacity: 20,
        archived: true,
      }),
      Subject.create({ classId: f.schoolClass.id, name: 'Archived subject', code: 'OLD', archived: true }),
      Subject.create({ classId: f.anotherClass.id, name: 'Unrelated subject', code: 'OTHER' }),
    ])
    await Allocation.create([
      { teacherId: f.teacher.user.id, sectionId: archivedSection.id, subjectId: f.subject.id },
      { teacherId: f.teacher.user.id, sectionId: f.section.id, subjectId: archivedSubject.id },
      { teacherId: f.teacher.user.id, sectionId: f.section.id, subjectId: unrelatedSubject.id },
    ])
    const { data: classes } = await ok('GET', '/teacher/classes', f.teacher, 'array')
    assert.deepEqual(classes.map((row) => row.sectionId._id).sort(), [f.section.id, f.emptySection.id].sort())
    const reference = (doc) => ({ _id: doc.id, name: doc.name, classId: f.schoolClass.id })
    for (const section of [f.section, f.emptySection]) {
      const row = classes.find((allocation) => allocation.sectionId._id === section.id)
      assert.match(row._id, /^[a-f0-9]{24}$/)
      assert.equal(row.teacherId, f.teacher.user.id)
      assert.equal(row.archived, false)
      assert.deepEqual(row.sectionId, reference(section))
      assert.deepEqual(row.subjectId, reference(f.subject))
    }
    assert.ok(classes.some((row) => row._id === f.allocation.id))

    const rosterPath = '/teacher/classes/' + f.schoolClass.id + '/students'
    const query = { sectionId: f.section.id, subjectId: f.subject.id }
    const { data: roster } = await ok('GET', rosterPath, f.teacher, 'array', { query })
    assert.deepEqual(roster.map((row) => row.studentId._id).sort(), [f.student.user.id, f.peer.user.id].sort())
    for (const row of roster) {
      assert.equal(row.sectionId, f.section.id)
      assert.equal(row.sessionId, f.session.id)
      assert.deepEqual(Object.keys(row.studentId).sort(), ['_id', 'code', 'name'])
    }
    const empty = await ok('GET', rosterPath, f.teacher, 'array', { query: { ...query, sectionId: f.emptySection.id } })
    assert.deepEqual(empty.data, [])
    await call('GET', rosterPath, f.lead, undefined, query).expect(403)
    await call('GET', rosterPath, f.teacher, undefined, { ...query, subjectId: f.otherSubject.id }).expect(403)
    await call('GET', rosterPath, f.teacher, undefined, { ...query, sectionId: f.oldSection.id }).expect(409)
    await call('GET', rosterPath, f.teacher, undefined, { ...query, subjectId: 'invalid' }).expect(400)
    await call('GET', '/teacher/classes/invalid/students', f.teacher, undefined, query).expect(400)
    await call('GET', '/teacher/classes/' + f.anotherClass.id + '/students', f.teacher, undefined, query).expect(400)

    const currentTimetable = await Timetable.create({
      ...query, sessionId: f.session.id, teacherId: f.teacher.user.id, day: 1, period: 1, room: 'Lab',
    })
    await Timetable.create({
      ...query, sectionId: f.oldSection.id, sessionId: f.oldSection.sessionId,
      teacherId: f.teacher.user.id, day: 1, period: 1, room: 'Old room',
    })
    await Timetable.create({
      ...query, sectionId: f.otherSection.id, subjectId: f.otherSubject.id,
      sessionId: f.session.id, teacherId: f.other.user.id, day: 1, period: 1, room: 'Other room',
    })
    const currentExam = await exam(f)
    await exam(f, { name: 'Unallocated', subjectId: f.otherSubject.id })
    await exam(f, { sectionId: f.oldSection.id, name: 'Historical' })
    assert.deepEqual(ids((await ok('GET', '/teacher/timetable', f.teacher, 'array')).data), [currentTimetable.id])
    assert.deepEqual(ids((await ok('GET', '/teacher/exams', f.teacher, 'array')).data), [currentExam.id])

    await Assignment.create(assignment(f))
    await Assignment.create(assignment(f, { sectionId: f.oldSection.id, title: 'Historical assignment' }))
    await Assignment.create(assignment(f, { archived: true }))
    await Assignment.create(assignment(f, { teacherId: f.lead.user.id }))
    assert.deepEqual((await ok('GET', '/teacher/dashboard', f.teacher, 'object')).data, {
      allocations: 2, pendingLeaves: 0, assignments: 2,
    })

    await Allocation.updateOne({ _id: f.allocation.id }, { $set: { archived: true } })
    await call('GET', rosterPath, f.teacher, undefined, query).expect(403)
    const after = await ok('GET', '/teacher/classes', f.teacher, 'array')
    assert.deepEqual(after.data.map((row) => row.sectionId), [reference(f.emptySection)])
  })

  await scenario('assignment CRUD, submission privacy, indexes and publication notifications', async (f) => {
    const path = '/teacher/assignments'
    const body = { ...work(f), maxMarks: 100, dueDate: shiftDate(f.day, 1), status: 'draft' }
    const { data: draft } = await ok('POST', path, f.teacher, 'document', { body })
    assert.equal(draft.status, 'draft')
    assert.equal(draft.teacherId, f.teacher.user.id)
    assert.equal(await Notification.countDocuments(), 0)
    const draftPath = path + '/' + draft._id
    const { data: published } = await ok('POST', path, f.teacher, 'document', {
      body: { ...body, title: 'Published directly', status: 'published' },
    })
    assert.equal(published.status, 'published')
    const recipientIds = [f.student.user.id, f.peer.user.id].sort()
    const notifications = async (title) => (
      await Notification.find({ text: 'Assignment published: ' + title })
    ).map((row) => String(row.userId)).sort()
    assert.deepEqual(await notifications(published.title), recipientIds)
    const transition = await ok('PATCH', draftPath, f.teacher, 'document', { body: { status: 'published' } })
    assert.equal(transition.data.status, 'published')
    assert.deepEqual(await notifications(draft.title), recipientIds)
    await ok('PATCH', draftPath, f.teacher, 'document', { body: { title: 'Ordinary edit' } })
    assert.equal(await Notification.countDocuments(), 4)
    const detail = await ok('GET', draftPath, f.teacher, 'document')
    assert.equal(detail.data.title, 'Ordinary edit')
    await call('GET', draftPath, f.other).expect(404)
    await call('PATCH', draftPath, f.other, { title: 'Wrong owner' }).expect(403)
    await call('DELETE', draftPath, f.other, { reason: 'Wrong owner' }).expect(403)
    await call('POST', path, f.lead, body).expect(403)
    await call('POST', path, f.teacher, { ...body, subjectId: f.otherSubject.id }).expect(403)
    await call('POST', path, f.teacher, { ...body, sectionId: f.oldSection.id }).expect(409)
    for (const bad of [{ maxMarks: 0 }, { maxMarks: 1.5 }, { maxMarks: 100000001 }, { dueDate: '2026-02-30' },
      { dueDate: 'not-a-date' }, { teacherId: f.other.user.id }, { extra: true }]) {
      await call('POST', path, f.teacher, { ...body, ...bad }).expect(400)
    }
    for (const bad of [{}, { sectionId: f.otherSection.id }, { subjectId: f.otherSubject.id }, { teacherId: f.other.user.id }]) {
      await call('PATCH', draftPath, f.teacher, bad).expect(400)
    }

    const visible = await Submission.create({
      assignmentId: draft._id, studentId: f.student.user.id, text: 'Answer', isLate: false,
    })
    await Submission.create({
      assignmentId: draft._id, studentId: f.peer.user.id, text: 'Archived answer', isLate: false, archived: true,
    })
    const submissions = await ok('GET', draftPath + '/submissions', f.teacher, 'array')
    assert.deepEqual(ids(submissions.data), [visible.id])
    assert.deepEqual(submissions.data[0].studentId, { _id: f.student.user.id, name: f.student.user.name })
    await call('GET', draftPath + '/submissions', f.other).expect(403)
    const persistedBefore = await Assignment.findById(draft._id).lean()
    const notificationsBefore = await Notification.find().sort({ _id: 1 }).lean()
    const auditsBefore = await Audit.countDocuments({ target: draft._id })
    for (const bad of [
      { status: 'draft', title: 'Rejected unpublish' },
      { maxMarks: 90, description: 'Rejected marks edit' },
    ]) {
      await call('PATCH', draftPath, f.teacher, bad).expect(409)
      assert.deepEqual(await Assignment.findById(draft._id).lean(), persistedBefore)
      assert.deepEqual(await Notification.find().sort({ _id: 1 }).lean(), notificationsBefore)
      assert.equal(await Audit.countDocuments({ target: draft._id }), auditsBefore)
    }
    const updated = await ok('PATCH', draftPath, f.teacher, 'document', {
      body: { description: 'Updated after submissions', maxMarks: 100, status: 'published' },
    })
    assert.equal(updated.data.description, 'Updated after submissions')
    assert.equal(updated.data.maxMarks, 100)
    assert.equal(updated.data.status, 'published')
    assert.deepEqual(await Notification.find().sort({ _id: 1 }).lean(), notificationsBefore)

    // Set distinct timestamps so pagination tests ordering independently of timing.
    await Assignment.updateOne({ _id: draft._id }, { $set: { createdAt: new Date(0) } }, {
      timestamps: false, overwriteImmutable: true,
    })
    const listed = await ok('GET', path, f.teacher, 'array', { query: { page: 1, limit: 1 } })
    assert.deepEqual(ids(listed.data), [published._id])
    assert.deepEqual(listed.pagination, { page: 1, limit: 1, total: 2, totalPages: 2 })
    const second = await ok('GET', path, f.teacher, 'array', { query: { page: 2, limit: 1 } })
    assert.deepEqual(ids(second.data), [draft._id])
    const archived = await ok('DELETE', draftPath, f.teacher, 'document', { body: { reason: 'Replaced' } })
    assert.equal(archived.data.archived, true)
    assert.equal((await Assignment.findById(draft._id)).archiveReason, 'Replaced')
    await call('GET', draftPath, f.teacher).expect(404)
    await Allocation.updateOne({ _id: f.allocation.id }, { $set: { archived: true } })
    await call('GET', path + '/' + published._id, f.teacher).expect(404)
    await call('PATCH', path + '/' + published._id, f.teacher, { title: 'Revoked' }).expect(403)
    await call('GET', path + '/' + published._id + '/submissions', f.teacher).expect(403)
  })

  await scenario('Day 5 academic fixture sequence joins enrollment, grading and teacher scope', async (f) => {
    await Enrollment.deleteMany({})
    await Allocation.deleteMany({})

    for (const [student, section, rollNo] of [
      [f.student, f.section, 'A-01'],
      [f.peer, f.section, 'A-02'],
      [f.outsider, f.otherSection, 'B-01'],
    ]) {
      await call('POST', '/admin/enrollments', f.admin, {
        studentId: student.user.id,
        sessionId: f.session.id,
        sectionId: section.id,
        rollNo,
      }).expect(201)
    }

    for (const [teacher, section, subject] of [
      [f.teacher, f.section, f.subject],
      [f.other, f.otherSection, f.otherSubject],
    ]) {
      await call('POST', '/admin/allocations', f.admin, {
        teacherId: teacher.user.id,
        sectionId: section.id,
        subjectId: subject.id,
      }).expect(201)
    }

    const rosterPath = '/teacher/classes/' + f.schoolClass.id + '/students'
    const rosterQuery = { sectionId: f.section.id, subjectId: f.subject.id }
    const roster = await call('GET', rosterPath, f.teacher, undefined, rosterQuery).expect(200)
    assert.deepEqual(
      roster.body.data.map((row) => row.studentId._id).sort(),
      [f.student.user.id, f.peer.user.id].sort(),
    )
    await call('GET', rosterPath, f.other, undefined, rosterQuery).expect(403)

    const examResponse = await call('POST', '/admin/exams', f.admin, {
      sectionId: f.section.id,
      subjectId: f.subject.id,
      name: 'Day 5 Integration Exam',
      date: f.day,
      maxMarks: 100,
    }).expect(201)
    const examId = examResponse.body.data._id
    await call('POST', '/teacher/marks/bulk', f.other, {
      examId,
      entries: [{ studentId: f.student.user.id, marksObtained: 80, isAbsent: false }],
    }).expect(403)
    const marks = await call('POST', '/teacher/marks/bulk', f.teacher, {
      examId,
      entries: [
        { studentId: f.student.user.id, marksObtained: 80, isAbsent: false },
        { studentId: f.peer.user.id, marksObtained: 90, isAbsent: false },
      ],
    }).expect(201)
    assert.ok(marks.body.data.every((row) => row.examId === examId))
    assert.ok(marks.body.data.every((row) => row.enteredBy === f.teacher.user.id))
    await call('PATCH', '/admin/exams/' + examId + '/publish', f.admin).expect(200)
    const results = await call('GET', '/student/results', f.student).expect(200)
    const examResult = results.body.data.find((row) => row.name === 'Day 5 Integration Exam')
    assert.equal(examResult.marksObtained, 80)
    assert.equal(examResult.grade, 'A')

    const assignmentResponse = await call('POST', '/teacher/assignments', f.teacher, {
      ...work(f),
      maxMarks: 100,
      dueDate: shiftDate(f.day, 1),
      status: 'published',
    }).expect(201)
    const assignmentId = assignmentResponse.body.data._id
    const assignmentPath = '/teacher/assignments/' + assignmentId
    await call('POST', '/teacher/assignments', f.other, {
      ...work(f),
      maxMarks: 100,
      dueDate: shiftDate(f.day, 1),
      status: 'published',
    }).expect(403)

    const submissionResponse = await call(
      'POST',
      '/student/assignments/' + assignmentId + '/submissions',
      f.student,
      { text: 'Day 5 integration answer' },
    ).expect(201)
    const submissionId = submissionResponse.body.data._id
    const teacherSubmissions = await call(
      'GET',
      assignmentPath + '/submissions',
      f.teacher,
    ).expect(200)
    assert.equal(teacherSubmissions.body.data.length, 1)
    assert.equal(teacherSubmissions.body.data[0]._id, submissionId)
    await call('GET', assignmentPath + '/submissions', f.other).expect(403)
    await call(
      'POST',
      '/student/assignments/' + assignmentId + '/submissions',
      f.outsider,
      { text: 'Out-of-scope answer' },
    ).expect(404)
    await call('PATCH', '/teacher/submissions/' + submissionId, f.other, {
      marks: 90,
      feedback: 'Out-of-scope grading attempt',
    }).expect(403)
    const graded = await call('PATCH', '/teacher/submissions/' + submissionId, f.teacher, {
      marks: 90,
      feedback: 'Good work',
    }).expect(200)
    assert.equal(graded.body.data.marks, 90)
    assert.equal(graded.body.data.feedback, 'Good work')

    const studentAssignments = await call('GET', '/student/assignments', f.student).expect(200)
    const gradedAssignment = studentAssignments.body.data.find((row) => row._id === assignmentId)
    assert.equal(gradedAssignment.submission._id, submissionId)
    assert.equal(gradedAssignment.submission.marks, 90)
    assert.equal(gradedAssignment.submission.feedback, 'Good work')

    const notifications = await call('GET', '/notifications', f.student).expect(200)
    assert.ok(notifications.body.data.some((row) =>
      String(row.userId) === f.student.user.id &&
      row.text === 'Assignment graded: ' + assignmentResponse.body.data.title))
  })

  await scenario('resource CRUD preserves scope and accepts optional HTTPS URLs', async (f) => {
    const path = '/teacher/resources'
    const body = work(f)
    const { data: plain } = await ok('POST', path, f.teacher, 'document', { body })
    assert.equal(plain.teacherId, f.teacher.user.id)
    assert.ok(!('url' in plain))
    const url = 'https://school.test/lesson'
    const { data: linked } = await ok('POST', path, f.teacher, 'document', { body: { ...body, url } })
    assert.equal(linked.url, url)
    const key = path + '/' + plain._id
    const updated = await ok('PATCH', key, f.teacher, 'document', { body: { title: 'Updated resource', url } })
    assert.equal(updated.data.url, url)
    assert.equal((await ok('GET', key, f.teacher, 'document')).data.title, 'Updated resource')
    const paged = await ok('GET', path, f.teacher, 'array', { query: { limit: 1, page: 2 } })
    assert.equal(paged.data.length, 1)
    assert.deepEqual(paged.pagination, { page: 2, limit: 1, total: 2, totalPages: 2 })
    for (const invalid of ['http://school.test/lesson', 'not a URL']) {
      await call('POST', path, f.teacher, { ...body, url: invalid }).expect(400)
      await call('PATCH', key, f.teacher, { url: invalid }).expect(400)
    }
    await call('GET', key, f.other).expect(404)
    await call('PATCH', key, f.other, { title: 'Wrong owner' }).expect(403)
    await call('POST', path, f.lead, body).expect(403)
    await call('POST', path, f.teacher, { ...body, subjectId: f.otherSubject.id }).expect(403)
    for (const bad of [{ sectionId: f.otherSection.id }, { subjectId: f.otherSubject.id }, { teacherId: f.other.user.id }]) {
      await call('PATCH', key, f.teacher, bad).expect(400)
    }
    await call('DELETE', key, f.teacher, {}).expect(400)
    const archived = await ok('DELETE', key, f.teacher, 'document', { body: { reason: 'Superseded' } })
    assert.equal(archived.data.archived, true)
    assert.equal((await Resource.findById(plain._id)).archiveReason, 'Superseded')
    await call('GET', key, f.teacher).expect(404)
    await Allocation.updateOne({ _id: f.allocation.id }, { $set: { archived: true } })
    await call('GET', path + '/' + linked._id, f.teacher).expect(404)
    await call('DELETE', path + '/' + linked._id, f.teacher, { reason: 'Revoked' }).expect(403)
  })

  await scenario('student resource visibility survives the author allocation revocation until archive', async (f) => {
    const path = '/teacher/resources'
    const body = { ...work(f), url: 'https://school.test/revision' }
    const { data: resource } = await ok('POST', path, f.teacher, 'document', { body })
    const key = path + '/' + resource._id
    const pair = { teacherId: f.teacher.user.id, sectionId: body.sectionId, subjectId: body.subjectId }
    function assertActiveResource(row) {
      assert.equal(String(row._id), resource._id)
      for (const [field, value] of Object.entries(pair)) assert.equal(String(row[field]), value)
      assert.equal(row.title, body.title)
      assert.equal(row.description, body.description)
      assert.equal(row.url, body.url)
      assert.equal(row.archived, false)
    }
    assertActiveResource(resource)
    assertActiveResource(await Resource.findById(resource._id))

    const { data: otherResource } = await ok('POST', path, f.other, 'document', { body: {
      sectionId: f.otherSection.id, subjectId: f.otherSubject.id,
      title: 'Other section resource', description: 'Other section instructions',
    } })
    async function readStudentResources(student) {
      const { body: response } = await call('GET', '/student/resources', student).expect(200)
      assert.equal(response.success, true)
      assert.ok(Array.isArray(response.data))
      return response.data
    }
    async function assertSectionVisibility() {
      const rows = await readStudentResources(f.student)
      assert.deepEqual(ids(rows), [resource._id])
      assertActiveResource(rows[0])
      assert.deepEqual(ids(await readStudentResources(f.outsider)), [otherResource._id])
    }
    await assertSectionVisibility()

    const allocationPath = '/admin/allocations'
    const reason = 'Revoke synthetic allocation'
    const { body: revoked } = await call('DELETE', allocationPath + '/' + f.allocation.id, f.admin, { reason }).expect(200)
    assert.equal(revoked.data._id, f.allocation.id)
    const allocation = await Allocation.findById(f.allocation.id)
    for (const [field, value] of Object.entries(pair)) assert.equal(String(allocation[field]), value)
    assert.equal(allocation.archived, true)
    assert.equal(allocation.archiveReason, reason)
    assert.equal(await Allocation.exists({ ...pair, archived: false }), null)
    await assertSectionVisibility()
    await call('POST', path, f.teacher, body).expect(403)
    await call('PATCH', key, f.teacher, { title: 'Blocked update' }).expect(403)
    await call('DELETE', key, f.teacher, { reason: 'Blocked archive' }).expect(403)
    assertActiveResource(await Resource.findById(resource._id))
    assert.equal(await Resource.countDocuments(), 2)

    const { body: replacement } = await call('POST', allocationPath, f.admin, pair).expect(201)
    assert.notEqual(replacement.data._id, allocation.id)
    assert.equal(replacement.data.archived, false)
    for (const [field, value] of Object.entries(pair)) assert.equal(replacement.data[field], value)
    const archiveReason = 'Retire synthetic resource'
    const { data: archived } = await ok('DELETE', key, f.teacher, 'document', { body: { reason: archiveReason } })
    assert.equal(archived._id, resource._id)
    assert.equal(archived.archived, true)
    const stored = await Resource.findById(resource._id)
    assert.equal(stored.archived, true)
    assert.equal(stored.archiveReason, archiveReason)
    assert.deepEqual(await readStudentResources(f.student), [])
    assert.deepEqual(ids(await readStudentResources(f.outsider)), [otherResource._id])
  })

  await scenario('class-teacher discovery and daily rosters enforce independent current authority', async (f) => {
    const discovery = '/teacher/class-teacher-sections'
    const roster = '/teacher/classes/' + f.schoolClass.id + '/students'
    const daily = { mode: 'daily', sectionId: f.section.id }
    const none = await account('teacher')
    const inactiveClass = await Class.create({ name: 'Inactive grade', archived: true })
    await Section.create([
      { name: 'Archived', classId: f.schoolClass.id, sessionId: f.session.id, classTeacherId: f.lead.user.id, capacity: 10, archived: true },
      { name: 'Inactive class', classId: inactiveClass.id, sessionId: f.session.id, classTeacherId: f.lead.user.id, capacity: 10 },
    ])
    await call('GET', discovery).expect(401)
    await call('GET', discovery, f.admin).expect(403)
    await call('GET', discovery, f.lead, undefined, { teacherId: f.teacher.user.id }).expect(400)
    const sections = (await ok('GET', discovery, f.lead, 'array')).data
    assert.deepEqual(sections, [{
      _id: f.section.id, name: f.section.name, sessionId: f.session.id,
      classId: { _id: f.schoolClass.id, name: f.schoolClass.name },
    }])
    assert.deepEqual((await ok('GET', discovery, f.teacher, 'array')).data, [])
    assert.deepEqual((await ok('GET', discovery, none, 'array')).data, [])
    assert.deepEqual((await ok('GET', discovery, f.other, 'array')).data.map(({ _id }) => _id),
      [f.otherSection.id, f.emptySection.id])
    const { data } = await ok('GET', roster, f.lead, 'array', { query: daily })
    assert.deepEqual(data.map(({ studentId }) => studentId._id), [f.student.user.id, f.peer.user.id])
    assert.ok(data.every(({ studentId }) => !Object.hasOwn(studentId, 'phone')))
    await call('GET', roster, f.teacher, undefined, daily).expect(403)
    await call('GET', roster, none, undefined, daily).expect(403)
    await call('GET', roster, f.lead, undefined, { ...daily, sectionId: f.oldSection.id }).expect(409)
    await call('GET', roster, f.lead, undefined, { ...daily, subjectId: f.subject.id }).expect(400)
    await call('GET', roster, f.lead, undefined, { ...daily, mode: 'weekly' }).expect(400)
    const missingSubject = await call('GET', roster, f.lead, undefined, { sectionId: f.section.id }).expect(400)
    assert.equal(typeof missingSubject.body.fieldErrors.subjectId, 'string')
    await call('GET', '/teacher/classes/' + f.anotherClass.id + '/students', f.lead, undefined, daily).expect(400)
    const otherQuery = { sectionId: f.otherSection.id }
    await call('GET', roster, f.other, undefined, { ...otherQuery, mode: 'daily' }).expect(200)
    await call('GET', roster, f.other, undefined, { ...otherQuery, subjectId: f.otherSubject.id }).expect(200)

    await call('PATCH', '/admin/sections/' + f.section.id, f.admin, { classTeacherId: f.teacher.user.id }).expect(200)
    await call('GET', roster, f.lead, undefined, daily).expect(403)
    await call('GET', roster, f.teacher, undefined, daily).expect(200)
    assert.deepEqual(ids((await ok('GET', discovery, f.teacher, 'array')).data), [f.section.id])
    await call('PATCH', '/admin/sessions/' + f.session.id, f.admin, { isCurrent: false }).expect(200)
    assert.deepEqual((await ok('GET', discovery, f.teacher, 'array')).data, [])
  })

  await scenario('attendance validates the full roster and preserves correction history', async (f) => {
    const path = '/teacher/attendance'
    const bulk = path + '/bulk'
    const entry = (who, status = 'present') => ({ studentId: who.user.id, status })
    const daily = {
      sectionId: f.section.id, date: f.day, period: 0, entries: [entry(f.student)],
    }
    const subject = { ...daily, subjectId: f.subject.id, period: 1 }
    const wrongStudent = { ...daily, entries: [entry(f.student), entry(f.outsider)] }
    const inactiveStudent = { ...daily, entries: [entry(f.student), entry(f.inactive)] }
    for (const bad of [
      { ...daily, subjectId: f.subject.id },
      { ...daily, period: 1 },
      { ...daily, period: 9 },
      { ...daily, date: shiftDate(f.day, 1) },
      { ...daily, date: shiftDate(f.day, -31) },
      { ...daily, entries: [entry(f.student), entry(f.student)] },
      { ...daily, entries: [] },
      { ...daily, entries: Array.from({ length: 101 }, () => entry(f.student)) },
      { ...daily, entries: [entry(f.archived)] },
      { ...daily, entries: [entry(f.student, 'unknown')] },
      { ...daily, entries: [{ ...entry(f.student), sectionId: f.otherSection.id }] },
      wrongStudent,
      inactiveStudent,
    ]) {
      await call('POST', bulk, f.lead, bad).expect(400)
      assert.equal(await Attendance.countDocuments(), 0)
    }
    await call('POST', bulk, f.teacher, daily).expect(403)
    await call('POST', bulk, f.lead, subject).expect(403)
    await call('POST', bulk, f.teacher, { ...subject, subjectId: f.otherSubject.id }).expect(403)
    await call('POST', bulk, f.teacher, { ...subject, sectionId: f.oldSection.id }).expect(409)
    const dayRows = await ok('POST', bulk, f.lead, 'array', { body: daily })
    assert.equal(dayRows.data.length, 1)
    assert.equal(dayRows.data[0].period, 0)
    assert.ok(!Object.hasOwn(dayRows.data[0], 'revision'))
    assert.equal(dayRows.data[0].markedBy, f.lead.user.id)
    assert.ok(!('subjectId' in dayRows.data[0]))
    const subjectRows = await ok('POST', bulk, f.teacher, 'array', { body: subject })
    const row = subjectRows.data[0]
    assert.equal(subjectRows.data.length, 1)
    assert.equal(row.subjectId, f.subject.id)
    assert.equal(row.markedBy, f.teacher.user.id)
    const listed = await ok('GET', path, f.teacher, 'array')
    assert.deepEqual(ids(listed.data), [row._id])
    await call('POST', bulk, f.teacher, {
      ...subject, entries: [entry(f.peer), entry(f.student)],
    }).expect(409)
    assert.equal(await Attendance.countDocuments(), 2)
    assert.equal(await Attendance.countDocuments({ studentId: f.peer.user.id }), 0)

    const key = path + '/' + row._id
    const reason = 'Student arrived after roll call'
    await call('PATCH', key, f.lead, { status: 'late', reason }).expect(403)
    const correction = await ok('PATCH', key, f.teacher, 'document', { body: { status: 'late', reason } })
    assert.equal(correction.data.status, 'late')
    assert.equal(correction.data.revision, 1)
    assert.equal((await Attendance.findById(row._id)).status, 'late')
    const audit = await Audit.find({ target: row._id, action: 'PATCH /teacher/attendance/:id' })
    assert.equal(audit.length, 1)
    assert.equal(String(audit[0].actorId), f.teacher.user.id)
    assert.equal(audit[0].reason, reason)
    assert.deepEqual(JSON.parse(audit[0].before), { status: 'present' })
    await Allocation.updateOne({ _id: f.allocation.id }, { $set: { archived: true } })
    await call('PATCH', key, f.teacher, { status: 'absent', reason }).expect(403)
    assert.deepEqual((await ok('GET', path, f.teacher, 'array')).data, [])
  })

  const bulkPath = '/teacher/attendance/bulk'
  const dailyBody = (f, status = 'present') => ({
    sectionId: f.section.id, date: f.day, period: 0,
    entries: [{ studentId: f.student.user.id, status }],
  })

  function beforeScopeWrite(subtest, between) {
    const update = AcademicSession.updateOne
    subtest.mock.method(AcademicSession, 'updateOne', async function (...args) {
      await between()
      return update.apply(this, args)
    }, { times: 1 })
  }

  await scenario('competing corrections share a revision and only the winner is audited', async (f, subtest) => {
    await ok('POST', bulkPath, f.lead, 'array', { body: dailyBody(f, 'absent') })
    const [row] = (await ok('GET', '/teacher/attendance', f.lead, 'array')).data
    assert.equal(row.revision, 0)
    const path = '/teacher/attendance/' + row._id
    const change = (status, reason, expectedRevision = row.revision, actor = f.lead) =>
      call('PATCH', path, actor, { status, reason, expectedRevision })
    await change('late', ' ', 0).expect(400)
    await change('late', 'Review', -1).expect(400)
    let winner
    beforeScopeWrite(subtest, async () => {
      winner = await change('late', 'Winning correction').expect(200)
    })
    await change('leave', 'Competing correction').expect(409)
    assert.equal(winner.body.data.revision, 1)
    assert.equal((await Attendance.findById(row._id)).status, 'late')
    const audits = () => Audit.find({ target: row._id }).sort({ _id: 1 })
    assert.deepEqual((await audits()).map(({ reason }) => reason), ['Winning correction'])

    const reviewed = await change('late', 'Reviewed again', 1).expect(200)
    assert.equal(reviewed.body.data.revision, 2)
    assert.deepEqual((await audits()).map(({ before }) => JSON.parse(before)), [{ status: 'absent' }, { status: 'late' }])
    const own = await call('GET', '/student/attendance', f.student).expect(200)
    const parent = await call('GET', '/parent/children/' + f.student.user.id + '/attendance', f.parent).expect(200)
    for (const { body: { data } } of [own, parent]) {
      assert.equal(data.days, 1)
      assert.equal(data.percentage, 100)
      assert.equal(data.records[0].status, 'late')
      assert.ok(!Object.hasOwn(data.records[0], 'revision'))
    }
    await call('GET', '/parent/children/' + f.peer.user.id + '/attendance', f.parent).expect(403)
    await call('GET', '/student/attendance', f.peer, undefined, { studentId: f.student.user.id }).expect(400)

    await call('PATCH', '/admin/sections/' + f.section.id, f.admin, { classTeacherId: f.other.user.id }).expect(200)
    await change('present', 'Successor attempt', 2, f.other).expect(403)
    await change('present', 'Former marker attempt', 2).expect(403)
  })

  for (const change of ['class-teacher reassignment', 'subject allocation removal', 'enrollment archive', 'session rollover']) {
    await scenario(`attendance revalidates after concurrent ${change}`, async (f, subtest) => {
      const daily = dailyBody(f)
      const target = await Enrollment.findOne({ studentId: f.student.user.id, sectionId: f.section.id })
      let changed = false
      beforeScopeWrite(subtest, async () => {
        if (change === 'class-teacher reassignment') {
          await call('PATCH', '/admin/sections/' + f.section.id, f.admin, { classTeacherId: f.other.user.id }).expect(200)
        } else if (change === 'subject allocation removal') {
          await call('DELETE', '/admin/allocations/' + f.allocation.id, f.admin, { reason: 'Allocation ended' }).expect(200)
        } else if (change === 'enrollment archive') {
          await call('DELETE', '/admin/enrollments/' + target.id, f.admin, { reason: 'Left section' }).expect(200)
        } else {
          await call('PATCH', '/admin/sessions/' + f.session.id, f.admin, { isCurrent: false }).expect(200)
        }
        changed = true
      })
      const subject = change === 'subject allocation removal'
      await call('POST', bulkPath, subject ? f.teacher : f.lead,
        subject ? { ...daily, period: 1, subjectId: f.subject.id } : daily)
        .expect(change === 'enrollment archive' ? 400 : change === 'session rollover' ? 404 : 403)
      assert.ok(changed)
      assert.equal(await Attendance.countDocuments(), 0)
      assert.equal(await Audit.countDocuments({ action: 'POST /teacher/attendance/bulk' }), 0)
    })
  }

  for (const subject of [false, true]) {
    await scenario(`attendance can commit before a concurrent ${subject ? 'allocation removal' : 'class-teacher reassignment'}`, async (f, subtest) => {
      const actor = subject ? f.teacher : f.lead
      const shape = subject ? { ...dailyBody(f), period: 1, subjectId: f.subject.id } : dailyBody(f)
      const target = subject ? f.allocation : f.section
      const model = subject ? Allocation : Section
      const save = model.prototype.save
      let winner
      subtest.mock.method(model.prototype, 'save', async function (...args) {
        if (this.id === target.id && !winner) winner = await call('POST', bulkPath, actor, shape).expect(201)
        return save.apply(this, args)
      })
      if (subject) await call('DELETE', '/admin/allocations/' + target.id, f.admin, { reason: 'Allocation ended' }).expect(200)
      else await call('PATCH', '/admin/sections/' + target.id, f.admin, { classTeacherId: f.other.user.id }).expect(200)
      const [row] = winner.body.data
      assert.equal(await Attendance.countDocuments({ _id: row._id }), 1)
      await call('PATCH', '/teacher/attendance/' + row._id, actor,
        { status: 'late', reason: 'Lost authority', expectedRevision: 0 }).expect(403)
    })
  }

  await scenario('a committed attendance write blocks an enrollment archive using an older snapshot', async (f, subtest) => {
    const enrollment = await Enrollment.findOne({ studentId: f.student.user.id, sectionId: f.section.id })
    const save = Enrollment.prototype.save
    let first = true
    subtest.mock.method(Enrollment.prototype, 'save', async function (...args) {
      if (first && this.id === enrollment.id && this.archived) {
        first = false
        await call('POST', bulkPath, f.lead, dailyBody(f)).expect(201)
      }
      return save.apply(this, args)
    })
    const denied = await call('DELETE', '/admin/enrollments/' + enrollment.id, f.admin, { reason: 'Left section' }).expect(409)
    assert.ok(!first)
    assert.match(denied.body.message, /active attendance/)
    assert.equal((await Enrollment.findById(enrollment.id)).archived, false)
    assert.equal(await Attendance.countDocuments(), 1)
  })

  await scenario('concurrent duplicate attendance has one committed batch and one audit', async (f, subtest) => {
    let winner
    beforeScopeWrite(subtest, async () => {
      winner = await call('POST', bulkPath, f.lead, dailyBody(f, 'late')).expect(201)
    })
    await call('POST', bulkPath, f.lead, dailyBody(f)).expect(409)
    assert.equal(winner.body.data[0].status, 'late')
    assert.equal(await Attendance.countDocuments(), 1)
    assert.equal(await Audit.countDocuments({ action: 'POST /teacher/attendance/bulk' }), 1)
  })

  await scenario('failed attendance audit rolls back the status, revision, and guard writes', async (f, subtest) => {
    const audit = Audit.create
    const versions = async () => [
      (await AcademicSession.findById(f.session.id)).__v, (await Section.findById(f.section.id)).__v,
      (await Enrollment.findOne({ studentId: f.student.user.id, sectionId: f.section.id })).__v,
    ]
    const initial = await versions()
    let failingAction = 'POST /teacher/attendance/bulk'
    subtest.mock.method(Audit, 'create', async function (entry, ...args) {
      if (entry.action === failingAction) throw new Error('Injected attendance audit failure')
      return audit.call(this, entry, ...args)
    })
    await call('POST', bulkPath, f.lead, dailyBody(f)).expect(500)
    assert.equal(await Attendance.countDocuments(), 0)
    assert.deepEqual(await versions(), initial)
    failingAction = 'PATCH /teacher/attendance/:id'
    const [row] = (await call('POST', bulkPath, f.lead, dailyBody(f)).expect(201)).body.data
    const marked = await versions()
    await call('PATCH', '/teacher/attendance/' + row._id, f.lead,
      { status: 'late', reason: 'Audit failure', expectedRevision: 0 }).expect(500)
    const stored = await Attendance.findById(row._id)
    assert.equal(stored.status, 'present')
    assert.equal(stored.__v, 0)
    assert.deepEqual(await versions(), marked)
    assert.equal(await Audit.countDocuments({ action: failingAction }), 0)
  })

  await scenario('marks validate bounds and ownership and use the persisted exam version', async (f) => {
    const path = '/teacher/marks'
    const bulk = path + '/bulk'
    const paper = await exam(f)
    const published = await exam(f, { name: 'Published paper', published: true })
    const inaccessible = await exam(f, { name: 'Unallocated paper', subjectId: f.otherSubject.id })
    const entry = (who, marksObtained = 100, isAbsent = false) => ({
      studentId: who.user.id, marksObtained, isAbsent,
    })
    const body = { examId: paper.id, entries: [entry(f.student)] }
    for (const entries of [
      [entry(f.student, -1)], [entry(f.student, 1.5)], [entry(f.student, 101)],
      [entry(f.student, 1, true)], [entry(f.student), entry(f.student)],
      [entry(f.student), entry(f.peer, 101)], [entry(f.student), entry(f.outsider)],
      [entry(f.inactive)], [], Array.from({ length: 101 }, () => entry(f.student)),
    ]) {
      await call('POST', bulk, f.teacher, { ...body, entries }).expect(400)
      assert.equal(await Mark.countDocuments(), 0)
    }
    await call('POST', bulk, f.teacher, { ...body, examId: published.id }).expect(409)
    await call('POST', bulk, f.teacher, { ...body, examId: inaccessible.id }).expect(403)
    await call('POST', bulk, f.lead, body).expect(403)
    assert.equal((await Exam.findById(paper.id)).__v, paper.__v)
    const created = await ok('POST', bulk, f.teacher, 'array', { body })
    assert.equal(created.data.length, 1)
    const row = created.data[0]
    assert.equal(row.examId, paper.id)
    assert.equal(row.marksObtained, paper.maxMarks)
    assert.equal(row.enteredBy, f.teacher.user.id)
    assert.equal((await Exam.findById(paper.id)).__v, paper.__v + 1)
    await call('POST', bulk, f.teacher, { ...body, entries: [entry(f.peer), entry(f.student)] }).expect(409)
    assert.equal(await Mark.countDocuments(), 1)
    assert.equal(await Mark.countDocuments({ studentId: f.peer.user.id }), 0)
    assert.equal((await Exam.findById(paper.id)).__v, paper.__v + 1)

    const listed = await ok('GET', path, f.teacher, 'array')
    assert.deepEqual(ids(listed.data), [row._id])
    const key = path + '/' + row._id
    const correction = { marksObtained: 0, isAbsent: true, reason: 'Absence confirmed' }
    await call('PATCH', key, f.other, correction).expect(403)
    const corrected = await ok('PATCH', key, f.teacher, 'document', { body: correction })
    assert.equal(corrected.data.marksObtained, 0)
    assert.equal(corrected.data.isAbsent, true)
    const stored = await Mark.findById(row._id)
    assert.equal(stored.marksObtained, 0)
    assert.equal(stored.isAbsent, true)
    assert.equal((await Exam.findById(paper.id)).__v, paper.__v + 2)
    const audits = await Audit.find({ target: row._id, action: 'PATCH /teacher/marks/:id' })
    assert.equal(audits.length, 1)
    assert.equal(String(audits[0].actorId), f.teacher.user.id)
    assert.equal(audits[0].reason, correction.reason)
    assert.deepEqual(JSON.parse(audits[0].before), { marksObtained: 100, isAbsent: false })
    // Set publication state directly to isolate the teacher mark-write guard.
    await Exam.updateOne({ _id: paper.id }, { $set: { published: true }, $inc: { __v: 1 } })
    await call('PATCH', key, f.teacher, correction).expect(409)
    await Allocation.updateOne({ _id: f.allocation.id }, { $set: { archived: true } })
    assert.deepEqual((await ok('GET', path, f.teacher, 'array')).data, [])
  })

  await scenario('first mark creation retries after a concurrent admin exam edit', async (f, subtest) => {
    const paper = await exam(f)
    const originalUpdate = Exam.updateOne
    let arrive
    let release
    let lockCalls = 0
    const atLock = new Promise((resolve) => { arrive = resolve })
    const canLock = new Promise((resolve) => { release = resolve })
    subtest.mock.method(Exam, 'updateOne', async function (filter, update, options) {
      if (String(filter._id) === paper.id && update.$inc?.__v === 1) {
        lockCalls += 1
        if (lockCalls === 1) {
          assert.equal(filter.__v, paper.__v)
          assert.equal(filter.published, false)
          arrive()
          await canLock
        }
      }
      return originalUpdate.call(this, filter, update, options)
    })
    const firstMark = call('POST', '/teacher/marks/bulk', f.teacher, {
      examId: paper.id,
      entries: [{ studentId: f.student.user.id, marksObtained: 80, isAbsent: false }],
    }).then((response) => response)
    try {
      await Promise.race([
        atLock,
        firstMark.then((response) => assert.fail('Marks request finished before locking: ' + response.status)),
      ])
      const edit = await call('PATCH', '/admin/exams/' + paper.id, f.admin, { maxMarks: 50 }).expect(200)
      assert.equal(edit.body.data.maxMarks, 50)
      assert.equal((await Exam.findById(paper.id)).__v, paper.__v + 1)
    } finally {
      release()
      await firstMark
    }
    const rejected = await firstMark
    assert.equal(rejected.status, 400)
    assert.equal(rejected.body.message, 'Invalid exam marks')
    assert.equal(await Mark.countDocuments({ examId: paper.id }), 0)
    assert.equal(await Audit.countDocuments({ target: paper.id, action: 'POST /teacher/marks/bulk' }), 0)
    const stored = await Exam.findById(paper.id)
    assert.equal(stored.maxMarks, 50)
    assert.equal(stored.__v, paper.__v + 1)

    // Reverse the ordering: committed first marks now prevent an admin edit.
    await ok('POST', '/teacher/marks/bulk', f.teacher, 'array', {
      body: { examId: paper.id, entries: [{ studentId: f.student.user.id, marksObtained: 50, isAbsent: false }] },
    })
    await call('PATCH', '/admin/exams/' + paper.id, f.admin, { maxMarks: 49 }).expect(409)
    assert.equal((await Exam.findById(paper.id)).__v, paper.__v + 2)
    assert.equal((await Mark.findOne({ examId: paper.id })).marksObtained, 50)
  })

  await scenario('leave listing, dashboard and decisions use active student accounts', async (f) => {
    const path = '/teacher/leaves'
    const [approve, reject] = await Promise.all([
      leave(f, f.student.user.id, { note: 'Awaiting review' }),
      leave(f, f.peer.user.id),
    ])
    const excluded = await Promise.all([
      leave(f, f.inactive.user.id),
      leave(f, f.parent.user.id),
      leave(f, f.missingId),
      leave(f, f.archived.user.id),
      leave(f, f.outsider.user.id),
      leave(f, f.student.user.id, { sectionId: f.oldSection.id }),
      leave(f, f.student.user.id, { archived: true }),
    ])
    const listed = await ok('GET', path, f.lead, 'array')
    assert.deepEqual(ids(listed.data), [approve.id, reject.id].sort())
    assert.ok(listed.data.every((row) => row.status === 'pending' && row.sectionId === f.section.id))
    await call('GET', path).expect(401)
    await call('GET', path, f.student).expect(403)
    assert.deepEqual((await ok('GET', path, f.teacher, 'array')).data, [])
    await call('GET', path, f.lead, undefined, { page: 1 }).expect(400)
    const dashboard = await ok('GET', '/teacher/dashboard', f.lead, 'object')
    assert.deepEqual(dashboard.data, { allocations: 0, pendingLeaves: 2, assignments: 0 })
    const approved = { status: 'approved', note: 'Approved after review' }
    await call('PATCH', path + '/' + approve.id, f.teacher, approved).expect(404)
    for (const record of excluded) await call('PATCH', path + '/' + record.id, f.lead, approved).expect(404)
    await call('PATCH', path + '/' + approve.id, f.lead, { status: 'approved' }).expect(400)
    await call('PATCH', path + '/' + approve.id, f.lead, { status: 'pending', note: 'Wrong state' }).expect(400)
    const approveResponse = await ok('PATCH', path + '/' + approve.id, f.lead, 'document', { body: approved })
    assert.equal(approveResponse.data.status, approved.status)
    assert.equal(approveResponse.data.note, approved.note)
    assert.deepEqual(ids((await ok('GET', path, f.lead, 'array')).data), [reject.id])
    const rejected = { status: 'rejected', note: 'Rejected after review' }
    const rejectResponse = await ok('PATCH', path + '/' + reject.id, f.lead, 'document', { body: rejected })
    assert.equal(rejectResponse.data.status, rejected.status)
    assert.equal((await LeaveRequest.findById(reject.id)).note, rejected.note)
    assert.deepEqual((await ok('GET', path, f.lead, 'array')).data, [])
    await call('PATCH', path + '/' + approve.id, f.lead, rejected).expect(409)
    await call('PATCH', path + '/' + reject.id, f.lead, approved).expect(409)
    const notifications = await Notification.find({ userId: f.parent.user.id }).sort({ text: 1 })
    assert.deepEqual(notifications.map((row) => [row.text, row.read]), [
      ['Leave request approved', false], ['Leave request rejected', false],
    ])
    assert.equal(await Notification.countDocuments(), 2)
    const audits = await Audit.find({ target: approve.id, action: 'PATCH /teacher/leaves/:id' })
    assert.equal(audits.length, 1)
    assert.equal(String(audits[0].actorId), f.lead.user.id)
    assert.equal(audits[0].reason, approved.note)
    assert.deepEqual(JSON.parse(audits[0].before), { status: 'pending', note: 'Awaiting review' })
    assert.equal((await ok('GET', '/teacher/dashboard', f.lead, 'object')).data.pendingLeaves, 0)
  })

  await scenario('competing leave decisions persist a single update, notification and audit', async (f) => {
    const pending = await leave(f, f.student.user.id)
    const key = '/teacher/leaves/' + pending.id
    const responses = await Promise.all([
      call('PATCH', key, f.lead, { status: 'approved', note: 'Approve' }),
      call('PATCH', key, f.lead, { status: 'rejected', note: 'Reject' }),
    ])
    responses.sort((a, b) => a.status - b.status)
    assert.deepEqual(responses.map((response) => response.status), [200, 409])
    const winner = success(responses[0], 'PATCH', key, 'document')
    const stored = await LeaveRequest.findById(pending.id)
    assert.equal(stored.status, winner.status)
    assert.equal(stored.note, winner.note)
    assert.equal(stored.__v, pending.__v + 1)
    const notifications = await Notification.find()
    assert.equal(notifications.length, 1)
    assert.equal(String(notifications[0].userId), f.parent.user.id)
    assert.equal(notifications[0].text, 'Leave request ' + winner.status)
    const audits = await Audit.find({ target: pending.id, action: 'PATCH /teacher/leaves/:id' })
    assert.equal(audits.length, 1)
    assert.equal(audits[0].reason, winner.note)
  })

  await scenario('an induced audit failure rolls back leave and publication writes', async (f, subtest) => {
    const pending = await leave(f, f.student.user.id)
    const draft = await Assignment.create(assignment(f))
    const originalCreate = Audit.create
    const failures = new Set([
      'PATCH /teacher/leaves/:id', 'PATCH /teacher/assignments/:id',
    ])
    let injected = 0
    // Both leave decisions and assignment publication must roll back their notifications if auditing fails.
    subtest.mock.method(Audit, 'create', async function (entry, ...args) {
      if (failures.has(entry?.action)) {
        // Observe each related notification inside the route's transaction before failing.
        const expected = entry.action.includes('/leaves/') ? 1 : 2
        assert.equal(await Notification.countDocuments(), expected)
        injected += 1
        throw new Error('Injected teacher audit failure')
      }
      return originalCreate.call(this, entry, ...args)
    })
    await call('PATCH', '/teacher/leaves/' + pending.id, f.lead, {
      status: 'approved', note: 'Rollback test',
    }).expect(500)
    await call('PATCH', '/teacher/assignments/' + draft.id, f.teacher, { status: 'published' }).expect(500)
    assert.equal(injected, 2)
    const storedLeave = await LeaveRequest.findById(pending.id)
    assert.equal(storedLeave.status, 'pending')
    assert.equal(storedLeave.note, undefined)
    assert.equal(storedLeave.__v, pending.__v)
    const storedAssignment = await Assignment.findById(draft.id)
    assert.equal(storedAssignment.status, 'draft')
    assert.equal(storedAssignment.__v, draft.__v)
    assert.equal(await Notification.countDocuments(), 0)
    assert.equal(await Audit.countDocuments(), 0)
  })

  assert.deepEqual([...covered].sort(), [...expectedRoutes].sort())
})
