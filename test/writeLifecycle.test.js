import assert from 'node:assert/strict'
import { devNull } from 'node:os'
import test from 'node:test'
import { setImmediate as nextTurn } from 'node:timers/promises'

Object.assign(process.env, {
  DOTENV_CONFIG_PATH: devNull,
  DOTENV_PATH: devNull,
  NODE_ENV: 'test',
  MONGODB_URI: '',
  JWT_SECRET: 'schoolhub-write-lifecycle-synthetic-secret-only',
  PORTAL: 'http://localhost:5173',
  SITE: 'http://localhost:3000',
  RAZORPAY_KEY_ID: '',
})

const { default: mongoose } = await import('mongoose')
const { Audit } = await import('../src/models/audit.model.js')
const { audit } = await import('../src/services/audit.service.js')
const { deferCommittedEvent, runWrite, setCommittedEventPublisher } = await import('../src/services/write.service.js')
const { applyEffects, sendSuccess } = await import('../src/utils/response.util.js')

const action = 'PATCH /admin/users/:id'
const cookieOptions = Object.freeze({ httpOnly: true, path: '/api/v1/auth' })
const setCookie = (value) => ({ kind: 'setCookie', name: 'school', value, options: cookieOptions })
const clearCookie = { kind: 'clearCookie', name: 'school', options: cookieOptions }

// Top-level tests run serially. Node restores each test's mocks on completion.
// Control the transaction boundary so tests can observe discarded attempts and delayed commit outcomes.
function stubLifecycle(t, {
  transact = async (callback) => callback(),
  createAudit = async () => undefined,
} = {}) {
  return {
    transaction: t.mock.method(mongoose.connection, 'transaction', transact),
    create: t.mock.method(Audit, 'create', createAudit),
  }
}

function cookieResponse() {
  const calls = []
  const res = {
    cookie: (...args) => calls.push(['set', ...args]),
    clearCookie: (...args) => calls.push(['clear', ...args]),
  }
  return { res, calls }
}

test('standard write awaits work and audit before returning the transaction outcome', async (t) => {
  const workGate = Promise.withResolvers()
  const auditGate = Promise.withResolvers()
  const events = []
  const input = { actor: { id: 'actor' }, key: 'target', body: { reason: 'edit' }, query: { limit: 5 } }
  const data = { _id: { toString: () => assert.fail('input.key takes precedence') } }
  const set = setCookie('successful-attempt')
  const { transaction, create } = stubLifecycle(t, {
    async transact(callback) {
      assert.strictEqual(this, mongoose.connection)
      events.push('transaction start')
      const outcome = await callback()
      events.push('transaction resolved')
      return outcome
    },
    async createAudit() {
      events.push('audit entered')
      await auditGate.promise
      events.push('audit completed')
    },
  })

  const pending = runWrite(input, { action }, async ({ defer, ...values }) => {
    assert.deepEqual(values, input)
    assert.strictEqual(values.actor, input.actor)
    assert.strictEqual(values.body, input.body)
    assert.strictEqual(values.query, input.query)
    defer(set)
    defer(clearCookie)
    events.push('work entered')
    await workGate.promise
    events.push('work completed')
    return data
  }).then((outcome) => {
    events.push('outcome delivered')
    return outcome
  })
  pending.catch(() => {})
  try {
    await nextTurn()
    assert.deepEqual(events, ['transaction start', 'work entered'])
    assert.equal(create.mock.callCount(), 0)
    workGate.resolve()
    await nextTurn()
    assert.deepEqual(events, ['transaction start', 'work entered', 'work completed', 'audit entered'])
    assert.equal(transaction.mock.callCount(), 1)
    assert.equal(transaction.mock.calls[0].arguments.length, 1)
    assert.equal(create.mock.callCount(), 1)
    assert.deepEqual(create.mock.calls[0].arguments, [{ actorId: 'actor', action, target: 'target', reason: 'edit', before: undefined }])
    auditGate.resolve()
    const outcome = await pending
    assert.strictEqual(outcome.data, data)
    assert.deepEqual(outcome.effects, [set, clearCookie])
    assert.deepEqual(events.slice(-3), ['audit completed', 'transaction resolved', 'outcome delivered'])
  } finally {
    workGate.resolve()
    auditGate.resolve()
    await pending.catch(() => {})
  }
})

test('standard audit uses the result ID when no key exists and preserves omitted fields', async (t) => {
  const { create } = stubLifecycle(t)
  const result = { _id: { toString: () => 'result-id' } }
  assert.strictEqual((await runWrite({ body: { reason: 'create' } }, { action }, async () => result)).data, result)
  assert.deepEqual(await runWrite({}, { action }, async () => null), { data: null, effects: [] })
  assert.deepEqual(create.mock.calls.map((call) => call.arguments), [
    [{ actorId: undefined, action, target: 'result-id', reason: 'create', before: undefined }],
    [{ actorId: undefined, action, target: undefined, reason: undefined, before: undefined }],
  ])
})

test('legacy HTTP audit is the same five-argument service and returns the model result', async (t) => {
  const { audit: legacyAudit } = await import('../src/services/audit.service.js')
  const result = { auditId: 'audit-result' }
  const { create } = stubLifecycle(t, { createAudit: () => result })
  const before = { status: 'previous' }
  assert.strictEqual(legacyAudit, audit)
  assert.equal(legacyAudit.length, 5)
  assert.deepEqual(Object.keys(await import('../src/services/audit.service.js')).sort(), ['audit'])
  assert.deepEqual(Object.keys(await import('../src/contracts/index.js')).sort(), ['contract'])
  assert.deepEqual(Object.keys(await import('../src/routers/index.js')).sort(), ['router'])
  assert.deepEqual(Object.keys(await import('../src/middleware/error.middleware.js')).sort(), ['errors', 'notFound'])
  assert.deepEqual(Object.keys(await import('../src/middleware/rateLimit.middleware.js')).sort(), ['limiter'])
  assert.deepEqual(Object.keys(await import('../src/utils/pagination.util.js')).sort(), ['page'])
  assert.deepEqual(Object.keys(await import('../src/services/write.service.js')).sort(), ['deferCommittedEvent', 'runWrite', 'setCommittedEventPublisher'])
  assert.deepEqual(Object.keys(await import('../src/services/crud.service.js')).sort(), [
    'archiveRecord', 'restoreRecord', 'saveRecord', 'scopedFind', 'scopedList',
  ])
  assert.strictEqual(legacyAudit({ id: 'actor' }, action, 'target', 'reason', before), result)
  assert.deepEqual(create.mock.calls[0].arguments, [{ actorId: 'actor', action, target: 'target', reason: 'reason', before }])
  assert.strictEqual(create.mock.calls[0].arguments[0].before, before)
  const failure = new Error('audit service failure')
  create.mock.mockImplementationOnce(() => Promise.reject(failure))
  await assert.rejects(legacyAudit(undefined, action), (error) => error === failure)
})

test('custom write owns its audit within the attempt without a duplicate standard audit', async (t) => {
  let inAttempt = false
  const { transaction, create } = stubLifecycle(t, {
    async transact(callback) {
      inAttempt = true
      try { return await callback() } finally { inAttempt = false }
    },
    async createAudit() { assert.equal(inAttempt, true) },
  })
  const input = { actor: { id: 'teacher' } }
  const customAction = 'POST /teacher/attendance/bulk'
  const before = [{ status: 'absent' }]
  const data = { updated: 1 }
  const outcome = await runWrite(input, { action: customAction, auditMode: 'custom' }, async (attempt) => {
    await audit(attempt.actor, customAction, 'section-id', 'correction', before)
    return data
  })
  assert.strictEqual(outcome.data, data)
  assert.deepEqual(outcome.effects, [])
  assert.equal(transaction.mock.callCount(), 1)
  assert.equal(create.mock.callCount(), 1)
  assert.deepEqual(create.mock.calls[0].arguments, [{ actorId: 'teacher', action: customAction, target: 'section-id', reason: 'correction', before }])
})

test('unsupported audit modes reject before a transaction, work or audit', async (t) => {
  const { transaction, create } = stubLifecycle(t)
  for (const auditMode of ['none', 'no-audit', '', null, 'STANDARD']) {
    await assert.rejects(runWrite({}, { action, auditMode }, () => assert.fail('work called')), {
      name: 'TypeError', message: 'Unsupported audit mode',
    })
  }
  assert.equal(transaction.mock.callCount(), 0)
  assert.equal(create.mock.callCount(), 0)
})

test('driver retry isolates attempt contexts, results and effects within one transaction call', async (t) => {
  const input = Object.freeze({ actor: Object.freeze({ id: 'actor' }), body: Object.freeze({ reason: 'retry' }) })
  const attempts = []
  const outcomes = []
  const auditAttempts = []
  const response = cookieResponse()
  let activeAttempt = 0
  const { transaction, create } = stubLifecycle(t, {
    async transact(callback) {
      for (const number of [1, 2]) {
        activeAttempt = number
        try { outcomes.push(await callback()) } finally { activeAttempt = 0 }
        assert.deepEqual(response.calls, [])
      }
      return outcomes[1]
    },
    async createAudit() {
      assert.ok(activeAttempt > 0)
      auditAttempts.push(activeAttempt)
    },
  })
  const outcome = await runWrite(input, { action }, async (attempt) => {
    attempts.push(attempt)
    assert.strictEqual(attempt.actor, input.actor)
    assert.strictEqual(attempt.body, input.body)
    assert.equal(attempt.local, undefined)
    attempt.local = activeAttempt
    const data = { _id: `result-${activeAttempt}` }
    attempt.defer(setCookie(`attempt-${activeAttempt}`))
    if (activeAttempt === 2) attempt.defer(clearCookie)
    return data
  })
  assert.equal(transaction.mock.callCount(), 1)
  assert.equal(attempts.length, 2)
  assert.notStrictEqual(attempts[0], attempts[1])
  assert.notStrictEqual(attempts[0].defer, attempts[1].defer)
  assert.notStrictEqual(outcomes[0].effects, outcomes[1].effects)
  assert.notStrictEqual(outcomes[0].data, outcome.data)
  assert.strictEqual(outcomes[1].data, outcome.data)
  assert.deepEqual(outcomes[0].effects, [setCookie('attempt-1')])
  assert.deepEqual(outcome.effects, [setCookie('attempt-2'), clearCookie])
  assert.deepEqual(auditAttempts, [1, 2])
  assert.deepEqual(create.mock.calls.map((call) => call.arguments[0].target), ['result-1', 'result-2'])
  assert.deepEqual(input, { actor: { id: 'actor' }, body: { reason: 'retry' } })
  assert.deepEqual(response.calls, [])
  applyEffects(response.res, outcome.effects)
  assert.deepEqual(response.calls, [['set', 'school', 'attempt-2', cookieOptions], ['clear', 'school', cookieOptions]])
})

for (const failingStep of ['work', 'audit']) {
  test(`${failingStep} rejection returns no outcome and applies no cookies`, async (t) => {
    const failure = new Error(`${failingStep} failed`)
    const { transaction, create } = stubLifecycle(t, {
      async createAudit() { throw failure },
    })
    const response = cookieResponse()
    const delivery = runWrite({}, { action }, async ({ defer }) => {
      defer(setCookie('discarded'))
      if (failingStep === 'work') throw failure
      return { _id: 'worked' }
    }).then(({ effects }) => applyEffects(response.res, effects))
    await assert.rejects(delivery, (error) => error === failure)
    assert.equal(transaction.mock.callCount(), 1)
    assert.equal(create.mock.callCount(), failingStep === 'work' ? 0 : 1)
    assert.deepEqual(response.calls, [])
  })
}

for (const succeeds of [true, false]) {
  test(`pending commit with ${succeeds ? 'success delays' : 'failure prevents'} outcome delivery`, async (t) => {
    const commit = Promise.withResolvers()
    const callbackFinished = Promise.withResolvers()
    const response = cookieResponse()
    const failure = new Error('commit failed')
    const data = { _id: 'callback-result' }
    const { transaction, create } = stubLifecycle(t, {
      async transact(callback) {
        const outcome = await callback()
        callbackFinished.resolve(outcome)
        await commit.promise
        return outcome
      },
    })
    let delivered = false
    const delivery = runWrite({}, { action }, async ({ defer }) => {
      defer(setCookie('after-commit'))
      return data
    }).then((outcome) => {
      delivered = true
      applyEffects(response.res, outcome.effects)
      return outcome
    })
    try {
      const completed = await Promise.race([callbackFinished.promise, delivery])
      assert.strictEqual(completed.data, data)
      await nextTurn()
      assert.equal(create.mock.callCount(), 1)
      assert.equal(delivered, false)
      assert.deepEqual(response.calls, [])
      if (succeeds) {
        commit.resolve()
        assert.strictEqual((await delivery).data, data)
        assert.equal(delivered, true)
        assert.deepEqual(response.calls, [['set', 'school', 'after-commit', cookieOptions]])
      } else {
        const rejected = assert.rejects(delivery, (error) => error === failure)
        commit.reject(failure)
        await rejected
        assert.equal(delivered, false)
        assert.deepEqual(response.calls, [])
      }
      assert.equal(transaction.mock.callCount(), 1)
    } finally {
      commit.resolve()
      await delivery.catch(() => {})
    }
  })
}

test('invalid deferred descriptors reject the attempt before audit or outcome delivery', async (t) => {
  const { transaction, create } = stubLifecycle(t)
  const response = cookieResponse()
  const rejected = [
    null,
    [],
    {},
    () => assert.fail('effect function executed'),
    { ...clearCookie, kind: 'unsupported' },
    { ...clearCookie, name: 'other' },
    { kind: 'clearCookie', name: 'school' },
    { ...clearCookie, options: null },
    { ...clearCookie, options: [] },
    { ...clearCookie, options: 'invalid' },
    { ...clearCookie, kind: 'setCookie' },
    { ...setCookie('value'), value: 4 },
  ]
  for (const effect of rejected) {
    const delivery = runWrite({}, { action }, async ({ defer }) => {
      defer(setCookie('valid-before-invalid'))
      defer(effect)
      assert.fail('malformed descriptor accepted')
    }).then(({ effects }) => applyEffects(response.res, effects))
    await assert.rejects(delivery, { name: 'TypeError', message: /^(Invalid cookie effect|Unsupported response effect)$/ })
  }
  assert.equal(transaction.mock.callCount(), rejected.length)
  assert.equal(create.mock.callCount(), 0)
  assert.deepEqual(response.calls, [])
})

test('caller response failure after successful commit never reruns the write', async (t) => {
  const failure = new Error('response delivery failed')
  const { transaction, create } = stubLifecycle(t)
  const work = t.mock.fn(async ({ defer }) => {
    defer(clearCookie)
    return { _id: 'committed' }
  })
  const outcome = await runWrite({}, { action }, work)
  const { res, calls } = cookieResponse()
  res.status = () => res
  res.json = () => { throw failure }
  assert.throws(() => {
    applyEffects(res, outcome.effects)
    sendSuccess(res, 200, outcome.data)
  }, (error) => error === failure)
  assert.deepEqual(calls, [['clear', 'school', cookieOptions]])
  assert.equal(transaction.mock.callCount(), 1)
  assert.equal(create.mock.callCount(), 1)
  assert.equal(work.mock.callCount(), 1)
})

test('realtime publication discards retried or failed effects and cannot fail a committed response', async (t) => {
  const transactionGate = Promise.withResolvers()
  const commitStarted = Promise.withResolvers()
  const failure = new Error('Commit failed')
  const calls = []
  setCommittedEventPublisher(async (...args) => {
    calls.push(args)
    throw new Error('Transport failure')
  })
  t.after(() => setCommittedEventPublisher(undefined))
  const warning = t.mock.method(console, 'warn', () => {})
  stubLifecycle(t, {
    async transact(callback) {
      await callback()
      const final = await callback()
      commitStarted.resolve()
      await transactionGate.promise
      return final
    },
  })
  const first = 'a'.repeat(24)
  const winning = 'b'.repeat(24)
  const conversationId = 'c'.repeat(24)
  let attempt = 0
  const work = async ({ defer }) => {
    const payload = { conversationId, messageId: attempt++ === 0 ? first : winning }
    deferCommittedEvent('message:committed', payload)
    deferCommittedEvent('message:committed', payload)
    defer(setCookie('separate-cookie'))
    return { saved: true }
  }
  const pending = runWrite({}, { action }, work)
  await commitStarted.promise
  assert.deepEqual(calls, [])
  transactionGate.resolve()
  assert.deepEqual(await pending, { data: { saved: true }, effects: [setCookie('separate-cookie')] })
  await nextTurn()
  assert.deepEqual(calls, [['message:committed', { conversationId, messageId: winning }, undefined]])
  assert.equal(warning.mock.callCount(), 1)
  mongoose.connection.transaction.mock.mockImplementationOnce(async (callback) => {
    await callback()
    throw failure
  })
  await assert.rejects(runWrite({}, { action }, work), (error) => error === failure)
  await nextTurn()
  assert.equal(calls.length, 1)
})

test('saturated winning attempts report aggregate counts without affecting committed responses', async (t) => {
  stubLifecycle(t)
  const warn = t.mock.method(console, 'warn', () => {})
  const delivered = []
  const done = Promise.withResolvers()
  const release = Promise.withResolvers()
  setCommittedEventPublisher(async (_name, payload) => {
    delivered.push(payload)
    if (delivered.length === 256) done.resolve()
  })
  t.after(() => { release.resolve(); setCommittedEventPublisher(undefined) })
  const recipient = 'f'.repeat(24)
  const enqueue = (i) => deferCommittedEvent('notification:committed',
    { notificationId: i.toString(16).padStart(24, '0') }, recipient)
  const result = await runWrite({}, { action }, () => {
    for (let i = 0; i < 259; i++) enqueue(i)
    enqueue(1)
    return 'committed'
  })
  assert.deepEqual(result, { data: 'committed', effects: [] })
  await done.promise
  await nextTurn()
  assert.equal(delivered.length, 256)
  assert.deepEqual(warn.mock.calls[0].arguments, ['Realtime hints dropped due to capacity', { stage: 'transaction-effects', dropped: 3 }])

  let started = 0
  setCommittedEventPublisher(async () => { started++; await release.promise })
  for (let i = 0; i < 10; i++) {
    const saved = await runWrite({}, { action }, () => { enqueue(i); return i })
    assert.deepEqual(saved, { data: i, effects: [] })
  }
  assert.equal(started, 8)
  assert.deepEqual(warn.mock.calls[1].arguments, ['Realtime hints dropped due to capacity', { stage: 'post-commit-publication', dropped: 1 }])
  assert.equal(warn.mock.callCount(), 2)
  assert.doesNotMatch(JSON.stringify(warn.mock.calls.map(({ arguments: args }) => args)), /ffffffff/)
  release.resolve()
  await nextTurn()
})
