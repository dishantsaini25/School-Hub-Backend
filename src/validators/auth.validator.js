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
