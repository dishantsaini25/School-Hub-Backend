import { AsyncLocalStorage } from 'node:async_hooks'
import { createSaturationReporter, exactPayload, realtimeEvents, realtimeId } from '../realtime/events.js'
import { transaction } from '../config/database.js'
import { audit } from './audit.service.js'

const realtimeAttempt = new AsyncLocalStorage()
let publisher
let activePublications = 0
const reportEffectSaturation = createSaturationReporter('transaction-effects')
const reportPublicationSaturation = createSaturationReporter('post-commit-publication')

export function setCommittedEventPublisher(publish) {
  publisher = publish
}

export function deferCommittedEvent(name, payload, recipient) {
  const attempt = realtimeAttempt.getStore()
  if (!attempt) return
  const message = name === realtimeEvents.message
  const notification = name === realtimeEvents.notification
  const keys = message ? ['conversationId', 'messageId'] : ['notificationId']
  if ((!message && !notification) || !exactPayload(payload, keys) ||
    !keys.every((key) => realtimeId(payload[key])) || (notification && !realtimeId(recipient))) return
  const key = name + ':' + (message ? payload.messageId : payload.notificationId)
  if (attempt.events.has(key)) return
  if (attempt.events.size >= 256) {
    attempt.dropped = Math.min(Number.MAX_SAFE_INTEGER, attempt.dropped + 1)
    return
  }
  attempt.events.set(key, { name, payload, recipient })
}

function publishCommitted(attempt) {
  const publish = publisher
  if (!publish || !attempt) return
  if (attempt.dropped) reportEffectSaturation(attempt.dropped)
  if (!attempt.events.size) return
  if (activePublications >= 8) return reportPublicationSaturation(attempt.events.size)
  activePublications++
  void Promise.resolve().then(async () => {
    for (const event of attempt.events.values()) {
      try {
        await publish(event.name, event.payload, event.recipient)
      } catch {
        console.warn('Committed realtime event publication failed')
      }
    }
  }).finally(() => { activePublications-- })
}

// Callbacks treat input as read-only, use fresh attempt-local state, and await
// database operations sequentially. External effects belong after commit.
export async function runWrite(input, { action, auditMode = 'standard' }, work) {
  if (auditMode !== 'standard' && auditMode !== 'custom')
    throw new TypeError('Unsupported audit mode')

  const staged = new WeakMap()
  const outcome = await transaction(async () => {
    // MongoDB may rerun this callback. Only the winning attempt's deferred effects reach the controller.
    const effects = []
    const realtime = { events: new Map(), dropped: 0 }
    function defer(effect) {
      if (
        !effect ||
        typeof effect !== 'object' ||
        Array.isArray(effect) ||
        effect.name !== 'school' ||
        !effect.options ||
        typeof effect.options !== 'object' ||
        Array.isArray(effect.options)
      )
        throw new TypeError('Invalid cookie effect')
      if (effect.kind === 'setCookie') {
        if (typeof effect.value !== 'string')
          throw new TypeError('Invalid cookie effect')
      } else if (effect.kind !== 'clearCookie') {
        throw new TypeError('Unsupported response effect')
      }
      effects.push(effect)
    }

    const data = await realtimeAttempt.run(realtime, () => work({ ...input, defer }))
    // Custom workflows write their own audit with domain details inside work. A second entry would double-count the action.
    if (auditMode === 'standard') {
      await audit(
        input.actor,
        action,
        input.key || data?._id?.toString(),
        input.body?.reason,
      )
    }
    const result = { data, effects }
    staged.set(result, realtime)
    return result
  })
  publishCommitted(staged.get(outcome))
  return outcome
}
