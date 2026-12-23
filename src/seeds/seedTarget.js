import { readFileSync } from 'node:fs'
import { parse } from 'dotenv'
import mongoose from 'mongoose'
import { today } from '../utils/date.util.js'
import { date, password } from '../validators/common.validator.js'

export class SeedSafetyError extends Error {}

const profileKeys = ['MONGODB_URI', 'NODE_ENV', 'SEED_STUDENT', 'SEED_PASSWORD', 'SEED_REFERENCE_DATE']

function requireSeed(condition, message) {
  if (!condition) throw new SeedSafetyError(message)
}

function options(args) {
  const flags = args.filter((arg) => arg === '--demo' || arg === '--reset')
  const confirmations = args.filter((arg) => arg.startsWith('--confirm='))
  requireSeed(
    flags.length + confirmations.length === args.length &&
    new Set(flags).size === flags.length && confirmations.length <= 1,
    'Invalid seed options.',
  )
  const reset = flags.includes('--reset')
  const confirmation = confirmations[0]?.slice('--confirm='.length)
  requireSeed(reset || confirmation === undefined, 'Confirmation is only accepted for reset.')
  return { demo: flags.includes('--demo'), reset, confirmation }
}

function readProfile(demo, inherited, read) {
  let profile
  try {
    profile = parse(read(demo ? '.env.demo' : '.env'))
  } catch (error) {
    if (demo) throw new SeedSafetyError('A readable .env.demo profile is required.')
    if (error.code !== 'ENOENT') throw new SeedSafetyError('The private seed profile could not be read.')
    profile = {}
  }
  if (!demo) {
    for (const key of ['MONGODB_URI', 'SEED_STUDENT', 'NODE_ENV']) {
      requireSeed(
        inherited[key] === undefined || profile[key] === undefined || inherited[key] === profile[key],
        'Inherited target configuration conflicts with the private seed profile.',
      )
    }
    return { ...profile, ...inherited }
  }
  for (const key of profileKeys) {
    requireSeed(
      inherited[key] === undefined || inherited[key] === profile[key],
      'Inherited configuration conflicts with the explicit demo profile.',
    )
  }
  return profile
}

export function assertDatabaseUri(uri, target) {
  try {
    requireSeed(typeof uri === 'string' && uri.length > 0, 'A MongoDB URI is required.')
    const client = new mongoose.mongo.MongoClient(uri)
    requireSeed(client.db().databaseName === target, 'MongoDB URI database does not match the exact seed target.')
  } catch (error) {
    if (error instanceof SeedSafetyError) throw error
    throw new SeedSafetyError('Invalid MongoDB URI for seed target.')
  }
}

export function loadSeedConfig(args, { inherited = process.env, read = readFileSync } = {}) {
  const { demo, reset, confirmation } = options(args)
  const profile = readProfile(demo, inherited, read)
  requireSeed(profile.NODE_ENV === 'development', 'Synthetic seed commands require NODE_ENV=development.')
  requireSeed(demo ? !profile.SEED_STUDENT : /^s[1-4]$/.test(profile.SEED_STUDENT ?? ''),
    demo ? 'The demo profile must omit SEED_STUDENT.' : 'Set SEED_STUDENT to the owner of the private database (s1–s4).')
  const target = demo ? 'schoolhub_demo' : `schoolhub_dev_${profile.SEED_STUDENT}`
  requireSeed(!reset || confirmation === target, 'Reset requires --confirm with the exact database name.')
  assertDatabaseUri(profile.MONGODB_URI, target)
  requireSeed(password.safeParse(profile.SEED_PASSWORD).success, 'Invalid SEED_PASSWORD.')
  requireSeed(date.safeParse(profile.SEED_REFERENCE_DATE).success && profile.SEED_REFERENCE_DATE <= today(),
    'Set SEED_REFERENCE_DATE to an ISO school date no later than today.')
  return {
    target,
    reset,
    uri: profile.MONGODB_URI,
    password: profile.SEED_PASSWORD,
    referenceDate: profile.SEED_REFERENCE_DATE,
    principal: demo ? (reset ? 'schoolhub_demo_seed_operator' : 'schoolhub_demo_seed') : undefined,
  }
}

export function assertSeedPrincipal(status, target, principal) {
  const { authenticatedUsers, authenticatedUserRoles } = status?.authInfo ?? {}
  const user = authenticatedUsers?.[0]?.user
  requireSeed(
    authenticatedUsers?.length === 1 && typeof user === 'string' && user.length > 0 &&
    (principal === undefined || user === principal) &&
    authenticatedUserRoles?.length === 1 && authenticatedUserRoles[0].db === target &&
    authenticatedUserRoles[0].role === 'readWrite',
    principal === undefined
      ? 'An authenticated principal with only readWrite on the exact private target is required.'
      : 'An authenticated, dedicated seed principal with only readWrite on the exact target is required.',
  )
}

export function assertDisposableUri(uri) {
  const match = /^mongodb:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/schoolhub_test\?replicaSet=test$/.exec(uri)
  requireSeed(match && Number(match[1]) <= 65535, 'Verification requires the disposable loopback replica URI.')
  return 'schoolhub_test'
}
