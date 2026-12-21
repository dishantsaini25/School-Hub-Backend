import { model, ref } from '../utils/schema.util.js'
import { user } from '../utils/modelRefs.util.js'

export const Invoice = model(
  'Invoice',
  {
    'studentId?': user,
    'applicationId?': ref('Application'),
    head: String,
    amountPaise: Number,
    dueDate: String,
    paid: Boolean,
  },
  [],
  // The sparse key prevents repeat admission invoices. Manual student invoices omit this key.
  [[{ applicationId: 1 }, { unique: true, sparse: true }]],
)
