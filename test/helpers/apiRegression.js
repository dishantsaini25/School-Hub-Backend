import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// The approved C6-B worklist is fixed. Each owner registers only implemented,
// independently reviewed additions in its own fixture.
const ownership = {
  s1: {
    cms: [
      'GET /admin/audit-logs', 'GET /admin/dashboard',
      'POST /admin/media', 'GET /admin/media', 'DELETE /admin/media/:id',
      'GET /public/gallery', 'GET /public/notices', 'GET /public/events',
      'GET /public/faqs', 'GET /public/settings', 'GET /public/home',
      'GET /public/pages/:slug', 'POST /public/enquiries', 'GET /admin/enquiries',
    ],
  },
  s2: {
    academics: ['PATCH /admin/exams/:id/publish'],
    student: ['POST /student/assignments/:id/submissions'],
  },
  s3: {
    teacher: [
      'PATCH /teacher/submissions/:id',
      'POST /chat/conversations', 'GET /chat/conversations',
      'GET /chat/conversations/:id/messages', 'POST /chat/conversations/:id/messages',
      'PATCH /chat/conversations/:id/read', 'GET /notifications',
      'PATCH /notifications/:id/read', 'POST /admin/announcements',
      'GET /admin/knowledge', 'POST /admin/knowledge', 'DELETE /admin/knowledge/:id',
    ],
  },
  s4: {
    family: [
      'POST /payments/orders', 'POST /payments/verify', 'POST /payments/webhook',
      'GET /payments/:id/receipt', 'POST /ai/query',
    ],
  },
}

export const routerGroups = Object.freeze([
  'health', 'auth', 'identity', 'cms', 'academics', 'student', 'teacher', 'family',
])

// Accepted C4 native route distribution, independent of future registrations.
const originalGroupSizes = [1, 5, 23, 35, 40, 9, 24, 26]

export const operationKey = ({ method, path }) => method + ' ' + path

const isRecord = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

function exactFields(value, fields, label) {
  assert.ok(isRecord(value), label + ' must be an object')
  assert.deepEqual(Object.keys(value).sort(), [...fields].sort(), label + ' fields')
}

function checkSchema(schema, label) {
  assert.ok(isRecord(schema), label + ' must be an object schema')
  assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema', label)
  assert.equal(schema.type, 'object', label)
  assert.equal(schema.additionalProperties, false, label)
  assert.ok(isRecord(schema.properties), label + ' properties')
  assert.ok(Object.values(schema.properties).every(isRecord), label + ' property schemas')
  const required = Object.hasOwn(schema, 'required') ? schema.required : []
  assert.ok(Array.isArray(required), label + ' required list')
  assert.equal(new Set(required).size, required.length, label + ' duplicate required fields')
  assert.ok(required.every((key) => typeof key === 'string' &&
    Object.hasOwn(schema.properties, key)), label + ' required properties')
}

function assertUnique(keys, label) {
  assert.equal(new Set(keys).size, keys.length, label + ' duplicate operation')
}

function checkMiddleware(runtime, label) {
  assert.ok(Array.isArray(runtime.middleware), label + ' middleware list')
  assert.ok(
    runtime.middleware.length >= 3 &&
      runtime.middleware.every((name) => typeof name === 'string' && name.trim().length > 0),
    label + ' middleware names',
  )
  assert.equal(runtime.middlewareCount, runtime.middleware.length, label + ' middleware count')
  assert.deepEqual(runtime.rateLimitPositions,
    runtime.middleware.flatMap((name, index) => name === '<rate-limit>' ? [index + 1] : []),
    label + ' limiter positions')
}

export function validateAdditions(baseline, inventories) {
  exactFields(inventories, Object.keys(ownership), 'owner inventories')
  const legacyKeys = new Set(baseline.contract.map(operationKey))
  const additions = []
  for (const [owner, groups] of Object.entries(ownership)) {
    assert.ok(Array.isArray(inventories[owner]), owner + ' inventory must be an array')
    for (const addition of inventories[owner]) {
      exactFields(addition, ['contract', 'runtime'], owner + ' addition')
      const { contract, runtime } = addition
      exactFields(contract, ['method', 'path', 'access', 'status', 'output', 'body', 'query', 'list'],
        owner + ' contract')
      exactFields(runtime, ['group', 'middleware', 'middlewareCount', 'rateLimitPositions'],
        owner + ' runtime')
      assert.ok(typeof contract.method === 'string' && typeof contract.path === 'string',
        owner + ' method and path must be strings')
      const key = operationKey(contract)
      assert.ok(!legacyKeys.has(key), 'Baseline operation cannot be added: ' + key)
      assert.ok(Object.values(groups).some((keys) => keys.includes(key)),
        owner + ' does not own an approved operation: ' + key)
      assert.ok(typeof runtime.group === 'string' &&
        Object.hasOwn(groups, runtime.group) && groups[runtime.group].includes(key),
        key + ' wrong router group')
      const roles = typeof contract.access === 'string' ? contract.access.split('|') : []
      assert.ok(['public', 'signed', 'applicant', 'payer', 'any'].includes(contract.access) ||
        (roles.length > 0 && new Set(roles).size === roles.length &&
          roles.every((role) => ['admin', 'teacher', 'student', 'parent'].includes(role))),
        key + ' invalid access')
      assert.ok([200, 201].includes(contract.status), key + ' invalid success status')
      assert.ok(typeof contract.output === 'string' && contract.output.trim().length > 0,
        key + ' invalid output')
      assert.equal(typeof contract.list, 'boolean', key + ' list flag')
      checkSchema(contract.body, key + ' body')
      checkSchema(contract.query, key + ' query')
      checkMiddleware(runtime, key)
      additions.push(addition)
    }
  }
  assertUnique(additions.map(({ contract }) => operationKey(contract)), 'Approved additions')
  // Sort by existing mount order, retaining the owner's reviewed order within a group.
  return additions.sort((a, b) =>
    routerGroups.indexOf(a.runtime.group) - routerGroups.indexOf(b.runtime.group))
}

export function loadRegression() {
  const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))
  const baseline = read('../fixtures/v4-baseline.json')
  const inventories = Object.fromEntries(Object.keys(ownership).map((owner) =>
    [owner, read('../fixtures/day4-additions/' + owner + '.json')]))
  const additions = validateAdditions(baseline, inventories)
  const { queryExtensions, restore, reset, classTeacherSections, attendance, abe2 } = read('../fixtures/v51-contract-delta.json')
  const entries = new Map(baseline.contract.map((contract) => [operationKey(contract), contract]))
  for (const { operations, properties } of queryExtensions) {
    assertUnique(operations, 'V5.1 query extension')
    for (const key of operations) {
      const entry = entries.get(key)
      assert.ok(entry, key + ' must be a frozen operation')
      for (const name of Object.keys(properties))
        assert.ok(!Object.hasOwn(entry.query.properties, name), key + ' must keep its existing ' + name)
      Object.assign(entry.query.properties, properties)
      checkSchema(entry.query, key + ' extended query')
    }
  }
  assert.equal(operationKey(restore.contract), 'POST /admin/users/:id/restore')
  assert.equal(operationKey(reset.contract), 'PATCH /admin/users/:id/password')
  assert.equal(operationKey(classTeacherSections.contract), 'GET /teacher/class-teacher-sections')
  for (const { contract, runtime, after } of [restore, reset, classTeacherSections]) {
    const key = operationKey(contract)
    assert.ok(!entries.has(key))
    assert.ok(entries.has(after))
    checkSchema(contract.body, key + ' body')
    checkSchema(contract.query, key + ' query')
    checkMiddleware(runtime, key)
    entries.set(key, contract)
  }
  const roster = entries.get('GET /teacher/classes/:id/students')
  const { $schema, ...subjectQuery } = roster.query
  checkSchema({ $schema, ...attendance.dailyRosterQuery }, 'Daily roster query')
  roster.query = { $schema, anyOf: [subjectQuery, attendance.dailyRosterQuery] }
  const revision = entries.get('PATCH /teacher/attendance/:id').body
  assert.ok(!Object.hasOwn(revision.properties, 'expectedRevision'))
  revision.properties.expectedRevision = attendance.expectedRevision
  checkSchema(revision, 'Attendance correction')
  exactFields(attendance.outputs, ['GET /teacher/attendance', 'PATCH /teacher/attendance/:id'],
    'H1 response extensions')
  for (const [key, output] of Object.entries(attendance.outputs)) entries.get(key).output = output
  const teacherStart = additions.findIndex(({ runtime }) => runtime.group === 'teacher')
  assert.ok(teacherStart >= 0)
  additions.splice(teacherStart, 0, classTeacherSections)
  const ordered = []
  let offset = 0
  const accepted = [restore, reset, ...additions]
  for (const [index, group] of routerGroups.entries()) {
    const originals = baseline.contract.slice(offset, offset += originalGroupSizes[index])
    ordered.push(...originals.map((contract) => ({ contract })))
    for (const item of accepted.filter(({ runtime }) => runtime.group === group)) {
      if (!item.after) ordered.push(item)
      else {
        const anchor = ordered.findIndex(({ contract }) => operationKey(contract) === item.after)
        assert.ok(anchor >= 0, 'Existing V5.1 placement anchor')
        ordered.splice(anchor + 1, 0, item)
      }
    }
  }
  for (const { operation, properties } of abe2.queryExtensions) {
    const item = ordered.find(({ contract }) => operationKey(contract) === operation)
    assert.ok(item, 'ABE2 query extension must target an existing operation')
    for (const key of Object.keys(properties))
      assert.ok(!Object.hasOwn(item.contract.query.properties, key), operation + ' must keep its existing ' + key)
    Object.assign(item.contract.query.properties, properties)
    checkSchema(item.contract.query, operation + ' extended query')
  }
  for (const item of abe2.additions) {
    const key = operationKey(item.contract)
    assert.ok(!ordered.some(({ contract }) => operationKey(contract) === key))
    const anchor = ordered.findIndex(({ contract }) => operationKey(contract) === item.after)
    assert.ok(anchor >= 0, key + ' ABE2 placement anchor')
    checkSchema(item.contract.body, key + ' body')
    checkSchema(item.contract.query, key + ' query')
    checkMiddleware(item.runtime, key)
    ordered.splice(anchor + 1, 0, item)
  }
  const admissions = read('../fixtures/d11-s1-admissions-contract-delta.json')
  exactFields(admissions.changes, ['POST /public/applications', 'GET /public/applications/:id/status'],
    'Admissions contract changes')
  for (const [key, changes] of Object.entries(admissions.changes)) {
    exactFields(changes, key.startsWith('POST') ? ['output', 'headers', 'replayStatus'] : ['output'], key)
    assert.ok(entries.has(key), key + ' must be a frozen operation')
    Object.assign(entries.get(key), changes)
  }
  const recovery = admissions.recovery
  const recoveryKey = operationKey(recovery.contract)
  assert.equal(recoveryKey, 'GET /public/applications/recovery')
  assert.equal(recovery.runtime.group, 'family')
  assert.equal(recovery.after, 'POST /public/applications')
  assert.ok(!ordered.some(({ contract }) => operationKey(contract) === recoveryKey))
  const creationIndex = ordered.findIndex(({ contract }) => operationKey(contract) === recovery.after)
  assert.ok(creationIndex >= 0)
  checkSchema(recovery.contract.body, recoveryKey + ' body')
  checkSchema(recovery.contract.query, recoveryKey + ' query')
  checkMiddleware(recovery.runtime, recoveryKey)
  ordered.splice(creationIndex + 1, 0, recovery)

  // Approved additive routes. Keep the original inventory fixtures frozen.
  const enquiry = ordered.find(({ contract }) => operationKey(contract) === 'GET /admin/enquiries').contract
  Object.assign(enquiry.query.properties, {
    reference: { type: 'string', pattern: '^[a-f0-9]{24}$' },
    email: { type: 'string' },
    status: { default: 'all', type: 'string', enum: ['active', 'archived', 'all'] },
  })
  const objectSchema = (properties = {}, required = []) => ({
    $schema: 'https://json-schema.org/draft/2020-12/schema', type: 'object', properties,
    ...(required.length && { required }), additionalProperties: false,
  })
  const text = { type: 'string', minLength: 1, maxLength: 180 }
  const guardianMode = { type: 'string', enum: ['existing', 'new'] }
  const guardianVersion = { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER }
  const enrollment = entries.get('POST /admin/applications/:id/enroll').body
  enrollment.properties.guardianMode = guardianMode
  enrollment.properties.expectedAssociationVersion = guardianVersion
  enrollment.required = ['sectionId', 'rollNo', 'studentEmail']
  const adminInvoiceQuery = entries.get('GET /admin/invoices').query.properties
  const financePage = {
    page: { type: 'integer', minimum: 1, maximum: 10000 },
    limit: { type: 'integer', minimum: 1, maximum: 100 },
  }
  const visibility = { type: 'string', enum: ['active', 'archived', 'all'] }
  const financeSort = (...extra) => ({ type: 'string', enum: ['newest', 'oldest', ...extra] })
  entries.get('GET /parent/children/:id/invoices').query = objectSchema({
    ...financePage, id: adminInvoiceQuery.id, status: visibility, paid: adminInvoiceQuery.paid,
    dueFrom: adminInvoiceQuery.dueFrom, dueTo: adminInvoiceQuery.dueTo, sort: financeSort('dueAsc'),
  })
  entries.get('GET /parent/payments').query = objectSchema({
    ...financePage, status: visibility, state: { type: 'string', enum: ['creating', 'created', 'paid'] },
    createdFrom: adminInvoiceQuery.dueFrom, createdTo: adminInvoiceQuery.dueTo, sort: financeSort(),
  })
  Object.assign(entries.get('POST /admin/invoices'), {
    replayStatus: 200, headers: { 'Idempotency-Key': 'optional 64 lowercase hexadecimal characters' },
  })
  const orders = ordered.find(({ contract: entry }) => operationKey(entry) === 'POST /payments/orders').contract
  orders.body.properties.checkoutIntent = { type: 'string', const: 'new-only' }
  const delta = [
    ['PATCH', '/admin/parent-links/:id', 'admin', 'ParentLink', 'identity', 'updateParentLink',
      objectSchema({ relation: text, expectedRelation: text, reason: text }, ['relation', 'expectedRelation', 'reason']),
      objectSchema(), 'DELETE /admin/parent-links/:id'],
    ['POST', '/admin/parent-links/:id/restore', 'admin', 'ParentLink', 'identity', 'restoreParentLink',
      objectSchema({ reason: text }, ['reason']), objectSchema(), 'PATCH /admin/parent-links/:id'],
    ['GET', '/student/academic-sessions', 'student',
      'currentSessionId, sessions[{ _id, name, startDate, endDate, isCurrent }], pagination',
      'student', 'getStudentAcademicSessions', objectSchema(),
      objectSchema({ page: { default: 1, type: 'integer', minimum: 1, maximum: 10000 },
        limit: { default: 25, type: 'integer', minimum: 1, maximum: 50 } })],
    ['GET', '/student/leaves', 'student',
      'Leave history [{ _id, fromDate, toDate, reason, status }]', 'student', 'listStudentLeaves',
      objectSchema(), objectSchema({ page: { default: 1, type: 'integer', minimum: 1, maximum: 10000 },
        limit: { default: 25, type: 'integer', minimum: 1, maximum: 50 },
        sessionId: { type: 'string', pattern: '^[a-f0-9]{24}$' } }), 'GET /student/academic-sessions', true],
    ['GET', '/payments/invoices/:invoiceId/status', 'payer',
      'invoiceId, amountPaise, currency, state, paymentId (nullable)', 'family', 'readPaymentStatus',
      objectSchema(), objectSchema(), 'GET /payments/:id/receipt'],
    ['GET', '/admin/invoices/issuance', 'admin', 'Invoice', 'family', 'recoverInvoiceIssuance',
      objectSchema(), objectSchema(), 'POST /admin/invoices'],
    ['PUT', '/admin/applications/:id/guardian-association', 'admin',
      'mode, version, parentId?, verifiedAt?, validUntil?', 'family', 'associateGuardian',
      objectSchema({
        mode: guardianMode, expectedVersion: guardianVersion, parentId: adminInvoiceQuery.id,
        verification: {
          type: 'object', additionalProperties: false, required: ['method', 'evidenceRef'],
          properties: {
            method: { type: 'string', enum: ['in-person', 'school-record'] },
            evidenceRef: { type: 'string', pattern: '^(?=.*[A-Za-z])[A-Za-z0-9][A-Za-z0-9_-]{2,63}$' },
          },
        },
        reason: text,
      }, ['mode', 'expectedVersion']), objectSchema(), 'POST /admin/applications/:id/enroll'],
  ]
  for (const [method, path, access, output, group, handler, body, query, after, list = false] of delta) {
    const contract = { method, path, access, status: 200, output, body, query, list }
    if (handler === 'recoverInvoiceIssuance') contract.headers = { 'Idempotency-Key': '64 lowercase hexadecimal characters' }
    const runtime = { group, middleware: ['<anonymous>', '<anonymous>', handler], middlewareCount: 3, rateLimitPositions: [] }
    const anchor = after ?? 'GET /student/dashboard'
    const index = ordered.findIndex(({ contract: entry }) => operationKey(entry) === anchor)
    assert.ok(index >= 0, 'Additive route placement anchor: ' + anchor)
    ordered.splice(index + Number(Boolean(after)), 0, { contract, runtime, after })
  }
  const identityBody = entries.get('POST /admin/users').body.properties
  const fields = {
    email: identityBody.email, phone: identityBody.phone, role: identityBody.role,
    password: identityBody.password, text, token: { type: 'string', pattern: '^[a-f0-9]{64}$' },
  }
  for (const [method, path, access, status, output, group, handler, parameters, required, after, first]
    of read('../fixtures/d16-s1-contract-delta.json').operations) {
    const key = method + ' ' + path
    assert.ok(!ordered.some(({ contract }) => operationKey(contract) === key))
    const body = objectSchema(Object.fromEntries(Object.entries(parameters).map(([name, type]) => [name, fields[type]])), required)
    checkSchema(body, key + ' body')
    const contract = { method, path, access, status, output, body, query: objectSchema(), list: false }
    const middleware = [...(first ? [first] : []), '<anonymous>', '<anonymous>', handler]
    const runtime = { group, middleware, middlewareCount: middleware.length,
      rateLimitPositions: first === '<rate-limit>' ? [1] : [] }
    const index = ordered.findIndex(({ contract }) => operationKey(contract) === after)
    assert.ok(index >= 0, 'D16 placement anchor: ' + after)
    ordered.splice(index + 1, 0, { contract, runtime, after })
  }
  // The approved Enquiry replay adds a success status to the original metadata.
  const enquirySubmission = ordered.find(({ contract }) => operationKey(contract) === 'POST /public/enquiries')
  enquirySubmission.contract = { ...enquirySubmission.contract, alternateSuccessStatuses: [200] }
  return { baseline, additions: ordered.filter(({ runtime }) => runtime) }
}

export function assertContractParity(contract, baseline, additions) {
  const actual = JSON.parse(JSON.stringify(contract))
  const legacyKeys = new Set(baseline.contract.map(operationKey))
  assertUnique(actual.map(operationKey), 'Metadata')
  assert.equal(actual.length, baseline.contract.length + additions.length, 'Combined metadata count')
  assert.deepEqual(actual.filter((entry) => legacyKeys.has(operationKey(entry))),
    baseline.contract, 'Frozen contract and original relative order')
  assert.deepEqual(actual.filter((entry) => !legacyKeys.has(operationKey(entry))),
    additions.map((addition) => addition.contract), 'Approved additive contract and order')
  for (const { contract: entry, after } of additions) {
    if (after) {
      const index = actual.findIndex((operation) => operationKey(operation) === after)
      assert.ok(index >= 0, 'Approved placement anchor: ' + after)
      assert.equal(operationKey(actual[index + 1]), operationKey(entry), 'Approved additive placement')
    }
  }
}

export function assertApiMount(app, router) {
  const mounts = app.router.stack.filter((layer) => layer.handle === router)
  assert.equal(mounts.length, 1, 'Single API mount')
  const [match] = mounts[0].matchers
  assert.equal(match('/api/v1/health').path, '/api/v1')
  assert.equal(match('/health'), false)
}

export function inspectRoutes(router, domainRouters) {
  assert.equal(router.stack.length, routerGroups.length, 'Eight native router groups')
  return router.stack.flatMap((layer, index) => {
    const group = routerGroups[index]
    assert.equal(layer.handle, domainRouters[group], group + ' router mount order')
    assert.equal(layer.slash, true)
    return layer.handle.stack.map(({ route }) => {
      assert.ok(route, group + ' must contain native routes')
      assert.equal(typeof route.path, 'string')
      const methods = Object.keys(route.methods)
      assert.equal(methods.length, 1)
      const middleware = route.stack.map(({ handle }) =>
        typeof handle.resetKey === 'function' ? '<rate-limit>' : handle.name || '<anonymous>')
      const rateLimitPositions = middleware.flatMap((name, position) =>
        name === '<rate-limit>' ? [position + 1] : [])
      return {
        method: methods[0].toUpperCase(), path: route.path, group, middleware,
        middlewareCount: route.stack.length, rateLimitPositions,
      }
    })
  })
}

export function assertRuntimeParity(routes, contract, baseline, additions) {
  const legacyKeys = new Set(baseline.routes.map(operationKey))
  const keys = routes.map(operationKey)
  assertUnique(keys, 'Runtime routes')
  assert.equal(routes.length, baseline.routes.length + additions.length, 'Combined runtime count')
  assert.deepEqual(keys, contract.map(operationKey), 'Runtime/metadata order and inventory')
  const original = routes.filter((route) => legacyKeys.has(operationKey(route)))
  for (const route of original) {
    checkMiddleware(route, operationKey(route))
    assert.equal(route.middlewareCount, 3 + route.rateLimitPositions.length,
      operationKey(route) + ' frozen middleware count')
  }
  assert.deepEqual(original.map(({ method, path, rateLimitPositions }) =>
    ({ method, path, rateLimitPositions })), baseline.routes, 'Frozen routes and limiter positions')
  assert.deepEqual(original.map(({ group }) => group),
    routerGroups.flatMap((group, index) => Array(originalGroupSizes[index]).fill(group)),
    'Frozen router group membership')
  assert.deepEqual(routes.filter((route) => !legacyKeys.has(operationKey(route))),
    additions.map(({ contract: { method, path }, runtime }) => ({ method, path, ...runtime })),
    'Approved additive runtime descriptors and order')
}

export function excludeAdditions(contract, additions) {
  const keys = new Set(additions.map(({ contract }) => operationKey(contract)))
  return contract.filter((entry) => !keys.has(operationKey(entry)))
}
