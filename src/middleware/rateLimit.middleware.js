import { ipKeyGenerator, rateLimit } from 'express-rate-limit'

// Each call creates a separate quota. Keep the resulting middleware attached across requests.
export const limiter = (limit) =>
  rateLimit({
    windowMs: 60000,
    limit,
    keyGenerator: (req) => ipKeyGenerator(req.schoolNetwork ?? req.ip ?? 'unknown'),
    handler: (req, res, next) =>
      next(Object.assign(new Error('Try again later'), { http: 429 })),
  })
