import bcrypt from 'bcryptjs'
import { z } from 'zod'
import { Allocation, Enrollment, Section } from '../academics/models.js'
import { crud, route } from '../http.js'
import { active, check, get, password, role, same, text } from '../schema.js'
import { login, logout, refresh } from './auth.js'
import { ParentLink, User } from './models.js'

export const email = z.email().max(160).toLowerCase()

route('GET', '/health', 'public', {}, 'status', () => ({ status: 'up' }))

route(
  'POST',
  '/auth/login',
  'public',
  { email, password },
  'user, accessToken + cookie',
  login,
  { status: 200, limit: 15 },
)

route(
  'POST',
  '/auth/refresh',
  'public',
  {},
  'user, accessToken + cookie',
  refresh,
  { status: 200, limit: 30 },
)

route('POST', '/auth/logout', 'any', {}, 'null', logout, { status: 200 })
route('GET', '/auth/me', 'any', {}, 'User', (ctx) => get(User, ctx.actor.id))

// The password-change branch of logout revokes every session for this user.
route(
  'PATCH',
  '/auth/password',
  'any',
  { currentPassword: password, newPassword: password },
  'null',
  logout,
)

const profile = {
  name: text,
  email,
  code: text.optional(),
  phone: z.string().regex(/^\d{10}$/).optional(),
}

export async function makeUser({ password, ...fields }) {
  return User.create({
    ...fields,
    passwordHash: await bcrypt.hash(password, 12),
  })
}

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

for (const [resource, fixedRole] of [
  ['users', null],
  ['students', 'student'],
  ['teachers', 'teacher'],
  ['parents', 'parent'],
]) {
  crud(
    '/admin/' + resource,
    User,
    { ...profile, password, ...(fixedRole ? {} : { role }) },
    {
      scope: () => (fixedRole ? { role: fixedRole } : {}),
      patch: profile,
      validate: async (doc, ctx) => {
        if (!ctx.key) {
          // CRUD owns the insert. Hash on the document it will save.
          doc.role = fixedRole ?? ctx.body.role
          doc.passwordHash = await bcrypt.hash(ctx.body.password, 12)
        }
      },
      remove: guardAccountArchive,
    },
  )
}
