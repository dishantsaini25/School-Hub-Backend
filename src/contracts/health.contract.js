import { healthSchema } from '../validators/health.validator.js'
import { entry } from './entry.js'

export const healthContract = [
  entry({
    method: 'GET',
    path: '/health',
    access: 'public',
    status: 200,
    output: 'status',
    schema: healthSchema,
  }),
  entry({ method: 'GET', path: '/ready', access: 'public', status: 200, output: 'status', schema: healthSchema }),
]
