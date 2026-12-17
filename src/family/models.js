import { model, ref, choice } from '../schema.js'
import { user } from '../identity/models.js'
import { sessionId, classId, sectionId } from '../academics/models.js'

export const LeaveRequest = model('LeaveRequest', {
  studentId: user,
  parentId: user,
  sectionId,
  fromDate: String,
  toDate: String,
  reason: String,
  status: choice(['pending', 'approved', 'rejected']),
  'note?': String,
})

export const Application = model('Application', {
  sessionId,
  classId,
  studentName: String,
  guardianName: String,
  email: String,
  tokenHash: { type: String, select: false },
  status: choice(['submitted', 'approved', 'rejected', 'enrolled']),
  'note?': String,
  'studentId?': user,
})

export const FeeStructure = model(
  'FeeStructure',
  { sessionId, classId, head: String, amountPaise: Number },
  ['sessionId classId head'],
)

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
  [[{ applicationId: 1 }, { unique: true, sparse: true }]],
)

export const Payment = model('Payment', {
  invoiceId: { ...ref('Invoice'), unique: true },
  'payerId?': user,
  'orderId?': { type: String, unique: true, sparse: true },
  'providerId?': { type: String, unique: true, sparse: true },
  status: choice(['creating', 'created', 'paid']),
  'paidAt?': Date,
})

export const WebhookEvent = model('WebhookEvent', {
  eventId: { type: String, unique: true },
  paymentId: ref('Payment'),
})

export const Knowledge = model('Knowledge', {
  title: String,
  category: String,
  audience: String,
  chunks: [String],
  vectors: { type: [[Number]], select: false },
  uploadedBy: user,
})
