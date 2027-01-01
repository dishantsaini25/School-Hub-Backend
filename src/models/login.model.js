import { model } from '../utils/schema.util.js'
import { user } from '../utils/modelRefs.util.js'

export const Login = model(
  'Login',
  {
    userId: user,
    tokenHash: { type: String, select: false, unique: true },
    expiresAt: Date,
    'rotation?': { type: Number, min: 0 },
  },
  [],
  [
    // TTL deletion is asynchronous. Authentication must reject expired sessions even before cleanup.
    [{ expiresAt: 1 }, { expireAfterSeconds: 0 }],
    // Account-wide revocation only scans sessions that are still active.
    [{ userId: 1 }, { partialFilterExpression: { archived: false } }],
  ],
)
