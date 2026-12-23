import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assertDisposableUri, assertSeedPrincipal, loadSeedConfig } from '../src/seeds/seedTarget.js'

const base = {
  NODE_ENV: 'development',
  SEED_PASSWORD: 'synthetic-test-password',
  SEED_REFERENCE_DATE: '2025-08-15',
}
const uri = (name) => 'mongodb://127.0.0.1:27017/' + name
const privateProfile = (extra = {}) => ({ ...base, SEED_STUDENT: 's1', MONGODB_URI: uri('schoolhub_dev_s1'), ...extra })
const demoProfile = { ...base, MONGODB_URI: uri('schoolhub_demo') }

function readProfile(values, expectedPath) {
  return (path) => {
    assert.equal(path, expectedPath)
    return Object.entries(values).map(([key, value]) => key + '=' + value).join('\n')
  }
}

const privateConfig = (args, extra) => loadSeedConfig(args, {
  inherited: {}, read: readProfile(privateProfile(extra), '.env'),
})
const demoConfig = (args, inherited = {}) => loadSeedConfig(['--demo', ...args], {
  inherited, read: readProfile(demoProfile, '.env.demo'),
})

test('private and demo commands select only their exact targets', () => {
  for (const student of ['s1', 's2', 's3', 's4']) {
    const target = `schoolhub_dev_${student}`
    const config = privateConfig([], { SEED_STUDENT: student, MONGODB_URI: uri(target) })
    assert.equal(config.target, target)
    assert.equal(config.principal, undefined)
  }
  assert.equal(demoConfig([]).principal, 'schoolhub_demo_seed')
  assert.equal(demoConfig(['--reset', '--confirm=schoolhub_demo']).principal, 'schoolhub_demo_seed_operator')
})

test('private seed accepts matching inherited settings and rejects conflicting target settings', () => {
  const config = (inherited) => loadSeedConfig([], {
    inherited, read: readProfile(privateProfile(), '.env'),
  })
  assert.equal(config({ MONGODB_URI: uri('schoolhub_dev_s1'), SEED_STUDENT: 's1' }).target, 'schoolhub_dev_s1')
  for (const overrides of [
    { MONGODB_URI: uri('schoolhub_dev_s2') },
    { SEED_STUDENT: 's2' },
    { NODE_ENV: 'production' },
    { MONGODB_URI: uri('schoolhub_dev_s2'), SEED_STUDENT: 's2' },
  ]) assert.throws(() => config(overrides), /conflicts with the private seed profile/)
})

test('demo requires its profile and rejects inherited configuration conflicts', () => {
  assert.throws(() => loadSeedConfig(['--demo'], {
    inherited: demoProfile,
    read(path) {
      assert.equal(path, '.env.demo')
      throw Object.assign(new Error('Missing profile'), { code: 'ENOENT' })
    },
  }), /readable .env.demo/)
  assert.throws(() => demoConfig([], { MONGODB_URI: uri('schoolhub_dev_s1') }), /conflicts/)
  assert.throws(() => demoConfig([], { NODE_ENV: 'production' }), /conflicts/)
  assert.throws(() => loadSeedConfig(['--demo'], {
    inherited: {}, read: readProfile({ ...demoProfile, SEED_PASSWORD: '' }, '.env.demo'),
  }), /Invalid SEED_PASSWORD/)
})

test('rejects wrong, production, integration, malformed and cross-student targets', () => {
  for (const target of ['schoolhub_production', 'schoolhub_integration', 'schoolhub_demo', 'schoolhub_dev_s2']) {
    assert.throws(() => privateConfig(['--reset', '--confirm=schoolhub_dev_s1'], { MONGODB_URI: uri(target) }),
      /does not match the exact seed target/)
  }
  assert.throws(() => privateConfig([], { MONGODB_URI: 'invalid-uri' }), /Invalid MongoDB URI/)
  assert.throws(() => privateConfig([], { NODE_ENV: 'production' }), /NODE_ENV=development/)
  assert.throws(() => privateConfig([], { SEED_REFERENCE_DATE: '' }), /SEED_REFERENCE_DATE/)
  assert.throws(() => privateConfig(['--demo', '--demo']), /Invalid seed options/)
})

test('both resets require exact confirmation and demo reset requires the authenticated operator', () => {
  assert.throws(() => privateConfig(['--reset']), /exact database name/)
  assert.throws(() => privateConfig(['--reset', '--confirm=schoolhub_dev_s2']), /exact database name/)
  assert.equal(privateConfig(['--reset', '--confirm=schoolhub_dev_s1']).reset, true)
  assert.throws(() => demoConfig(['--reset', '--confirm=schoolhub_dev_s1']), /exact database name/)
  const { target, principal } = demoConfig(['--reset', '--confirm=schoolhub_demo'])
  const role = { db: target, role: 'readWrite' }
  const authorization = (user, roles) => ({
    authInfo: { authenticatedUsers: [{ user, db: target }], authenticatedUserRoles: roles },
  })
  assert.throws(() => assertSeedPrincipal(authorization('schoolhub_demo_seed', [role]), target, principal), /dedicated/)
  assert.throws(() => assertSeedPrincipal(authorization(principal, [role, { db: 'admin', role: 'root' }]), target, principal), /dedicated/)
  assert.throws(() => assertSeedPrincipal(authorization(principal, [{ ...role, db: 'schoolhub_dev_s1' }]), target, principal), /dedicated/)
  assert.doesNotThrow(() => assertSeedPrincipal(authorization(principal, [role]), target, principal))
})

test('private seed accepts the ordinary authenticated application principal only with exact access', () => {
  const target = 'schoolhub_dev_s1'
  const role = { db: target, role: 'readWrite' }
  const users = [{ user: 'ordinary-application-user', db: 'admin' }]
  const authorization = (roles, authenticatedUsers = users) => ({
    authInfo: { authenticatedUsers, authenticatedUserRoles: roles },
  })
  assert.doesNotThrow(() => assertSeedPrincipal(authorization([role]), target))
  for (const roles of [
    [{ ...role, db: 'schoolhub_dev_s2' }],
    [{ ...role, role: 'dbOwner' }],
    [role, { db: 'admin', role: 'readWriteAnyDatabase' }],
  ]) assert.throws(() => assertSeedPrincipal(authorization(roles), target), /exact private target/)
  assert.throws(() => assertSeedPrincipal(authorization([role], []), target), /authenticated/)
})

test('the disposable test entry rejects named or remote persistent targets before connecting', () => {
  assert.equal(assertDisposableUri('mongodb://127.0.0.1:37117/schoolhub_test?replicaSet=test'), 'schoolhub_test')
  for (const uri of [
    'mongodb://127.0.0.1:37117/schoolhub_demo?replicaSet=test',
    'mongodb://127.0.0.1:37117/schoolhub_dev_s1?replicaSet=test',
    'mongodb://127.0.0.1:37117/schoolhub_test?replicaSet=shared',
    'mongodb+srv://example.invalid/schoolhub_test?replicaSet=test',
  ]) assert.throws(() => assertDisposableUri(uri), /disposable loopback/)
})
