import { model } from '../utils/schema.util.js'
import { user } from '../utils/modelRefs.util.js'

export const Login = model(
  'Login',
  {
    userId: user,
    tokenHash: { type: String, select: false, unique: true },
    expiresAt: Date,
  },
  [],
  [[{ expiresAt: 1 }, { expireAfterSeconds: 0 }]],
)
