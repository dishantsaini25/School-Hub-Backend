import { randomUUID } from 'node:crypto'
import { env, validOrigin } from '../config/env.js'
import { EmailOutbox } from '../models/emailOutbox.model.js'
import { check } from '../utils/error.util.js'
import { encryptEmailPayload, validateEmailKey } from '../utils/emailPayload.util.js'
import { configuredTransport } from './emailTransport.service.js'

export const terminalRetentionMs = 30 * 24 * 60 * 60 * 1000

export function emailDeliveryReady(config = env, recipient) {
  try {
    validateEmailKey(config)
    if (!validOrigin(config.PORTAL) || !configuredTransport(config)) return false
    if (recipient && config.EMAIL_TRANSPORT === 'brevo' && config.NODE_ENV !== 'production')
      return config.EMAIL_TEST_RECIPIENTS.split(',').some((email) => email.trim().toLowerCase() === recipient)
    return true
  } catch {
    return false
  }
}

export async function enqueueEmail({ eventKey, templateKey, userId, actionTokenId, recipient, token, expiresAt }, config = env) {
  check(emailDeliveryReady(config, recipient), 503, 'Email delivery unavailable')
  const now = Date.now()
  const metadata = { eventKey, templateKey, templateVersion: 1 }
  const row = await EmailOutbox.create({
    ...metadata, userId, actionTokenId,
    state: 'queued', attemptCount: 0, nextAttemptAt: new Date(now),
    providerRequestId: randomUUID(),
    payload: encryptEmailPayload(metadata, { recipient, token }, config),
    payloadExpiresAt: expiresAt ?? new Date(now + 24 * 60 * 60 * 1000),
    purgeAt: new Date(now + terminalRetentionMs),
  })
  return { outboxId: row.id }
}
