import { env, origins, production, validOrigin } from './env.js'
import mongoose from 'mongoose'
import { enforceIndexes, requiredIndexes } from './indexPolicy.js'

// Mongoose binds operations inside the callback to the current session.
mongoose.set('transactionAsyncLocalStorage', true)
export const applicationConnection = mongoose.connection
export const transaction = (fn) => applicationConnection.transaction(fn)

export function databasePolicy(uri, mode, expectedName, isProduction) {
  if (!uri || !['verify', 'local-init'].includes(mode))
    throw new Error('Check database connection policy')
  const client = new mongoose.mongo.MongoClient(uri)
  const name = client.db().databaseName
  if (!expectedName || name !== expectedName || ['admin', 'local', 'config', 'test'].includes(name))
    throw new Error('Database target does not match the approved name')
  if (mode === 'local-init' && (isProduction || !/^schoolhub_(?:test|local)(?:_[a-z0-9]+)*$/.test(name) ||
      client.options.srvHost ||
      !client.options.hosts.length ||
      client.options.hosts.some(({ host }) => !['localhost', '127.0.0.1', '::1'].includes(host))))
    throw new Error('Automatic initialization requires a local test target')
  return { client, name, create: mode === 'local-init' }
}

export async function ensureTransactionTopology(db) {
  const info = await db.admin().command({ hello: 1 })
  if (!info.setName && info.msg !== 'isdbgrid')
    throw new Error('Transactions require a replica set')
}

async function connectTarget(uri, mode, expectedName) {
  const { name, create } = databasePolicy(uri, mode, expectedName, production)
  try {
    await mongoose.connect(uri, { autoCreate: false, autoIndex: false })
    if (applicationConnection.db.databaseName !== name)
      throw new Error('Connected database does not match the approved name')
    await ensureTransactionTopology(applicationConnection.db)
    await enforceIndexes(applicationConnection.db, requiredIndexes(mongoose.models), { create })
  } catch (error) {
    await mongoose.disconnect()
    throw error
  }
}

export const connectVerifiedTarget = (uri, expectedName) => connectTarget(uri, 'verify', expectedName)

export async function connect() {
  if (
    !env.JWT_SECRET ||
    env.JWT_SECRET.length < 40 ||
    !origins.every(validOrigin)
  )
    throw new Error('Check JWT_SECRET, SITE and PORTAL')
  if (!env.MONGODB_URI) throw new Error('Check MONGODB_URI')
  if (!['legacy', 'invite'].includes(env.ACCOUNT_PROVISIONING_MODE ?? 'legacy'))
    throw new Error('Check account provisioning mode')
  if (production && (env.AUTH_RATE_KEY?.length ?? 0) < 32)
    throw new Error('Authentication rate key is required')
  if (env.RAZORPAY_KEY_ID && !env.RAZORPAY_KEY_ID.startsWith('rzp_test_'))
    throw new Error('Only test keys allowed')

  const isolatedTest = env.NODE_ENV === 'test' &&
    /^mongodb:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/schoolhub_test\?replicaSet=test$/.test(env.MONGODB_URI)
  await connectTarget(env.MONGODB_URI, env.DB_INDEX_MODE ?? (isolatedTest ? 'local-init' : 'verify'),
    env.DB_EXPECTED_NAME ?? (isolatedTest ? 'schoolhub_test' : undefined))
}

let readiness
export function databaseReady() {
  if (applicationConnection.readyState !== 1) return Promise.resolve(false)
  if (!readiness) {
    readiness = applicationConnection.db.command({ ping: 1 }, { timeoutMS: 1000 })
      .then(() => true, () => false)
      .finally(() => { readiness = undefined })
  }
  return readiness
}
