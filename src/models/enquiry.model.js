import { model } from '../utils/schema.util.js'

export const Enquiry = model('Enquiry', { name: String, email: String, message: String })
