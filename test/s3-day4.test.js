import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { devNull } from 'node:os'
import test from 'node:test'
import jwt from 'jsonwebtoken'
import mongoose from 'mongoose'
import request from 'supertest'
import { teacherContract } from '../src/contracts/teacher.contract.js'
import { loadRegression, operationKey } from './helpers/apiRegression.js'
import { startReplica } from './replica.js'

test('S3 declares exactly the twelve approved additions', () => {
  const expected = [
    'POST /chat/conversations',
    'GET /chat/conversations',
    'GET /chat/conversations/:id/messages',
    'POST /chat/conversations/:id/messages',
    'PATCH /chat/conversations/:id/read',
    'GET /notifications',
    'PATCH /notifications/:id/read',
    'POST /admin/announcements',
    'GET /admin/knowledge',
    'DELETE /admin/knowledge/:id',
    'PATCH /teacher/submissions/:id',
    'POST /admin/knowledge',
  ]
  const { baseline, additions } = loadRegression()
  const keys = new Set(expected)
  const registered = teacherContract.filter((entry) => keys.has(operationKey(entry)))
  const owned = additions.filter((entry) => keys.has(operationKey(entry.contract)))
  assert.deepEqual(registered.map(operationKey), expected)
  assert.deepEqual(owned.map(({ contract }) => operationKey(contract)), expected)
  assert.deepEqual(registered, owned.map(({ contract }) => contract))
  const legacyKeys = new Set(baseline.contract.map(operationKey))
  const laterAddition = 'GET /teacher/class-teacher-sections'
  assert.deepEqual(
    teacherContract.filter((entry) => !legacyKeys.has(operationKey(entry))).map(operationKey).sort(),
    [...expected, laterAddition].sort(),
  )
  assert.equal(teacherContract.length, 37)
  assert.deepEqual(
    owned.filter(({ runtime }) => runtime.rateLimitPositions.length).map(({ contract, runtime }) =>
      [operationKey(contract), runtime.rateLimitPositions]),
    [['POST /chat/conversations/:id/messages', [1]], ['POST /admin/knowledge', [1]]],
  )
})

Object.assign(process.env, {
  DOTENV_PATH: devNull,
  NODE_ENV: 'test',
  MONGODB_URI: '',
  JWT_SECRET: randomBytes(32).toString('hex'),
  SITE: 'http://localhost:3000',
  PORTAL: 'http://localhost:5173',
  RAZORPAY_KEY_ID: '',
})

const { app } = await import('../src/app.js')
const { connect } = await import('../src/config/database.js')
const {
  User, Login, Audit, AcademicSession, Class, Section, Subject, Enrollment, Allocation,
  Assignment, Submission, Notification,
} = await import('../src/models/index.js')

const api = request(app)
const action = 'PATCH /teacher/submissions/:id'
const gradeBody = { marks: 0, feedback: ' Review the worked example. ' }
const grade = (id, token, body = gradeBody) => {
  const req = api.patch('/api/v1/teacher/submissions/' + id)
  if (token) req.auth(token, { type: 'bearer' })
  return req.send(body)
}

let sequence = 0
async function user(role) {
  const record = await User.create({
    name: role, email: 'grading-' + (++sequence) + '@school.test', role,
    passwordHash: 'synthetic-test-hash',
  })
  const login = await Login.create({
    userId: record.id, tokenHash: randomBytes(32).toString('hex'),
    expiresAt: new Date(Date.now() + 3600000),
  })
  const token = jwt.sign({ sub: record.id, sid: login.id }, process.env.JWT_SECRET, {
    algorithm: 'HS256', expiresIn: '15m',
  })
  return { id: record.id, token }
}

async function fixture() {
  const teacher = await user('teacher')
  const otherTeacher = await user('teacher')
  const student = await user('student')
  const session = await AcademicSession.create({
    name: 'Grading test', startDate: '2026-01-01', endDate: '2026-12-31', isCurrent: true,
  })
  const schoolClass = await Class.create({ name: 'Grading test' })
  const sectionFields = {
    sessionId: session.id, classId: schoolClass.id, capacity: 10, classTeacherId: teacher.id,
  }
  const section = await Section.create({ ...sectionFields, name: 'A' })
  const otherSection = await Section.create({ ...sectionFields, name: 'B' })
  const subject = await Subject.create({ name: 'Math', code: 'M', classId: schoolClass.id })
  const allocation = await Allocation.create({
    teacherId: teacher.id, sectionId: section.id, subjectId: subject.id,
  })
  await Allocation.create({ teacherId: otherTeacher.id, sectionId: section.id, subjectId: subject.id })
  const enrollment = await Enrollment.create({
    studentId: student.id, sessionId: session.id, sectionId: section.id, rollNo: '1',
  })
  const assignment = await Assignment.create({
    sectionId: section.id, subjectId: subject.id, teacherId: teacher.id,
    title: 'Practice', description: 'Show your work', maxMarks: 25, dueDate: '2026-12-31',
    status: 'published',
  })
  const submit = () => api.post('/api/v1/student/assignments/' + assignment.id + '/submissions')
    .auth(student.token, { type: 'bearer' }).send({ text: 'My answer' })
  return { teacher, otherTeacher, student, session, section, otherSection, allocation, enrollment, assignment, submit }
}

async function assertUngraded(id) {
  const saved = await Submission.findById(id)
  assert.equal(saved.marks, undefined)
  assert.equal(saved.feedback, undefined)
  assert.equal(await Notification.countDocuments(), 0)
  assert.equal(await Audit.countDocuments({ action }), 0)
}

async function assertGraded(f, id, expected) {
  const saved = await Submission.findById(id)
  assert.equal(saved.marks, expected.marks)
  assert.equal(saved.feedback, expected.feedback)
  const notifications = await Notification.find()
  assert.equal(notifications.length, 1)
  assert.equal(String(notifications[0].userId), f.student.id)
  assert.equal(notifications[0].text, 'Assignment graded: Practice')
  assert.equal(notifications[0].read, false)
  const audits = await Audit.find({ action })
  assert.equal(audits.length, 1)
  assert.equal(audits[0].target, id)
  assert.equal(String(audits[0].actorId), f.teacher.id)
}

test('grading HTTP operations on a disposable replica', { timeout: 180000 }, async (t) => {
  const uri = await startReplica(t)
  if (!uri) return
  assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:\d+\/schoolhub_test\?replicaSet=test$/)
  assert.equal(mongoose.connection.readyState, 0)
  process.env.MONGODB_URI = uri
  await connect()
  assert.equal(mongoose.connection.name, 'schoolhub_test')

  async function scenario(name, testCase, { submit = true } = {}) {
    await t.test(name, async (subtest) => {
      for (const model of Object.values(mongoose.models)) await model.deleteMany({})
      const f = await fixture()
      const id = submit ? (await f.submit().expect(201)).body.data._id : undefined
      if (submit) f.enrollment = await Enrollment.findById(f.enrollment.id)
      await testCase(f, id, subtest)
    })
  }

  await scenario('zero marks persist once with trimmed feedback, notification and audit', async (f, id) => {
    const { body } = await grade(id, f.teacher.token).expect(200)
    const expected = { marks: 0, feedback: 'Review the worked example.' }
    assert.equal(body.success, true)
    assert.equal(body.message, 'OK')
    assert.equal(body.data._id, id)
    assert.equal(body.data.assignmentId, f.assignment.id)
    assert.equal(body.data.studentId, f.student.id)
    assert.equal(body.data.text, 'My answer')
    assert.equal(body.data.marks, expected.marks)
    assert.equal(body.data.feedback, expected.feedback)
    assert.ok(!Object.hasOwn(body.data, '__v'))
    await grade(id, f.teacher.token, { marks: 12, feedback: 'A second grade' }).expect(409)
    await assertGraded(f, id, expected)
  })

  await scenario('strict validation and authorization reject invalid grades without side effects', async (f, id) => {
    await grade(id).expect(401)
    await grade(id, f.student.token).expect(403)
    await grade(id, f.otherTeacher.token).expect(403)
    await grade('invalid', f.teacher.token).expect(400)
    await grade(new mongoose.Types.ObjectId().toHexString(), f.teacher.token).expect(404)
    for (const body of [
      { marks: 1 },
      { feedback: 'Missing marks' },
      { ...gradeBody, marks: -1 },
      { ...gradeBody, marks: 1.5 },
      { ...gradeBody, marks: '1' },
      { ...gradeBody, marks: Number.MAX_SAFE_INTEGER + 1 },
      { ...gradeBody, feedback: '  ' },
      { ...gradeBody, feedback: 'x'.repeat(2001) },
      { ...gradeBody, feedback: 42 },
      { ...gradeBody, studentId: f.student.id },
    ]) await grade(id, f.teacher.token, body).expect(400)
    await grade(id + '?teacherId=' + f.teacher.id, f.teacher.token).expect(400)
    const { body } = await grade(id, f.teacher.token, { ...gradeBody, marks: 26 }).expect(400)
    assert.equal(body.code, 'INVALID')
    assert.equal(body.message, 'Marks cannot exceed the assignment maximum')
    await assertUngraded(id)
  })

  await scenario('grading rechecks allocation, current session, enrollment and active records', async (f, id) => {
    await f.allocation.set({ archived: true }).save()
    await grade(id, f.teacher.token).expect(403)
    await f.allocation.set({ archived: false }).save()
    await f.session.set({ isCurrent: false }).save()
    await AcademicSession.create({
      name: 'Replacement session', startDate: '2027-01-01', endDate: '2027-12-31', isCurrent: true,
    })
    await grade(id, f.teacher.token).expect(409)
    await AcademicSession.updateOne({ name: 'Replacement session' }, { $set: { isCurrent: false } })
    await f.session.set({ isCurrent: true }).save()
    await f.enrollment.set({ sectionId: f.otherSection.id }).save()
    await grade(id, f.teacher.token).expect(400)
    await f.enrollment.set({ sectionId: f.section.id, archived: true }).save()
    await grade(id, f.teacher.token).expect(404)
    await f.enrollment.set({ archived: false }).save()
    await User.updateOne({ _id: f.student.id }, { $set: { archived: true } })
    await grade(id, f.teacher.token).expect(400)
    await User.updateOne({ _id: f.student.id }, { $set: { archived: false } })
    await Submission.updateOne({ _id: id }, { $set: { archived: true } })
    await grade(id, f.teacher.token).expect(404)
    await Submission.updateOne({ _id: id }, { $set: { archived: false } })
    await Assignment.updateOne({ _id: f.assignment.id }, { $set: { archived: true } })
    await grade(id, f.teacher.token).expect(404)
    await Assignment.deleteOne({ _id: f.assignment.id })
    await grade(id, f.teacher.token).expect(404)
    await assertUngraded(id)
  })

  await scenario('competing grades including the maximum produce a single committed winner', async (f, id) => {
    const responses = await Promise.all([
      grade(id, f.teacher.token, { marks: f.assignment.maxMarks, feedback: 'Full marks' }),
      grade(id, f.teacher.token, { marks: 5, feedback: 'Another grade' }),
    ])
    responses.sort((a, b) => a.status - b.status)
    assert.deepEqual(responses.map(({ status }) => status), [200, 409])
    const { data } = responses[0].body
    await assertGraded(f, id, { marks: data.marks, feedback: data.feedback })
  })

  await scenario('assignment maximum is valid and S2 concurrent submission stays unique', async (f) => {
    const responses = await Promise.all([f.submit(), f.submit()])
    responses.sort((a, b) => a.status - b.status)
    assert.deepEqual(responses.map(({ status }) => status), [201, 409])
    assert.equal(await Submission.countDocuments({ assignmentId: f.assignment.id }), 1)
    assert.equal((await Assignment.findById(f.assignment.id)).__v, f.assignment.__v + 1)
    assert.equal((await Section.findById(f.section.id)).__v, f.section.__v + 1)
    assert.equal((await Enrollment.findById(f.enrollment.id)).__v, f.enrollment.__v + 1)
    const assignmentPatch = () => api.patch('/api/v1/teacher/assignments/' + f.assignment.id)
      .auth(f.teacher.token, { type: 'bearer' })
    await assignmentPatch().send({ maxMarks: 24 }).expect(409)
    await assignmentPatch().send({ status: 'draft' }).expect(409)
    const id = responses[0].body.data._id
    const expected = { marks: f.assignment.maxMarks, feedback: 'Full marks' }
    const { body } = await grade(id, f.teacher.token, expected).expect(200)
    assert.equal(body.data.marks, expected.marks)
    await assertGraded(f, id, expected)
    assert.equal((await Assignment.findById(f.assignment.id)).__v, f.assignment.__v + 1)
  }, { submit: false })

  for (const model of [Notification, Audit]) {
    await scenario(model.modelName + ' failure rolls back grading', async (f, id, subtest) => {
      const create = model.create
      let observed = false
      subtest.mock.method(model, 'create', async function (row, ...args) {
        const matches = model === Audit ? row.action === action : String(row.userId) === f.student.id
        if (!matches) return create.call(this, row, ...args)
        assert.equal((await Submission.findById(id)).marks, 0)
        if (model === Audit) assert.equal(await Notification.countDocuments(), 1)
        observed = true
        throw new Error('Test grading rollback')
      })
      await grade(id, f.teacher.token).expect(500)
      assert.equal(observed, true)
      await assertUngraded(id)
    })
  }
})
