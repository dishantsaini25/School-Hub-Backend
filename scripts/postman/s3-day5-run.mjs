import { execFileSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { readFileSync, realpathSync } from 'node:fs'
import { lstat, rm } from 'node:fs/promises'
import { createRequire, syncBuiltinESMExports } from 'node:module'
import { Socket } from 'node:net'
import { devNull, tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const collectionPath = 'docs/postman/s3-day5.postman_collection.json'
const collectionFile = join(root, collectionPath)
const planFile = join(root, 'scripts/postman/s3-day5-plan.json')
const allowedFiles = [collectionPath, 'scripts/postman/s3-day5-plan.json', 'scripts/postman/s3-day5-run.mjs']
const runnerVersion = '6.2.2'
const flags = ['allow-writes', 'allow-archive', 'allow-fanout', 'allow-exam-publish', 'mock-ai']
const actorRoles = { teacher: 'teacher', teacher2: 'teacher', student: 'student', parent: 'parent', admin: 'admin' }
const policyQuote = 'The synthetic library lending desk opens on Mondays.'
const variablesIn = (value) => [...value.matchAll(/\{\{(\w+)\}\}/g)].map((match) => match[1])
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const secret = () => randomBytes(24).toString('hex')
const require = createRequire(import.meta.url)

class HarnessError extends Error {}
function need(condition, message) {
  if (!condition) throw new HarnessError(message)
}
function safeError(error) {
  return error instanceof HarnessError ? error.message : 'Unexpected internal error (details withheld)'
}
function options(args) {
  const parsed = {}
  for (let i = 0; i < args.length; i += 1) {
    const flag = args[i].slice(2)
    need(args[i].startsWith('--') && !Object.hasOwn(parsed, flag), 'Invalid or repeated option')
    if (['profile', 'runner-root'].includes(flag)) {
      need(args[i + 1] && !args[i + 1].startsWith('--'), 'Missing option value')
      parsed[flag] = args[++i]
    } else {
      need(['plan', 'check-runner', ...flags].includes(flag), 'Unknown option')
      parsed[flag] = true
    }
  }
  need([parsed.plan, parsed['check-runner'], parsed.profile].filter(Boolean).length === 1, 'Select --plan, --check-runner, or --profile')
  need(!parsed.profile || ['core', 'full'].includes(parsed.profile), 'Invalid profile')
  need(parsed.plan || parsed['runner-root'], 'Supply --runner-root')
  need(parsed.profile || flags.every((flag) => !parsed[flag]), 'Profile flags require --profile')
  return parsed
}
const git = (...args) => execFileSync('git', ['--no-optional-locks', ...args], { cwd: root, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }).trimEnd()
function candidate() {
  const branch = git('branch', '--show-current')
  const [commit, tree] = git('rev-parse', 'HEAD', 'HEAD^{tree}').split(/\r?\n/)
  const entries = git('status', '--porcelain=v1', '--untracked-files=all').split(/\r?\n/).filter(Boolean)
  need(branch === 'feature/s3-d05-backend-integration-proof', 'Unexpected candidate branch')
  need(entries.every((entry) => ['??', ' A', 'A ', 'AM', ' M', 'M ', 'MM'].includes(entry.slice(0, 2)) && allowedFiles.includes(entry.slice(3))),
    'Unexpected working-tree change')
  return { branch, commit, tree, changedFiles: entries.map((line) => line.slice(3)) }
}

function readPlan() {
  const bytes = readFileSync(collectionFile)
  const collection = JSON.parse(bytes)
  const plan = JSON.parse(readFileSync(planFile))
  const sha256 = hash(bytes)
  need(sha256 === plan.collectionSha256, 'Unexpected collection SHA-256')
  need(plan.runner.package === 'newman' && plan.runner.version === runnerVersion, 'Unexpected runner pin')
  const folders = new Map()
  const items = new Map()
  for (const folder of collection.item) {
    for (const item of folder.item) {
      need(!items.has(item.name), 'Duplicate collection item name')
      items.set(item.name, item)
      folders.set(item.name, folder)
    }
  }
  need(collection.item.length === 12 && items.size === 82 && plan.requests.length === items.size, 'Unexpected collection inventory')
  const available = new Set([
    ...collection.variable.filter(({ value }) => value).map(({ key }) => key),
    'classId', 'sectionId', 'subjectId', 'examId', 'fixtureDate', 'dueDate', 'leaveFrom', 'leaveTo',
    'clientMsgId', 'replyClientMsgId',
    ...Object.keys(actorRoles).flatMap((actor) => [actor + 'Email', actor + 'Password']),
  ])
  const ids = new Map()
  const names = new Set()
  const producers = new Map()
  let core = 0
  const s3Routes = new Set()
  for (const entry of plan.requests) {
    const item = items.get(entry.name)
    need(item && !ids.has(entry.id) && !names.has(entry.name), 'Unknown or duplicate planned identity')
    need(/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.id), 'Invalid stable identity')
    const script = item.event.find(({ listen }) => listen === 'test').script.exec.join('\n')
    const [actorToken] = variablesIn(item.request.auth.bearer?.[0]?.value || '')
    const login = item.request.url.endsWith('/auth/login')
    const actor = actorToken ? actorToken.slice(0, -5) : login ? item.name.split(' ').at(-1) : null
    const status = Number(script.match(/to\.have\.status\((\d{3})\)/)?.[1])
    const captures = [...script.matchAll(/pm\.collectionVariables\.set\("(\w+)"/g)].map((match) => match[1])
    const prerequest = item.event.find(({ listen }) => listen === 'prerequest')?.script.exec.join('\n') || ''
    const guards = JSON.parse(prerequest.match(/for \(const key of (\[[^\n]+?\])/u)?.[1] || '[]')
    const required = [...new Set([...guards, ...variablesIn(item.request.url + (item.request.body?.raw || '')),
      ...(entry.id === 'list-pending-class-teacher-leaves' ? ['leaveId'] : [])])]
    const provider = item.name.includes('MOCK PROVIDER') ? 'mocked' : 'none'
    const approvals = [
      ...(entry.method === 'GET' ? [] : ['allow-writes']),
      ...(entry.method === 'DELETE' ? ['allow-archive'] : []),
      ...(entry.route.endsWith('/publish') ? ['allow-exam-publish'] : []),
      ...(entry.route === '/admin/announcements' && status === 201 ? ['allow-fanout'] : []),
      ...(provider === 'mocked' ? ['mock-ai'] : []),
    ]
    need(entry.method === item.request.method && entry.route === item.request.url.replace('{{baseUrl}}', '') &&
      entry.actor === actor && entry.auth === (actorToken ?? (login ? 'credentials' : 'anonymous')) &&
      entry.expectedStatus === status && entry.classification === (status < 400 ? 'positive' : 'negative') &&
      same(captures, entry.captures) && same(required, entry.requiredVariables) &&
      entry.provider === provider && same(approvals, entry.approvals) &&
      Array.isArray(entry.providerCalls) && entry.providerCalls.length === 2 &&
      entry.providerCalls.every((count) => Number.isSafeInteger(count) && count >= 0) &&
      Array.isArray(entry.persistence) && entry.persistence.every((proof) => proofNames.has(proof)),
    'Collection request metadata differs from plan')
    const profile = folders.get(entry.name).name === 'Knowledge management' ? 'knowledge' : 'core'
    need(profile === entry.profile && item.protocolProfileBehavior.disableCookies === true &&
      item.protocolProfileBehavior.followRedirects === false && !entry.route.includes('/payments'), 'Unexpected profile or request policy')
    need(new Set(entry.after).size === entry.after.length && entry.after.every((id) => ids.has(id) &&
      (entry.profile !== 'core' || ids.get(id).profile === 'core')), 'Dependency is missing, forward, cyclic, or outside core')
    for (const key of required) {
      need(available.has(key) && (!producers.has(key) || entry.after.includes(producers.get(key))),
        'Missing variable producer dependency')
    }
    for (const key of captures) {
      need(!available.has(key) && collection.variable.some((variable) => variable.key === key), 'Duplicate or unknown capture')
      available.add(key)
      producers.set(key, entry.id)
    }
    ids.set(entry.id, entry)
    names.add(entry.name)
    if (profile === 'core') core += 1
    if (entry.name.startsWith('S3 |')) s3Routes.add(entry.method + ' ' + entry.route.split('?')[0].replace(/\{\{\w+\}\}/g, ':id'))
  }
  need(core === 70 && s3Routes.size === 36 && plan.profiles.core.requests === core && plan.profiles.full.requests === 82,
    'Profile or S3 operation inventory differs')
  return { plan, collection, items, folders, sha256 }
}

function inside(parent, child) {
  const path = relative(parent, child)
  return path === '' || (!isAbsolute(path) && path !== '..' && !path.startsWith('..\\') && !path.startsWith('../'))
}
function loadRunner(path) {
  const external = realpathSync(path)
  need(!inside(realpathSync(root), external), 'Runner root must be outside the repository')
  const modules = realpathSync(join(external, 'node_modules'))
  const directory = realpathSync(join(modules, 'newman'))
  need(inside(external, directory) && !inside(realpathSync(root), directory), 'Runner package resolves outside the supplied tooling root')
  const manifest = JSON.parse(readFileSync(join(directory, 'package.json')))
  need(manifest.name === 'newman' && manifest.version === runnerVersion, 'Install the pinned external Newman version')
  const entry = realpathSync(require.resolve(directory))
  need(inside(directory, entry), 'Unexpected runner entry path')
  const newman = require(entry)
  need(typeof newman.run === 'function', 'Newman programmatic API unavailable')
  return { newman, version: manifest.version }
}


function installIsolation() {
  // Do not consult inherited dotenv, database, provider or proxy values.
  const strip = /^(?:dotenv_config_.*|mongodb_uri|jwt_secret|site|portal|openai_.*|razorpay_.*|cloudinary_.*|ai_min_score|(?:http|https|all|no)_proxy|npm_config_.*proxy|global_agent_.*|node_use_env_proxy)$/i
  for (const key of Object.keys(process.env)) if (strip.test(key)) delete process.env[key]
  Object.assign(process.env, {
    DOTENV_PATH: devNull, NODE_ENV: 'test', MONGODB_URI: '', JWT_SECRET: secret(),
    SITE: 'http://127.0.0.1:3000', PORTAL: 'http://127.0.0.1:5173',
    OPENAI_API_KEY: '', RAZORPAY_KEY_ID: '', AI_MIN_SCORE: '0.45',
  })
  const connect = Socket.prototype.connect
  const fetch = globalThis.fetch
  const ports = new Set()
  let denied = 0
  const deny = () => { denied += 1; throw new HarnessError('Network destination denied') }
  Socket.prototype.connect = function (...args) {
    const [first, second] = Array.isArray(args[0]) ? args[0] : args
    const options = typeof first === 'object' && first !== null ? first : { port: first, host: second }
    need(options, 'Network target unavailable')
    if (options.path || options.host !== '127.0.0.1' || !ports.has(Number(options.port))) return deny()
    return Reflect.apply(connect, this, args)
  }
  globalThis.fetch = async () => deny()
  const proof = new Socket()
  let guardProven = false
  try {
    proof.connect({ host: '192.0.2.1', port: 443 })
  } catch (error) {
    guardProven = error instanceof HarnessError && denied === 1
  } finally {
    proof.destroy()
  }
  denied = 0
  need(guardProven, 'Loopback allowlist self-check failed')
  return {
    ports,
    guardProven,
    denied: () => denied,
    restore() {
      Socket.prototype.connect = connect
      globalThis.fetch = fetch
      for (const key of ['MONGODB_URI', 'JWT_SECRET', 'OPENAI_API_KEY', 'RAZORPAY_KEY_ID']) delete process.env[key]
    },
    // The existing replica helper bootstraps a private loopback port before returning it.
    allowReplicaProbe(port) { ports.add(port) },
  }
}

async function listen(handler) {
  const server = createServer(handler)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = server.address().port
  return {
    server, port, base: 'http://127.0.0.1:' + port + '/api/v1',
    async close() {
      const closed = new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
      server.closeAllConnections()
      await closed
      need(!server.listening && server.address() === null, 'HTTP listener still open')
      return true
    },
  }
}

function collectOne(newman, definition, item, values, captureKeys, folder, authorizeDispatch) {
  return new Promise((resolve) => {
    const variable = Object.entries(values).map(([key, value]) => ({ key, value, type: 'string' }))
    const collection = { info: definition.info, event: definition.event, variable,
      item: folder ? [{ ...folder, item: [item] }] : [item] }
    const evidence = {
      assertions: [], transportFailures: 0, scriptFailures: 0, observedStatus: null,
      armConsumedBeforeRequest: false,
    }
    let executionScope
    let changes = {}
    let arm
    const started = performance.now()
    const finish = (fatal, summary) => {
      try {
        if (executionScope) {
          changes = Object.fromEntries(captureKeys.map((key) => [key, executionScope.get(key)]))
          arm = executionScope.get('armRequest')
        }
        if (fatal || !summary || !executionScope) evidence.scriptFailures += 1
        if (summary?.run?.failures?.length && !evidence.assertions.some((result) => result.outcome === 'failed') &&
            !evidence.transportFailures && !evidence.scriptFailures) evidence.scriptFailures += 1
      } catch {
        evidence.scriptFailures += 1
      }
      resolve({ ...evidence, durationMs: Math.round(performance.now() - started), changes, arm })
    }
    try {
      const run = newman.run({
        collection, reporters: [], ignoreRedirects: true, insecureFileRead: false,
        workingDir: root, iterationCount: 1, timeoutRequest: 10000, timeoutScript: 5000, timeout: 22000,
      }, finish)
      run.on('start', (error, event) => {
        // Newman 6.2.2's summary and collection export retain the input list.
        // Runtime applies sandbox mutations to a separate, live VariableScope.
        const scope = event?.run?.state?.collectionVariables
        if (!error && typeof scope?.get === 'function') executionScope = scope
      })
      run.on('beforeRequest', (error) => {
        evidence.armConsumedBeforeRequest = !error && executionScope?.get('armRequest') === ''
        if (evidence.armConsumedBeforeRequest) authorizeDispatch?.()
      })
      run.on('error', () => { evidence.scriptFailures += 1 })
      run.on('request', (error, event) => {
        if (error) evidence.transportFailures += 1
        if (Number.isInteger(event?.response?.code)) evidence.observedStatus = event.response.code
      })
      run.on('exception', () => { evidence.scriptFailures += 1 })
      run.on('assertion', (error, event) => {
        // Deliberately omit runner messages, values, request and response objects.
        evidence.assertions.push({
          index: evidence.assertions.length + 1,
          outcome: event?.skipped ? 'skipped' : error ? 'failed' : 'passed',
        })
      })
    } catch {
      finish(true)
    }
  })
}
const cleanRun = (result) => result.armConsumedBeforeRequest && !result.transportFailures && !result.scriptFailures &&
  result.assertions.length > 0 && result.assertions.every(({ outcome }) => outcome === 'passed')

async function canary(newman, definition, isolation) {
  const name = 'Inert one-shot canary'
  let hits = 0
  let cookieSeen = false
  const requests = []
  const target = await listen((req, res) => {
    hits += 1
    cookieSeen ||= Boolean(req.headers.cookie)
    requests.push(req.headers.authorization)
    if (req.url === '/api/v1/redirect') {
      res.writeHead(307, { Location: '/api/v1/never-follow' }).end()
    } else {
      res.setHeader('Set-Cookie', 'synthetic_canary=yes; Path=/')
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ synthetic: true, capture: 'saved' }))
    }
  })
  isolation.ports.add(target.port)
  const item = {
    name, protocolProfileBehavior: { disableCookies: true, followRedirects: false },
    request: {
      method: 'POST', url: '{{baseUrl}}/probe', auth: {
        type: 'bearer', bearer: [{ key: 'token', value: '{{actorToken}}', type: 'string' }],
      },
    },
    event: [{ listen: 'test', script: { type: 'text/javascript', exec: [
      'pm.test("canary", () => { pm.response.to.have.status(200); pm.expect(pm.response.json().synthetic).to.eql(true); });',
      'pm.collectionVariables.set("capture", pm.response.json().capture);',
    ] } }],
  }
  const run = (entry, more = {}) => collectOne(newman, definition, entry,
    { baseUrl: target.base, actorToken: 'canary-a', armRequest: '', capture: '', syntheticProvider: '', ...more }, ['capture'])
  try {
    const bad = await run(item, { armRequest: 'wrong name' })
    need(hits === 0 && bad.observedStatus === null && bad.assertions.length === 0, 'Wrong arm was not skipped without transport')
    const providerItem = structuredClone(item)
    const providerGuard = definition.item.flatMap(({ item: items }) => items)
      .find(({ name: label }) => label.endsWith('Ingest approved anonymous policy'))
      .event.find(({ listen: stage }) => stage === 'prerequest')
    providerItem.event.unshift(providerGuard)
    await run(providerItem, { armRequest: name })
    need(hits === 0, 'Provider gate attempted transport')
    await run(item, { armRequest: name, baseUrl: 'http://example.invalid/api/v1' })
    need(hits === 0 && isolation.denied() === 0, 'URL guard attempted transport')
    const one = await run(item, { armRequest: name })
    need(hits === 1 && one.observedStatus === 200 && !one.transportFailures &&
      one.assertions.length === 1 && one.assertions[0].outcome === 'passed', 'Armed request did not complete once')
    need(one.armConsumedBeforeRequest && one.arm === '', 'Runner did not expose the consumed arm')
    need(!one.scriptFailures && one.changes.capture === 'saved', 'Runner did not expose the response capture')
    const replay = await run(item, { armRequest: one.arm, capture: one.changes.capture })
    need(hits === 1 && replay.observedStatus === null && replay.assertions.length === 0,
      'Consumed arm could be replayed')
    const other = structuredClone(item)
    other.event[0].script.exec.unshift('pm.test("capture", () => pm.expect(pm.collectionVariables.get("capture")).to.eql("saved"));')
    const two = await run(other, { armRequest: name, actorToken: 'canary-b', capture: one.changes.capture })
    need(hits === 2 && cleanRun(two) && two.assertions.length === 2 && !cookieSeen &&
      same(requests, ['Bearer canary-a', 'Bearer canary-b']), 'Actor or cookie isolation failed')
    const redirected = structuredClone(item)
    redirected.request.url = '{{baseUrl}}/redirect'
    redirected.event[0].script.exec = ['pm.test("redirect", () => pm.response.to.have.status(307));']
    const red = await run(redirected, { armRequest: name })
    need(hits === 3 && red.observedStatus === 307 && cleanRun(red), 'Redirect suppression failed')
    const rejected = structuredClone(item)
    rejected.event[0].script.exec = ['pm.test("expected failure", () => { throw new Error("private-canary-sentinel"); });']
    const { changes: _changes, arm: _arm, ...safe } = await run(rejected, { armRequest: name })
    need(hits === 4 && safe.assertions.some(({ outcome }) => outcome === 'failed') &&
      !JSON.stringify(safe).includes('private-canary-sentinel'), 'Sanitized reporting failed')
    need(isolation.denied() === 0, 'Canary attempted off-target network access')
    return { status: 'passed', guardSkipsWithoutTransport: 4, syntheticRequests: hits }
  } finally {
    await target.close()
    isolation.ports.delete(target.port)
  }
}


async function bootstrapReplica(isolation, owned) {
  const childProcess = require('node:child_process')
  const filesystem = require('node:fs/promises')
  const { spawn } = childProcess
  const { mkdtemp } = filesystem
  childProcess.spawn = (executable, args, options) => {
    const value = (flag) => args[args.indexOf(flag) + 1]
    need(!owned.child && value('--dbpath') === owned.dir && value('--bind_ip') === '127.0.0.1' &&
      value('--replSet') === 'test' && basename(executable).toLowerCase().replace(/\.exe$/, '') === 'mongod',
    'Unexpected replica process')
    owned.port = Number(value('--port'))
    need(Number.isInteger(owned.port) && owned.port > 0 && owned.port <= 65535, 'Invalid disposable replica port')
    isolation.allowReplicaProbe(owned.port)
    owned.child = spawn(executable, args, options)
    return owned.child
  }
  filesystem.mkdtemp = async (prefix) => {
    need(prefix === join(tmpdir(), 'schoolhub-test-') && !owned.dir, 'Unexpected replica temp directory')
    owned.dir = await mkdtemp(prefix)
    return owned.dir
  }
  syncBuiltinESMExports()
  try {
    const { startReplica } = await import('../../test/replica.js')
    const uri = await startReplica({
      after: (hook) => { owned.cleanup = hook },
      skip: () => { throw new HarnessError('Local mongod is required') },
    })
    need(uri === 'mongodb://127.0.0.1:' + owned.port + '/schoolhub_test?replicaSet=test' &&
      owned.child?.pid && owned.dir && owned.cleanup, 'Generated replica identity differs from owned process')
    return uri
  } finally {
    childProcess.spawn = spawn
    filesystem.mkdtemp = mkdtemp
    syncBuiltinESMExports()
  }
}
const childExited = (child) => !child?.pid || child.exitCode !== null || child.signalCode !== null
async function cleanReplica(owned, mongoose) {
  let configuredCleanup = true
  try {
    if (owned.cleanup) await owned.cleanup()
  } catch {
    configuredCleanup = false
  }
  // Recover cleanup only for handles captured from this invocation of startReplica.
  if (!owned.cleanup || !configuredCleanup) {
    try { await mongoose?.disconnect() } catch { configuredCleanup = false }
    if (!childExited(owned.child)) {
      const exited = once(owned.child, 'close')
      owned.child.kill()
      await exited
    }
    if (owned.dir) {
      need(dirname(owned.dir) === dirname(join(tmpdir(), 'marker')) &&
        basename(owned.dir).startsWith('schoolhub-test-'), 'Unrecognized cleanup directory')
      await rm(owned.dir, { recursive: true, force: true, maxRetries: 5 })
    }
  }
  let ownedTempRemoved = !owned.dir
  if (owned.dir) {
    try {
      await lstat(owned.dir)
    } catch (error) {
      ownedTempRemoved = error.code === 'ENOENT'
    }
  }
  return {
    configuredCleanup,
    mongooseDisconnected: !mongoose || mongoose.connection.readyState === 0,
    ownedMongoExited: childExited(owned.child),
    ownedTempRemoved,
  }
}

async function fixtures(models, date) {
  const { default: bcrypt } = await import('bcryptjs')
  const users = {}
  const vars = {}
  const tag = secret().slice(0, 12)
  for (const [actor, role] of Object.entries(actorRoles)) {
    const email = actor + '-' + tag + '@fixture.invalid'
    const password = secret()
    users[actor] = (await models.User.create({
      name: 'Synthetic ' + actor, email, role, passwordHash: await bcrypt.hash(password, 12),
      ...(role === 'student' ? { code: 'SYN-' + tag } : {}),
    })).id
    vars[actor + 'Email'] = email
    vars[actor + 'Password'] = password
  }
  const dateAt = (offset) => new Date(Date.parse(date + 'T00:00:00Z') + offset * 86400000).toISOString().slice(0, 10)
  const session = await models.AcademicSession.create({
    name: 'Synthetic ' + tag, startDate: dateAt(-30), endDate: dateAt(60), isCurrent: true,
  })
  const schoolClass = await models.Class.create({ name: 'Synthetic ' + tag })
  const section = await models.Section.create({
    name: 'Synthetic A', sessionId: session.id, classId: schoolClass.id, capacity: 10, classTeacherId: users.teacher,
  })
  const subject = await models.Subject.create({ name: 'Synthetic subject', code: 'SYN', classId: schoolClass.id })
  await models.Enrollment.create({
    studentId: users.student, sectionId: section.id, sessionId: session.id, rollNo: '1',
  })
  const scope = { sectionId: section.id, subjectId: subject.id, teacherId: users.teacher }
  await models.Allocation.create(scope)
  await models.Timetable.create({ ...scope, sessionId: session.id, day: 1, period: 1, room: 'Synthetic room' })
  const exam = await models.Exam.create({
    sectionId: section.id, subjectId: subject.id, name: 'Synthetic exam', date, maxMarks: 100, published: false,
  })
  await models.ParentLink.create({ parentId: users.parent, studentId: users.student, relation: 'guardian' })
  return { users, sessionId: session.id, vars: {
    ...vars, classId: schoolClass.id, sectionId: section.id, subjectId: subject.id, examId: exam.id,
    fixtureDate: date, dueDate: dateAt(7), leaveFrom: dateAt(1), leaveTo: dateAt(1),
    clientMsgId: secret(), replyClientMsgId: secret(),
  } }
}

async function installAI(isolation, mongoose) {
  const { default: OpenAI } = await import('openai')
  const embedding = OpenAI.Embeddings.prototype
  const response = OpenAI.Responses.prototype
  const originalEmbed = embedding.create
  const originalResponse = response.create
  need(typeof originalEmbed === 'function' && typeof originalResponse === 'function' && isolation.guardProven,
    'Reviewed synthetic provider hooks unavailable')
  const calls = [0, 0]
  embedding.create = async (input) => {
    calls[0] += 1
    need(input.dimensions === 512 && input.model === 'text-embedding-3-small' && Array.isArray(input.input) &&
      input.input.length > 0 && input.input.every((value) => typeof value === 'string') &&
      !mongoose.transactionAsyncLocalStorage.getStore(), 'Unexpected synthetic embedding invocation')
    return { data: input.input.map((_, index) => ({ index, embedding: [1, ...Array(511).fill(0)] })).reverse() }
  }
  response.create = async (input) => {
    calls[1] += 1
    const data = JSON.parse(input.input)
    need(input.model === 'gpt-4.1-mini' && input.store === false &&
      data.passages.some((passage) => passage.includes(policyQuote)) &&
      !mongoose.transactionAsyncLocalStorage.getStore(), 'Unexpected synthetic retrieval invocation')
    return { output_text: policyQuote }
  }
  process.env.OPENAI_API_KEY = 'synthetic-key-for-local-stubs'
  return {
    calls,
    restore() {
      embedding.create = originalEmbed
      response.create = originalResponse
      delete process.env.OPENAI_API_KEY
    },
  }
}

const announcement = 'Synthetic library reminder for teachers.'
const gradeAction = 'PATCH /teacher/submissions/:id'
const sendAction = 'POST /chat/conversations/:id/messages'
const readAction = 'PATCH /chat/conversations/:id/read'
const ingestAction = 'POST /admin/knowledge'
const openAction = 'POST /chat/conversations'
const announceAction = 'POST /admin/announcements'

function persistence(models, fixture, v) {
  const { users, sessionId } = fixture
  const { Audit, Notification, Assignment, Submission, Attendance, Mark, Exam, Conversation, Message, Resource, LeaveRequest, Knowledge } = models
  const scope = { sectionId: v.sectionId, subjectId: v.subjectId, teacherId: users.teacher, archived: false }
  const enrollment = { studentId: users.student, sectionId: v.sectionId, sessionId, archived: false }
  const notice = (text, recipient) => Notification.countDocuments({ text, userId: recipient, archived: false })
  const audit = (action, target, actorId) => Audit.countDocuments({ action, target, actorId })
  const work = (id, status) => Assignment.exists({ ...scope, _id: id, status, maxMarks: 100 })
  const assignmentNotice = (title) => 'Assignment graded: Synthetic exercise ' + title
  async function grade(id, assignmentId, score, title) {
    const submission = await Submission.findOne({ _id: id, assignmentId, studentId: users.student, archived: false }).lean()
    if (!submission) return false
    const ungraded = score === undefined
    return (ungraded ? submission.marks === undefined && submission.feedback === undefined :
      submission.marks === score && submission.feedback === 'Synthetic review feedback.') &&
      await audit(gradeAction, id, users.teacher) === Number(!ungraded) &&
      await Audit.countDocuments({ action: gradeAction, target: id }) === Number(!ungraded) &&
      await notice(assignmentNotice(title), users.student) === Number(!ungraded) &&
      await Notification.countDocuments({ text: assignmentNotice(title) }) === Number(!ungraded)
  }
  const attendance = { sectionId: v.sectionId, studentId: users.student, date: v.fixtureDate, markedBy: users.teacher, archived: false }
  const mark = { _id: v.markId, examId: v.examId, studentId: users.student, enteredBy: users.teacher, isAbsent: false, archived: false }
  const leave = { _id: v.leaveId, parentId: users.parent, studentId: users.student, sectionId: v.sectionId, archived: false }
  const message = (clientMsgId, senderId) => ({ conversationId: v.conversationId, senderId, clientMsgId, archived: false })
  async function chatMessage(id, clientKey, sender, recipient) {
    const identity = message(v[clientKey], users[sender])
    return await Message.exists({ ...identity, _id: id }) &&
      await Message.countDocuments(identity) === 1 && await audit(sendAction, id, users[sender]) === 1 &&
      await notice('New chat message', users[recipient]) === 1
  }
  const conversation = (id, otherId) => Conversation.exists({
    _id: id, teacherId: users.teacher, studentId: users.student, otherId, archived: false,
  })
  const policy = async (archived) => {
    const doc = await Knowledge.findById(v.knowledgeId).select('+vectors').lean()
    if (!doc || doc.archived !== archived || doc.audience !== 'parent' || doc.category !== 'notice' ||
        doc.title !== v.policyTitle || String(doc.uploadedBy) !== users.admin ||
        !same(doc.chunks, [v.policyText.trim().replace(/\s+/gu, ' ')])) return false
    return archived ? doc.archiveReason === 'Synthetic policy retired' && doc.vectors.length === 0 :
      doc.vectors.length === 1 && doc.vectors[0].length === 512 &&
      doc.vectors[0].every((value, index) => value === (index === 0 ? 1 : 0)) &&
      await audit(ingestAction, v.knowledgeId, users.admin) === 1
  }
  return {
    dashboard: async () => await Assignment.countDocuments({ teacherId: users.teacher }) === 0 &&
      await LeaveRequest.countDocuments({ status: 'pending' }) === 0 &&
      await models.Allocation.countDocuments(scope) === 1,
    scope: async () => Boolean(await models.AcademicSession.exists({ _id: sessionId, isCurrent: true, archived: false }) &&
      await models.Section.exists({ _id: v.sectionId, sessionId, classId: v.classId, classTeacherId: users.teacher, archived: false }) &&
      await models.Subject.exists({ _id: v.subjectId, classId: v.classId, archived: false }) &&
      await models.Allocation.exists(scope) && !await models.Allocation.exists({ ...scope, teacherId: users.teacher2 }) &&
      await models.Enrollment.exists(enrollment) && await models.User.exists({ _id: users.student, role: 'student', archived: false })),
    'daily-created': () => Attendance.exists({ ...attendance, _id: v.attendanceId, period: 0, subjectId: { $exists: false }, status: 'present' }),
    'subject-created': () => Attendance.exists({ ...attendance, period: 1, subjectId: v.subjectId, status: 'present' }),
    'attendance-unchanged': async () => await Attendance.countDocuments(attendance) === 2 &&
      Boolean(await Attendance.exists({ ...attendance, _id: v.attendanceId, status: 'present', period: 0, subjectId: { $exists: false } })),
    'daily-corrected': async () => await Attendance.exists({ ...attendance, _id: v.attendanceId, status: 'late' }) &&
      await Audit.exists({ action: 'PATCH /teacher/attendance/:id', target: v.attendanceId, actorId: users.teacher,
        before: '{"status":"present"}', reason: 'Synthetic correction' }),
    'marks-created': () => Mark.exists({ ...mark, marksObtained: 0 }),
    'marks-unchanged': async () => Boolean(await Mark.exists({ ...mark, marksObtained: 0 }) &&
      !await Audit.exists({ action: 'PATCH /teacher/marks/:id', target: v.markId })),
    'marks-corrected': async () => await Mark.exists({ ...mark, marksObtained: 1 }) &&
      await Audit.exists({ action: 'PATCH /teacher/marks/:id', target: v.markId, actorId: users.teacher,
        before: '{"marksObtained":0,"isAbsent":false}', reason: 'Synthetic correction' }),
    'exam-published': async () => Boolean(await Exam.exists({ _id: v.examId, published: true, publishedBy: users.admin }) &&
      await Mark.exists({ ...mark, marksObtained: 1 }) && await models.Enrollment.countDocuments(enrollment) === 1 &&
      await notice('Exam results published: Synthetic exam', users.student) === 1),
    'assignment-draft': async () => Boolean(await work(v.assignmentId, 'draft')) &&
      await notice('Assignment published: Synthetic exercise A', users.student) === 0,
    'assignment-max': async () => Boolean(await work(v.maxAssignmentId, 'published')) &&
      await notice('Assignment published: Synthetic exercise B', users.student) === 1,
    'assignment-published': async () => Boolean(await work(v.assignmentId, 'published')) &&
      await notice('Assignment published: Synthetic exercise A', users.student) === 1,
    'assignment-archived': () => Assignment.exists({ _id: v.assignmentId, archived: true, archiveReason: 'Synthetic Day 5 verification complete' }),
    'submission-zero': () => grade(v.submissionId, v.assignmentId, undefined, 'A'),
    'submission-max': () => grade(v.maxSubmissionId, v.maxAssignmentId, undefined, 'B'),
    'grade-none': () => grade(v.submissionId, v.assignmentId, undefined, 'A'),
    'grade-zero': () => grade(v.submissionId, v.assignmentId, 0, 'A'),
    'grade-max': () => grade(v.maxSubmissionId, v.maxAssignmentId, 100, 'B'),
    'resource-created': () => Resource.exists({ ...scope, _id: v.resourceId, title: 'Synthetic reading guide' }),
    'resource-edited': () => Resource.exists({ ...scope, _id: v.resourceId, description: 'Updated synthetic reading guide.' }),
    'resource-archived': () => Resource.exists({ _id: v.resourceId, archived: true }),
    'leave-pending': () => LeaveRequest.exists({ ...leave, status: 'pending' }),
    'leave-decided': async () => Boolean(await LeaveRequest.exists({ ...leave, status: 'approved', note: 'Synthetic approval' })) &&
      await notice('Leave request approved', users.parent) === 1 &&
      await audit('PATCH /teacher/leaves/:id', v.leaveId, users.teacher) === 1,
    'conversation-student': async () => await conversation(v.conversationId, users.student) &&
      await audit(openAction, v.conversationId, users.student) === 1,
    'conversation-parent': async () => await conversation(v.parentConversationId, users.parent) &&
      await audit(openAction, v.parentConversationId, users.parent) === 1,
    'message-single': () => chatMessage(v.messageId, 'clientMsgId', 'student', 'teacher'),
    'message-reply': () => chatMessage(v.replyId, 'replyClientMsgId', 'teacher', 'student'),
    'message-read': async () => await Message.exists({ _id: v.messageId, read: false }) &&
      await Message.exists({ _id: v.replyId, read: true }) && await audit(readAction, v.conversationId, users.student) === 1,
    'inbox-unread': () => Notification.exists({ _id: v.notificationId, userId: users.teacher, archived: false, read: false }),
    'inbox-read': async () => await Notification.exists({ _id: v.notificationId, userId: users.teacher, archived: false, read: true }) &&
      await audit('PATCH /notifications/:id/read', v.notificationId, users.teacher) === 1,
    'announcement-none': async () => await Notification.countDocuments({ text: announcement }) === 0,
    announcement: async () => {
      const expected = (await models.User.find({ role: 'teacher', archived: false }).select('_id').lean())
        .map(({ _id }) => String(_id)).sort()
      const actual = (await Notification.find({ text: announcement, archived: false, read: false }).select('userId').lean())
        .map(({ userId }) => String(userId)).sort()
      return expected.length === 2 && same(expected, actual) && await Audit.countDocuments({ action: announceAction, actorId: users.admin }) === 1
    },
    'knowledge-empty': async () => await Knowledge.countDocuments() === 0 && await Audit.countDocuments({ action: ingestAction }) === 0,
    'knowledge-stored': () => policy(false),
    'knowledge-archived': () => policy(true),
  }
}

const proofNames = new Set(Object.keys(persistence({}, { users: {} }, {})))


async function writeFingerprint(m) {
  const guarded = [m.Assignment, m.Submission, m.Attendance, m.Mark, m.Exam, m.Resource,
    m.LeaveRequest, m.Conversation, m.Message, m.Notification, m.Audit, m.Knowledge]
  const fingerprint = createHash('sha256')
  for (const model of guarded) {
    const rows = await model.collection.find({}).sort({ _id: 1 }).toArray()
    fingerprint.update(model.modelName).update(JSON.stringify(rows))
  }
  return fingerprint.digest('hex')
}
function targetPath(template, vars) {
  const resolved = template.replace(/\{\{(\w+)\}\}/g, (_, key) => vars[key])
  need(resolved.startsWith('/') && !resolved.startsWith('//') && !resolved.includes('#') &&
    !resolved.includes('\\') && !resolved.includes('undefined'), 'Invalid resolved request target')
  return '/api/v1' + resolved
}
const expectedCapture = (key, value) => typeof value === 'string' &&
  (key.endsWith('Token') ? /^[\w-]+\.[\w-]+\.[\w-]+$/.test(value) : /^[a-f0-9]{24}$/.test(value))

function evidenceFor(plan, profile) {
  return plan.requests.map((entry, index) => {
    const excluded = profile === 'core' && entry.profile !== 'core'
    return {
      id: entry.id, name: entry.name, method: entry.method, route: entry.route, actor: entry.actor,
      plannedOrder: index + 1, observedOrder: null, expectedStatus: entry.expectedStatus, observedStatus: null,
      outcome: excluded ? 'excluded' : 'blocked', reason: excluded ? 'outside-core-profile' : 'not-executed',
      sent: 0, assertions: [], assertionCount: 0, transportFailures: 0, scriptFailures: 0, durationMs: null,
      providerCalls: null, persistence: [],
    }
  })
}
function summarize(rows) {
  const outcomes = Object.fromEntries(['passed', 'failed', 'blocked', 'skipped', 'excluded'].map((state) =>
    [state, rows.filter(({ outcome }) => outcome === state).length]))
  const assertions = rows.flatMap((row) => row.assertions)
  return {
    planned: rows.length - outcomes.excluded, inventory: rows.length,
    sent: rows.reduce((total, row) => total + row.sent, 0), ...outcomes,
    assertions: Object.fromEntries(['passed', 'failed', 'skipped'].map((state) =>
      [state, assertions.filter(({ outcome }) => outcome === state).length])),
    totalAssertions: assertions.length,
    transportFailures: rows.reduce((total, row) => total + row.transportFailures, 0),
    scriptFailures: rows.reduce((total, row) => total + row.scriptFailures, 0),
  }
}

async function runProfile(newman, source, profile, args, isolation, signal, report) {
  const owned = {}
  const configured = new Map(source.collection.variable.map(({ key, value }) => [key, value]))
  const vars = Object.fromEntries(configured)
  let mongoose
  let target
  let provider
  let current
  let observed = 0
  let unexpectedInbound = 0
  let ingestionCount = 0
  let ingestionWindowEnd = 0
  try {
    // No server or database starts unless all selected writes have explicit approval.
    const required = new Set(source.plan.requests
      .filter((entry) => profile === 'full' || entry.profile === 'core')
      .flatMap(({ approvals }) => approvals))
    for (const flag of required) need(args[flag], 'Selected profile requires --' + flag)
    const uri = await bootstrapReplica(isolation, owned)
    const { default: mongo } = await import('mongoose')
    mongoose = mongo
    need(mongoose.connection.readyState === 0, 'Unexpected existing Mongoose connection')
    // Verify server PID and database before the app connector initializes its indexes.
    const probe = new mongoose.mongo.MongoClient(uri, { serverSelectionTimeoutMS: 8000 })
    try {
      await probe.connect()
      const db = probe.db('schoolhub_test')
      const hello = await db.admin().command({ hello: 1 })
      const status = await db.admin().command({ serverStatus: 1 })
      const address = '127.0.0.1:' + owned.port
      need(Number(status.pid) === owned.child.pid && hello.setName === 'test' && hello.isWritablePrimary &&
        same(hello.hosts, [address]) && !childExited(owned.child), 'Replica ownership verification failed')
      need((await db.listCollections({}, { nameOnly: true }).toArray()).length === 0, 'Disposable database was not empty')
    } finally {
      await probe.close()
    }
    process.env.MONGODB_URI = uri
    if (args['mock-ai']) provider = await installAI(isolation, mongoose)
    const { app } = await import('../../src/app.js')
    const { connect } = await import('../../src/config/database.js')
    const { today } = await import('../../src/utils/date.util.js')
    const models = await import('../../src/models/index.js')
    await connect()
    need(mongoose.connection.name === 'schoolhub_test' && mongoose.connection.port === owned.port &&
      mongoose.connection.host === '127.0.0.1', 'Application database identity differs from disposable target')
    report.replicaIdentityVerified = true
    const fixture = await fixtures(models, today())
    need(await models.Knowledge.countDocuments() === 0, 'Initial Knowledge corpus was not empty')
    Object.assign(vars, fixture.vars)
    target = await listen((req, res) => {
      if (current) {
        current.row.sent += 1
        current.row.observedOrder ??= ++observed
      }
      if (!current?.dispatchAuthorized || current.row.sent !== 1 || req.method !== current.entry.method || req.url !== current.path ||
          req.headers.authorization !== current.authorization || req.headers.cookie || req.headers.origin) {
        unexpectedInbound += 1
        res.writeHead(503).end()
        return
      }
      app(req, res)
    })
    isolation.ports.add(target.port)
    vars.baseUrl = target.base
    if (provider) vars.syntheticProvider = 'mocked'
    const results = new Map(report.requests.map((row) => [row.id, row]))
    for (const entry of source.plan.requests) {
      const row = results.get(entry.id)
      if (row.outcome === 'excluded') continue
      if (signal.aborted) {
        row.reason = 'run-interrupted'
        continue
      }
      const blocked = entry.after.filter((id) => results.get(id).outcome !== 'passed')
      if (blocked.length) {
        row.reason = 'prerequisite-not-passed'
        row.blockedBy = blocked
        continue
      }
      if (entry.requiredVariables.some((key) => !vars[key]) || (entry.provider === 'mocked' && !provider)) {
        row.reason = 'missing-verified-prerequisite'
        continue
      }
      try {
        const ingest = entry.method === 'POST' && entry.route === '/admin/knowledge'
        if (ingest && ingestionCount === 4) {
          await delay(Math.max(0, Math.ceil(ingestionWindowEnd - performance.now())), undefined, { signal })
        }
        const before = entry.classification === 'negative' ? await writeFingerprint(models) : undefined
        const providerBefore = provider ? [...provider.calls] : [0, 0]
        const deniedBefore = isolation.denied()
        const inboundBefore = unexpectedInbound
        const item = source.items.get(entry.name)
        const dispatchValues = { ...vars, armRequest: entry.method === 'GET' ? '' : entry.name }
        const dispatch = {
          entry, row, path: targetPath(entry.route, vars),
          authorization: entry.auth.endsWith('Token') ? 'Bearer ' + vars[entry.auth] : undefined,
          dispatchAuthorized: false,
        }
        current = dispatch
        let result
        try {
          result = await collectOne(newman, source.collection, item, dispatchValues, entry.captures,
            source.folders.get(entry.name), () => { dispatch.dispatchAuthorized = true })
        } finally {
          current = undefined
          dispatchValues.armRequest = ''
        }
        if (ingest && ++ingestionCount === 1) ingestionWindowEnd = performance.now() + 60500
        const { changes, arm, ...metrics } = result
        Object.assign(row, metrics, { assertionCount: result.assertions.length })
        const actualCalls = provider ? provider.calls.map((count, i) => count - providerBefore[i]) : [0, 0]
        row.providerCalls = { embeddings: actualCalls[0], responses: actualCalls[1], expected: entry.providerCalls,
          externalAttempts: isolation.denied() - deniedBefore }
        if (before !== undefined) {
          row.persistence.push({ check: 'negative-request-unchanged', passed: before === await writeFingerprint(models) })
        }
        if (row.sent === 0) {
          row.outcome = result.transportFailures || result.scriptFailures ? 'failed' : 'skipped'
          row.reason = result.transportFailures ? 'transport-failed-before-receipt' : 'no-http-request'
          continue
        }
        row.outcome = 'failed'
        row.reason = 'http-or-assertion-failure'
        if (row.sent !== 1 || unexpectedInbound !== inboundBefore || isolation.denied() !== deniedBefore ||
          !same(actualCalls, entry.providerCalls) || row.observedStatus !== entry.expectedStatus || !cleanRun(result) ||
          arm !== '' || row.persistence.some(({ passed }) => !passed)) continue
        if (!same(Object.keys(changes), entry.captures) ||
          Object.entries(changes).some(([key, value]) => !expectedCapture(key, value) ||
          (key.endsWith('Id') && Object.hasOwn(fixture.users, key.slice(0, -2)) && fixture.users[key.slice(0, -2)] !== value))) {
          row.reason = 'missing-or-invalid-capture'
          continue
        }
        const check = persistence(models, fixture, { ...vars, ...changes })
        for (const name of entry.persistence) {
          let passed = false
          try { passed = Boolean(await check[name]()) } catch { /* report only the invariant name */ }
          row.persistence.push({ check: name, passed })
        }
        if (row.persistence.some(({ passed }) => !passed)) {
          row.reason = 'database-invariant-failed'
          continue
        }
        Object.assign(vars, changes)
        row.outcome = 'passed'
        row.reason = null
      } catch {
        row.outcome = row.sent ? 'failed' : 'blocked'
        row.reason = signal.aborted ? 'run-interrupted' : 'request-or-persistence-infrastructure-error'
      }
    }
  } finally {
    const cleanup = report.cleanup = {
      httpListenerClosed: !target, mongooseDisconnected: false, ownedMongoExited: false,
      ownedTempRemoved: false, configuredCleanup: false,
    }
    try {
      if (target) {
        cleanup.httpListenerClosed = await target.close()
        isolation.ports.delete(target.port)
      }
    } finally {
      try {
        Object.assign(cleanup, await cleanReplica(owned, mongoose))
      } finally {
        if (owned.port) isolation.ports.delete(owned.port)
        provider?.restore()
        report.mockProviderCalls = provider ? { embeddings: provider.calls[0], responses: provider.calls[1] } : null
        report.unexpectedInbound = unexpectedInbound
        for (const key of Object.keys(vars)) delete vars[key]
        delete process.env.MONGODB_URI
      }
    }
  }
}

async function main() {
  const args = options(process.argv.slice(2))
  const source = readPlan()
  const initial = candidate()
  if (args.plan) {
    console.log(JSON.stringify({ candidate: initial, collectionSha256: source.sha256,
      requestCounts: { core: 70, full: 82, get: 28, nonGet: 54 }, ...source.plan }, null, 2))
    return
  }
  const started = performance.now()
  const report = {
    candidate: initial, collectionSha256: source.sha256, runnerVersion: null, mode: args.profile ?? 'check-runner',
    requests: args.profile ? evidenceFor(source.plan, args.profile) : undefined,
  }
  const controller = new AbortController()
  const stop = () => controller.abort()
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
  let isolation
  const log = console.log.bind(console)
  const savedConsole = { log: console.log, warn: console.warn, error: console.error, info: console.info, debug: console.debug }
  try {
    for (const key of Object.keys(savedConsole)) console[key] = () => {}
    isolation = installIsolation()
    const { newman, version } = loadRunner(args['runner-root'])
    report.runnerVersion = version
    report.canary = await canary(newman, source.collection, isolation)
    need(!controller.signal.aborted, 'Run interrupted')
    if (args.profile) await runProfile(newman, source, args.profile, args, isolation, controller.signal, report)
  } catch (error) {
    report.failure = safeError(error)
    for (const row of report.requests ?? []) if (row.reason === 'not-executed') row.reason = 'run-precondition-failed'
  } finally {
    report.externalNetworkAttempts = isolation?.denied() ?? 0
    isolation?.restore()
    Object.assign(console, savedConsole)
    process.off('SIGINT', stop)
    process.off('SIGTERM', stop)
  }
  report.durationMs = Math.round(performance.now() - started)
  try {
    report.finalCandidate = candidate()
    report.finalCollectionSha256 = hash(readFileSync(collectionFile))
    need(same(initial, report.finalCandidate) && report.finalCollectionSha256 === source.sha256, 'Candidate changed during verification')
  } catch (error) {
    report.failure ??= safeError(error)
  }
  if (report.requests) report.summary = summarize(report.requests)
  if (report.failure || controller.signal.aborted || report.externalNetworkAttempts || report.unexpectedInbound ||
      (report.cleanup && !Object.values(report.cleanup).every(Boolean)) ||
      (report.summary && (report.summary.passed !== report.summary.planned ||
        report.summary.sent !== report.summary.planned))) process.exitCode = 1
  log(JSON.stringify(report, null, 2))
}

try {
  await main()
} catch (error) {
  console.error(JSON.stringify({ failure: safeError(error) }))
  process.exitCode = 1
}
