import mongoose from 'mongoose'
import '../models/index.js'
import { databasePolicy, ensureTransactionTopology } from '../config/database.js'
import { enforceIndexes, requiredIndexes } from '../config/indexPolicy.js'
import { env } from '../config/env.js'

async function main([operation, target, ...rest]) {
  const manifest = requiredIndexes(mongoose.models)
  if (operation === '--plan' && target === undefined) {
    console.log(JSON.stringify(manifest, null, 2))
    return
  }
  if (!['--check', '--apply'].includes(operation) || rest.length || target !== env.DB_EXPECTED_NAME)
    throw new Error('Use --plan or specify the approved database name with --check or --apply')
  const { client, name } = databasePolicy(env.OPS_MONGODB_URI, 'verify', target, false)
  try {
    await client.connect()
    const db = client.db(name)
    await ensureTransactionTopology(db)
    await enforceIndexes(db, manifest, { create: operation === '--apply' })
    console.log('Required indexes verified')
  } finally {
    await client.close()
  }
}

try {
  await main(process.argv.slice(2))
} catch (error) {
  const expected = /^(Required (collection|index)|Use --plan|Database target|Check database|Transactions require)/
  console.error(expected.test(error.message) ? error.message : 'Index operation failed')
  process.exitCode = 1
}
