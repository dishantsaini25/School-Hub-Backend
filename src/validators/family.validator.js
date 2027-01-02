import { id, date, positive, password, reason, text } from '../validators/common.validator.js'
import { booleanFilter, dateRange, discoverySchema, exactId, prefix, visibility } from './resourceDiscovery.validator.js'
import { email } from '../validators/identity.validator.js'
import { z } from 'zod'

const feeFields = { sessionId: id, classId: id, head: text, amountPaise: positive }

export const listChildrenSchema = {
  body: z.strictObject({}),
  query: z.strictObject({}),
}

export const listChildLeavesSchema = {
  body: z.strictObject({}),
  query: z.strictObject({}),
}

const financePage = {
  page: z.coerce.number().int().min(1).max(10000).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
}
const financeVisibility = z.enum(['active', 'archived', 'all']).optional()
const optInPage = (schema) => schema.refine(
  (query) => !Object.keys(query).length || query.page !== undefined || query.limit !== undefined,
  { path: ['page'], message: 'Include a page or limit to use finance filters' },
)

export const listChildInvoicesSchema = dateRange({
  body: z.strictObject({}),
  query: optInPage(z.strictObject({
    ...financePage, id: exactId, status: financeVisibility, paid: booleanFilter,
    dueFrom: date.optional(), dueTo: date.optional(),
    sort: z.enum(['newest', 'oldest', 'dueAsc']).optional(),
  })),
}, 'dueFrom', 'dueTo')

export const getChildDashboardSchema = {
  body: z.strictObject({}),
  query: z.strictObject({ sessionId: id.optional() }),
}

export const getChildAttendanceSchema = {
  body: z.strictObject({}),
  query: z.strictObject({ sessionId: id.optional() }),
}

export const getChildTimetableSchema = {
  body: z.strictObject({}),
  query: z.strictObject({ sessionId: id.optional() }),
}

export const getChildExamsSchema = {
  body: z.strictObject({}),
  query: z.strictObject({ sessionId: id.optional() }),
}

export const getChildResultsSchema = {
  body: z.strictObject({}),
  query: z.strictObject({ sessionId: id.optional() }),
}

export const getChildTeachersSchema = {
  body: z.strictObject({}),
  query: z.strictObject({ sessionId: id.optional() }),
}

export const getChildAssignmentsSchema = {
  body: z.strictObject({}),
  query: z.strictObject({ sessionId: id.optional() }),
}

export const getChildProgressSchema = {
  body: z.strictObject({}),
  query: z.strictObject({ sessionId: id.optional() }),
}

export const createChildLeaveSchema = {
  body: z.strictObject({ fromDate: date, toDate: date, reason: text }),
  query: z.strictObject({}),
}

export const listParentPaymentsSchema = dateRange({
  body: z.strictObject({}),
  query: optInPage(z.strictObject({
    ...financePage, status: financeVisibility,
    state: z.enum(['creating', 'created', 'paid']).optional(),
    createdFrom: date.optional(), createdTo: date.optional(),
    sort: z.enum(['newest', 'oldest']).optional(),
  })),
}, 'createdFrom', 'createdTo')

export const listFeeStructuresSchema = discoverySchema({
  ...visibility, id: exactId, sessionId: exactId, classId: exactId, q: prefix,
}, ['headAsc'])

export const getFeeStructureSchema = {
  body: z.strictObject({}),
  query: z.strictObject({}),
}

export const createFeeStructureSchema = {
  body: z.strictObject(feeFields),
  query: z.strictObject({}),
}

export const updateFeeStructureSchema = {
  body: z.strictObject(z.object(feeFields).partial().shape),
  query: z.strictObject({}),
}

export const archiveFeeStructureSchema = {
  body: z.strictObject(reason),
  query: z.strictObject({}),
}

export const listInvoicesSchema = dateRange(discoverySchema({
  id: exactId, studentId: exactId, applicationId: exactId, paid: booleanFilter,
  dueFrom: date.optional(), dueTo: date.optional(),
}, ['dueAsc']), 'dueFrom', 'dueTo')

// The fee reference determines the amount and head. Clients supply neither value.
export const createInvoiceSchema = {
  body: z.strictObject({ studentId: id, feeId: id, dueDate: date }),
  query: z.strictObject({}),
}

export const listPublicClassesSchema = {
  body: z.strictObject({}),
  query: z.strictObject({}),
}

export const createApplicationSchema = {
  body: z.strictObject({ studentName: text, guardianName: text, email, classId: id }),
  query: z.strictObject({}),
}

const submissionCredential = z.string().length(64).regex(/^[a-f0-9]{64}$/)
const submissionHeader = z.tuple([submissionCredential])
export const invoiceIssuanceHeader = submissionHeader
export const recoverInvoiceIssuanceSchema = {
  body: z.strictObject({}),
  query: z.strictObject({}),
}
export const applicationSubmissionHeaders = z.strictObject({
  'idempotency-key': submissionHeader,
  'x-status-token': submissionHeader,
}).refine(
  (headers) => headers['idempotency-key'][0] !== headers['x-status-token'][0],
  { message: 'Submission credentials must differ', path: ['x-status-token'] },
)

export const recoverApplicationSchema = {
  body: z.strictObject({}),
  query: z.strictObject({}),
}

export const getApplicationStatusSchema = {
  body: z.strictObject({}),
  query: z.strictObject({}),
}

export const listApplicationsSchema = discoverySchema({
  id: exactId, sessionId: exactId, classId: exactId,
  stage: z.enum(['submitted', 'approved', 'rejected', 'enrolled']).optional(),
})

export const reviewApplicationSchema = {
  body: z.strictObject({ status: z.enum(['approved', 'rejected']), note: text }),
  query: z.strictObject({}),
}

const associationVersion = z.int().min(0).max(Number.MAX_SAFE_INTEGER)
const evidenceRef = z.string().regex(/^(?=.*[A-Za-z])[A-Za-z0-9][A-Za-z0-9_-]{2,63}$/)
  .refine((value) => !/^(?:[A-Z]{5}[0-9]{4}[A-Z]|[A-Z][0-9]{7})$/i.test(value) &&
    !/\d{12}/.test(value.replace(/[-_]/g, '')), 'Use an opaque school reference')

export const guardianAssociationSchema = {
  body: z.strictObject({
    mode: z.enum(['existing', 'new']), expectedVersion: associationVersion, parentId: id.optional(),
    verification: z.strictObject({ method: z.enum(['in-person', 'school-record']), evidenceRef }).optional(),
    reason: reason.reason.optional(),
  }).refine((body) => body.mode === 'existing'
    ? Boolean(body.parentId && body.verification && body.reason === undefined)
    : Boolean(body.reason && body.parentId === undefined && body.verification === undefined),
  { path: ['mode'], message: 'Provide only the fields required for the selected guardian mode' }),
  query: z.strictObject({}),
}

const placement = { sectionId: id, rollNo: text, studentEmail: email }
export const enrollApplicationSchema = {
  body: z.strictObject({
    ...placement, guardianMode: z.enum(['existing', 'new']).optional(),
    expectedAssociationVersion: associationVersion.optional(),
    studentPassword: password.optional(), parentPassword: password.optional(),
  }).superRefine((body, context) => {
    if (body.guardianMode !== undefined || body.expectedAssociationVersion !== undefined) {
      if (!body.guardianMode || body.expectedAssociationVersion === undefined)
        context.addIssue({ code: 'custom', path: ['guardianMode'], message: 'Guardian mode and version are required' })
      if (body.studentPassword !== undefined || body.parentPassword !== undefined)
        context.addIssue({ code: 'custom', path: ['guardianMode'], message: 'Invitation enrollment does not accept passwords' })
    } else {
      for (const field of ['studentPassword', 'parentPassword']) {
        if (!body[field]) context.addIssue({ code: 'custom', path: [field], message: 'Invalid input: expected string, received undefined' })
      }
    }
  }),
  query: z.strictObject({}),
}

export const queryPolicySchema = {
  body: z.strictObject({ question: z.string().trim().min(3).max(500) }),
  query: z.strictObject({}),
}

export const createPaymentOrderSchema = {
  body: z.strictObject({ invoiceId: id, checkoutIntent: z.literal('new-only').optional() }),
  query: z.strictObject({}),
}

export const verifyPaymentSchema = {
  body: z.strictObject({
    razorpay_order_id: text,
    razorpay_payment_id: z.string().regex(/^pay_[a-zA-Z0-9]+$/),
    razorpay_signature: text,
  }),
  query: z.strictObject({}),
}

export const handlePaymentWebhookSchema = {
  body: z.strictObject({}),
  query: z.strictObject({}),
}

export const readPaymentReceiptSchema = {
  body: z.strictObject({}),
  query: z.strictObject({}),
}

export const readPaymentStatusSchema = {
  params: z.strictObject({ invoiceId: id }),
  body: z.strictObject({}),
  query: z.strictObject({}),
}
