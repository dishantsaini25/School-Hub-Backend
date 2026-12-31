import { model } from '../utils/schema.util.js'

export const Enquiry = model('Enquiry', { name: String, email: String, message: String }, [], [
  [{ email: 1, createdAt: -1, _id: -1 }, {}],
  [{ archived: 1, createdAt: -1, _id: -1 }, {}],
  [{ createdAt: -1, _id: -1 }, {}],
])
