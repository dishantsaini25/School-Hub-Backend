import assert from 'node:assert/strict'
import { createHmac, randomBytes } from 'node:crypto'
import { devNull } from 'node:os'
import test from 'node:test'
import jwt from 'jsonwebtoken'
import mongoose from 'mongoose'
import Razorpay from 'razorpay'
import request from 'supertest'
import { startReplica } from './replica.js'
import { assertContractParity, loadRegression } from './helpers/apiRegression.js'

const signingKey = randomBytes(32).toString('hex')
const checkout = {
  RAZORPAY_KEY_ID: 'rzp_test_synthetic',
  RAZORPAY_KEY_SECRET: 'synthetic-order-secret',
  RAZORPAY_WEBHOOK_SECRET: 'synthetic-webhook-secret',
}
const invitationConfig = {
  ACCOUNT_PROVISIONING_MODE: 'invite',
  EMAIL_TRANSPORT: 'mock',
  EMAIL_ACTIVE_KEY_ID: 'test',
  EMAIL_OUTBOX_KEYS: JSON.stringify({ test: randomBytes(32).toString('hex') }),
}
Object.assign(process.env, {
  DOTENV_PATH: devNull,
  DOTENV_CONFIG_PATH: devNull,
  NODE_ENV: 'test',
  MONGODB_URI: '',
  JWT_SECRET: signingKey,
  PORTAL: 'http://localhost:5173',
  SITE: 'http://localhost:3000',
  ...checkout,
  ...invitationConfig,
  ACCOUNT_PROVISIONING_MODE: 'legacy',
})

const { app } = await import('../src/app.js')
const { contract } = await import('../src/contracts/index.js')
const { familyContract } = await import('../src/contracts/family.contract.js')
const { familyRouter } = await import('../src/routers/family.router.js')
const { createPaymentOrderSchema, verifyPaymentSchema, handlePaymentWebhookSchema, readPaymentReceiptSchema, readPaymentStatusSchema } =
  await import('../src/validators/family.validator.js')
const { digest } = await import('../src/utils/crypto.util.js')
const { User } = await import('../src/models/user.model.js')
const { Login } = await import('../src/models/login.model.js')
const { ParentLink } = await import('../src/models/parentLink.model.js')
const { Application } = await import('../src/models/application.model.js')
const { IdentityClaim } = await import('../src/models/identityClaim.model.js')
const { Invoice } = await import('../src/models/invoice.model.js')
const { Payment } = await import('../src/models/payment.model.js')
const { Audit } = await import('../src/models/audit.model.js')
const { Notification } = await import('../src/models/notification.model.js')
const { WebhookEvent } = await import('../src/models/webhookEvent.model.js')
const { paymentVerificationProvider, readPaymentStatus } = await import('../src/services/payment.service.js')
const { applicationConnection } = await import('../src/config/database.js')

const ordersPath = '/api/v1/payments/orders'
const verifyPath = '/api/v1/payments/verify'
const webhookPath = '/api/v1/payments/webhook'
const receiptPath = (id) => '/api/v1/payments/' + id + '/receipt'
const statusRoute = '/payments/invoices/:invoiceId/status'
const statusPath = (id) => '/api/v1/payments/invoices/' + id + '/status'
const statusOutput = 'invoiceId, amountPaise, currency, state, paymentId (nullable)'
const newId = () => String(new mongoose.Types.ObjectId())
const localOrders = () => familyRouter.stack.find(({ route }) =>
  route?.path === '/payments/orders' && route.methods.post).route
const localVerify = () => familyRouter.stack.find(({ route }) =>
  route?.path === '/payments/verify' && route.methods.post).route
const localWebhook = () => familyRouter.stack.find(({ route }) =>
  route?.path === '/payments/webhook' && route.methods.post).route
const localReceipt = () => familyRouter.stack.find(({ route }) =>
  route?.path === '/payments/:id/receipt' && route.methods.get).route

function expectOrder(response, payment, invoice) {
  assert.deepEqual(response.body, {
    success: true, message: 'OK', data: {
      paymentId: payment.id,
      orderId: payment.orderId,
      keyId: checkout.RAZORPAY_KEY_ID,
      amount: invoice.amountPaise,
      currency: 'INR',
    },
  })
  assert.equal(response.text.includes(checkout.RAZORPAY_KEY_SECRET), false)
  assert.equal(response.text.includes(checkout.RAZORPAY_WEBHOOK_SECRET), false)
}

function expectError(response, code, message) {
  assert.equal(response.body.success, false)
  assert.equal(response.body.code, code)
  assert.equal(response.body.message, message)
  assert.ok(response.body.fieldErrors)
}

// Replace the SDK resource initializer per test. No actual SDK order resource can be used.
function stubOrders(t, create) {
  const resource = {
    create: create ?? (async ({ amount, currency, receipt }) => ({
      id: 'order_' + randomBytes(8).toString('hex'), amount, currency, receipt, status: 'created',
    })),
  }
  const call = t.mock.method(resource, 'create')
  t.mock.method(Razorpay.prototype, 'addResources', function () {
    this.orders = resource
  })
  return call
}

function stubPaymentFetch(t, fetch) {
  const resource = { fetch }
  const call = t.mock.method(resource, 'fetch')
  t.mock.method(Razorpay.prototype, 'addResources', function () {
    assert.equal(this.key_id, checkout.RAZORPAY_KEY_ID)
    assert.equal(this.key_secret, checkout.RAZORPAY_KEY_SECRET)
    this.payments = resource
  })
  return call
}

test('payment order registration matches the additive V5 contract', () => {
  const { baseline, additions } = loadRegression()
  assertContractParity(contract, baseline, additions)
  assert.equal(familyContract.length, 26 + additions.filter(({ runtime }) => runtime.group === 'family').length)
  const matches = familyContract.filter(({ method, path }) => method === 'POST' && path === '/payments/orders')
  assert.equal(matches.length, 1)
  assert.deepEqual([matches[0].access, matches[0].status, matches[0].output, matches[0].list],
    ['payer', 201, 'paymentId, orderId, keyId, amount, currency', false])
  const route = localOrders()
  assert.equal(route.stack.length, 4)
  assert.equal(typeof route.stack[0].handle.resetKey, 'function')
  assert.equal(route.stack[3].handle.name, 'createPaymentOrder')
  assert.equal(createPaymentOrderSchema.body.parse({ invoiceId: newId() }).invoiceId.length, 24)
  assert.equal(createPaymentOrderSchema.body.safeParse({ invoiceId: newId(), amount: 1 }).success, false)
  assert.equal(createPaymentOrderSchema.query.safeParse({ payerId: newId() }).success, false)
})

test('payment verification registration matches the strict additive V5 contract', () => {
  const { baseline, additions } = loadRegression()
  assertContractParity(contract, baseline, additions)
  const matches = familyContract.filter(({ method, path }) => method === 'POST' && path === '/payments/verify')
  assert.equal(matches.length, 1)
  assert.deepEqual([matches[0].access, matches[0].status, matches[0].output, matches[0].list],
    ['payer', 200, 'paymentId, status', false])
  const route = localVerify()
  assert.equal(route.stack.length, 4)
  assert.equal(typeof route.stack[0].handle.resetKey, 'function')
  assert.equal(route.stack[3].handle.name, 'verifyPayment')
  assert.deepEqual(verifyPaymentSchema.body.parse({
    razorpay_order_id: ' order_fixture ', razorpay_payment_id: 'pay_fixture',
    razorpay_signature: ' synthetic ',
  }), {
    razorpay_order_id: 'order_fixture', razorpay_payment_id: 'pay_fixture',
    razorpay_signature: 'synthetic',
  })
  assert.equal(verifyPaymentSchema.query.safeParse({ payerId: newId() }).success, false)
})

test('signed raw webhook registration matches V5 additive inventory', () => {
  const { baseline, additions } = loadRegression()
  assertContractParity(contract, baseline, additions)
  const matches = familyContract.filter(({ method, path }) => method === 'POST' && path === '/payments/webhook')
  assert.equal(matches.length, 1)
  assert.deepEqual([matches[0].access, matches[0].status, matches[0].output, matches[0].list],
    ['signed', 200, 'paymentId, status or null', false])
  const route = localWebhook()
  assert.equal(route.stack.length, 3)
  assert.equal(route.stack[2].handle.name, 'handlePaymentWebhook')
  assert.equal(typeof route.stack[0].handle.resetKey, 'undefined')
  assert.deepEqual(handlePaymentWebhookSchema.body.parse({}), {})
  assert.equal(handlePaymentWebhookSchema.query.safeParse({ eventId: 'evt_client' }).success, false)
})

test('receipt registration preserves the five S4 additive operations and read-only contract', () => {
  const { baseline, additions } = loadRegression()
  assertContractParity(contract, baseline, additions)
  assert.equal(baseline.contract.length, 163)
  const familyAdditions = additions.filter(({ runtime }) => runtime.group === 'family')
  const recovery = familyAdditions.filter(({ contract }) => contract.path === '/public/applications/recovery')
  assert.deepEqual(recovery.map(({ contract }) => [contract.method, contract.path, contract.access, contract.status]), [
    ['GET', '/public/applications/recovery', 'applicant', 200],
  ])
  assert.deepEqual(familyAdditions.filter(({ contract }) => [statusRoute, '/public/applications/recovery',
    '/admin/invoices/issuance', '/admin/applications/:id/guardian-association'].every((path) => contract.path !== path))
    .map(({ contract }) => contract.method + ' ' + contract.path), [
    'POST /ai/query', 'POST /payments/orders', 'POST /payments/verify',
    'POST /payments/webhook', 'GET /payments/:id/receipt',
  ])
  assert.equal(familyContract.length, 35)
  const matches = familyContract.filter(({ method, path }) => method === 'GET' && path === '/payments/:id/receipt')
  assert.equal(matches.length, 1)
  assert.deepEqual([matches[0].access, matches[0].status, matches[0].output, matches[0].list],
    ['payer', 200, 'receiptNo, amountPaise, paidAt, currency', false])
  const route = localReceipt()
  assert.equal(route.stack.length, 3)
  assert.equal(route.stack[2].handle.name, 'readPaymentReceipt')
  assert.equal(typeof route.stack[0].handle.resetKey, 'undefined')
  assert.deepEqual(readPaymentReceiptSchema.body.parse({}), {})
  assert.deepEqual(readPaymentReceiptSchema.query.parse({}), {})
  assert.equal(readPaymentReceiptSchema.body.safeParse({ amount: 1 }).success, false)
  assert.equal(readPaymentReceiptSchema.query.safeParse({ payerId: newId() }).success, false)
})

test('offline payment status registers exactly one strict payer read', () => {
  const { baseline, additions } = loadRegression()
  assertContractParity(contract, baseline, additions)
  assert.equal(contract.length, 229)
  assert.equal(familyContract.length, 35)
  const [metadata] = familyContract.filter(({ method, path }) => method === 'GET' && path === statusRoute)
  assert.deepEqual([metadata.access, metadata.status, metadata.output, metadata.list], ['payer', 200, statusOutput, false])
  const routes = familyRouter.stack.filter(({ route }) => route?.path === statusRoute)
  assert.equal(routes.length, 1)
  const { route } = routes[0]
  assert.deepEqual(Object.keys(route.methods), ['get'])
  assert.equal(route.stack.length, 3)
  assert.equal(route.stack[2].handle.name, 'readPaymentStatus')
  assert.equal(readPaymentStatusSchema.params.safeParse({ invoiceId: newId() }).success, true)
  assert.equal(readPaymentStatusSchema.params.safeParse({ invoiceId: 'A'.repeat(24) }).success, false)
  assert.equal(readPaymentStatusSchema.params.safeParse({ invoiceId: 'bad' }).success, false)
  assert.equal(readPaymentStatusSchema.params.safeParse({}).success, false)
  for (const schema of [readPaymentStatusSchema.body, readPaymentStatusSchema.query]) {
    assert.deepEqual(schema.parse({}), {})
    assert.equal(schema.safeParse({ invoiceId: newId() }).success, false)
  }
  assert.ok(Payment.schema.indexes().some(([key, options]) => key.invoiceId === 1 && options.unique))
  assert.ok(WebhookEvent.schema.indexes().some(([key, options]) => key.eventId === 1 && options.unique))
})

test('offline payment status maps snapshot rows without connecting or initializing a provider', async (t) => {
  const invoice = { _id: newId(), applicationId: newId(), paid: false, amountPaise: 234_567 }
  const paymentId = newId()
  const token = 'synthetic-tracking-token'
  let payment
  t.mock.method(applicationConnection, 'transaction', async (read, options) => {
    assert.deepEqual(options, { readPreference: 'primary', readConcern: { level: 'snapshot' } })
    return read()
  })
  t.mock.method(Invoice, 'findOne', (filter) => {
    assert.deepEqual(filter, { _id: invoice._id, archived: false })
    return { lean: async () => invoice }
  })
  t.mock.method(Payment, 'findOne', (filter) => {
    assert.deepEqual(filter, { invoiceId: invoice._id })
    return { lean: async () => payment }
  })
  t.mock.method(Application, 'findById', (key) => {
    assert.equal(key, invoice.applicationId)
    return { select: async () => ({ archived: false, tokenHash: digest(token) }) }
  })
  const sdk = t.mock.method(Razorpay.prototype, 'addResources', () => assert.fail('Unexpected provider call'))
  const read = () => readPaymentStatus({ key: invoice._id, statusToken: token })
  const expected = (state) => ({ invoiceId: invoice._id, amountPaise: invoice.amountPaise,
    currency: 'INR', state, paymentId: state === 'none' ? null : paymentId })
  assert.deepEqual(await read(), expected('none'))
  payment = { _id: paymentId, archived: false, status: 'creating' }
  assert.deepEqual(await read(), expected('creating'))
  payment = { ...payment, status: 'created', orderId: 'order_synthetic' }
  assert.deepEqual(await read(), expected('created'))
  invoice.paid = true
  await assert.rejects(read, { http: 409 })
  payment = { ...payment, status: 'paid', providerId: 'pay_synthetic', paidAt: new Date() }
  assert.deepEqual(await read(), expected('paid'))
  await assert.rejects(readPaymentStatus({ key: invoice._id, statusToken: 'wrong' }),
    { http: 404, message: 'Payment unavailable' })
  assert.equal(sdk.mock.calls.length, 0)
  assert.equal(mongoose.connection.readyState, 0)
})

test('payment order HTTP workflow on an isolated replica', { timeout: 120_000 }, async (t) => {
  // Fail closed if a scenario ever reaches an SDK client without its own mock.
  t.mock.method(Razorpay.prototype, 'addResources', () => assert.fail('Unmocked Razorpay SDK initialization'))
  const uri = await startReplica(t)
  assert.ok(uri, 'Payment tests require a disposable replica')
  assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:[1-9]\d*\/schoolhub_test\?replicaSet=test$/)
  await mongoose.connect(uri, { autoCreate: false, autoIndex: false })
  assert.equal(mongoose.connection.host, '127.0.0.1')
  assert.equal(mongoose.connection.name, 'schoolhub_test')
  assert.equal(mongoose.connection.db.databaseName, 'schoolhub_test')
  const hello = await mongoose.connection.db.admin().command({ hello: 1 })
  assert.equal(hello.setName, 'test')
  assert.equal(hello.isWritablePrimary, true)
  assert.deepEqual(hello.hosts, [new URL(uri).host])
  for (const Model of Object.values(mongoose.models)) {
    await Model.createCollection()
    await Model.createIndexes()
  }

  async function actor(name, role) {
    const user = await User.create({
      name, email: name + '@example.invalid', role, passwordHash: 'synthetic-password-hash',
    })
    const session = await Login.create({
      userId: user.id, tokenHash: randomBytes(32).toString('hex'), expiresAt: new Date(Date.now() + 600_000),
    })
    return {
      user,
      session,
      token: jwt.sign({ sub: user.id, sid: session.id }, signingKey, { expiresIn: '15m' }),
    }
  }
  const parent = await actor('parent-one', 'parent')
  const guardian = await actor('parent-two', 'parent')
  const outsider = await actor('parent-outside', 'parent')
  const teacher = await actor('teacher', 'teacher')
  const child = await actor('child', 'student')
  const link = await ParentLink.create({ parentId: parent.user.id, studentId: child.user.id, relation: 'guardian' })
  await ParentLink.create({ parentId: guardian.user.id, studentId: child.user.id, relation: 'guardian' })

  const invoiceFor = (changes = {}) => Invoice.create({
    studentId: child.user.id, head: 'Tuition', amountPaise: 123456, dueDate: '2027-01-30', paid: false, ...changes,
  })
  async function admissionInvoice({ authorized = true, existingParent } = {}) {
    const statusToken = randomBytes(32).toString('hex')
    const verifiedAt = new Date()
    const application = await Application.create({
      sessionId: newId(), classId: newId(), studentName: 'Synthetic Student',
      guardianName: 'Synthetic Guardian', email: newId() + '@example.invalid',
      tokenHash: digest(statusToken), status: 'approved',
      ...(authorized && { guardianAssociationVersion: 1 }),
      ...(authorized && { [existingParent ? 'guardianAssociation' : 'guardianNewAuthorization']: {
        verifiedBy: newId(), verifiedAt, validUntil: new Date(+verifiedAt + 86_400_000),
        ...(existingParent && { parentId: existingParent.id, parentIdentityRevision: existingParent.identityRevision ?? 0,
          method: 'school-record', evidenceRef: 'SCH-CASE-81' }),
      } }),
    })
    const invoice = await invoiceFor({ studentId: undefined, applicationId: application.id, head: 'Admission' })
    return { invoice, application, statusToken }
  }
  const submit = (body, { token = parent.token, statusToken, status = 201, query = '' } = {}) => {
    const req = request(app).post(ordersPath + query).send(body)
    if (token) req.auth(token, { type: 'bearer' })
    if (statusToken !== undefined) req.set('X-Status-Token', statusToken)
    return status === null ? req.expect('Content-Type', /json/) : req.expect(status).expect('Content-Type', /json/)
  }
  function resetRate() {
    const limiter = localOrders().stack[0].handle
    for (const key of ['127.0.0.1', '::ffff:127.0.0.1', '::/56']) limiter.resetKey(key)
  }
  const scenario = (name, run) => t.test(name, async (st) => {
    resetRate()
    try {
      await run(st)
    } finally {
      Object.assign(process.env, checkout, invitationConfig, { ACCOUNT_PROVISIONING_MODE: 'legacy' })
      resetRate()
    }
  })
  const snapshot = async () => {
    const result = []
    for (const Model of [Invoice, Payment, Audit]) result.push(await Model.find().sort('_id').lean())
    return result
  }
  const assertNoWrites = async (run) => {
    const before = await snapshot()
    await run()
    assert.deepEqual(await snapshot(), before)
  }
  function assertCreating(payment) {
    assert.equal(payment.status, 'creating')
    for (const key of ['orderId', 'providerId', 'paidAt']) assert.equal(payment[key], undefined)
  }
  async function assertUnpaid(invoice, payment) {
    assert.equal((await Invoice.findById(invoice.id)).paid, false)
    assert.equal(payment.providerId, undefined)
    assert.equal(payment.paidAt, undefined)
    assert.equal(await Audit.countDocuments({ action: 'invoice.paid', target: invoice.id }), 0)
  }
  async function orderAudits(payment) {
    return Audit.find({ action: 'order.created', target: String(payment._id) })
  }

  await scenario('parent reservation commits before the provider and finalizes with one custom audit', async (st) => {
    const invoice = await invoiceFor()
    const provider = stubOrders(st, async (payload) => {
      // A native collection read without the transaction session sees only committed data.
      const stored = await mongoose.connection.db.collection(Payment.collection.collectionName)
        .findOne({ _id: new mongoose.Types.ObjectId(payload.receipt) })
      assert.ok(stored)
      assertCreating(stored)
      assert.equal(String(stored.invoiceId), invoice.id)
      assert.equal(String(stored.payerId), parent.user.id)
      assert.deepEqual(payload, { amount: invoice.amountPaise, currency: 'INR', receipt: String(stored._id) })
      assert.equal(await mongoose.connection.db.collection(Audit.collection.collectionName)
        .countDocuments({ action: 'order.created', target: payload.receipt }), 0)
      return { ...payload, id: 'order_parent001', status: 'created' }
    })
    const response = await submit({ invoiceId: invoice.id })
    const payment = await Payment.findOne({ invoiceId: invoice.id })
    expectOrder(response, payment, invoice)
    assert.equal(payment.status, 'created')
    assert.equal(String(payment.payerId), parent.user.id)
    assert.equal(provider.mock.calls.length, 1)
    const audits = await orderAudits(payment)
    assert.equal(audits.length, 1)
    assert.equal(String(audits[0].actorId), parent.user.id)
    assert.equal(await Audit.countDocuments({ action: 'POST /payments/orders' }), 0)
    await assertUnpaid(invoice, payment)

    expectOrder(await submit({ invoiceId: invoice.id }), payment, invoice)
    assert.equal(provider.mock.calls.length, 1)
    assert.equal((await orderAudits(payment)).length, 1)
    await assertNoWrites(async () => expectError(await submit({ invoiceId: invoice.id }, {
      token: guardian.token, status: 403,
    }), 'FORBIDDEN', 'Payment unavailable'))
    assert.equal(provider.mock.calls.length, 1)
  })

  await scenario('applicant can create and reuse only the invoice verified by its private token', async (st) => {
    const { invoice, statusToken } = await admissionInvoice()
    const provider = stubOrders(st)
    const response = await submit({ invoiceId: invoice.id }, { token: null, statusToken })
    const payment = await Payment.findOne({ invoiceId: invoice.id })
    expectOrder(response, payment, invoice)
    assert.equal(payment.payerId, undefined)
    assert.equal(payment.status, 'created')
    const audits = await orderAudits(payment)
    assert.equal(audits.length, 1)
    assert.equal(audits[0].actorId, undefined)
    await assertUnpaid(invoice, payment)
    expectOrder(await submit({ invoiceId: invoice.id }, { token: null, statusToken }), payment, invoice)
    const other = await admissionInvoice()
    await assertNoWrites(async () => {
      for (const secret of ['invalid-token', other.statusToken]) {
        expectError(await submit({ invoiceId: invoice.id }, { token: null, statusToken: secret, status: 403 }),
          'FORBIDDEN', 'Invalid tracking details')
      }
      expectError(await submit({ invoiceId: invoice.id }, { status: 403 }), 'FORBIDDEN', 'Invalid tracking details')
    })
    await Application.updateOne({ _id: other.application.id }, { archived: true })
    await assertNoWrites(async () => expectError(await submit({ invoiceId: other.invoice.id }, {
      token: null, statusToken: other.statusToken, status: 403,
    }), 'FORBIDDEN', 'Invalid tracking details'))
    assert.equal(provider.mock.calls.length, 1)
  })

  await scenario('applicant payment requires staff authorization for legacy and new-only checkout', async (st) => {
    const { invoice, statusToken } = await admissionInvoice({ authorized: false })
    const provider = stubOrders(st, async () => assert.fail('Unexpected provider call'))
    for (const optional of [{}, { checkoutIntent: 'new-only' }]) {
      const response = await submit({ invoiceId: invoice.id, ...optional }, { token: null, statusToken, status: 409 })
      expectError(response, 'CONFLICT', 'Payment unavailable')
    }
    assert.equal(provider.mock.calls.length, 0)
    assert.equal(await Payment.countDocuments({ invoiceId: invoice.id }), 0)
  })

  await scenario('returning family cannot reserve an order without available invitation provisioning', async (st) => {
    const { invoice, application, statusToken } = await admissionInvoice({ existingParent: guardian.user })
    const provider = stubOrders(st, async () => assert.fail('Unexpected provider order'))
    for (const config of [
      { ACCOUNT_PROVISIONING_MODE: 'legacy' },
      { ACCOUNT_PROVISIONING_MODE: 'invite', EMAIL_TRANSPORT: '' },
    ]) {
      Object.assign(process.env, config)
      for (const checkoutIntent of [undefined, 'new-only']) {
        expectError(await submit({ invoiceId: invoice.id, checkoutIntent }, { token: null, statusToken, status: 409 }),
          'CONFLICT', 'Payment unavailable')
      }
    }
    assert.equal(provider.mock.calls.length, 0)
    assert.equal(await Payment.countDocuments({ invoiceId: invoice.id }), 0)
    assert.equal(await IdentityClaim.countDocuments({ applicationId: application.id }), 0)
    assert.equal((await Application.findById(application.id)).guardianAssociationVersion, 1)
  })

  await scenario('ready invitation provisioning permits a verified returning-family order', async (st) => {
    Object.assign(process.env, invitationConfig)
    const candidateParent = await actor('invited-order-parent', 'parent')
    const { invoice, statusToken } = await admissionInvoice({ existingParent: candidateParent.user })
    const provider = stubOrders(st)
    const response = await submit({ invoiceId: invoice.id, checkoutIntent: 'new-only' }, { token: null, statusToken })
    const payment = await Payment.findOne({ invoiceId: invoice.id })
    const claim = await IdentityClaim.findOne({ paymentId: payment.id })
    expectOrder(response, payment, invoice)
    assert.equal(claim.state, 'order-created')
    assert.equal(String(claim.guardianParentId), candidateParent.user.id)
    assert.equal(provider.mock.calls.length, 1)
  })

  await scenario('provisioning changes before dispatch keep the original reservation without contacting the provider', async (st) => {
    Object.assign(process.env, invitationConfig)
    const candidateParent = await actor('dispatch-parent', 'parent')
    const { invoice, statusToken } = await admissionInvoice({ existingParent: candidateParent.user })
    const provider = stubOrders(st, async () => assert.fail('Unexpected provider order'))
    const transact = applicationConnection.transaction
    let reservedClaim
    st.mock.method(applicationConnection, 'transaction', async function (...args) {
      const outcome = await transact.apply(this, args)
      if (outcome?.data?.reserved && outcome.data.claimId) {
        reservedClaim = await IdentityClaim.findById(outcome.data.claimId).lean()
        process.env.ACCOUNT_PROVISIONING_MODE = 'legacy'
      }
      return outcome
    })
    const attempt = (checkoutIntent) => submit({ invoiceId: invoice.id, checkoutIntent }, { token: null, statusToken, status: 409 })
    expectError(await attempt('new-only'), 'CONFLICT', 'Payment unavailable')
    assert.equal(reservedClaim.state, 'reserved')
    const payment = await Payment.findById(reservedClaim.paymentId)
    assertCreating(payment)
    expectError(await attempt(), 'CONFLICT', 'Payment unavailable')
    Object.assign(process.env, invitationConfig)
    await attempt('new-only')
    assert.equal(provider.mock.calls.length, 0)
    assert.equal(await Payment.countDocuments({ invoiceId: invoice.id }), 1)
    assert.deepEqual(await IdentityClaim.findById(reservedClaim._id).lean(), reservedClaim)
    assert.deepEqual(await Payment.findById(payment.id).lean(), payment.toObject())
  })

  await scenario('eligibility is checked again after the dispatch transaction commits', async (st) => {
    Object.assign(process.env, invitationConfig)
    const candidateParent = await actor('post-lock-parent', 'parent')
    const { invoice, statusToken } = await admissionInvoice({ existingParent: candidateParent.user })
    const provider = stubOrders(st, async () => assert.fail('Unexpected provider order'))
    const transact = applicationConnection.transaction
    st.mock.method(applicationConnection, 'transaction', async function (...args) {
      const outcome = await transact.apply(this, args)
      if (outcome?.data === true) process.env.EMAIL_TRANSPORT = ''
      return outcome
    })
    expectError(await submit({ invoiceId: invoice.id }, { token: null, statusToken, status: 409 }),
      'CONFLICT', 'Payment unavailable')
    assert.equal(provider.mock.calls.length, 0)
    const payment = await Payment.findOne({ invoiceId: invoice.id })
    assertCreating(payment)
    assert.equal((await IdentityClaim.findOne({ paymentId: payment.id })).state, 'dispatching')
  })

  await scenario('new guardian address is reserved across provider I/O and expired authorization withholds checkout', async (st) => {
    const { invoice, application, statusToken } = await admissionInvoice()
    const admin = await actor('claim-admin', 'admin')
    const provider = stubOrders(st, async (payload) => {
      const claim = await IdentityClaim.findOne({ invoiceId: invoice.id })
      assert.equal(claim.state, 'dispatching')
      const blocked = await request(app).post('/api/v1/admin/users').auth(admin.token, { type: 'bearer' }).send({
        email: application.email, name: 'Synthetic competing account', password: 'synthetic-long-password', role: 'student',
      }).expect(409)
      assert.equal(blocked.body.message, 'Account address unavailable')
      await Application.updateOne({ _id: application.id }, { $set: { 'guardianNewAuthorization.validUntil': new Date(0) } })
      return { ...payload, id: 'order_guardianexpiry', status: 'created' }
    })
    const response = await submit({ invoiceId: invoice.id, checkoutIntent: 'new-only' }, { token: null, statusToken, status: 409 })
    expectError(response, 'CONFLICT', 'Payment unavailable')
    assert.equal(response.text.includes('order_guardianexpiry'), false)
    const payment = await Payment.findOne({ invoiceId: invoice.id })
    assert.deepEqual([payment.orderId, payment.status, provider.mock.calls.length], ['order_guardianexpiry', 'created', 1])
    assert.equal((await IdentityClaim.findOne({ invoiceId: invoice.id })).state, 'order-created')
    assert.equal(await User.exists({ email: application.email }), null)
  })

  await scenario('a decision expiring before provider dispatch releases only the undispatched reservation', async (st) => {
    const { invoice, application, statusToken } = await admissionInvoice()
    const provider = stubOrders(st, async () => assert.fail('Unexpected provider call'))
    const transact = applicationConnection.transaction
    st.mock.method(applicationConnection, 'transaction', async function (...args) {
      const outcome = await transact.apply(this, args)
      if (outcome?.data?.reserved && outcome.data.claimId) {
        await Application.updateOne({ _id: application.id }, { $set: { 'guardianNewAuthorization.validUntil': new Date(0) } })
      }
      return outcome
    })
    await submit({ invoiceId: invoice.id }, { token: null, statusToken, status: 409 })
    assert.equal(provider.mock.calls.length, 0)
    assert.equal(await Payment.countDocuments({ invoiceId: invoice.id }), 0)
    assert.equal((await IdentityClaim.findOne({ emailKey: application.email })).state, 'idle')
  })

  await scenario('new-only checkout creates once and does not replay an existing order', async (st) => {
    const invoice = await invoiceFor()
    const provider = stubOrders(st)
    const body = { invoiceId: invoice.id, checkoutIntent: 'new-only' }
    const results = await Promise.all([submit(body, { status: null }), submit(body, { status: null })])
    assert.deepEqual(results.map(({ status }) => status).sort(), [201, 409])
    const payment = await Payment.findOne({ invoiceId: invoice.id })
    expectOrder(results.find(({ status }) => status === 201), payment, invoice)
    expectError(await submit(body, { status: 409 }), 'CONFLICT', 'Check provider order before retry')
    expectOrder(await submit({ invoiceId: invoice.id }), payment, invoice)
    assert.equal(provider.mock.calls.length, 1)
    assert.equal((await orderAudits(payment)).length, 1)
  })

  await scenario('an archived or inconsistent existing payment requires reconciliation', async (st) => {
    const provider = stubOrders(st, async () => assert.fail('Unexpected provider call'))
    for (const changes of [
      { status: 'created' },
      { status: 'created', orderId: 'order_archived001', archived: true },
      { status: 'paid', orderId: 'order_paid001', providerId: 'pay_synthetic' },
    ]) {
      const invoice = await invoiceFor()
      await Payment.create({ invoiceId: invoice.id, payerId: parent.user.id, ...changes })
      await assertNoWrites(async () => expectError(await submit({ invoiceId: invoice.id }, { status: 409 }),
        'CONFLICT', 'Check provider order before retry'))
    }
    assert.equal(provider.mock.calls.length, 0)
  })

  await scenario('payer authorization, archived links and applicant header bypass cannot expose invoice data', async (st) => {
    const invoice = await invoiceFor()
    const provider = stubOrders(st, async () => assert.fail('Unexpected provider call'))
    await assertNoWrites(async () => {
      expectError(await submit({ invoiceId: invoice.id }, { token: null, status: 401 }), 'UNAUTHORIZED', 'Sign in again')
      expectError(await submit({ invoiceId: invoice.id }, { token: teacher.token, status: 403 }), 'FORBIDDEN', 'Role denied')
      expectError(await submit({ invoiceId: invoice.id }, { token: outsider.token, status: 403 }), 'FORBIDDEN', 'Child unavailable')
      expectError(await submit({ invoiceId: invoice.id }, { token: null, statusToken: 'invalid', status: 403 }),
        'FORBIDDEN', 'Payment unavailable')
      await ParentLink.updateOne({ _id: link.id }, { archived: true })
      try {
        expectError(await submit({ invoiceId: invoice.id }, { status: 403 }), 'FORBIDDEN', 'Child unavailable')
      } finally {
        await ParentLink.updateOne({ _id: link.id }, { archived: false })
      }
    })
    assert.equal(provider.mock.calls.length, 0)
  })

  await scenario('invalid input, paid invoices, missing records and invalid stored amounts cause no writes', async (st) => {
    const invoice = await invoiceFor()
    const paid = await invoiceFor({ paid: true })
    const archived = await invoiceFor({ archived: true })
    const invalidAmounts = await Invoice.create([0, -1, 1.25, 1e20].map((amountPaise) => ({
      studentId: child.user.id, head: 'Invalid fee', dueDate: '2027-01-30', paid: false, amountPaise,
    })))
    const provider = stubOrders(st, async () => assert.fail('Unexpected provider call'))
    await assertNoWrites(async () => {
      for (const body of [{}, { invoiceId: 'bad' }, ...Object.entries({
        amountPaise: 1, amount: 1, currency: 'USD', paid: true, payerId: guardian.user.id,
        orderId: 'order_fake', applicationId: newId(),
      }).map(([key, value]) => ({ invoiceId: invoice.id, [key]: value }))]) {
        expectError(await submit(body, { status: 400 }), 'INVALID', 'INVALID')
      }
      expectError(await submit({ invoiceId: invoice.id }, { query: '?amount=1', status: 400 }), 'INVALID', 'INVALID')
      expectError(await submit({ invoiceId: paid.id }, { status: 409 }), 'CONFLICT', 'Already paid')
      for (const key of [newId(), archived.id]) {
        expectError(await submit({ invoiceId: key }, { status: 404 }), 'NOT_FOUND', 'Record unavailable')
      }
      for (const invalid of invalidAmounts) {
        expectError(await submit({ invoiceId: invalid.id }, { status: 400 }), 'INVALID', 'Invalid invoice amount')
      }
    })
    assert.equal(provider.mock.calls.length, 0)
  })

  await scenario('checkout requires test-mode credentials before reserving anything', async (st) => {
    const invoice = await invoiceFor()
    const provider = stubOrders(st, async () => assert.fail('Unexpected provider call'))
    await assertNoWrites(async () => {
      for (const [key, value] of [
        ['RAZORPAY_KEY_ID', 'rzp_live_synthetic'], ['RAZORPAY_KEY_SECRET', ''], ['RAZORPAY_WEBHOOK_SECRET', ''],
      ]) {
        Object.assign(process.env, checkout, { [key]: value })
        expectError(await submit({ invoiceId: invoice.id }, { status: 409 }), 'CONFLICT', 'Configure test checkout')
      }
    })
    assert.equal(provider.mock.calls.length, 0)
  })

  await scenario('provider failure and ambiguous timeout retain one reservation without a second order', async (st) => {
    let errorCode
    const provider = stubOrders(st, async () => {
      throw Object.assign(new Error('Synthetic private provider diagnostic'), { code: errorCode })
    })
    for (errorCode of ['PROVIDER_ERROR', 'ETIMEDOUT']) {
      const invoice = await invoiceFor()
      const response = await submit({ invoiceId: invoice.id }, { status: 500 })
      expectError(response, 'INTERNAL', 'Order creation unavailable')
      assert.equal(response.text.includes('Synthetic private'), false)
      const payment = await Payment.findOne({ invoiceId: invoice.id })
      assertCreating(payment)
      await assertUnpaid(invoice, payment)
      assert.equal((await orderAudits(payment)).length, 0)
      await assertNoWrites(async () => expectError(await submit({ invoiceId: invoice.id }, { status: 409 }),
        'CONFLICT', 'Check provider order before retry'))
    }
    assert.equal(provider.mock.calls.length, 2)
  })

  await scenario('malformed provider proof cannot finalize or trigger a second order', async (st) => {
    let corrupt
    const provider = stubOrders(st, async (payload) => ({
      ...payload, id: 'order_malformed', status: 'created', ...corrupt,
    }))
    for (corrupt of [
      { id: 'invalid' }, { amount: 1 }, { currency: 'USD' },
      { receipt: newId() }, { status: 'paid' },
    ]) {
      const invoice = await invoiceFor()
      expectError(await submit({ invoiceId: invoice.id }, { status: 500 }), 'INTERNAL', 'Order creation unavailable')
      const payment = await Payment.findOne({ invoiceId: invoice.id })
      assertCreating(payment)
      assert.equal((await orderAudits(payment)).length, 0)
      await assertUnpaid(invoice, payment)
      expectError(await submit({ invoiceId: invoice.id }, { status: 409 }), 'CONFLICT', 'Check provider order before retry')
    }
    assert.equal(provider.mock.calls.length, 5)
  })

  await scenario('concurrent HTTP attempts cannot create a second provider order while reserved', async (st) => {
    const invoice = await invoiceFor()
    let providerEntered
    let releaseProvider
    const entered = new Promise((resolve) => { providerEntered = resolve })
    const hold = new Promise((resolve) => { releaseProvider = resolve })
    const provider = stubOrders(st, async (payload) => {
      providerEntered()
      await hold
      return { ...payload, id: 'order_concurrent001', status: 'created' }
    })
    const first = submit({ invoiceId: invoice.id }, { status: null }).then((response) => response)
    try {
      // If the first request fails before entering the provider, surface that failure instead of hanging.
      await Promise.race([entered, first.then(() => { throw new Error('Order did not reach the provider') })])
      const competing = await submit({ invoiceId: invoice.id }, { status: 409 })
      expectError(competing, 'CONFLICT', 'Check provider order before retry')
      assert.equal(provider.mock.calls.length, 1)
      assert.equal(await Payment.countDocuments({ invoiceId: invoice.id }), 1)
    } finally {
      releaseProvider()
    }
    const response = await first
    assert.equal(response.status, 201)
    const payment = await Payment.findOne({ invoiceId: invoice.id })
    expectOrder(response, payment, invoice)
    assert.equal((await orderAudits(payment)).length, 1)
    await assertUnpaid(invoice, payment)
    expectOrder(await submit({ invoiceId: invoice.id }), payment, invoice)
    assert.equal(provider.mock.calls.length, 1)
  })

  await scenario('simultaneous reservation requests converge on one payment and provider order', async (st) => {
    const invoice = await invoiceFor()
    const provider = stubOrders(st)
    const responses = await Promise.all([1, 2].map(() => submit({ invoiceId: invoice.id }, { status: null })))
    assert.ok(responses.every(({ status }) => [201, 409].includes(status)))
    assert.ok(responses.some(({ status }) => status === 201))
    const [payment] = await Payment.find({ invoiceId: invoice.id })
    assert.equal(await Payment.countDocuments({ invoiceId: invoice.id }), 1)
    assert.equal(provider.mock.calls.length, 1)
    assert.equal((await orderAudits(payment)).length, 1)
    for (const response of responses) {
      if (response.status === 201) expectOrder(response, payment, invoice)
      else expectError(response, 'CONFLICT', 'Check provider order before retry')
    }
    await assertUnpaid(invoice, payment)
  })

  await scenario('losing invoice authority during provider I/O prevents finalization', async (st) => {
    const invoice = await invoiceFor()
    const provider = stubOrders(st, async (payload) => {
      await ParentLink.updateOne({ _id: link.id }, { archived: true })
      return { ...payload, id: 'order_linkrevoked', status: 'created' }
    })
    try {
      expectError(await submit({ invoiceId: invoice.id }, { status: 403 }), 'FORBIDDEN', 'Child unavailable')
    } finally {
      await ParentLink.updateOne({ _id: link.id }, { archived: false })
    }
    const payment = await Payment.findOne({ invoiceId: invoice.id })
    assertCreating(payment)
    assert.equal((await orderAudits(payment)).length, 0)
    assert.equal(provider.mock.calls.length, 1)
    await assertUnpaid(invoice, payment)
  })

  await scenario('final audit failure rolls back the order update and preserves the committed reservation', async (st) => {
    const invoice = await invoiceFor()
    const provider = stubOrders(st)
    let sawFinalizedPayment = false
    const createAudit = Audit.create
    st.mock.method(Audit, 'create', async function (entry, ...args) {
      if (entry.action === 'order.created') {
        const payment = await Payment.findById(entry.target)
        sawFinalizedPayment = payment.status === 'created' && Boolean(payment.orderId)
        throw new Error('Synthetic final audit failure')
      }
      return createAudit.call(this, entry, ...args)
    })
    expectError(await submit({ invoiceId: invoice.id }, { status: 500 }), 'INTERNAL', 'INTERNAL')
    assert.equal(sawFinalizedPayment, true)
    const payment = await Payment.findOne({ invoiceId: invoice.id })
    assertCreating(payment)
    await assertUnpaid(invoice, payment)
    assert.equal((await orderAudits(payment)).length, 0)
    expectError(await submit({ invoiceId: invoice.id }, { status: 409 }), 'CONFLICT', 'Check provider order before retry')
    assert.equal(provider.mock.calls.length, 1)
  })

  await scenario('the independent order limiter allows twenty requests and rejects request twenty-one', async (st) => {
    const invoice = await invoiceFor({ paid: true })
    const provider = stubOrders(st, async () => assert.fail('Unexpected provider call'))
    await assertNoWrites(async () => {
      for (let i = 0; i < 20; i++) {
        const response = await submit({ invoiceId: invoice.id }, { status: 409 })
        assert.equal(response.headers['x-ratelimit-limit'], '20')
        assert.equal(response.headers['x-ratelimit-remaining'], String(19 - i))
      }
      expectError(await submit({ invoiceId: invoice.id }, { status: 429 }), 'LIMIT', 'Try again later')
    })
    assert.equal(provider.mock.calls.length, 0)
  })

  const paymentCode = () => 'pay_' + randomBytes(8).toString('hex')
  const verificationBody = (orderId, providerId) => ({
    razorpay_order_id: orderId,
    razorpay_payment_id: providerId,
    razorpay_signature: createHmac('sha256', checkout.RAZORPAY_KEY_SECRET)
      .update(orderId + '|' + providerId).digest('hex'),
  })
  async function verifiedFixture({ invoice, payerId = parent.user.id, changes = {} } = {}) {
    invoice ??= await invoiceFor()
    const payment = await Payment.create({
      invoiceId: invoice.id, payerId: payerId || undefined, orderId: 'order_' + randomBytes(8).toString('hex'),
      status: 'created', ...changes,
    })
    const providerId = paymentCode()
    return { invoice, payment, providerId, body: verificationBody(payment.orderId, providerId) }
  }
  const proofFor = (fixture, changes = {}) => ({
    id: fixture.providerId, order_id: fixture.payment.orderId, amount: fixture.invoice.amountPaise,
    currency: 'INR', status: 'captured', captured: true, ...changes,
  })
  const stubVerify = (st, fixture, changes) => st.mock.method(
    paymentVerificationProvider, 'fetchPayment', async () => proofFor(fixture, changes),
  )
  const submitVerify = (body, { token = parent.token, statusToken, status = 200, query = '' } = {}) => {
    const req = request(app).post(verifyPath + query).send(body)
    if (token) req.auth(token, { type: 'bearer' })
    if (statusToken !== undefined) req.set('X-Status-Token', statusToken)
    return status === null ? req.expect('Content-Type', /json/) : req.expect(status).expect('Content-Type', /json/)
  }
  function resetVerifyRate() {
    const limiter = localVerify().stack[0].handle
    for (const key of ['127.0.0.1', '::ffff:127.0.0.1', '::/56']) limiter.resetKey(key)
  }
  const verificationScenario = (name, run) => t.test(name, async (st) => {
    resetVerifyRate()
    try {
      await run(st)
    } finally {
      Object.assign(process.env, checkout)
      resetVerifyRate()
    }
  })
  async function verificationSnapshot() {
    const rows = []
    for (const Model of [Payment, Invoice, Audit, Notification, WebhookEvent]) {
      rows.push(await Model.find().sort('_id').lean())
    }
    return rows
  }
  async function unchangedVerification(run) {
    const before = await verificationSnapshot()
    await run()
    assert.deepEqual(await verificationSnapshot(), before)
  }
  function expectVerification(response, payment, status) {
    assert.deepEqual(response.body, {
      success: true, message: 'OK', data: { paymentId: payment.id, status },
    })
  }
  const captureAudits = (fixture) => Audit.find({ action: 'invoice.paid', target: fixture.invoice.id })
  const notices = () => Notification.find({ text: 'Payment received' }).sort('_id').lean()
  const noVerificationAudit = () => Audit.countDocuments({ action: 'POST /payments/verify' })
  async function assertCaptured(fixture, beforeNotices) {
    const payment = await Payment.findById(fixture.payment.id)
    assert.equal(payment.status, 'paid')
    assert.equal(payment.providerId, fixture.providerId)
    assert.ok(payment.paidAt instanceof Date && Number.isFinite(payment.paidAt.getTime()))
    assert.equal((await Invoice.findById(fixture.invoice.id)).paid, true)
    const audits = await captureAudits(fixture)
    assert.equal(audits.length, 1)
    assert.equal(audits[0].actorId, undefined)
    const after = await notices()
    const existing = new Set(beforeNotices.map(({ _id }) => String(_id)))
    assert.deepEqual(after.filter(({ _id }) => existing.has(String(_id))), beforeNotices)
    const added = after.filter(({ _id }) => !existing.has(String(_id)))
    if (payment.payerId) {
      assert.equal(added.length, 1)
      assert.deepEqual([String(added[0].userId), added[0].text, added[0].read],
        [String(payment.payerId), 'Payment received', false])
    } else {
      assert.deepEqual(added, [])
    }
    assert.equal(await noVerificationAudit(), 0)
    return payment
  }

  await verificationScenario('verify: authorized parent capture and matching replay commit exactly once', async (st) => {
    const fixture = await verifiedFixture()
    const before = await notices()
    let reads = 0
    const provider = st.mock.method(paymentVerificationProvider, 'fetchPayment', async (id) => {
      assert.equal(id, fixture.providerId)
      // Provider I/O precedes any capture write or audit.
      const stored = await mongoose.connection.db.collection(Payment.collection.collectionName)
        .findOne({ _id: fixture.payment._id })
      assert.equal(stored.status, ++reads === 1 ? 'created' : 'paid')
      return proofFor(fixture)
    })
    expectVerification(await submitVerify(fixture.body), fixture.payment, 'paid')
    const paid = await assertCaptured(fixture, before)
    await unchangedVerification(async () =>
      expectVerification(await submitVerify(fixture.body), fixture.payment, 'paid'))
    assert.equal(provider.mock.calls.length, 2)
    assert.equal((await Payment.findById(paid.id)).paidAt.getTime(), paid.paidAt.getTime())
  })

  await verificationScenario('verify: valid applicant proof captures its invoice without a parent notification', async (st) => {
    const admission = await admissionInvoice()
    const fixture = await verifiedFixture({ invoice: admission.invoice, payerId: null })
    const provider = stubVerify(st, fixture)
    const before = await notices()
    expectVerification(await submitVerify(fixture.body, { token: null, statusToken: admission.statusToken }),
      fixture.payment, 'paid')
    await assertCaptured(fixture, before)
    await unchangedVerification(async () => expectVerification(
      await submitVerify(fixture.body, { token: null, statusToken: admission.statusToken }), fixture.payment, 'paid'))
    assert.equal(provider.mock.calls.length, 2)
  })

  await verificationScenario('verify: unrelated, alternate guardian, wrong role and bad applicant tokens never fetch proof', async (st) => {
    const fixture = await verifiedFixture()
    const admission = await admissionInvoice()
    const appFixture = await verifiedFixture({ invoice: admission.invoice, payerId: null })
    const provider = st.mock.method(paymentVerificationProvider, 'fetchPayment', async () => assert.fail('Unexpected provider call'))
    await unchangedVerification(async () => {
      for (const [token, code, message] of [
        [guardian.token, 403, 'Payment unavailable'], [outsider.token, 403, 'Child unavailable'],
        [teacher.token, 403, 'Role denied'], [null, 401, 'Sign in again'],
      ]) {
        expectError(await submitVerify(fixture.body, { token, status: code }),
          code === 401 ? 'UNAUTHORIZED' : 'FORBIDDEN', message)
      }
      expectError(await submitVerify(appFixture.body, { token: null, statusToken: 'wrong-token', status: 403 }),
        'FORBIDDEN', 'Invalid tracking details')
      expectError(await submitVerify(fixture.body, { token: null, statusToken: admission.statusToken, status: 403 }),
        'FORBIDDEN', 'Payment unavailable')
    })
    assert.equal(provider.mock.calls.length, 0)
  })

  await verificationScenario('verify: strict body/query validation and invalid signatures precede provider lookup', async (st) => {
    const fixture = await verifiedFixture()
    const provider = st.mock.method(paymentVerificationProvider, 'fetchPayment', async () => assert.fail('Unexpected provider call'))
    await unchangedVerification(async () => {
      for (const changes of [
        { razorpay_order_id: undefined }, { razorpay_payment_id: undefined }, { razorpay_signature: undefined },
        { razorpay_payment_id: 'not-a-payment' }, { razorpay_order_id: 'x'.repeat(181) },
        { razorpay_signature: 'x'.repeat(181) }, { amount: 1 }, { currency: 'USD' },
        { status: 'captured' }, { invoiceId: fixture.invoice.id },
      ]) {
        expectError(await submitVerify({ ...fixture.body, ...changes }, { status: 400 }), 'INVALID', 'INVALID')
      }
      expectError(await submitVerify(fixture.body, { query: '?status=paid', status: 400 }), 'INVALID', 'INVALID')
      for (const signature of ['invalid-hex', '0'.repeat(64),
        verificationBody('order_different', fixture.providerId).razorpay_signature]) {
        expectError(await submitVerify({ ...fixture.body, razorpay_signature: signature }, { status: 400 }),
          'INVALID', 'Invalid signature')
      }
    })
    assert.equal(provider.mock.calls.length, 0)
  })

  await verificationScenario('verify: missing, archived and inconsistent local states are rejected', async (st) => {
    const provider = st.mock.method(paymentVerificationProvider, 'fetchPayment', async () => assert.fail('Unexpected provider call'))
    const archived = await verifiedFixture({ changes: { archived: true } })
    const creating = await verifiedFixture({ changes: { status: 'creating' } })
    const inconsistentInvoice = await invoiceFor({ paid: true })
    const unpaidPayment = await verifiedFixture({ invoice: inconsistentInvoice })
    const inconsistentPayment = await verifiedFixture({ changes: { status: 'paid' } })
    await unchangedVerification(async () => {
      for (const body of [verificationBody('order_missing', paymentCode()), archived.body]) {
        expectError(await submitVerify(body, { status: 404 }), 'NOT_FOUND', 'Record unavailable')
      }
      for (const fixture of [creating, unpaidPayment, inconsistentPayment]) {
        expectError(await submitVerify(fixture.body, { status: 409 }), 'CONFLICT', 'Reconcile conflicting payment')
      }
    })
    assert.equal(provider.mock.calls.length, 0)
  })

  await verificationScenario('verify: matching uncaptured evidence stays pending with no writes', async (st) => {
    const fixture = await verifiedFixture()
    const provider = stubVerify(st, fixture, { status: 'authorized', captured: false })
    await unchangedVerification(async () =>
      expectVerification(await submitVerify(fixture.body), fixture.payment, 'pending'))
    assert.equal(provider.mock.calls.length, 1)
  })

  await verificationScenario('verify: provider identity, order, amount, currency and capture state must match', async (st) => {
    const fixture = await verifiedFixture()
    let changes
    const provider = st.mock.method(paymentVerificationProvider, 'fetchPayment', async () => proofFor(fixture, changes))
    await unchangedVerification(async () => {
      for (changes of [
        { id: paymentCode() }, { order_id: 'order_other' }, { amount: 1 }, { currency: 'USD' },
        { status: 'captured', captured: false }, { status: 'unknown' }, { captured: undefined },
      ]) {
        expectError(await submitVerify(fixture.body, { status: 400 }), 'INVALID', 'Capture mismatch')
      }
    })
    assert.equal(provider.mock.calls.length, 7)
  })

  await verificationScenario('verify: default SDK adapter and injected provider failures are sanitized', async (st) => {
    const fixture = await verifiedFixture()
    const sdk = stubPaymentFetch(st, async () => {
      throw new Error('Synthetic private SDK diagnostic ' + checkout.RAZORPAY_KEY_SECRET)
    })
    await unchangedVerification(async () => {
      const sdkResponse = await submitVerify(fixture.body, { status: 500 })
      expectError(sdkResponse, 'INTERNAL', 'Payment verification unavailable')
      assert.equal(sdkResponse.text.includes('Synthetic private SDK'), false)
      assert.equal(sdkResponse.text.includes(checkout.RAZORPAY_KEY_SECRET), false)
      assert.equal(sdk.mock.calls.length, 1)
      assert.deepEqual(sdk.mock.calls[0].arguments, [fixture.providerId])
      const provider = st.mock.method(paymentVerificationProvider, 'fetchPayment', async () => {
        throw new Error('Synthetic private provider diagnostic')
      })
      const response = await submitVerify(fixture.body, { status: 500 })
      expectError(response, 'INTERNAL', 'Payment verification unavailable')
      assert.equal(response.text.includes('Synthetic private'), false)
      assert.equal(provider.mock.calls.length, 1)
      assert.equal(sdk.mock.calls.length, 1)
    })
  })

  await verificationScenario('verify: default SDK adapter fetches the signed provider payment and captures only once', async (st) => {
    const fixture = await verifiedFixture()
    const before = await notices()
    const sdk = stubPaymentFetch(st, async () => proofFor(fixture))
    expectVerification(await submitVerify(fixture.body), fixture.payment, 'paid')
    const paid = await assertCaptured(fixture, before)
    await unchangedVerification(async () =>
      expectVerification(await submitVerify(fixture.body), fixture.payment, 'paid'))
    assert.equal((await Payment.findById(paid.id)).paidAt.getTime(), paid.paidAt.getTime())
    assert.deepEqual(sdk.mock.calls.map(({ arguments: args }) => args), [[fixture.providerId], [fixture.providerId]])
  })

  await verificationScenario('verify: default SDK adapter preserves pending payment with no writes', async (st) => {
    const fixture = await verifiedFixture()
    const sdk = stubPaymentFetch(st, async () => proofFor(fixture, { status: 'authorized', captured: false }))
    await unchangedVerification(async () =>
      expectVerification(await submitVerify(fixture.body), fixture.payment, 'pending'))
    assert.equal(sdk.mock.calls.length, 1)
    assert.deepEqual(sdk.mock.calls[0].arguments, [fixture.providerId])
  })

  await verificationScenario('verify: default SDK adapter rejects invalid provider proof without capture effects', async (st) => {
    const fixture = await verifiedFixture()
    let entity
    const sdk = stubPaymentFetch(st, async () => entity)
    await unchangedVerification(async () => {
      for (entity of [null, proofFor(fixture, { id: paymentCode() }), proofFor(fixture, { order_id: 'order_other' }),
        proofFor(fixture, { amount: 1 }), proofFor(fixture, { currency: 'USD' }),
        proofFor(fixture, { status: 'authorized' })]) {
        expectError(await submitVerify(fixture.body, { status: 400 }), 'INVALID', 'Capture mismatch')
      }
    })
    assert.equal(sdk.mock.calls.length, 6)
    for (const call of sdk.mock.calls) assert.deepEqual(call.arguments, [fixture.providerId])
  })

  await verificationScenario('verify: missing or live-mode credentials cannot initialize the default SDK adapter', async (st) => {
    const fixture = await verifiedFixture()
    const sdk = st.mock.method(Razorpay.prototype, 'addResources', () => assert.fail('Unexpected SDK initialization'))
    await unchangedVerification(async () => {
      for (const [key, value] of [
        ['RAZORPAY_KEY_ID', ''], ['RAZORPAY_KEY_ID', 'rzp_live_synthetic'],
        ['RAZORPAY_KEY_SECRET', ''], ['RAZORPAY_KEY_SECRET', '   '],
      ]) {
        Object.assign(process.env, checkout, { [key]: value })
        expectError(await submitVerify(fixture.body, { status: 409 }), 'CONFLICT', 'Configure test checkout')
        await assert.rejects(paymentVerificationProvider.fetchPayment(fixture.providerId), {
          http: 409, message: 'Configure test checkout',
        })
      }
    })
    assert.equal(sdk.mock.calls.length, 0)
  })

  await verificationScenario('verify: same-payment concurrent verification converges on one capture', async (st) => {
    const fixture = await verifiedFixture()
    const before = await notices()
    let ready
    let release
    const bothFetched = new Promise((resolve) => { ready = resolve })
    const hold = new Promise((resolve) => { release = resolve })
    let calls = 0
    const provider = st.mock.method(paymentVerificationProvider, 'fetchPayment', async () => {
      if (++calls === 2) ready()
      await hold
      return proofFor(fixture)
    })
    const requests = [1, 2].map(() => submitVerify(fixture.body, { status: null }).then((response) => response))
    try {
      await Promise.race([bothFetched, ...requests.map((req) => req.then(() => {
        throw new Error('Verification did not reach the provider')
      }))])
    } finally {
      release()
    }
    const responses = await Promise.all(requests)
    for (const response of responses) {
      assert.equal(response.status, 200)
      expectVerification(response, fixture.payment, 'paid')
    }
    assert.equal(provider.mock.calls.length, 2)
    await assertCaptured(fixture, before)
  })

  await verificationScenario('verify: authority and invoice amount are checked again after provider proof', async (st) => {
    const fixture = await verifiedFixture()
    const provider = st.mock.method(paymentVerificationProvider, 'fetchPayment', async () => {
      await ParentLink.updateOne({ _id: link.id }, { archived: true })
      return proofFor(fixture)
    })
    try {
      await unchangedVerification(async () => expectError(await submitVerify(fixture.body, { status: 403 }),
        'FORBIDDEN', 'Child unavailable'))
    } finally {
      await ParentLink.updateOne({ _id: link.id }, { archived: false })
      provider.mock.restore()
    }
    st.mock.method(paymentVerificationProvider, 'fetchPayment', async () => {
      await Invoice.updateOne({ _id: fixture.invoice.id }, { amountPaise: 500 })
      return proofFor(fixture)
    })
    expectError(await submitVerify(fixture.body, { status: 400 }), 'INVALID', 'Capture mismatch')
    const payment = await Payment.findById(fixture.payment.id)
    assert.equal(payment.status, 'created')
    await assertUnpaid(fixture.invoice, payment)
    assert.equal((await captureAudits(fixture)).length, 0)
  })

  await verificationScenario('verify: notification failure rolls back payment, invoice and audit', async (st) => {
    const fixture = await verifiedFixture()
    stubVerify(st, fixture)
    let observed = false
    const notification = st.mock.method(Notification, 'create', async () => {
      const payment = await Payment.findById(fixture.payment.id)
      const invoice = await Invoice.findById(fixture.invoice.id)
      observed = payment.status === 'paid' && invoice.paid && (await captureAudits(fixture)).length === 1
      throw new Error('Synthetic notification failure')
    })
    await unchangedVerification(async () => expectError(await submitVerify(fixture.body, { status: 500 }),
      'INTERNAL', 'INTERNAL'))
    assert.equal(observed, true)
    notification.mock.restore()
    const before = await notices()
    expectVerification(await submitVerify(fixture.body), fixture.payment, 'paid')
    await assertCaptured(fixture, before)
  })

  await verificationScenario('verify: capture audit failure rolls back paid states before any notification', async (st) => {
    const fixture = await verifiedFixture()
    stubVerify(st, fixture)
    let observed = false
    const create = Audit.create
    st.mock.method(Audit, 'create', async function (entry, ...args) {
      if (entry.action === 'invoice.paid') {
        observed = (await Payment.findById(fixture.payment.id)).status === 'paid' &&
          (await Invoice.findById(fixture.invoice.id)).paid
        throw new Error('Synthetic capture audit failure')
      }
      return create.call(this, entry, ...args)
    })
    await unchangedVerification(async () => expectError(await submitVerify(fixture.body, { status: 500 }),
      'INTERNAL', 'INTERNAL'))
    assert.equal(observed, true)
  })

  await verificationScenario('verify: a provider payment ID already captured elsewhere cannot be assigned again', async (st) => {
    const first = await verifiedFixture()
    const second = await verifiedFixture()
    second.providerId = first.providerId
    second.body = verificationBody(second.payment.orderId, second.providerId)
    const before = await notices()
    const provider = stubVerify(st, first)
    expectVerification(await submitVerify(first.body), first.payment, 'paid')
    await assertCaptured(first, before)
    provider.mock.restore()
    stubVerify(st, second)
    await unchangedVerification(async () => expectError(await submitVerify(second.body, { status: 409 }),
      'CONFLICT', 'CONFLICT'))
  })

  await verificationScenario('verify: signed replay with a different provider identity is denied without a lookup', async (st) => {
    const fixture = await verifiedFixture()
    const provider = stubVerify(st, fixture)
    expectVerification(await submitVerify(fixture.body), fixture.payment, 'paid')
    const other = verificationBody(fixture.payment.orderId, paymentCode())
    await unchangedVerification(async () => expectError(await submitVerify(other, { status: 409 }),
      'CONFLICT', 'Reconcile conflicting payment'))
    assert.equal(provider.mock.calls.length, 1)
  })

  await verificationScenario('verify: independent twenty-per-minute limiter rejects request twenty-one', async (st) => {
    const fixture = await verifiedFixture()
    const provider = stubVerify(st, fixture, { status: 'authorized', captured: false })
    await unchangedVerification(async () => {
      for (let i = 0; i < 20; i++) {
        const response = await submitVerify(fixture.body)
        expectVerification(response, fixture.payment, 'pending')
        assert.equal(response.headers['x-ratelimit-limit'], '20')
        assert.equal(response.headers['x-ratelimit-remaining'], String(19 - i))
      }
      expectError(await submitVerify(fixture.body, { status: 429 }), 'LIMIT', 'Try again later')
    })
    assert.equal(provider.mock.calls.length, 20)
  })

  const eventCode = () => 'evt_' + randomBytes(8).toString('hex')
  const capturedPayload = (fixture, changes = {}) => JSON.stringify({
    event: 'payment.captured',
    payload: { payment: { entity: proofFor(fixture, changes) } },
  }, null, 2)
  const signEvent = (body, secret = checkout.RAZORPAY_WEBHOOK_SECRET) =>
    createHmac('sha256', secret).update(body).digest('hex')
  const submitWebhook = (body, {
    signature = signEvent(body), eventId, status = 200, query = '', type = 'application/json',
  } = {}) => {
    const req = request(app).post(webhookPath + query).set('Content-Type', type)
    if (Buffer.isBuffer(body)) req.serialize((value) => value)
    req.send(body)
    if (signature !== null) req.set('X-Razorpay-Signature', signature)
    if (eventId !== undefined) req.set('X-Razorpay-Event-Id', eventId)
    return status === null ? req.expect('Content-Type', /json/) : req.expect(status).expect('Content-Type', /json/)
  }
  const webhookScenario = (name, run) => t.test(name, async (st) => {
    resetVerifyRate()
    try {
      await run(st)
    } finally {
      Object.assign(process.env, checkout)
      resetVerifyRate()
    }
  })
  const noWebhookLookup = (st) => st.mock.method(
    paymentVerificationProvider, 'fetchPayment', async () => assert.fail('Webhook must not fetch provider data'),
  )
  async function expectEvent(fixture, eventId) {
    const rows = await WebhookEvent.find({ eventId })
    assert.equal(rows.length, 1)
    assert.equal(String(rows[0].paymentId), fixture.payment.id)
    assert.equal(await Audit.countDocuments({ action: 'POST /payments/webhook' }), 0)
    return rows[0]
  }
  function expectNullAck(response) {
    assert.deepEqual(response.body, { success: true, message: 'OK', data: null })
  }

  await webhookScenario('webhook: a valid raw signed capture records event, payment, invoice, audit and notice', async (st) => {
    const fixture = await verifiedFixture()
    const eventId = eventCode()
    const before = await notices()
    const provider = noWebhookLookup(st)
    const raw = capturedPayload(fixture)
    expectVerification(await submitWebhook(raw, { eventId }), fixture.payment, 'paid')
    await assertCaptured(fixture, before)
    await expectEvent(fixture, eventId)
    assert.equal(provider.mock.calls.length, 0)
  })

  await webhookScenario('webhook: applicant capture creates no parent notification', async (st) => {
    const admission = await admissionInvoice()
    const fixture = await verifiedFixture({ invoice: admission.invoice, payerId: null })
    const eventId = eventCode()
    const before = await notices()
    const provider = noWebhookLookup(st)
    expectVerification(await submitWebhook(capturedPayload(fixture), { eventId }), fixture.payment, 'paid')
    await assertCaptured(fixture, before)
    await expectEvent(fixture, eventId)
    assert.equal(provider.mock.calls.length, 0)
  })

  await webhookScenario('webhook: missing or invalid signatures and altered raw bytes precede all database lookups', async (st) => {
    const fixture = await verifiedFixture()
    const raw = capturedPayload(fixture)
    const eventId = eventCode()
    const lookup = st.mock.method(Payment, 'findOne', () => assert.fail('Unexpected payment lookup'))
    const provider = noWebhookLookup(st)
    await unchangedVerification(async () => {
      for (const signature of [null, 'invalid', '0'.repeat(64), signEvent(raw, checkout.RAZORPAY_KEY_SECRET)]) {
        expectError(await submitWebhook(raw, { eventId, signature, status: 400 }), 'INVALID', 'Invalid signature')
      }
      expectError(await submitWebhook(raw + '\n', { eventId, signature: signEvent(raw), status: 400 }),
        'INVALID', 'Invalid signature')
      process.env.RAZORPAY_WEBHOOK_SECRET = ''
      expectError(await submitWebhook(raw, { eventId, status: 400 }), 'INVALID', 'Invalid signature')
    })
    assert.equal(lookup.mock.calls.length, 0)
    assert.equal(provider.mock.calls.length, 0)
  })

  await webhookScenario('webhook: valid signatures cannot bypass missing or live-mode checkout credentials', async (st) => {
    const fixture = await verifiedFixture()
    const raw = capturedPayload(fixture)
    const eventId = eventCode()
    const lookup = st.mock.method(Payment, 'findOne', () => assert.fail('Unexpected payment lookup'))
    const provider = noWebhookLookup(st)
    const sdk = st.mock.method(Razorpay.prototype, 'addResources', () => assert.fail('Unexpected SDK initialization'))
    await unchangedVerification(async () => {
      for (const [key, value] of [
        ['RAZORPAY_KEY_ID', ''], ['RAZORPAY_KEY_ID', 'rzp_live_synthetic'],
        ['RAZORPAY_KEY_SECRET', ''], ['RAZORPAY_KEY_SECRET', '   '],
      ]) {
        Object.assign(process.env, checkout, { [key]: value })
        expectError(await submitWebhook(raw, { eventId, status: 409 }), 'CONFLICT', 'Configure test checkout')
        expectError(await submitWebhook(JSON.stringify({ event: 'payment.failed' }), { status: 409 }),
          'CONFLICT', 'Configure test checkout')
      }
      // The independent webhook signature check retains precedence over configuration.
      expectError(await submitWebhook(raw, { eventId, signature: '0'.repeat(64), status: 400 }),
        'INVALID', 'Invalid signature')
    })
    assert.equal(lookup.mock.calls.length, 0)
    assert.equal(provider.mock.calls.length, 0)
    assert.equal(sdk.mock.calls.length, 0)
  })

  await webhookScenario('webhook: malformed signed JSON and invalid transport are rejected safely', async (st) => {
    const lookup = st.mock.method(Payment, 'findOne', () => assert.fail('Unexpected payment lookup'))
    const provider = noWebhookLookup(st)
    await unchangedVerification(async () => {
      for (const raw of ['{bad json', '[]', 'null', '{}', '{"event":""}']) {
        expectError(await submitWebhook(raw, { status: 400 }), 'INVALID', 'Invalid webhook body')
      }
      expectError(await submitWebhook(Buffer.from([0xff]), { status: 400 }),
        'INVALID', 'Invalid webhook body')
      expectError(await submitWebhook('{"event":"payment.captured"}', { type: 'text/plain', status: 400 }),
        'INVALID', 'Invalid webhook body')
      expectError(await submitWebhook('{"event":"order.paid"}', { query: '?eventId=client', status: 400 }),
        'INVALID', 'INVALID')
      // Even malformed JSON must pass the signature gate first.
      expectError(await submitWebhook('{bad json', { signature: '0'.repeat(64), status: 400 }),
        'INVALID', 'Invalid signature')
    })
    assert.equal(lookup.mock.calls.length, 0)
    assert.equal(provider.mock.calls.length, 0)
  })

  await webhookScenario('webhook: irrelevant signed events acknowledge null even without event ID', async (st) => {
    const lookup = st.mock.method(Payment, 'findOne', () => assert.fail('Unexpected payment lookup'))
    const provider = noWebhookLookup(st)
    await unchangedVerification(async () => {
      expectNullAck(await submitWebhook(JSON.stringify({ event: 'payment.failed' })))
      expectNullAck(await submitWebhook(JSON.stringify({ event: 'order.paid' }), { eventId: eventCode() }))
    })
    assert.equal(lookup.mock.calls.length, 0)
    assert.equal(provider.mock.calls.length, 0)
  })

  await webhookScenario('webhook: captured events require bounded event IDs and valid payment entities', async (st) => {
    const fixture = await verifiedFixture()
    const lookup = st.mock.method(Payment, 'findOne', () => assert.fail('Unexpected payment lookup'))
    const provider = noWebhookLookup(st)
    await unchangedVerification(async () => {
      const raw = capturedPayload(fixture)
      for (const eventId of [undefined, '', 'x'.repeat(181)]) {
        expectError(await submitWebhook(raw, { eventId, status: 400 }), 'INVALID', 'INVALID')
      }
      expectError(await submitWebhook('{"event":"payment.captured"}', { eventId: eventCode(), status: 400 }),
        'INVALID', 'Capture mismatch')
      for (const changes of [
        { id: 'not-a-payment' }, { order_id: 'not-an-order' }, { amount: 0 }, { amount: 1.25 },
        { currency: 'USD' }, { status: 'authorized' }, { captured: false },
      ]) {
        expectError(await submitWebhook(capturedPayload(fixture, changes), { eventId: eventCode(), status: 400 }),
          'INVALID', 'Capture mismatch')
      }
    })
    assert.equal(lookup.mock.calls.length, 0)
    assert.equal(provider.mock.calls.length, 0)
  })

  await webhookScenario('webhook: unknown or archived orders and invoice amount mismatch leave all records unchanged', async (st) => {
    const fixture = await verifiedFixture()
    const archived = await verifiedFixture({ changes: { archived: true } })
    const provider = noWebhookLookup(st)
    await unchangedVerification(async () => {
      expectError(await submitWebhook(capturedPayload(fixture, { order_id: 'order_unknown' }),
        { eventId: eventCode(), status: 404 }), 'NOT_FOUND', 'Record unavailable')
      expectError(await submitWebhook(capturedPayload(archived), { eventId: eventCode(), status: 404 }),
        'NOT_FOUND', 'Record unavailable')
      expectError(await submitWebhook(capturedPayload(fixture, { amount: 1 }), { eventId: eventCode(), status: 400 }),
        'INVALID', 'Capture mismatch')
    })
    assert.equal(provider.mock.calls.length, 0)
  })

  await webhookScenario('webhook: same-event replay has no effects and new event on paid payment records only the event', async (st) => {
    const fixture = await verifiedFixture()
    const firstEvent = eventCode()
    const secondEvent = eventCode()
    const before = await notices()
    const provider = noWebhookLookup(st)
    const raw = capturedPayload(fixture)
    expectVerification(await submitWebhook(raw, { eventId: firstEvent }), fixture.payment, 'paid')
    const paid = await assertCaptured(fixture, before)
    await expectEvent(fixture, firstEvent)
    await unchangedVerification(async () =>
      expectVerification(await submitWebhook(raw, { eventId: firstEvent }), fixture.payment, 'paid'))
    const previous = await verificationSnapshot()
    expectVerification(await submitWebhook(raw, { eventId: secondEvent }), fixture.payment, 'paid')
    await expectEvent(fixture, secondEvent)
    const after = await verificationSnapshot()
    assert.deepEqual(after.slice(0, 4), previous.slice(0, 4))
    assert.equal(after[4].length, previous[4].length + 1)
    assert.equal((await Payment.findById(paid.id)).paidAt.getTime(), paid.paidAt.getTime())
    await assertCaptured(fixture, before)
    assert.equal(provider.mock.calls.length, 0)
  })

  await webhookScenario('webhook: an event ID cannot be reassigned and conflicting provider ID cannot replace a capture', async (st) => {
    const first = await verifiedFixture()
    const second = await verifiedFixture()
    const eventId = eventCode()
    const provider = noWebhookLookup(st)
    expectVerification(await submitWebhook(capturedPayload(first), { eventId }), first.payment, 'paid')
    await unchangedVerification(async () => {
      expectError(await submitWebhook(capturedPayload(second), { eventId, status: 409 }),
        'CONFLICT', 'Conflicting webhook event')
      expectError(await submitWebhook(capturedPayload(first, { id: paymentCode() }), { eventId: eventCode(), status: 409 }),
        'CONFLICT', 'Reconcile conflicting payment')
    })
    await expectEvent(first, eventId)
    await assertUnpaid(second.invoice, await Payment.findById(second.payment.id))
    assert.equal(provider.mock.calls.length, 0)
  })

  await webhookScenario('webhook: concurrent duplicate deliveries converge on one event and capture', async (st) => {
    const fixture = await verifiedFixture()
    const raw = capturedPayload(fixture)
    const eventId = eventCode()
    const before = await notices()
    const provider = noWebhookLookup(st)
    const results = await Promise.all([1, 2].map(() => submitWebhook(raw, { eventId })))
    for (const result of results) expectVerification(result, fixture.payment, 'paid')
    await assertCaptured(fixture, before)
    await expectEvent(fixture, eventId)
    assert.equal(provider.mock.calls.length, 0)
  })

  await webhookScenario('webhook: competing fresh event inserts on an already-paid payment reconcile exactly once', async (st) => {
    const fixture = await verifiedFixture()
    const raw = capturedPayload(fixture)
    const initial = eventCode()
    const repeated = eventCode()
    const provider = noWebhookLookup(st)
    expectVerification(await submitWebhook(raw, { eventId: initial }), fixture.payment, 'paid')
    const previous = await verificationSnapshot()
    let ready
    let release
    const bothEntered = new Promise((resolve) => { ready = resolve })
    const hold = new Promise((resolve) => { release = resolve })
    const create = WebhookEvent.create
    let attempts = 0
    st.mock.method(WebhookEvent, 'create', async function (entry, ...args) {
      if (entry.eventId === repeated) {
        if (++attempts === 2) ready()
        await hold
      }
      return create.call(this, entry, ...args)
    })
    const requests = [1, 2].map(() => submitWebhook(raw, { eventId: repeated, status: null }).then((result) => result))
    try {
      await Promise.race([bothEntered, ...requests.map((req) => req.then(() => {
        throw new Error('Duplicate event did not reach the insert')
      }))])
    } finally {
      release()
    }
    for (const result of await Promise.all(requests)) {
      assert.equal(result.status, 200)
      expectVerification(result, fixture.payment, 'paid')
    }
    assert.ok(attempts >= 2)
    await expectEvent(fixture, repeated)
    const after = await verificationSnapshot()
    assert.deepEqual(after.slice(0, 4), previous.slice(0, 4))
    assert.equal(after[4].length, previous[4].length + 1)
    assert.equal(provider.mock.calls.length, 0)
  })

  await webhookScenario('webhook: callback verification and signed delivery share capture without duplicate effects', async (st) => {
    const fixture = await verifiedFixture()
    const eventId = eventCode()
    const before = await notices()
    let entered
    let release
    const providerEntered = new Promise((resolve) => { entered = resolve })
    const hold = new Promise((resolve) => { release = resolve })
    const provider = st.mock.method(paymentVerificationProvider, 'fetchPayment', async () => {
      entered()
      await hold
      return proofFor(fixture)
    })
    const verifying = submitVerify(fixture.body, { status: null }).then((result) => result)
    let paid
    try {
      await Promise.race([providerEntered, verifying.then(() => { throw new Error('Verification did not reach mock provider') })])
      expectVerification(await submitWebhook(capturedPayload(fixture), { eventId }), fixture.payment, 'paid')
      paid = await assertCaptured(fixture, before)
    } finally {
      release()
    }
    const response = await verifying
    assert.equal(response.status, 200)
    expectVerification(response, fixture.payment, 'paid')
    await assertCaptured(fixture, before)
    await expectEvent(fixture, eventId)
    assert.equal((await Payment.findById(paid.id)).paidAt.getTime(), paid.paidAt.getTime())
    assert.equal(provider.mock.calls.length, 1)
  })

  await webhookScenario('webhook: callback-first capture adds only the subsequent event row', async (st) => {
    const fixture = await verifiedFixture()
    const eventId = eventCode()
    const before = await notices()
    const provider = stubVerify(st, fixture)
    expectVerification(await submitVerify(fixture.body), fixture.payment, 'paid')
    const paid = await assertCaptured(fixture, before)
    const previous = await verificationSnapshot()
    expectVerification(await submitWebhook(capturedPayload(fixture), { eventId }), fixture.payment, 'paid')
    await expectEvent(fixture, eventId)
    const after = await verificationSnapshot()
    assert.deepEqual(after.slice(0, 4), previous.slice(0, 4))
    assert.equal(after[4].length, previous[4].length + 1)
    assert.equal((await Payment.findById(paid.id)).paidAt.getTime(), paid.paidAt.getTime())
    assert.equal(provider.mock.calls.length, 1)
  })

  await webhookScenario('webhook: event insertion failure rolls back paid state, audit and notification together', async (st) => {
    const fixture = await verifiedFixture()
    const eventId = eventCode()
    const raw = capturedPayload(fixture)
    const provider = noWebhookLookup(st)
    const before = await notices()
    let observed = false
    const create = WebhookEvent.create
    const fail = st.mock.method(WebhookEvent, 'create', async function (entry, ...args) {
      if (entry.eventId === eventId) {
        const payment = await Payment.findById(fixture.payment.id)
        const invoice = await Invoice.findById(fixture.invoice.id)
        observed = payment.status === 'paid' && invoice.paid &&
          (await captureAudits(fixture)).length === 1 && (await notices()).length === before.length + 1
        throw new Error('Synthetic event persistence failure')
      }
      return create.call(this, entry, ...args)
    })
    await unchangedVerification(async () =>
      expectError(await submitWebhook(raw, { eventId, status: 500 }), 'INTERNAL', 'INTERNAL'))
    assert.equal(observed, true)
    fail.mock.restore()
    expectVerification(await submitWebhook(raw, { eventId }), fixture.payment, 'paid')
    await assertCaptured(fixture, before)
    await expectEvent(fixture, eventId)
    assert.equal(provider.mock.calls.length, 0)
  })

  await webhookScenario('webhook: capture audit failure leaves no persisted event or financial transition', async (st) => {
    const fixture = await verifiedFixture()
    const provider = noWebhookLookup(st)
    const eventId = eventCode()
    const create = Audit.create
    let observed = false
    st.mock.method(Audit, 'create', async function (entry, ...args) {
      if (entry.action === 'invoice.paid') {
        observed = (await Payment.findById(fixture.payment.id)).status === 'paid' &&
          (await Invoice.findById(fixture.invoice.id)).paid
        throw new Error('Synthetic webhook audit failure')
      }
      return create.call(this, entry, ...args)
    })
    await unchangedVerification(async () => expectError(
      await submitWebhook(capturedPayload(fixture), { eventId, status: 500 }), 'INTERNAL', 'INTERNAL'))
    assert.equal(observed, true)
    assert.equal(await WebhookEvent.countDocuments({ eventId }), 0)
    assert.equal(provider.mock.calls.length, 0)
  })

  const storedPaidAt = new Date('2026-12-18T08:47:32.123Z')
  async function paidReceiptFixture({ invoice, payerId = parent.user.id, changes = {} } = {}) {
    invoice ??= await invoiceFor({ paid: true })
    const payment = await Payment.create({
      invoiceId: invoice.id, payerId: payerId || undefined,
      orderId: 'order_' + randomBytes(8).toString('hex'), providerId: paymentCode(),
      status: 'paid', paidAt: storedPaidAt, ...changes,
    })
    return { invoice, payment }
  }
  const submitReceipt = (id, { token = parent.token, statusToken, status = 200, query = '', body } = {}) => {
    const req = request(app).get(receiptPath(id) + query)
    if (token) req.auth(token, { type: 'bearer' })
    if (statusToken !== undefined) req.set('X-Status-Token', statusToken)
    if (body !== undefined) req.send(body)
    return req.expect(status).expect('Content-Type', /json/)
  }
  function expectReceipt(response, { invoice, payment }) {
    assert.deepEqual(response.body, {
      success: true, message: 'OK', data: {
        receiptNo: 'TEST-' + payment.id,
        amountPaise: invoice.amountPaise,
        paidAt: payment.paidAt.toISOString(),
        currency: 'INR',
      },
    })
  }
  async function receiptSnapshot() {
    const rows = await verificationSnapshot()
    for (const Model of [User, Login, ParentLink, Application]) {
      rows.push(await Model.find().sort('_id').lean())
    }
    return rows
  }
  async function unchangedReceipt(run) {
    const before = await receiptSnapshot()
    await run()
    assert.deepEqual(await receiptSnapshot(), before)
  }
  const receiptScenario = (name, run) => t.test(name, async (st) => {
    const verification = noWebhookLookup(st)
    const orderProvider = st.mock.method(Razorpay.prototype, 'addResources', () =>
      assert.fail('Receipt must never initialize a provider client'))
    try {
      await run(st)
      assert.equal(verification.mock.calls.length, 0)
      assert.equal(orderProvider.mock.calls.length, 0)
    } finally {
      Object.assign(process.env, checkout)
    }
  })

  await receiptScenario('receipt: authorized parent reads only the stored fields and original timestamp after capture', async () => {
    const fixture = await verifiedFixture()
    const eventId = eventCode()
    expectVerification(await submitWebhook(capturedPayload(fixture), { eventId }), fixture.payment, 'paid')
    const saved = {
      invoice: await Invoice.findById(fixture.invoice.id),
      payment: await Payment.findById(fixture.payment.id),
    }
    await unchangedReceipt(async () => {
      expectReceipt(await submitReceipt(saved.payment.id), saved)
      expectReceipt(await submitReceipt(saved.payment.id), saved)
    })
    assert.equal((await Payment.findById(saved.payment.id)).paidAt.getTime(), saved.payment.paidAt.getTime())
    assert.equal((await captureAudits(fixture)).length, 1)
    await expectEvent(fixture, eventId)
  })

  await receiptScenario('receipt: authorized applicant reads its captured invoice using its private token', async () => {
    const admission = await admissionInvoice()
    const fixture = await verifiedFixture({ invoice: admission.invoice, payerId: null })
    expectVerification(await submitWebhook(capturedPayload(fixture), { eventId: eventCode() }), fixture.payment, 'paid')
    const saved = {
      invoice: await Invoice.findById(fixture.invoice.id),
      payment: await Payment.findById(fixture.payment.id),
    }
    await unchangedReceipt(async () => {
      const response = await submitReceipt(saved.payment.id, { token: null, statusToken: admission.statusToken })
      expectReceipt(response, saved)
      assert.equal(response.text.includes(admission.statusToken), false)
      assert.equal(response.text.includes(saved.payment.providerId), false)
      assert.equal(response.text.includes(saved.payment.orderId), false)
    })
  })

  await receiptScenario('receipt: same-child guardian and unrelated parent cannot read another payer receipt', async () => {
    const fixture = await paidReceiptFixture()
    await unchangedReceipt(async () => {
      expectError(await submitReceipt(fixture.payment.id, { token: guardian.token, status: 403 }),
        'FORBIDDEN', 'Payment unavailable')
      expectError(await submitReceipt(fixture.payment.id, { token: outsider.token, status: 403 }),
        'FORBIDDEN', 'Child unavailable')
    })
  })

  await receiptScenario('receipt: applicant access rejects absent, wrong, cross-application and archived authorization', async () => {
    const admission = await admissionInvoice()
    const unrelated = await admissionInvoice()
    await admission.invoice.set({ paid: true }).save()
    const fixture = await paidReceiptFixture({ invoice: admission.invoice, payerId: null })
    const studentReceipt = await paidReceiptFixture()
    await unchangedReceipt(async () => {
      expectError(await submitReceipt(fixture.payment.id, { status: 403 }), 'FORBIDDEN', 'Invalid tracking details')
      expectError(await submitReceipt(fixture.payment.id, { token: null, status: 401 }), 'UNAUTHORIZED', 'Sign in again')
      for (const statusToken of ['wrong-token', unrelated.statusToken]) {
        expectError(await submitReceipt(fixture.payment.id, { token: null, statusToken, status: 403 }),
          'FORBIDDEN', 'Invalid tracking details')
      }
      expectError(await submitReceipt(studentReceipt.payment.id, {
        token: null, statusToken: admission.statusToken, status: 403,
      }), 'FORBIDDEN', 'Payment unavailable')
    })
    await Application.updateOne({ _id: admission.application.id }, { archived: true })
    await unchangedReceipt(async () => expectError(await submitReceipt(fixture.payment.id, {
      token: null, statusToken: admission.statusToken, status: 403,
    }), 'FORBIDDEN', 'Invalid tracking details'))
  })

  await receiptScenario('receipt: authentication, role and expired sessions are enforced', async () => {
    const fixture = await paidReceiptFixture()
    const expiredSession = await Login.create({
      userId: parent.user.id, tokenHash: randomBytes(32).toString('hex'), expiresAt: new Date(Date.now() - 60_000),
    })
    const expiredToken = jwt.sign({ sub: parent.user.id, sid: expiredSession.id }, signingKey, { expiresIn: '15m' })
    try {
      await unchangedVerification(async () => {
        expectError(await submitReceipt(fixture.payment.id, { token: null, status: 401 }), 'UNAUTHORIZED', 'Sign in again')
        expectError(await submitReceipt(fixture.payment.id, { token: 'invalid-token', status: 401 }),
          'UNAUTHORIZED', 'Sign in again')
        expectError(await submitReceipt(fixture.payment.id, { token: expiredToken, status: 401 }),
          'UNAUTHORIZED', 'Session expired')
        expectError(await submitReceipt(fixture.payment.id, { token: teacher.token, status: 403 }),
          'FORBIDDEN', 'Role denied')
      })
    } finally {
      // Remove the synthetic expired session so later read snapshots cannot race the TTL cleanup.
      await Login.deleteOne({ _id: expiredSession.id })
    }
  })

  await receiptScenario('receipt: an archived parent link cannot authorize a receipt', async () => {
    const fixture = await paidReceiptFixture()
    await ParentLink.updateOne({ _id: link.id }, { archived: true })
    try {
      await unchangedReceipt(async () => expectError(await submitReceipt(fixture.payment.id, { status: 403 }),
        'FORBIDDEN', 'Child unavailable'))
    } finally {
      await ParentLink.updateOne({ _id: link.id }, { archived: false })
    }
  })

  await receiptScenario('receipt: malformed local IDs, provider IDs and unknown payments are rejected', async () => {
    const fixture = await paidReceiptFixture()
    await unchangedReceipt(async () => {
      for (const id of ['invalid', fixture.payment.providerId, fixture.payment.orderId, 'x'.repeat(24)]) {
        expectError(await submitReceipt(id, { status: 400 }), 'INVALID', 'INVALID')
      }
      expectError(await submitReceipt(newId(), { status: 404 }), 'NOT_FOUND', 'Record unavailable')
    })
  })

  await receiptScenario('receipt: strict empty body and query reject client-supplied receipt fields', async () => {
    const fixture = await paidReceiptFixture()
    await unchangedReceipt(async () => {
      for (const [key, value] of [
        ['amountPaise', 1], ['currency', 'USD'], ['payerId', guardian.user.id], ['receiptNo', 'fake'],
      ]) {
        expectError(await submitReceipt(fixture.payment.id, { body: { [key]: value }, status: 400 }),
          'INVALID', 'INVALID')
        expectError(await submitReceipt(fixture.payment.id, { query: '?' + key + '=' + value, status: 400 }),
          'INVALID', 'INVALID')
      }
    })
  })

  await receiptScenario('receipt: creating and created payments cannot produce a receipt', async () => {
    const created = await verifiedFixture()
    const creating = await verifiedFixture({ changes: { status: 'creating', orderId: undefined } })
    await unchangedReceipt(async () => {
      for (const fixture of [created, creating]) {
        expectError(await submitReceipt(fixture.payment.id, { status: 409 }), 'CONFLICT', 'Awaiting capture')
      }
    })
  })

  await receiptScenario('receipt: archived payments and archived or missing invoices are unavailable', async () => {
    const archivedPayment = await paidReceiptFixture({ changes: { archived: true } })
    const archivedInvoice = await paidReceiptFixture({ invoice: await invoiceFor({ paid: true, archived: true }) })
    const missingInvoice = await paidReceiptFixture({ changes: { invoiceId: newId() } })
    await unchangedReceipt(async () => {
      for (const fixture of [archivedPayment, archivedInvoice, missingInvoice]) {
        expectError(await submitReceipt(fixture.payment.id, { status: 404 }), 'NOT_FOUND', 'Record unavailable')
      }
    })
  })

  await receiptScenario('receipt: inconsistent paid status, provider references and timestamps require reconciliation', async () => {
    const fixtures = [
      await paidReceiptFixture({ invoice: await invoiceFor() }),
      await paidReceiptFixture({ changes: { status: 'created', providerId: undefined, paidAt: undefined } }),
      await paidReceiptFixture({ changes: { providerId: undefined } }),
      await paidReceiptFixture({ changes: { paidAt: undefined } }),
      await paidReceiptFixture({ changes: { orderId: undefined } }),
      await paidReceiptFixture({ changes: { providerId: 'invalid' } }),
      await paidReceiptFixture({ invoice: await invoiceFor(), changes: { status: 'created' } }),
    ]
    await unchangedReceipt(async () => {
      for (const fixture of fixtures) {
        expectError(await submitReceipt(fixture.payment.id, { status: 409 }), 'CONFLICT', 'Reconcile conflicting payment')
      }
    })
  })

  await receiptScenario('receipt: invalid stored amounts cannot be represented as a valid receipt', async () => {
    const fixtures = []
    for (const amountPaise of [0, -1, 1.5, 1e20]) {
      fixtures.push(await paidReceiptFixture({ invoice: await invoiceFor({ amountPaise, paid: true }) }))
    }
    await unchangedReceipt(async () => {
      for (const fixture of fixtures) {
        expectError(await submitReceipt(fixture.payment.id, { status: 400 }), 'INVALID', 'Invalid invoice amount')
      }
    })
  })

  await receiptScenario('receipt: a paid student invoice requires its recorded payer and needs no provider configuration', async () => {
    const paid = await paidReceiptFixture()
    const unbound = await paidReceiptFixture({ payerId: null })
    process.env.RAZORPAY_KEY_ID = ''
    process.env.RAZORPAY_KEY_SECRET = ''
    process.env.RAZORPAY_WEBHOOK_SECRET = ''
    await unchangedReceipt(async () => {
      expectReceipt(await submitReceipt(paid.payment.id), paid)
      expectError(await submitReceipt(unbound.payment.id, { status: 403 }), 'FORBIDDEN', 'Payment unavailable')
    })
  })

  const readStatus = (id, { token = parent.token, statusToken, status = 200, query = '', body, type } = {}) => {
    const req = request(app).get(statusPath(id) + query)
    if (token) req.auth(token, { type: 'bearer' })
    if (statusToken !== undefined) req.set('X-Status-Token', statusToken)
    if (type) req.set('Content-Type', type)
    if (body !== undefined) req.send(body)
    return req.expect(status).expect('Cache-Control', 'no-store').expect('Content-Type', /json/)
  }
  function expectStatus(response, invoice, state, payment = null) {
    assert.deepEqual(response.body, {
      success: true, message: 'OK',
      data: { invoiceId: invoice.id, amountPaise: invoice.amountPaise, currency: 'INR', state, paymentId: payment?.id ?? null },
    })
  }

  await scenario('previous returning-family orders remain reconcilable after provisioning changes during provider I/O', async (st) => {
    Object.assign(process.env, invitationConfig)
    resetVerifyRate()
    const candidateParent = await actor('prior-order-parent', 'parent')
    const { invoice, statusToken } = await admissionInvoice({ existingParent: candidateParent.user })
    const provider = stubOrders(st, async (payload) => {
      process.env.ACCOUNT_PROVISIONING_MODE = 'legacy'
      return { ...payload, id: 'order_priorreturning', status: 'created' }
    })
    const applicant = { token: null, statusToken }
    const blocked = await submit({ invoiceId: invoice.id }, { ...applicant, status: 409 })
    expectError(blocked, 'CONFLICT', 'Payment unavailable')
    assert.equal(blocked.text.includes('order_priorreturning'), false)
    const payment = await Payment.findOne({ invoiceId: invoice.id })
    assert.equal(payment.orderId, 'order_priorreturning')
    assert.equal((await IdentityClaim.findOne({ paymentId: payment.id })).state, 'order-created')
    expectError(await submit({ invoiceId: invoice.id }, { ...applicant, status: 409 }), 'CONFLICT', 'Payment unavailable')
    assert.equal(provider.mock.calls.length, 1)
    expectStatus(await readStatus(invoice.id, applicant), invoice, 'created', payment)
    const providerId = paymentCode()
    const fixture = { invoice, payment, providerId, body: verificationBody(payment.orderId, providerId) }
    const verify = stubVerify(st, fixture)
    expectVerification(await submitVerify(fixture.body, applicant), payment, 'paid')
    const eventId = eventCode()
    for (let attempt = 0; attempt < 2; attempt++) {
      expectVerification(await submitWebhook(capturedPayload(fixture), { eventId }), payment, 'paid')
    }
    assert.equal(verify.mock.calls.length, 1)
    assert.equal(await Payment.countDocuments({ invoiceId: invoice.id }), 1)
    assert.equal((await captureAudits(fixture)).length, 1)
    await expectEvent(fixture, eventId)
    assert.equal((await IdentityClaim.findOne({ paymentId: payment.id })).state, 'captured')
    const paid = await Payment.findById(payment.id)
    expectStatus(await readStatus(invoice.id, applicant), invoice, 'paid', paid)
    expectReceipt(await submitReceipt(paid.id, applicant), { invoice, payment: paid })
    expectError(await submitReceipt(paid.id, { ...applicant, statusToken: 'wrong-token', status: 403 }),
      'FORBIDDEN', 'Invalid tracking details')
    resetVerifyRate()
  })

  await receiptScenario('payment status: all four states are minimal, read-only and independent of provider configuration', async () => {
    const none = await invoiceFor()
    const creatingInvoice = await invoiceFor()
    const creating = await Payment.create({ invoiceId: creatingInvoice.id, payerId: parent.user.id, status: 'creating' })
    const created = await verifiedFixture()
    const paid = await paidReceiptFixture()
    Object.assign(process.env, { RAZORPAY_KEY_ID: '', RAZORPAY_KEY_SECRET: '', RAZORPAY_WEBHOOK_SECRET: '' })
    await unchangedReceipt(async () => {
      expectStatus(await readStatus(none.id, { token: guardian.token }), none, 'none')
      expectStatus(await readStatus(creatingInvoice.id), creatingInvoice, 'creating', creating)
      expectStatus(await readStatus(created.invoice.id), created.invoice, 'created', created.payment)
      expectStatus(await readStatus(paid.invoice.id), paid.invoice, 'paid', paid.payment)
    })
  })

  await receiptScenario('payment status: missing, archived, foreign and other-payer invoices are opaque', async () => {
    const none = await invoiceFor()
    const bound = await paidReceiptFixture()
    const archived = await invoiceFor({ archived: true })
    await unchangedReceipt(async () => {
      for (const [id, token] of [
        [newId(), parent.token], [archived.id, parent.token], [none.id, outsider.token],
        [bound.invoice.id, guardian.token], [bound.invoice.id, outsider.token],
      ]) expectError(await readStatus(id, { token, status: 404 }), 'NOT_FOUND', 'Payment unavailable')
    })
    await ParentLink.updateOne({ _id: link.id }, { archived: true })
    try {
      await unchangedReceipt(async () => expectError(await readStatus(bound.invoice.id, { status: 404 }),
        'NOT_FOUND', 'Payment unavailable'))
    } finally {
      await ParentLink.updateOne({ _id: link.id }, { archived: false })
    }
    await User.updateOne({ _id: child.user.id }, { archived: true })
    try {
      await unchangedReceipt(async () => expectError(await readStatus(bound.invoice.id, { status: 404 }),
        'NOT_FOUND', 'Payment unavailable'))
    } finally {
      await User.updateOne({ _id: child.user.id }, { archived: false })
    }
  })

  await receiptScenario('payment status: bearer authentication and stored session expiry retain their existing errors', async () => {
    const invoice = await invoiceFor()
    const expired = await Login.create({
      userId: parent.user.id, tokenHash: randomBytes(32).toString('hex'), expiresAt: new Date(Date.now() - 60_000),
    })
    const expiredToken = jwt.sign({ sub: parent.user.id, sid: expired.id }, signingKey, { expiresIn: '15m' })
    try {
      await unchangedVerification(async () => {
        expectError(await readStatus(invoice.id, { token: null, status: 401 }), 'UNAUTHORIZED', 'Sign in again')
        expectError(await readStatus(invoice.id, { token: 'invalid', status: 401 }), 'UNAUTHORIZED', 'Sign in again')
        expectError(await readStatus(invoice.id, { token: expiredToken, status: 401 }), 'UNAUTHORIZED', 'Session expired')
        expectError(await readStatus(invoice.id, { token: teacher.token, status: 403 }), 'FORBIDDEN', 'Role denied')
      })
    } finally {
      await Login.deleteOne({ _id: expired.id })
    }
  })

  await receiptScenario('payment status: rejects malformed invoice IDs, unknown query fields and any payload', async () => {
    const invoice = await invoiceFor()
    await unchangedReceipt(async () => {
      for (const id of ['invalid', 'A'.repeat(24), 'order_synthetic']) {
        expectError(await readStatus(id, { status: 400 }), 'INVALID', 'INVALID')
      }
      for (const query of ['?invoiceId=' + invoice.id, '?payerId=' + parent.user.id, '?state=paid']) {
        expectError(await readStatus(invoice.id, { query, status: 400 }), 'INVALID', 'INVALID')
      }
      expectError(await readStatus(invoice.id, { body: { paid: true }, status: 400 }), 'INVALID', 'INVALID')
      expectError(await readStatus(invoice.id, { body: {}, status: 400 }), 'INVALID', 'Invalid request')
      expectError(await readStatus(invoice.id, { body: 'extra', type: 'text/plain', status: 400 }), 'INVALID', 'Invalid request')
    })
  })

  await receiptScenario('payment status: an inconsistent snapshot cannot produce a success envelope', async () => {
    const paidWithoutPayment = await invoiceFor({ paid: true })
    const invalidAmount = await invoiceFor({ amountPaise: 1.25 })
    const invalid = [paidWithoutPayment, invalidAmount]
    for (const [invoiceChanges, paymentChanges] of [
      [{ paid: true }, { status: 'creating', orderId: undefined }],
      [{}, { status: 'creating' }],
      [{}, { status: 'created', orderId: undefined }],
      [{}, { status: 'created', providerId: paymentCode() }],
      [{}, { status: 'created', archived: true }],
      [{}, { status: 'paid', providerId: paymentCode(), paidAt: storedPaidAt }],
      [{ paid: true }, { status: 'paid', providerId: paymentCode() }],
      [{ paid: true }, { status: 'paid', providerId: 'invalid-' + paymentCode(), paidAt: storedPaidAt }],
    ]) {
      const invoice = await invoiceFor(invoiceChanges)
      await verifiedFixture({ invoice, changes: paymentChanges })
      invalid.push(invoice)
    }
    await unchangedReceipt(async () => {
      for (const invoice of invalid) {
        expectError(await readStatus(invoice.id, { status: 409 }), 'CONFLICT', 'Reconcile conflicting payment')
      }
    })
  })

  await receiptScenario('payment status: snapshot stays consistent across concurrent capture and webhook replay', async (st) => {
    const fixture = await verifiedFixture()
    const entered = Promise.withResolvers()
    const release = Promise.withResolvers()
    const findOne = Payment.findOne
    let interrupted = false
    st.mock.method(Payment, 'findOne', function (filter, ...args) {
      const query = findOne.call(this, filter, ...args)
      if (!interrupted && String(filter.invoiceId) === fixture.invoice.id) {
        interrupted = true
        const exec = query.exec
        st.mock.method(query, 'exec', async function (...args) {
          entered.resolve()
          await release.promise
          return exec.apply(this, args)
        })
      }
      return query
    })
    const beforeNotices = await notices()
    const reading = readStatus(fixture.invoice.id).then((response) => response)
    try {
      await Promise.race([entered.promise, reading.then(() => assert.fail('Status finished before the payment read'))])
      const eventId = eventCode()
      const raw = capturedPayload(fixture)
      expectVerification(await submitWebhook(raw, { eventId }), fixture.payment, 'paid')
      release.resolve()
      expectStatus(await reading, fixture.invoice, 'created', fixture.payment)
      await unchangedReceipt(async () => {
        expectStatus(await readStatus(fixture.invoice.id), fixture.invoice, 'paid', fixture.payment)
        expectVerification(await submitWebhook(raw, { eventId }), fixture.payment, 'paid')
      })
      await assertCaptured(fixture, beforeNotices)
      await expectEvent(fixture, eventId)
      await assert.rejects(Payment.create({ invoiceId: fixture.invoice.id, status: 'creating' }), { code: 11000 })
    } finally {
      release.resolve()
      await reading
    }
  })
})
