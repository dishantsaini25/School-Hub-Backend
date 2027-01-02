import express from 'express'
import * as familyController from '../controllers/family.controller.js'
import { limiter } from '../middleware/rateLimit.middleware.js'
import { authorize } from '../middleware/auth.middleware.js'
import { validateRequest } from '../middleware/validate.middleware.js'
import {
  listChildrenSchema,
  listChildLeavesSchema,
  listChildInvoicesSchema,
  getChildDashboardSchema,
  getChildAttendanceSchema,
  getChildTimetableSchema,
  getChildExamsSchema,
  getChildResultsSchema,
  getChildTeachersSchema,
  getChildAssignmentsSchema,
  getChildProgressSchema,
  createChildLeaveSchema,
  listParentPaymentsSchema,
  listFeeStructuresSchema,
  getFeeStructureSchema,
  createFeeStructureSchema,
  updateFeeStructureSchema,
  archiveFeeStructureSchema,
  listInvoicesSchema,
  createInvoiceSchema,
  recoverInvoiceIssuanceSchema,
  listPublicClassesSchema,
  createApplicationSchema,
  recoverApplicationSchema,
  getApplicationStatusSchema,
  listApplicationsSchema,
  reviewApplicationSchema,
  guardianAssociationSchema,
  enrollApplicationSchema,
  queryPolicySchema,
  createPaymentOrderSchema,
  verifyPaymentSchema,
  handlePaymentWebhookSchema,
  readPaymentReceiptSchema,
  readPaymentStatusSchema,
} from '../validators/family.validator.js'

// Submission and status queries have separate quotas within the shared application limit.
export const familyRouter = express.Router()

familyRouter.get(
  '/parent/children',
  authorize('parent'),
  validateRequest(listChildrenSchema),
  familyController.listChildren,
)

familyRouter.get(
  '/parent/children/:id/leaves',
  authorize('parent'),
  validateRequest(listChildLeavesSchema),
  familyController.listChildLeaves,
)

familyRouter.get(
  '/parent/children/:id/invoices',
  authorize('parent'),
  validateRequest(listChildInvoicesSchema),
  familyController.listChildInvoices,
)

familyRouter.get(
  '/parent/children/:id/dashboard',
  authorize('parent'),
  validateRequest(getChildDashboardSchema),
  familyController.getChildDashboard,
)

familyRouter.get(
  '/parent/children/:id/attendance',
  authorize('parent'),
  validateRequest(getChildAttendanceSchema),
  familyController.getChildAttendance,
)

familyRouter.get(
  '/parent/children/:id/timetable',
  authorize('parent'),
  validateRequest(getChildTimetableSchema),
  familyController.getChildTimetable,
)

familyRouter.get(
  '/parent/children/:id/exams',
  authorize('parent'),
  validateRequest(getChildExamsSchema),
  familyController.getChildExams,
)

familyRouter.get(
  '/parent/children/:id/results',
  authorize('parent'),
  validateRequest(getChildResultsSchema),
  familyController.getChildResults,
)

familyRouter.get(
  '/parent/children/:id/teachers',
  authorize('parent'),
  validateRequest(getChildTeachersSchema),
  familyController.getChildTeachers,
)

familyRouter.get(
  '/parent/children/:id/assignments',
  authorize('parent'),
  validateRequest(getChildAssignmentsSchema),
  familyController.getChildAssignments,
)

familyRouter.get(
  '/parent/children/:id/progress',
  authorize('parent'),
  validateRequest(getChildProgressSchema),
  familyController.getChildProgress,
)

familyRouter.post(
  '/parent/children/:id/leaves',
  authorize('parent'),
  validateRequest(createChildLeaveSchema),
  familyController.createChildLeave,
)

familyRouter.get(
  '/parent/payments',
  authorize('parent'),
  validateRequest(listParentPaymentsSchema),
  familyController.listParentPayments,
)

familyRouter.get(
  '/admin/fee-structures',
  authorize('admin'),
  validateRequest(listFeeStructuresSchema),
  familyController.listFeeStructures,
)

familyRouter.get(
  '/admin/fee-structures/:id',
  authorize('admin'),
  validateRequest(getFeeStructureSchema),
  familyController.getFeeStructure,
)

familyRouter.post(
  '/admin/fee-structures',
  authorize('admin'),
  validateRequest(createFeeStructureSchema),
  familyController.createFeeStructure,
)

familyRouter.patch(
  '/admin/fee-structures/:id',
  authorize('admin'),
  validateRequest(updateFeeStructureSchema),
  familyController.updateFeeStructure,
)

familyRouter.delete(
  '/admin/fee-structures/:id',
  authorize('admin'),
  validateRequest(archiveFeeStructureSchema),
  familyController.archiveFeeStructure,
)

familyRouter.get(
  '/admin/invoices',
  authorize('admin'),
  validateRequest(listInvoicesSchema),
  familyController.listInvoices,
)

familyRouter.post(
  '/admin/invoices',
  authorize('admin'),
  validateRequest(createInvoiceSchema),
  familyController.createInvoice,
)

familyRouter.get(
  '/admin/invoices/issuance',
  authorize('admin'),
  validateRequest(recoverInvoiceIssuanceSchema),
  familyController.recoverInvoiceIssuance,
)

familyRouter.get(
  '/public/classes',
  authorize('public'),
  validateRequest(listPublicClassesSchema),
  familyController.listPublicClasses,
)

familyRouter.post(
  '/public/applications',
  limiter(5),
  authorize('public'),
  validateRequest(createApplicationSchema),
  familyController.createApplication,
)

familyRouter.get(
  '/public/applications/recovery',
  limiter(30),
  authorize('applicant'),
  validateRequest(recoverApplicationSchema),
  familyController.recoverApplication,
)

familyRouter.get(
  '/public/applications/:id/status',
  limiter(30),
  authorize('applicant'),
  validateRequest(getApplicationStatusSchema),
  familyController.getApplicationStatus,
)

familyRouter.get(
  '/admin/applications',
  authorize('admin'),
  validateRequest(listApplicationsSchema),
  familyController.listApplications,
)

familyRouter.patch(
  '/admin/applications/:id/status',
  authorize('admin'),
  validateRequest(reviewApplicationSchema),
  familyController.reviewApplication,
)

familyRouter.post(
  '/admin/applications/:id/enroll',
  authorize('admin'),
  validateRequest(enrollApplicationSchema),
  familyController.enrollApplication,
)

familyRouter.put(
  '/admin/applications/:id/guardian-association',
  authorize('admin'),
  validateRequest(guardianAssociationSchema),
  familyController.associateGuardian,
)

familyRouter.post(
  '/ai/query',
  limiter(8),
  authorize('any'),
  validateRequest(queryPolicySchema),
  familyController.queryPolicy,
)

familyRouter.post(
  '/payments/orders',
  limiter(20),
  authorize('payer'),
  validateRequest(createPaymentOrderSchema),
  familyController.createPaymentOrder,
)

familyRouter.post(
  '/payments/verify',
  limiter(20),
  authorize('payer'),
  validateRequest(verifyPaymentSchema),
  familyController.verifyPayment,
)

familyRouter.post(
  '/payments/webhook',
  authorize('signed'),
  validateRequest(handlePaymentWebhookSchema, { raw: true }),
  familyController.handlePaymentWebhook,
)

familyRouter.get(
  '/payments/:id/receipt',
  authorize('payer'),
  validateRequest(readPaymentReceiptSchema),
  familyController.readPaymentReceipt,
)

familyRouter.get(
  '/payments/invoices/:invoiceId/status',
  authorize('payer'),
  validateRequest(readPaymentStatusSchema),
  familyController.readPaymentStatus,
)
