import 'dotenv/config'

export const env = process.env
export const production = env.NODE_ENV === 'production'
export const origins = [env.PORTAL, env.SITE]
export const invitationMode = (config = env) => config.ACCOUNT_PROVISIONING_MODE === 'invite'
export const validPortalProxySecret = (value) => typeof value === 'string' && /^[\x21-\x7e]{32,256}$/.test(value)

// Origin checks compare exact strings, so a path or trailing slash would break matching.
export function validOrigin(origin, isProduction = production) {
  if (!origin || !URL.canParse(origin)) return false
  const url = new URL(origin)
  return (
    url.origin === origin &&
    (url.protocol === 'https:' || (!isProduction && url.protocol === 'http:'))
  )
}

const realtimeLimits = {
  REALTIME_CONNECTION_LIMIT: [128, 2, 1024],
  REALTIME_ACCOUNT_LIMIT: [4, 1, 32],
  REALTIME_SESSION_LIMIT: [2, 1, 16],
  REALTIME_HANDSHAKE_LIMIT: [16, 1, 128],
  REALTIME_HANDSHAKE_TIMEOUT_MS: [5000, 100, 7000],
}

export function realtimeCapacity(config = env) {
  const values = Object.entries(realtimeLimits).map(([key, [fallback, min, max]]) => {
    const raw = config[key] ?? String(fallback)
    const value = Number(raw)
    if (!/^[1-9][0-9]*$/.test(raw) || !Number.isInteger(value) || value < min || value > max)
      throw new Error('Invalid realtime capacity setting: ' + key)
    return value
  })
  const [global, account, session, handshakes, timeoutMs] = values
  if (session > account || account >= global || handshakes > global)
    throw new Error('Invalid realtime capacity relationship')
  return { global, account, session, handshakes, timeoutMs }
}
