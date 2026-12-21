import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import mongoose from 'mongoose'
import { contract } from './src/contracts/index.js'
import './src/models/index.js'

const apiFields = ['method', 'path', 'access', 'status', 'output', 'body', 'query', 'list']
const formTypes = new Set(['string', 'integer', 'number', 'boolean', 'array', 'object', 'null'])
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const isText = (value) => typeof value === 'string' && value.trim().length > 0

function checkSchema(schema, label) {
  if (!isRecord(schema) || schema.type !== 'object' || !isRecord(schema.properties) ||
      !Object.values(schema.properties).every(isRecord)) {
    throw new Error(label + ' must declare an object schema with properties')
  }
  if (Object.hasOwn(schema, 'required') &&
      (!Array.isArray(schema.required) || new Set(schema.required).size !== schema.required.length ||
        !schema.required.every((name) => typeof name === 'string' && Object.hasOwn(schema.properties, name)))) {
    throw new Error(label + ' has an invalid required field list')
  }
}

function extractForms() {
  if (!Array.isArray(contract) || !contract.length) throw new Error('The API contract is empty')
  const keys = new Set()
  const forms = []
  for (const [index, row] of contract.entries()) {
    if (!isRecord(row) || Object.keys(row).length !== apiFields.length ||
        !apiFields.every((field) => Object.hasOwn(row, field))) {
      throw new Error('API operation ' + (index + 1) + ' must have the eight contract fields')
    }
    const { method, path, access, status, output, body, query, list } = row
    if (!isText(method) || !/^[A-Z]+$/.test(method) || typeof path !== 'string' || !path.startsWith('/') ||
        !isText(access) || !Number.isInteger(status) || status < 100 || status > 599 ||
        !isText(output) || typeof list !== 'boolean') {
      throw new Error('API operation ' + (index + 1) + ' has invalid contract metadata')
    }
    const key = method + ' ' + path
    if (keys.has(key)) throw new Error('Duplicate API operation ' + key)
    keys.add(key)
    checkSchema(body, key + ' body')
    checkSchema(query, key + ' query')
    if (method !== 'POST' && method !== 'PATCH') continue

    const fields = Object.entries(body.properties).map(([name, field]) => {
      if (!formTypes.has(field.type) ||
          (Object.hasOwn(field, 'format') && !isText(field.format)) ||
          (Object.hasOwn(field, 'enum') && !Array.isArray(field.enum)) ||
          ['minimum', 'maximum'].some((bound) => Object.hasOwn(field, bound) && !Number.isFinite(field[bound]))) {
        throw new Error(key + ' has unsupported form metadata for ' + name)
      }
      return [name, {
        type: field.format || field.type,
        options: field.enum,
        required: body.required?.includes(name),
        minimum: field.minimum,
        maximum: field.maximum,
      }]
    })
    forms.push([key, Object.fromEntries(fields)])
  }
  return Object.fromEntries(forms)
}

function extractModels() {
  const names = mongoose.modelNames()
  if (!names.length) throw new Error('The model registry is empty')
  return names.map((name) => {
    const { schema } = mongoose.model(name)
    const fields = Object.entries(schema.paths).map(([field, path]) => {
      if (!isText(path.instance) || !isRecord(path.options)) {
        throw new Error('Invalid model field ' + name + '.' + field)
      }
      return [field, path.instance, path.options.ref, path.isRequired, path.enumValues, path.options.default]
    })
    const indexes = schema.indexes()
    if (!fields.length || !indexes.every((pair) =>
      Array.isArray(pair) && pair.length === 2 && pair.every(isRecord))) {
      throw new Error('Invalid schema metadata for model ' + name)
    }
    return { name, fields, indexes }
  })
}

try {
  const directory = process.argv[2] || 'docs'
  const forms = extractForms()
  const models = extractModels()
  // Serialize every payload before creating the directory or touching its files.
  const files = Object.entries({ api: contract, models, forms }).map(([name, data]) =>
    [name + '.json', JSON.stringify(data, null, 2) + '\n'])
  mkdirSync(directory, { recursive: true })
  for (const [name, json] of files) writeFileSync(join(directory, name), json, 'utf8')
  console.log(`Exported ${contract.length} API operations, ${models.length} models and ${Object.keys(forms).length} forms to ${directory}`)
} catch (error) {
  console.error('Metadata export failed. ' + error.message)
  process.exitCode = 1
}
