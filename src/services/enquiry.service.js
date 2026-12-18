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
  // The approved reference listing includes all enquiry records.
  return page(Enquiry.find(), query)
}
