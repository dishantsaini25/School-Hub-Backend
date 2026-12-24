import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { env, production } from '../config/env.js'
import { Login } from '../models/login.model.js'
import { User } from '../models/user.model.js'
import { digest, secret } from '../utils/crypto.util.js'
import { check } from '../utils/error.util.js'
import { active, get } from '../utils/records.util.js'
import { runWrite } from './write.service.js'

// A valid JWT can outlive logout. Check its session ID and owner against the database on each use.
function activeSession(userId, sid) {
  return Login.exists({
    _id: sid,
    userId,
    ...active,
    expiresAt: { $gt: new Date() },
  })
}

export async function identify(token) {
  let payload
  try {
    payload = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] })
  } catch {
    check(false, 401, 'Sign in again')
  }

  // Read the User first so an observed restore is followed by a fresh revocation check.
  const user = check(
    await User.findOne({ _id: payload.sub, ...active }),
    401,
    'Session expired',
  )
  check(await activeSession(payload.sub, payload.sid), 401, 'Session expired')
  return { id: user.id, role: user.role, name: user.name, sid: payload.sid }
}

const cookie = {
  httpOnly: true,
  secure: production,
  sameSite: 'strict',
  path: '/api/v1/auth',
}
const sessionDurationMs = 7 * 24 * 60 * 60 * 1000

// Queue the cookie on this transaction attempt so retries discard earlier refresh secrets.
export async function issue(user, { defer }) {
  const token = secret()
  const session = await Login.create({
    userId: user.id,
    tokenHash: digest(token),
    expiresAt: new Date(Date.now() + sessionDurationMs),
  })
  defer({
    kind: 'setCookie',
    name: 'school',
    value: token,
    options: { ...cookie, maxAge: sessionDurationMs },
  })
  return {
    user,
    accessToken: jwt.sign({ sub: user.id, sid: session.id }, env.JWT_SECRET, {
      algorithm: 'HS256',
      expiresIn: '15m',
    }),
  }
}

export function login(input) {
  return runWrite(input, { action: 'POST /auth/login' }, async (attempt) => {
    const { body } = attempt
    const user = await User.findOne({ email: body.email, ...active }).select(
      '+passwordHash',
    )
    check(
      user && (await bcrypt.compare(body.password, user.passwordHash)),
      401,
      'Check your login',
    )
    // Write the same user as a password change before inserting a new session.
    // On a write conflict the transaction retries, including the password check.
    const result = await User.updateOne(
      { _id: user._id, __v: user.__v, ...active },
      { $inc: { __v: 1 } },
      { timestamps: false },
    )
    check(result.modifiedCount === 1, 401, 'Check your login')
    return issue(user, attempt)
  })
}

export function refresh(input) {
  return runWrite(input, { action: 'POST /auth/refresh' }, async (attempt) => {
    check(attempt.portalHeader === '1', 403, 'Portal header required')
    // Claim the current session atomically before issuing its replacement.
    const old = check(
      await Login.findOneAndUpdate(
        {
          tokenHash: digest(attempt.refreshToken),
          expiresAt: { $gt: new Date() },
          ...active,
        },
        { archived: true },
      ),
      401,
      'Sign in again',
    )
    const user = check(await User.findOne({ _id: old.userId, ...active }), 401)
    return issue(user, attempt)
  })
}

export function logout(input) {
  return runWrite(input, { action: 'POST /auth/logout' }, async ({ actor, defer }) => {
    await Login.updateMany({ userId: actor.id, _id: actor.sid }, { archived: true })
    defer({ kind: 'clearCookie', name: 'school', options: cookie })
    return null
  })
}

export function me({ actor }) {
  return get(User, actor.id)
}

export async function replacePassword(user, password) {
  user.passwordHash = await bcrypt.hash(password, 12)
  await user.save()
  await Login.updateMany({ userId: user.id, ...active }, { archived: true })
}

// Recheck the session inside the transaction before changing credentials and revoking all logins.
export function changePassword(input) {
  return runWrite({ ...input, key: input.actor.id }, { action: 'PATCH /auth/password' }, async ({ actor, body, defer }) => {
    // Authorization ran before the transaction and may predate a retry.
    check(await activeSession(actor.id, actor.sid), 401, 'Session expired')
    const user = check(
      await User.findOne({ _id: actor.id, ...active }).select('+passwordHash'),
      401,
      'Session expired',
    )
    check(
      await bcrypt.compare(body.currentPassword, user.passwordHash),
      400,
      'Current password incorrect',
    )
    await replacePassword(user, body.newPassword)
    defer({ kind: 'clearCookie', name: 'school', options: cookie })
    return null
  })
}
