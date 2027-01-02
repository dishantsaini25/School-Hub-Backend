import { timingSafeEqual } from 'node:crypto'
import { Enquiry } from '../models/enquiry.model.js'
import { page } from '../utils/pagination.util.js'
import { runWrite } from './write.service.js'
import { audit } from './audit.service.js'
import { digest } from '../utils/crypto.util.js'
import { check } from '../utils/error.util.js'

const identity = ({ key, token }) => {
  const submissionKeyHash = digest('schoolhub/enquiry/key/' + key)
  return { _id: submissionKeyHash.slice(0, 24), submissionKeyHash,
    recoveryTokenHash: digest('schoolhub/enquiry/token/' + token) }
}

function matches(left, right) {
  return /^[a-f0-9]{64}$/.test(left ?? '') &&
    timingSafeEqual(Buffer.from(left, 'hex'), Buffer.from(right, 'hex'))
}

function receipt(row, proof, body) {
  check(row && matches(row.submissionKeyHash, proof.submissionKeyHash) &&
    matches(row.recoveryTokenHash, proof.recoveryTokenHash), 404, 'Enquiry unavailable')
  if (body) check(['name', 'email', 'message'].every((field) => row[field] === body[field]),
    409, 'Submission details do not match')
  return { ticketId: row.id, created: false }
}

const findEnquiry = (id) =>
  Enquiry.findById(id).select('name email message +submissionKeyHash +recoveryTokenHash')

export async function submitEnquiry(input) {
  const proof = input.enquiryProof && identity(input.enquiryProof)
  try {
    return await runWrite({ ...input, key: proof?._id }, {
      action: 'POST /public/enquiries', auditMode: 'custom',
    }, async ({ body }) => {
      const existing = proof && await findEnquiry(proof._id)
      if (existing) return receipt(existing, proof, body)
      const enquiry = await Enquiry.create({ ...body, ...proof })
      await audit(null, 'POST /public/enquiries', proof ? enquiry.id : undefined)
      return { ticketId: enquiry.id, created: true }
    })
  } catch (error) {
    if (!proof || error.code !== 11000 || error.keyPattern?._id !== 1 ||
      String(error.keyValue?._id) !== proof._id) throw error
    const winner = await findEnquiry(proof._id).read('primary').readConcern('majority')
    return { data: receipt(winner, proof, input.body), effects: [] }
  }
}

export async function recoverEnquiry({ enquiryProof }) {
  const proof = identity(enquiryProof)
  const result = receipt(await findEnquiry(proof._id).read('primary').readConcern('majority'), proof)
  return { ticketId: result.ticketId }
}

export function listEnquiries({ query }) {
  const filter = {
    ...(query.reference && { _id: query.reference }),
    ...(query.email && { email: query.email }),
    ...(query.status && query.status !== 'all' && { archived: query.status === 'archived' }),
  }
  return page(Enquiry.find(filter), query)
}
