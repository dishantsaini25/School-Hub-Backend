import { choice, model, ref } from '../utils/schema.util.js'
import { user } from '../utils/modelRefs.util.js'

const revision = { type: Number, min: 0, validate: Number.isSafeInteger }
const uniqueWhileHeld = (field) => [{ [field]: 1 }, {
  unique: true, partialFilterExpression: { [field]: { $type: 'objectId' } },
}]

// An idle row remains as a serialization point even when the address has no User.
export const IdentityClaim = model('IdentityClaim', {
  emailKey: { type: String, immutable: true, select: false },
  state: { ...choice(['idle', 'reserved', 'dispatching', 'unknown', 'order-created', 'captured']), default: 'idle' },
  revision: { ...revision, default: 0 },
  'applicationId?': ref('Application'),
  'invoiceId?': ref('Invoice'),
  'paymentId?': ref('Payment'),
  'associationVersion?': revision,
  'guardianParentId?': user,
  'guardianIdentityRevision?': revision,
  'reservedAt?': Date,
  'dispatchStartedAt?': Date,
}, [], [
  [{ emailKey: 1 }, { unique: true }],
  uniqueWhileHeld('applicationId'),
  uniqueWhileHeld('paymentId'),
  uniqueWhileHeld('guardianParentId'),
])

const { transform } = IdentityClaim.schema.options.toJSON
IdentityClaim.schema.set('toJSON', {
  ...IdentityClaim.schema.options.toJSON,
  transform(doc, output) {
    delete output.emailKey
    return transform(doc, output)
  },
})
