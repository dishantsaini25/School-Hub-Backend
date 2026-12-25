import { check } from '../utils/error.util.js'
import { get, same } from '../utils/records.util.js'
import { enrolled, guardAcademicParents } from './academicScope.service.js'
import { runWrite } from './write.service.js'
import { scopedFind, saveRecord, archiveRecord } from './crud.service.js'
import { discover, inclusiveDates } from './resourceDiscovery.service.js'
import { Section } from '../models/section.model.js'
import { FeeStructure } from '../models/feeStructure.model.js'
import { Invoice } from '../models/invoice.model.js'
import { Payment } from '../models/payment.model.js'

const validateFeeStructure = (fee) => guardAcademicParents(fee.sessionId, fee.classId)

// Payment history belongs to the payer even when several guardians can view the same invoice.
export function listParentPayments({ actor }) {
  return Payment.find({ payerId: actor.id })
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

// Use enrollment in the fee session to verify the class before copying the amount in paise.
export function createInvoice(input) {
  return runWrite(input, { action: 'POST /admin/invoices' }, async ({ body }) => {
    const fee = await get(FeeStructure, body.feeId)
    const enrollment = await enrolled(body.studentId, fee.sessionId)
    const section = await get(Section, enrollment.sectionId)
    check(same(section.classId, fee.classId))
    return Invoice.create({
      studentId: body.studentId,
      dueDate: body.dueDate,
      head: fee.head,
      amountPaise: fee.amountPaise,
      paid: false,
    })
  })
}
