import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { execFileSync } from 'node:child_process'
import { createRequire, syncBuiltinESMExports } from 'node:module'
import { devNull, tmpdir } from 'node:os'
import { performance } from 'node:perf_hooks'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import dns from 'node:dns'
import dgram from 'node:dgram'
import net from 'node:net'
import vm from 'node:vm'
import mongoose from 'mongoose'
import jwt from 'jsonwebtoken'
import { academicsContract } from '../../src/contracts/academics.contract.js'
import { studentContract } from '../../src/contracts/student.contract.js'
import { teacherContract } from '../../src/contracts/teacher.contract.js'

const root = fileURLToPath(new URL('../../', import.meta.url))
const collectionPath = 'docs/postman/s2-day5.postman_collection.json'
const planPath = 'scripts/postman/s2-day5-plan.json'
const runnerPath = 'scripts/postman/s2-day5-run.mjs'
const fixtureGuidePath = 'docs/team/day5-academic-fixture-sequence.md'
const teacherTestPath = 'test/teacher.test.js'
const deliveryArtifacts = [collectionPath, planPath, runnerPath, fixtureGuidePath, teacherTestPath]
const preparationChanges = [planPath, runnerPath, fixtureGuidePath].sort()
const branchName = 'feature/s2-d05-backend-integration-proof'
const baseline = '6382220dbd4b3e720d267ecb4e5fdfb156c98267'
const baseHead = 'f332c60273a05dc3d5d778fcf306cbc6278aecce'
const baseTree = 'f8c7b334bdc55211037625b884a8c5d33025af9b'
const runnerVersion = '6.2.2'
const loopback = '127.0.0.1'
const require = createRequire(import.meta.url)
const childProcess = require('node:child_process')
const filesystem = require('node:fs/promises')
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right)
const need = (condition, message) => assert.ok(condition, message)
const gitAt = (cwd, ...args) =>
  execFileSync('git', ['--no-optional-locks', ...args], {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trimEnd()
const git = (...args) => gitAt(root, ...args)
const frontendRoot = join(dirname(root), 'School-Hub-Frontend')

function trackedState(cwd) {
  const staged = gitAt(cwd, 'diff', '--cached', '--name-only').split(/\r?\n/).filter(Boolean).sort()
  const unstaged = gitAt(cwd, 'diff', '--name-only').split(/\r?\n/).filter(Boolean).sort()
  const untracked = gitAt(cwd, 'ls-files', '--others', '--exclude-standard')
    .split(/\r?\n/).filter(Boolean).sort()
  return { clean: staged.length === 0 && unstaged.length === 0 && untracked.length === 0,
    staged, unstaged, untracked }
}

function repositoryState() {
  const current = trackedState(root)
  return {
    branch: git('branch', '--show-current'),
    baseline: git('rev-parse', 'origin/develop'),
    localDevelop: git('rev-parse', 'develop'),
    head: git('rev-parse', 'HEAD'),
    tree: git('rev-parse', 'HEAD^{tree}'),
    worktree: current,
  }
}

async function artifactFingerprints() {
  const entries = await Promise.all(deliveryArtifacts.map(async (path) => [
    path,
    hash(await filesystem.readFile(join(root, path))),
  ]))
  return Object.fromEntries(entries)
}

function pathIsWithin(parent, candidate) {
  const relativePath = relative(parent, candidate)
  return relativePath === '' || (relativePath !== '..' &&
    !relativePath.startsWith('..' + sep) && !isAbsolute(relativePath))
}

async function externalEvidenceDirectory(input) {
  need(input && isAbsolute(input), '--evidence-dir must be an absolute path')
  const resolved = resolve(input)
  for (const repository of [root, frontendRoot]) {
    const repositoryRoot = await filesystem.realpath(repository)
    let existing = resolved
    const missing = []
    while (true) {
      try {
        const canonical = await filesystem.realpath(existing)
        const candidate = resolve(canonical, ...missing)
        need(!pathIsWithin(repositoryRoot, candidate),
          'Evidence directory must be outside both Git repositories')
        break
      } catch (error) {
        if (error.code !== 'ENOENT') throw error
        const parent = dirname(existing)
        need(parent !== existing, 'Evidence directory has no existing ancestor')
        missing.unshift(basename(existing))
        existing = parent
      }
    }
  }
  return resolved
}

function npmVersion() {
  try {
    const command = process.platform === 'win32' ? 'npm.cmd' : 'npm'
    return execFileSync(command, ['--version'], {
      cwd: root,
      encoding: 'utf8',
      timeout: 10000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  } catch {
    return null
  }
}

const crossModuleOperations = [
  'GET /teacher/classes',
  'GET /teacher/classes/:id/students',
  'GET /teacher/timetable',
  'GET /teacher/exams',
  'GET /teacher/assignments',
  'GET /teacher/assignments/:id',
  'POST /teacher/assignments',
  'GET /teacher/assignments/:id/submissions',
  'GET /teacher/attendance',
  'POST /teacher/attendance/bulk',
  'PATCH /teacher/attendance/:id',
  'GET /teacher/marks',
  'POST /teacher/marks/bulk',
  'PATCH /teacher/marks/:id',
  'PATCH /teacher/submissions/:id',
  'GET /notifications',
]
const academicReadWritePaths = new Set([
  ...academicsContract.map(({ method, path }) => method + ' ' + path),
  ...studentContract.map(({ method, path }) => method + ' ' + path),
  ...crossModuleOperations,
])

function argumentsFor(argv) {
  const parsed = new Map()
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index]
    need(key.startsWith('--') && !parsed.has(key), 'Invalid or repeated option')
    if (['--runner-root', '--evidence-dir'].includes(key)) {
      need(argv[index + 1] && !argv[index + 1].startsWith('--'), 'Missing option value')
      parsed.set(key, argv[++index])
    } else {
      need(['--plan', '--check-runner', '--execute', '--approve-runtime',
        '--allow-writes', '--allow-archives', '--allow-exam-publish'].includes(key),
      'Unknown option')
      parsed.set(key, true)
    }
  }
  need(['--plan', '--check-runner', '--execute'].filter((key) => parsed.has(key)).length === 1,
    'Select --plan, --check-runner, or --execute')
  if (parsed.has('--execute')) {
    for (const key of ['--approve-runtime', '--allow-writes', '--allow-archives',
      '--allow-exam-publish', '--runner-root', '--evidence-dir'])
      need(parsed.has(key), 'Execution requires ' + key)
  } else {
    need(!parsed.has('--approve-runtime') && !parsed.has('--allow-writes') &&
      !parsed.has('--allow-archives') && !parsed.has('--allow-exam-publish') &&
      !parsed.has('--evidence-dir'),
    'Execution approvals are not valid in static mode')
  }
  return parsed
}

function routeKey(item) {
  return item.request.method + ' ' + item.request.url
    .replace('{{baseUrl}}', '')
    .split('?')[0]
    .replace(/\{\{\w+\}\}/g, ':id')
}

function expectedStatus(item) {
  const script = item.event.find(({ listen }) => listen === 'test')?.script.exec.join('\n') ?? ''
  const status = script.match(/to\.have\.status\((\d{3})\)/)
  need(status, 'Missing status assertion: ' + item.name)
  return Number(status[1])
}

async function sourceEvidence(plan, collection, { allowPreparationChanges = false } = {}) {
  need(plan.version === 1 && plan.baseline === baseline && plan.baseHead === baseHead,
    'Plan baseline does not match the reviewed branch base')
  need(plan.branch === branchName && plan.baseTree === baseTree, 'Plan branch/tree mismatch')
  git('merge-base', '--is-ancestor', baseline, 'HEAD')
  assert.equal(git('branch', '--show-current'), branchName)
  assert.equal(git('rev-parse', 'origin/develop'), baseline)
  assert.equal(git('rev-parse', 'develop'), baseline)
  assert.equal(git('rev-parse', baseHead), baseHead)
  assert.equal(git('rev-parse', baseHead + '^{tree}'), baseTree)
  assert.equal(git('merge-base', baseHead, 'HEAD'), baseHead)
  need(Number(git('rev-list', '--count', baseHead + '..HEAD')) > 0,
    'Candidate branch has no commits beyond its approved base')

  const committed = git('diff', '--name-only', baseline, 'HEAD').split(/\r?\n/).filter(Boolean).sort()
  assert.deepEqual(committed, [
    collectionPath,
    'docs/team/day5-academic-fixture-sequence.md',
    planPath,
    runnerPath,
    teacherTestPath,
  ])
  const state = repositoryState()
  const preparedState = !state.worktree.staged.length && !state.worktree.untracked.length &&
    same(state.worktree.unstaged, preparationChanges)
  need(state.worktree.clean || (allowPreparationChanges && preparedState),
    'Runner requires a clean reviewed candidate, or only the three authorized preparation edits in --plan mode')
  const frontendRepository = await filesystem.realpath(frontendRoot)
  assert.equal(resolve(gitAt(frontendRepository, 'rev-parse', '--show-toplevel')), resolve(frontendRepository))
  const frontend = {
    root: frontendRepository,
    branch: gitAt(frontendRepository, 'branch', '--show-current'),
    head: gitAt(frontendRepository, 'rev-parse', 'HEAD'),
    tree: gitAt(frontendRepository, 'rev-parse', 'HEAD^{tree}'),
    worktree: trackedState(frontendRepository),
  }

  const bytes = await filesystem.readFile(join(root, collectionPath))
  assert.equal(hash(bytes.toString('utf8').replace(/\r\n/g, '\n')), plan.collectionSha256,
    'Collection fingerprint changed')
  const artifacts = await artifactFingerprints()
  for (const [path, expected] of Object.entries(plan.protectedArtifactSha256))
    assert.equal(artifacts[path], expected, 'Protected artifact fingerprint changed: ' + path)
  assert.equal(collection.info.schema, 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json')
  const items = collection.item.flatMap(({ item }) => item)
  const operations = new Set(items.map(routeKey))
  assert.deepEqual([...operations].sort(), [...academicReadWritePaths].sort(),
    'Collection operation coverage differs from S2 contract and scoped cross-module operations')
  const teacherOperations = new Set(teacherContract.map(({ method, path }) => method + ' ' + path))
  for (const operation of crossModuleOperations)
    need(teacherOperations.has(operation), 'Cross-module operation is absent from teacher contract: ' + operation)
  const s2OwnedOperations = [
    ...academicsContract.map(({ method, path }) => method + ' ' + path),
    ...studentContract.map(({ method, path }) => method + ' ' + path),
  ]
  const s2FormOperations = [...new Set([...academicsContract, ...studentContract]
    .filter(({ method }) => method === 'POST' || method === 'PATCH')
    .map(({ method, path }) => method + ' ' + path))].sort()
  assert.deepEqual(s2FormOperations, plan.exporterCompatibility.s2FormOperations,
    'S2 form metadata list differs from contract metadata')
  need(plan.exporterCompatibility.s2Models.length === 12 &&
    new Set(plan.exporterCompatibility.s2Models).size === 12,
  'Expected 12 unique S2 model names in exporter compatibility plan')
  const expectedCoverage = {
    s2OwnedOperations: academicsContract.length + studentContract.length,
    crossModuleOperations: crossModuleOperations.length,
    adminAcademicOperations: academicsContract.length,
    studentAcademicOperations: studentContract.length,
    teacherAndNotificationOperations: crossModuleOperations.length,
  }
  assert.deepEqual(plan.coverage, expectedCoverage, 'Coverage totals do not match the contracts')
  let positive = 0
  let negative = 0
  let scripts = 0
  const declared = new Set(collection.variable.map(({ key }) => key))
  need(declared.has('baseUrl') && declared.has('executionMode'), 'Missing execution safety variables')
  need(collection.variable.filter(({ key }) => /Token$/.test(key) || key === 'executionMode' ||
    key.startsWith('approve')).every(({ value }) => value === ''),
  'Candidate collection must not contain credentials or execution approvals')
  for (const event of collection.event ?? []) {
    new vm.Script(event.script.exec.join('\n'))
    scripts++
  }
  for (const item of items) {
    const status = expectedStatus(item)
    status >= 400 ? negative++ : positive++
    need(item.request.url.startsWith('{{baseUrl}}/'), 'Non-API collection URL')
    const auth = item.request.auth?.bearer?.[0]?.value
    if (auth) {
      for (const variable of auth.matchAll(/\{\{(\w+)\}\}/g))
        need(declared.has(variable[1]), 'Undeclared auth variable: ' + variable[1])
    }
    for (const event of item.event ?? []) {
      const source = event.script.exec.join('\n')
      new vm.Script(source)
      scripts++
      for (const match of source.matchAll(/\{\{(\w+)\}\}/g))
        need(declared.has(match[1]), 'Undeclared script variable: ' + match[1])
    }
    const requestSource = JSON.stringify(item.request)
    for (const match of requestSource.matchAll(/\{\{(\w+)\}\}/g))
      need(declared.has(match[1]), 'Undeclared request variable: ' + match[1])
  }
  assert.deepEqual({ requests: items.length, positive, negative, distinctOperations: operations.size },
    plan.inventory)
  assert.equal(plan.requests.length, items.length, 'Execution plan item count differs')
  let prior
  for (const [index, item] of items.entries()) {
    const planned = plan.requests[index]
    need(planned && planned.name === item.name && planned.method === item.request.method &&
      planned.route === routeKey(item).slice(item.request.method.length + 1) &&
      planned.expectedStatus === expectedStatus(item) &&
      planned.classification === (expectedStatus(item) >= 400 ? 'negative' : 'positive') &&
      same(planned.requires, prior ? [prior] : []),
    'Execution step differs from collection or has a broken stop-on-failure dependency')
    prior = planned.id
  }
  return {
    items,
    positive,
    negative,
    operations: operations.size,
    scripts,
    committed,
    state,
    frontend,
    artifacts,
    s2OwnedOperations: s2OwnedOperations.sort(),
    crossModuleOperations: [...crossModuleOperations].sort(),
    staged: state.worktree.staged,
    unstaged: state.worktree.unstaged,
    untracked: state.worktree.untracked,
  }
}

function safeFailure(error) {
  if (typeof error?.code === 'string') return error.code
  if (error instanceof assert.AssertionError) return 'assertion-failed'
  return error instanceof Error ? error.name : 'unknown-error'
}

function safeAssertionLabel(value) {
  return String(value ?? 'unnamed assertion')
    .replace(/(?:bearer\s+)?[A-Za-z0-9._~+/-]{24,}/gi, '[redacted]')
    .replace(/\b(token|secret|password|cookie)\s*[:=]\s*\S+/gi, '$1=[redacted]')
    .replace(/[\r\n]+/g, ' ')
    .slice(0, 200)
}

function requestEvidence(plan, collection) {
  const items = collection.item.flatMap((folder) =>
    folder.item.map((item) => ({ folder: folder.name, item })))
  return items.map(({ item }, index) => {
    const planned = plan.requests[index]
    const verifiedByRequestIds = plan.requests.slice(index + 1)
      .filter((later, laterIndex) => planned.captures.some((variable) =>
        JSON.stringify(items[index + 1 + laterIndex]?.item).includes('{{' + variable + '}}')))
      .map(({ id }) => id)
    return {
      id: planned.id,
      method: planned.method,
      routeTemplate: planned.route,
      expectedStatus: planned.expectedStatus,
      actualStatus: null,
      outcome: 'unexecuted',
      requestReceived: false,
      assertions: [],
      persistence: {
        plannedChecks: [...planned.persistence],
        capturedVariableCount: planned.captures.length,
        verifiedByRequestIds,
        writeResponseVerified: false,
        readBackOutcomes: [],
        negativeNoMutation: null,
      },
    }
  })
}

function refreshRequestCounts(report) {
  report.requestCounts = {
    planned: report.requests.length,
    positive: report.requests.filter(({ expectedStatus }) => expectedStatus < 400).length,
    negative: report.requests.filter(({ expectedStatus }) => expectedStatus >= 400).length,
    dispatched: report.requests.filter(({ requestReceived }) => requestReceived).length,
    passed: report.requests.filter(({ outcome }) => outcome === 'passed').length,
    failed: report.requests.filter(({ outcome }) => outcome === 'failed').length,
    skipped: report.requests.filter(({ outcome }) => outcome === 'skipped').length,
    blocked: report.requests.filter(({ outcome }) => outcome === 'blocked').length,
    unexecuted: report.requests.filter(({ outcome }) => outcome === 'unexecuted').length,
  }
}

function emptyExecutionReport(runId) {
  return {
    schemaVersion: 1,
    runId,
    outcome: 'preparing',
    startedAt: new Date().toISOString(),
    endedAt: null,
    durationMs: null,
    exitStatus: null,
    candidateBefore: null,
    candidateAfter: null,
    frontendRepositoryBefore: null,
    frontendRepositoryAfter: null,
    artifactSha256: { before: null, after: null, unchanged: null },
    environment: {
      nodeVersion: process.version,
      npmVersion: npmVersion(),
      newmanVersion: null,
    },
    coverage: null,
    requestCounts: null,
    requests: [],
    failedScenarios: [],
    skippedScenarios: [],
    blockedScenarios: [],
    unexecutedScenarios: [],
    replica: {
      identityVerified: false,
      database: null,
      replicaSet: null,
      host: null,
      port: null,
      applicationConnectionVerified: false,
    },
    networkIsolation: {
      loopbackOnly: true,
      redirectsDisabled: true,
      cookiesDisabled: true,
      providerCredentialsDisabled: true,
      blockedExternalConnections: 0,
      guardsRestored: false,
    },
    cleanup: {
      httpListenerClosed: false,
      probeClosed: false,
      mongooseDisconnected: false,
      ownedMongoExited: false,
      ownedDirectoryRemoved: false,
      networkGuardsRestored: false,
      processSpawnRestored: false,
      temporaryDirectoryHookRestored: false,
    },
    failureCode: null,
  }
}

function assertSanitizedEvidence(report) {
  const serialized = JSON.stringify(report)
  need(!/Bearer\s+[A-Za-z0-9._~+/-]{12,}/i.test(serialized),
    'Evidence report contains a bearer credential')
  need(!/mongodb(?:\+srv)?:\/\/[^"\\\s]+/i.test(serialized),
    'Evidence report contains a database connection URI')
  need(!/"(?:password|token|cookie|secret|authorization)"\s*:\s*"(?!\[redacted\])/i.test(serialized),
    'Evidence report contains a credential-shaped field')
}

async function persistEvidence(path, report) {
  assertSanitizedEvidence(report)
  const temporary = path + '.tmp'
  await filesystem.writeFile(temporary, JSON.stringify(report, null, 2) + '\n', 'utf8')
  await filesystem.rename(temporary, path)
}

async function createEvidence(input) {
  const requestedRoot = await externalEvidenceDirectory(input)
  await filesystem.mkdir(requestedRoot, { recursive: true })
  const evidenceRoot = await filesystem.realpath(requestedRoot)
  await externalEvidenceDirectory(evidenceRoot)
  const runId = new Date().toISOString().replace(/[:.]/g, '-') + '-' +
    randomBytes(6).toString('hex')
  const runDirectory = join(evidenceRoot, 's2-day5-' + runId)
  await filesystem.mkdir(runDirectory)
  const reportPath = join(runDirectory, 'execution-report.json')
  const report = emptyExecutionReport(runId)
  await persistEvidence(reportPath, report)
  return { report, reportPath, startedAt: performance.now() }
}

function externalRunner(path) {
  const external = require('node:fs').realpathSync(path)
  need(!external.startsWith(root + '\\') && external !== root,
    'Runner dependencies must be outside the repository')
  const packageDir = require('node:fs').realpathSync(join(external, 'node_modules', 'newman'))
  const manifest = JSON.parse(require('node:fs').readFileSync(join(packageDir, 'package.json'), 'utf8'))
  need(manifest.name === 'newman' && manifest.version === runnerVersion,
    'Expected externally supplied Newman ' + runnerVersion + '; do not install it here')
  const entry = require('node:fs').realpathSync(require.resolve(packageDir))
  need(entry.startsWith(packageDir + '\\'), 'Unexpected Newman entry point')
  const newman = require(entry)
  need(typeof newman.run === 'function', 'Newman programmatic API unavailable')
  return { newman, version: manifest.version }
}

function installNetworkIsolation() {
  const originalListen = net.Server.prototype.listen
  const originalConnect = net.Socket.prototype.connect
  const originalLookup = dns.lookup
  const originalFetch = globalThis.fetch
  const originalDgram = dgram.createSocket
  const allowedPorts = new Set()
  const active = new Set()
  let denied = 0
  const deny = () => {
    denied += 1
    throw new Error('S2 isolated runner blocked an unapproved network operation')
  }
  net.Server.prototype.listen = function (...args) {
    const first = args[0]
    const options = typeof first === 'object' && first !== null
      ? first
      : { port: first, host: args[1] }
    if (options.host !== loopback || Number(options.port) !== 0) return deny()
    this.once('listening', () => {
      const address = this.address()
      if (!address || address.address !== loopback) return deny()
      allowedPorts.add(address.port)
      active.add(this)
    })
    this.once('close', () => active.delete(this))
    return Reflect.apply(originalListen, this, args)
  }
  net.Socket.prototype.connect = function (...args) {
    const first = Array.isArray(args[0]) ? args[0][0] : args[0]
    const destination = typeof first === 'object' && first !== null
      ? first
      : { port: first, host: args[1] }
    if (destination.path || destination.host !== loopback ||
        !allowedPorts.has(Number(destination.port))) return deny()
    return Reflect.apply(originalConnect, this, args)
  }
  dns.lookup = function (host, ...args) {
    if (host !== loopback && host !== 'localhost') return deny()
    return Reflect.apply(originalLookup, this, [host, ...args])
  }
  globalThis.fetch = async () => deny()
  dgram.createSocket = () => deny()
  return {
    allowedPorts,
    denied: () => denied,
    active: () => active.size,
    restored: () => net.Server.prototype.listen === originalListen &&
      net.Socket.prototype.connect === originalConnect && dns.lookup === originalLookup &&
      globalThis.fetch === originalFetch && dgram.createSocket === originalDgram,
    restore() {
      net.Server.prototype.listen = originalListen
      net.Socket.prototype.connect = originalConnect
      dns.lookup = originalLookup
      globalThis.fetch = originalFetch
      dgram.createSocket = originalDgram
    },
  }
}

function resetEnvironment() {
  const sensitive = /^(?:dotenv_config_.*|dotenv_path|mongodb_uri|jwt_secret|site|portal|openai_.*|razorpay_.*|cloudinary_.*|http_proxy|https_proxy|all_proxy|no_proxy|npm_config_.*proxy|global_agent_.*|node_use_env_proxy)$/i
  for (const key of Object.keys(process.env))
    if (sensitive.test(key)) delete process.env[key]
  Object.assign(process.env, {
    DOTENV_CONFIG_PATH: devNull,
    DOTENV_PATH: devNull,
    NODE_ENV: 'test',
    MONGODB_URI: '',
    JWT_SECRET: randomBytes(32).toString('hex'),
    SITE: 'http://127.0.0.1:3000',
    PORTAL: 'http://127.0.0.1:5173',
    OPENAI_API_KEY: '',
    RAZORPAY_KEY_ID: '',
    RAZORPAY_KEY_SECRET: '',
    RAZORPAY_WEBHOOK_SECRET: '',
    CLOUDINARY_URL: '',
  })
}

function shiftDate(value, offset) {
  const date = new Date(value + 'T00:00:00.000Z')
  date.setUTCDate(date.getUTCDate() + offset)
  return date.toISOString().slice(0, 10)
}

async function writeFingerprint() {
  const collections = await mongoose.connection.db.listCollections({}, { nameOnly: true }).toArray()
  const snapshot = []
  for (const { name } of collections.map(({ name }) => ({ name })).sort((a, b) => a.name.localeCompare(b.name))) {
    if (name.startsWith('system.')) continue
    const records = await mongoose.connection.db.collection(name).find({}).sort({ _id: 1 }).toArray()
    snapshot.push([name, records])
  }
  return hash(JSON.stringify(snapshot))
}

async function createActor(User, Login, role, name, sequence) {
  const user = await User.create({
    name,
    role,
    email: role + '-' + sequence + '@s2-day5.invalid',
    passwordHash: 'isolated-test-only',
    ...(role === 'student' ? { code: 'S2-' + sequence, phone: 'synthetic-only' } : {}),
  })
  const login = await Login.create({
    userId: user.id,
    tokenHash: randomBytes(32).toString('hex'),
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  })
  const token = jwt.sign({ sub: user.id, sid: login.id }, process.env.JWT_SECRET, {
    algorithm: 'HS256',
    expiresIn: '15m',
  })
  return { user, token }
}

async function createFixture(models, today) {
  const [admin, teacher, classTeacher, otherTeacher, student, peerStudent, otherStudent] =
    await Promise.all([
      createActor(models.User, models.Login, 'admin', 'Synthetic Admin', 'admin'),
      createActor(models.User, models.Login, 'teacher', 'Synthetic Subject Teacher', 'teacher'),
      createActor(models.User, models.Login, 'teacher', 'Synthetic Class Teacher', 'classTeacher'),
      createActor(models.User, models.Login, 'teacher', 'Synthetic Other Teacher', 'otherTeacher'),
      createActor(models.User, models.Login, 'student', 'Synthetic Student One', 'student'),
      createActor(models.User, models.Login, 'student', 'Synthetic Student Two', 'peerStudent'),
      createActor(models.User, models.Login, 'student', 'Synthetic Section B Student', 'otherStudent'),
    ])
  const session = await models.AcademicSession.create({
    name: 'Isolated S2 current session',
    startDate: shiftDate(today, -30),
    endDate: shiftDate(today, 30),
    isCurrent: true,
  })
  const schoolClass = await models.Class.create({ name: 'Synthetic Grade B' })
  const section = await models.Section.create({
    name: 'Synthetic Section B',
    classId: schoolClass.id,
    sessionId: session.id,
    capacity: 20,
    classTeacherId: otherTeacher.user.id,
  })
  const subject = await models.Subject.create({
    classId: schoolClass.id,
    name: 'Synthetic Science',
    code: 'S2SCIENCE',
  })
  await models.Enrollment.create({
    studentId: otherStudent.user.id,
    sessionId: session.id,
    sectionId: section.id,
    rollNo: 'B-01',
  })
  await models.Allocation.create({
    teacherId: otherTeacher.user.id,
    sectionId: section.id,
    subjectId: subject.id,
  })
  return {
    variables: {
      adminToken: admin.token,
      teacherToken: teacher.token,
      classTeacherToken: classTeacher.token,
      otherTeacherToken: otherTeacher.token,
      studentToken: student.token,
      otherStudentToken: otherStudent.token,
      academicSessionId: session.id,
      otherSectionId: section.id,
      otherSubjectId: subject.id,
      studentId: student.user.id,
      peerStudentId: peerStudent.user.id,
      outsiderStudentId: otherStudent.user.id,
      teacherId: teacher.user.id,
      classTeacherId: classTeacher.user.id,
      otherTeacherId: otherTeacher.user.id,
      fixtureDate: today,
      sessionStartDate: shiftDate(today, -1),
      sessionEndDate: shiftDate(today, 30),
      dueDate: shiftDate(today, 1),
    },
  }
}

async function runIsolated(collection, plan, args, evidenceContext) {
  const { report, reportPath } = evidenceContext
  const persist = () => persistEvidence(reportPath, report)
  for (const flag of ['--approve-runtime', '--allow-writes', '--allow-archives', '--allow-exam-publish'])
    need(args.has(flag), 'Missing execution approval ' + flag)
  const { newman, version } = externalRunner(args.get('--runner-root'))
  report.environment.newmanVersion = version
  report.outcome = 'running'
  await persist()
  resetEnvironment()
  const isolation = installNetworkIsolation()
  const originals = { spawn: childProcess.spawn, mkdtemp: filesystem.mkdtemp }
  const owned = { directory: null, process: null, cleanup: null }
  let target
  let probe
  let activeDispatch
  const items = collection.item.flatMap((folder) =>
    folder.item.map((item) => ({ folder: folder.name, item })))
  const blockAfter = (index, failedId) => {
    for (const request of report.requests.slice(index + 1)) {
      request.outcome = 'blocked'
      request.blockedBy = failedId
      report.blockedScenarios.push({ id: request.id, blockedBy: failedId })
    }
  }
  let currentRequestIndex = -1
  try {
    syncBuiltinESMExports()
    childProcess.spawn = (executable, argv, options) => {
      need(!owned.process && basename(executable).toLowerCase().replace(/\.exe$/, '') === 'mongod',
        'Only the disposable local mongod process is permitted')
      const dbPath = argv[argv.indexOf('--dbpath') + 1]
      need(dbPath === owned.directory && argv.includes('--bind_ip') &&
        argv[argv.indexOf('--bind_ip') + 1] === loopback &&
        argv.includes('--replSet') && argv[argv.indexOf('--replSet') + 1] === 'test',
      'Unexpected replica process configuration')
      owned.process = Reflect.apply(originals.spawn, childProcess, [executable, argv, options])
      return owned.process
    }
    filesystem.mkdtemp = async (prefix) => {
      need(prefix === join(tmpdir(), 'schoolhub-test-') && !owned.directory,
        'Unexpected disposable database directory')
      owned.directory = await Reflect.apply(originals.mkdtemp, filesystem, [prefix])
      return owned.directory
    }
    syncBuiltinESMExports()

    const { startReplica } = await import('../../test/replica.js')
    const replicaTest = {
      after(hook) { owned.cleanup = hook },
      skip(reason) { throw new Error(reason) },
    }
    const uri = await startReplica(replicaTest)
    need(uri && owned.process?.pid && owned.directory, 'Disposable replica did not start')
    const port = Number(new URL(uri).port)
    need(Number.isInteger(port) && isolation.allowedPorts.has(port), 'Replica port is not owned loopback')
    report.replica.database = 'schoolhub_test'
    report.replica.replicaSet = 'test'
    report.replica.host = loopback
    report.replica.port = port
    await persist()
    probe = new mongoose.mongo.MongoClient(uri, { serverSelectionTimeoutMS: 8000 })
    try {
      await probe.connect()
      const db = probe.db('schoolhub_test')
      const hello = await db.admin().command({ hello: 1 })
      const status = await db.admin().command({ serverStatus: 1 })
      need(Number(status.pid) === owned.process.pid && hello.setName === 'test' &&
        hello.isWritablePrimary && same(hello.hosts, [loopback + ':' + port]),
      'Replica process/database ownership could not be verified')
      need((await db.listCollections({}, { nameOnly: true }).toArray()).length === 0,
        'Disposable database was not empty before fixture creation')
      report.replica.identityVerified = true
    } finally {
      await probe.close()
      report.cleanup.probeClosed = true
    }

    process.env.MONGODB_URI = uri
    const [{ app }, { connect }, models, { today }] = await Promise.all([
      import('../../src/app.js'),
      import('../../src/config/database.js'),
      import('../../src/models/index.js'),
      import('../../src/utils/date.util.js'),
    ])
    need(mongoose.connection.readyState === 0, 'Unexpected pre-existing Mongoose connection')
    await connect()
    need(mongoose.connection.name === 'schoolhub_test' && mongoose.connection.host === loopback &&
      mongoose.connection.port === port, 'Application connected outside its disposable database')
    report.replica.applicationConnectionVerified = true
    const fixture = await createFixture(models, today())
    const variables = new Map(collection.variable.map(({ key, value }) => [key, value]))
    for (const [key, value] of Object.entries(fixture.variables)) variables.set(key, String(value))
    variables.set('executionMode', 'isolated-local')
    variables.set('approveWrites', 'yes')
    variables.set('approveArchives', 'yes')
    variables.set('approveExamPublish', 'yes')
    variables.set('baseUrl', 'http://' + loopback + ':' + '0' + '/api/v1')
    target = createServer((request, response) => {
      if (!activeDispatch || activeDispatch.received ||
          request.method !== activeDispatch.method ||
          request.url !== activeDispatch.path ||
          request.headers.authorization !== activeDispatch.authorization ||
          request.headers.cookie || request.headers.origin) {
        response.writeHead(503).end()
        return
      }
      activeDispatch.received = true
      app(request, response)
    })
    target.listen(0, loopback)
    await once(target, 'listening')
    const address = target.address()
    need(address.address === loopback && isolation.allowedPorts.has(address.port),
      'HTTP listener is not owned loopback')
    report.networkIsolation.applicationPort = address.port
    variables.set('baseUrl', 'http://' + loopback + ':' + address.port + '/api/v1')

    for (const [index, { folder, item }] of items.entries()) {
      currentRequestIndex = index
      const entry = report.requests[index]
      const planned = plan.requests[index]
      entry.outcome = 'running'
      entry.startedAt = new Date().toISOString()
      await persist()
      try {
        const requestUrl = item.request.url.replace(/\{\{(\w+)\}\}/g, (_match, key) => {
          need(variables.has(key) && variables.get(key) !== '', 'Missing execution value ' + key)
          return variables.get(key)
        })
        const parsedUrl = new URL(requestUrl)
        need(parsedUrl.protocol === 'http:' && parsedUrl.hostname === loopback &&
          Number(parsedUrl.port) === address.port && parsedUrl.pathname.startsWith('/api/v1/'),
        'Request is not addressed to the owned loopback server')
        const bearer = item.request.auth?.bearer?.[0]?.value
        const authorization = bearer
          ? 'Bearer ' + bearer.replace(/\{\{(\w+)\}\}/g, (_match, key) =>
            String(variables.get(key) ?? ''))
          : undefined
        activeDispatch = {
          method: item.request.method,
          path: parsedUrl.pathname + parsedUrl.search,
          authorization,
          received: false,
        }
        const before = expectedStatus(item) >= 400 ? await writeFingerprint() : undefined
        if (before) entry.persistence.negativeNoMutation = {
          beforeSha256: before,
          afterSha256: null,
          unchanged: null,
        }
        const executable = structuredClone(collection)
        executable.variable = executable.variable.map((variable) => ({
          ...variable,
          value: variables.get(variable.key) ?? variable.value,
        }))
        executable.event = executable.event.map((event) => ({
          ...event,
          script: {
            ...event.script,
            exec: event.script.exec.filter((line) => !line.includes('pm.execution.setNextRequest(null)')),
          },
        }))
        executable.item = [{ name: folder, item: [item] }]
        const responseState = {}
        const summary = await new Promise((resolve, reject) => {
          const run = newman.run({
            collection: executable,
            reporters: [],
            ignoreRedirects: true,
            insecureFileRead: false,
            workingDir: root,
            iterationCount: 1,
            timeoutRequest: 10000,
            timeoutScript: 5000,
            timeout: 22000,
          }, (error, result) => error ? reject(error) : resolve(result))
          run.on('request', (_error, event) => {
            entry.requestReceived = true
            entry.actualStatus = event?.response?.code ?? null
            responseState.status = event?.response?.code
            responseState.body = event?.response?.stream?.toString('utf8')
          })
          run.on('assertion', (error, event) => {
            entry.assertions.push({
              label: safeAssertionLabel(event?.assertion),
              outcome: error ? 'failed' : 'passed',
            })
          })
        })
        activeDispatch = undefined
        if (!entry.requestReceived && summary.run.stats.requests.skipped)
          entry.outcome = 'skipped'
        need(summary.run.stats.requests.total === 1 && responseState.status === expectedStatus(item),
          'Unexpected response or request dispatch result')
        need(entry.assertions.length === summary.run.stats.assertions.total,
          'Sanitized assertion evidence count differs from Newman')
        need(summary.run.stats.assertions.failed === 0 && summary.run.failures.length === 0,
          'Postman assertion failed')
        if (entry.persistence.negativeNoMutation) {
          const after = await writeFingerprint()
          entry.persistence.negativeNoMutation.afterSha256 = after
          entry.persistence.negativeNoMutation.unchanged =
            entry.persistence.negativeNoMutation.beforeSha256 === after
          need(entry.persistence.negativeNoMutation.unchanged,
            'Negative request changed persistent records')
        }
        entry.persistence.writeResponseVerified = planned.policy === 'write'
        for (const previous of report.requests.slice(0, index)) {
          if (previous.persistence.verifiedByRequestIds.includes(entry.id))
            previous.persistence.readBackOutcomes.push({ requestId: entry.id, outcome: 'passed' })
        }
        const capture = item.event.find(({ listen }) => listen === 'test')?.script.exec.join('\n')
          .match(/pm\.collectionVariables\.set\("(\w+)",\s*record\._id\)/)?.[1]
        if (capture) {
          const payload = JSON.parse(responseState.body).data
          const record = Array.isArray(payload) ? payload[0] : payload
          need(record && /^[a-f0-9]{24}$/.test(String(record._id)), 'Invalid captured record ID')
          variables.set(capture, String(record._id))
        }
        entry.outcome = 'passed'
        entry.endedAt = new Date().toISOString()
        refreshRequestCounts(report)
        await persist()
      } catch (error) {
        activeDispatch = undefined
        entry.outcome = entry.outcome === 'skipped' ? 'skipped' : 'failed'
        entry.failureCode = safeFailure(error)
        entry.endedAt = new Date().toISOString()
        if (entry.outcome === 'failed')
          report.failedScenarios.push({ id: entry.id, failureCode: entry.failureCode })
        else
          report.skippedScenarios.push({ id: entry.id, reasonCode: entry.failureCode })
        blockAfter(index, entry.id)
        refreshRequestCounts(report)
        await persist()
        throw error
      }
    }
    need(report.requestCounts.dispatched === plan.inventory.requests,
      'Not all planned requests were dispatched')
  } catch (error) {
    report.failureCode = safeFailure(error)
    if (currentRequestIndex < 0) {
      report.unexecutedScenarios = report.requests.map(({ id }) => ({
        id,
        reasonCode: report.environment.newmanVersion ? 'execution-setup-failed' : 'runner-unavailable',
      }))
    }
    refreshRequestCounts(report)
    await persist()
    throw error
  } finally {
    try {
      if (target?.listening) {
        target.closeAllConnections()
        await new Promise((resolve, reject) => target.close((error) => error ? reject(error) : resolve()))
      }
      report.cleanup.httpListenerClosed = !target || (!target.listening && target.address() === null)
    } finally {
      try {
        await mongoose.disconnect()
        report.cleanup.mongooseDisconnected = mongoose.connection.readyState === 0
      } finally {
        try {
          if (owned.cleanup) await owned.cleanup()
          report.cleanup.ownedMongoExited = !owned.process || owned.process.exitCode !== null || owned.process.signalCode !== null
          if (owned.directory) {
            try {
              await filesystem.access(owned.directory)
              report.cleanup.ownedDirectoryRemoved = false
            } catch (error) {
              if (error.code !== 'ENOENT') throw error
              report.cleanup.ownedDirectoryRemoved = true
            }
          }
          report.networkIsolation.blockedExternalConnections = isolation.denied()
          if (!owned.directory) report.cleanup.ownedDirectoryRemoved = true
        } finally {
          isolation.restore()
          childProcess.spawn = originals.spawn
          filesystem.mkdtemp = originals.mkdtemp
          syncBuiltinESMExports()
          report.networkIsolation.guardsRestored = isolation.restored()
          report.cleanup.networkGuardsRestored = report.networkIsolation.guardsRestored
          report.cleanup.processSpawnRestored = childProcess.spawn === originals.spawn
          report.cleanup.temporaryDirectoryHookRestored = filesystem.mkdtemp === originals.mkdtemp
          delete process.env.MONGODB_URI
          delete process.env.JWT_SECRET
        }
      }
    }
  }
  if (!probe) report.cleanup.probeClosed = true
  refreshRequestCounts(report)
  need(Object.values(report.cleanup).every(Boolean), 'Owned resource cleanup did not complete')
  need(report.networkIsolation.blockedExternalConnections === 0,
    'An external network attempt was blocked')
  return report
}

async function finalizeEvidence(context, succeeded, error) {
  const { report, reportPath, startedAt } = context
  let finalizationFailure
  try {
    report.candidateAfter = repositoryState()
    const frontendRepository = await filesystem.realpath(frontendRoot)
    report.frontendRepositoryAfter = {
      root: frontendRepository,
      branch: gitAt(frontendRepository, 'branch', '--show-current'),
      head: gitAt(frontendRepository, 'rev-parse', 'HEAD'),
      tree: gitAt(frontendRepository, 'rev-parse', 'HEAD^{tree}'),
      worktree: trackedState(frontendRepository),
    }
    report.artifactSha256.after = await artifactFingerprints()
    if (report.artifactSha256.before) {
      report.artifactSha256.unchanged = Object.keys(report.artifactSha256.before)
        .every((path) => report.artifactSha256.before[path] === report.artifactSha256.after[path])
      if (!report.artifactSha256.unchanged) {
        succeeded = false
        report.failureCode = report.failureCode ?? 'delivery-artifact-changed-during-execution'
      }
    }
  } catch (finalizationError) {
    finalizationFailure = safeFailure(finalizationError)
    succeeded = false
  }
  report.failureCode = report.failureCode ?? (error ? safeFailure(error) : finalizationFailure ?? null)
  report.unexecutedScenarios = report.requests
    .filter(({ outcome }) => outcome === 'unexecuted')
    .map(({ id }) => ({ id, reasonCode: report.failureCode ?? 'not-started' }))
  refreshRequestCounts(report)
  report.endedAt = new Date().toISOString()
  report.durationMs = Math.max(0, Math.round(performance.now() - startedAt))
  report.exitStatus = succeeded ? 0 : 1
  report.outcome = succeeded ? 'PASS' : 'FAIL'
  await persistEvidence(reportPath, report)
  return report
}

async function main() {
  const args = argumentsFor(process.argv.slice(2))
  const evidenceContext = args.has('--execute')
    ? await createEvidence(args.get('--evidence-dir'))
    : null
  try {
    const collection = JSON.parse(await filesystem.readFile(join(root, collectionPath), 'utf8'))
    const plan = JSON.parse(await filesystem.readFile(join(root, planPath), 'utf8'))
    if (evidenceContext) {
      evidenceContext.report.requests = requestEvidence(plan, collection)
      refreshRequestCounts(evidenceContext.report)
      await persistEvidence(evidenceContext.reportPath, evidenceContext.report)
    }
    const evidence = await sourceEvidence(plan, collection, {
      allowPreparationChanges: args.has('--plan'),
    })
    if (evidenceContext) {
      evidenceContext.report.candidateBefore = evidence.state
      evidenceContext.report.frontendRepositoryBefore = evidence.frontend
      evidenceContext.report.artifactSha256.before = evidence.artifacts
      evidenceContext.report.coverage = {
        totalDistinctOperations: evidence.operations,
        s2OwnedOperations: evidence.s2OwnedOperations,
        crossModuleOperations: evidence.crossModuleOperations,
      }
      await persistEvidence(evidenceContext.reportPath, evidenceContext.report)
    }
    if (args.has('--plan')) {
      console.log(JSON.stringify({
        candidate: {
          ...evidence.state,
          expectedBaseline: baseline,
          baseHead,
          committed: evidence.committed,
          frontendRepository: evidence.frontend,
        },
        artifacts: evidence.artifacts,
        collection: {
          canonicalSha256: plan.collectionSha256,
          requests: plan.inventory.requests,
          positive: evidence.positive,
          negative: evidence.negative,
          distinctOperations: evidence.operations,
          s2OwnedOperations: evidence.s2OwnedOperations,
          crossModuleOperations: evidence.crossModuleOperations,
          compiledScripts: evidence.scripts,
        },
        execution: plan.execution,
        evidenceRetention: plan.evidenceRetention,
        exporterCompatibility: plan.exporterCompatibility,
        reviewGates: plan.reviewGates,
      }, null, 2))
      return
    }
    if (args.has('--check-runner')) {
      const { version } = externalRunner(args.get('--runner-root'))
      console.log(JSON.stringify({ runner: 'newman', version, installedByThisCommand: false,
        staticValidation: 'passed', runtimeStarted: false }, null, 2))
      return
    }
    await runIsolated(collection, plan, args, evidenceContext)
    const report = await finalizeEvidence(evidenceContext, true)
    console.log(JSON.stringify({
      outcome: report.outcome,
      requestCounts: report.requestCounts,
      exitStatus: report.exitStatus,
      evidenceReport: evidenceContext.reportPath,
    }, null, 2))
    if (report.exitStatus !== 0) process.exitCode = 1
  } catch (error) {
    if (evidenceContext) {
      const report = await finalizeEvidence(evidenceContext, false, error)
      console.error(JSON.stringify({
        failure: report.failureCode,
        outcome: report.outcome,
        exitStatus: report.exitStatus,
        evidenceReport: evidenceContext.reportPath,
      }))
    } else {
      console.error(JSON.stringify({ failure: error.message }))
    }
    process.exitCode = 1
  }
}

main().catch((error) => {
  console.error(JSON.stringify({ failure: safeFailure(error) }))
  process.exitCode = 1
})
