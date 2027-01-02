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
