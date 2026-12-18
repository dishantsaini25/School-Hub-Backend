import assert from 'node:assert/strict'
import test from 'node:test'
import {
  assertApiMount, assertContractParity, assertRuntimeParity, excludeAdditions,
  inspectRoutes, loadRegression, operationKey, routerGroups, validateAdditions,
} from './helpers/apiRegression.js'

const { baseline } = loadRegression()
const clone = (value) => JSON.parse(JSON.stringify(value))
const empty = () => ({ s1: [], s2: [], s3: [], s4: [] })
const emptySchema = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  type: 'object', properties: {}, additionalProperties: false,
}

// Synthetic expectations for helper tests only. They are never written to the
// owner fixtures and do not represent accepted future endpoint implementations.
function example(method, path, group, overrides = {}) {
  return {
    contract: {
      method, path, access: 'admin', status: 200, output: 'Synthetic response',
      body: clone(emptySchema), query: clone(emptySchema), list: false,
      ...overrides,
    },
    runtime: {
      group, middleware: ['<anonymous>', '<anonymous>', 'syntheticController'],
      middlewareCount: 3, rateLimitPositions: [],
    },
  }
}

const publicCms = () => example('GET', '/public/gallery', 'cms', { access: 'public' })
const publish = () => example('PATCH', '/admin/exams/:id/publish', 'academics')
const grade = () => example('PATCH', '/teacher/submissions/:id', 'teacher', { access: 'teacher' })
const policy = () => example('POST', '/ai/query', 'family', { access: 'any' })

// Preserve the accepted group sizes and route order while building mocked
// runtime descriptors from the frozen fixture, with no application imports.
const baselineGroupSizes = [1, 5, 23, 35, 40, 9, 24, 26]
function candidate(additions) {
  const contract = []
  const routes = []
  let offset = 0
  for (const [index, group] of routerGroups.entries()) {
    const size = baselineGroupSizes[index]
    contract.push(...clone(baseline.contract.slice(offset, offset + size)))
    for (const route of baseline.routes.slice(offset, offset + size)) {
      const middleware = ['<anonymous>', '<anonymous>', 'legacyController']
      for (const position of route.rateLimitPositions) middleware.splice(position - 1, 0, '<rate-limit>')
      routes.push({
        ...clone(route), group, middleware, middlewareCount: middleware.length,
      })
    }
    for (const addition of additions.filter((entry) => entry.runtime.group === group)) {
      contract.push(clone(addition.contract))
      const { method, path } = addition.contract
      routes.push({ method, path, ...clone(addition.runtime) })
    }
    offset += size
  }
  assert.equal(offset, 163)
  return { contract, routes }
}

function verify({ contract, routes }, additions) {
  assertContractParity(contract, baseline, additions)
  assertRuntimeParity(routes, contract, baseline, additions)
}

function one() {
  return validateAdditions(baseline, { ...empty(), s1: [publicCms()] })
}

test('empty owner inventories preserve the 163 frozen operations', () => {
  const additions = validateAdditions(baseline, empty())
  assert.deepEqual(additions, [])
  verify(candidate(additions), additions)
})

test('a single approved addition preserves the original relative order', () => {
  const additions = one()
  const actual = candidate(additions)
  assert.equal(actual.contract.length, 164)
  verify(actual, additions)
})

test('multiple owner additions compose in the existing router group order', () => {
  const additions = validateAdditions(baseline, {
    s4: [policy()], s3: [grade()], s2: [publish()], s1: [publicCms()],
  })
  assert.deepEqual(additions.map(({ contract }) => operationKey(contract)), [
    'GET /public/gallery', 'PATCH /admin/exams/:id/publish',
    'PATCH /teacher/submissions/:id', 'POST /ai/query',
  ])
  verify(candidate(additions), additions)
})

test('public CMS additions do not alter the original Family inventory', () => {
  const additions = one()
  const { contract } = candidate(additions)
  const family = (items) => items.filter(({ path }) =>
    /^\/(?:parent|public|admin\/(?:fee-structures|invoices|applications))(?:\/|$)/.test(path))
  assert.equal(family(contract).length, 27)
  const original = family(excludeAdditions(contract, additions))
  assert.equal(original.length, 26)
  assert.deepEqual(original, family(baseline.contract))
  assert.equal(excludeAdditions([...contract, example('GET', '/public/unapproved', 'cms').contract],
    additions).some(({ path }) => path === '/public/unapproved'), true)
})

test('an explicit extra multipart middleware and limiter are accepted', () => {
  const media = example('POST', '/admin/media', 'cms', { status: 201 })
  media.runtime = {
    group: 'cms',
    middleware: ['<rate-limit>', '<anonymous>', 'multerMiddleware', '<anonymous>', 'syntheticController'],
    middlewareCount: 5, rateLimitPositions: [1],
  }
  const additions = validateAdditions(baseline, { ...empty(), s1: [media] })
  verify(candidate(additions), additions)
})

const invalidInventories = [
  ['wrong owner', () => ({ ...empty(), s2: [publicCms()] }), /does not own/],
  ['unauthorized operation', () => ({ ...empty(), s1: [example('GET', '/public/unapproved', 'cms')] }), /does not own/],
  ['duplicate approved operation', () => ({ ...empty(), s1: [publicCms(), publicCms()] }), /duplicate operation/],
  ['baseline operation', () => ({ ...empty(), s1: [example('GET', '/health', 'health')] }), /Baseline operation/],
  ['wrong router group', () => ({ ...empty(), s1: [example('GET', '/public/gallery', 'family')] }), /wrong router group/],
  ['malformed owner inventory', () => ({ ...empty(), s1: {} }), /must be an array/],
  ['missing owner inventory', () => ({ s1: [], s2: [], s3: [] }), /owner inventories fields/],
  ['malformed contract', () => {
    const entry = publicCms()
    delete entry.contract.output
    return { ...empty(), s1: [entry] }
  }, /contract fields/],
  ['malformed method', () => ({ ...empty(), s1: [example(['GET'], '/public/gallery', 'cms')] }), /must be strings/],
  ['malformed schema', () => ({ ...empty(), s1: [example('GET', '/public/gallery', 'cms', { body: null })] }), /object schema/],
  ['malformed access', () => ({ ...empty(), s1: [example('GET', '/public/gallery', 'cms', { access: 'public|admin' })] }), /invalid access/],
  ['incorrect expected middleware count', () => {
    const entry = publicCms()
    entry.runtime.middlewareCount = 4
    return { ...empty(), s1: [entry] }
  }, /middleware count/],
  ['incorrect expected limiter positions', () => {
    const entry = publicCms()
    entry.runtime.rateLimitPositions = [1]
    return { ...empty(), s1: [entry] }
  }, /limiter positions/],
]

for (const [name, inventories, error] of invalidInventories) {
  test('rejects ' + name, () => {
    assert.throws(() => validateAdditions(baseline, inventories()), error)
  })
}

const invalidContracts = [
  ['missing original operation', (items) => items.shift(), /Combined metadata count/],
  ['missing original with replacement', (items) => {
    items[0].path = '/unapproved-health'
  }, /Frozen contract/],
  ['changed original access', (items) => { items[0].access = 'admin' }, /Frozen contract/],
  ['changed original schema', (items) => {
    items[0].body.additionalProperties = true
  }, /Frozen contract/],
  ['reordered original operations', (items) => {
    [items[0], items[1]] = [items[1], items[0]]
  }, /Frozen contract/],
  ['missing approved addition', (items) => items.splice(items.findIndex(({ path }) => path === '/public/gallery'), 1),
    /Combined metadata count/],
  ['unauthorized replacement addition', (items) => {
    items.find(({ path }) => path === '/public/gallery').path = '/public/unapproved'
  }, /Approved additive contract/],
  ['changed approved status', (items) => {
    items.find(({ path }) => path === '/public/gallery').status = 201
  }, /Approved additive contract/],
  ['duplicate metadata key', (items) => { items[1] = clone(items[0]) }, /duplicate operation/],
  ['incorrect combined operation count', (items) => items.push(example('GET', '/public/unapproved', 'cms').contract),
    /Combined metadata count/],
]

for (const [name, mutate, error] of invalidContracts) {
  test('rejects ' + name, () => {
    const additions = one()
    const { contract } = candidate(additions)
    mutate(contract)
    assert.throws(() => assertContractParity(contract, baseline, additions), error)
  })
}

const invalidRoutes = [
  ['runtime/metadata disagreement', (routes) => {
    [routes[0], routes[1]] = [routes[1], routes[0]]
  }, /Runtime\/metadata order and inventory/],
  ['missing runtime route', (routes) => routes.pop(), /Combined runtime count/],
  ['duplicate runtime route', (routes) => { routes[1] = clone(routes[0]) }, /duplicate operation/],
  ['changed original middleware count', (routes) => {
    routes[0].middleware.push('unexpected')
    routes[0].middlewareCount++
  }, /frozen middleware count/],
  ['moved original limiter', (routes) => {
    const route = routes.find(({ rateLimitPositions }) => rateLimitPositions.length > 0)
    const index = route.rateLimitPositions[0] - 1
    ;[route.middleware[index], route.middleware[index + 1]] =
      [route.middleware[index + 1], route.middleware[index]]
    route.rateLimitPositions[0]++
  }, /Frozen routes and limiter positions/],
  ['moved original router group', (routes) => {
    routes[0].group = 'auth'
  }, /Frozen router group membership/],
  ['incorrect added middleware', (routes) => {
    routes.find(({ path }) => path === '/public/gallery').middleware[2] = 'wrongController'
  }, /Approved additive runtime/],
  ['incorrect added limiter positions', (routes) => {
    routes.find(({ path }) => path === '/public/gallery').rateLimitPositions = [1]
  }, /Approved additive runtime/],
  ['incorrect added router group', (routes) => {
    routes.find(({ path }) => path === '/public/gallery').group = 'family'
  }, /Approved additive runtime/],
]

for (const [name, mutate, error] of invalidRoutes) {
  test('rejects ' + name, () => {
    const additions = one()
    const { routes, contract } = candidate(additions)
    mutate(routes)
    assert.throws(() => assertRuntimeParity(routes, contract, baseline, additions), error)
  })
}

test('rejects original route reordering even when metadata follows the new order', () => {
  const additions = one()
  const { routes, contract } = candidate(additions)
  const reorderedRoutes = [routes[1], routes[0], ...routes.slice(2)]
  const reorderedContract = [contract[1], contract[0], ...contract.slice(2)]
  assert.throws(() => assertRuntimeParity(reorderedRoutes, reorderedContract, baseline, additions),
    /Frozen routes and limiter positions/)
})

test('runtime traversal identifies actual group, controller and limiter position', () => {
  const handler = () => {}
  const limiter = Object.assign(() => {}, { resetKey() {} })
  const groups = Object.fromEntries(routerGroups.map((group) => [group, { stack: [] }]))
  groups.cms.stack.push({
    route: {
      path: '/admin/media', methods: { post: true },
      stack: [limiter, handler, function multipart() {}, handler, function upload() {}]
        .map((handle) => ({ handle })),
    },
  })
  const router = { stack: routerGroups.map((group) => ({ handle: groups[group], slash: true })) }
  assert.deepEqual(inspectRoutes(router, groups), [{
    method: 'POST', path: '/admin/media', group: 'cms',
    middleware: ['<rate-limit>', 'handler', 'multipart', 'handler', 'upload'],
    middlewareCount: 5, rateLimitPositions: [1],
  }])
  const swapped = { stack: [...router.stack] }
  ;[swapped.stack[0], swapped.stack[1]] = [swapped.stack[1], swapped.stack[0]]
  assert.throws(() => inspectRoutes(swapped, groups), /router mount order/)
  assert.throws(() => inspectRoutes({ stack: router.stack.slice(0, 7) }, groups), /Eight native router groups/)
})

test('single mount rejects duplicate mounts and incorrect API prefix', () => {
  const router = {}
  const mount = {
    handle: router,
    matchers: [(path) => path.startsWith('/api/v1/') ? { path: '/api/v1' } : false],
  }
  assertApiMount({ router: { stack: [mount] } }, router)
  assert.throws(() => assertApiMount({ router: { stack: [mount, mount] } }, router), /Single API mount/)
  assert.throws(() => assertApiMount({ router: { stack: [{
    handle: router, matchers: [() => ({ path: '/wrong' })],
  }] } }, router))
})
