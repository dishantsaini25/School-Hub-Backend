import bcrypt from 'bcryptjs'
import { Allocation } from '../models/allocation.model.js'
import { Enrollment } from '../models/enrollment.model.js'
import { Section } from '../models/section.model.js'
import { ParentLink } from '../models/parentLink.model.js'
import { check } from '../utils/error.util.js'
import { page } from '../utils/pagination.util.js'
import { archiveRecord, saveRecord } from './crud.service.js'
import { audit } from './audit.service.js'
import { replacePassword, revokeSessions } from './auth.service.js'
import { revokeAccountActions } from './accountAction.service.js'
import { invitationMode } from '../config/env.js'
import { runWrite } from './write.service.js'
import { User } from '../models/user.model.js'
import { active, same } from '../utils/records.util.js'
import { fenceIdentityEmail, moveIdentityAddress, requireIdentityAddress } from './identityClaim.service.js'

export const account = (key, role) =>
  User.findOne({ _id: key, role, ...active })

// Reference writers and account archive write the same User within their transactions.
// Version increments leave the public profile and timestamps untouched.
export async function guardActiveAccount(key, role) {
  const result = await User.updateOne(
    { _id: key, role, ...active },
    { $inc: { __v: 1 } },
    { timestamps: false },
  )
  return result.modifiedCount === 1
}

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

const accountSorts = {
  oldest: { createdAt: 1, _id: 1 },
  nameAsc: { name: 1, _id: 1 },
  nameDesc: { name: -1, _id: -1 },
}

function accountVisibility(status = 'active', role) {
  return {
    ...(status === 'all' ? {} : { archived: status === 'archived' }),
    ...(role ? { role } : {}),
  }
}

function listAccounts({ query }, role = query.role) {
  const filter = accountVisibility(query.status, role)
  if (query.q !== undefined) {
    const literal = query.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replaceAll('\0', '\\x00')
    filter.$or = [
      { name: { $regex: '^' + literal, $options: 'i' } },
      { email: query.q.toLowerCase() },
      { code: query.q },
    ]
  }
  return page(User.find(filter), query, Object.hasOwn(accountSorts, query.sort)
    ? accountSorts[query.sort] : undefined)
}

async function findAccount({ key, query }, role) {
  return check(
    await User.findOne({ _id: key, ...accountVisibility(query.status, role) }),
    404,
    'Record unavailable',
  )
}

function archiveAccount(input, collection, role) {
  return runWrite(input, { action: 'DELETE /admin/' + collection + '/:id' }, async (attempt) => {
    const doc = await archiveRecord(User, attempt, {
      scope: scopeForRole(role),
      remove: async (user, context) => {
        await guardAccountArchive(user, context)
        if (user.role === 'parent') await fenceIdentityEmail(user.email)
        user.pendingEmail = undefined
        user.identityRevision = (user.identityRevision ?? 0) + 1
      },
    })
    await revokeSessions(doc._id)
    await revokeAccountActions(doc.id)
    return doc
  })
}

function validateAccountCreate(fixedRole) {
  return async (doc, ctx) => {
    if (!ctx.key) {
      check(!invitationMode(), 409, 'Create an invitation instead')
      doc.role = fixedRole ?? ctx.body.role
      await requireIdentityAddress(doc.email)
      doc.passwordHash = await bcrypt.hash(ctx.body.password, 12)
    } else if (doc.isModified('email') || doc.isModified('name')) {
      const changedEmail = doc.isModified('email')
      check(!changedEmail || (!invitationMode() && !doc.emailVerifiedAt &&
        doc.activationState !== 'pending'), 409, 'Use verified email change')
      if (changedEmail) {
        const previous = await User.findById(doc.id).select('email')
        await moveIdentityAddress(previous.email, doc.email)
      }
      doc.identityRevision = (doc.identityRevision ?? 0) + 1
      doc.pendingEmail = undefined
      await revokeAccountActions(doc.id)
      if (changedEmail) await revokeSessions(doc.id)
    }
  }
}

export function listUsers(input) {
  return listAccounts(input)
}

export function getUser(input) {
  return findAccount(input)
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
  return archiveAccount(input, 'users')
}

export function restoreUser(input) {
  const action = 'POST /admin/users/:id/restore'
  return runWrite(input, { action, auditMode: 'custom' }, async ({ actor, key, body }) => {
    const doc = await findAccount({ key, query: { status: 'all' } })
    check(doc.archived, 409, 'Account is already active')
    if (doc.role === 'parent') await fenceIdentityEmail(doc.email)
    doc.archived = false
    doc.archiveReason = undefined
    doc.pendingEmail = undefined
    doc.identityRevision = (doc.identityRevision ?? 0) + 1
    await doc.save()
    await revokeSessions(doc._id)
    await revokeAccountActions(doc.id)
    await audit(actor, action, key, body.reason, JSON.stringify({ archived: true }))
    return doc
  })
}

export function resetUserPassword(input) {
  let expected
  return runWrite(input, { action: 'PATCH /admin/users/:id/password' }, async ({ key, body }) => {
    const user = check(
      await User.findOne({ _id: key, ...active, activationState: { $ne: 'pending' } }).select('+passwordHash'),
      404,
      'Record unavailable',
    )
    check(['student', 'teacher', 'parent'].includes(user.role), 403, 'Password reset target denied')
    const credential = body.newPassword.trim()
    check(!credential || !body.reason.includes(credential), 400, 'Reset reason must not include the new password')
    // Keep the original credential across retries. Login and profile writes can
    // change the document version without changing the credential.
    expected ??= { passwordHash: user.passwordHash }
    check(user.passwordHash === expected.passwordHash, 409, 'Password changed during reset')
    await replacePassword(user, body.newPassword)
    return null
  })
}

export function listStudents(input) {
  return listAccounts(input, 'student')
}

export function getStudent(input) {
  return findAccount(input, 'student')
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
  return archiveAccount(input, 'students', 'student')
}

export function listTeachers(input) {
  return listAccounts(input, 'teacher')
}

export function getTeacher(input) {
  return findAccount(input, 'teacher')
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
  return archiveAccount(input, 'teachers', 'teacher')
}

export function listParents(input) {
  return listAccounts(input, 'parent')
}

export function getParent(input) {
  return findAccount(input, 'parent')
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
  return archiveAccount(input, 'parents', 'parent')
}
