import { invitationMode } from '../config/env.js'
import { User } from '../models/user.model.js'
import { check } from '../utils/error.util.js'
import { issueAccountAction, requireEmailDelivery } from './accountAction.service.js'
import { requireIdentityAddress } from './identityClaim.service.js'

export const interactive = { archived: false, activationState: { $ne: 'pending' }, passwordHash: { $type: 'string' } }

// Administrative references lock the same User that can archive or change identity.
export async function guardIdentityReference({ userId, role, allowPending = false, expectedIdentityRevision }) {
  const filter = { _id: userId, role, archived: false }
  Object.assign(filter, allowPending ? {
    $or: [{ activationState: 'pending' }, { passwordHash: { $type: 'string' } }],
  } : interactive)
  if (expectedIdentityRevision !== undefined) {
    filter.identityRevision = expectedIdentityRevision === 0 ? { $in: [null, 0] } : expectedIdentityRevision
  }
  const locked = await User.updateOne(filter, { $inc: { __v: 1 } }, { timestamps: false })
  if (locked.modifiedCount !== 1) return null
  const user = await User.findOne(filter).select('role email identityRevision')
  if (!user) return null
  return { userId: user.id, role: user.role, email: user.email, identityRevision: user.identityRevision ?? 0 }
}

export async function provisionPendingAccount({ actor, role, name, email, code, phone, source, identityClaimId }) {
  check(actor?.id && actor.role === 'admin' && ['admin-invite', 'admission-enrollment'].includes(source), 403)
  check(source !== 'admission-enrollment' || ['student', 'parent'].includes(role), 403)
  check(invitationMode(), 503, 'Invitations unavailable')
  requireEmailDelivery()
  check(!identityClaimId || (source === 'admission-enrollment' && role === 'parent'), 403)
  await requireIdentityAddress(email, identityClaimId)
  const user = await User.create({ role, name, email, code, phone, activationState: 'pending' })
  const invitationExpiresAt = await issueAccountAction(user, 'invite', user.email)
  return { userId: user.id, activationState: user.activationState, invitationExpiresAt }
}
