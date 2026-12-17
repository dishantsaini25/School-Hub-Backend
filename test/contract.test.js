import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { devNull } from 'node:os'
import test from 'node:test'

Object.assign(process.env, {
  DOTENV_PATH: devNull,
  NODE_ENV: 'test',
  MONGODB_URI: '',
  JWT_SECRET: randomBytes(32).toString('hex'),
  PORTAL: 'http://localhost:5173',
  SITE: 'http://localhost:3000',
  RAZORPAY_KEY_ID: '',
})

await import('../src/app.js')
const { contract } = await import('../src/http.js')

test('combined API contract has 113 unique operations and one health route', () => {
  const keys = contract.map(({ method, path }) => method + ' ' + path)
  assert.equal(keys.length, 113)
  assert.equal(new Set(keys).size, keys.length)
  assert.equal(keys.filter((key) => key === 'GET /health').length, 1)
  assert.deepEqual(
    keys.filter((key) => key.endsWith(' /health') || key.includes(' /auth/')).sort(),
    [
      'GET /auth/me',
      'GET /health',
      'PATCH /auth/password',
      'POST /auth/login',
      'POST /auth/logout',
      'POST /auth/refresh',
    ],
  )
})
