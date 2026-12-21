import mongoose from 'mongoose'

export const ref = (name) => ({
  type: mongoose.Schema.Types.ObjectId,
  ref: name,
})
export const choice = (values) => ({ type: String, enum: values })

// Calling this helper registers the model immediately. The registry controls first import order.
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
        for (const key of ['passwordHash', 'tokenHash', '__v', 'vectors'])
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
