import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { devNull } from 'node:os'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import mongoose from 'mongoose'

import { z } from 'zod'
import {
  assertApiMount, assertContractParity, assertRuntimeParity, inspectRoutes, loadRegression,
} from './helpers/apiRegression.js'

Object.assign(process.env, {
  DOTENV_CONFIG_PATH: devNull,
  DOTENV_PATH: devNull,
  NODE_ENV: 'test',
  MONGODB_URI: '',
  JWT_SECRET: randomBytes(32).toString('hex'),
  PORTAL: 'http://localhost:5173',
  SITE: 'http://localhost:3000',
  RAZORPAY_KEY_ID: '',
})


const { baseline, additions } = loadRegression()
const { models: lifecycleDelta } = JSON.parse(readFileSync(
  new URL('./fixtures/d16-s1-contract-delta.json', import.meta.url), 'utf8',
))
// Import metadata first so an accidental model import cannot hide behind an already populated registry.
const { contract } = await import('../src/contracts/index.js')
const { app } = await import('../src/app.js')
const { router } = await import('../src/routers/index.js')
const { date, positive } = await import('../src/validators/common.validator.js')
const domainRouters = {
  health: (await import('../src/routers/health.router.js')).healthRouter,
  auth: (await import('../src/routers/auth.router.js')).authRouter,
  identity: (await import('../src/routers/identity.router.js')).identityRouter,
  cms: (await import('../src/routers/cms.router.js')).cmsRouter,
  academics: (await import('../src/routers/academics.router.js')).academicsRouter,
  student: (await import('../src/routers/student.router.js')).studentRouter,
  teacher: (await import('../src/routers/teacher.router.js')).teacherRouter,
  family: (await import('../src/routers/family.router.js')).familyRouter,
}
const guardianModelPaths = {
  Application: ['guardianAssociationVersion', 'guardianAssociation', 'guardianNewAuthorization', 'guardianLegacyPaymentId', 'guardianParentId'],
  Payment: ['admissionClaimId', 'admissionAssociationVersion'],
}

test('native metadata matches the frozen V4 public contract', () => {
  assert.equal(baseline.contract.length, 163)
  assertContractParity(contract, baseline, additions)
})

test('one API mount serves eight ordered native groups with V4 paths and limiter positions', () => {
  assert.equal(baseline.routes.length, 163)
  assertApiMount(app, router)
  const routes = inspectRoutes(router, domainRouters)
  assertRuntimeParity(routes, contract, baseline, additions)
})

test('legacy model fingerprints and the D16 lifecycle schema match their approved deltas', () => {
  const providerIdentity = mongoose.models.Media.schema.path('providerIdentity')
  assert.equal(providerIdentity.options.required, false)
  assert.equal(providerIdentity.options.select, false)
  assert.equal(providerIdentity.schema.options._id, false)
  assert.equal(providerIdentity.schema.options.strict, 'throw')
  assert.deepEqual(Object.keys(providerIdentity.schema.paths).sort(), ['accountScope', 'assetId', 'deliveryType', 'resourceType'])
  for (const field of Object.values(providerIdentity.schema.paths)) {
    assert.equal(field.instance, 'String')
    assert.equal(field.options.required, true)
    assert.equal(field.options.cast, false)
  }
  assert.deepEqual(providerIdentity.schema.path('resourceType').enumValues, ['image'])
  assert.deepEqual(providerIdentity.schema.path('deliveryType').enumValues, ['upload'])
  for (const name of ['accountScope', 'assetId'])
    assert.deepEqual(providerIdentity.schema.path(name).options.match, /^[a-zA-Z0-9_-]{1,128}$/)

  assertLifecycleModels()
  assertGuardianModels()
  const actual = inspectModels(mongoose, baseline.fingerprints)
  const { Application, FeeStructure } = mongoose.models
  const application = actual.models.find(({ name }) => name === 'Application')
  const submissionKeyHash = Application.schema.path('submissionKeyHash')
  assert.equal(submissionKeyHash.instance, 'String')
  assert.equal(submissionKeyHash.options.cast, false)
  assert.equal(submissionKeyHash.options.select, false)
  assert.equal(submissionKeyHash.options.required, false)
  assert.equal(submissionKeyHash.defaultValue, undefined)
  assert.deepEqual(submissionKeyHash.options.match, /^[a-f0-9]{64}$/)
  const sample = new Application({
    sessionId: '1'.repeat(24), classId: '2'.repeat(24), studentName: 'Synthetic Student',
    guardianName: 'Synthetic Guardian', email: 'synthetic@example.invalid', status: 'submitted',
    submissionKeyHash: 'a'.repeat(64), tokenHash: 'b'.repeat(64), note: 'Internal note',
  })
  assert.equal(sample.validateSync(), undefined)
  for (const invalid of [null, 'A'.repeat(64), 'a'.repeat(63), 'a'.repeat(65), 10]) {
    sample.submissionKeyHash = invalid
    assert.ok(sample.validateSync().errors.submissionKeyHash)
  }
  sample.submissionKeyHash = 'a'.repeat(64)
  const { transform } = application.schemaOptions.toJSON
  const sharedTransform = FeeStructure.schema.options.toJSON.transform
  const internal = { submissionKeyHash: 'a'.repeat(64), tokenHash: 'b'.repeat(64),
    passwordHash: 'synthetic', __v: 1, vectors: [1], note: 'Internal note' }
  assert.deepEqual(transform(sample, { ...internal }), { note: 'Internal note' })
  assert.deepEqual(transform(sample, { note: 'Internal note' }), sharedTransform(sample, { note: 'Internal note' }))
  application.schemaOptions.toJSON = { ...application.schemaOptions.toJSON, transform: sharedTransform }
  assert.equal(application.paths.filter(({ field }) => field === 'submissionKeyHash').length, 1)
  application.paths = application.paths.filter(({ field }) => field !== 'submissionKeyHash')
  assert.deepEqual(application.indexes.pop(), {
    keys: [['submissionKeyHash', 1]],
    options: {
      name: 'application_submission_key_hash_unique', unique: true,
      partialFilterExpression: { submissionKeyHash: { $type: 'string' } },
    },
  })
  assert.deepEqual(actual.models.find(({ name }) => name === 'Login').indexes.pop(), {
    keys: [['userId', 1]], options: { partialFilterExpression: { archived: false } },
  })
  assert.deepEqual(actual.models.find(({ name }) => name === 'Media').indexes.pop(), {
    keys: [['archived', 1], ['createdAt', -1], ['_id', -1]], options: {},
  })
  assert.deepEqual(actual.models.find(({ name }) => name === 'Enquiry').indexes.splice(-3), [
    { keys: [['email', 1], ['createdAt', -1], ['_id', -1]], options: {} },
    { keys: [['archived', 1], ['createdAt', -1], ['_id', -1]], options: {} },
    { keys: [['createdAt', -1], ['_id', -1]], options: {} },
  ])
  const invoice = actual.models.find(({ name }) => name === 'Invoice')
  const issuancePaths = { issuedById: 'ObjectId', issuanceKeyHash: 'String', issuanceRequestHash: 'String' }
  for (const [field, instance] of Object.entries(issuancePaths)) {
    const path = invoice.paths.find((item) => item.field === field)
    assert.equal(path.instance, instance)
    assert.equal(path.options.select, false)
    assert.equal(path.options.required, false)
  }
  const issuanceFields = Object.fromEntries(Object.keys(issuancePaths).map((field) => [field, 'synthetic']))
  assert.deepEqual(invoice.schemaOptions.toJSON.transform({}, {
    ...issuanceFields, passwordHash: 'synthetic', tokenHash: 'synthetic', __v: 1, note: 'Internal note',
  }), { note: 'Internal note' })
  invoice.schemaOptions.toJSON = { ...invoice.schemaOptions.toJSON, transform: sharedTransform }
  invoice.paths = invoice.paths.filter(({ field }) => !Object.hasOwn(issuancePaths, field))
  assert.deepEqual(invoice.indexes.splice(-4), [
    { keys: [['issuedById', 1], ['issuanceKeyHash', 1]], options: {
      name: 'invoice_issuance_key_unique', unique: true,
      partialFilterExpression: { issuedById: { $type: 'objectId' }, issuanceKeyHash: { $type: 'string' } },
    } },
    { keys: [['studentId', 1], ['createdAt', -1], ['_id', -1]], options: { name: 'invoice_student_created' } },
    { keys: [['studentId', 1], ['dueDate', 1], ['_id', 1]], options: { name: 'invoice_student_due' } },
    { keys: [['studentId', 1], ['paid', 1], ['archived', 1], ['amountPaise', 1]], options: { name: 'invoice_student_totals' } },
  ])
  assert.deepEqual(actual.models.find(({ name }) => name === 'Payment').indexes.pop(), {
    keys: [['payerId', 1], ['createdAt', -1], ['_id', -1]], options: { name: 'payment_payer_created' },
  })
  const payment = actual.models.find(({ name }) => name === 'Payment')
  payment.schemaOptions.toJSON = { ...payment.schemaOptions.toJSON, transform: sharedTransform }
  // Project Zod metadata to its public JSON form before encoding model values.
  actual.sharedValidatorDependencies = JSON.parse(JSON.stringify({
    date: z.toJSONSchema(date, { io: 'input' }),
    positive: z.toJSONSchema(positive, { io: 'input' }),
  }))
  const expected = globalThis.structuredClone(baseline.fingerprints)
  const encoded = normalizeEncoded(rawToEncoded(actual))
  const passwordPath = ({ models }) => models.find(({ name }) => name === 'User')
    .paths.find(({ field }) => field === 'passwordHash')
  const currentPassword = passwordPath(encoded)
  const historicalPassword = passwordPath(expected)
  // The path remains required when the account is interactive. The validator
  // descriptor and its position, rather than its captured condition, stay in parity.
  assert.equal(currentPassword.options.required, false)
  assert.equal(historicalPassword.options.required, true)
  assert.equal(historicalPassword.originalRequired, true)
  const requiredCondition = currentPassword.originalRequired[MARKER]
  assert.equal(requiredCondition.kind, 'function')
  assert.equal(requiredCondition.name, 'requiresPassword')
  currentPassword.options.required = historicalPassword.options.required
  currentPassword.originalRequired = historicalPassword.originalRequired
  assert.deepEqual(encoded, expected)
})

function assertGuardianModels() {
  const { Application, Payment, IdentityClaim } = mongoose.models
  const existing = Application.schema.path('guardianAssociation')
  assert.equal(existing.options.select, false)
  assert.equal(existing.schema.options._id, false)
  assert.deepEqual(Object.keys(existing.schema.paths).sort(),
    ['evidenceRef', 'method', 'parentId', 'parentIdentityRevision', 'validUntil', 'verifiedAt', 'verifiedBy'].sort())
  assert.deepEqual(existing.schema.path('method').enumValues, ['in-person', 'school-record'])
  assert.equal(Application.schema.path('guardianNewAuthorization').options.select, false)
  assert.equal(Application.schema.path('guardianLegacyPaymentId').options.select, false)
  assert.equal(Application.schema.path('guardianParentId').options.ref, 'User')
  assert.equal(Application.schema.path('guardianAssociationVersion').defaultValue, undefined)
  assert.equal(Payment.schema.path('admissionClaimId').options.select, false)
  assert.equal(Payment.schema.path('admissionClaimId').options.ref, 'IdentityClaim')
  assert.equal(Payment.schema.path('admissionAssociationVersion').options.select, false)
  const fields = { guardianAssociation: {}, guardianNewAuthorization: {}, guardianLegacyPaymentId: 'synthetic' }
  assert.deepEqual(Application.schema.options.toJSON.transform({}, { ...fields }), {})
  assert.deepEqual(Payment.schema.options.toJSON.transform({}, {
    admissionClaimId: 'synthetic', admissionAssociationVersion: 2,
  }), {})
  assert.equal(IdentityClaim.schema.path('emailKey').options.select, false)
  assert.equal(IdentityClaim.schema.path('emailKey').options.immutable, true)
  assert.deepEqual(IdentityClaim.schema.path('state').enumValues,
    ['idle', 'reserved', 'dispatching', 'unknown', 'order-created', 'captured'])
  assert.deepEqual(IdentityClaim.schema.indexes(), [
    [{ emailKey: 1 }, { unique: true }],
    ...['applicationId', 'paymentId', 'guardianParentId'].map((field) => [
      { [field]: 1 }, { unique: true, partialFilterExpression: { [field]: { $type: 'objectId' } } },
    ]),
  ])
}

function assertLifecycleModels() {
  const { User, Login, Enquiry, AccountActionToken, EmailOutbox, AuthRateBucket, Invoice } = mongoose.models
  assert.deepEqual(Object.keys(mongoose.models), [...baseline.fingerprints.modelOrder, ...lifecycleDelta.added, 'IdentityClaim'])
  const schemas = {
    User: { activationState: 'String', activatedAt: 'Date', emailVerifiedAt: 'Date',
      pendingEmail: 'Embedded', identityRevision: 'Number' },
    Login: { rotation: 'Number' },
    Enquiry: { submissionKeyHash: 'String', recoveryTokenHash: 'String' },
  }
  for (const [name, fields] of Object.entries(lifecycleDelta.paths)) {
    assert.deepEqual(Object.keys(schemas[name]).sort(), [...fields].sort())
    for (const field of fields) {
      const path = mongoose.models[name].schema.path(field)
      assert.equal(path.instance, schemas[name][field])
      assert.equal(path.options.required, false)
    }
  }
  assert.deepEqual(User.schema.path('activationState').enumValues, ['pending', 'active'])
  assert.equal(User.schema.path('pendingEmail').options.select, false)
  assert.equal(User.schema.path('passwordHash').instance, 'String')
  assert.equal(User.schema.path('passwordHash').options.select, false)
  const sample = { name: 'Synthetic', role: 'student', email: 'synthetic@example.invalid' }
  assert.ok(new User(sample).validateSync().errors.passwordHash)
  assert.ok(new User({ ...sample, activationState: 'active' }).validateSync().errors.passwordHash)
  assert.equal(new User({ ...sample, activationState: 'pending' }).validateSync(), undefined)
  assert.equal(Login.schema.path('rotation').options.min, 0)
  for (const field of lifecycleDelta.paths.Enquiry) assert.equal(Enquiry.schema.path(field).options.select, false)
  const internal = { passwordHash: 'synthetic', tokenHash: 'synthetic', __v: 1, vectors: [1] }
  const original = Invoice.schema.options.toJSON.transform
  assert.deepEqual(User.schema.options.toJSON.transform({}, {
    ...internal, activationState: 'pending', activatedAt: new Date(), emailVerifiedAt: new Date(),
    pendingEmail: {}, identityRevision: 1,
  }), original({}, { ...internal }))
  assert.deepEqual(Enquiry.schema.options.toJSON.transform({}, {
    ...internal, submissionKeyHash: 'synthetic', recoveryTokenHash: 'synthetic',
  }), original({}, { ...internal }))
  assert.deepEqual(AccountActionToken.schema.path('purpose').enumValues, ['invite', 'password-reset', 'email-change'])
  assert.ok(AccountActionToken.schema.indexes().some(([key, options]) =>
    key.userId === 1 && key.purpose === 1 && options.unique && options.partialFilterExpression?.state === 'issued'))
  assert.equal(EmailOutbox.schema.path('payload').options.select, false)
  assert.deepEqual(EmailOutbox.schema.indexes().filter(([, options]) => options.expireAfterSeconds !== undefined)
    .map(([key]) => key), [{ purgeAt: 1 }])
  assert.deepEqual(AuthRateBucket.schema.indexes().filter(([, options]) => options.expireAfterSeconds === 0)
    .map(([key]) => key), [{ expiresAt: 1 }])
}

// Use the frozen capture format for non-JSON model values and ordered index keys.
const cmp = (a, b) => a < b ? -1 : a > b ? 1 : 0
const sorted = a => [...a].sort(cmp)
const cleanSource = fn => Function.prototype.toString.call(fn).replace(/\r\n?/g, '\n').trim()
function fail(ok, msg) { if (!ok) throw new Error(msg) }

function orderedEqual(actual, expected, label) {
  fail(actual.length === expected.length, label + ': length ' + actual.length + ' vs ' + expected.length)
  actual.forEach((v, i) => fail(v === expected[i],
    label + ': first difference at ' + (i + 1) + ', ' + v + ' vs ' + expected[i]))
}

const MARKER = '$schoolhubValue'
const special = (kind, fields = {}) => ({ [MARKER]: { kind, ...fields } })

function dataProperties(value, label) {
  fail(Object.getOwnPropertySymbols(value).length === 0, 'Symbol keys at ' + label)
  const descriptors = Object.getOwnPropertyDescriptors(value)
  for (const [k, desc] of Object.entries(descriptors)) {
    fail(Object.hasOwn(desc, 'value'), 'Unexpected accessor at ' + label + '.' + k)
  }
  return descriptors
}

function rawToEncoded(value, label = '$', active = new Set()) {
  if (value === null || ['boolean', 'string'].includes(typeof value)) return value
  if (value === undefined) return special('undefined')
  if (typeof value === 'number') {
    return Number.isFinite(value) && !Object.is(value, -0)
      ? value : special('number', { value: Object.is(value, -0) ? '-0' : String(value) })
  }
  if (typeof value === 'bigint') return special('bigint', { value: String(value) })
  if (typeof value === 'function') {
    const own = dataProperties(value, label)
    fail(typeof own.name?.value === 'string' && Number.isSafeInteger(own.length?.value)
      && own.length.value >= 0, 'Unexpected function metadata at ' + label)
    return special('function', { name: own.name.value, arity: own.length.value, source: cleanSource(value) })
  }
  fail(typeof value === 'object' && !active.has(value), 'Unsupported or circular value at ' + label)
  const proto = Object.getPrototypeOf(value)
  const own = dataProperties(value, label)
  const keys = sorted(Object.keys(own))
  if (proto === RegExp.prototype) {
    orderedEqual(keys, ['lastIndex'], 'RegExp own keys at ' + label)
    fail(Number.isSafeInteger(own.lastIndex.value) && own.lastIndex.value >= 0, 'Unexpected RegExp lastIndex at ' + label)
    return special('regexp', { source: value.source, flags: value.flags, lastIndex: own.lastIndex.value })
  }
  if (proto === Date.prototype) {
    fail(keys.length === 0, 'Unexpected Date own properties at ' + label)
    return special('date', { value: Date.prototype.toISOString.call(value) })
  }
  active.add(value)
  let encoded
  if (Array.isArray(value)) {
    fail(proto === Array.prototype && keys.every(k => k === 'length' ||
      (/^(0|[1-9]\d*)$/.test(k) && Number(k) < value.length && own[k].enumerable)),
      'Unsupported array properties at ' + label)
    encoded = Array.from({ length: value.length }, (_, i) => Object.hasOwn(own, i)
      ? rawToEncoded(own[i].value, label + '[' + i + ']', active) : special('hole'))
  } else {
    fail(proto === Object.prototype || proto === null, 'Unexpected prototype at ' + label)
    fail(keys.every(k => own[k].enumerable), 'Unexpected non-enumerable property at ' + label)
    const pairs = keys.map(k => [k, rawToEncoded(own[k].value, label + '.' + k, active)])
    // If the raw object owns the marker, escape its properties as ordered pairs.
    // Otherwise ordinary objects (including MongoDB operators) remain ordinary JSON objects.
    encoded = Object.hasOwn(value, MARKER) ? special('object', { entries: pairs }) : Object.fromEntries(pairs)
  }
  active.delete(value)
  return encoded
}

function sortedObject(entries) {
  return Object.fromEntries([...entries].sort(([a], [b]) => cmp(a, b)))
}

// Accepts JSON.parse output only. It validates wire descriptors, then sorts keys
// without applying any raw-value escaping or adding another layer of descriptors.
function normalizeEncoded(value, label = '$', arrayItem = false) {
  if (value === null || ['boolean', 'string'].includes(typeof value)) return value
  if (typeof value === 'number') {
    fail(Number.isFinite(value) && !Object.is(value, -0), 'Unencoded number at ' + label)
    return value
  }
  fail(value && typeof value === 'object', 'Invalid encoded JSON value at ' + label)
  if (Array.isArray(value)) return value.map((v, i) => normalizeEncoded(v, label + '[' + i + ']', true))
  if (!Object.hasOwn(value, MARKER)) {
    return sortedObject(Object.entries(value).map(([k, v]) => [k, normalizeEncoded(v, label + '.' + k)]))
  }
  const valid = condition => fail(condition, 'Invalid wire descriptor at ' + label)
  valid(Object.keys(value).length === 1)
  const d = value[MARKER]
  valid(d && typeof d === 'object' && !Array.isArray(d))
  const exact = (...keys) => valid(Object.keys(d).length === keys.length + 1 &&
    Object.hasOwn(d, 'kind') && keys.every(k => Object.hasOwn(d, k)))
  let fields = d
  switch (d.kind) {
    case 'undefined': exact(); break
    case 'hole': exact(); valid(arrayItem); break
    case 'number': exact('value'); valid(['NaN', 'Infinity', '-Infinity', '-0'].includes(d.value)); break
    case 'bigint': exact('value'); valid(typeof d.value === 'string' && /^(0|-?[1-9]\d*)$/.test(d.value)); break
    case 'function':
      exact('name', 'arity', 'source')
      valid(typeof d.name === 'string' && typeof d.source === 'string' && d.source.length > 0 &&
        Number.isSafeInteger(d.arity) && d.arity >= 0 && !Object.is(d.arity, -0))
      break
    case 'regexp': {
      exact('source', 'flags', 'lastIndex')
      valid(typeof d.source === 'string' && typeof d.flags === 'string' &&
        Number.isSafeInteger(d.lastIndex) && d.lastIndex >= 0 && !Object.is(d.lastIndex, -0))
      const re = new RegExp(d.source, d.flags)
      valid(re.source === d.source && re.flags === d.flags)
      break
    }
    case 'date':
      exact('value')
      valid(typeof d.value === 'string' && new Date(d.value).toISOString() === d.value)
      break
    case 'object': {
      exact('entries')
      valid(Array.isArray(d.entries))
      let previous
      let hasMarker = false
      const entries = d.entries.map((entry, i) => {
        valid(Array.isArray(entry) && entry.length === 2 && typeof entry[0] === 'string')
        const [k, v] = entry
        valid(previous === undefined || cmp(previous, k) < 0)
        previous = k
        hasMarker ||= k === MARKER
        return [k, normalizeEncoded(v, label + '.entries[' + i + '][1]')]
      })
      valid(hasMarker)
      fields = { kind: d.kind, entries }
      break
    }
    default: valid(false)
  }
  return { [MARKER]: sortedObject(Object.entries(fields)) }
}

function selectedRecord(value,path) {
  fail(value && typeof value==='object' && !Array.isArray(value),path+': expected metadata record')
  const own=dataProperties(value,path)
  return Object.fromEntries(Object.entries(own).map(([k,d])=>{
    fail(d.enumerable,path+'.'+k+': unexpected hidden field in selected model metadata')
    return [k,d.value]
  }))
}
function inspectModels(mongoose, baselineRegistry) {
  const actual=mongoose.models
  const legacyNames = Object.keys(actual).filter(name => !lifecycleDelta.added.includes(name) && name !== 'IdentityClaim')
  orderedEqual(sorted(legacyNames),sorted(baselineRegistry.models.map(x=>x.name)),'Mongoose legacy registry names')
  const settings = [
    'strict','strictQuery','optimisticConcurrency','timestamps','versionKey',
    'toJSON','toObject','id','_id','autoIndex','autoCreate','autoSearchIndex',
    'collection','bufferCommands','bufferTimeoutMS','minimize','selectPopulatedPaths',
    'discriminatorKey','shardKey','validateBeforeSave','validateModifiedOnly',
    'typeKey','read','writeConcern','collation','capped','skipVersioning',
  ]
  const knownTypes = new Set(['Array','String','Number','Boolean','Date','ObjectId'])
  function fp(pathType, name, depth=0) {
    fail(depth<8 && pathType?.options && knownTypes.has(pathType.instance) &&
      Array.isArray(pathType.validators) && Array.isArray(pathType.getters) &&
      Array.isArray(pathType.setters),'Incomplete or unsupported SchemaType at '+name)
    const opt=selectedRecord(pathType.options,name+'.options')
    const child=pathType.getEmbeddedSchemaType?.()
    if (pathType.instance==='Array') fail(child,'Missing embedded array fingerprint at '+name)
    if (pathType.schema) throw new Error('Unexpected nested schema type at '+name)
    const validators=pathType.validators.map((v,i)=>{
      const record=selectedRecord(v,name+'.validators['+i+']')
      fail(record.validator && ['function','object'].includes(typeof record.validator),
        'Unsupported validator descriptor at '+name)
      return record
    })
    return {
      instance:pathType.instance,constructor:pathType.constructor.name,options:opt,
      required:pathType.isRequired,originalRequired:pathType.originalRequiredValue,
      default:pathType.defaultValue,enumValues:pathType.enumValues,ref:opt.ref,refPath:opt.refPath,
      select:opt.select,selected:pathType.selected,unique:opt.unique,sparse:opt.sparse,
      validators,getters:[...pathType.getters],setters:[...pathType.setters],
      embedded:child?fp(child,name+'[]',depth+1):null,
    }
  }
  return {
    modelOrder:legacyNames,
    models:baselineRegistry.models.map(mapping=>{
      const {name,collection}=mapping
      const m=actual[name], s=m.schema
      fail(m.modelName===name && m.collection.collectionName===collection,
        'C2 model/collection difference for '+name)
      fail(s.options.strict==='throw' && s.options.timestamps===true &&
        s.options.optimisticConcurrency===true && typeof s.options.toJSON?.transform==='function',
        'Incomplete shared schema options or redaction: '+name)
      const paths=Object.entries(s.paths)
        // The approved embedded identity is verified separately before comparing the existing fields.
        .filter(([field]) => name !== 'Media' || field !== 'providerIdentity')
        .filter(([field]) => !lifecycleDelta.paths[name]?.includes(field))
        .filter(([field]) => !guardianModelPaths[name]?.includes(field))
        .map(([field, path])=>({field,...fp(path,name+'.'+field)}))
      for (const required of ['_id','archived','archiveReason','updatedAt','createdAt','__v']) {
        fail(paths.some(x=>x.field===required),'Missing shared schema path '+name+'.'+required)
      }
      const indexes=s.indexes().map(([k,o])=>{
        fail(k && typeof k==='object' && o && typeof o==='object','Incomplete index descriptor '+name)
        return { keys:Object.entries(k), options:o }
      })
      const schemaOptions = Object.fromEntries(settings.map(k=>[k,s.options[k]]))
      if (name === 'User' || name === 'Enquiry') {
        schemaOptions.toJSON = { ...schemaOptions.toJSON, transform: actual.FeeStructure.schema.options.toJSON.transform }
      }
      return {name, collection, paths, schemaOptions, indexes}
    }),
  }
}
