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
    'issuedById?': { ...user, select: false },
    'issuanceKeyHash?': { type: String, select: false, match: /^[a-f0-9]{64}$/ },
    'issuanceRequestHash?': { type: String, select: false, match: /^[a-f0-9]{64}$/ },
  },
  [],
  // The sparse key prevents repeat admission invoices. Manual student invoices omit this key.
  [
    [{ applicationId: 1 }, { unique: true, sparse: true }],
    [{ issuedById: 1, issuanceKeyHash: 1 }, {
      name: 'invoice_issuance_key_unique',
      unique: true,
      partialFilterExpression: { issuedById: { $type: 'objectId' }, issuanceKeyHash: { $type: 'string' } },
    }],
    [{ studentId: 1, createdAt: -1, _id: -1 }, { name: 'invoice_student_created' }],
    [{ studentId: 1, dueDate: 1, _id: 1 }, { name: 'invoice_student_due' }],
    [{ studentId: 1, paid: 1, archived: 1, amountPaise: 1 }, { name: 'invoice_student_totals' }],
  ],
)

const { transform } = Invoice.schema.options.toJSON
Invoice.schema.set('toJSON', {
  ...Invoice.schema.options.toJSON,
  transform(doc, output) {
    delete output.issuedById
    delete output.issuanceKeyHash
    delete output.issuanceRequestHash
    return transform(doc, output)
  },
})
