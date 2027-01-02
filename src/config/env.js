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
