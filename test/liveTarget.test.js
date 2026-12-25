import assert from 'node:assert/strict'
import test from 'node:test'
import { createLiveTargetHandler } from '../src/verification/liveTarget.js'

const target = 'schoolhub_dev_s1'
const nonce = '1234567890abcdef1234567890abcdef'
const path = '/_schoolhub/live-target'
const enabled = { NODE_ENV: 'development', SCHOOLHUB_LIVE_TARGET_VERIFICATION: '1' }

function request({
  env = enabled, db = { readyState: 1, db: { databaseName: target } },
  url = `${path}?target=${target}&nonce=${nonce}`, method = 'GET',
  headers = {}, socket = {},
} = {}) {
  const result = {}
  const req = {
    url, method,
    headers: { host: 'localhost:5000', ...headers },
    socket: { remoteAddress: '::ffff:127.0.0.1', localAddress: '::1', localPort: 5000, ...socket },
  }
  const res = {
    writeHead(status, headers) { Object.assign(result, { status, headers }) },
    end(body) { result.body = JSON.parse(body) },
  }
  createLiveTargetHandler({ env, connection: db })(req, res, (actualReq, actualRes) => {
    assert.equal(actualReq, req)
    assert.equal(actualRes, res)
    result.forwarded = true
  })
  return result
}

test('activation defaults off and requires exact development and opt-in values', () => {
  for (const env of [
    {}, { NODE_ENV: 'development' }, { ...enabled, SCHOOLHUB_LIVE_TARGET_VERIFICATION: '0' },
    { ...enabled, SCHOOLHUB_LIVE_TARGET_VERIFICATION: 'true' },
    ...['production', 'demo', 'staging', 'test', undefined].map((NODE_ENV) => ({ ...enabled, NODE_ENV })),
  ]) {
    const { status, body } = request({ env })
    assert.equal(status, 404)
    assert.deepEqual(body, { error: 'verification_disabled' })
  }
})

test('all four database identities can be verified with fresh uncached responses', () => {
  for (const n of [1, 2, 3, 4]) {
    const target = `schoolhub_dev_s${n}`
    const { status, headers, body } = request({
      url: `${path}?target=${target}&nonce=${nonce}`,
      db: { readyState: 1, db: { databaseName: target }, secret: 'synthetic-private-field' },
    })
    assert.equal(status, 200)
    assert.equal(headers['Cache-Control'], 'no-store')
    assert.equal(headers['Content-Type'], 'application/json')
    assert.deepEqual(body, { verified: true, target, nonce })
  }
})

test('actual connection overrides configured names and rejects unavailable or unsupported identity', () => {
  const env = { ...enabled, MONGODB_URI: 'mongodb://synthetic:secret@private.host/schoolhub_dev_s1' }
  for (const [db, expected] of [
    [{ readyState: 1, name: target, db: { databaseName: 'schoolhub_dev_s2' } }, [409, 'target_mismatch']],
    [{ readyState: 1, db: { databaseName: 'schoolhub_demo' } }, [409, 'unsupported_connection']],
    [{ readyState: 0, db: { databaseName: target } }, [503, 'connection_unavailable']],
    [{ readyState: 2, db: { databaseName: target } }, [503, 'connection_unavailable']],
    [{ readyState: 1, name: target }, [503, 'connection_unavailable']],
    [{ readyState: 1, db: {} }, [503, 'connection_unavailable']],
  ]) {
    const { status, body } = request({ env, db })
    assert.equal(status, expected[0])
    assert.deepEqual(body, { error: expected[1] })
  }
})

test('only the direct loopback listener accepts the verification request', () => {
  for (const [address, host] of [['127.0.0.1', '127.0.0.1:5000'], ['::1', '[::1]:5000']]) {
    assert.equal(request({
      socket: { localAddress: address, remoteAddress: address }, headers: { host },
    }).status, 200)
  }
  for (const options of [
    { socket: { remoteAddress: '192.0.2.12' }, headers: { 'x-forwarded-for': '127.0.0.1' } },
    { socket: { localAddress: '192.0.2.12' } },
    { headers: { host: 'bad.example:5000' } },
    { headers: { host: 'localhost:6000' } },
    ...[
      ['forwarded', 'for=127.0.0.1'], ['x-forwarded-host', 'localhost'],
      ['x-real-ip', '127.0.0.1'], ['via', '1.1 local'], ['origin', 'http://localhost:5173'],
      ['sec-fetch-site', 'same-site'],
    ].map(([key, value]) => ({ headers: { [key]: value } })),
  ]) {
    const { status, body } = request(options)
    assert.equal(status, 403)
    assert.deepEqual(body, { error: 'local_connection_required' })
  }
})

test('unsupported targets, invalid methods and malformed request shapes return only a fixed error', () => {
  for (const options of [
    { method: 'POST' }, { headers: { 'content-length': '42' } }, { headers: { 'transfer-encoding': 'chunked' } },
    ...[path, `${path}?target=schoolhub_demo&nonce=${nonce}`, `${path}?target=${target}&nonce=bad`,
      `${path}?target=${target}&nonce=${nonce}&secret=synthetic-secret`,
      `${path}?target=${target}&nonce=${nonce}?extra`, `${path}?target=${target}&nonce=${nonce}\n`,
    ].map((url) => ({ url })),
  ]) {
    const { status, body } = request(options)
    assert.equal(status, 400)
    assert.deepEqual(body, { error: 'invalid_request' })
  }
})

test('normal application requests including health pass through unchanged', () => {
  for (const url of ['/api/v1/health', '/api/v1/health?probe=1', '/api/v1/auth/me']) {
    assert.deepEqual(request({ url }), { forwarded: true })
  }
})
