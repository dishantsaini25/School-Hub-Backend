import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { devNull } from 'node:os'
import test from 'node:test'
import jwt from 'jsonwebtoken'
import mongoose from 'mongoose'
import request from 'supertest'
import { startReplica } from './replica.js'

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
const { connect, transaction } = await import('../src/config/database.js')
const { env } = await import('../src/config/env.js')
const { User } = await import('../src/models/user.model.js')
const { Login } = await import('../src/models/login.model.js')
const { ParentLink } = await import('../src/models/parentLink.model.js')
const { Audit } = await import('../src/models/audit.model.js')
const { Assignment } = await import('../src/models/assignment.model.js')
const { Resource } = await import('../src/models/resource.model.js')
const { Submission } = await import('../src/models/submission.model.js')
const { AcademicSession } = await import('../src/models/academicSession.model.js')
const { Allocation } = await import('../src/models/allocation.model.js')
const { Attendance, states } = await import('../src/models/attendance.model.js')
const { Class } = await import('../src/models/class.model.js')
const { Enrollment } = await import('../src/models/enrollment.model.js')
const { Exam } = await import('../src/models/exam.model.js')
const { Mark } = await import('../src/models/mark.model.js')
const { Section } = await import('../src/models/section.model.js')
const { Subject } = await import('../src/models/subject.model.js')
const { Timetable } = await import('../src/models/timetable.model.js')
const { LeaveRequest } = await import('../src/models/leaveRequest.model.js')
const { FeeStructure } = await import('../src/models/feeStructure.model.js')
const { Application } = await import('../src/models/application.model.js')
const { reads } = await import('../src/contracts/student.contract.js')
const { allowed, seat } = await import('../src/services/academicScope.service.js')
const { parentView, view } = await import('../src/services/academicView.service.js')

const api = request(app)
let sequence = 0

async function clearDatabase() {
  for (const Model of Object.values(mongoose.models)) await Model.deleteMany({})
}

async function account(role, name = role) {
  sequence += 1
  const user = await User.create({
    name,
    email: `${role}-${sequence}@school.test`,
    role,
    passwordHash: 'test-password-hash',
  })
  const login = await Login.create({
    userId: user.id,
    tokenHash: randomBytes(32).toString('hex'),
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  })
  const token = jwt.sign(
    { sub: user.id, sid: login.id },
    env.JWT_SECRET,
    { algorithm: 'HS256', expiresIn: '15m' },
  )
  return { user, token }
}

async function fixture({ capacity = 10, extraSection = false } = {}) {
  const [admin, classTeacher, mathTeacher, otherTeacher, student, sibling, parent] =
    await Promise.all([
      account('admin'),
      account('teacher', 'Class teacher'),
      account('teacher', 'Math teacher'),
      account('teacher', 'Other teacher'),
      account('student', 'Student One'),
      account('student', 'Student Two'),
      account('parent'),
    ])
  const session = await AcademicSession.create({
    name: '2026-27',
    startDate: '2026-04-01',
    endDate: '2027-03-31',
    isCurrent: true,
  })
  const classA = await Class.create({ name: 'Grade 7' })
  const classB = await Class.create({ name: 'Grade 8' })
  const section = await Section.create({
    sessionId: session.id,
    classId: classA.id,
    name: 'A',
    capacity,
    classTeacherId: classTeacher.user.id,
  })
  const secondSection = extraSection
    ? await Section.create({
        sessionId: session.id,
        classId: classA.id,
        name: 'B',
        capacity,
        classTeacherId: classTeacher.user.id,
      })
    : undefined
  const math = await Subject.create({
    classId: classA.id,
    name: 'Mathematics',
    code: 'MATH',
  })
  const science = await Subject.create({
    classId: classA.id,
    name: 'Science',
    code: 'SCI',
  })
  const wrongClassSubject = await Subject.create({
    classId: classB.id,
    name: 'Other grade subject',
    code: 'OTHER',
  })
  await Allocation.create({
    teacherId: mathTeacher.user.id,
    sectionId: section.id,
    subjectId: math.id,
  })
  if (secondSection) {
    await Allocation.create({
      teacherId: mathTeacher.user.id,
      sectionId: secondSection.id,
      subjectId: science.id,
    })
    await Allocation.create({
      teacherId: otherTeacher.user.id,
      sectionId: section.id,
      subjectId: math.id,
    })
  }
  await ParentLink.create({
    parentId: parent.user.id,
    studentId: student.user.id,
    relation: 'guardian',
  })
  return {
    admin,
    classTeacher,
    mathTeacher,
    otherTeacher,
    student,
    sibling,
    parent,
    session,
    classA,
    section,
    secondSection,
    math,
    science,
    wrongClassSubject,
  }
}

function enrollmentBody(f, student = f.student, rollNo = 'A-01') {
  return {
    studentId: student.user.id,
    sessionId: f.session.id,
    sectionId: f.section.id,
    rollNo,
  }
}

function enroll(f, student, rollNo) {
  return api
    .post('/api/v1/admin/enrollments')
    .auth(f.admin.token, { type: 'bearer' })
    .send(enrollmentBody(f, student, rollNo))
}

test('V4 academic models and shared workflow integration', { timeout: 120000 }, async (t) => {
  const uri = await startReplica(t)
  if (!uri) return
  assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/schoolhub_test\?replicaSet=test$/)
  env.MONGODB_URI = uri
  await connect()
  assert.equal(User.db.name, 'schoolhub_test')

  const adminRequest = (method, path, f) => api[method]('/api/v1/admin/' + path)
    .auth(f.admin.token, { type: 'bearer' })

  await t.test('master discovery keeps selectors active and applies literal prefixes, exact IDs and stable paging', async () => {
    await clearDatabase()
    const f = await fixture()
    const archived = await Class.create({ name: 'Grade.[1]', archived: true })
    const get = (query) => adminRequest('get', 'classes', f).query(query)
    assert.equal((await get({}).expect(200)).body.pagination.total, 2)
    const found = await get({ status: 'all', q: 'grADE.[', sort: 'nameAsc', page: 1, limit: 1 }).expect(200)
    assert.deepEqual(found.body.data.map(({ _id }) => _id), [archived.id])
    assert.equal(found.body.pagination.total, 1)
    assert.deepEqual((await get({ status: 'archived', id: archived.id }).expect(200)).body.data.map(({ _id }) => _id), [archived.id])
    for (const query of [{ id: 'bad' }, { status: 'unknown' }, { limit: 101 }, { sort: 'password' }, { extra: 1 }])
      await get(query).expect(400)
    await api.get('/api/v1/admin/classes').auth(f.student.token, { type: 'bearer' }).expect(403)
  })

  await t.test('master restoration preserves identity, requires dependencies and never elects a current session', async () => {
    await clearDatabase()
    const f = await fixture()
    const previous = await AcademicSession.create({
      name: 'Earlier', isCurrent: true, archived: true, startDate: '2024-01-01', endDate: '2024-12-31',
    })
    const klass = await Class.create({ name: 'Archived', archived: true })
    const section = await Section.create({
      name: 'Archived', sessionId: f.session.id, classId: klass.id,
      classTeacherId: f.classTeacher.user.id, capacity: 5, archived: true,
    })
    const subject = await Subject.create({ name: 'Archived', code: 'AAC', classId: klass.id, archived: true })
    const restore = (path, body = { reason: 'Restore record' }) => adminRequest('post', path + '/restore', f).send(body)
    await restore('sections/' + section.id).expect(409)
    await restore('subjects/' + subject.id).expect(409)
    await restore('classes/' + klass.id).expect(200)
    await restore('classes/' + klass.id).expect(409)
    await restore('classes/000000000000000000000001').expect(404)
    assert.equal((await Section.findById(section.id)).archived, true)
    await restore('sections/' + section.id).expect(400)
    await restore('sections/' + section.id, { reason: 'Test', confirmedClassTeacherId: f.mathTeacher.user.id }).expect(409)
    await User.updateOne({ _id: f.classTeacher.user.id }, { archived: true })
    const confirmation = { reason: 'Restore section', confirmedClassTeacherId: f.classTeacher.user.id }
    await restore('sections/' + section.id, confirmation).expect(409)
    await User.updateOne({ _id: f.classTeacher.user.id }, { archived: false })
    const restored = (await restore('sections/' + section.id, confirmation).expect(200)).body.data
    assert.equal(restored._id, section.id)
    assert.equal(restored.archived, false)
    await restore('subjects/' + subject.id).expect(200)
    assert.equal((await restore('sessions/' + previous.id).expect(200)).body.data.isCurrent, false)
    assert.equal(await Audit.countDocuments({ action: /\/restore$/ }), 4)
  })

  await t.test('master restore rejects replacement conflicts and rolls back when its audit fails', async (st) => {
    await clearDatabase()
    const f = await fixture()
    const klass = await Class.create({ name: f.classA.name, archived: true, archiveReason: 'Old record' })
    const restore = () => adminRequest('post', `classes/${klass.id}/restore`, f).send({ reason: 'Restore class' })
    await restore().expect(409)
    assert.equal(await Audit.countDocuments({ target: klass.id }), 0)
    await Class.updateOne({ _id: f.classA.id }, { archived: true })
    const create = Audit.create
    st.mock.method(Audit, 'create', async function (data, ...args) {
      if (data.target === klass.id) throw new Error('Synthetic audit failure')
      return create.call(this, data, ...args)
    }, { times: 1 })
    await restore().expect(500)
    assert.equal((await Class.findById(klass.id)).archiveReason, 'Old record')
    await restore().expect(200)
  })

  for (const archiveFirst of [true, false]) {
    await t.test(`master archive and fee creation serialize when ${archiveFirst ? 'archive' : 'reference'} commits first`, async (st) => {
      await clearDatabase()
      const f = await fixture()
      const klass = await Class.create({ name: 'Fees only' })
      const archive = () => adminRequest('delete', 'classes/' + klass.id, f).send({ reason: 'Close class' })
      const createFee = () => adminRequest('post', 'fee-structures', f)
        .send({ classId: klass.id, sessionId: f.session.id, head: 'Tuition', amountPaise: 100 })
      if (archiveFirst) {
        const guard = Class.findOneAndUpdate
        st.mock.method(Class, 'findOneAndUpdate', async function (...args) {
          await archive().expect(200)
          return guard.apply(this, args)
        }, { times: 1 })
        await createFee().expect(404)
      } else {
        const save = Class.prototype.save
        st.mock.method(Class.prototype, 'save', async function (...args) {
          await createFee().expect(201)
          return save.apply(this, args)
        }, { times: 1 })
        await archive().expect(409)
      }
      assert.equal(await FeeStructure.countDocuments({ classId: klass.id }), archiveFirst ? 0 : 1)
      assert.equal((await Class.findById(klass.id)).archived, archiveFirst)
    })

    for (const operation of ['application', 'section', 'subject', 'section restore']) {
      await t.test(`class archive versus ${operation} when ${archiveFirst ? 'archive' : 'reference'} commits first`, async (st) => {
        await clearDatabase()
        const f = await fixture()
        const klass = await Class.create({ name: 'Reference target' })
        const section = { classId: klass.id, sessionId: f.session.id, name: 'Reference', capacity: 5,
          classTeacherId: f.classTeacher.user.id }
        const archived = operation === 'section restore' && await Section.create({ ...section, archived: true })
        const archive = () => adminRequest('delete', 'classes/' + klass.id, f).send({ reason: 'Close class' })
        const operations = {
          application: () => api.post('/api/v1/public/applications').set({
            'Idempotency-Key': randomBytes(32).toString('hex'),
            'X-Status-Token': randomBytes(32).toString('hex'),
          }).send({
            classId: klass.id, studentName: 'Applicant', guardianName: 'Guardian', email: 'new-applicant@school.test',
          }),
          section: () => adminRequest('post', 'sections', f).send(section),
          subject: () => adminRequest('post', 'subjects', f).send({ classId: klass.id, name: 'Reference', code: 'REF' }),
          'section restore': () => adminRequest('post', `sections/${archived.id}/restore`, f)
            .send({ reason: 'Restore', confirmedClassTeacherId: section.classTeacherId }),
        }
        if (archiveFirst) {
          const update = Class.findOneAndUpdate
          st.mock.method(Class, 'findOneAndUpdate', async function (...args) {
            await archive().expect(200)
            return update.apply(this, args)
          }, { times: 1 })
          await operations[operation]().expect(archived ? 409 : 404)
        } else {
          const save = Class.prototype.save
          st.mock.method(Class.prototype, 'save', async function (...args) {
            await operations[operation]().expect(archived ? 200 : 201)
            return save.apply(this, args)
          }, { times: 1 })
          await archive().expect(409)
        }
        assert.equal((await Class.findById(klass.id)).archived, archiveFirst)
      })
    }
  }

  for (const competing of ['restore', 'replacement']) {
    await t.test(`master restoration loses safely when a competing ${competing} commits first`, async (st) => {
      await clearDatabase()
      const f = await fixture()
      const klass = await Class.create({ name: 'Restore race', archived: true })
      const restore = () => adminRequest('post', `classes/${klass.id}/restore`, f).send({ reason: 'Restore' })
      const save = Class.prototype.save
      st.mock.method(Class.prototype, 'save', async function (...args) {
        if (competing === 'restore') await restore().expect(200)
        else await adminRequest('post', 'classes', f).send({ name: klass.name }).expect(201)
        return save.apply(this, args)
      }, { times: 1 })
      await restore().expect(409)
      assert.equal(await Class.countDocuments({ archived: false, name: klass.name }), 1)
      assert.equal(await Audit.countDocuments({ action: 'POST /admin/classes/:id/restore' }), competing === 'restore' ? 1 : 0)
    })
  }

  await t.test('only open applications prevent class and session archival', async () => {
    await clearDatabase()
    const f = await fixture()
    const session = await AcademicSession.create({
      name: 'Admissions', startDate: '2024-01-01', endDate: '2024-12-31', isCurrent: false,
    })
    const klass = await Class.create({ name: 'Admissions' })
    const application = await Application.create({
      classId: klass.id, sessionId: session.id, status: 'submitted',
      studentName: 'Synthetic Student', guardianName: 'Synthetic Guardian', email: 'fixture@school.test', tokenHash: 'fixture',
    })
    for (const status of ['submitted', 'approved', 'rejected', 'enrolled']) {
      await Application.updateOne({ _id: application.id }, { status })
      const code = ['submitted', 'approved'].includes(status) ? 409 : 200
      await adminRequest('delete', 'classes/' + klass.id, f).send({ reason: 'End cycle' }).expect(code)
      await adminRequest('delete', 'sessions/' + session.id, f).send({ reason: 'End cycle' }).expect(code)
      await Class.updateOne({ _id: klass.id }, { archived: false })
      await AcademicSession.updateOne({ _id: session.id }, { archived: false })
    }
  })

  await t.test('operational lists validate dates and timetables, and filter archived enrollment roll numbers', async () => {
    await clearDatabase()
    const f = await fixture()
    await Enrollment.create({ ...enrollmentBody(f, f.student, 'A.[7]'), archived: true })
    await enroll(f, f.sibling, 'AX').expect(201)
    const result = await adminRequest('get', 'enrollments', f)
      .query({ status: 'all', sessionId: f.session.id, q: 'a.[', sort: 'rollNoAsc' }).expect(200)
    assert.deepEqual(result.body.data.map(({ rollNo }) => rollNo), ['A.[7]'])
    await adminRequest('get', 'exams', f).query({ dateFrom: '2026-11-01', dateTo: '2026-09-01' }).expect(400)
    await adminRequest('get', 'timetables', f).query({ day: 7 }).expect(400)
  })

  for (const archiveFirst of [true, false]) {
    await t.test(`allocation archive versus timetable creation when ${archiveFirst ? 'archive' : 'timetable'} commits first`, async (st) => {
      await clearDatabase()
      const f = await fixture()
      const allocation = await Allocation.findOne({ sectionId: f.section.id, subjectId: f.math.id })
      const archive = () => adminRequest('delete', 'allocations/' + allocation.id, f).send({ reason: 'Remove allocation' })
      const create = () => adminRequest('post', 'timetables', f).send({
        sectionId: f.section.id, subjectId: f.math.id, teacherId: f.mathTeacher.user.id, day: 1, period: 1, room: 'A',
      })
      if (archiveFirst) {
        const lock = Allocation.findOneAndUpdate
        st.mock.method(Allocation, 'findOneAndUpdate', async function (...args) {
          await archive().expect(200)
          return lock.apply(this, args)
        }, { times: 1 })
        await create().expect(403)
      } else {
        const save = Allocation.prototype.save
        st.mock.method(Allocation.prototype, 'save', async function (...args) {
          await create().expect(201)
          return save.apply(this, args)
        }, { times: 1 })
        await archive().expect(409)
      }
      assert.equal(await Timetable.countDocuments({ sectionId: f.section.id }), archiveFirst ? 0 : 1)
    })

    for (const [resource, Parent] of [['sections', Section], ['subjects', Subject]]) {
      await t.test(`${resource} archive versus exam creation when ${archiveFirst ? 'archive' : 'exam'} commits first`, async (st) => {
        await clearDatabase()
        const f = await fixture()
        const section = await Section.create({ name: 'Free section', classId: f.classA.id, sessionId: f.session.id,
          classTeacherId: f.classTeacher.user.id, capacity: 10 })
        const record = resource === 'sections' ? section : f.science
        const archive = () => adminRequest('delete', resource + '/' + record.id, f).send({ reason: 'Archive academic record' })
        const create = () => adminRequest('post', 'exams', f).send({
          sectionId: section.id, subjectId: f.science.id, name: 'Assessment', date: '2026-10-01', maxMarks: 20,
        })
        if (archiveFirst) {
          const lock = Parent.findOneAndUpdate
          st.mock.method(Parent, 'findOneAndUpdate', async function (...args) {
            await archive().expect(200)
            return lock.apply(this, args)
          }, { times: 1 })
          await create().expect(404)
        } else {
          const save = Parent.prototype.save
          st.mock.method(Parent.prototype, 'save', async function (...args) {
            await create().expect(201)
            return save.apply(this, args)
          }, { times: 1 })
          await archive().expect(409)
        }
        assert.equal(await Exam.countDocuments({ sectionId: section.id }), archiveFirst ? 0 : 1)
      })
    }

    await t.test(`enrollment archive versus mark creation when ${archiveFirst ? 'archive' : 'mark'} commits first`, async (st) => {
      await clearDatabase()
      const f = await fixture()
      const row = (await enroll(f, f.student).expect(201)).body.data
      const exam = await Exam.create({ sectionId: f.section.id, subjectId: f.math.id, name: 'Assessment',
        date: '2026-10-01', maxMarks: 20, published: false })
      const archive = () => adminRequest('delete', 'enrollments/' + row._id, f).send({ reason: 'Archive enrollment' })
      const create = () => api.post('/api/v1/teacher/marks/bulk').auth(f.mathTeacher.token, { type: 'bearer' })
        .send({ examId: exam.id, entries: [{ studentId: f.student.user.id, marksObtained: 10, isAbsent: false }] })
      if (archiveFirst) {
        const lock = Enrollment.findOneAndUpdate
        st.mock.method(Enrollment, 'findOneAndUpdate', async function (...args) {
          await archive().expect(200)
          return lock.apply(this, args)
        }, { times: 1 })
        await create().expect(400)
      } else {
        const save = Enrollment.prototype.save
        st.mock.method(Enrollment.prototype, 'save', async function (...args) {
          await create().expect(201)
          return save.apply(this, args)
        }, { times: 1 })
        await archive().expect(409)
      }
      assert.equal(await Mark.countDocuments({ examId: exam.id }), archiveFirst ? 0 : 1)
    })
  }

  await t.test('model contracts, periods, and model registration', async () => {
    assert.deepEqual(states, ['present', 'absent', 'late', 'leave'])
    assert.ok(
      [
        AcademicSession,
        Class,
        Section,
        Subject,
        Enrollment,
        Allocation,
        Attendance,
        Timetable,
        Exam,
        Mark,
      ].every((Model) => Model?.modelName),
    )
    assert.equal(mongoose.model('Assignment'), Assignment)
    assert.equal(mongoose.model('Resource'), Resource)
    assert.equal(mongoose.model('Submission'), Submission)
    assert.equal(mongoose.model('LeaveRequest'), LeaveRequest)
    assert.equal(Attendance.schema.path('enrollmentId'), undefined)
    assert.equal(Attendance.schema.path('isPublished'), undefined)
    assert.equal(Timetable.schema.path('dayOfWeek'), undefined)
    assert.equal(Timetable.schema.path('isPublished'), undefined)
    assert.equal(Exam.schema.path('published').instance, 'Boolean')
    assert.equal(Exam.schema.path('durationMinutes'), undefined)
    assert.equal(Mark.schema.path('marksObtained').instance, 'Number')
    assert.equal(Mark.schema.path('isAbsent').instance, 'Boolean')

    const activeUniqueIndexes = (Model) =>
      Model.schema.indexes().filter(([, options]) => options.unique)
    const activeUniqueKeys = (Model) =>
      activeUniqueIndexes(Model).map(([keys]) => Object.keys(keys).join(' '))
    assert.ok(activeUniqueKeys(Attendance).includes('studentId date period'))
    assert.deepEqual(
      activeUniqueIndexes(Timetable).map(([keys, options]) => ({
        keys: Object.keys(keys),
        unique: options.unique,
        partialFilterExpression: options.partialFilterExpression,
      })),
      [
        {
          keys: ['teacherId', 'sessionId', 'day', 'period'],
          unique: true,
          partialFilterExpression: { archived: false },
        },
        {
          keys: ['sectionId', 'day', 'period'],
          unique: true,
          partialFilterExpression: { archived: false },
        },
      ],
    )
    assert.ok(activeUniqueKeys(Timetable).includes('sectionId day period'))
    assert.ok(activeUniqueKeys(Mark).includes('examId studentId'))
  })

  await t.test('shared reads export has nine string-valued entries', async () => {
    assert.deepEqual(reads, {
      dashboard:
        'name, section, rollNo, attendancePercent, latestResult, assignments',
      attendance: 'days, percentage, records[]',
      timetable: 'Timetable[]',
      exams: 'Exam[]',
      results: 'published paper scores, percentage, grade[]',
      teachers: 'Allocation[] with names',
      assignments: 'Assignment[] with submission',
      profile: 'student, enrollment, section',
      resources: 'Resource[]',
    })
    assert.deepEqual(Object.keys(reads), [
      'dashboard',
      'attendance',
      'timetable',
      'exams',
      'results',
      'teachers',
      'assignments',
      'profile',
      'resources',
    ])
    for (const [kind, output] of Object.entries(reads)) {
      assert.equal(
        contract.find(({ method, path }) => method === 'GET' && path === `/student/${kind}`)
          ?.output,
        output,
      )
    }
  })

  await t.test('route inventory exposes CRUD operations and student reads', async () => {
    const resources = [
      'sessions', 'classes', 'sections', 'subjects',
      'enrollments', 'allocations', 'timetables', 'exams',
    ]
    const adminPaths = resources.map((resource) => '/admin/' + resource)
    const adminRoutes = contract.filter(({ method, path }) =>
      ['GET', 'POST', 'PATCH', 'DELETE'].includes(method) &&
      adminPaths.some((base) =>
        path === base || path === base + '/:id',
      ),
    )
    assert.deepEqual(
      adminRoutes.map(({ method, path }) => `${method} ${path}`).sort(),
      adminPaths.flatMap((path) => [
        `GET ${path}`,
        `GET ${path}/:id`,
        `POST ${path}`,
        `PATCH ${path}/:id`,
        `DELETE ${path}/:id`,
      ]).sort(),
    )
    assert.ok(adminRoutes.every(({ access }) => access === 'admin'))
    const reads = [
      'dashboard',
      'attendance',
      'results',
      'assignments',
      'profile',
      'teachers',
      'timetable',
      'exams',
      'resources',
    ]
    const studentRoutes = contract.filter(
      ({ method, path }) => method === 'GET' && path.startsWith('/student/'),
    )
    assert.deepEqual(
      studentRoutes.map(({ method, path }) => `${method} ${path}`).sort(),
      [...reads.map((kind) => `GET /student/${kind}`), 'GET /student/academic-sessions', 'GET /student/leaves'].sort(),
    )
    assert.ok(studentRoutes.every(({ access }) => access === 'student'))
  })

  await t.test('enrollment creation, duplicate guards, and roll number uniqueness', async () => {
    await clearDatabase()
    const f = await fixture()
    await enroll(f, f.student, 'A-01').expect(201)
    assert.equal(await Enrollment.countDocuments({ archived: false }), 1)
    await enroll(f, f.student, 'A-02').expect(409)
    await enroll(f, f.sibling, 'A-01').expect(409)
    assert.equal(await Enrollment.countDocuments({ archived: false }), 1)
  })

  await t.test('seat validates student identity and permits editing the current enrollment', async () => {
    await clearDatabase()
    const f = await fixture({ capacity: 1 })
    const wrongRole = new Enrollment({
      studentId: f.mathTeacher.user.id,
      sessionId: f.session.id,
      sectionId: f.section.id,
      rollNo: 'A-01',
    })
    await assert.rejects(transaction(() => seat(wrongRole)), (error) => error.http === 400)
    await enroll(f, f.mathTeacher, 'A-01').expect(400)
    const unknownStudent = new Enrollment({
      studentId: new mongoose.Types.ObjectId(),
      sessionId: f.session.id,
      sectionId: f.section.id,
      rollNo: 'A-01',
    })
    await assert.rejects(
      transaction(() => seat(unknownStudent)),
      (error) => error.http === 400,
    )

    await User.updateOne({ _id: f.student.user.id }, { $set: { archived: true } })
    const inactiveStudent = new Enrollment({
      studentId: f.student.user.id,
      sessionId: f.session.id,
      sectionId: f.section.id,
      rollNo: 'A-01',
    })
    await assert.rejects(
      transaction(() => seat(inactiveStudent)),
      (error) => error.http === 400,
    )
    await User.updateOne({ _id: f.student.user.id }, { $set: { archived: false } })

    const otherSession = await AcademicSession.create({
      name: '2027-28',
      startDate: '2027-04-01',
      endDate: '2028-03-31',
      isCurrent: false,
    })
    const otherSection = await Section.create({
      sessionId: otherSession.id,
      classId: f.classA.id,
      name: 'B',
      capacity: 1,
      classTeacherId: f.classTeacher.user.id,
    })
    const mismatch = new Enrollment({
      studentId: f.student.user.id,
      sessionId: f.session.id,
      sectionId: otherSection.id,
      rollNo: 'A-01',
    })
    await assert.rejects(transaction(() => seat(mismatch)), (error) => error.http === 400)
    const missingSection = new Enrollment({
      studentId: f.student.user.id,
      sessionId: f.session.id,
      sectionId: new mongoose.Types.ObjectId(),
      rollNo: 'A-01',
    })
    await assert.rejects(
      transaction(() => seat(missingSection)),
      (error) => error.http === 404,
    )

    await enroll(f, f.student, 'A-01').expect(201)
    const enrollment = await Enrollment.findOne({ studentId: f.student.user.id })
    await api
      .patch(`/api/v1/admin/enrollments/${enrollment.id}`)
      .auth(f.admin.token, { type: 'bearer' })
      .send({ rollNo: 'A-02' })
      .expect(200)
    assert.equal(
      await Enrollment.countDocuments({ sectionId: f.section.id, archived: false }),
      1,
    )
  })

  await t.test('concurrent enrollment requests serialize the last seat', async () => {
    await clearDatabase()
    const f = await fixture({ capacity: 1 })
    const responses = await Promise.all([
      enroll(f, f.student, 'A-01'),
      enroll(f, f.sibling, 'A-02'),
    ])
    assert.deepEqual(
      responses.map((response) => response.status).sort(),
      [201, 409],
    )
    assert.equal(await Enrollment.countDocuments({ sectionId: f.section.id }), 1)
  })

  await t.test('pending Students can compete for the last seat without gaining interactive access', async () => {
    await clearDatabase()
    const f = await fixture({ capacity: 1 })
    const candidates = [f.student, f.sibling]
    await User.updateMany({ _id: { $in: candidates.map(({ user }) => user.id) } }, {
      $set: { activationState: 'pending' }, $unset: { passwordHash: 1 },
    })
    const other = await User.create({
      name: 'Archived invitee', email: 'archived-invitee@school.test', role: 'student',
      activationState: 'pending', archived: true,
    })
    await enroll(f, { user: other }, 'A-03').expect(400)
    await enroll(f, f.mathTeacher, 'A-04').expect(400)
    await Class.updateOne({ _id: f.classA.id }, { archived: true })
    await enroll(f, f.student, 'A-01').expect(404)
    await Class.updateOne({ _id: f.classA.id }, { archived: false })

    const responses = await Promise.all(candidates.map((candidate, index) => enroll(f, candidate, `A-0${index + 1}`)))
    assert.deepEqual(responses.map(({ status }) => status).sort(), [201, 409])
    assert.equal(await Enrollment.countDocuments({ sectionId: f.section.id, archived: false }), 1)
    const winner = candidates[responses.findIndex(({ status }) => status === 201)]
    const row = await Enrollment.findOne({ studentId: winner.user.id, sessionId: f.session.id })
    assert.equal(String(row.sectionId), f.section.id)
    const committed = await User.findById(winner.user.id).select('+passwordHash')
    assert.equal(committed.activationState, 'pending')
    assert.equal(committed.passwordHash, undefined)
    const duplicate = await enroll(f, winner, 'A-05').expect(409)
    assert.match(duplicate.body.message, /already enrolled/i)
    await api.post('/api/v1/auth/login')
      .send({ email: winner.user.email, password: 'Synthetic-only-123!' }).expect(401)
    await api.get('/api/v1/student/attendance').auth(winner.token, { type: 'bearer' }).expect(401)
  })

  await t.test('failed enrollment audit rolls back the seat reservation and enrollment', async (t) => {
    await clearDatabase()
    const f = await fixture({ capacity: 1 })
    const sectionVersion = (await Section.findById(f.section.id)).__v
    t.mock.method(Audit, 'create', async () => {
      throw Object.assign(new Error('Audit unavailable'), { http: 409 })
    })
    await enroll(f, f.student, 'A-01').expect(409)
    assert.equal(await Enrollment.countDocuments({ sectionId: f.section.id }), 0)
    assert.equal((await Section.findById(f.section.id)).__v, sectionVersion)
    assert.equal((await User.findById(f.student.user.id)).__v, f.student.user.__v)
  })

  await t.test('seat can guard a new student inserted within the same transaction', async () => {
    await clearDatabase()
    const f = await fixture()
    const enrollment = await transaction(async () => {
      const student = await User.create({
        name: 'New admission', email: 'new-admission@school.test',
        role: 'student', passwordHash: 'test-password-hash',
      })
      const row = new Enrollment({
        studentId: student.id, sessionId: f.session.id, sectionId: f.section.id, rollNo: 'AB1',
      })
      await seat(row)
      return row.save()
    })
    assert.equal(await Enrollment.countDocuments({ _id: enrollment.id }), 1)
    assert.equal((await User.findById(enrollment.studentId)).__v, 1)
  })

  const academicReferenceCases = [
    {
      name: 'enrollment creation',
      Model: Enrollment,
      key: 'studentId',
      denied: 400,
      target: (f) => f.sibling.user,
      request: (f) => enroll(f, f.sibling, 'AB1'),
    },
    {
      name: 'section creation',
      Model: Section,
      key: 'classTeacherId',
      denied: 404,
      target: (f) => f.otherTeacher.user,
      request: (f) => api.post('/api/v1/admin/sections').auth(f.admin.token, { type: 'bearer' })
        .send({ name: 'B', capacity: 8, sessionId: f.session.id, classId: f.classA.id, classTeacherId: f.otherTeacher.user.id }),
    },
    {
      name: 'section reassignment',
      Model: Section,
      key: 'classTeacherId',
      denied: 404,
      target: (f) => f.otherTeacher.user,
      existing: (f) => f.section,
      request: (f) => api.patch('/api/v1/admin/sections/' + f.section.id).auth(f.admin.token, { type: 'bearer' })
        .send({ classTeacherId: f.otherTeacher.user.id }),
    },
    {
      name: 'allocation creation',
      Model: Allocation,
      key: 'teacherId',
      denied: 404,
      target: (f) => f.otherTeacher.user,
      request: (f) => api.post('/api/v1/admin/allocations').auth(f.admin.token, { type: 'bearer' })
        .send({ sectionId: f.section.id, subjectId: f.science.id, teacherId: f.otherTeacher.user.id }),
    },
    {
      name: 'allocation reassignment',
      Model: Allocation,
      key: 'teacherId',
      denied: 404,
      target: (f) => f.otherTeacher.user,
      existing: (f) => Allocation.findOne({ teacherId: f.mathTeacher.user.id, sectionId: f.section.id }),
      request: (f, row) => api.patch('/api/v1/admin/allocations/' + row.id).auth(f.admin.token, { type: 'bearer' })
        .send({ teacherId: f.otherTeacher.user.id }),
    },
  ]
  for (const scenario of academicReferenceCases) {
    for (const archiveFirst of [true, false]) {
      await t.test(`${scenario.name} and archive serialize when ${archiveFirst ? 'archive' : 'reference'} commits first`, async (t) => {
        await clearDatabase()
        const f = await fixture()
        const { Model, key } = scenario
        const target = scenario.target(f)
        const previous = await scenario.existing?.(f)
        const reference = () => scenario.request(f, previous)
        const archive = () => api.delete('/api/v1/admin/users/' + target.id)
          .auth(f.admin.token, { type: 'bearer' }).send({ reason: 'Account reference race' })
        const references = () => Model.countDocuments({ [key]: target.id, archived: false })
        if (archiveFirst) {
          const update = User.updateOne
          let attempts = 0
          t.mock.method(User, 'updateOne', async function (filter, ...args) {
            if (String(filter._id) === target.id && ++attempts === 1) {
              assert.ok(await User.exists(filter))
              await archive().expect(200)
            }
            return update.call(this, filter, ...args)
          })
          await reference().expect(scenario.denied)
          assert.equal(attempts, 2)
          assert.equal(await references(), 0)
          assert.equal((await User.findById(target.id)).archived, true)
          if (previous) assert.equal(String((await Model.findById(previous.id))[key]), String(previous[key]))
        } else {
          const save = User.prototype.save
          let written
          t.mock.method(User.prototype, 'save', async function (...args) {
            if (this.id === target.id && this.archived && !written) {
              written = await reference().expect(previous ? 200 : 201)
            }
            return save.apply(this, args)
          })
          const result = await archive().expect(409)
          assert.ok(written)
          assert.equal(result.body.message, 'Remove active links first')
          assert.equal(await references(), 1)
          const stored = await User.findById(target.id)
          assert.equal(stored.archived, false)
          assert.equal(stored.__v, target.__v + 1)
          assert.deepEqual(stored.updatedAt, target.updatedAt)
        }
      })
    }
  }

  await t.test('capacity cannot be lowered below active enrollments', async () => {
    await clearDatabase()
    const f = await fixture({ capacity: 2 })
    await enroll(f, f.student, 'A-01').expect(201)
    await enroll(f, f.sibling, 'A-02').expect(201)
    await api
      .patch(`/api/v1/admin/sections/${f.section.id}`)
      .auth(f.admin.token, { type: 'bearer' })
      .send({ capacity: 3 })
      .expect(200)
    assert.equal((await Section.findById(f.section.id)).capacity, 3)
    await api
      .patch(`/api/v1/admin/sections/${f.section.id}`)
      .auth(f.admin.token, { type: 'bearer' })
      .send({ capacity: 1 })
      .expect(409)
    assert.equal((await Section.findById(f.section.id)).capacity, 3)
  })

  await t.test('capacity updates serialize with concurrent enrollment', async () => {
    await clearDatabase()
    const f = await fixture({ capacity: 2 })
    await enroll(f, f.student, 'A-01').expect(201)
    // Either request can win the race, but the committed capacity must still cover every enrollment.
    const [capacityResponse, enrollmentResponse] = await Promise.all([
      api
        .patch(`/api/v1/admin/sections/${f.section.id}`)
        .auth(f.admin.token, { type: 'bearer' })
        .send({ capacity: 1 }),
      enroll(f, f.sibling, 'A-02'),
    ])
    assert.ok(
      (capacityResponse.status === 200 && enrollmentResponse.status === 409) ||
        (capacityResponse.status === 409 && enrollmentResponse.status === 201),
    )
    const section = await Section.findById(f.section.id)
    const enrollmentCount = await Enrollment.countDocuments({
      sectionId: f.section.id,
      archived: false,
    })
    assert.ok(enrollmentCount <= section.capacity)
  })

  await t.test('enrollment retries a transient seat-lock transaction failure', async (t) => {
    await clearDatabase()
    const f = await fixture({ capacity: 1 })
    const update = Section.updateOne
    let attempts = 0
    t.mock.method(Section, 'updateOne', function (...args) {
      attempts += 1
      if (attempts === 1) {
        const error = new mongoose.mongo.MongoServerError({ message: 'retry' })
        error.addErrorLabel('TransientTransactionError')
        throw error
      }
      return update.apply(this, args)
    })
    await enroll(f, f.student, 'A-01').expect(201)
    assert.equal(attempts, 2)
    assert.equal(await Enrollment.countDocuments({ sectionId: f.section.id }), 1)
  })

  await t.test('teacher and section timetable slots are unique and class scope is validated', async () => {
    await clearDatabase()
    const f = await fixture({ extraSection: true })
    const path = '/api/v1/admin/timetables'
    const createTimetable = (payload) =>
      api.post(path).auth(f.admin.token, { type: 'bearer' }).send(payload)
    await createTimetable({
      sectionId: f.section.id,
      subjectId: f.math.id,
      teacherId: f.mathTeacher.user.id,
      day: 1,
      period: 1,
      room: 'R1',
    }).expect(201)
    const allocation = await Allocation.findOne({
      teacherId: f.mathTeacher.user.id,
      sectionId: f.section.id,
      subjectId: f.math.id,
    })
    await api
      .patch(`/api/v1/admin/allocations/${allocation.id}`)
      .auth(f.admin.token, { type: 'bearer' })
      .send({ teacherId: f.classTeacher.user.id })
      .expect(409)
    await api
      .patch(`/api/v1/admin/allocations/${allocation.id}`)
      .auth(f.admin.token, { type: 'bearer' })
      .send({ sectionId: f.secondSection.id })
      .expect(400)
    await createTimetable({
      sectionId: f.secondSection.id,
      subjectId: f.science.id,
      teacherId: f.mathTeacher.user.id,
      day: 1,
      period: 1,
      room: 'R2',
    }).expect(409)
    await createTimetable({
      sectionId: f.section.id,
      subjectId: f.math.id,
      teacherId: f.otherTeacher.user.id,
      day: 1,
      period: 1,
      room: 'R3',
    }).expect(409)
    await createTimetable({
      sectionId: f.section.id,
      subjectId: f.wrongClassSubject.id,
      teacherId: f.mathTeacher.user.id,
      day: 2,
      period: 1,
      room: 'R4',
    }).expect(400)
    await createTimetable({
      sectionId: f.section.id,
      subjectId: f.science.id,
      teacherId: f.otherTeacher.user.id,
      day: 2,
      period: 1,
      room: 'R5',
    }).expect(403)
    await createTimetable({
      sectionId: f.section.id,
      subjectId: f.math.id,
      teacherId: f.mathTeacher.user.id,
      day: 7,
      period: 9,
      room: 'R6',
    }).expect(400)
    await createTimetable({
      sectionId: f.section.id,
      subjectId: f.math.id,
      teacherId: f.mathTeacher.user.id,
      day: 3,
      period: 1,
      room: 'R7',
      sessionId: f.session.id,
    }).expect(400)
    const previousSession = await AcademicSession.create({
      name: '2025-26',
      startDate: '2025-04-01',
      endDate: '2026-03-31',
      isCurrent: false,
    })
    const previousSection = await Section.create({
      sessionId: previousSession.id,
      classId: f.classA.id,
      name: 'Previous',
      capacity: 10,
      classTeacherId: f.classTeacher.user.id,
    })
    await Allocation.create({
      teacherId: f.mathTeacher.user.id,
      sectionId: previousSection.id,
      subjectId: f.math.id,
    })
    await createTimetable({
      sectionId: previousSection.id,
      subjectId: f.math.id,
      teacherId: f.mathTeacher.user.id,
      day: 3,
      period: 1,
      room: 'R8',
    }).expect(409)
  })

  await t.test('allocation patches may change teacher but preserve academic scope', async () => {
    await clearDatabase()
    const f = await fixture()
    const allocation = await Allocation.findOne({
      teacherId: f.mathTeacher.user.id,
      sectionId: f.section.id,
      subjectId: f.math.id,
    })
    await api
      .patch(`/api/v1/admin/allocations/${allocation.id}`)
      .auth(f.admin.token, { type: 'bearer' })
      .send({ teacherId: f.otherTeacher.user.id })
      .expect(200)
    const updated = await Allocation.findById(allocation.id)
    assert.equal(updated.teacherId.toString(), f.otherTeacher.user.id)
    assert.equal(updated.sectionId.toString(), f.section.id)
    assert.equal(updated.subjectId.toString(), f.math.id)
  })

  await t.test('allocation guard checks timetable by section and subject', async () => {
    await clearDatabase()
    const f = await fixture({ extraSection: true })
    await api
      .post('/api/v1/admin/timetables')
      .auth(f.admin.token, { type: 'bearer' })
      .send({
        sectionId: f.section.id,
        subjectId: f.math.id,
        teacherId: f.otherTeacher.user.id,
        day: 1,
        period: 1,
        room: 'R1',
      })
      .expect(201)
    const allocation = await Allocation.findOne({
      teacherId: f.mathTeacher.user.id,
      sectionId: f.section.id,
      subjectId: f.math.id,
    })
    const response = await api
      .patch(`/api/v1/admin/allocations/${allocation.id}`)
      .auth(f.admin.token, { type: 'bearer' })
      .send({ teacherId: f.classTeacher.user.id })
      .expect(409)
    assert.equal(
      response.body.message,
      'Allocation with timetable entries cannot be modified',
    )
  })

  await t.test('timetable PATCH permits validated section and subject changes', async () => {
    await clearDatabase()
    const f = await fixture({ extraSection: true })
    await api
      .post('/api/v1/admin/timetables')
      .auth(f.admin.token, { type: 'bearer' })
      .send({
        sectionId: f.section.id,
        subjectId: f.math.id,
        teacherId: f.mathTeacher.user.id,
        day: 1,
        period: 1,
        room: 'R1',
      })
      .expect(201)
    const response = await api
      .post('/api/v1/admin/timetables')
      .auth(f.admin.token, { type: 'bearer' })
      .send({
        sectionId: f.section.id,
        subjectId: f.math.id,
        teacherId: f.mathTeacher.user.id,
        day: 3,
        period: 1,
        room: 'R3',
      })
      .expect(201)
    const patch = (body) =>
      api
        .patch(`/api/v1/admin/timetables/${response.body.data._id}`)
        .auth(f.admin.token, { type: 'bearer' })
        .send(body)
    await patch({
      sectionId: f.secondSection.id,
      subjectId: f.science.id,
      day: 2,
      period: 2,
      room: 'R2',
    }).expect(200)
    const updated = await Timetable.findById(response.body.data._id)
    assert.equal(updated.sectionId.toString(), f.secondSection.id)
    assert.equal(updated.subjectId.toString(), f.science.id)
    assert.equal(updated.sessionId.toString(), f.session.id)
    await patch({ sectionId: f.section.id }).expect(403)
    await patch({ subjectId: f.wrongClassSubject.id }).expect(400)
    await patch({
      sectionId: f.section.id,
      subjectId: f.math.id,
      day: 1,
      period: 1,
    }).expect(409)
    await patch({ sessionId: f.session.id }).expect(400)
  })

  await t.test('exam PATCH permits validated section and subject changes', async () => {
    await clearDatabase()
    const f = await fixture({ extraSection: true })
    const response = await api
      .post('/api/v1/admin/exams')
      .auth(f.admin.token, { type: 'bearer' })
      .send({
        sectionId: f.section.id,
        subjectId: f.math.id,
        name: 'Final',
        date: '2026-12-20',
        maxMarks: 100,
      })
      .expect(201)
    const path = `/api/v1/admin/exams/${response.body.data._id}`
    const patch = (body) =>
      api.patch(path).auth(f.admin.token, { type: 'bearer' }).send(body)
    await patch({
      sectionId: f.secondSection.id,
      subjectId: f.science.id,
    }).expect(200)
    const updated = await Exam.findById(response.body.data._id)
    assert.equal(updated.sectionId.toString(), f.secondSection.id)
    assert.equal(updated.subjectId.toString(), f.science.id)
    await patch({ subjectId: f.wrongClassSubject.id }).expect(400)
    await patch({ published: true }).expect(400)
    await patch({ publishedBy: f.admin.user.id }).expect(400)
  })

  await t.test('authorization separates daily attendance from exact subject allocations', async () => {
    await clearDatabase()
    const f = await fixture()
    const classTeacherSection = await allowed(
      f.classTeacher.user.id,
      f.section.id,
    )
    assert.ok(classTeacherSection instanceof Section)
    assert.equal(classTeacherSection.id, f.section.id)
    assert.equal(
      (await allowed(f.mathTeacher.user.id, f.section.id, f.math.id)).id,
      f.section.id,
    )
    await assert.rejects(
      allowed(f.mathTeacher.user.id, f.section.id),
      (error) => error.http === 403,
    )
    await assert.rejects(
      allowed(f.mathTeacher.user.id, f.section.id, f.science.id),
      (error) => error.http === 403,
    )
    await assert.rejects(
      allowed(f.otherTeacher.user.id, f.section.id, f.math.id),
      (error) => error.http === 403,
    )
    const previousSession = await AcademicSession.create({
      name: '2025-26',
      startDate: '2025-04-01',
      endDate: '2026-03-31',
      isCurrent: false,
    })
    const previousSection = await Section.create({
      sessionId: previousSession.id,
      classId: f.classA.id,
      name: 'Previous',
      capacity: 10,
      classTeacherId: f.classTeacher.user.id,
    })
    await Allocation.create({
      teacherId: f.mathTeacher.user.id,
      sectionId: previousSection.id,
      subjectId: f.math.id,
    })
    await assert.rejects(
      allowed(f.mathTeacher.user.id, previousSection.id, f.math.id),
      (error) => error.http === 409,
    )
  })

  await t.test('model validation rejects invalid dates, periods, marks, and absence values', async () => {
    const key = '0123456789abcdef01234567'
    const validate = async (Model, value, fields) => {
      await assert.rejects(new Model(value).validate(), (error) => {
        for (const field of fields) assert.ok(error.errors[field], field)
        return true
      })
    }
    await validate(
      Attendance,
      {
        studentId: key,
        sectionId: key,
        subjectId: key,
        date: '2026-02-31',
        period: 1,
        status: 'excused',
        markedBy: key,
      },
      ['date', 'status'],
    )
    await validate(
      Attendance,
      {
        studentId: key,
        sectionId: key,
        date: '2026-12-17',
        period: 1,
        status: 'present',
        markedBy: key,
      },
      ['period'],
    )
    await validate(
      Attendance,
      {
        studentId: key,
        sectionId: key,
        subjectId: key,
        date: '2026-12-17',
        period: 0,
        status: 'present',
        markedBy: key,
      },
      ['period'],
    )
    await validate(
      Attendance,
      {
        studentId: key,
        sectionId: key,
        date: '2026-12-17',
        period: 9,
        status: 'present',
        markedBy: key,
      },
      ['period'],
    )
    await validate(
      Exam,
      {
        sectionId: key,
        subjectId: key,
        name: 'Midterm',
        date: 'bad-date',
        maxMarks: 0,
      },
      ['date', 'maxMarks'],
    )
    await validate(
      Mark,
      {
        examId: key,
        studentId: key,
        marksObtained: -1,
        isAbsent: false,
        enteredBy: key,
      },
      ['marksObtained'],
    )
    await validate(
      Mark,
      {
        examId: key,
        studentId: key,
        marksObtained: 1,
        isAbsent: true,
        enteredBy: key,
      },
      ['marksObtained'],
    )
  })

  await t.test('student session discovery applies enrollment and academic scope before pagination', async () => {
    await clearDatabase()
    const f = await fixture()
    const endpoint = '/api/v1/student/academic-sessions'
    const studentRead = (path, account = f.student) => api.get(path)
      .auth(account.token, { type: 'bearer' })
    const discover = (query = '', account = f.student) => studentRead(endpoint + query, account)
    const place = async (name, startDate, { owner = f.student, invalid, archived } = {}) => {
      const session = await AcademicSession.create({ name, startDate, endDate: '2032-03-31', isCurrent: false,
        archived: invalid === 'session' })
      const section = await Section.create({
        name: 'Discovery section', capacity: 10, classTeacherId: f.classTeacher.user.id,
        sessionId: invalid === 'mismatch' ? f.session.id : session.id,
        classId: invalid === 'class' ? new mongoose.Types.ObjectId() : f.classA.id,
        archived: invalid === 'section',
      })
      await Enrollment.create({ studentId: owner.user.id, sessionId: session.id, sectionId: section.id,
        rollNo: 'A-99', archived: archived ?? false })
      return { session, section }
    }
    for (const role of [f.admin, f.classTeacher, f.parent]) await discover('', role).expect(403)
    await api.get(endpoint).expect(401)
    for (const query of ['?page=0', '?limit=51', '?page=1.5', '?page=10001',
      `?studentId=${f.sibling.user.id}`, `?sessionId=${f.session.id}`]) {
      await discover(query).expect(400)
    }
    const empty = (await discover().expect(200)).body.data
    assert.deepEqual(empty, { currentSessionId: null, sessions: [],
      pagination: { page: 1, limit: 25, total: 0, totalPages: 0 } })
    await enroll(f, f.student, 'A-01').expect(201)
    const past = await place('History', '2025-04-01')
    const tied = await place('Parallel historical dates', '2025-04-01')
    const other = await place('Another student only', '2030-04-01', { owner: f.sibling })
    for (const invalid of ['session', 'section', 'class', 'mismatch']) {
      await place('Invalid ' + invalid, '2031-04-01', { invalid })
    }
    await place('Archived placement', '2030-04-01', { archived: true })
    const first = (await discover('?page=1&limit=1').expect(200)).body.data
    assert.deepEqual(first, {
      currentSessionId: f.session.id,
      sessions: [{ _id: f.session.id, name: f.session.name, startDate: f.session.startDate,
        endDate: f.session.endDate, isCurrent: true }],
      pagination: { page: 1, limit: 1, total: 3, totalPages: 3 },
    })
    for (const [index, id] of [past.session.id, tied.session.id].sort().entries()) {
      const page = (await discover(`?page=${index + 2}&limit=1`).expect(200)).body.data
      assert.equal(page.currentSessionId, f.session.id)
      assert.deepEqual(page.sessions.map(({ _id }) => _id), [id])
    }
    const sibling = (await discover('', f.sibling).expect(200)).body.data
    assert.equal(sibling.currentSessionId, null)
    assert.deepEqual(sibling.sessions.map(({ _id }) => _id), [other.session.id])
    await studentRead(`/api/v1/student/attendance?sessionId=${other.session.id}`).expect(404)
    await studentRead(`/api/v1/student/results?sessionId=${new mongoose.Types.ObjectId()}`).expect(404)

    const pastAssignment = await Assignment.create({
      sectionId: past.section.id, subjectId: f.math.id, teacherId: f.mathTeacher.user.id,
      title: 'Historical assignment', description: 'Read only', dueDate: '2025-06-01', maxMarks: 10,
      status: 'published',
    })
    const assignments = await studentRead(`/api/v1/student/assignments?sessionId=${past.session.id}`).expect(200)
    assert.deepEqual(assignments.body.data.map(({ _id }) => _id), [pastAssignment.id])
    await api.post(`/api/v1/student/assignments/${pastAssignment.id}/submissions`)
      .auth(f.student.token, { type: 'bearer' }).send({ text: 'Too late to submit' }).expect(404)
    assert.equal(await Submission.countDocuments({ assignmentId: pastAssignment.id }), 0)
    const draft = await Exam.create({ sectionId: past.section.id, subjectId: f.math.id,
      name: 'Historical draft', date: '2025-07-01', maxMarks: 10, published: false })
    await Mark.create({ examId: draft.id, studentId: f.student.user.id, marksObtained: 10,
      isAbsent: false, enteredBy: f.mathTeacher.user.id })
    const results = await studentRead(`/api/v1/student/results?sessionId=${past.session.id}`).expect(200)
    assert.deepEqual(results.body.data, [])
  })

  await t.test('student leave history scopes pagination to the owner and eligible current and former sections', async () => {
    await clearDatabase()
    const f = await fixture()
    await enroll(f, f.student, 'A-01').expect(201)
    const history = await AcademicSession.create({
      name: '2025-26', startDate: '2025-04-01', endDate: '2026-03-31', isCurrent: false,
    })
    const makeSection = (name, options = {}) => Section.create({
      name, sessionId: history.id, classId: f.classA.id, capacity: 10,
      classTeacherId: f.classTeacher.user.id, ...options,
    })
    const [former, destination, unrelated, archived, inactiveClass] = await Promise.all([
      makeSection('Former'), makeSection('Destination'), makeSection('Unrelated'),
      makeSection('Archived section', { archived: true }),
      makeSection('Inactive class', { classId: f.wrongClassSubject.classId }),
    ])
    await Class.updateOne({ _id: inactiveClass.classId }, { archived: true })
    await Enrollment.create([destination, former, archived, inactiveClass].map((section, index) => ({
      studentId: f.student.user.id, sessionId: history.id, sectionId: section.id,
      rollNo: 'A-' + index, archived: index !== 0,
    })))
    const leave = (section, fromDate, reason, extras = {}) => LeaveRequest.create({
      studentId: f.student.user.id, parentId: f.parent.user.id, sectionId: section.id,
      fromDate, toDate: fromDate, reason, status: 'approved', note: 'Internal staff decision', ...extras,
    })
    const current = await leave(f.section, '2026-08-01', 'Current leave')
    const old = await leave(former, '2025-05-01', 'Before transfer', { status: 'rejected' })
    const sameDay = await leave(former, '2025-05-01', 'Second decision', { status: 'pending' })
    const newest = await leave(destination, '2025-08-01', 'After transfer')
    await Promise.all([
      leave(unrelated, '2025-09-01', 'No matching placement'),
      leave(destination, '2025-09-02', 'Another student', { studentId: f.sibling.user.id }),
      leave(former, '2025-09-03', 'Archived record', { archived: true }),
      leave(archived, '2025-09-04', 'Archived section'),
      leave(inactiveClass, '2025-09-05', 'Archived class'),
    ])
    const endpoint = '/api/v1/student/leaves'
    const read = (query = '', owner = f.student) => api.get(endpoint + query).auth(owner.token, { type: 'bearer' })
    const payload = ({ id, fromDate, toDate, reason, status }) => ({ _id: id, fromDate, toDate, reason, status })
    const now = (await read().expect(200)).body
    assert.deepEqual(now.data, [payload(current)])
    assert.deepEqual(now.pagination, { page: 1, limit: 25, total: 1, totalPages: 1 })
    const tied = [old, sameDay].sort((a, b) => b.id.localeCompare(a.id))
    const query = '?sessionId=' + history.id + '&limit=2'
    const first = (await read(query).expect(200)).body
    assert.deepEqual(first.data, [newest, tied[0]].map(payload))
    assert.deepEqual(first.pagination, { page: 1, limit: 2, total: 3, totalPages: 2 })
    const next = (await read(query + '&page=2').expect(200)).body
    assert.deepEqual(next.data, [payload(tied[1])])
    assert.deepEqual(next.pagination, { page: 2, limit: 2, total: 3, totalPages: 2 })

    await api.get(endpoint).expect(401)
    for (const account of [f.parent, f.classTeacher, f.admin]) await read('', account).expect(403)
    for (const invalid of ['?page=0', '?limit=51', '?sessionId=invalid', `?studentId=${f.sibling.user.id}`]) {
      await read(invalid).expect(400)
    }
    await read(`?sessionId=${history.id}`, f.sibling).expect(404)
    await enroll(f, f.sibling, 'A-02').expect(201)
    assert.deepEqual((await read('', f.sibling).expect(200)).body.data, [])
    await Enrollment.updateOne({ sectionId: destination.id, studentId: f.student.user.id }, { archived: true })
    await read(`?sessionId=${history.id}`).expect(404)
  })

  await t.test('student reads are scoped and hide unpublished exams and results', async () => {
    await clearDatabase()
    const f = await fixture()
    await User.updateOne(
      { _id: f.student.user.id },
      { $set: { code: 'STUDENT-01', phone: '5550101' } },
    )
    await User.updateOne(
      { _id: f.mathTeacher.user.id },
      { $set: { code: 'TEACHER-01', phone: '5550102' } },
    )
    await enroll(f, f.student, 'A-01').expect(201)
    await enroll(f, f.sibling, 'A-02').expect(201)
    const noDailyStudent = await account('student', 'No daily attendance')
    await enroll(f, noDailyStudent, 'A-03').expect(201)
    const publishedExam = await Exam.create({
      sectionId: f.section.id,
      subjectId: f.math.id,
      name: 'Published paper',
      date: '2026-12-10',
      maxMarks: 100,
      published: true,
      publishedBy: f.admin.user.id,
    })
    const absentExam = await Exam.create({
      sectionId: f.section.id,
      subjectId: f.math.id,
      name: 'Absent paper',
      date: '2026-12-11',
      maxMarks: 100,
      published: true,
    })
    const unpublishedExam = await Exam.create({
      sectionId: f.section.id,
      subjectId: f.math.id,
      name: 'Draft paper',
      date: '2026-12-12',
      maxMarks: 100,
      published: false,
    })
    for (const [name, date, marks] of [
      ['89.99 percent', '2026-12-13', 8999],
      ['Ninety percent', '2026-12-14', 9000],
      ['79.99 percent', '2026-12-15', 7999],
      ['Sixty percent', '2026-12-16', 6000],
      ['59.99 percent', '2026-12-17', 5999],
      ['Forty percent', '2026-12-18', 4000],
      ['39.99 percent', '2026-12-19', 3999],
    ]) {
      const exam = await Exam.create({
        sectionId: f.section.id,
        subjectId: f.math.id,
        name,
        date,
        maxMarks: 10000,
        published: true,
      })
      await Mark.create({
        examId: exam.id,
        studentId: f.student.user.id,
        marksObtained: marks,
        isAbsent: false,
        enteredBy: f.mathTeacher.user.id,
      })
    }
    await Mark.create({
      examId: publishedExam.id,
      studentId: f.student.user.id,
      marksObtained: 80,
      isAbsent: false,
      enteredBy: f.mathTeacher.user.id,
    })
    await Mark.create({
      examId: absentExam.id,
      studentId: f.student.user.id,
      marksObtained: 0,
      isAbsent: true,
      enteredBy: f.mathTeacher.user.id,
    })
    await Mark.create({
      examId: unpublishedExam.id,
      studentId: f.student.user.id,
      marksObtained: 99,
      isAbsent: false,
      enteredBy: f.mathTeacher.user.id,
    })
    await Mark.create({
      examId: publishedExam.id,
      studentId: f.sibling.user.id,
      marksObtained: 20,
      isAbsent: false,
      enteredBy: f.mathTeacher.user.id,
    })
    await Attendance.create({
      studentId: f.student.user.id,
      sectionId: f.section.id,
      date: '2026-11-30',
      period: 0,
      status: 'present',
      markedBy: f.classTeacher.user.id,
    })
    await Attendance.create({
      studentId: f.student.user.id,
      sectionId: f.section.id,
      date: '2026-12-15',
      period: 0,
      status: 'present',
      markedBy: f.classTeacher.user.id,
    })
    await Attendance.create({
      studentId: f.student.user.id,
      sectionId: f.section.id,
      date: '2026-12-16',
      period: 1,
      subjectId: f.math.id,
      status: 'absent',
      markedBy: f.mathTeacher.user.id,
    })
    await Attendance.create({
      studentId: f.student.user.id,
      sectionId: f.section.id,
      date: '2026-12-16',
      period: 0,
      status: 'late',
      markedBy: f.classTeacher.user.id,
    })
    await Attendance.create({
      studentId: f.sibling.user.id,
      sectionId: f.section.id,
      date: '2026-12-16',
      period: 0,
      status: 'absent',
      markedBy: f.classTeacher.user.id,
    })
    await Attendance.create({
      studentId: noDailyStudent.user.id,
      sectionId: f.section.id,
      subjectId: f.math.id,
      date: '2026-12-16',
      period: 1,
      status: 'present',
      markedBy: f.mathTeacher.user.id,
    })
    const assignment = await Assignment.create({
      sectionId: f.section.id,
      subjectId: f.math.id,
      teacherId: f.mathTeacher.user.id,
      title: 'Practice',
      description: 'Complete questions',
      maxMarks: 20,
      dueDate: '2026-12-25',
      status: 'published',
    })
    await Assignment.create({
      sectionId: f.section.id,
      subjectId: f.math.id,
      teacherId: f.mathTeacher.user.id,
      title: 'Unsubmitted practice',
      description: 'Complete the extension',
      maxMarks: 10,
      dueDate: '2026-12-24',
      status: 'published',
    })
    await Assignment.create({
      sectionId: f.section.id,
      subjectId: f.math.id,
      teacherId: f.mathTeacher.user.id,
      title: 'Draft work',
      description: 'Not visible',
      maxMarks: 20,
      dueDate: '2026-12-26',
      status: 'draft',
    })
    await Submission.create({
      assignmentId: assignment.id,
      studentId: f.student.user.id,
      text: 'Submitted',
      isLate: false,
    })
    await api
      .post('/api/v1/admin/timetables')
      .auth(f.admin.token, { type: 'bearer' })
      .send({
        sectionId: f.section.id,
        subjectId: f.math.id,
        teacherId: f.mathTeacher.user.id,
        day: 1,
        period: 1,
        room: 'R1',
      })
      .expect(201)
    await Resource.create({
      sectionId: f.section.id,
      subjectId: f.math.id,
      teacherId: f.mathTeacher.user.id,
      title: 'Revision notes',
      description: 'Chapter notes',
    })
    const student = f.student.token
    const sessionId = f.session.id
    const getStudent = (kind) =>
      api
        .get(`/api/v1/student/${kind}?sessionId=${sessionId}`)
        .auth(student, { type: 'bearer' })

    const attendance = await getStudent('attendance').expect(200)
    assert.equal(attendance.body.data.days, 3)
    assert.equal(attendance.body.data.percentage, 100)
    assert.deepEqual(
      attendance.body.data.records.map((record) => record.date),
      [
        '2026-11-30',
        '2026-12-15',
        '2026-12-16',
        '2026-12-16',
      ],
    )
    assert.deepEqual(
      attendance.body.data.records.map((record) => record.period),
      [0, 0, 0, 1],
    )

    const results = await getStudent('results').expect(200)
    assert.deepEqual(
      results.body.data.map((result) => result.name),
      [
        'Published paper',
        'Absent paper',
        '89.99 percent',
        'Ninety percent',
        '79.99 percent',
        'Sixty percent',
        '59.99 percent',
        'Forty percent',
        '39.99 percent',
      ],
    )
    assert.ok(results.body.data.every((result) => !('exam' in result)))
    assert.deepEqual(
      results.body.data.map((result) => result.grade),
      ['A', 'F', 'A', 'A+', 'B', 'B', 'C', 'C', 'F'],
    )
    assert.equal(results.body.data[1].isAbsent, true)
    assert.deepEqual(Object.keys(results.body.data[0]).sort(), [
      'date',
      'grade',
      'isAbsent',
      'marksObtained',
      'maxMarks',
      'name',
      'percentage',
      'subject',
    ])
    assert.deepEqual(
      results.body.data.slice(2).map((result) => result.percentage),
      [89.99, 90, 79.99, 60, 59.99, 40, 39.99],
    )

    const assignments = await getStudent('assignments').expect(200)
    assert.equal(assignments.body.data.length, 2)
    assert.equal(assignments.body.data[0].submission, null)
    assert.equal(assignments.body.data[1].submission.text, 'Submitted')
    assert.equal(assignments.body.data[0].subjectId, f.math.id)
    assert.equal(assignments.body.data[0].teacherId, f.mathTeacher.user.id)
    const exams = await getStudent('exams').expect(200)
    assert.deepEqual(
      exams.body.data.map((item) => item.name),
      [
        'Published paper',
        'Absent paper',
        'Draft paper',
        '89.99 percent',
        'Ninety percent',
        '79.99 percent',
        'Sixty percent',
        '59.99 percent',
        'Forty percent',
        '39.99 percent',
      ],
    )
    assert.ok(!('code' in exams.body.data[0].subjectId))
    const resources = await getStudent('resources').expect(200)
    assert.equal(resources.body.data.length, 1)
    assert.equal(resources.body.data[0].subjectId, f.math.id)
    assert.equal(resources.body.data[0].teacherId, f.mathTeacher.user.id)
    const profile = await getStudent('profile').expect(200)
    assert.deepEqual(Object.keys(profile.body.data).sort(), [
      'enrollment',
      'section',
      'student',
    ])
    assert.equal(profile.body.data.student._id, f.student.user.id)
    assert.equal(profile.body.data.student.name, 'Student One')
    assert.equal(profile.body.data.student.role, 'student')
    assert.ok(!('passwordHash' in profile.body.data.student))
    assert.ok(!('class' in profile.body.data.section))
    assert.equal(profile.body.data.section._id, f.section.id)
    assert.equal(typeof profile.body.data.enrollment, 'object')
    assert.equal(typeof profile.body.data.enrollment.rollNo, 'string')
    assert.equal(typeof profile.body.data.section, 'object')
    assert.equal(profile.body.data.enrollment.rollNo, 'A-01')
    assert.equal(profile.body.data.section.name, 'A')
    assert.equal(profile.body.data.section.classId, f.classA.id)
    const dashboard = await getStudent('dashboard').expect(200)
    assert.equal(dashboard.body.data.name, 'Student One')
    assert.equal(dashboard.body.data.section, 'A')
    assert.equal(typeof dashboard.body.data.section, 'string')
    assert.equal(dashboard.body.data.attendancePercent, 100)
    assert.equal(dashboard.body.data.latestResult.name, '39.99 percent')
    assert.ok(!('exam' in dashboard.body.data.latestResult))
    assert.equal(dashboard.body.data.assignments, 2)
    assert.equal(typeof dashboard.body.data.assignments, 'number')
    assert.deepEqual(Object.keys(dashboard.body.data).sort(), [
      'assignments',
      'attendancePercent',
      'latestResult',
      'name',
      'rollNo',
      'section',
    ])
    assert.deepEqual(Object.keys(dashboard.body.data.latestResult).sort(), [
      'date',
      'grade',
      'isAbsent',
      'marksObtained',
      'maxMarks',
      'name',
      'percentage',
      'subject',
    ])
    const teachers = await getStudent('teachers').expect(200)
    assert.equal(teachers.body.data[0].teacherId.name, 'Math teacher')
    assert.ok(!('code' in teachers.body.data[0].teacherId))
    assert.ok(!('phone' in teachers.body.data[0].teacherId))
    assert.equal(teachers.body.data[0].subjectId.name, 'Mathematics')
    assert.ok(!('code' in teachers.body.data[0].subjectId))
    const timetable = await getStudent('timetable').expect(200)
    assert.equal(timetable.body.data[0].teacherId.name, 'Math teacher')
    assert.equal(timetable.body.data[0].subjectId.name, 'Mathematics')
    assert.ok(!('code' in timetable.body.data[0].teacherId))
    assert.ok(!('phone' in timetable.body.data[0].teacherId))
    assert.ok(!('code' in timetable.body.data[0].subjectId))

    const parentResults = await parentView(
      f.parent.user.id,
      f.student.user.id,
      'results',
      { sessionId },
    )
    assert.equal(parentResults.length, 9)
    const parentProgress = await parentView(
      f.parent.user.id,
      f.student.user.id,
      'progress',
      { sessionId },
    )
    assert.deepEqual(Object.keys(parentProgress).sort(), [
      'monthly',
      'results',
    ])
    assert.equal(parentProgress.results.length, 9)
    assert.deepEqual(Object.keys(parentProgress.results[0]).sort(), [
      'date',
      'grade',
      'isAbsent',
      'marksObtained',
      'maxMarks',
      'name',
      'percentage',
      'subject',
    ])
    assert.deepEqual(parentProgress.monthly, [
      { month: '2026-11', percentage: 100 },
      { month: '2026-12', percentage: 100 },
    ])
    assert.deepEqual(
      await view(noDailyStudent.user.id, 'progress', { sessionId }),
      { results: [], monthly: [] },
    )
    const noDailyAttendance = await api
      .get(`/api/v1/student/attendance?sessionId=${sessionId}`)
      .auth(noDailyStudent.token, { type: 'bearer' })
      .expect(200)
    assert.equal(noDailyAttendance.body.data.days, 0)
    assert.equal(noDailyAttendance.body.data.percentage, null)
    assert.deepEqual(
      noDailyAttendance.body.data.records.map((record) => record.period),
      [1],
    )
    const emptyDashboard = await api
      .get(`/api/v1/student/dashboard?sessionId=${sessionId}`)
      .auth(noDailyStudent.token, { type: 'bearer' })
      .expect(200)
    assert.equal(emptyDashboard.body.data.attendancePercent, null)
    assert.equal(emptyDashboard.body.data.latestResult, null)
    await api
      .get(`/api/v1/student/attendance?sessionId=${sessionId}&fromDate=2026-12-01`)
      .auth(student, { type: 'bearer' })
      .expect(400)
    await api
      .get(`/api/v1/admin/exams?sessionId=${sessionId}`)
      .auth(student, { type: 'bearer' })
      .expect(403)
    const siblingResults = await api
      .get('/api/v1/student/results')
      .auth(f.sibling.token, { type: 'bearer' })
      .expect(200)
    assert.equal(siblingResults.body.data.length, 1)
    assert.equal(siblingResults.body.data[0].marksObtained, 20)
  })

  await t.test('exam CRUD cannot publish or change/archive published exams', async () => {
    await clearDatabase()
    const f = await fixture()
    const body = {
      sectionId: f.section.id,
      subjectId: f.math.id,
      name: 'Final',
      date: '2026-12-20',
      maxMarks: 100,
    }
    const create = (payload) =>
      api
        .post('/api/v1/admin/exams')
        .auth(f.admin.token, { type: 'bearer' })
        .send(payload)
    await create({ ...body, published: true }).expect(400)
    await create({ ...body, publishedBy: f.admin.user.id }).expect(400)
    const response = await create(body).expect(201)
    assert.equal(response.body.data.published, false)
    const examId = response.body.data._id
    await Exam.updateOne({ _id: examId }, { $set: { published: true } })
    await api
      .patch(`/api/v1/admin/exams/${examId}`)
      .auth(f.admin.token, { type: 'bearer' })
      .send({ name: 'Changed' })
      .expect(409)
    await api
      .delete(`/api/v1/admin/exams/${examId}`)
      .auth(f.admin.token, { type: 'bearer' })
      .send({ reason: 'cleanup' })
      .expect(409)

    const draftResponse = await create({ ...body, name: 'Marked draft' }).expect(201)
    await Mark.create({
      examId: draftResponse.body.data._id,
      studentId: f.student.user.id,
      marksObtained: 80,
      isAbsent: false,
      enteredBy: f.mathTeacher.user.id,
    })
    await api
      .patch(`/api/v1/admin/exams/${draftResponse.body.data._id}`)
      .auth(f.admin.token, { type: 'bearer' })
      .send({ name: 'Changed marked paper' })
      .expect(409)
    await api
      .patch(`/api/v1/admin/exams/${draftResponse.body.data._id}`)
      .auth(f.admin.token, { type: 'bearer' })
      .send({ date: '2026-12-21' })
      .expect(409)
    await api
      .patch(`/api/v1/admin/exams/${draftResponse.body.data._id}`)
      .auth(f.admin.token, { type: 'bearer' })
      .send({ maxMarks: 50 })
      .expect(409)
    await api
      .patch(`/api/v1/admin/exams/${draftResponse.body.data._id}`)
      .auth(f.admin.token, { type: 'bearer' })
      .send({ sectionId: new mongoose.Types.ObjectId() })
      .expect(409)
    await api
      .patch(`/api/v1/admin/exams/${draftResponse.body.data._id}`)
      .auth(f.admin.token, { type: 'bearer' })
      .send({ subjectId: new mongoose.Types.ObjectId() })
      .expect(409)
    await api
      .delete(`/api/v1/admin/exams/${draftResponse.body.data._id}`)
      .auth(f.admin.token, { type: 'bearer' })
      .send({ reason: 'cleanup' })
      .expect(409)
  })
})
