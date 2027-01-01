import { randomUUID } from 'node:crypto'
import { env } from '../config/env.js'
import { AccountActionToken } from '../models/accountActionToken.model.js'
import { EmailOutbox } from '../models/emailOutbox.model.js'
import { decryptEmailPayload } from '../utils/emailPayload.util.js'
import { terminalRetentionMs } from './emailOutbox.service.js'
import { renderTemplate } from './emailTemplates.service.js'
import { configuredTransport } from './emailTransport.service.js'

const delays = [30_000, 120_000, 300_000, 600_000]
const clearLease = { leaseId: '', leaseUntil: '', dispatchStartedAt: '' }
const clearPayload = { ...clearLease, payload: '', payloadExpiresAt: '' }
const providerCodes = new Set(['timeout', 'transport', 'provider-response', 'invalid-acceptance',
  'provider-quota', 'provider-rejected', 'sender-policy'])

function terminal(state, code, now) {
  return { $set: { state, failureCode: code, purgeAt: new Date(+now + terminalRetentionMs) }, $unset: { ...clearPayload } }
}

export function createEmailWorker({ config = env, transport = configuredTransport(config), clock = Date.now } = {}) {
  let flight
  async function clean(now) {
    await EmailOutbox.updateMany({
      state: 'leased', leaseUntil: { $lte: now }, dispatchStartedAt: { $exists: true },
    }, terminal('ambiguous', 'lease-expired-after-dispatch', now))
    await EmailOutbox.updateMany({
      payloadExpiresAt: { $lte: now },
      $or: [{ state: 'queued' }, { state: 'leased', leaseUntil: { $lte: now } }],
    }, terminal('cancelled', 'payload-expired', now))
    await EmailOutbox.updateMany({
      payloadExpiresAt: { $lte: now }, state: { $in: ['accepted', 'ambiguous', 'failed', 'cancelled'] },
    }, { $unset: clearPayload })
  }

  async function sendOne() {
    const now = new Date(clock())
    const row = await EmailOutbox.findOneAndUpdate({
      payloadExpiresAt: { $gt: now }, attemptCount: { $lt: 5 },
      $or: [
        { state: 'queued', nextAttemptAt: { $lte: now } },
        { state: 'leased', leaseUntil: { $lte: now }, dispatchStartedAt: { $exists: false } },
      ],
    }, { $set: { state: 'leased', leaseId: randomUUID(), leaseUntil: new Date(+now + 30_000) } },
    { sort: { nextAttemptAt: 1, _id: 1 }, returnDocument: 'after' }).select('+payload')
    if (!row) return false

    const owner = { _id: row._id, leaseId: row.leaseId, state: 'leased' }
    const finish = (update) => EmailOutbox.updateOne(owner, update)
    if (row.actionTokenId && !(await AccountActionToken.exists({
      _id: row.actionTokenId, state: 'issued', expiresAt: { $gt: new Date(clock()) },
    }))) {
      await finish(terminal('cancelled', 'proof-unavailable', new Date(clock())))
      return true
    }
    let message
    try {
      const { recipient, token } = decryptEmailPayload(row, row.payload, config)
      message = { to: recipient, ...renderTemplate(row.templateKey, row.templateVersion, { token }, config.PORTAL) }
    } catch {
      await finish(terminal('failed', 'payload-unavailable', new Date(clock())))
      return true
    }
    const started = new Date(clock())
    if (!(await EmailOutbox.updateOne({
      ...owner, leaseUntil: { $gt: started }, payloadExpiresAt: { $gt: started },
    }, { $set: { dispatchStartedAt: started }, $inc: { attemptCount: 1 } })).modifiedCount) return true
    let result
    try {
      result = await transport.sendEmail(message, {
        requestId: row.providerRequestId, signal: globalThis.AbortSignal.timeout(10_000),
      })
    } catch {
      result = { kind: 'ambiguous', code: 'transport' }
    }
    const ended = new Date(clock())
    const code = providerCodes.has(result?.code) ? result.code : 'provider-response'
    if (result?.kind === 'accepted') {
      const update = terminal('accepted', '', ended)
      Object.assign(update.$set, { providerMessageId: result.providerMessageId, acceptedAt: ended })
      delete update.$set.failureCode
      update.$unset.failureCode = ''
      await finish(update)
      return true
    }
    const retryAt = new Date(+ended + Math.max(delays[row.attemptCount] ?? 0, result?.retryAfterMs ?? 0))
    if (result?.kind === 'retryable' && row.attemptCount + 1 < 5 && retryAt < row.payloadExpiresAt) {
      await finish({ $set: { state: 'queued', nextAttemptAt: retryAt, failureCode: code }, $unset: clearLease })
    } else {
      await finish(terminal(['retryable', 'rejected'].includes(result?.kind) ? 'failed' : 'ambiguous', code, ended))
    }
    return true
  }

  async function processBatch(limit) {
    await clean(new Date(clock()))
    let processed = 0
    if (transport) while (processed < limit && await sendOne()) processed += 1
    return processed
  }

  return {
    drain(limit = 10) {
      flight ??= processBatch(Math.max(1, Math.min(20, limit))).finally(() => { flight = undefined })
      return flight
    },
  }
}

export function startEmailWorker() {
  const worker = createEmailWorker()
  const tick = () => worker.drain().catch(() => console.error('Email outbox drain failed'))
  const timer = setInterval(tick, 15_000)
  timer.unref()
  void tick()
  return () => clearInterval(timer)
}
