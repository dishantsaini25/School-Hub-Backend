import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { devNull } from 'node:os'
import test from 'node:test'
import jwt from 'jsonwebtoken'
import mongoose from 'mongoose'
import request from 'supertest'
import { startReplica } from './replica.js'

Object.assign(process.env, {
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
const { AcademicSession } = await import('../src/models/academicSession.model.js')
const { Allocation } = await import('../src/models/allocation.model.js')
const { Assignment } = await import('../src/models/assignment.model.js')
const { Audit } = await import('../src/models/audit.model.js')
const { Class } = await import('../src/models/class.model.js')
const { Enrollment } = await import('../src/models/enrollment.model.js')
const { Exam } = await import('../src/models/exam.model.js')
const { Login } = await import('../src/models/login.model.js')
const { Mark } = await import('../src/models/mark.model.js')
const { Notification } = await import('../src/models/notification.model.js')
const { Section } = await import('../src/models/section.model.js')
const { Subject } = await import('../src/models/subject.model.js')
const { Submission } = await import('../src/models/submission.model.js')
const { User } = await import('../src/models/user.model.js')

const api = request(app)
let sequence = 0

function call(method, path, who, body) {
  const req = api[method.toLowerCase()]('/api/v1' + path)
  if (who) req.auth(who.token, { type: 'bearer' })
  if (body !== undefined) req.send(body)
  return req
}

function shiftDate(value, days) {
  const date = new Date(value)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

async function account(role, name = role) {
  sequence += 1
  const user = await User.create({
    name,
    role,
    email: `${role}-${sequence}@school.test`,
    passwordHash: 'test-password-hash',
    ...(role === 'student'
      ? { code: `ST-${sequence}`, phone: 'test-private-phone' }
      : {}),
  })
  const login = await Login.create({
    userId: user.id,
    tokenHash: randomBytes(32).toString('hex'),
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  })
  const token = jwt.sign({ sub: user.id, sid: login.id }, env.JWT_SECRET, {
    algorithm: 'HS256',
    expiresIn: '15m',
  })
  return { user, token }
}

async function fixture() {
  const [admin, teacher, student, peer, outsider] = await Promise.all([
    account('admin'),
    account('teacher'),
    account('student', 'Student One'),
    account('student', 'Student Two'),
    account('student', 'Outside Student'),
  ])
  const day = today()
  const session = await AcademicSession.create({
    name: 'Current session',
    startDate: shiftDate(day, -30),
    endDate: shiftDate(day, 30),
    isCurrent: true,
  })
  const schoolClass = await Class.create({ name: 'Grade A' })
  const section = await Section.create({
    name: 'A',
    classId: schoolClass.id,
    sessionId: session.id,
    capacity: 20,
    classTeacherId: teacher.user.id,
  })
  const subject = await Subject.create({
    classId: schoolClass.id,
    code: 'MATH',
    name: 'Mathematics',
  })
  await Allocation.create({
    teacherId: teacher.user.id,
    sectionId: section.id,
    subjectId: subject.id,
  })
  await Enrollment.create([
    {
      studentId: student.user.id,
      sectionId: section.id,
      sessionId: session.id,
      rollNo: '1',
    },
    {
      studentId: peer.user.id,
      sectionId: section.id,
      sessionId: session.id,
      rollNo: '2',
    },
  ])
  const assignment = await Assignment.create({
    sectionId: section.id,
    subjectId: subject.id,
    teacherId: teacher.user.id,
    title: 'School work',
    description: 'Instructions',
    maxMarks: 100,
    dueDate: day,
    status: 'published',
  })
  return { admin, teacher, student, peer, outsider, day, session, section, subject, assignment }
}

async function clearDatabase() {
  for (const Model of Object.values(mongoose.models)) await Model.deleteMany({})
}

async function examFor(f) {
  return Exam.create({
    sectionId: f.section.id,
    subjectId: f.subject.id,
    name: 'Assessment',
    date: f.day,
    maxMarks: 100,
    published: false,
  })
}

async function destinationSectionFor(f) {
  return Section.create({
    name: 'B',
    classId: f.section.classId,
    sessionId: f.session.id,
    capacity: 20,
    classTeacherId: f.teacher.user.id,
  })
}

function pauseFirstEnrollmentLock(subtest, enrollmentId, expectedVersion, studentId, sessionId) {
  const originalUpdate = Enrollment.updateOne
  const originalFind = Enrollment.findOne
  let arrive
  let release
  let paused = false
  let eligibilityReads = 0
  const atLock = new Promise((resolve) => { arrive = resolve })
  const canLock = new Promise((resolve) => { release = resolve })
  subtest.mock.method(Enrollment, 'updateOne', async function (filter, update, options) {
    if (String(filter._id) === enrollmentId && update.$inc?.__v === 1) {
      if (!paused) {
        paused = true
        assert.equal(filter.__v, expectedVersion)
        assert.equal(filter.archived, false)
        arrive()
        await canLock
      }
    }
    return originalUpdate.call(this, filter, update, options)
  })
  subtest.mock.method(Enrollment, 'findOne', function (filter, ...args) {
    if (
      String(filter.studentId) === studentId &&
      String(filter.sessionId) === sessionId &&
      filter.archived === false
    )
      eligibilityReads += 1
    return originalFind.call(this, filter, ...args)
  })
  return {
    atLock,
    release: () => release(),
    get eligibilityReads() { return eligibilityReads },
  }
}

test('S2 Day 4 submission and exam publication workflows', { timeout: 180000 }, async (t) => {
  const uri = await startReplica(t)
  if (!uri) return
  env.MONGODB_URI = uri
  await connect()

  const registered = new Set(contract.map(({ method, path }) => `${method} ${path}`))
  assert.ok(registered.has('PATCH /admin/exams/:id/publish'))
  assert.ok(registered.has('POST /student/assignments/:id/submissions'))

  await t.test('student submissions use actor identity, scope, and server time', async () => {
    await clearDatabase()
    const f = await fixture()
    const path = `/student/assignments/${f.assignment.id}/submissions`

    await call('POST', path).expect(401)
    await call('POST', path, f.admin, { text: 'Not a student' }).expect(403)
    await call('POST', path, f.student, {
      text: 'Spoofed',
      studentId: f.outsider.user.id,
    }).expect(400)
    await call('POST', path, f.student, {
      text: 'Spoofed late flag',
      isLate: false,
    }).expect(400)

    const response = await call('POST', path, f.student, { text: 'Completed work' })
      .expect(201)
    const submission = response.body.data
    assert.equal(submission.assignmentId, f.assignment.id)
    assert.equal(submission.studentId, f.student.user.id)
    assert.equal(submission.text, 'Completed work')
    assert.equal(submission.isLate, false)
    assert.equal(submission.marks, undefined)
    assert.equal(submission.feedback, undefined)
    assert.equal(
      await Audit.countDocuments({
        target: f.assignment.id,
        action: 'POST /student/assignments/:id/submissions',
      }),
      1,
    )
    await call('POST', path, f.student, { text: 'Second attempt' }).expect(409)
    assert.equal(
      await Audit.countDocuments({
        target: f.assignment.id,
        action: 'POST /student/assignments/:id/submissions',
      }),
      1,
    )

    const overdue = await Assignment.create({
      sectionId: f.section.id,
      subjectId: f.subject.id,
      teacherId: f.teacher.user.id,
      title: 'Overdue work',
      description: 'Instructions',
      maxMarks: 100,
      dueDate: shiftDate(f.day, -1),
      status: 'published',
    })
    const lateResponse = await call(
      'POST',
      `/student/assignments/${overdue.id}/submissions`,
      f.student,
      { text: 'Late work' },
    ).expect(201)
    assert.equal(lateResponse.body.data.isLate, true)

    const draft = await Assignment.create({
      sectionId: f.section.id,
      subjectId: f.subject.id,
      teacherId: f.teacher.user.id,
      title: 'Draft work',
      description: 'Instructions',
      maxMarks: 100,
      dueDate: f.day,
      status: 'draft',
    })
    await call(
      'POST',
      `/student/assignments/${draft.id}/submissions`,
      f.student,
      { text: 'Draft attempt' },
    ).expect(409)
    await call('POST', `/student/assignments/${f.assignment.id}/submissions`, f.outsider, {
      text: 'Out of scope',
    }).expect(404)
    assert.equal(await Submission.countDocuments({}), 2)
  })

  await t.test('submission and assignment edits serialize on Assignment version', async (subtest) => {
    await clearDatabase()
    const f = await fixture()
    const originalUpdate = Assignment.updateOne
    let arrive
    let release
    let lockCalls = 0
    const atLock = new Promise((resolve) => { arrive = resolve })
    const canLock = new Promise((resolve) => { release = resolve })
    subtest.mock.method(Assignment, 'updateOne', async function (filter, update, options) {
      if (String(filter._id) === f.assignment.id && update.$inc?.__v === 1) {
        lockCalls += 1
        if (lockCalls === 1) {
          assert.equal(filter.__v, f.assignment.__v)
          assert.equal(filter.status, 'published')
          arrive()
          await canLock
        }
      }
      return originalUpdate.call(this, filter, update, options)
    })

    const submissionRequest = call(
      'POST',
      `/student/assignments/${f.assignment.id}/submissions`,
      f.student,
      { text: 'Submitted during edit' },
    ).then((response) => response)
    try {
      await Promise.race([
        atLock,
        submissionRequest.then((response) =>
          assert.fail(`Submission finished before its version lock: ${response.status}`),
        ),
      ])
      await call('PATCH', `/teacher/assignments/${f.assignment.id}`, f.teacher, {
        dueDate: shiftDate(f.day, -1),
      }).expect(200)
    } finally {
      release()
    }

    let response = await submissionRequest
    if (response.status === 409) {
      assert.equal(await Submission.countDocuments({ assignmentId: f.assignment.id }), 0)
      response = await call(
        'POST',
        `/student/assignments/${f.assignment.id}/submissions`,
        f.student,
        { text: 'Retry against the updated due date' },
      ).expect(201)
    }
    assert.equal(response.status, 201)
    assert.equal(response.body.data.isLate, true)
    assert.equal(await Submission.countDocuments({ assignmentId: f.assignment.id }), 1)

    await call('PATCH', `/teacher/assignments/${f.assignment.id}`, f.teacher, {
      maxMarks: 90,
    }).expect(409)
    await call('PATCH', `/teacher/assignments/${f.assignment.id}`, f.teacher, {
      status: 'draft',
    }).expect(409)
  })

  await t.test('a concurrent enrollment transfer wins and retry rechecks eligibility', async (subtest) => {
    await clearDatabase()
    const f = await fixture()
    const enrollment = await Enrollment.findOne({ studentId: f.student.user.id })
    const destination = await destinationSectionFor(f)
    const sectionVersion = f.section.__v
    const assignmentVersion = f.assignment.__v
    const gate = pauseFirstEnrollmentLock(
      subtest,
      enrollment.id,
      enrollment.__v,
      f.student.user.id,
      f.session.id,
    )
    const submissionRequest = call(
      'POST',
      `/student/assignments/${f.assignment.id}/submissions`,
      f.student,
      { text: 'Submitted during transfer' },
    ).then((response) => response)

    try {
      await Promise.race([
        gate.atLock,
        submissionRequest.then((response) =>
          assert.fail(`Submission passed the enrollment lock: ${response.status}`),
        ),
      ])
      await call('DELETE', `/admin/enrollments/${enrollment.id}`, f.admin, {
        reason: 'Transfer to another section',
      }).expect(200)
      await call('POST', '/admin/enrollments', f.admin, {
        studentId: f.student.user.id,
        sessionId: f.session.id,
        sectionId: destination.id,
        rollNo: '1',
      }).expect(201)
    } finally {
      gate.release()
    }

    const response = await submissionRequest
    assert.equal(response.status, 404)
    assert.ok(gate.eligibilityReads >= 2)
    const transferred = await Enrollment.findOne({
      studentId: f.student.user.id,
      sessionId: f.session.id,
      archived: false,
    })
    const archived = await Enrollment.findById(enrollment.id)
    assert.equal(String(transferred.sectionId), destination.id)
    assert.equal(archived.archived, true)
    assert.equal(archived.__v, enrollment.__v + 1)
    assert.equal((await Section.findById(f.section.id)).__v, sectionVersion)
    assert.equal((await Assignment.findById(f.assignment.id)).__v, assignmentVersion)
    assert.equal(await Submission.countDocuments({ assignmentId: f.assignment.id }), 0)
    assert.equal(
      await Audit.countDocuments({
        target: f.assignment.id,
        action: 'POST /student/assignments/:id/submissions',
      }),
      0,
    )
  })

  await t.test('a concurrent enrollment archive wins and retry rechecks eligibility', async (subtest) => {
    await clearDatabase()
    const f = await fixture()
    const enrollment = await Enrollment.findOne({ studentId: f.student.user.id })
    const sectionVersion = f.section.__v
    const assignmentVersion = f.assignment.__v
    const gate = pauseFirstEnrollmentLock(
      subtest,
      enrollment.id,
      enrollment.__v,
      f.student.user.id,
      f.session.id,
    )
    const submissionRequest = call(
      'POST',
      `/student/assignments/${f.assignment.id}/submissions`,
      f.student,
      { text: 'Submitted during archive' },
    ).then((response) => response)

    try {
      await Promise.race([
        gate.atLock,
        submissionRequest.then((response) =>
          assert.fail(`Submission passed the enrollment lock: ${response.status}`),
        ),
      ])
      await call('DELETE', `/admin/enrollments/${enrollment.id}`, f.admin, {
        reason: 'Enrollment ended',
      }).expect(200)
    } finally {
      gate.release()
    }

    const response = await submissionRequest
    assert.equal(response.status, 404)
    assert.ok(gate.eligibilityReads >= 2)
    const archived = await Enrollment.findById(enrollment.id)
    assert.equal(archived.archived, true)
    assert.equal(archived.__v, enrollment.__v + 1)
    assert.equal((await Section.findById(f.section.id)).__v, sectionVersion)
    assert.equal((await Assignment.findById(f.assignment.id)).__v, assignmentVersion)
    assert.equal(await Submission.countDocuments({ assignmentId: f.assignment.id }), 0)
    assert.equal(
      await Audit.countDocuments({
        target: f.assignment.id,
        action: 'POST /student/assignments/:id/submissions',
      }),
      0,
    )
  })

  await t.test('a valid submission commits before a later enrollment edit', async () => {
    await clearDatabase()
    const f = await fixture()
    const enrollment = await Enrollment.findOne({ studentId: f.student.user.id })
    const sectionVersion = f.section.__v
    const enrollmentVersion = enrollment.__v

    await call(
      'POST',
      `/student/assignments/${f.assignment.id}/submissions`,
      f.student,
      { text: 'Valid before transfer' },
    ).expect(201)
    assert.equal((await Section.findById(f.section.id)).__v, sectionVersion + 1)
    assert.equal((await Enrollment.findById(enrollment.id)).__v, enrollmentVersion + 1)

    await call('PATCH', `/admin/enrollments/${enrollment.id}`, f.admin, {
      rollNo: '1-updated',
    }).expect(200)
    const updatedEnrollment = await Enrollment.findById(enrollment.id)
    assert.equal(String(updatedEnrollment.sectionId), f.section.id)
    assert.equal(updatedEnrollment.rollNo, '1-updated')
    assert.equal(await Submission.countDocuments({ assignmentId: f.assignment.id }), 1)
    assert.equal(
      await Audit.countDocuments({
        target: f.assignment.id,
        action: 'POST /student/assignments/:id/submissions',
      }),
      1,
    )
  })

  await t.test('empty active roster rejects publication without persisted effects', async () => {
    await clearDatabase()
    const f = await fixture()
    await Enrollment.updateMany(
      { sectionId: f.section.id },
      { $set: { archived: true } },
      { timestamps: false },
    )
    const exam = await examFor(f)
    const path = `/admin/exams/${exam.id}/publish`
    const sectionVersion = f.section.__v
    const examVersion = exam.__v

    await call('PATCH', path, f.admin).expect(409)
    const unchangedExam = await Exam.findById(exam.id)
    assert.equal(unchangedExam.published, false)
    assert.equal(unchangedExam.__v, examVersion)
    assert.equal((await Section.findById(f.section.id)).__v, sectionVersion)
    assert.equal(await Notification.countDocuments({}), 0)
    assert.equal(
      await Audit.countDocuments({
        target: exam.id,
        action: 'PATCH /admin/exams/:id/publish',
      }),
      0,
    )
  })

  await t.test('exam publication requires a complete valid roster and commits notifications atomically', async () => {
    await clearDatabase()
    const f = await fixture()
    const exam = await examFor(f)
    const path = `/admin/exams/${exam.id}/publish`
    const sectionVersion = f.section.__v
    const examVersion = exam.__v

    await call('PATCH', path, f.teacher, {}).expect(403)
    await call('PATCH', path, f.admin).expect(409)
    assert.equal((await Exam.findById(exam.id)).published, false)
    assert.equal((await Exam.findById(exam.id)).__v, examVersion)
    assert.equal((await Section.findById(f.section.id)).__v, sectionVersion)
    assert.equal(await Audit.countDocuments({ target: exam.id }), 0)
    assert.equal(await Notification.countDocuments({}), 0)

    const firstMark = await Mark.create({
      examId: exam.id,
      studentId: f.student.user.id,
      marksObtained: 80,
      isAbsent: false,
      enteredBy: f.teacher.user.id,
    })
    await call('PATCH', path, f.admin).expect(409)
    assert.equal((await Exam.findById(exam.id)).published, false)
    assert.equal((await Mark.countDocuments({ examId: exam.id })), 1)

    await Mark.create({
      examId: exam.id,
      studentId: f.peer.user.id,
      marksObtained: 60,
      isAbsent: false,
      enteredBy: f.teacher.user.id,
    })
    await Mark.updateOne({ _id: firstMark.id }, { $set: { marksObtained: 101 } })
    await call('PATCH', path, f.admin).expect(409)
    assert.equal((await Exam.findById(exam.id)).published, false)
    assert.equal(await Notification.countDocuments({}), 0)
    await Mark.updateOne({ _id: firstMark.id }, { $set: { marksObtained: 80 } })

    const response = await call('PATCH', path, f.admin).expect(200)
    assert.equal(response.body.data.published, true)
    assert.equal(response.body.data.publishedBy, f.admin.user.id)
    assert.equal((await Exam.findById(exam.id)).__v, examVersion + 1)
    assert.equal((await Section.findById(f.section.id)).__v, sectionVersion + 1)
    assert.equal(await Notification.countDocuments({}), 2)
    assert.equal(
      await Audit.countDocuments({
        target: exam.id,
        action: 'PATCH /admin/exams/:id/publish',
      }),
      1,
    )
    await call('PATCH', path, f.admin).expect(409)
    await call('POST', '/teacher/marks/bulk', f.teacher, {
      examId: exam.id,
      entries: [{
        studentId: f.student.user.id,
        marksObtained: 90,
        isAbsent: false,
      }],
    }).expect(409)
    assert.equal(await Notification.countDocuments({}), 2)
  })

  await t.test('publication and teacher marks contend on the same Exam version', async (subtest) => {
    await clearDatabase()
    const f = await fixture()
    const exam = await examFor(f)
    const mark = await Mark.create({
      examId: exam.id,
      studentId: f.student.user.id,
      marksObtained: 50,
      isAbsent: false,
      enteredBy: f.teacher.user.id,
    })
    await Mark.create({
      examId: exam.id,
      studentId: f.peer.user.id,
      marksObtained: 60,
      isAbsent: false,
      enteredBy: f.teacher.user.id,
    })

    const originalUpdate = Exam.updateOne
    let arrive
    let release
    let lockCalls = 0
    const atLock = new Promise((resolve) => { arrive = resolve })
    const canLock = new Promise((resolve) => { release = resolve })
    subtest.mock.method(Exam, 'updateOne', async function (filter, update, options) {
      if (
        String(filter._id) === exam.id &&
        update.$inc?.__v === 1 &&
        !update.$set?.published
      ) {
        lockCalls += 1
        if (lockCalls === 1) {
          assert.equal(filter.__v, exam.__v)
          assert.equal(filter.published, false)
          arrive()
          await canLock
        }
      }
      return originalUpdate.call(this, filter, update, options)
    })

    const markRequest = call('PATCH', `/teacher/marks/${mark.id}`, f.teacher, {
      marksObtained: 75,
      isAbsent: false,
      reason: 'Correcting score',
    }).then((response) => response)
    try {
      await Promise.race([
        atLock,
        markRequest.then((response) =>
          assert.fail(`Marks correction finished before its version lock: ${response.status}`),
        ),
      ])
      await call('PATCH', `/admin/exams/${exam.id}/publish`, f.admin).expect(200)
    } finally {
      release()
    }

    const response = await markRequest
    assert.equal(response.status, 409)
    assert.equal((await Mark.findById(mark.id)).marksObtained, 50)
    assert.equal((await Exam.findById(exam.id)).published, true)
  })
})
