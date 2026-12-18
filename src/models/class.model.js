import { model } from '../utils/schema.util.js'

export const Class = model(
  'Class',
  {
    name: String,
  },
  ['name'],
)
