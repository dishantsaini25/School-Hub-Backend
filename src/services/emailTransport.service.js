const brevoEndpoint = 'https://api.brevo.com/v3/smtp/email'
const accepted = (providerMessageId) => ({ kind: 'accepted', providerMessageId })

export function createMockEmailTransport() {
  const inbox = new Map()
  return {
    async sendEmail(message, { requestId, signal }) {
      signal?.throwIfAborted()
      if (!inbox.has(requestId)) {
        if (inbox.size >= 50) inbox.delete(inbox.keys().next().value)
        inbox.set(requestId, { ...message })
      }
      return accepted('mock-' + requestId)
    },
    readInbox() {
      return [...inbox.values()].map((message) => ({ ...message }))
    },
  }
}

export function createBrevoEmailTransport(config, fetcher = globalThis.fetch) {
  const allowed = new Set((config.EMAIL_TEST_RECIPIENTS ?? '').split(',').map((item) => item.trim().toLowerCase()).filter(Boolean))
  const sender = { email: config.EMAIL_FROM_ADDRESS, name: config.EMAIL_FROM_NAME }
  return {
    async sendEmail(message, { requestId, signal }) {
      if (!config.BREVO_API_KEY || !sender.email || !sender.name ||
          (config.NODE_ENV !== 'production' && !allowed.has(message.to.toLowerCase())))
        return { kind: 'rejected', code: 'sender-policy' }
      try {
        const response = await fetcher(brevoEndpoint, {
          method: 'POST', signal, redirect: 'error',
          headers: { 'api-key': config.BREVO_API_KEY, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sender, to: [{ email: message.to, contactPixelTrackingConsent: false }],
            subject: message.subject, textContent: message.text,
            headers: { idempotencyKey: requestId },
          }),
        })
        if (response.status === 201) {
          const result = await response.json()
          if (typeof result?.messageId === 'string' && /^[!-~]{1,200}$/.test(result.messageId))
            return accepted(result.messageId)
          return { kind: 'ambiguous', code: 'invalid-acceptance' }
        }
        if (response.status === 429) {
          const value = Number(response.headers.get('x-sib-ratelimit-reset') ??
            response.headers.get('retry-after'))
          return { kind: 'retryable', code: 'provider-quota',
            retryAfterMs: Number.isFinite(value) && value > 0 ? value * 1000 : undefined }
        }
        if ([400, 401, 403, 404, 405, 415, 422].includes(response.status))
          return { kind: 'rejected', code: 'provider-rejected' }
        return { kind: 'ambiguous', code: 'provider-response' }
      } catch {
        return { kind: 'ambiguous', code: signal?.aborted ? 'timeout' : 'transport' }
      }
    },
  }
}

export function configuredTransport(config) {
  if (config.EMAIL_TRANSPORT === 'mock' && config.NODE_ENV !== 'production') return createMockEmailTransport()
  if (config.EMAIL_TRANSPORT === 'brevo' && config.BREVO_API_KEY && config.BREVO_TRACKING_OPTOUT_CONFIRMED === '1' &&
      config.EMAIL_FROM_ADDRESS && config.EMAIL_FROM_NAME &&
      (config.NODE_ENV === 'production' || config.EMAIL_TEST_RECIPIENTS?.trim()))
    return createBrevoEmailTransport(config)
  return null
}
