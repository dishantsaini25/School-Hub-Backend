import { createHash, randomBytes } from 'node:crypto'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { env, production } from '../config.js'
import { active, check } from '../schema.js'
import { User, Login, ParentLink } from './models.js'

export const secret = () => randomBytes(32).toString('hex')
export const digest = (value) =>
  createHash('sha256').update(value).digest('hex')
export const account = (key, role) =>
  User.findOne({ _id: key, role, ...active })

export async function linked(parentId, studentId) {
  check(
    (await ParentLink.exists({ parentId, studentId, ...active })) &&
      (await account(studentId, 'student')),
    403,
    'Child unavailable',
  )
}

export async function identify(token) {
  let payload
  try {
    payload = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] })
  } catch {
    check(false, 401, 'Sign in again')
  }

  // Check revocation and expiry even if the access token is still valid.
  const session = await Login.exists({
    _id: payload.sid,
    userId: payload.sub,
    ...active,
    expiresAt: { $gt: new Date() },
  })
  const user = check(
    session && (await User.findOne({ _id: payload.sub, ...active })),
    401,
    'Session expired',
  )
  return { id: user.id, role: user.role, name: user.name, sid: payload.sid }
}

const cookie = {
  httpOnly: true,
  secure: production,
  sameSite: 'strict',
  path: '/api/v1/auth',
}
const sessionDurationMs = 7 * 24 * 60 * 60 * 1000

export async function issue(user, res) {
  const token = secret()
  const session = await Login.create({
    userId: user.id,
    tokenHash: digest(token),
    expiresAt: new Date(Date.now() + sessionDurationMs),
  })
  res.cookie('school', token, { ...cookie, maxAge: sessionDurationMs })
  return {
    user,
    accessToken: jwt.sign({ sub: user.id, sid: session.id }, env.JWT_SECRET, {
      algorithm: 'HS256',
      expiresIn: '15m',
    }),
  }
}

export async function login({ body, res }) {
  const user = await User.findOne({ email: body.email, ...active }).select(
    '+passwordHash',
  )
  check(
    user && (await bcrypt.compare(body.password, user.passwordHash)),
    401,
    'Check your login',
  )
  return issue(user, res)
}

export async function refresh({ req, res }) {
  check(req.get('X-Portal') === '1', 403, 'Portal header required')
  // Claim the current session atomically before issuing its replacement.
  const old = check(
    await Login.findOneAndUpdate(
      {
        tokenHash: digest(req.cookies.school || ''),
        expiresAt: { $gt: new Date() },
        ...active,
      },
      { archived: true },
    ),
    401,
    'Sign in again',
  )
  const user = check(await User.findOne({ _id: old.userId, ...active }), 401)
  return issue(user, res)
}

export async function logout({ actor, res, body }) {
  const filter = { userId: actor.id }
  if (body.newPassword) {
    const user = await User.findById(actor.id).select('+passwordHash')
    check(
      await bcrypt.compare(body.currentPassword, user.passwordHash),
      400,
      'Current password incorrect',
    )
    user.passwordHash = await bcrypt.hash(body.newPassword, 12)
    await user.save()
  } else {
    filter._id = actor.sid
  }
  await Login.updateMany(filter, { archived: true })
  res.clearCookie('school', cookie)
  return null
}
