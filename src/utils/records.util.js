import { check } from './error.util.js'

export const same = (a, b) => String(a) === String(b)

export const active = { archived: false }
export async function one(Model, filter) {
  return check(
    await Model.findOne({ ...filter, ...active }),
    404,
    'Record unavailable',
  )
}
export const get = (Model, key) => one(Model, { _id: key })
