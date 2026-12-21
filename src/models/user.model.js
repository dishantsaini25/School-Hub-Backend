import { model, choice } from '../utils/schema.util.js'
import { roles } from '../validators/common.validator.js'

export const User = model(
  'User',
  {
    name: String,
    email: { type: String, lowercase: true, unique: true },
    role: choice(roles),
    passwordHash: { type: String, select: false },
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
