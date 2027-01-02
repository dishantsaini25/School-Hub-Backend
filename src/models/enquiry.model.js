import { model } from '../utils/schema.util.js'

export const Enquiry = model('Enquiry', {
  name: String, email: String, message: String,
  'submissionKeyHash?': { type: String, select: false },
  'recoveryTokenHash?': { type: String, select: false },
}, [], [
  [{ email: 1, createdAt: -1, _id: -1 }, {}],
  [{ archived: 1, createdAt: -1, _id: -1 }, {}],
  [{ createdAt: -1, _id: -1 }, {}],
])

const { transform } = Enquiry.schema.options.toJSON
Enquiry.schema.options.toJSON.transform = (doc, output) => {
  delete output.submissionKeyHash
  delete output.recoveryTokenHash
  return transform(doc, output)
}
