import './app.js'
import mongoose from 'mongoose'
import { connect, env, transaction } from './config.js'
import { fixtures } from './fixtures.js'
import { check, password } from './schema.js'

function checkSeedTarget(db, reset) {
  const privateDb = /^schoolhub_dev_s[1-4]$/.test(db)
  check(
    privateDb || ['schoolhub_integration', 'schoolhub_demo'].includes(db),
    403,
    'Database is not approved for seeding',
  )
  check(
    !reset || (privateDb && env.NODE_ENV === 'development'),
    403,
    'Reset only your own development database',
  )
}

const reset = process.argv.includes('--reset')
// Check the URI before connect() can initialize collections and indexes.
const target = env.MONGODB_URI?.split('?')[0].split('/').pop()
checkSeedTarget(target, reset)
check(password.safeParse(env.SEED_PASSWORD).success, 400, 'Check SEED_PASSWORD')

try {
  await connect()
  check(mongoose.connection.name === target, 403, 'Database target mismatch')

  const ids = await transaction(async () => {
    for (const Model of Object.values(mongoose.models)) {
      if (reset) {
        await Model.deleteMany({})
      } else {
        check(!(await Model.exists({})), 409, 'Seed requires empty collections')
      }
    }
    return fixtures(env.SEED_PASSWORD)
  })
  console.log(ids)
} finally {
  await mongoose.disconnect()
}
