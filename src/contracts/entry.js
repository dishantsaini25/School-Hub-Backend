import { z } from 'zod'

export function entry({ method, path, access, status, output, schema, list = false }) {
  return {
    method,
    path,
    access,
    status,
    output,
    body: z.toJSONSchema(schema.body, { io: 'input' }),
    query: z.toJSONSchema(schema.query, { io: 'input' }),
    list,
  }
}
