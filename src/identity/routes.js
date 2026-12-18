import bcrypt from 'bcryptjs'
import { z } from 'zod'
import { Allocation } from '../models/allocation.model.js'
import { Enrollment } from '../models/enrollment.model.js'
import { Section } from '../models/section.model.js'
import { identity } from '../routers/legacy.js'
import { active, check, get, id, password, reason, role, same, text } from '../schema.js'
import { account } from '../services/identity.service.js'
import { email } from '../validators/identity.validator.js'
import { ParentLink } from '../models/parentLink.model.js'
import { User } from '../models/user.model.js'

export { email }

const { crud, route } = identity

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
