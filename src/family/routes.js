import { applicant as findApplicant } from '../services/admission.service.js'

export async function applicant(key, req) {
  return findApplicant(key, req.get('X-Status-Token'))
}
