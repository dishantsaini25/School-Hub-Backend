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
}, [], [[{ payerId: 1, createdAt: -1, _id: -1 }, { name: 'payment_payer_created' }]])
