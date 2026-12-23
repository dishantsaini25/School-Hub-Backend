import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runDisposableSeed, seedOptions } from '../src/seeds/seed.js'

const env = (database, extra = {}) => ({
  NODE_ENV: 'development',
  SEED_PASSWORD: 'synthetic-test-password',
  MONGODB_URI: 'mongodb://127.0.0.1:27017/' + database,
  ...extra,
})

test('initial seed accepts only the five approved databases and private resets need no extra flag', () => {
  for (const student of ['s1', 's2', 's3', 's4']) {
    const database = 'schoolhub_dev_' + student
    assert.equal(seedOptions(env(database), []).target, database)
    assert.equal(seedOptions(env(database), ['--reset']).reset, true)
  }
  assert.equal(seedOptions(env('schoolhub_demo'), []).target, 'schoolhub_demo')
})

test('rejects unapproved, missing, and malformed database targets and non-development environments', () => {
  for (const database of ['', 'schoolhub_integration', 'schoolhub_production', 'schoolhub_dev_s5', 'schoolhub_test']) {
    assert.throws(() => seedOptions(env(database), []), /not approved/)
  }
  assert.throws(() => seedOptions(env('schoolhub_dev_s1', { MONGODB_URI: 'invalid' }), []), /valid MONGODB_URI/)
  for (const nodeEnv of [undefined, 'test', 'production']) {
    assert.throws(() => seedOptions(env('schoolhub_dev_s1', { NODE_ENV: nodeEnv }), []), /NODE_ENV=development/)
  }
  assert.throws(() => seedOptions(env('schoolhub_dev_s1', { SEED_PASSWORD: '' }), []), /SEED_PASSWORD/)
})

test('demo reset requires exact confirmation and rejects unrelated arguments', () => {
  const demo = env('schoolhub_demo')
  const confirm = '--confirm=schoolhub_demo'
  assert.throws(() => seedOptions(demo, ['--reset']), /requires --confirm=schoolhub_demo/)
  assert.throws(() => seedOptions(demo, ['--reset', '--confirm=schoolhub_dev_s1']), /Invalid seed options/)
  assert.throws(() => seedOptions(demo, [confirm]), /Invalid seed options/)
  assert.throws(() => seedOptions(env('schoolhub_dev_s1'), ['--reset', confirm]), /does not match/)
  assert.equal(seedOptions(demo, ['--reset', confirm]).reset, true)
})

test('the disposable test entry rejects a persistent or remote database without connecting', async () => {
  for (const uri of [
    'mongodb://127.0.0.1:27017/schoolhub_dev_s1?replicaSet=test',
    'mongodb://127.0.0.1:27017/schoolhub_demo?replicaSet=test',
    'mongodb://example.invalid:27017/schoolhub_test?replicaSet=test',
  ]) await assert.rejects(runDisposableSeed(uri, {}), /disposable loopback replica/)
})
