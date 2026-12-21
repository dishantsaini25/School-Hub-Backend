import { id, date, positive, password, reason, text, pages } from '../validators/common.validator.js'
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

export const listChildInvoicesSchema = {
  body: z.strictObject({}),
  query: z.strictObject({}),
}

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

export const listParentPaymentsSchema = {
  body: z.strictObject({}),
  query: z.strictObject({}),
}

export const listFeeStructuresSchema = {
  body: z.strictObject({}),
  query: z.strictObject(pages),
}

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

export const listInvoicesSchema = {
  body: z.strictObject({}),
  query: z.strictObject(pages),
}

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

export const getApplicationStatusSchema = {
  body: z.strictObject({}),
  query: z.strictObject({}),
}

export const listApplicationsSchema = {
  body: z.strictObject({}),
  query: z.strictObject(pages),
}

export const reviewApplicationSchema = {
  body: z.strictObject({ status: z.enum(['approved', 'rejected']), note: text }),
  query: z.strictObject({}),
}

export const enrollApplicationSchema = {
  body: z.strictObject({
    sectionId: id,
    rollNo: text,
    studentEmail: email,
    studentPassword: password,
    parentPassword: password,
  }),
  query: z.strictObject({}),
}

export const queryPolicySchema = {
  body: z.strictObject({ question: z.string().trim().min(3).max(500) }),
  query: z.strictObject({}),
}

export const createPaymentOrderSchema = {
  body: z.strictObject({ invoiceId: id }),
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
