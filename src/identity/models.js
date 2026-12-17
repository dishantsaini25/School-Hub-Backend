import { model, ref, choice, roles } from '../schema.js'

export const user = ref('User')

export const User = model(
  'User',
  {
    name: String,
    email: { type: String, lowercase: true, unique: true },
    role: choice(roles),
    passwordHash: { type: String, select: false },
    academicScheduleVersion: { type: Number, default: 0 },
    'code?': String,
    'phone?': String,
  },
  [],
  [
    [
      { role: 1, code: 1 },
      {
        unique: true,
        partialFilterExpression: { code: { $type: 'string' } },
      },
    ],
  ],
)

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

export const ParentLink = model(
  'ParentLink',
  { studentId: user, parentId: user, relation: String },
  ['studentId parentId'],
)

export const Audit = model(
  'Audit',
  {
    'actorId?': user,
    action: String,
    'target?': String,
    'reason?': String,
    'before?': String,
  },
  [],
  [[{ createdAt: -1 }, {}]],
)
