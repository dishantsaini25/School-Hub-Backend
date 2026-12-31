import { Enquiry } from '../models/enquiry.model.js'
import { page } from '../utils/pagination.util.js'
import { runWrite } from './write.service.js'

export function submitEnquiry(input) {
  return runWrite(input, { action: 'POST /public/enquiries' }, async ({ body }) => {
    const enquiry = await Enquiry.create(body)
    // The reference audit has no target for the ticket-only result.
    return { ticketId: enquiry.id }
  })
}

export function listEnquiries({ query }) {
  const filter = {
    ...(query.reference && { _id: query.reference }),
    ...(query.email && { email: query.email }),
    ...(query.status && query.status !== 'all' && { archived: query.status === 'archived' }),
  }
  return page(Enquiry.find(filter), query)
}
