import bcrypt from 'bcryptjs'
import { z } from 'zod'
import { Allocation } from '../models/allocation.model.js'
import { Enrollment } from '../models/enrollment.model.js'
import { Section } from '../models/section.model.js'
import { auth, health, identity } from '../routers/legacy.js'
import { active, check, get, id, password, reason, role, same, text } from '../schema.js'
import { account, login, logout, refresh } from './auth.js'
import { ParentLink } from '../models/parentLink.model.js'
import { User } from '../models/user.model.js'

export const email = z.email().max(160).toLowerCase()

const { crud, route } = identity

health.route('GET', '/health', 'public', {}, 'status', () => ({ status: 'up' }))

auth.route(
  'POST',
  '/auth/login',
  'public',
  { email, password },
  'user, accessToken + cookie',
  login,
  { status: 200, limit: 15 },
)

auth.route(
  'POST',
  '/auth/refresh',
  'public',
  {},
  'user, accessToken + cookie',
  refresh,
  { status: 200, limit: 30 },
)

auth.route('POST', '/auth/logout', 'any', {}, 'null', logout, { status: 200 })
auth.route('GET', '/auth/me', 'any', {}, 'User', (ctx) => get(User, ctx.actor.id))

// The password-change branch of logout revokes every session for this user.
auth.route(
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

route(
  'POST',
  '/admin/parent-links',
  'admin',
  { parentId: id, studentId: id, relation: text },
  'ParentLink',
  async ({ body }) => {
    check(
      (await account(body.parentId, 'parent')) &&
        (await account(body.studentId, 'student')),
      400,
      'Check both roles',
    )
    return ParentLink.create(body)
  },
)

route('GET', '/admin/parent-links', 'admin', {}, 'ParentLink[]', () =>
  ParentLink.find(active),
)

route(
  'DELETE',
  '/admin/parent-links/:id',
  'admin',
  reason,
  'ParentLink',
  async ({ key, body }) =>
    (await get(ParentLink, key))
      .set({ archived: true, archiveReason: body.reason })
      .save(),
)
