const path = '/_schoolhub/live-target'
const targets = new Set(['schoolhub_dev_s1', 'schoolhub_dev_s2', 'schoolhub_dev_s3', 'schoolhub_dev_s4'])
const loopback = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])

function reply(res, status, body) {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  res.end(JSON.stringify(body))
}

export function createLiveTargetHandler({ env, connection }) {
  return (req, res, app) => {
    const [pathname, query] = (req.url ?? '').split('?', 2)
    if (pathname !== path) return app(req, res)
    const reject = (status, error) => reply(res, status, { error })
    if (env.NODE_ENV !== 'development' || env.SCHOOLHUB_LIVE_TARGET_VERIFICATION !== '1') {
      return reject(404, 'verification_disabled')
    }

    // Require direct loopback on both ends of the socket. Forwarding headers
    // never grant access, and deployments must keep this path off local proxies.
    const { remoteAddress, localAddress, localPort } = req.socket
    const hosts = ['localhost', '127.0.0.1', '[::1]']
    const validHost = hosts.some((host) =>
      req.headers.host === `${host}:${localPort}` || (localPort === 80 && req.headers.host === host))
    if (!loopback.has(remoteAddress) || !loopback.has(localAddress) || !validHost ||
        Object.keys(req.headers).some((name) => /^(forwarded|via|x-real-ip|origin|x-forwarded-.*|sec-fetch-.*)$/.test(name))) {
      return reject(403, 'local_connection_required')
    }
    if (req.method !== 'GET' || req.headers['transfer-encoding'] ||
        (req.headers['content-length'] && req.headers['content-length'] !== '0')) {
      return reject(400, 'invalid_request')
    }
    const fields = /^target=([a-z0-9_]+)&nonce=([a-f0-9]{32})$/.exec(query ?? '')
    if (!fields || fields[0] !== query || !targets.has(fields[1]) || req.url !== `${path}?${query}`) {
      return reject(400, 'invalid_request')
    }
    const [, target, nonce] = fields

    if (connection.readyState !== 1) return reject(503, 'connection_unavailable')
    const connectedName = connection.db?.databaseName
    if (typeof connectedName !== 'string' || !connectedName) return reject(503, 'connection_unavailable')
    if (!targets.has(connectedName)) return reject(409, 'unsupported_connection')
    if (connectedName !== target) return reject(409, 'target_mismatch')
    return reply(res, 200, { verified: true, target, nonce })
  }
}
