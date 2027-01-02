import mongoose from 'mongoose'
import { model, choice } from '../utils/schema.util.js'
import { roles } from '../validators/common.validator.js'

export const User = model(
  'User',
  {
    name: String,
    email: { type: String, lowercase: true, unique: true },
    role: choice(roles),
    'passwordHash?': { type: String, select: false },
    'activationState?': choice(['pending', 'active']),
    'activatedAt?': Date,
    'emailVerifiedAt?': Date,
    'pendingEmail?': { type: new mongoose.Schema({
      email: { type: String, required: true },
      requestedAt: { type: Date, required: true },
    }, { _id: false, strict: 'throw' }), select: false },
    'identityRevision?': { type: Number, min: 0 },
    'code?': String,
    'phone?': String,
  },
  [],
  [
    [
      // Only string codes participate. Archiving a user does not release a code within that role.
      { role: 1, code: 1 },
      {
        unique: true,
        partialFilterExpression: { code: { $type: 'string' } },
      },
    ],
  ],
)

User.schema.path('passwordHash').required(function requiresPassword() {
  return this.activationState !== 'pending'
})

const { transform } = User.schema.options.toJSON
User.schema.options.toJSON.transform = (doc, output) => {
  delete output.pendingEmail
  delete output.identityRevision
  delete output.activationState
  delete output.activatedAt
  delete output.emailVerifiedAt
  return transform(doc, output)
}

// Only callers returning an authorized account profile opt into lifecycle metadata.
export function accountResponse(user) {
  return {
    ...user.toJSON(),
    activationState: user.activationState ?? 'active',
    emailVerified: Boolean(user.emailVerifiedAt),
  }
}
