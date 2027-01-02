import { check } from '../utils/error.util.js'
import { digest } from '../utils/crypto.util.js'
import { get, same } from '../utils/records.util.js'
import { enrolled, guardAcademicParents } from './academicScope.service.js'
import { runWrite } from './write.service.js'
import { scopedFind, saveRecord, archiveRecord } from './crud.service.js'
import { discover, inclusiveDates } from './resourceDiscovery.service.js'
import { Section } from '../models/section.model.js'
import { FeeStructure } from '../models/feeStructure.model.js'
import { Invoice } from '../models/invoice.model.js'
import { Payment } from '../models/payment.model.js'
import { audit } from './audit.service.js'
import { applicationConnection } from '../config/database.js'

const validateFeeStructure = (fee) => guardAcademicParents(fee.sessionId, fee.classId)

// Payment history belongs to the payer even when several guardians can view the same invoice.
const snapshot = { readPreference: 'primary', readConcern: { level: 'snapshot' } }
const pagination = (query) => ({ ...query, page: query.page ?? 1, limit: query.limit ?? 25 })
const archivedFilter = (status) => !status || status === 'all' ? {} : { archived: status === 'archived' }
const invoiceProjection = '_id studentId head amountPaise dueDate paid archived createdAt updatedAt'
const paymentProjection = '_id invoiceId payerId status archived paidAt createdAt'

function utcRange(from, to) {
  return {
    ...(from && { $gte: new Date(from + 'T00:00:00Z') }),
    ...(to && { $lt: new Date(Date.parse(to + 'T00:00:00Z') + 86_400_000) }),
  }
}

export function listParentPayments({ actor, query = {} }) {
  if (query.page === undefined && query.limit === undefined) return Payment.find({ payerId: actor.id })
  const filter = {
    ...archivedFilter(query.status),
    ...(query.state && { status: query.state }),
    ...((query.createdFrom || query.createdTo) && { createdAt: utcRange(query.createdFrom, query.createdTo) }),
    payerId: actor.id,
  }
  return applicationConnection.transaction(async () => {
    const result = await discover(Payment, pagination(query), { filter, projection: paymentProjection })
    return { ...result, rows: result.rows.map((row) => ({ ...row.toJSON(), paidAt: row.paidAt ?? null })) }
  }, snapshot)
}

export async function invoiceTotals(studentId) {
  const key = Invoice.schema.path('studentId').cast(studentId)
  const amount = { $toDecimal: '$amountPaise' }
  const [totals] = await Invoice.aggregate([
    { $match: { studentId: key } },
    {
      $group: {
        _id: null,
        totalPaise: { $sum: amount },
        paidPaise: { $sum: { $cond: ['$paid', amount, 0] } },
        activeOutstandingPaise: {
          $sum: { $cond: [{ $and: [{ $eq: ['$paid', false] }, { $eq: ['$archived', false] }] }, amount, 0] },
        },
        invalidCount: { $sum: { $cond: [{ $and: [
          { $isNumber: '$amountPaise' }, { $gt: ['$amountPaise', 0] },
          { $eq: ['$amountPaise', { $trunc: '$amountPaise' }] },
        ] }, 0, 1] } },
      },
    },
  ])
  check(!totals?.invalidCount, 409, 'Invoice totals unavailable')
  const result = {
    totalPaise: Number(totals?.totalPaise ?? 0),
    paidPaise: Number(totals?.paidPaise ?? 0),
    activeOutstandingPaise: Number(totals?.activeOutstandingPaise ?? 0),
  }
  check(Object.values(result).every(Number.isSafeInteger), 409, 'Invoice totals unavailable')
  return result
}

export function readChildInvoicePage({ key, query }, authorize) {
  return applicationConnection.transaction(async () => {
    await authorize()
    const filter = {
      studentId: key,
      ...((query.dueFrom || query.dueTo) && { dueDate: inclusiveDates(query.dueFrom, query.dueTo) }),
    }
    const result = await discover(Invoice, pagination(query), {
      fields: ['paid'], sorts: { dueAsc: { dueDate: 1, _id: 1 } }, filter, projection: invoiceProjection,
    })
    return { ...result, totals: await invoiceTotals(key) }
  }, snapshot)
}

export function listFeeStructures({ query }) {
  return discover(FeeStructure, query, {
    fields: ['sessionId', 'classId'], prefixFields: ['head'], sorts: { headAsc: { head: 1, _id: 1 } },
  })
}

export function getFeeStructure(input) {
  return scopedFind(FeeStructure, input)
}

export function createFeeStructure(input) {
  return runWrite(input, { action: 'POST /admin/fee-structures' }, (attempt) =>
    saveRecord(FeeStructure, attempt, { validate: validateFeeStructure }),
  )
}

export function updateFeeStructure(input) {
  return runWrite(input, { action: 'PATCH /admin/fee-structures/:id' }, (attempt) =>
    saveRecord(FeeStructure, attempt, { validate: validateFeeStructure }),
  )
}

export function archiveFeeStructure(input) {
  return runWrite(input, { action: 'DELETE /admin/fee-structures/:id' }, (attempt) =>
    archiveRecord(FeeStructure, attempt),
  )
}

export function listInvoices({ query }) {
  const filter = query.dueFrom || query.dueTo ? { dueDate: inclusiveDates(query.dueFrom, query.dueTo) } : {}
  return discover(Invoice, query, {
    fields: ['studentId', 'applicationId', 'paid'], sorts: { dueAsc: { dueDate: 1, _id: 1 } }, filter,
  })
}

const issueInvoiceAction = 'POST /admin/invoices'

function issuanceScope({ actor, issuanceKey }) {
  check(actor?.role === 'admin' && actor.id, 403, 'Role denied')
  return { issuedById: actor.id, issuanceKeyHash: digest(issuanceKey) }
}

function replayInvoice(invoice, requestHash) {
  check(invoice.issuanceRequestHash === requestHash, 409, 'Issuance details do not match')
  return { invoice, created: false }
}

export async function recoverInvoiceIssuance(input) {
  const invoice = await Invoice.findOne(issuanceScope(input)).read('primary').readConcern('majority')
  return check(invoice, 404, 'Invoice issuance unavailable')
}

// Use enrollment in the fee session to verify the class before copying the amount in paise.
export async function createInvoice(input) {
  const { actor, body, issuanceKey } = input
  const scope = issuanceKey && issuanceScope(input)
  const requestHash = scope && digest(JSON.stringify(['admin-invoice-v1', body.studentId, body.feeId, body.dueDate]))
  const byKey = () => Invoice.findOne(scope).select('+issuanceRequestHash')
  try {
    return await runWrite(input, { action: issueInvoiceAction, auditMode: 'custom' }, async () => {
      if (scope) {
        const prior = await byKey()
        if (prior) return replayInvoice(prior, requestHash)
      }
      const fee = await get(FeeStructure, body.feeId)
      const enrollment = await enrolled(body.studentId, fee.sessionId)
      const section = await get(Section, enrollment.sectionId)
      check(same(section.classId, fee.classId))
      const invoice = await Invoice.create({
        studentId: body.studentId,
        dueDate: body.dueDate,
        head: fee.head,
        amountPaise: fee.amountPaise,
        paid: false,
        ...(scope && { ...scope, issuanceRequestHash: requestHash }),
      })
      await audit(actor, issueInvoiceAction, invoice.id)
      return { invoice, created: true }
    })
  } catch (error) {
    if (!scope || error.code !== 11000 || error.keyPattern?.issuedById !== 1 ||
      error.keyPattern?.issuanceKeyHash !== 1 || Object.keys(error.keyPattern).length !== 2) throw error
    const winner = await byKey().read('primary').readConcern('majority')
    if (!winner) throw new Error('Invoice issuance outcome unavailable')
    return { data: replayInvoice(winner, requestHash), effects: [] }
  }
}
