import { Schema } from 'mongoose'
import { model } from '../utils/schema.util.js'

export const providerIdentityToken = /^[a-zA-Z0-9_-]{1,128}$/
const providerIdentitySchema = new Schema({
  accountScope: { type: String, cast: false, required: true, match: providerIdentityToken },
  assetId: { type: String, cast: false, required: true, match: providerIdentityToken },
  resourceType: { type: String, cast: false, required: true, enum: ['image'] },
  deliveryType: { type: String, cast: false, required: true, enum: ['upload'] },
}, { _id: false, strict: 'throw' })

export const Media = model('Media', {
  url: String,
  publicId: String,
  'providerIdentity?': {
    type: providerIdentitySchema,
    select: false,
    validate: { validator: (value) => value !== null, message: 'Provider identity must be complete or absent' },
  },
}, [], [
  // Catalog pages filter by visibility and break creation-time ties by ID.
  [{ archived: 1, createdAt: -1, _id: -1 }, {}],
])
