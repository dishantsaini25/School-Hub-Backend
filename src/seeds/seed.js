import mongoose from 'mongoose'
import * as models from '../models/index.js'
import { today } from '../utils/date.util.js'
import { password } from '../validators/common.validator.js'
import { fixtures } from './fixtures.js'

class SeedError extends Error {}

const seedTargets = new Set([
  'schoolhub_dev_s1', 'schoolhub_dev_s2', 'schoolhub_dev_s3', 'schoolhub_dev_s4', 'schoolhub_demo',
])
const applicationModels = Object.values(models)

export function seedOptions(env, args) {
  if (env.NODE_ENV !== 'development') throw new SeedError('Seeding requires NODE_ENV=development.')
  const reset = args[0] === '--reset'
  const confirmation = args[1]
  if ((args.length && !reset) || args.length > 2 ||
      (confirmation !== undefined && confirmation !== '--confirm=schoolhub_demo')) {
    throw new SeedError('Invalid seed options.')
  }

  let target
  try {
    // Constructing the driver client parses the URI without connecting.
    target = new mongoose.mongo.MongoClient(env.MONGODB_URI).db().databaseName
  } catch {
    throw new SeedError('Set a valid MONGODB_URI for an approved seed target.')
  }
  if (!seedTargets.has(target)) throw new SeedError('Database is not approved for seeding.')
  if (reset && target === 'schoolhub_demo' && !confirmation) {
    throw new SeedError('Demo reset requires --confirm=schoolhub_demo.')
  }
  if (confirmation && target !== 'schoolhub_demo') throw new SeedError('Demo confirmation does not match the database.')
  if (!password.safeParse(env.SEED_PASSWORD).success) throw new SeedError('Check SEED_PASSWORD.')
  return { target, reset, uri: env.MONGODB_URI, password: env.SEED_PASSWORD }
}

async function requireEmpty(session) {
  for (const Model of applicationModels) {
    if (await Model.exists({}).session(session)) {
      throw new SeedError('Initial seeding requires empty application collections.')
    }
  }
}

async function applyFixtures(config, afterFixtureBatch) {
  const { db, name, host } = mongoose.connection
  if (name !== config.target || db?.databaseName !== config.target) {
    throw new SeedError('Connected database does not match the seed target.')
  }
  const hello = await db.admin().command({ hello: 1 })
  if (config.target === 'schoolhub_test' ? hello.setName !== 'test' || host !== '127.0.0.1' :
    !hello.setName && hello.msg !== 'isdbgrid') {
    throw new SeedError('Seeding requires an approved transaction-capable MongoDB topology.')
  }
  if (!config.reset) await requireEmpty()
  const batches = await fixtures(config.password, config.referenceDate)

  // Create collections and indexes only after checking the connected target.
  for (const Model of applicationModels) {
    await Model.createCollection()
    await Model.createIndexes()
  }

  return mongoose.connection.transaction(async (session) => {
    if (config.reset) {
      for (const Model of applicationModels) await Model.deleteMany({}, { session })
    } else {
      await requireEmpty(session)
    }
    for (const [name, rows] of batches) {
      await models[name].insertMany(rows, { session, limit: 100 })
      if (afterFixtureBatch) await afterFixtureBatch(name)
    }
    return Object.fromEntries([...batches].map(([name, rows]) => [name, rows.length]))
  })
}

// The test entry only reuses the disposable local replica opened by the harness.
export async function runDisposableSeed(uri, config, afterFixtureBatch) {
  const match = /^mongodb:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/schoolhub_test\?replicaSet=test$/.exec(uri)
  if (!match || mongoose.connection.readyState !== 1 || mongoose.connection.host !== '127.0.0.1' ||
      mongoose.connection.port !== Number(match[1])) {
    throw new SeedError('Verification requires the connected disposable loopback replica.')
  }
  return applyFixtures({ ...config, target: 'schoolhub_test' }, afterFixtureBatch)
}

if (import.meta.main) {
  try {
    const { env } = await import('../config/env.js')
    const config = seedOptions(env, process.argv.slice(2))
    const referenceDate = today()
    await mongoose.connect(config.uri, { autoCreate: false, autoIndex: false })
    const counts = await applyFixtures({ ...config, referenceDate })
    console.log(JSON.stringify({ database: config.target, referenceDate, counts }, null, 2))
  } catch (error) {
    console.error(error instanceof SeedError ? error.message :
      'Seed failed. Check database access, topology, and fixture validation.')
    process.exitCode = 1
  } finally {
    await mongoose.disconnect()
  }
}
