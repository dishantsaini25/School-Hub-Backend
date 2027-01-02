import { z } from 'zod'
import { id, pages, password, reason, role, text } from './common.validator.js'
import { discoverySchema, exactId, visibility } from './resourceDiscovery.validator.js'

export const email = z.email().max(160).toLowerCase()

const profile = {
  name: text,
  email,
  code: text.optional(),
  phone: z.string().regex(/^\d{10}$/).optional(),
}

const accountFields = { ...profile, password }
const status = z.enum(['active', 'archived', 'all']).default('active')
const accountList = {
  ...pages,
  status,
  q: z.string().trim().min(1).max(180).optional(),
  sort: z.enum(['newest', 'oldest', 'nameAsc', 'nameDesc']).default('newest'),
}
const scopedListQuery = z.strictObject(accountList)
const accountDetailQuery = z.strictObject({ status })

export const listUsersSchema = {
  body: z.strictObject({}),
  query: z.strictObject({ ...accountList, role: role.optional() }),
}

export const getUserSchema = {
  body: z.strictObject({}),
  query: accountDetailQuery,
}

export const createUserSchema = {
  body: z.strictObject({ ...accountFields, role }),
  query: z.strictObject({}),
}

export const inviteAccountSchema = {
  body: z.strictObject({ ...profile, role }),
  query: z.strictObject({}),
}

export const resendInvitationSchema = { body: z.strictObject({}), query: z.strictObject({}) }

export const updateUserSchema = {
  body: z.strictObject(z.object(profile).partial().shape),
  query: z.strictObject({}),
}

export const archiveUserSchema = {
  body: z.strictObject(reason),
  query: z.strictObject({}),
}

export const restoreUserSchema = archiveUserSchema

export const resetUserPasswordSchema = {
  body: z.strictObject({ newPassword: password, ...reason }),
  query: z.strictObject({}),
}

export const listStudentsSchema = {
  body: z.strictObject({}),
  query: scopedListQuery,
}

export const getStudentSchema = {
  body: z.strictObject({}),
  query: accountDetailQuery,
}

export const createStudentSchema = {
  body: z.strictObject(accountFields),
  query: z.strictObject({}),
}

export const updateStudentSchema = {
  body: z.strictObject(z.object(profile).partial().shape),
  query: z.strictObject({}),
}

export const archiveStudentSchema = {
  body: z.strictObject(reason),
  query: z.strictObject({}),
}

export const listTeachersSchema = {
  body: z.strictObject({}),
  query: scopedListQuery,
}

export const getTeacherSchema = {
  body: z.strictObject({}),
  query: accountDetailQuery,
}

export const createTeacherSchema = {
  body: z.strictObject(accountFields),
  query: z.strictObject({}),
}

export const updateTeacherSchema = {
  body: z.strictObject(z.object(profile).partial().shape),
  query: z.strictObject({}),
}

export const archiveTeacherSchema = {
  body: z.strictObject(reason),
  query: z.strictObject({}),
}

export const listParentsSchema = {
  body: z.strictObject({}),
  query: scopedListQuery,
}

export const getParentSchema = {
  body: z.strictObject({}),
  query: accountDetailQuery,
}

export const createParentSchema = {
  body: z.strictObject(accountFields),
  query: z.strictObject({}),
}

export const updateParentSchema = {
  body: z.strictObject(z.object(profile).partial().shape),
  query: z.strictObject({}),
}

export const archiveParentSchema = {
  body: z.strictObject(reason),
  query: z.strictObject({}),
}

export const createParentLinkSchema = {
  body: z.strictObject({ parentId: id, studentId: id, relation: text }),
  query: z.strictObject({}),
}

export const listParentLinksSchema = {
  body: z.strictObject({}),
  query: z.strictObject({}),
}

export const browseParentLinksSchema = discoverySchema({
  ...visibility, id: exactId, parentId: exactId, studentId: exactId,
})

export const archiveParentLinkSchema = {
  body: z.strictObject(reason),
  query: z.strictObject({}),
}

export const updateParentLinkSchema = {
  body: z.strictObject({ relation: text, expectedRelation: text, ...reason }),
  query: z.strictObject({}),
}
