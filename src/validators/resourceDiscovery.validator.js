import { z } from 'zod'
import { id, pages, reason, text } from './common.validator.js'

export const visibility = {
  status: z.enum(['active', 'archived', 'all']).default('active'),
}

export const exactId = id.optional()
export const prefix = text.optional()
export const booleanFilter = z.enum(['true', 'false']).transform((value) => value === 'true').optional()

export function discoverySchema(fields = {}, sorts = []) {
  return {
    body: z.strictObject({}),
    query: z.strictObject({
      ...pages,
      ...fields,
      sort: z.enum(['newest', 'oldest', ...sorts]).default('newest'),
    }),
  }
}

export const restoreResourceSchema = {
  body: z.strictObject(reason),
  query: z.strictObject({}),
}

export function dateRange(schema, from = 'dateFrom', to = 'dateTo') {
  return {
    ...schema,
    query: schema.query.refine((value) => !value[from] || !value[to] || value[from] <= value[to], {
      path: [to],
      message: 'End date must not precede start date',
    }),
  }
}
