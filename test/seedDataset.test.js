import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { devNull } from 'node:os'
import { test } from 'node:test'
import mongoose from 'mongoose'
import request from 'supertest'
import { runDisposableSeed, seedControlCollection } from '../src/seeds/seedDatabase.js'
import { startReplica } from './replica.js'

const password = 'synthetic-test-password'
const referenceDate = '2025-08-15'
const input = { password, referenceDate }
const byId = (rows) => new Map(rows.map((row) => [String(row._id), row]))
const same = (left, right) => String(left) === String(right)
const unique = (rows, key) => assert.equal(new Set(rows.map(key)).size, rows.length)

async function records() {
  return Object.fromEntries(await Promise.all(Object.entries(mongoose.models).map(async ([name, model]) =>
    [name, await model.collection.find().sort({ _id: 1 }).toArray()])))
}

async function fingerprint() {
  const data = await records()
  const ids = new Map()
  for (const [name, rows] of Object.entries(data)) {
    rows.forEach((row, index) => ids.set(String(row._id), `${name}/${index}`))
  }
  const canonical = JSON.stringify(data, (key, value) => {
    if (['passwordHash', 'tokenHash'].includes(key)) return undefined
    if (typeof value === 'string' && ids.has(value)) return ids.get(value)
    return value
  })
  return createHash('sha256').update(canonical).digest('hex')
}

function assertIdentityAndAcademics(data) {
  const users = byId(data.User)
  const sections = byId(data.Section)
  const subjects = byId(data.Subject)
  const sessions = byId(data.AcademicSession)
  const role = (id) => users.get(String(id))?.role
  const account = (name) => data.User.find((row) => row.email === name + '@school.test')
  for (const [name, count] of Object.entries({ admin: 2, teacher: 12, student: 120, parent: 90 })) {
    assert.equal(data.User.filter((user) => user.role === name).length, count)
    assert.equal(account(name).role, name)
  }
  for (const name of ['teacher2', 'student2', 'student3', 'student4', 'parent2']) assert.ok(account(name))
  unique(data.User, (row) => row.email)
  unique(data.User, (row) => `${row.role}/${row.code}`)
  unique(data.ParentLink, (row) => `${row.parentId}/${row.studentId}`)
  for (const { parentId, studentId } of data.ParentLink) {
    assert.equal(role(parentId), 'parent')
    assert.equal(role(studentId), 'student')
  }
  assert.equal(data.ParentLink.filter((row) => same(row.parentId, account('parent')._id)).length, 2)
  assert.ok(!data.ParentLink.some((row) => same(row.studentId, account('student4')._id)))
  assert.equal(data.AcademicSession.filter((row) => row.isCurrent).length, 1)
  assert.equal(new Set(data.Subject.map((row) => row.name)).size, 8)
  unique(data.Enrollment, (row) => `${row.studentId}/${row.sessionId}`)
  unique(data.Enrollment, (row) => `${row.sectionId}/${row.rollNo}`)
  unique(data.Allocation, (row) => `${row.teacherId}/${row.sectionId}/${row.subjectId}`)
  for (const row of data.Enrollment) {
    assert.equal(role(row.studentId), 'student')
    assert.ok(same(sections.get(String(row.sectionId)).sessionId, row.sessionId))
  }
  for (const section of data.Section) {
    assert.equal(role(section.classTeacherId), 'teacher')
    assert.ok(data.Enrollment.filter((row) => same(row.sectionId, section._id)).length <= section.capacity)
  }
  const allocationKey = ({ teacherId, sectionId, subjectId }) => `${teacherId}/${sectionId}/${subjectId}`
  const allocations = new Set(data.Allocation.map(allocationKey))
  const membership = new Set(data.Enrollment.map((row) => `${row.sectionId}/${row.studentId}`))
  for (const row of data.Allocation) {
    assert.equal(role(row.teacherId), 'teacher')
    assert.ok(same(sections.get(String(row.sectionId)).classId, subjects.get(String(row.subjectId)).classId))
  }
  unique(data.Attendance, (row) => `${row.studentId}/${row.date}/${row.period}`)
  assert.equal(new Set(data.Attendance.filter((row) => row.period === 0).map((row) => row.date)).size, 30)
  for (const row of data.Attendance) {
    const section = sections.get(String(row.sectionId))
    const session = sessions.get(String(section.sessionId))
    assert.ok(session.isCurrent && row.date >= session.startDate && row.date <= referenceDate)
    assert.ok(membership.has(`${row.sectionId}/${row.studentId}`))
    if (row.period === 0) {
      assert.ok(!row.subjectId && same(row.markedBy, section.classTeacherId))
    } else {
      assert.ok(allocations.has(allocationKey({ ...row, teacherId: row.markedBy })))
    }
  }
  unique(data.Timetable, (row) => `${row.teacherId}/${row.sessionId}/${row.day}/${row.period}`)
  unique(data.Timetable, (row) => `${row.sectionId}/${row.day}/${row.period}`)
  for (const row of data.Timetable) {
    assert.ok(allocations.has(allocationKey(row)))
    assert.ok(same(row.sessionId, sections.get(String(row.sectionId)).sessionId))
  }
  for (const row of data.Assignment) assert.ok(allocations.has(allocationKey(row)))
  return { role, sections, membership, allocations, allocationKey }
}

function assertLinkedWork(data, { membership, role, sections, allocations, allocationKey }) {
  const assignments = byId(data.Assignment)
  const exams = byId(data.Exam)
  unique(data.Submission, (row) => `${row.assignmentId}/${row.studentId}`)
  for (const row of data.Submission) {
    const assignment = assignments.get(String(row.assignmentId))
    assert.equal(assignment.status, 'published')
    assert.ok(membership.has(`${assignment.sectionId}/${row.studentId}`))
    assert.equal(row.isLate, row.createdAt.toISOString().slice(0, 10) > assignment.dueDate)
    if (row.marks !== undefined) assert.ok(row.marks >= 0 && row.marks <= assignment.maxMarks && row.feedback)
  }
  unique(data.Mark, (row) => `${row.examId}/${row.studentId}`)
  for (const row of data.Mark) {
    const exam = exams.get(String(row.examId))
    assert.ok(membership.has(`${exam.sectionId}/${row.studentId}`))
    assert.ok(allocations.has(allocationKey({ ...exam, teacherId: row.enteredBy })))
    assert.ok(Number.isSafeInteger(row.marksObtained) && row.marksObtained >= 0 && row.marksObtained <= exam.maxMarks)
    if (row.isAbsent) assert.equal(row.marksObtained, 0)
  }
  for (const exam of data.Exam.filter((row) => row.published)) {
    assert.equal(role(exam.publishedBy), 'admin')
    const marks = data.Mark.filter((row) => same(row.examId, exam._id))
    assert.equal(marks.length, data.Enrollment.filter((row) => same(row.sectionId, exam.sectionId)).length)
  }
  for (const leave of data.LeaveRequest) {
    assert.ok(membership.has(`${leave.sectionId}/${leave.studentId}`))
    assert.ok(data.ParentLink.some((row) => same(row.parentId, leave.parentId) && same(row.studentId, leave.studentId)))
    assert.ok(leave.fromDate <= leave.toDate)
  }
  const conversations = byId(data.Conversation)
  unique(data.Conversation, (row) => `${row.studentId}/${row.teacherId}/${row.otherId}`)
  unique(data.Message, (row) => `${row.conversationId}/${row.senderId}/${row.clientMsgId}`)
  for (const row of data.Conversation) {
    const enrollment = data.Enrollment.find((candidate) => same(candidate.studentId, row.studentId) &&
      sections.get(String(candidate.sectionId)) && data.AcademicSession.some((session) =>
        session.isCurrent && same(session._id, candidate.sessionId)))
    assert.ok(data.Allocation.some((allocation) => same(allocation.teacherId, row.teacherId) &&
      same(allocation.sectionId, enrollment.sectionId)))
    assert.ok(same(row.studentId, row.otherId) || data.ParentLink.some((link) =>
      same(link.studentId, row.studentId) && same(link.parentId, row.otherId)))
  }
  for (const message of data.Message) {
    const conversation = conversations.get(String(message.conversationId))
    assert.ok(same(message.senderId, conversation.teacherId) || same(message.senderId, conversation.otherId))
    const recipient = same(message.senderId, conversation.teacherId) ? conversation.otherId : conversation.teacherId
    assert.ok(data.Notification.some((notice) =>
      same(notice.userId, recipient) && notice.text === 'New chat message' && notice.read === message.read))
  }
}

function assertOfficeFixtures(data) {
  const applications = byId(data.Application)
  for (const row of data.Invoice) {
    assert.ok(Number.isSafeInteger(row.amountPaise) && row.amountPaise > 0)
    assert.equal(row.paid, false)
    assert.notEqual(Boolean(row.studentId), Boolean(row.applicationId))
    if (row.applicationId) {
      const application = applications.get(String(row.applicationId))
      assert.equal(application.status, 'approved')
      assert.ok(data.FeeStructure.some((fee) => same(fee.classId, application.classId) &&
        same(fee.sessionId, application.sessionId) && fee.head === 'Admission' && fee.amountPaise === row.amountPaise))
    } else {
      const enrollment = data.Enrollment.find((item) => same(item.studentId, row.studentId))
      const section = data.Section.find((item) => same(item._id, enrollment.sectionId))
      assert.ok(data.ParentLink.some((link) => same(link.studentId, row.studentId)))
      assert.ok(data.FeeStructure.some((fee) => same(fee.classId, section.classId) &&
        same(fee.sessionId, section.sessionId) && fee.head === row.head && fee.amountPaise === row.amountPaise))
    }
  }
  for (const row of data.Application) {
    assert.equal(data.Invoice.filter((invoice) => same(invoice.applicationId, row._id)).length,
      row.status === 'approved' ? 1 : 0)
    assert.ok(!row.studentId)
  }
  for (const name of ['CMS_pages', 'CMS_notices', 'CMS_events', 'CMS_faqs']) {
    assert.ok(data[name].some((row) => row.status === 'published'))
    assert.ok(data[name].some((row) => row.status === 'draft'))
  }
  unique(data.CMS_pages, (row) => row.slug)
  for (const model of ['Login', 'Payment', 'WebhookEvent', 'Media', 'Knowledge']) assert.equal(data[model].length, 0)
}

const counts = {
  User: 224, ParentLink: 119, AcademicSession: 2, Class: 6, Subject: 48, Section: 14, Enrollment: 140,
  Allocation: 24, Timetable: 144, Attendance: 4320, Assignment: 24, Resource: 12, Notification: 324,
  Submission: 72, Exam: 12, Mark: 96, LeaveRequest: 12, FeeStructure: 12, Invoice: 27, Application: 9,
  CMS_pages: 2, CMS_settings: 1, CMS_notices: 10, CMS_events: 6, CMS_faqs: 12, Enquiry: 15,
  Audit: 1, Conversation: 24, Message: 72,
}

test('canonical dataset and transactional resets on a disposable school', { timeout: 120000 }, async (t) => {
  const uri = await startReplica(t)
  assert.ok(uri, 'A local mongod is required for seed verification')
  assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:\d+\/schoolhub_test\?replicaSet=test$/)
  await mongoose.connect(uri, { autoCreate: false, autoIndex: false })
  const db = mongoose.connection.db
  assert.equal(db.databaseName, 'schoolhub_test')
  assert.equal(mongoose.connection.host, '127.0.0.1')
  assert.equal((await db.admin().command({ hello: 1 })).setName, 'test')
  const control = db.collection(seedControlCollection)
  const targetFilter = { _id: 'target', target: 'schoolhub_test' }
  const grant = (owner = 'schoolhub_test_seed', expiresAt = new Date(Date.now() + 60_000)) =>
    control.updateOne(targetFilter, { $set: { maintenance: { owner, exclusive: true, expiresAt } } })
  await control.insertOne({ ...targetFilter, revision: 0 })

  await t.test('empty database produces the canonical counts and valid relationships', async () => {
    assert.deepEqual(await runDisposableSeed(uri, input), counts)
    const data = await records()
    const academics = assertIdentityAndAcademics(data)
    assertLinkedWork(data, academics)
    assertOfficeFixtures(data)
    for (const [model, count] of Object.entries(counts)) assert.equal(data[model].length, count, model)
  })
  const canonical = await fingerprint()

  await t.test('existing route contracts expose only the appropriate role and child data', async () => {
    Object.assign(process.env, {
      DOTENV_CONFIG_PATH: devNull, dotenv_config_path: devNull, MONGODB_URI: '',
      NODE_ENV: 'test', JWT_SECRET: 'synthetic-seed-verification-key-for-loopback-only',
      PORTAL: 'http://localhost:5173', SITE: 'http://localhost:3000',
      RAZORPAY_KEY_ID: '', RAZORPAY_KEY_SECRET: '', RAZORPAY_WEBHOOK_SECRET: '', OPENAI_API_KEY: '', CLOUDINARY_URL: '',
    })
    const { app } = await import('../src/app.js')
    async function login(role) {
      const response = await request(app).post('/api/v1/auth/login').send({
        email: role + '@school.test', password,
      }).expect(200)
      assert.equal(response.body.data.user.role, role.replace(/\d+$/, ''))
      return response.body.data.accessToken
    }
    const read = (token, path, status = 200) => request(app).get('/api/v1' + path)
      .set('Authorization', 'Bearer ' + token).expect(status)

    const admin = await login('admin')
    const teacher = await login('teacher')
    const otherTeacher = await login('teacher2')
    const student = await login('student')
    const parent = await login('parent')
    const dashboard = (await read(admin, '/admin/dashboard')).body.data
    assert.deepEqual([dashboard.students, dashboard.pending, dashboard.unpaid], [120, 3, 27])
    assert.ok(dashboard.recent.length > 0)
    const teaching = (await read(teacher, '/teacher/dashboard')).body.data
    assert.deepEqual([teaching.allocations, teaching.assignments, teaching.pendingLeaves], [2, 2, 1])
    const classes = (await read(teacher, '/teacher/classes')).body.data
    assert.equal(classes.length, 2)
    const [{ sectionId, subjectId }] = classes
    const roster = `/teacher/classes/${sectionId.classId}/students?sectionId=${sectionId._id}&subjectId=${subjectId._id}`
    assert.equal((await read(teacher, roster)).body.data.length, 10)
    await read(otherTeacher, roster, 403)
    await read(student, '/admin/dashboard', 403)
    const studentDashboard = (await read(student, '/student/dashboard')).body.data
    assert.equal(studentDashboard.name, 'student')
    assert.ok(studentDashboard.latestResult && studentDashboard.assignments > 0)
    const children = (await read(parent, '/parent/children')).body.data
    assert.deepEqual(children.map((link) => link.studentId.name).sort(), ['student', 'student2'])
    const child = children.find((link) => link.studentId.name === 'student').studentId
    const parentDashboard = (await read(parent, `/parent/children/${child._id}/dashboard`)).body.data
    assert.equal(parentDashboard.duePaise, 350000)
    const unlinked = await mongoose.model('User').findOne({ email: 'student4@school.test' })
    await read(parent, `/parent/children/${unlinked.id}/dashboard`, 403)
  })

  await t.test('nonempty seed and an injected reset failure both preserve the entire database', async () => {
    const user = mongoose.model('User')
    await user.updateOne({ email: 'student@school.test' }, { name: 'Edited synthetic student' })
    await mongoose.model('Enquiry').create({ name: 'Extra example', email: 'extra@school.test', message: 'After seeding' })
    const before = await fingerprint()
    await assert.rejects(runDisposableSeed(uri, input), /requires empty data collections/)
    assert.equal(await fingerprint(), before)
    for (const demo of [false, true]) {
      if (demo) await grant()
      const authorized = await control.findOne(targetFilter)
      await assert.rejects(runDisposableSeed(uri, {
        ...input, reset: true, demo,
        afterFixtureBatch(name) { if (name === 'Enrollment') throw new Error('Injected seed verification fault') },
      }), /Injected seed verification fault/)
      assert.equal(await fingerprint(), before)
      assert.deepEqual(await control.findOne(targetFilter), authorized)
    }
  })

  await t.test('demo reset requires current operator maintenance and both policies refuse foreign collections', async () => {
    const before = await fingerprint()
    await control.updateOne(targetFilter, { $unset: { maintenance: '' } })
    await assert.rejects(runDisposableSeed(uri, { ...input, reset: true, demo: true }), /exclusive maintenance grant/)
    await grant('different-operator')
    await assert.rejects(runDisposableSeed(uri, { ...input, reset: true, demo: true }), /exclusive maintenance grant/)
    await grant('schoolhub_test_seed', new Date(Date.now() - 60_000))
    await assert.rejects(runDisposableSeed(uri, { ...input, reset: true, demo: true }), /exclusive maintenance grant/)
    await grant()
    const unrelated = db.collection('unrelated_fixture')
    await unrelated.insertOne({ synthetic: true })
    await assert.rejects(runDisposableSeed(uri, { ...input, reset: true }), /outside the model registry/)
    await assert.rejects(runDisposableSeed(uri, { ...input, reset: true, demo: true }), /outside the model registry/)
    assert.equal(await unrelated.countDocuments(), 1)
    assert.equal(await fingerprint(), before)
    await unrelated.drop()
    await control.updateOne(targetFilter, { $unset: { maintenance: '' } })
  })

  await t.test('private reset needs no grant and demo reset consumes its grant while both restore the canonical graph', async () => {
    for (const demo of [false, true]) {
      if (demo) await grant()
      assert.deepEqual(await runDisposableSeed(uri, { ...input, reset: true, demo }), counts)
      assert.equal((await control.findOne(targetFilter)).maintenance, undefined)
      assert.equal(await fingerprint(), canonical)
      assert.equal(await mongoose.model('Login').countDocuments(), 0)
    }
  })
})
