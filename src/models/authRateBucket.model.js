import mongoose from 'mongoose'

const schema = new mongoose.Schema({
  _id: String,
  count: { type: Number, required: true, min: 1 },
  expiresAt: { type: Date, required: true },
}, { strict: 'throw', versionKey: false })

schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })

export const AuthRateBucket = mongoose.model('AuthRateBucket', schema)
