import { z } from 'zod'

export const id = z.string().regex(/^[a-f0-9]{24}$/)
export const date = z.iso.date()
export const text = z.string().trim().min(1).max(180)
export const long = z.string().trim().min(1).max(2000)
export const positive = z.int().min(1).max(100000000)
export const reason = { reason: text }
// bcrypt consumes at most 72 bytes. Multibyte characters can reach that limit before 72 characters.
export const password = z
  .string()
  .min(12)
  .refine((value) => Buffer.byteLength(value) <= 72, 'Maximum 72 bytes')
export const roles = ['admin', 'teacher', 'student', 'parent']
export const role = z.enum(roles)

export const pages = {
  page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
}
