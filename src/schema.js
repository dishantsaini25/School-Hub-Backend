import mongoose from 'mongoose'
import { z } from 'zod'

export const id = z.string().regex(/^[a-f0-9]{24}$/)
export const date = z.iso.date()
export const text = z.string().trim().min(1).max(180)
export const long = z.string().trim().min(1).max(2000)
export const positive = z.int().min(1).max(100000000)
export const reason = { reason: text }
export const password = z
  .string()
  .min(12)
  .refine((value) => Buffer.byteLength(value) <= 72, 'Maximum 72 bytes')
export const roles = ['admin', 'teacher', 'student', 'parent']
export const role = z.enum(roles)

export function check(ok, status = 400, message = 'Invalid request') {
  if (!ok) throw Object.assign(new Error(message), { http: status })
  return ok
}

export const same = (a, b) => String(a) === String(b)
const istOffsetMs = 330 * 60 * 1000
export const today = () =>
  new Date(Date.now() + istOffsetMs).toISOString().slice(0, 10)

export const active = { archived: false }
export async function one(Model, filter) {
  return check(
    await Model.findOne({ ...filter, ...active }),
    404,
    'Record unavailable',
  )
}
export const get = (Model, key) => one(Model, { _id: key })

export const ref = (name) => ({
  type: mongoose.Schema.Types.ObjectId,
  ref: name,
})
export const choice = (values) => ({ type: String, enum: values })

export function model(name, fields, keys = [], lookup = []) {
  const definition = {
    archived: { type: Boolean, default: false },
    archiveReason: String,
  }
  // Fields are required unless their name ends with a question mark.
  for (const [key, value] of Object.entries(fields)) {
    const optional = key.endsWith('?')
    const field = optional ? key.slice(0, -1) : key
    const spec = value.type ? value : { type: value }
    definition[field] = { ...spec, required: !optional }
  }

  const schema = new mongoose.Schema(definition, {
    timestamps: true,
    strict: 'throw',
    optimisticConcurrency: true,
    toJSON: {
      transform(_, output) {
        for (const key of [
          'passwordHash',
          'tokenHash',
          '__v',
          'vectors',
          'enrolledCount',
          'timetableVersion',
          'academicScheduleVersion',
        ])
          delete output[key]
        return output
      },
    },
  })

  // Each space-separated group must be unique among active records.
  for (const key of keys) {
    const index = Object.fromEntries(key.split(' ').map((field) => [field, 1]))
    schema.index(index, {
      unique: true,
      partialFilterExpression: { archived: false },
    })
  }
  for (const [index, options] of lookup) schema.index(index, options)
  return mongoose.model(name, schema)
}
