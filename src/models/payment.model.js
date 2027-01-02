import { model, ref, choice } from '../utils/schema.util.js'
import { user } from '../utils/modelRefs.util.js'

// An invoice can have only one payment record, even while its provider identifiers are pending.
export const Payment = model('Payment', {
  invoiceId: { ...ref('Invoice'), unique: true },
  'payerId?': user,
  'orderId?': { type: String, unique: true, sparse: true },
  'providerId?': { type: String, unique: true, sparse: true },
  status: choice(['creating', 'created', 'paid']),
  'paidAt?': Date,
  'admissionClaimId?': { ...ref('IdentityClaim'), select: false },
  'admissionAssociationVersion?': { type: Number, min: 0, validate: Number.isSafeInteger, select: false },
}, [], [[{ payerId: 1, createdAt: -1, _id: -1 }, { name: 'payment_payer_created' }]])

const { transform } = Payment.schema.options.toJSON
Payment.schema.set('toJSON', {
  ...Payment.schema.options.toJSON,
  transform(doc, output) {
    delete output.admissionClaimId
    delete output.admissionAssociationVersion
    return transform(doc, output)
  },
})
