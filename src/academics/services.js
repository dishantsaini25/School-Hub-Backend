import { active, check, one, same } from '../schema.js'
import { linked } from '../identity/auth.js'
import {
  AcademicSession,
  Allocation,
  Enrollment,
  Section,
} from './models.js'

export async function current() {
  return check(
    await AcademicSession.findOne({ isCurrent: true, ...active }),
    404,
    'No current academic session',
  )
}

export async function enrolled(studentId, session = undefined) {
  const activeSession = session || (await current())
  const sessionId = activeSession._id || activeSession
  return check(
    await Enrollment.findOne({
      studentId,
      sessionId,
      ...active,
    }),
    404,
    'Student is not enrolled in the current session',
  )
}

export async function allowed(actor, studentId, sectionId = undefined) {
  check(actor, 401, 'Sign in again')
  if (actor.role === 'admin') return true
  if (actor.role === 'student') {
    check(same(actor.id, studentId), 403, 'Student data denied')
    return true
  }
  if (actor.role === 'parent') {
    await linked(actor.id, studentId)
    return true
  }
  if (actor.role === 'teacher' && sectionId) {
    const classTeacher = await Section.exists({
      _id: sectionId,
      classTeacherId: actor.id,
      ...active,
    })
    check(
      classTeacher ||
        (await Allocation.exists({
          teacherId: actor.id,
          sectionId,
          ...active,
        })),
      403,
      'Section access denied',
    )
    return true
  }
  check(false, 403, 'Student data denied')
}

export async function guardSection(sectionId, actor, session = undefined) {
  const section = await one(Section, { _id: sectionId })
  const activeSession = session || (await current())
  const sessionId = activeSession._id || activeSession
  check(same(section.sessionId, sessionId), 403, 'Section session denied')

  if (actor?.role === 'student') {
    const enrollment = await enrolled(actor.id, sessionId)
    check(same(enrollment.sectionId, section._id), 403, 'Section access denied')
  } else if (actor?.role === 'parent') {
    check(false, 403, 'Student identity required for section access')
  } else if (actor?.role === 'teacher') {
    await allowed(actor, actor.id, section._id)
  } else {
    check(actor?.role === 'admin', 403, 'Section access denied')
  }
  return section
}

async function initializeSeatCount(sectionId) {
  const stored = await Section.collection.findOne(
    { _id: sectionId },
    { projection: { enrolledCount: 1 } },
  )
  check(stored, 404, 'Section unavailable')
  if (stored.enrolledCount !== undefined) return

  const count = await Enrollment.countDocuments({ sectionId, ...active })
  await Section.updateOne(
    { _id: sectionId, enrolledCount: { $exists: false }, ...active },
    { $set: { enrolledCount: count } },
  )
}

export async function seat(sectionId) {
  const section = await one(Section, { _id: sectionId })
  await initializeSeatCount(section._id)
  return check(
    await Section.findOneAndUpdate(
      {
        _id: section._id,
        ...active,
        $expr: { $lt: ['$enrolledCount', '$capacity'] },
      },
      { $inc: { enrolledCount: 1 } },
      { new: true, runValidators: true },
    ),
    409,
    'Section is full',
  )
}

export async function releaseSeat(sectionId) {
  const section = await one(Section, { _id: sectionId })
  await initializeSeatCount(section._id)
  const result = await Section.updateOne(
    { _id: section._id, ...active, enrolledCount: { $gt: 0 } },
    { $inc: { enrolledCount: -1 } },
  )
  check(result.modifiedCount === 1, 409, 'Section enrollment count mismatch')
}

export function view(Model, filter = {}) {
  return Model.find({ ...filter, ...active })
}
