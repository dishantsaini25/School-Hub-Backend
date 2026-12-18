import { z } from 'zod'

export const email = z.email().max(160).toLowerCase()
