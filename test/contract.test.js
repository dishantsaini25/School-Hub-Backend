import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { devNull } from 'node:os'
import test from 'node:test'
import mongoose from 'mongoose'
import { assertContractParity, loadRegression } from './helpers/apiRegression.js'

Object.assign(process.env, {
  DOTENV_CONFIG_PATH: devNull,
  NODE_ENV: 'test',
  MONGODB_URI: '',
  JWT_SECRET: randomBytes(32).toString('hex'),
  PORTAL: 'http://localhost:5173',
  SITE: 'http://localhost:3000',
  RAZORPAY_KEY_ID: '',
})

// Use normal startup imports so the registry check catches models missing from application composition.
await import('../src/app.js')
const { contract } = await import('../src/contracts/index.js')

test('combined startup API contract matches 229 operations including guardian association', () => {
  const { baseline, additions } = loadRegression()
  assertContractParity(contract, baseline, additions)
  const keys = contract.map(({ method, path }) => method + ' ' + path)
  assert.equal(keys.length, 229)
  assert.equal(new Set(keys).size, keys.length)
  assert.equal(keys.filter((key) => key === 'GET /health').length, 1)
  assert.deepEqual(
    keys.filter((key) => key.endsWith(' /health') || key.includes(' /auth/')).sort(),
    [
      'GET /auth/me',
      'GET /health',
      'PATCH /auth/password',
      'POST /auth/accept-invitation',
      'POST /auth/confirm-email-change',
      'POST /auth/email-change',
      'POST /auth/forgot-password',
      'POST /auth/login',
      'POST /auth/logout',
      'POST /auth/logout-all',
      'POST /auth/refresh',
      'POST /auth/reset-password',
    ],
  )
})

test('normal app startup registers all 40 Mongoose models', () => {
  const expected = [
    'User', 'Login', 'ParentLink', 'Audit',
    'Media', 'Enquiry', 'CMS_pages', 'CMS_heroes', 'CMS_gallery',
    'CMS_notices', 'CMS_events', 'CMS_faqs', 'CMS_settings',
    'AcademicSession', 'Class', 'Section', 'Subject', 'Enrollment',
    'Allocation', 'Attendance', 'Timetable', 'Exam', 'Mark',
    'Assignment', 'Resource', 'Submission', 'Conversation', 'Message',
    'Notification',
    'LeaveRequest', 'Application', 'FeeStructure', 'Invoice', 'Payment',
    'WebhookEvent', 'Knowledge', 'AccountActionToken', 'EmailOutbox', 'AuthRateBucket', 'IdentityClaim',
  ]
  assert.deepEqual(mongoose.modelNames().sort(), expected.sort())
})
