const names = Object.freeze({
  subscribe: 'conversation:subscribe',
  unsubscribe: 'conversation:unsubscribe',
  message: 'message:committed',
  notification: 'notification:committed',
  revoked: 'conversation:revoked',
  invalidated: 'session:invalidated',
})

export const realtimeEvents = names
export const realtimeId = (value) => typeof value === 'string' && /^[a-f0-9]{24}$/.test(value)

export function exactPayload(value, fields) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === fields.length && fields.every((field) => Object.hasOwn(value, field))
}

export function createSaturationReporter(stage, { now = Date.now, warn = (...args) => console.warn(...args) } = {}) {
  let nextReport = -Infinity
  let dropped = 0
  return (count = 1) => {
    dropped = Math.min(Number.MAX_SAFE_INTEGER, dropped + count)
    const time = now()
    if (time < nextReport) return
    const total = dropped
    nextReport = time + 60_000
    dropped = 0
    warn('Realtime hints dropped due to capacity', { stage, dropped: total })
  }
}
