import assert from 'node:assert/strict'
import { devNull } from 'node:os'
import test from 'node:test'
import { startReplica } from './replica.js'

process.env.DOTENV_CONFIG_PATH = devNull

const { applicationConnection, transaction } = await import('../src/config/database.js')
const { AcademicSession } = await import('../src/models/academicSession.model.js')
const { Audit } = await import('../src/models/audit.model.js')
const { Class } = await import('../src/models/class.model.js')
const { guardAcademicParents } = await import('../src/services/academicScope.service.js')
const { runWrite } = await import('../src/services/write.service.js')

async function scope(name) {
  const session = await AcademicSession.create({
    name, startDate: '2026-04-01', endDate: '2027-03-31', isCurrent: false,
  })
  const klass = await Class.create({ name })
  return { session, klass }
}

const versions = async ({ session, klass }) => {
  const [sessionRow, classRow] = await Promise.all([
    AcademicSession.findById(session.id).lean(),
    Class.findById(klass.id).lean(),
  ])
  assert.equal(sessionRow.updatedAt.getTime(), session.updatedAt.getTime())
  assert.equal(classRow.updatedAt.getTime(), klass.updatedAt.getTime())
  return [sessionRow.__v, classRow.__v]
}

test('academic parent guards allow disjoint progress and retry a contending transaction before releasing effects', { timeout: 30_000 }, async (t) => {
  const uri = await startReplica(t)
  if (!uri) return
  assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/schoolhub_test\?replicaSet=test$/)
  await applicationConnection.openUri(uri)
  assert.equal(applicationConnection.name, 'schoolhub_test')
  const topology = await applicationConnection.db.admin().command({ hello: 1 })
  assert.equal(topology.setName, 'test')
  assert.equal(topology.me, new URL(uri).host)
  for (const Model of [AcademicSession, Class, Audit]) await Model.init()

  const shared = await scope('Shared scope')
  const independent = await scope('Independent scope')
  const holding = Promise.withResolvers()
  const release = Promise.withResolvers()
  t.signal.addEventListener('abort', release.resolve, { once: true })
  const lock = ({ session, klass }) => guardAcademicParents(session.id, klass.id)
  const winnerAction = 'D1 synthetic first writer'
  const contenderAction = 'D1 synthetic contender'
  let firstSettled = false
  const first = runWrite({ key: shared.session.id }, { action: winnerAction }, async () => {
    await lock(shared)
    holding.resolve()
    await release.promise
  }).finally(() => { firstSettled = true })
  let contender
  const conflicts = []
  let attempts = 0

  try {
    await Promise.race([holding.promise, first])
    await transaction(() => lock(independent))
    assert.equal(firstSettled, false)
    assert.deepEqual(await versions(independent), [1, 1])
    assert.deepEqual(await versions(shared), [0, 0])
    assert.equal(await Audit.countDocuments({ action: winnerAction }), 0)

    contender = runWrite({ key: shared.session.id }, { action: contenderAction }, async ({ defer }) => {
      attempts++
      defer({ kind: 'setCookie', name: 'school', value: String(attempts), options: {} })
      try {
        await lock(shared)
      } catch (error) {
        if (attempts !== 1) throw error
        conflicts.push(error.hasErrorLabel?.('TransientTransactionError'))
        release.resolve()
        throw error
      }
    })
    const [, result] = await Promise.all([first, contender])
    assert.deepEqual(conflicts, [true])
    assert.equal(attempts, 2)
    assert.deepEqual(result.effects.map(({ value }) => value), ['2'])
    assert.deepEqual(await versions(shared), [2, 2])
    for (const action of [winnerAction, contenderAction])
      assert.equal(await Audit.countDocuments({ action, target: shared.session.id }), 1)

    const rejectedAction = 'D1 synthetic rejected writer'
    await assert.rejects(runWrite({ key: shared.session.id }, { action: rejectedAction }, async ({ defer }) => {
      await lock(shared)
      defer({ kind: 'clearCookie', name: 'school', options: {} })
      throw new Error('Synthetic failure after guards')
    }), /Synthetic failure after guards/)
    assert.deepEqual(await versions(shared), [2, 2])
    assert.equal(await Audit.countDocuments({ action: rejectedAction }), 0)
  } finally {
    release.resolve()
    await Promise.allSettled([first, contender])
  }
})
