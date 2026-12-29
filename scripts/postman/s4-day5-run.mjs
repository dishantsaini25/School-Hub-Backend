import assert from 'node:assert/strict'
import { createHash, createHmac, randomBytes, randomUUID, webcrypto } from 'node:crypto'
import { readFile, mkdtemp, rm, access } from 'node:fs/promises'
import { globSync } from 'node:fs'
import { execFileSync, spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { join, resolve, dirname, basename } from 'node:path'
import { devNull, tmpdir } from 'node:os'
import { once } from 'node:events'
import net from 'node:net'
import dns from 'node:dns'
import dgram from 'node:dgram'
import { request, createServer } from 'node:http'
import vm from 'node:vm'

const root = fileURLToPath(new URL('../../', import.meta.url))
const baseline = 'c5c3d9d6e7d2c0165141a380c166df52b3e8faf2'
const source = 'docs/postman/s4-day5.postman_collection.json'
const document = 'docs/team/s4-day-05.md'
const runnerPath = 'scripts/postman/s4-day5-run.mjs'
const planPath = 'scripts/postman/s4-day5-plan.json'
const allowedFiles = new Set([
  source, runnerPath, planPath,
  'src/contracts/family.contract.js', 'src/controllers/family.controller.js',
  'src/models/application.model.js', 'src/routers/family.router.js',
  'src/services/admission.service.js', 'src/validators/family.validator.js',
  'test/academics.test.js', 'test/admissions.test.js', 'test/contract.test.js',
  'test/family.test.js', 'test/fixtures/d11-s1-admissions-contract-delta.json',
  'test/helpers/apiRegression.js', 'test/migrationParity.test.js', 'test/payment.test.js',
])
const collectionHash = 'cf15364a5c757e8a736c55d06fe8ecc4b4354bcfd327519d4998b8368b9971af'
const documentHash = 'ad9474335ace39ad028a0dfd2d3f3881ac717c27507b8d3a57835fe6869c8dca'
const loopback = '127.0.0.1'
const hash = value => createHash('sha256').update(value).digest('hex')
const textHash = value => hash(value.toString('utf8').replaceAll('\r\n', '\n'))
const digest = value => hash(value)
const secret = () => randomBytes(24).toString('hex')
const id = value => /^[a-f0-9]{24}$/.test(String(value))
const itemId = (folder, index) => String(folder).padStart(2, '0') + '.' + String(index + 1).padStart(2, '0')
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
const normalize = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value))
const invoke = (condition, label) => assert.ok(condition, label)

function verifyAllowedChanges(...groups) {
  invoke(groups.flat().every(file => allowedFiles.has(file)), 'Unexpected repository changes')
}

async function repositoryEvidence() {
  git('merge-base', '--is-ancestor', baseline, 'HEAD')
  assert.equal(git('branch', '--show-current'), 'fix/s1-d11-admissions-security')
  const changed = (...args) => git(...args).split('\0').filter(Boolean)
  const committed = changed('diff', '--name-only', '-z', baseline, 'HEAD')
  const staged = changed('diff', '--cached', '--name-only', '-z')
  const unstaged = changed('diff', '--name-only', '-z')
  const untracked = changed('ls-files', '--others', '--exclude-standard', '-z')
  verifyAllowedChanges(committed, staged, unstaged, untracked)
  const hashes = Object.fromEntries(await Promise.all([...allowedFiles].map(async file => [file, hash(await readFile(join(root, file)))])))
  assert.equal(textHash(await readFile(join(root, source))), collectionHash)
  assert.equal(textHash(await readFile(join(root, document))), documentHash)
  const stashes = git('stash', 'list', '--format=%H').split(/\r?\n/)
  return { head: git('rev-parse', 'HEAD'), tree: git('rev-parse', 'HEAD^{tree}'), committed, staged, unstaged, untracked, hashes,
    stashes }
}

function validatePlan(plan, collection, contract, family) {
  assert.equal(plan.approvedHead, baseline)
  assert.equal(plan.source, source)
  assert.deepEqual(plan.inventory, { requests: 91, positive: 59, negative: 32, distinctOperations: 41, familyOperations: 32, providerGated: 19 })
  assert.deepEqual(plan.network, { bind: loopback, redirects: false, providerMode: 'mock-only' })
  const items = new Map(collection.item.flatMap((folder, fi) => folder.item.map((item, ii) => [itemId(fi, ii), item])))
  assert.equal(items.size, 91)
  const seen = new Set(), operations = new Set()
  const paymentPaths = { '09.01': 'parent-webhook-completion', '08.01': 'parent-callback-replay', '08.04': 'applicant-callback-completion',
    '08.03': 'pending-provider-proof', '09.03': 'duplicate-webhook-replay', '08.02': 'invalid-callback-signature', '09.02': 'invalid-webhook-signature' }
  let positives = 0, negatives = 0, providers = 0, scripts = 0
  for (const step of plan.steps) {
    invoke(!seen.has(step.id) && step.requires.every(key => seen.has(key)), 'Invalid schedule')
    const item = items.get(step.id)
    invoke(item && item.name === step.request, 'Collection item mismatch')
    const route = item.request.url.slice('{{baseUrl}}'.length).split('?')[0]
    const row = contract.find(c => c.method === item.request.method &&
      c.path.split('/').length === route.split('/').length &&
      c.path.split('/').every((segment, i) => segment === ':id' || segment === route.split('/')[i]))
    invoke(row && row.method === step.method && row.path === step.path, 'Contract route mismatch')
    const status = Number(item.event.find(e => e.listen === 'test').script.exec[0].match(/status\((\d+)\)/)[1])
    assert.equal(status, step.status)
    assert.equal(step.paymentPath, paymentPaths[step.id])
    if (status < 400) { assert.equal(status, row.status); positives++ } else negatives++
    const gated = ['/payments/orders', '/payments/verify', '/payments/webhook', '/ai/query'].includes(row.path) ||
      row.path === '/admin/knowledge' && row.method === 'POST'
    assert.equal(step.providerGate, gated)
    if (gated) {
      providers++
      invoke(item.event.find(e => e.listen === 'prerequest').script.exec.join('\n').includes('providerMocksConfirmed'), 'Missing provider guard')
    }
    for (const event of item.event) { new vm.Script(event.script.exec.join('\n')); scripts++ }
    operations.add(row.method + ' ' + row.path)
    seen.add(step.id)
  }
  assert.equal(seen.size, items.size)
  assert.deepEqual([positives, negatives, operations.size, providers], [59, 32, 41, 19])
  assert.equal(family.length, 32)
  invoke(family.every(row => operations.has(row.method + ' ' + row.path)), 'Missing Family operation')
  for (const event of collection.event) { new vm.Script(event.script.exec.join('\n')); scripts++ }
  assert.equal(scripts, 183)
  const vars = new Map(collection.variable.map(({ key, value }) => [key, value]))
  for (const key of ['executionMode', 'isolatedFixtureConfirmed', 'providerMocksConfirmed']) assert.equal(vars.get(key), '')
  return items
}

// Restrict the process to its own ephemeral loopback listeners and known replica port.
// An attempted external destination fails before DNS or socket creation.
function isolateNetwork() {
  const listeners = new Map(), authorized = new Set()
  let mongoPort, blocked = 0, intentional = 0, probing = false, opened = 0, closed = 0, connections = 0
  const restore = []
  const deny = () => { if (probing) intentional++; else blocked++; throw new Error('Network isolation rejected destination') }
  const replace = (object, key, fn) => {
    const original = object[key]
    object[key] = fn(original)
    restore.push(() => { object[key] = original })
  }
  replace(net.Server.prototype, 'listen', original => function (...args) {
    const first = args[0]
    const host = typeof first === 'object' ? first.host : args[1]
    const port = typeof first === 'object' ? first.port : first
    if (!authorized.delete(this) || host !== loopback || Number(port) !== 0) return deny()
    this.prependOnceListener('listening', () => {
      const address = this.address()
      if (address.address !== loopback) return deny()
      listeners.set(this, address.port)
      opened++
    })
    this.once('close', () => { listeners.delete(this); closed++ })
    return original.apply(this, args)
  })
  replace(net.Socket.prototype, 'connect', original => function (...args) {
    const first = Array.isArray(args[0]) ? args[0][0] : args[0]
    const dest = typeof first === 'object' ? first : { port: first, host: args[1] }
    if (dest.path || dest.host !== loopback || !(Number(dest.port) === mongoPort || [...listeners.values()].includes(Number(dest.port)))) return deny()
    connections++
    return original.apply(this, args)
  })
  replace(dns, 'lookup', original => function (host, ...args) {
    if (host !== loopback && host !== 'localhost') return deny()
    return original.call(this, host, ...args)
  })
  for (const object of [dns, dns.promises]) {
    for (const key of Object.keys(object)) {
      if (/^(resolve|reverse)/.test(key) && typeof object[key] === 'function') replace(object, key, () => deny)
    }
  }
  replace(dgram, 'createSocket', () => deny)
  replace(globalThis, 'fetch', () => deny)
  return {
    async listen(server) {
      authorized.add(server)
      server.listen(0, loopback)
      await once(server, 'listening')
      return server.address().port
    },
    reserveMongo(server) {
      invoke(mongoPort === undefined && listeners.has(server), 'Replica port must belong to owned probe')
      mongoPort = listeners.get(server)
      return mongoPort
    },
    releaseMongo() { mongoPort = undefined },
    probe() {
      probing = true
      try {
        for (const host of [loopback, '192.0.2.1']) {
          const socket = new net.Socket()
          try { assert.throws(() => socket.connect({ host, port: 1 }), /Network isolation/) } finally { socket.destroy() }
        }
        assert.throws(() => dns.lookup('example.invalid', () => {}), /Network isolation/)
      } finally { probing = false }
      assert.equal(intentional, 3)
      assert.equal(blocked, 0)
    },
    check: () => assert.equal(blocked, 0),
    report: () => ({ unexpectedBlocked: blocked, intentionalProbesBlocked: intentional, opened, closed, connections, activeListeners: listeners.size, replicaEndpointReleased: mongoPort === undefined }),
    restore: () => restore.reverse().forEach(fn => fn()),
  }
}

async function closeListener(server) {
  if (!server?.listening) return
  const closed = once(server, 'close')
  server.close()
  server.closeAllConnections?.()
  await closed
}

// The shared helper reserves a loopback port before launching mongod, but does not
// expose ownership handles. Reproduce that disposable lifecycle here so the exact
// port, child process and directory can be checked both before writes and on exit.
async function startOwnedReplica(network, mongoose, owned, executable) {
  const probe = net.createServer()
  try {
    await network.listen(probe)
    owned.port = network.reserveMongo(probe)
  } finally { await closeListener(probe) }
  owned.storage = await mkdtemp(join(tmpdir(), 'schoolhub-s4-postman-'))
  const host = loopback + ':' + owned.port
  owned.process = spawn(executable, ['--dbpath', owned.storage, '--bind_ip', loopback, '--port', String(owned.port),
    '--replSet', 'test', '--oplogSize', '50', '--wiredTigerCacheSizeGB', '0.25'], { windowsHide: true, stdio: 'ignore' })
  owned.closed = new Promise(resolve => owned.process.once('close', resolve))
  await once(owned.process, 'spawn')
  const uri = 'mongodb://' + host + '/schoolhub_test'
  owned.bootstrap = new mongoose.mongo.MongoClient(uri + '?directConnection=true', { serverSelectionTimeoutMS: 15000 })
  try {
    await owned.bootstrap.connect()
    await owned.bootstrap.db('admin').command({ replSetInitiate: { _id: 'test', members: [{ _id: 0, host }] } })
  } finally { await owned.bootstrap.close(); owned.bootstrap = undefined }
  return uri + '?replicaSet=test'
}

async function cleanupReplica(owned, network) {
  await owned.bootstrap?.close()
  if (owned.process?.pid && owned.process.exitCode === null && owned.process.signalCode === null) owned.process.kill()
  if (owned.closed) await owned.closed
  const stopped = !owned.process?.pid || owned.process.exitCode !== null || owned.process.signalCode !== null
  assert.equal(stopped, true)
  network?.releaseMongo()
  if (owned.storage) {
    const target = resolve(owned.storage)
    invoke(dirname(target) === resolve(tmpdir()) && basename(target).startsWith('schoolhub-s4-postman-'), 'Invalid owned replica directory')
    await rm(target, { recursive: true, force: true, maxRetries: 5 })
    await assert.rejects(access(target), { code: 'ENOENT' })
  }
  return { replicaStopped: stopped, replicaStorageRemoved: true, ownedResourcesRemaining: 0 }
}

function expectation(value) {
  let negate = false
  const check = condition => {
    assert.equal(Boolean(condition), !negate, 'Collection assertion failed')
    negate = false
    return chain
  }
  const methods = {
    eql: expected => {
      let equal = true
      try { assert.deepEqual(normalize(value), normalize(expected)) } catch { equal = false }
      return check(equal)
    },
    a: type => check(type === 'array' ? Array.isArray(value) : type === 'object' ? value !== null && typeof value === 'object' && !Array.isArray(value) : typeof value === type),
    above: bound => check(value > bound),
    match: pattern => check(pattern.test(value)),
    include: expected => check(value.includes(expected)),
    property: name => check(value !== null && value !== undefined && Object.hasOwn(value, name)),
  }
  const chain = new Proxy({}, { get(_, name) {
    if (name === 'not') { negate = !negate; return chain }
    if (['to', 'be', 'have'].includes(name)) return chain
    if (name === 'an') return methods.a
    if (Object.hasOwn(methods, name)) return methods[name]
    throw new Error('Unsupported collection assertion')
  } })
  return chain
}

function sandbox(vars) {
  const local = new Map()
  let response, stops = 0, tests = 0, lastAssertion
  const pm = {
    collectionVariables: { get: key => vars.get(key), set: (key, value) => vars.set(key, value) },
    variables: { set: (key, value) => local.set(key, value) },
    execution: { setNextRequest(value) { assert.equal(value, null); stops++ },
      skipRequest() { throw new Error('Collection guard blocked request') } },
    response: { json: () => response.body, get code() { return response.status },
      to: { have: { status: expected => assert.equal(response.status, expected) } } },
    expect: expectation,
    test(label, callback) { lastAssertion = label; callback(); tests++; lastAssertion = undefined },
  }
  const crypto = { getRandomValues: (bytes) => webcrypto.getRandomValues(bytes) }
  const context = vm.createContext({ pm, crypto, console: { warn() {} } },
    { codeGeneration: { strings: false, wasm: false } })
  return {
    run(events, listen) {
      for (const event of events.filter(e => e.listen === listen)) new vm.Script(event.script.exec.join('\n')).runInContext(context, { timeout: 1000 })
    },
    fill(value) {
      return value.replace(/\{\{(\w+)\}\}/g, (_, key) => {
        invoke(local.has(key) || vars.has(key), 'Unknown collection variable')
        return String(local.get(key) ?? vars.get(key) ?? '')
      })
    },
    checkStop() { assert.equal(stops, 1) },
    respond(value) { response = value },
    tests: () => tests,
    failedAssertion: () => lastAssertion,
  }
}

function send(base, target, method, headers, body) {
  const url = new URL(target), allowed = new URL(base)
  invoke(url.origin === allowed.origin && url.pathname.startsWith('/api/v1/') && !url.username && !url.password, 'Request target outside isolated API')
  if (body !== undefined) headers['content-length'] = String(Buffer.byteLength(body))
  return new Promise((resolve, reject) => {
    const req = request(url, { method, headers, agent: false, timeout: 12000 }, res => {
      const chunks = []
      res.on('data', chunk => chunks.push(chunk))
      res.on('error', reject)
      res.on('end', () => {
        try {
          invoke(res.statusCode < 300 || res.statusCode >= 400, 'Redirect rejected')
          resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) })
        } catch (error) { reject(error) }
      })
    })
    req.on('timeout', () => req.destroy(new Error('Request timed out; do not retry')))
    req.on('error', reject)
    req.end(body)
  })
}

async function fixture(models, vars, runId) {
  const password = secret()
  const roles = { parent: 'parent', guardian: 'parent', outsider: 'parent', admin: 'admin', teacher: 'teacher' }
  const { makeUser } = await import('../../src/services/identity.service.js')
  const actors = {}
  for (const [name, role] of Object.entries(roles)) {
    const email = name + '-' + runId + '@example.invalid'
    actors[name] = await makeUser({ name: 'Synthetic ' + name, email, password, role })
    vars.set(name + 'Email', email)
    vars.set(name + 'Password', password)
  }
  for (const name of ['child', 'other', 'occupant']) actors[name] = await makeUser({
    name: 'Synthetic ' + name, role: 'student', email: name + '-' + runId + '@example.invalid', password,
  })
  const session = await models.AcademicSession.create({ name: 'Current', startDate: '2026-04-01', endDate: '2027-03-31', isCurrent: true })
  const alternate = await models.AcademicSession.create({ name: 'Previous', startDate: '2025-04-01', endDate: '2026-03-31', isCurrent: false })
  const klass = await models.Class.create({ name: 'Synthetic class' })
  const section = await models.Section.create({ sessionId: session.id, classId: klass.id, name: 'A', capacity: 10, classTeacherId: actors.teacher.id })
  const full = await models.Section.create({ sessionId: session.id, classId: klass.id, name: 'Full', capacity: 1, classTeacherId: actors.teacher.id })
  const previous = await models.Section.create({ sessionId: alternate.id, classId: klass.id, name: 'Past', capacity: 10, classTeacherId: actors.teacher.id })
  const other = await models.Section.create({ sessionId: session.id, classId: klass.id, name: 'Other', capacity: 10, classTeacherId: actors.teacher.id })
  await models.Enrollment.create([
    { studentId: actors.child.id, sessionId: session.id, sectionId: section.id, rollNo: 'Child' },
    { studentId: actors.child.id, sessionId: alternate.id, sectionId: previous.id, rollNo: 'Previous' },
    { studentId: actors.other.id, sessionId: session.id, sectionId: other.id, rollNo: 'Other' },
    { studentId: actors.occupant.id, sessionId: session.id, sectionId: full.id, rollNo: 'Full' },
  ])
  await models.ParentLink.create(['parent', 'guardian'].map(name => ({ parentId: actors[name].id, studentId: actors.child.id, relation: 'guardian' })))
  const subject = await models.Subject.create({ classId: klass.id, name: 'Synthetic Subject', code: 'SYN' })
  await models.Allocation.create({ teacherId: actors.teacher.id, sectionId: section.id, subjectId: subject.id })
  await models.Attendance.create({ studentId: actors.child.id, sectionId: section.id, date: '2026-12-01', period: 0, status: 'present', markedBy: actors.teacher.id })
  await models.Timetable.create({ sessionId: session.id, sectionId: section.id, teacherId: actors.teacher.id, subjectId: subject.id, day: 1, period: 1, room: 'Synthetic room' })
  const exam = await models.Exam.create({ sectionId: section.id, subjectId: subject.id, name: 'Synthetic Exam', date: '2026-12-02', maxMarks: 100, published: true, publishedBy: actors.teacher.id })
  await models.Mark.create({ examId: exam.id, studentId: actors.child.id, marksObtained: 80, isAbsent: false, enteredBy: actors.teacher.id })
  await models.Assignment.create({ sectionId: section.id, subjectId: subject.id, teacherId: actors.teacher.id, title: 'Synthetic assignment', description: 'Anonymous task', maxMarks: 10, dueDate: '2026-12-29', status: 'published' })
  await models.FeeStructure.create({ sessionId: session.id, classId: klass.id, head: 'Admission', amountPaise: 500000 })
  const pendingInvoice = await models.Invoice.create({ studentId: actors.child.id, head: 'Pending fixture', amountPaise: 120000, dueDate: '2026-12-30', paid: false })
  const application = (name, status) => models.Application.create({
    studentName: 'Synthetic ' + name, guardianName: 'Synthetic Guardian', email: name + '-' + runId + '@example.invalid',
    tokenHash: digest(secret()), sessionId: session.id, classId: klass.id, status,
  })
  const rejected = await application('rejection', 'submitted')
  const unpaid = await application('unpaid', 'approved')
  await models.Invoice.create({ applicationId: unpaid.id, head: 'Admission', amountPaise: 500000, dueDate: '2026-12-30', paid: false })
  const vector = Array.from({ length: 512 }, (_, i) => i === 0 ? 1 : 0)
  await models.Knowledge.create({ title: 'Teacher policy', category: 'faq', audience: 'teacher', chunks: ['Teacher library access is by appointment.'], vectors: [vector], uploadedBy: actors.admin.id })
  const values = {
    testRunId: runId, childId: actors.child.id, otherChildId: actors.other.id, sectionId: section.id, sessionId: session.id,
    alternateSessionId: alternate.id, classId: klass.id, fullSectionId: full.id,
    rejectedApplicationId: rejected.id, unpaidApplicationId: unpaid.id, leaveFrom: '2026-12-21', leaveTo: '2026-12-22',
    dueDate: '2026-12-30', studentEmail: 'enrolled-' + runId + '@example.invalid', studentPassword: password, newParentPassword: password,
  }
  for (const [key, value] of Object.entries(values)) vars.set(key, value)
  return { actors, pendingInvoice, session, section, klass }
}

async function main() {
  const mode = process.argv[2]
  invoke(process.argv.length === 3 && ['--approved-isolated-run', '--static-acceptance'].includes(mode), 'Separate runtime approval required')
  assert.equal(process.versions.node.split('.')[0], '24')
  const startingRepository = await repositoryEvidence()
  assert.equal(startingRepository.staged.length, 0)
  invoke(!process.env.TEST_MONGOD && !process.env.NODE_OPTIONS, 'Unexpected runtime override')
  const executable = process.platform === 'win32' && process.env.ProgramFiles &&
    globSync('MongoDB/Server/*/bin/mongod.exe', { cwd: process.env.ProgramFiles })
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).map(file => join(process.env.ProgramFiles, file)).at(-1)
  invoke(executable, 'Installed local MongoDB required')
  const raw = await readFile(join(root, source))
  const collection = JSON.parse(raw)
  const plan = JSON.parse(await readFile(new URL('./s4-day5-plan.json', import.meta.url), 'utf8'))
  assert.equal(textHash(raw), collectionHash)
  assert.equal(plan.collectionSha256, collectionHash)
  const originalDocument = hash(await readFile(join(root, document)))
  const { contract } = await import('../../src/contracts/index.js')
  const { familyContract } = await import('../../src/contracts/family.contract.js')
  const items = validatePlan(plan, collection, contract, familyContract)
  if (mode === '--static-acceptance') {
    // Exercise the same allowlist for committed, staged, unstaged and untracked
    // groups, including the prospective admissions commit.
    verifyAllowedChanges([...allowedFiles], [], [], [])
    verifyAllowedChanges([], [runnerPath], [planPath], [source])
    for (let i = 0; i < 4; i++) {
      const groups = Array.from({ length: 4 }, (_, index) => index === i ? ['src/app.js'] : [])
      assert.throws(() => verifyAllowedChanges(...groups), /Unexpected repository changes/)
    }
    const network = isolateNetwork()
    const probe = net.createServer(socket => socket.end())
    try {
      network.probe()
      await network.listen(probe)
      const port = network.reserveMongo(probe)
      const socket = net.createConnection({ host: loopback, port })
      await once(socket, 'close')
      network.check()
    } finally { await closeListener(probe); network.releaseMongo(); network.restore() }
    const isolation = network.report()
    assert.equal(isolation.activeListeners, 0)
    assert.equal(isolation.unexpectedBlocked, 0)
    assert.equal(isolation.replicaEndpointReleased, true)
    console.log(JSON.stringify({ staticAcceptance: 'PASS', requests: items.size, compiledScripts: 183, paymentPaths: 7,
      reproducedAllowlistCases: 6, isolation, repository: startingRepository, runtime: 'NOT RUN' }))
    return
  }
  const vars = new Map(collection.variable.map(({ key, value }) => [key, value]))
  const runId = randomUUID().replaceAll('-', '').slice(0, 16)
  const results = [], supplemental = [], cleanup = {}, completed = new Set(), owned = {}
  let server, mongoose, network, fatal, architecture
  const keySecret = secret(), webhookSecret = secret()
  const orderMocks = new Map(), proofMocks = new Map()
  let providerCalls = 0, embeddings = 0, responses = 0, mediaAttempts = 0, failEmbedding = false
  Object.assign(process.env, {
    DOTENV_PATH: devNull, DOTENV_CONFIG_PATH: devNull, NODE_ENV: 'test', MONGODB_URI: '',
    JWT_SECRET: secret(), PORTAL: 'http://127.0.0.1:5173', SITE: 'http://127.0.0.1:3000',
    RAZORPAY_KEY_ID: 'rzp_test_synthetic', RAZORPAY_KEY_SECRET: keySecret, RAZORPAY_WEBHOOK_SECRET: webhookSecret,
    OPENAI_API_KEY: 'synthetic-mock', CLOUDINARY_URL: '', AI_MIN_SCORE: '0.45',
  })
  try {
    network = isolateNetwork()
    network.probe()
    mongoose = (await import('mongoose')).default
    const uri = await startOwnedReplica(network, mongoose, owned, executable)
    assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:[1-9]\d*\/schoolhub_test\?replicaSet=test$/)
    await mongoose.connect(uri, { autoIndex: false, autoCreate: false })
    assert.equal(mongoose.connection.host, loopback)
    assert.equal(mongoose.connection.name, 'schoolhub_test')
    const db = mongoose.connection.db
    const hello = await db.admin().command({ hello: 1 })
    assert.equal(db.databaseName, 'schoolhub_test')
    assert.equal(hello.setName, 'test')
    assert.equal(hello.isWritablePrimary, true)
    assert.deepEqual(hello.hosts, [new URL(uri).host])
    invoke(hello.logicalSessionTimeoutMinutes, 'Missing logical sessions')
    architecture = { disposableDatabase: true, loopback: true, primary: true, transaction: false }
    await mongoose.connection.transaction(async session => { await db.collection('users').findOne({}, { session }) })
    architecture.transaction = true
    const Razorpay = (await import('razorpay')).default
    Razorpay.prototype.addResources = function () {
      assert.equal(this.key_id, 'rzp_test_synthetic')
      assert.equal(this.key_secret, keySecret)
      this.orders = { create: async ({ amount, currency, receipt }) => {
        providerCalls++
        assert.equal(currency, 'INR')
        invoke(Number.isSafeInteger(amount) && amount > 0 && id(receipt), 'Invalid mock order request')
        const order = { id: 'order_' + secret(), amount, currency, receipt, status: 'created' }
        orderMocks.set(order.id, order)
        return order
      } }
      this.payments = { fetch: async paymentId => {
        providerCalls++
        invoke(proofMocks.has(paymentId), 'Unrecognized mock proof')
        return proofMocks.get(paymentId)
      } }
    }
    const OpenAI = (await import('openai')).default
    OpenAI.Embeddings.prototype.create = async args => {
      embeddings++
      if (failEmbedding) throw new Error('Synthetic provider failure')
      assert.equal(args.model, 'text-embedding-3-small')
      assert.equal(args.dimensions, 512)
      return { data: args.input.map((_, index) => ({ index, embedding: Array.from({ length: 512 }, (_, i) => i === 0 ? 1 : 0) })) }
    }
    OpenAI.Responses.prototype.create = async args => {
      responses++
      const input = JSON.parse(args.input)
      assert.deepEqual(input.passages, ['The school library opens at nine each morning.'])
      return { output_text: input.passages[0] }
    }
    const { v2: cloudinary } = await import('cloudinary')
    cloudinary.uploader.upload_stream = cloudinary.uploader.destroy = () => { mediaAttempts++; throw new Error('Unexpected media provider invocation') }
    // Install all SDK mock boundaries before the application can import services.
    const models = await import('../../src/models/index.js')
    const { app } = await import('../../src/app.js')
    for (const model of Object.values(models)) { await model.createCollection(); await model.createIndexes() }
    const fixtures = await fixture(models, vars, runId)
    server = createServer(app)
    await network.listen(server)
    assert.equal(server.address().address, loopback)
    const base = 'http://' + loopback + ':' + server.address().port + '/api/v1'
    vars.set('baseUrl', base)
    vars.set('executionMode', 'isolated-mock')
    vars.set('isolatedFixtureConfirmed', 'yes')
    vars.set('providerMocksConfirmed', 'yes')

    const snapshot = async () => Object.fromEntries(await Promise.all(Object.values(models).map(async m =>
      [m.modelName, normalize(await db.collection(m.collection.collectionName).find().sort({ _id: 1 }).toArray())])))
    function proof(orderId, mode, prefix) {
      const order = orderMocks.get(orderId)
      invoke(order, 'Order must come from mocked SDK response')
      const providerId = 'pay_' + secret()
      const value = { id: providerId, order_id: orderId, amount: order.amount, currency: order.currency, status: mode, captured: mode === 'captured' }
      proofMocks.set(providerId, value)
      vars.set(prefix ? prefix + 'ProviderPaymentId' : 'providerPaymentId', providerId)
      vars.set(prefix ? prefix + 'CallbackSignature' : 'callbackSignature', createHmac('sha256', keySecret).update(orderId + '|' + providerId).digest('hex'))
      return value
    }

    async function verifyPersistence(step, result, before, input) {
      const data = result.body.data
      if (step.verify !== 'committed-mutation') {
        assert.deepEqual(await snapshot(), before)
        if (step.id === '02.01') assert.deepEqual(data.map(link => String(link.studentId._id)), [vars.get('childId')])
        if (step.id === '02.02') {
          assert.equal(data.name, fixtures.actors.child.name)
          const invoices = await models.Invoice.find({ studentId: vars.get('childId'), paid: false })
          assert.equal(data.duePaise, invoices.reduce((sum, invoice) => sum + invoice.amountPaise, 0))
        }
        if (step.id === '02.03') { assert.equal(data.days, 1); assert.equal(data.percentage, 100) }
        if (step.id === '02.04') assert.equal(data[0].room, 'Synthetic room')
        if (step.id === '02.06') assert.equal(data[0].percentage, 80)
        if (step.id === '10.02' || step.id === '10.06') {
          const payment = await models.Payment.findById(step.id === '10.02' ? vars.get('paymentId') : vars.get('admissionPaymentId'))
          const invoice = await models.Invoice.findById(payment.invoiceId)
          assert.equal(data.receiptNo, 'TEST-' + payment.id)
          assert.equal(data.amountPaise, invoice.amountPaise)
          assert.equal(data.paidAt, payment.paidAt.toISOString())
        }
        return
      }
      const path = step.path
      if (path === '/auth/login') {
        const sessions = await models.Login.find({ userId: data.user._id, archived: false })
        invoke(sessions.length > 0 && typeof data.accessToken === 'string', 'Login not persisted')
      } else if (path === '/auth/logout') {
        assert.equal(await models.Login.countDocuments({ userId: fixtures.actors.parent.id, archived: false }), 0)
      } else if (path === '/parent/children/:id/leaves') {
        const leave = await models.LeaveRequest.findById(data._id)
        assert.equal(String(leave.studentId), vars.get('childId'))
        assert.equal(leave.status, 'pending')
        assert.equal(await models.Notification.countDocuments({ userId: fixtures.actors.teacher.id, text: 'Leave pending' }), 1)
      } else if (path === '/teacher/leaves/:id') {
        assert.equal((await models.LeaveRequest.findById(vars.get('leaveId'))).status, 'approved')
        assert.equal(await models.Notification.countDocuments({ userId: fixtures.actors.parent.id, text: 'Leave request approved' }), 1)
      } else if (path === '/public/applications') {
        const application = await models.Application.findById(data.applicationId).select('+tokenHash +submissionKeyHash')
        assert.equal(application.status, 'submitted')
        assert.equal(application.tokenHash, digest(vars.get('statusToken')))
        assert.equal(application.submissionKeyHash, digest(vars.get('admissionSubmissionKey')))
        assert.equal(await models.Audit.countDocuments({ action: 'POST /public/applications', target: data.applicationId }), 1)
      } else if (path === '/admin/applications/:id/status') {
        const application = await models.Application.findById(data._id)
        assert.equal(application.status, input.status)
        assert.equal(await models.Invoice.countDocuments({ applicationId: application.id }), input.status === 'approved' ? 1 : 0)
      } else if (path === '/admin/applications/:id/enroll') {
        const enrollment = await models.Enrollment.findById(data._id)
        const application = await models.Application.findById(vars.get('applicationId'))
        assert.equal(application.status, 'enrolled')
        assert.equal(String(application.studentId), String(enrollment.studentId))
        assert.equal(String(enrollment.sectionId), vars.get('sectionId'))
        const parent = await models.User.findOne({ email: application.email, role: 'parent' })
        invoke(parent && await models.ParentLink.exists({ parentId: parent.id, studentId: enrollment.studentId }), 'Enrollment guardian link missing')
      } else if (path.startsWith('/admin/fee-structures')) {
        const fee = await models.FeeStructure.findById(data._id)
        assert.equal(fee.archived, step.method === 'DELETE')
        if (input.amountPaise !== undefined) assert.equal(fee.amountPaise, input.amountPaise)
      } else if (path === '/admin/invoices') {
        const invoice = await models.Invoice.findById(data._id)
        const fee = await models.FeeStructure.findById(input.feeId)
        assert.equal(invoice.amountPaise, fee.amountPaise)
        assert.equal(invoice.paid, false)
      } else if (path === '/payments/orders') {
        const payment = await models.Payment.findById(data.paymentId)
        assert.equal(payment.orderId, data.orderId)
        assert.equal(payment.status, 'created')
        assert.equal(String(payment.invoiceId), input.invoiceId)
        assert.equal(data.amount, (await models.Invoice.findById(payment.invoiceId)).amountPaise)
      } else if (path === '/payments/verify' || path === '/payments/webhook') {
        const payment = await models.Payment.findById(data.paymentId)
        const invoice = await models.Invoice.findById(payment.invoiceId)
        assert.equal(payment.status, 'paid')
        assert.equal(invoice.paid, true)
        assert.equal(await models.Audit.countDocuments({ action: 'invoice.paid', target: invoice.id }), 1)
        if (payment.payerId) assert.equal(await models.Notification.countDocuments({ userId: payment.payerId, text: 'Payment received' }), 1)
        if (path === '/payments/webhook') assert.equal(await models.WebhookEvent.countDocuments({ eventId: vars.get('webhookEventId'), paymentId: payment.id }), 1)
      } else if (path === '/admin/knowledge') {
        const record = await models.Knowledge.findById(data.docId).select('+vectors')
        assert.equal(record.chunks.length, data.chunkCount)
        assert.equal(record.vectors.length, data.chunkCount)
        invoke(record.vectors.every(v => v.length === 512 && v.every(Number.isFinite)), 'Invalid stored vectors')
      } else if (path === '/admin/knowledge/:id') {
        const record = await models.Knowledge.findById(vars.get('knowledgeId')).select('+vectors')
        assert.equal(record.archived, true)
        assert.equal(record.vectors.length, 0)
      } else throw new Error('Missing persistence handler')
      if (!path.startsWith('/payments/')) {
        const action = step.method + ' ' + path
        assert.equal(await models.Audit.countDocuments({ action }), before.Audit.filter(row => row.action === action).length + 1)
      }
    }

    async function verifyPaymentPath(step, before, result, providerBefore) {
      if (!step.paymentPath) return
      const classification = step.paymentPath
      const paymentId = classification === 'applicant-callback-completion' ? vars.get('admissionPaymentId') :
        classification === 'pending-provider-proof' ? vars.get('pendingPaymentId') : vars.get('paymentId')
      const previousPayment = before.Payment.find(row => String(row._id) === paymentId)
      invoke(previousPayment, 'Expected payment fixture missing')
      const previousInvoice = before.Invoice.find(row => String(row._id) === String(previousPayment.invoiceId))
      invoke(previousInvoice, 'Expected invoice fixture missing')
      const payment = await models.Payment.findById(paymentId)
      const invoice = await models.Invoice.findById(payment.invoiceId)
      const completion = ['parent-webhook-completion', 'applicant-callback-completion'].includes(classification)
      if (completion) {
        assert.equal(previousPayment.status, 'created')
        assert.equal(previousInvoice.paid, false)
        assert.equal(payment.status, 'paid')
        assert.equal(invoice.paid, true)
        const count = before.Audit.filter(row => row.action === 'invoice.paid' && row.target === invoice.id).length
        assert.equal(await models.Audit.countDocuments({ action: 'invoice.paid', target: invoice.id }), count + 1)
        const notificationCount = before.Notification.filter(row => row.text === 'Payment received').length
        const webhookCount = before.WebhookEvent.length
        const parent = classification === 'parent-webhook-completion'
        assert.equal(await models.Notification.countDocuments({ text: 'Payment received' }), notificationCount + Number(parent))
        assert.equal(await models.WebhookEvent.countDocuments(), webhookCount + Number(parent))
        assert.equal(providerCalls, providerBefore + Number(!parent))
        assert.equal(String(payment.providerId), vars.get(parent ? 'providerPaymentId' : 'admissionProviderPaymentId'))
        assert.equal(result.body.data.paymentId, paymentId)
      } else if (classification === 'pending-provider-proof') {
        assert.equal(previousPayment.status, 'created')
        assert.equal(payment.status, 'created')
        assert.equal(invoice.paid, false)
        assert.equal(result.body.data.status, 'pending')
        assert.equal(providerCalls, providerBefore + 1)
      } else if (classification === 'parent-callback-replay' || classification === 'duplicate-webhook-replay') {
        assert.equal(previousPayment.status, 'paid')
        assert.equal(payment.status, 'paid')
        assert.equal(invoice.paid, true)
        assert.equal(payment.paidAt.toISOString(), previousPayment.paidAt)
        assert.equal(providerCalls, providerBefore + Number(classification === 'parent-callback-replay'))
        assert.equal(await models.WebhookEvent.countDocuments({ eventId: vars.get('webhookEventId'), paymentId }), 1)
      } else {
        invoke(['invalid-callback-signature', 'invalid-webhook-signature'].includes(classification), 'Unknown payment-path classification')
        assert.equal(result.status, 400)
        assert.equal(providerCalls, providerBefore)
      }
    }

    async function prepare(step) {
      if (step.prepare === 'pending-order') {
        const evidence = { id: 'pending-order', expectedStatus: 201 }
        supplemental.push(evidence)
        try {
          const data = await send(base, base + '/payments/orders', 'POST', {
          authorization: 'Bearer ' + vars.get('parentAccessToken'), 'content-type': 'application/json',
        }, JSON.stringify({ invoiceId: fixtures.pendingInvoice.id }))
        evidence.actualStatus = data.status
        assert.equal(data.status, 201)
        assert.equal(data.body.success, true)
        const payment = await models.Payment.findById(data.body.data.paymentId)
        assert.equal(String(payment.invoiceId), fixtures.pendingInvoice.id)
        assert.equal(payment.status, 'created')
        vars.set('pendingPaymentId', data.body.data.paymentId)
        vars.set('pendingOrderId', data.body.data.orderId)
        proof(data.body.data.orderId, 'authorized', 'pending')
          evidence.result = 'PASS'
        } catch (error) { evidence.result = 'FAIL'; throw error }
      } else if (step.prepare === 'signed-webhook') {
        const entity = proofMocks.get(vars.get('providerPaymentId'))
        invoke(entity, 'Mock provider proof is absent')
        const body = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity } } })
        vars.set('webhookRawBody', body)
        vars.set('webhookSignature', createHmac('sha256', webhookSecret).update(body).digest('hex'))
        vars.set('webhookEventId', 'evt_' + secret())
      } else if (step.prepare === 'embedding-failure') failEmbedding = true
    }

    for (const step of plan.steps) {
      const outcome = { id: step.id, request: step.request, expectedStatus: step.status, ...(step.paymentPath ? { paymentPath: step.paymentPath } : {}) }
      if (fatal || step.requires.some(key => !completed.has(key))) {
        results.push({ ...outcome, result: 'BLOCKED' })
        continue
      }
      let phase = 'prepare', runner
      try {
        await prepare(step)
        const item = items.get(step.id)
        runner = sandbox(vars)
        phase = 'guards'
        runner.run(collection.event, 'prerequest')
        runner.run(item.event, 'prerequest')
        runner.checkStop()
        const headers = Object.fromEntries(item.request.header.map(h => [h.key.toLowerCase(), runner.fill(h.value)]))
        const body = item.request.body ? runner.fill(item.request.body.raw) : undefined
        const input = body ? JSON.parse(body) : {}
        const before = await snapshot()
        const ordersBefore = orderMocks.size
        const providerBefore = providerCalls
        phase = 'HTTP'
        const result = await send(base, runner.fill(item.request.url), step.method, headers, body)
        outcome.actualStatus = result.status
        assert.equal(result.status, step.status)
        phase = 'collection assertions'
        runner.respond(result)
        runner.run(item.event, 'test')
        outcome.assertions = runner.tests()
        phase = 'persistence'
        await verifyPersistence(step, result, before, input)
        await verifyPaymentPath(step, before, result, providerBefore)
        outcome.persistence = step.verify
        if (step.id === '07.01') proof(vars.get('orderId'), 'captured', '')
        if (step.id === '07.05') proof(vars.get('admissionOrderId'), 'captured', 'admission')
        if (step.id === '07.02') assert.equal(orderMocks.size, ordersBefore)
        if (step.id === '08.02' || step.id === '09.02') assert.equal(providerCalls, providerBefore)
        network.check()
        assert.equal(mediaAttempts, 0)
        completed.add(step.id)
        results.push({ ...outcome, result: 'PASS' })
      } catch (error) {
        fatal = 'Stopped after ' + step.id + ' during ' + phase
        const location = String(error?.stack || '').match(/s4-day5-run\.mjs:(\d+):(\d+)/)?.slice(1).join(':')
        results.push({ ...outcome, result: 'FAIL', phase, ...(runner?.failedAssertion() ? { assertion: runner.failedAssertion() } : {}),
          errorType: error?.name, ...(location ? { runnerLocation: location } : {}), ...(error?.code === 'ERR_ASSERTION' ? { operator: error.operator } : {}) })
      } finally { failEmbedding = false }
    }
  } catch {
    fatal ??= 'Isolated setup failed; no further requests'
    for (const step of plan.steps.filter(s => !results.some(r => r.id === s.id))) results.push({ id: step.id, request: step.request, expectedStatus: step.status, result: 'BLOCKED' })
  } finally {
    try {
      await closeListener(server)
      cleanup.httpClosed = !server?.listening
    } catch { cleanup.httpClosed = false }
    try { await mongoose?.disconnect(); cleanup.mongoDisconnected = !mongoose || mongoose.connections.every(c => c.readyState === 0) }
    catch { cleanup.mongoDisconnected = false }
    let replicaCleanup
    try { replicaCleanup = await cleanupReplica(owned, network); cleanup.replicaTeardown = true }
    catch { cleanup.replicaTeardown = false }
    const networkEvidence = network?.report()
    network?.restore()
    cleanup.loopbackListenersClosed = networkEvidence?.activeListeners === 0
    cleanup.noBlockedNetworkAttempts = networkEvidence?.unexpectedBlocked === 0
    cleanup.replicaEndpointReleased = networkEvidence?.replicaEndpointReleased === true
    cleanup.noMediaProviderAttempts = mediaAttempts === 0
    cleanup.collectionUnchanged = textHash(await readFile(join(root, source))) === plan.collectionSha256
    cleanup.documentationUnchanged = hash(await readFile(join(root, document))) === originalDocument
    let endingRepository
    try { endingRepository = await repositoryEvidence(); assert.deepEqual(endingRepository, startingRepository); cleanup.repositoryUnchanged = true }
    catch { cleanup.repositoryUnchanged = false }
    if (!supplemental.length) supplemental.push({ id: 'pending-order', expectedStatus: 201, result: 'BLOCKED' })
    const counts = Object.fromEntries(['PASS', 'FAIL', 'SKIPPED', 'BLOCKED'].map(status => [status, results.filter(row => row.result === status).length]))
    console.log(JSON.stringify({ reportVersion: 2, baseline, startingRepository, endingRepository, architecture, network: networkEvidence,
      counts, results, supplemental, mockedProviderCalls: { razorpay: providerCalls, embeddings, responses, mediaAttempts }, cleanup, replicaCleanup, fatal,
      externalProviderAcceptance: 'NOT RUN' }, null, 2))
    if (fatal || counts.PASS !== plan.inventory.requests || !Object.values(cleanup).every(Boolean)) process.exitCode = 1
  }
}

main().catch(error => {
  const location = String(error?.stack || '').match(/s4-day5-run\.mjs:(\d+):(\d+)/)?.slice(1).join(':')
  console.error(JSON.stringify({ result: 'BLOCKED', reason: 'Approval, baseline or plan preflight failed', errorType: error?.name, location,
    ...(process.argv[2] === '--static-acceptance' ? { staticDiagnostic: String(error?.message).split('\n')[0] } : {}) }))
  process.exitCode = 1
})
