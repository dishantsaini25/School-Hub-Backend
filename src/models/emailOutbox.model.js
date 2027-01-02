import mongoose from 'mongoose'
import { choice, model, ref } from '../utils/schema.util.js'
import { user } from '../utils/modelRefs.util.js'

const encryptedPayload = new mongoose.Schema({
  keyId: { type: String, required: true },
  iv: { type: String, required: true },
  tag: { type: String, required: true },
  ciphertext: { type: String, required: true },
}, { _id: false, strict: 'throw' })

export const EmailOutbox = model('EmailOutbox', {
  eventKey: { type: String, unique: true },
  templateKey: String,
  templateVersion: Number,
  'userId?': user,
  'actionTokenId?': ref('AccountActionToken'),
  state: choice(['queued', 'leased', 'accepted', 'failed', 'ambiguous', 'cancelled']),
  attemptCount: { type: Number, min: 0 },
  nextAttemptAt: Date,
  'leaseId?': String,
  'leaseUntil?': Date,
  'dispatchStartedAt?': Date,
  providerRequestId: String,
  'providerMessageId?': String,
  'failureCode?': String,
  'acceptedAt?': Date,
  'payload?': { type: encryptedPayload, select: false },
  'payloadExpiresAt?': Date,
  purgeAt: Date,
}, [], [
  [{ state: 1, nextAttemptAt: 1, _id: 1 }, {}],
  [{ state: 1, leaseUntil: 1, _id: 1 }, {}],
  [{ purgeAt: 1 }, { expireAfterSeconds: 0 }],
])

EmailOutbox.schema.set('toJSON', { transform: (_, output) => {
  delete output.payload
  delete output.__v
  return output
} })
