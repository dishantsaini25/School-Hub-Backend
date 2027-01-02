import * as parentService from '../services/parent.service.js'
import * as billingService from '../services/billing.service.js'
import * as admissionService from '../services/admission.service.js'
import { queryPolicy as queryPolicyService } from '../services/policyQuery.service.js'
import {
  createPaymentOrder as createPaymentOrderService,
  verifyPayment as verifyPaymentService,
  handlePaymentWebhook as handlePaymentWebhookService,
  readPaymentReceipt as readPaymentReceiptService,
  readPaymentStatus as readPaymentStatusService,
} from '../services/payment.service.js'
import { requestContext } from '../utils/context.util.js'
import { check } from '../utils/error.util.js'
import { applyEffects, sendList, sendSuccess } from '../utils/response.util.js'
import { applicationSubmissionHeaders, invoiceIssuanceHeader, readPaymentStatusSchema } from '../validators/family.validator.js'

export async function listChildren(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await parentService.listChildren(input))
}

export async function listChildLeaves(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await parentService.listChildLeaves(input))
}

export async function listChildInvoices(req, res) {
  const input = requestContext(req, res)
  const result = await parentService.listChildInvoices(input)
  if (Array.isArray(result)) return sendSuccess(res, 200, result)
  return res.status(200).json({
    success: true, message: 'OK', data: result.rows, pagination: result.pagination, totals: result.totals,
  })
}

export async function getChildDashboard(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await parentService.getChildDashboard(input))
}

export async function getChildAttendance(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await parentService.getChildAttendance(input))
}

export async function getChildTimetable(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await parentService.getChildTimetable(input))
}

export async function getChildExams(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await parentService.getChildExams(input))
}

export async function getChildResults(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await parentService.getChildResults(input))
}

export async function getChildTeachers(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await parentService.getChildTeachers(input))
}

export async function getChildAssignments(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await parentService.getChildAssignments(input))
}

export async function getChildProgress(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await parentService.getChildProgress(input))
}

export async function createChildLeave(req, res) {
  const input = requestContext(req, res)
  const outcome = await parentService.createChildLeave(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 201, outcome.data)
}

export async function listParentPayments(req, res) {
  const input = requestContext(req, res)
  const result = await billingService.listParentPayments(input)
  return Array.isArray(result) ? sendSuccess(res, 200, result) : sendList(res, 200, result)
}

export async function listFeeStructures(req, res) {
  const input = requestContext(req, res)
  return sendList(res, 200, await billingService.listFeeStructures(input))
}

export async function getFeeStructure(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await billingService.getFeeStructure(input))
}

export async function createFeeStructure(req, res) {
  const input = requestContext(req, res)
  const outcome = await billingService.createFeeStructure(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 201, outcome.data)
}

export async function updateFeeStructure(req, res) {
  const input = requestContext(req, res)
  const outcome = await billingService.updateFeeStructure(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function archiveFeeStructure(req, res) {
  const input = requestContext(req, res)
  const outcome = await billingService.archiveFeeStructure(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function listInvoices(req, res) {
  const input = requestContext(req, res)
  return sendList(res, 200, await billingService.listInvoices(input))
}

export async function createInvoice(req, res) {
  const input = requestContext(req, res)
  const header = req.headersDistinct['idempotency-key']
  const issuanceKey = header === undefined ? undefined : invoiceIssuanceHeader.parse(header)[0]
  const outcome = await billingService.createInvoice({ ...input, issuanceKey })
  applyEffects(res, outcome.effects)
  return sendSuccess(res, outcome.data.created ? 201 : 200, outcome.data.invoice)
}

export async function recoverInvoiceIssuance(req, res) {
  res.set('Cache-Control', 'no-store')
  const header = invoiceIssuanceHeader.safeParse(req.headersDistinct['idempotency-key'])
  check(header.success, 404, 'Invoice issuance unavailable')
  const invoice = await billingService.recoverInvoiceIssuance({
    ...requestContext(req, res), issuanceKey: header.data[0],
  })
  return sendSuccess(res, 200, invoice)
}

export async function listPublicClasses(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await admissionService.listPublicClasses(input))
}

function submissionCredentials(req) {
  const headers = applicationSubmissionHeaders.parse({
    'idempotency-key': req.headersDistinct['idempotency-key'],
    'x-status-token': req.headersDistinct['x-status-token'],
  })
  return { submissionKey: headers['idempotency-key'][0], statusToken: headers['x-status-token'][0] }
}

export async function createApplication(req, res) {
  const input = { ...requestContext(req, res), ...submissionCredentials(req) }
  const outcome = await admissionService.createApplication(input)
  applyEffects(res, outcome.effects)
  const { created, applicationId } = outcome.data
  return sendSuccess(res, created ? 201 : 200, { applicationId })
}

export async function recoverApplication(req, res) {
  return sendSuccess(res, 200, await admissionService.recoverApplication(submissionCredentials(req)))
}

// Tracking uses a header secret because the public application ID alone does not establish ownership.
export async function getApplicationStatus(req, res) {
  const input = requestContext(req, res, { applicant: true })
  return sendSuccess(res, 200, await admissionService.getApplicationStatus(input))
}

export async function listApplications(req, res) {
  const input = requestContext(req, res)
  return sendList(res, 200, await admissionService.listApplications(input))
}

export async function reviewApplication(req, res) {
  const input = requestContext(req, res)
  const outcome = await admissionService.reviewApplication(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function associateGuardian(req, res) {
  const outcome = await admissionService.associateGuardian(requestContext(req, res))
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 200, outcome.data)
}

export async function enrollApplication(req, res) {
  const input = requestContext(req, res)
  const outcome = await admissionService.enrollApplication(input)
  applyEffects(res, outcome.effects)
  return sendSuccess(res, 201, outcome.data)
}

export async function queryPolicy(req, res) {
  const input = requestContext(req, res)
  return sendSuccess(res, 200, await queryPolicyService(input))
}

export async function createPaymentOrder(req, res) {
  const input = requestContext(req, res, { applicant: true })
  return sendSuccess(res, 201, await createPaymentOrderService(input))
}

export async function verifyPayment(req, res) {
  const input = requestContext(req, res, { applicant: true })
  return sendSuccess(res, 200, await verifyPaymentService(input))
}

export async function handlePaymentWebhook(req, res) {
  const input = {
    ...requestContext(req, res),
    signature: req.get('X-Razorpay-Signature'),
    eventId: req.get('X-Razorpay-Event-Id'),
  }
  return sendSuccess(res, 200, await handlePaymentWebhookService(input))
}

export async function readPaymentReceipt(req, res) {
  const input = requestContext(req, res, { applicant: true })
  return sendSuccess(res, 200, await readPaymentReceiptService(input))
}

export async function readPaymentStatus(req, res) {
  const { invoiceId } = readPaymentStatusSchema.params.parse(req.params)
  check(!req.get('Transfer-Encoding') && Number(req.get('Content-Length') ?? 0) === 0)
  const input = requestContext(req, res, { applicant: true })
  return sendSuccess(res, 200, await readPaymentStatusService({ ...input, key: invoiceId }))
}
