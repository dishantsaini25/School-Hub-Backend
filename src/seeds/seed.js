import { runPersistentSeed } from './seedDatabase.js'
import { SeedSafetyError } from './seedTarget.js'

try {
  const summary = await runPersistentSeed(process.argv.slice(2))
  console.log(JSON.stringify(summary, null, 2))
} catch (error) {
  console.error(error instanceof SeedSafetyError ? error.message :
    'Seed failed. Review connectivity, permissions, schema, and fixture validation without exposing connection details.')
  process.exitCode = 1
}
