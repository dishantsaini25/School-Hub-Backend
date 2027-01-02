import assert from 'node:assert/strict'
import test from 'node:test'
import { createBrevoEmailTransport, createMockEmailTransport } from '../src/services/emailTransport.service.js'
import { encryptEmailPayload, decryptEmailPayload } from '../src/utils/emailPayload.util.js'

const config = { NODE_ENV: 'test', EMAIL_FROM_ADDRESS: 'sender@example.test', EMAIL_FROM_NAME: 'Demo',
  BREVO_API_KEY: 'synthetic', EMAIL_TEST_RECIPIENTS: 'approved@example.test' }
const message = { to: 'approved@example.test', subject: 'Verify', text: 'Synthetic message' }
const requestId = 'd0fa233b-f320-4a22-9e01-8ba5da994929'

test('the Brevo adapter is fixed to HTTPS and opts the recipient out of tracking', async () => {
  let requests = 0
  const transport = createBrevoEmailTransport(config, async (url, options) => {
    requests++
    assert.equal(url, 'https://api.brevo.com/v3/smtp/email')
    assert.equal(options.redirect, 'error')
    const payload = JSON.parse(options.body)
    assert.equal(payload.to[0].contactPixelTrackingConsent, false)
    assert.equal(payload.headers.idempotencyKey, requestId)
    return globalThis.Response.json({ messageId: '<synthetic@test>' }, { status: 201 })
  })
  assert.equal((await transport.sendEmail({ ...message, to: 'other@example.test' }, { requestId })).kind, 'rejected')
  assert.equal(requests, 0)
  assert.deepEqual(await transport.sendEmail(message, { requestId }),
    { kind: 'accepted', providerMessageId: '<synthetic@test>' })
  assert.equal(requests, 1)
})

test('rate refusal, ambiguous acceptance and deterministic mock results remain distinct', async () => {
  const rate = createBrevoEmailTransport(config, async () =>
    new globalThis.Response(null, { status: 429, headers: { 'x-sib-ratelimit-reset': '60' } }))
  assert.deepEqual(await rate.sendEmail(message, { requestId }),
    { kind: 'retryable', code: 'provider-quota', retryAfterMs: 60_000 })
  const broken = createBrevoEmailTransport(config, async () => globalThis.Response.json({}, { status: 201 }))
  assert.equal((await broken.sendEmail(message, { requestId })).kind, 'ambiguous')
  const mock = createMockEmailTransport()
  assert.deepEqual(await mock.sendEmail(message, { requestId }), await mock.sendEmail(message, { requestId }))
  assert.deepEqual(mock.readInbox(), [message])
})

test('outbox encryption binds the job identity and is independent of key selection for new sends', () => {
  const config = { EMAIL_ACTIVE_KEY_ID: 'old', EMAIL_OUTBOX_KEYS: JSON.stringify({ old: '1'.repeat(64), next: '2'.repeat(64) }) }
  const data = { recipient: 'approved@example.test', token: 'plaintext-proof' }
  const metadata = { eventKey: 'write-1', templateKey: 'invite', templateVersion: 1 }
  const payload = encryptEmailPayload(metadata, data, config)
  assert.ok(!JSON.stringify(payload).includes(data.token))
  assert.deepEqual(decryptEmailPayload(metadata, payload, { ...config, EMAIL_ACTIVE_KEY_ID: 'next' }), data)
  assert.throws(() => decryptEmailPayload({ ...metadata, eventKey: 'write-2' }, payload, config))
})
