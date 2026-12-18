import { rateLimit } from 'express-rate-limit'

export const limiter = (limit) =>
  rateLimit({
    windowMs: 60000,
    limit,
    handler: (req, res, next) =>
      next(Object.assign(new Error('Try again later'), { http: 429 })),
  })
