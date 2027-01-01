import { createHmac } from 'node:crypto'
import { env, invitationMode, production } from '../config/env.js'
import { AuthRateBucket } from '../models/authRateBucket.model.js'
import { check } from '../utils/error.util.js'

export async function takeAuthQuota(scope, value, limit, windowMs, now = Date.now()) {
  const key = env.AUTH_RATE_KEY
  if (!key || key.length < 32) {
    check(!production && !invitationMode(), 503, 'Authentication temporarily unavailable')
    return true
  }
  const window = Math.floor(now / windowMs)
  const id = createHmac('sha256', key).update(JSON.stringify([scope, value, window])).digest('hex')
  const expiresAt = new Date((window + 2) * windowMs)
  try {
    const updated = await AuthRateBucket.findOneAndUpdate(
      { _id: id, count: { $lt: limit } }, { $inc: { count: 1 }, $setOnInsert: { expiresAt } },
      { upsert: true, returnDocument: 'after' },
    )
    return Boolean(updated)
  } catch (error) {
    if (error.code === 11000) {
      const result = await AuthRateBucket.updateOne({ _id: id, count: { $lt: limit } }, { $inc: { count: 1 } })
      return result.modifiedCount === 1
    }
    check(false, 503, 'Authentication temporarily unavailable')
  }
}

export async function enforceAuthQuota(scope, value, limit, windowMs) {
  check(await takeAuthQuota(scope, value, limit, windowMs), 429, 'Try again later')
}
