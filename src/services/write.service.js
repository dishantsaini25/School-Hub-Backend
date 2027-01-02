import { AsyncLocalStorage } from 'node:async_hooks'
import { exactPayload, realtimeEvents, realtimeId } from '../realtime/events.js'
import { transaction } from '../config/database.js'
import { audit } from './audit.service.js'

const realtimeAttempt = new AsyncLocalStorage()
let publisher
let activePublications = 0

export function setCommittedEventPublisher(publish) {
  publisher = publish
}

export function deferCommittedEvent(name, payload, recipient) {
  const events = realtimeAttempt.getStore()
  if (!events || events.size >= 256) return
  const message = name === realtimeEvents.message
  const notification = name === realtimeEvents.notification
  const keys = message ? ['conversationId', 'messageId'] : ['notificationId']
  if ((!message && !notification) || !exactPayload(payload, keys) ||
    !keys.every((key) => realtimeId(payload[key])) || (notification && !realtimeId(recipient))) return
  events.set(name + ':' + (message ? payload.messageId : payload.notificationId), { name, payload, recipient })
}

function publishCommitted(events) {
  const publish = publisher
  if (!publish || !events.length || activePublications >= 8) return
  activePublications++
  void Promise.resolve().then(async () => {
    for (const event of events) {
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
    const realtime = new Map()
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
    staged.set(result, [...realtime.values()])
    return result
  })
  publishCommitted(staged.get(outcome) ?? [])
  return outcome
}
