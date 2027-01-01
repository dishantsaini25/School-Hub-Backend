import mongoose from 'mongoose'
import '../models/index.js'
import { connectVerifiedTarget } from '../config/database.js'
import { env } from '../config/env.js'
import { createEmailWorker } from '../services/emailWorker.service.js'

try {
  if (process.argv.length !== 3 || process.argv[2] !== env.DB_EXPECTED_NAME)
    throw new Error('Approved database name required')
  await connectVerifiedTarget(env.OPS_MONGODB_URI, env.DB_EXPECTED_NAME)
  console.log('Processed email jobs:', await createEmailWorker().drain())
} catch {
  console.error('Email outbox drain refused or failed')
  process.exitCode = 1
} finally {
  await mongoose.disconnect()
}
