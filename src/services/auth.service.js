import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { randomUUID } from 'node:crypto'
import { ipKeyGenerator } from 'express-rate-limit'
import { env, production } from '../config/env.js'
import { Login } from '../models/login.model.js'
import { User } from '../models/user.model.js'
import { digest, secret } from '../utils/crypto.util.js'
import { check } from '../utils/error.util.js'
import { active, get } from '../utils/records.util.js'
import { runWrite } from './write.service.js'
import { interactive } from './accountProvisioning.service.js'
import { revokeAccountActions } from './accountAction.service.js'
import { emailDeliveryReady, enqueueEmail } from './emailOutbox.service.js'
import { enforceAuthQuota, takeAuthQuota } from './authRateLimit.service.js'

const objectId = /^[a-f0-9]{24}$/
const dummyHash = bcrypt.hashSync(secret(), 12)
const liveSession = (userId, sid) => ({ _id: sid, userId, ...active, expiresAt: { $gt: new Date() } })
const atRotation = (rot) => rot === 0 ? { $in: [null, 0] } : rot

export async function requireCurrentSession(actor) {
  check(await Login.exists({ ...liveSession(actor.id, actor.sid), rotation: atRotation(actor.rot ?? 0) }),
    401, 'Session expired')
}

async function authenticate(token, allowEarlierRotation = false) {
  let payload
  try {
    payload = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] })
  } catch {
    check(false, 401, 'Sign in again')
  }
  const rot = payload?.rot ?? 0
  check(objectId.test(payload?.sub ?? '') && objectId.test(payload?.sid ?? '') &&
    Number.isSafeInteger(rot) && rot >= 0 && Number.isFinite(payload.exp), 401, 'Sign in again')

  // Read the User first so an observed restore is followed by a fresh revocation check.
  const user = check(
    await User.findOne({ _id: payload.sub, ...interactive }),
    401,
    'Session expired',
  )
  const session = await Login.findOne(liveSession(payload.sub, payload.sid)).select('rotation expiresAt')
  const current = session?.rotation ?? 0
  check(session && (current === rot || (allowEarlierRotation && current > rot)), 401, 'Session expired')
  return {
    id: user.id, role: user.role, name: user.name, sid: payload.sid, rot,
    expiresAt: new Date(Math.min(payload.exp * 1000, +session.expiresAt)),
  }
}

export const identify = (token) => authenticate(token)
export const identifyForCurrentDeviceLogout = (token) => authenticate(token, true)

export async function identifyForRealtime(token) {
  const { id, role, sid, rot, expiresAt } = await identify(token)
  return { userId: id, role, sessionId: sid, rotation: rot, expiresAt }
}

const cookie = {
  httpOnly: true,
  secure: production,
  sameSite: 'strict',
  path: '/api/v1/auth',
}
const sessionDurationMs = 7 * 24 * 60 * 60 * 1000

// Queue the cookie on this transaction attempt so retries discard earlier refresh secrets.
function issue(user, session, token, { defer }) {
  defer({
    kind: 'setCookie',
    name: 'school',
    value: token,
    options: { ...cookie, maxAge: sessionDurationMs },
  })
  return {
    user,
    accessToken: jwt.sign({ sub: user.id, sid: session.id, rot: session.rotation ?? 0 }, env.JWT_SECRET, {
      algorithm: 'HS256',
      expiresIn: '15m',
    }),
  }
}

export async function login(input) {
  const network = ipKeyGenerator(input.network)
  const pair = [input.body.email, network]
  const now = Date.now()
  await enforceAuthQuota('login-network', network, 15, 60_000)
  check(await takeAuthQuota('login-email-network', pair, 5, 900_000, now), 401, 'Check your login')
  const underAccountThreshold = await takeAuthQuota('login-email', input.body.email, 10, 900_000, now)
  // During account-wide pressure, an independent network still gets one attempt.
  check(underAccountThreshold || await takeAuthQuota('login-email-pressure-network', pair, 1, 900_000, now),
    401, 'Check your login')
  return runWrite(input, { action: 'POST /auth/login' }, async (attempt) => {
    const { body } = attempt
    const user = await User.findOne({ email: body.email, ...interactive }).select(
      '+passwordHash',
    )
    const matches = await bcrypt.compare(body.password, user?.passwordHash ?? dummyHash)
    check(
      user && matches,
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
    const token = secret()
    const session = await Login.create({
      userId: user.id, rotation: 0, tokenHash: digest(token),
      expiresAt: new Date(Date.now() + sessionDurationMs),
    })
    return issue(user, session, token, attempt)
  })
}

export async function refresh(input) {
  await enforceAuthQuota('refresh-network', input.network, 30, 60_000)
  return runWrite(input, { action: 'POST /auth/refresh' }, async (attempt) => {
    check(attempt.portalHeader === '1', 403, 'Portal header required')
    const token = secret()
    // A stable row makes refresh and revocation contend on the same write.
    const current = check(
      await Login.findOneAndUpdate(
        {
          tokenHash: digest(attempt.refreshToken),
          expiresAt: { $gt: new Date() },
          ...active,
        },
        { $set: { tokenHash: digest(token), expiresAt: new Date(Date.now() + sessionDurationMs) },
          $inc: { rotation: 1 } },
        { returnDocument: 'after' },
      ),
      401,
      'Sign in again',
    )
    const user = check(await User.findOne({ _id: current.userId, ...interactive }), 401, 'Sign in again')
    return issue(user, current, token, attempt)
  })
}

export function logout(input) {
  return runWrite(input, { action: 'POST /auth/logout' }, async ({ actor, defer }) => {
    await Login.updateOne({ userId: actor.id, _id: actor.sid, ...active }, { archived: true })
    defer({ kind: 'clearCookie', name: 'school', options: cookie })
    return null
  })
}

export function logoutAll(input) {
  return runWrite({ ...input, key: input.actor.id }, { action: 'POST /auth/logout-all' }, async ({ actor, defer }) => {
    await requireCurrentSession(actor)
    const result = await User.updateOne({ _id: actor.id, ...interactive }, { $inc: { __v: 1 } }, { timestamps: false })
    check(result.modifiedCount === 1, 401, 'Session expired')
    await revokeSessions(actor.id)
    defer({ kind: 'clearCookie', name: 'school', options: cookie })
    return null
  })
}

export function me({ actor }) {
  return get(User, actor.id)
}

export const revokeSessions = (userId) => Login.updateMany({ userId, ...active }, { archived: true })

export async function replacePassword(user, password, eventId = randomUUID()) {
  user.passwordHash = await bcrypt.hash(password, 12)
  user.pendingEmail = undefined
  await user.save()
  await revokeSessions(user.id)
  await revokeAccountActions(user.id, 'password-reset')
  await revokeAccountActions(user.id, 'email-change')
  if (user.emailVerifiedAt && emailDeliveryReady(env, user.email)) {
    await enqueueEmail({ eventKey: 'credential-notice/' + eventId, templateKey: 'password-changed',
      recipient: user.email, userId: user.id })
  }
}

// Recheck the session inside the transaction before changing credentials and revoking all logins.
export function changePassword(input) {
  return runWrite({ ...input, key: input.actor.id }, { action: 'PATCH /auth/password' }, async ({ actor, body, defer }) => {
    // Authorization ran before the transaction and may predate a retry.
    await requireCurrentSession(actor)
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
