import bcrypt from 'bcryptjs'
import { Allocation } from '../models/allocation.model.js'
import { Enrollment } from '../models/enrollment.model.js'
import { Section } from '../models/section.model.js'
import { ParentLink } from '../models/parentLink.model.js'
import { check } from '../utils/error.util.js'
import { archiveRecord, saveRecord, scopedFind, scopedList } from './crud.service.js'
import { runWrite } from './write.service.js'
import { User } from '../models/user.model.js'
import { active, same } from '../utils/records.util.js'

export const account = (key, role) =>
  User.findOne({ _id: key, role, ...active })

export async function makeUser({ password, ...fields }) {
  return User.create({
    ...fields,
    passwordHash: await bcrypt.hash(password, 12),
  })
}

// Active enrollments, teaching duties and guardian links must be resolved before disabling an account.
async function guardAccountArchive(doc, ctx) {
  check(!same(ctx.actor.id, doc.id), 409, 'Cannot archive yourself')
  for (const [Model, filter] of [
    [Enrollment, { studentId: doc.id }],
    [Allocation, { teacherId: doc.id }],
    [Section, { classTeacherId: doc.id }],
    [ParentLink, { $or: [{ parentId: doc.id }, { studentId: doc.id }] }],
  ]) {
    check(
      !(await Model.exists({ ...filter, ...active })),
      409,
      'Remove active links first',
    )
  }
}

// Role-specific admin routes constrain database lookups even when the caller supplies a valid ID for another role.
function scopeForRole(role) {
  return () => (role ? { role } : {})
}

function validateAccountCreate(fixedRole) {
  return async (doc, ctx) => {
    if (!ctx.key) {
      doc.role = fixedRole ?? ctx.body.role
      doc.passwordHash = await bcrypt.hash(ctx.body.password, 12)
    }
  }
}

export function listUsers(input) {
  return scopedList(User, input, scopeForRole(null))
}

export function getUser(input) {
  return scopedFind(User, input, scopeForRole(null))
}

export function createUser(input) {
  return runWrite(input, { action: 'POST /admin/users' }, (attempt) =>
    saveRecord(User, attempt, {
      scope: scopeForRole(null),
      validate: validateAccountCreate(null),
    }),
  )
}

export function updateUser(input) {
  return runWrite(input, { action: 'PATCH /admin/users/:id' }, (attempt) =>
    saveRecord(User, attempt, {
      scope: scopeForRole(null),
      validate: validateAccountCreate(null),
    }),
  )
}

export function archiveUser(input) {
  return runWrite(input, { action: 'DELETE /admin/users/:id' }, (attempt) =>
    archiveRecord(User, attempt, {
      scope: scopeForRole(null),
      remove: guardAccountArchive,
    }),
  )
}

export function listStudents(input) {
  return scopedList(User, input, scopeForRole('student'))
}

export function getStudent(input) {
  return scopedFind(User, input, scopeForRole('student'))
}

export function createStudent(input) {
  return runWrite(input, { action: 'POST /admin/students' }, (attempt) =>
    saveRecord(User, attempt, {
      scope: scopeForRole('student'),
      validate: validateAccountCreate('student'),
    }),
  )
}

export function updateStudent(input) {
  return runWrite(input, { action: 'PATCH /admin/students/:id' }, (attempt) =>
    saveRecord(User, attempt, {
      scope: scopeForRole('student'),
      validate: validateAccountCreate('student'),
    }),
  )
}

export function archiveStudent(input) {
  return runWrite(input, { action: 'DELETE /admin/students/:id' }, (attempt) =>
    archiveRecord(User, attempt, {
      scope: scopeForRole('student'),
      remove: guardAccountArchive,
    }),
  )
}

export function listTeachers(input) {
  return scopedList(User, input, scopeForRole('teacher'))
}

export function getTeacher(input) {
  return scopedFind(User, input, scopeForRole('teacher'))
}

export function createTeacher(input) {
  return runWrite(input, { action: 'POST /admin/teachers' }, (attempt) =>
    saveRecord(User, attempt, {
      scope: scopeForRole('teacher'),
      validate: validateAccountCreate('teacher'),
    }),
  )
}

export function updateTeacher(input) {
  return runWrite(input, { action: 'PATCH /admin/teachers/:id' }, (attempt) =>
    saveRecord(User, attempt, {
      scope: scopeForRole('teacher'),
      validate: validateAccountCreate('teacher'),
    }),
  )
}

export function archiveTeacher(input) {
  return runWrite(input, { action: 'DELETE /admin/teachers/:id' }, (attempt) =>
    archiveRecord(User, attempt, {
      scope: scopeForRole('teacher'),
      remove: guardAccountArchive,
    }),
  )
}

export function listParents(input) {
  return scopedList(User, input, scopeForRole('parent'))
}

export function getParent(input) {
  return scopedFind(User, input, scopeForRole('parent'))
}

export function createParent(input) {
  return runWrite(input, { action: 'POST /admin/parents' }, (attempt) =>
    saveRecord(User, attempt, {
      scope: scopeForRole('parent'),
      validate: validateAccountCreate('parent'),
    }),
  )
}

export function updateParent(input) {
  return runWrite(input, { action: 'PATCH /admin/parents/:id' }, (attempt) =>
    saveRecord(User, attempt, {
      scope: scopeForRole('parent'),
      validate: validateAccountCreate('parent'),
    }),
  )
}

export function archiveParent(input) {
  return runWrite(input, { action: 'DELETE /admin/parents/:id' }, (attempt) =>
    archiveRecord(User, attempt, {
      scope: scopeForRole('parent'),
      remove: guardAccountArchive,
    }),
  )
}
