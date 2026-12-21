import { check } from '../utils/error.util.js'
import { page } from '../utils/pagination.util.js'
import { active, one } from '../utils/records.util.js'

const defaultScope = () => ({})

export async function scopedList(Model, input, scope = defaultScope) {
  return page(Model.find({ ...(await scope(input)), ...active }), input.query)
}

export async function scopedFind(Model, input, scope = defaultScope) {
  return one(Model, { ...(await scope(input)), _id: input.key })
}

// Apply patches before domain validation so checks see the complete record, including omitted fields.
export async function saveRecord(
  Model,
  input,
  { scope, validate = () => {}, after = () => {} } = {},
) {
  const doc = input.key ? await scopedFind(Model, input, scope) : new Model()
  const previous = doc.status
  if (input.key) check(Object.keys(input.body).length, 400, 'Empty edit')
  const values = { ...input.body }
  delete values.password
  doc.set(values)
  await validate(doc, input)
  await doc.save()
  await after(doc, previous)
  return doc
}

export async function archiveRecord(
  Model,
  input,
  { scope, remove = () => {} } = {},
) {
  const doc = await scopedFind(Model, input, scope)
  await remove(doc, input)
  doc.archived = true
  doc.archiveReason = input.body.reason
  return doc.save()
}
