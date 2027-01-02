import { Types } from 'mongoose'
import { AcademicSession } from '../models/academicSession.model.js'
import { Allocation } from '../models/allocation.model.js'
import { Class } from '../models/class.model.js'
import { Enrollment } from '../models/enrollment.model.js'
import { Section } from '../models/section.model.js'
import { Subject } from '../models/subject.model.js'
import { active, get, same } from '../utils/records.util.js'
import { check } from '../utils/error.util.js'
import { account } from './identity.service.js'
import { guardIdentityReference } from './accountProvisioning.service.js'

export async function current() {
  return check(
    await AcademicSession.findOne({ isCurrent: true, ...active }),
    404,
    'No current academic session',
  )
}

// Archive and reference mutations share this version write without changing
// business fields or timestamps. Keep session-before-class ordering.
export async function guardAcademicReference(Model, filter, status = 404) {
  return check(
    await Model.findOneAndUpdate({ ...filter, ...active }, { $inc: { __v: 1 } }, {
      returnDocument: 'after', timestamps: false,
    }),
    status,
    status === 404 ? 'Record unavailable' : 'Academic reference unavailable',
  )
}

export async function guardAcademicParents(sessionId, classId, status) {
  const session = await guardAcademicReference(AcademicSession, { _id: sessionId }, status)
  await guardAcademicReference(Class, { _id: classId }, status)
  return session
}

// An explicit session selects its own enrollment, allowing historical views after a student changes sections.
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

export async function discoverStudentSessions(studentId, { page, limit }) {
  // Start with the student's active placements so every facet sees only eligible sessions.
  const [result] = await Enrollment.aggregate([
    { $match: { studentId: new Types.ObjectId(studentId), ...active } },
    { $lookup: {
      from: Section.collection.name,
      localField: 'sectionId',
      foreignField: '_id',
      let: { sessionId: '$sessionId' },
      pipeline: [{ $match: { ...active, $expr: { $eq: ['$sessionId', '$$sessionId'] } } }],
      as: 'section',
    } },
    { $unwind: '$section' },
    { $lookup: {
      from: Class.collection.name,
      localField: 'section.classId',
      foreignField: '_id',
      pipeline: [{ $match: active }],
      as: 'class',
    } },
    { $match: { 'class.0': { $exists: true } } },
    { $lookup: {
      from: AcademicSession.collection.name,
      localField: 'sessionId',
      foreignField: '_id',
      pipeline: [{ $match: active }],
      as: 'session',
    } },
    { $unwind: '$session' },
    { $replaceWith: '$session' },
    { $project: { _id: 1, name: 1, startDate: 1, endDate: 1, isCurrent: { $eq: ['$isCurrent', true] } } },
    { $facet: {
      sessions: [{ $sort: { startDate: -1, _id: 1 } }, { $skip: (page - 1) * limit }, { $limit: limit }],
      current: [{ $match: { isCurrent: true } }, { $limit: 1 }, { $project: { _id: 1 } }],
      count: [{ $count: 'total' }],
    } },
  ])
  const total = result.count[0]?.total ?? 0
  return {
    currentSessionId: result.current[0]?._id ?? null,
    sessions: result.sessions,
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  }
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
  check(await guardIdentityReference({
    userId: doc.studentId, role: 'student', allowPending: true,
  }), 400, 'Student unavailable')
  const session = await get(AcademicSession, doc.sessionId)
  const section = await get(Section, doc.sectionId)
  check(same(section.sessionId, session._id), 400, 'Section session mismatch')
  await get(Class, section.classId)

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
