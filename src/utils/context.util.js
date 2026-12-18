// Keep authenticated identity separate from client input. Only opt-in flows receive token material.
export function requestContext(req, res, options = {}) {
  const { key, body, query } = res.locals.validated
  const input = { actor: req.actor, key, body, query }
  if (options.refresh === true) {
    input.refreshToken = req.cookies?.school || ''
    input.portalHeader = req.get('X-Portal')
  }
  if (options.applicant === true) {
    input.statusToken = req.get('X-Status-Token')
  }
  return input
}
