import { z } from 'zod'

export const healthSchema = {
  body: z.strictObject({}),
  query: z.strictObject({}),
}
