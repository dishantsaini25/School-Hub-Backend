import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { devNull } from 'node:os'
import test from 'node:test'
import mongoose from 'mongoose'

import { readFileSync } from 'node:fs'
import { z } from 'zod'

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


const baseline = JSON.parse(readFileSync(new URL('./fixtures/v4-baseline.json', import.meta.url), 'utf8'))
// Import metadata first so an accidental model import cannot hide behind an already populated registry.
const { contract } = await import('../src/contracts/index.js')
const { app } = await import('../src/app.js')
const { router } = await import('../src/routers/index.js')
const { date, positive } = await import('../src/validators/common.validator.js')

test('native metadata matches the frozen V4 public contract', () => {
  assert.equal(contract.length, 163)
  assert.deepEqual(JSON.parse(JSON.stringify(contract)), baseline.contract)
})

test('one API mount serves eight ordered native groups with V4 paths and limiter positions', () => {
  const mounts = app.router.stack.filter(layer => layer.handle === router)
  assert.equal(mounts.length, 1)
  const [match] = mounts[0].matchers
  assert.equal(match('/api/v1/health').path, '/api/v1')
  assert.equal(match('/health'), false)
  assert.equal(router.stack.length, 8)
  const routes = router.stack.flatMap(group => {
    assert.equal(group.slash, true)
    return group.handle.stack.map(({ route }) => {
      assert.equal(typeof route.path, 'string')
      const methods = Object.keys(route.methods)
      assert.equal(methods.length, 1)
      const rateLimitPositions = route.stack.flatMap(({ handle }, index) =>
        typeof handle.resetKey === 'function' ? [index + 1] : [],
      )
      assert.equal(route.stack.length, 3 + rateLimitPositions.length)
      return { method: methods[0].toUpperCase(), path: route.path, rateLimitPositions }
    })
  })
  assert.equal(new Set(routes.map(({ method, path }) => method + ' ' + path)).size, 163)
  assert.deepEqual(routes, baseline.routes)
})

test('registry order, collections, schema options, validators and indexes match V4', () => {
  const actual = inspectModels(mongoose, baseline.fingerprints)
  // Project Zod metadata to its public JSON form before encoding model values.
  actual.sharedValidatorDependencies = JSON.parse(JSON.stringify({
    date: z.toJSONSchema(date, { io: 'input' }),
    positive: z.toJSONSchema(positive, { io: 'input' }),
  }))
  assert.deepEqual(normalizeEncoded(rawToEncoded(actual)), baseline.fingerprints)
})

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
  orderedEqual(sorted(Object.keys(actual)),sorted(baselineRegistry.models.map(x=>x.name)),'Mongoose registry names')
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
    modelOrder:Object.keys(actual),
    models:baselineRegistry.models.map(mapping=>{
      const {name,collection}=mapping
      const m=actual[name], s=m.schema
      fail(m.modelName===name && m.collection.collectionName===collection,
        'C2 model/collection difference for '+name)
      fail(s.options.strict==='throw' && s.options.timestamps===true &&
        s.options.optimisticConcurrency===true && typeof s.options.toJSON?.transform==='function',
        'Incomplete shared schema options or redaction: '+name)
      const paths=Object.entries(s.paths).map(([field, path])=>({field,...fp(path,name+'.'+field)}))
      for (const required of ['_id','archived','archiveReason','updatedAt','createdAt','__v']) {
        fail(paths.some(x=>x.field===required),'Missing shared schema path '+name+'.'+required)
      }
      const indexes=s.indexes().map(([k,o])=>{
        fail(k && typeof k==='object' && o && typeof o==='object','Incomplete index descriptor '+name)
        return { keys:Object.entries(k), options:o }
      })
      return {name, collection, paths, schemaOptions:Object.fromEntries(settings.map(k=>[k,s.options[k]])), indexes}
    }),
  }
}
