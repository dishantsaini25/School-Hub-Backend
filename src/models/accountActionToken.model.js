import { choice, model } from '../utils/schema.util.js'
import { user } from '../utils/modelRefs.util.js'

export const AccountActionToken = model('AccountActionToken', {
  userId: user,
  purpose: choice(['invite', 'password-reset', 'email-change']),
  tokenHash: { type: String, unique: true, select: false },
  destinationEmail: { type: String, select: false },
  identityRevision: { type: Number, min: 0 },
  state: choice(['issued', 'consumed', 'revoked']),
  expiresAt: Date,
  'consumedAt?': Date,
  'revokedAt?': Date,
  purgeAt: Date,
}, [], [
  [{ userId: 1, purpose: 1 }, { unique: true, partialFilterExpression: { state: 'issued' } }],
  [{ purgeAt: 1 }, { expireAfterSeconds: 0 }],
])
