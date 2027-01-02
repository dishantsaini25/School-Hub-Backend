import { z } from 'zod'
import { password } from './common.validator.js'
import { email } from './identity.validator.js'

export const loginSchema = {
  body: z.strictObject({ email, password }),
  query: z.strictObject({}),
}

// The refresh credential travels in the cookie and the portal marker in a header.
export const refreshSchema = {
  body: z.strictObject({}),
  query: z.strictObject({}),
}

export const logoutSchema = {
  body: z.strictObject({}),
  query: z.strictObject({}),
}

export const meSchema = {
  body: z.strictObject({}),
  query: z.strictObject({}),
}

export const changePasswordSchema = {
  body: z.strictObject({ currentPassword: password, newPassword: password }),
  query: z.strictObject({}),
}

const actionToken = z.string().regex(/^[a-f0-9]{64}$/)
const actionSchema = (fields) => ({ body: z.strictObject(fields), query: z.strictObject({}) })
export const acceptInvitationSchema = actionSchema({ token: actionToken, newPassword: password })
export const forgotPasswordSchema = actionSchema({ email })
export const resetPasswordSchema = acceptInvitationSchema
export const emailChangeSchema = actionSchema({ newEmail: email, currentPassword: password })
export const confirmEmailChangeSchema = actionSchema({ token: actionToken })
