import { model, ref, choice } from '../utils/schema.util.js'
import { user } from '../utils/modelRefs.util.js'

export const Payment = model('Payment', {
  invoiceId: { ...ref('Invoice'), unique: true },
  'payerId?': user,
  'orderId?': { type: String, unique: true, sparse: true },
  'providerId?': { type: String, unique: true, sparse: true },
  status: choice(['creating', 'created', 'paid']),
  'paidAt?': Date,
})
