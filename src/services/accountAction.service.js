import { randomInt, randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import bcrypt from 'bcryptjs'
import { env, invitationMode } from '../config/env.js'
import { AccountActionToken } from '../models/accountActionToken.model.js'
import { User } from '../models/user.model.js'
import { digest, secret } from '../utils/crypto.util.js'
import { check } from '../utils/error.util.js'
import { audit } from './audit.service.js'
import { runWrite } from './write.service.js'
import { interactive, provisionPendingAccount } from './accountProvisioning.service.js'
import { replacePassword, requireCurrentSession, revokeSessions } from './auth.service.js'
import { enforceAuthQuota, takeAuthQuota } from './authRateLimit.service.js'
import { emailDeliveryReady, enqueueEmail } from './emailOutbox.service.js'

const durations = { invite: 86_400_000, 'password-reset': 900_000, 'email-change': 1_800_000 }
const invalidLink = () => check(false, 400, 'This link is unavailable')
const accepted = { accepted: true }

export function requireEmailDelivery(recipient) {
  check(emailDeliveryReady(env, recipient), 503, 'Email delivery unavailable')
}

export function revokeAccountActions(userId, purpose) {
  return AccountActionToken.updateMany({
    userId, state: 'issued', ...(purpose && { purpose }),
  }, { $set: { state: 'revoked', revokedAt: new Date() } })
}

export async function issueAccountAction(user, purpose, destinationEmail) {
  requireEmailDelivery(destinationEmail)
  const now = Date.now()
  // Serialize across concurrent issuance, even when the old proof has already expired.
  const locked = await User.updateOne({ _id: user._id, archived: false },
    { $inc: { __v: 1 } }, { timestamps: false })
  check(locked.modifiedCount === 1, 409, 'Account unavailable')
  await revokeAccountActions(user.id, purpose)
  const token = secret()
  const expiresAt = new Date(now + durations[purpose])
  const record = await AccountActionToken.create({
    userId: user.id, purpose, destinationEmail, identityRevision: user.identityRevision ?? 0,
    tokenHash: digest(token), state: 'issued', expiresAt, purgeAt: new Date(+expiresAt + 7 * 86_400_000),
  })
  await enqueueEmail({
    eventKey: 'account-action/' + record.id, templateKey: purpose, recipient: destinationEmail,
    expiresAt, token, userId: user.id, actionTokenId: record.id,
  })
  return expiresAt
}

async function adminStillEligible(actor) {
  await requireCurrentSession(actor)
  check(await User.exists({ _id: actor.id, role: 'admin', ...interactive }), 403, 'Role denied')
}

export async function inviteAccount(input) {
  await enforceAuthQuota('invite-admin', input.actor.id, 20, 3_600_000)
  await enforceAuthQuota('invite-destination', input.body.email, 3, 3_600_000)
  return runWrite(input, { action: 'POST /admin/users/invitations', auditMode: 'custom' }, async ({ actor, body }) => {
    await adminStillEligible(actor)
    const result = await provisionPendingAccount({ ...body, actor, source: 'admin-invite' })
    await audit(actor, 'POST /admin/users/invitations', result.userId)
    return result
  })
}

export async function resendInvitation(input) {
  check(invitationMode(), 503, 'Invitations unavailable')
  requireEmailDelivery()
  const target = check(await User.findOne({ _id: input.key, archived: false, activationState: 'pending' }),
    404, 'Account unavailable')
  await enforceAuthQuota('invite-admin', input.actor.id, 20, 3_600_000)
  await enforceAuthQuota('invite-destination', target.email, 3, 3_600_000)
  return runWrite(input, { action: 'POST /admin/users/:id/invitations/resend' }, async ({ actor, key }) => {
    await adminStillEligible(actor)
    const user = check(await User.findOne({ _id: key, archived: false, activationState: 'pending', email: target.email }),
      404, 'Account unavailable')
    const recent = await AccountActionToken.exists({
      userId: key, purpose: 'invite', createdAt: { $gt: new Date(Date.now() - 60_000) },
    })
    check(!recent, 429, 'Try again later')
    const invitationExpiresAt = await issueAccountAction(user, 'invite', user.email)
    return { userId: user.id, activationState: 'pending', invitationExpiresAt }
  })
}

export async function forgotPassword(input) {
  const start = Date.now()
  try {
    requireEmailDelivery()
    await enforceAuthQuota('forgot-network', input.network, 10, 900_000)
    if (await takeAuthQuota('forgot-email', input.body.email, 3, 3_600_000)) {
      let writeStage
      try {
        await runWrite(input, { action: 'POST /auth/forgot-password', auditMode: 'custom' }, async ({ body }) => {
          // A retry starts with a fresh eligibility read. Preserve errors from shared infrastructure.
          writeStage = undefined
          const user = await User.findOne({ email: body.email, ...interactive, emailVerifiedAt: { $type: 'date' } })
          if (!user || !emailDeliveryReady(env, user.email)) return
          writeStage = 'issue'
          await issueAccountAction(user, 'password-reset', user.email)
          writeStage = 'audit'
          await audit(null, 'POST /auth/forgot-password', user.id)
          writeStage = 'commit'
        })
      } catch (error) {
        if (!writeStage) throw error
        console.error('Account recovery write failed', writeStage)
      }
    }
    return accepted
  } finally {
    await delay(Math.max(0, 300 + randomInt(0, 51) - (Date.now() - start)))
  }
}

async function consume(input, purpose, action, work) {
  await enforceAuthQuota('account-proof-network', input.network, 20, 900_000)
  try {
    return await runWrite(input, { action, auditMode: 'custom' }, async ({ body }) => {
      const now = new Date()
      const record = await AccountActionToken.findOneAndUpdate({
        tokenHash: digest(body.token), purpose, state: 'issued', expiresAt: { $gt: now },
      }, { $set: { state: 'consumed', consumedAt: now } }).select('+destinationEmail')
      if (!record) invalidLink()
      const user = await User.findOne({ _id: record.userId, archived: false })
        .select('+passwordHash +pendingEmail')
      if (!user || (user.identityRevision ?? 0) !== record.identityRevision) invalidLink()
      const expected = purpose === 'email-change' ? user.pendingEmail?.email : user.email
      if (expected !== record.destinationEmail) invalidLink()
      await work(user, body, now)
      await audit({ id: user.id }, action, user.id)
      return null
    })
  } catch (error) {
    if (error.code === 11000) invalidLink()
    throw error
  }
}

export function acceptInvitation(input) {
  return consume(input, 'invite', 'POST /auth/accept-invitation', async (user, body, now) => {
    if (user.activationState !== 'pending') invalidLink()
    user.activationState = 'active'
    user.activatedAt = now
    user.emailVerifiedAt = now
    user.identityRevision = (user.identityRevision ?? 0) + 1
    user.passwordHash = await bcrypt.hash(body.newPassword, 12)
    await user.save()
    await revokeAccountActions(user.id)
  })
}

export function resetPassword(input) {
  return consume(input, 'password-reset', 'POST /auth/reset-password', async (user, body) => {
    if (!user.emailVerifiedAt || user.activationState === 'pending' || !user.passwordHash) invalidLink()
    await replacePassword(user, body.newPassword)
  })
}

export async function requestEmailChange(input) {
  requireEmailDelivery()
  await enforceAuthQuota('email-change-actor', input.actor.id, 3, 3_600_000)
  return runWrite({ ...input, key: input.actor.id }, { action: 'POST /auth/email-change' }, async ({ actor, body }) => {
    await requireCurrentSession(actor)
    const user = check(await User.findOne({ _id: actor.id, ...interactive }).select('+passwordHash +pendingEmail'),
      401, 'Session expired')
    check(await bcrypt.compare(body.currentPassword, user.passwordHash), 400, 'Current password incorrect')
    check(user.emailVerifiedAt || body.newEmail === user.email, 409, 'Verify your current email first')
    if (!emailDeliveryReady(env, body.newEmail)) return accepted
    user.pendingEmail = { email: body.newEmail, requestedAt: new Date() }
    await user.save()
    await issueAccountAction(user, 'email-change', body.newEmail)
    return accepted
  })
}

export function confirmEmailChange(input) {
  return consume(input, 'email-change', 'POST /auth/confirm-email-change', async (user, _body, now) => {
    if (user.activationState === 'pending' || !user.passwordHash) invalidLink()
    const previous = user.email
    const wasVerified = Boolean(user.emailVerifiedAt)
    user.email = user.pendingEmail.email
    user.emailVerifiedAt = now
    user.pendingEmail = undefined
    if (previous !== user.email) user.identityRevision = (user.identityRevision ?? 0) + 1
    await user.save()
    if (previous !== user.email) {
      await revokeSessions(user.id)
      await revokeAccountActions(user.id)
      if (wasVerified && emailDeliveryReady(env, previous)) {
        await enqueueEmail({ eventKey: 'credential-notice/' + randomUUID(), templateKey: 'email-changed',
          recipient: previous, userId: user.id })
      }
    }
  })
}
