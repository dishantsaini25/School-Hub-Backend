import mongoose from 'mongoose'
import '../models/index.js'
import { fixtures } from './fixtures.js'
import { assertDisposableUri, assertSeedPrincipal, loadSeedConfig, SeedSafetyError } from './seedTarget.js'

export const seedControlCollection = '__schoolhub_seed_control'
const controlId = 'target'

function requireSeed(condition, message) {
  if (!condition) throw new SeedSafetyError(message)
}

function resetFilter(config, now) {
  return {
    _id: controlId, target: config.target,
    'maintenance.exclusive': true,
    'maintenance.owner': config.principal,
    'maintenance.expiresAt': { $gt: now, $lte: new Date(now.getTime() + 30 * 60_000) },
  }
}

async function requireEmpty(db, names, reset, session) {
  for (const name of names) {
    const existing = await db.collection(name).findOne({}, { projection: { _id: 1 }, session })
    requireSeed(!existing, reset ? 'Reset refuses populated collections outside the model registry.' :
      'Initial seeding requires empty data collections.')
  }
}

async function applyFixtures(config, batches, disposable, afterFixtureBatch) {
  const db = mongoose.connection.db
  requireSeed(db?.databaseName === config.target && mongoose.connection.name === config.target,
    'Connected database does not match the exact seed target.')
  const hello = await db.admin().command({ hello: 1 })
  requireSeed(disposable ? hello.setName === 'test' && mongoose.connection.host === '127.0.0.1' :
    Boolean(hello.setName || hello.msg === 'isdbgrid'), 'An approved transaction-capable replica is required.')

  const control = db.collection(seedControlCollection)
  const targetFilter = { _id: controlId, target: config.target }
  const requiresMaintenance = config.reset && config.principal !== undefined
  if (!disposable) {
    assertSeedPrincipal(await db.command({ connectionStatus: 1 }), config.target, config.principal)
  }
  requireSeed(await control.findOne(targetFilter), 'The target must be provisioned with a matching seed control record.')
  if (requiresMaintenance) {
    requireSeed(await control.findOne(resetFilter(config, new Date())),
      'Reset requires an unexpired exclusive maintenance grant for this principal.')
  }

  const models = Object.values(mongoose.models)
  const modelNames = new Set(models.map((model) => model.collection.collectionName))
  const existing = await db.listCollections({}, { nameOnly: true }).toArray()
  const otherNames = existing.filter(({ type }) => type !== 'view').map(({ name }) => name).filter((name) =>
    name !== seedControlCollection && !name.startsWith('system.') && !modelNames.has(name))
  const emptyNames = config.reset ? otherNames : [...modelNames, ...otherNames]
  await requireEmpty(db, emptyNames, config.reset)
  // Connection disables auto creation and indexing. Initialize only after all target checks.
  for (const model of models) {
    await model.createCollection()
    await model.createIndexes()
  }

  return mongoose.connection.transaction(async (session) => {
    const filter = requiresMaintenance ? resetFilter(config, new Date()) : targetFilter
    const update = requiresMaintenance
      ? { $inc: { revision: 1 }, $unset: { maintenance: '' } }
      : { $inc: { revision: 1 } }
    const claim = await control.updateOne(filter, update, { session })
    requireSeed(claim.matchedCount === 1, 'The seed target or exclusive maintenance grant changed.')
    await requireEmpty(db, emptyNames, config.reset, session)
    if (config.reset) {
      for (const model of models) await model.deleteMany({}, { session })
    }
    for (const [name, rows] of batches) {
      await mongoose.model(name).insertMany(rows, { session, limit: 100 })
      if (afterFixtureBatch) await afterFixtureBatch(name)
    }
    return Object.fromEntries([...batches].map(([name, rows]) => [name, rows.length]))
  })
}

export async function runPersistentSeed(args) {
  const config = loadSeedConfig(args)
  const batches = await fixtures(config.password, config.referenceDate)
  try {
    await mongoose.connect(config.uri, { autoCreate: false, autoIndex: false })
    const counts = await applyFixtures(config, batches, false)
    return { database: config.target, referenceDate: config.referenceDate, counts }
  } finally {
    await mongoose.disconnect()
  }
}

// Intentional test entry. It cannot open a persistent or non-loopback target.
export async function runDisposableSeed(uri, { reset = false, demo = false, password, referenceDate, afterFixtureBatch } = {}) {
  const target = assertDisposableUri(uri)
  requireSeed(mongoose.connection.readyState === 1 && mongoose.connection.getClient().options.hosts[0]?.toString() ===
    /^mongodb:\/\/([^/]+)/.exec(uri)[1], 'The connected replica does not match the disposable URI.')
  const batches = await fixtures(password, referenceDate)
  return applyFixtures({ target, reset, principal: demo ? 'schoolhub_test_seed' : undefined }, batches, true, afterFixtureBatch)
}
