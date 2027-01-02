import { model, choice, ref } from '../utils/schema.util.js'
import { user, sessionId, classId } from '../utils/modelRefs.util.js'
import mongoose from 'mongoose'

const revision = { type: Number, min: 0, validate: Number.isSafeInteger }
const verification = {
  verifiedBy: { ...user, required: true },
  verifiedAt: { type: Date, required: true },
  validUntil: { type: Date, required: true },
}
const guardianAssociation = new mongoose.Schema({
  ...verification,
  parentId: { ...user, required: true },
  parentIdentityRevision: { ...revision, required: true },
  method: { ...choice(['in-person', 'school-record']), required: true },
  evidenceRef: { type: String, required: true, match: /^(?=.*[A-Za-z])[A-Za-z0-9][A-Za-z0-9_-]{2,63}$/ },
}, { _id: false, strict: 'throw' })
const guardianNewAuthorization = new mongoose.Schema(verification, { _id: false, strict: 'throw' })

export const Application = model('Application', {
  sessionId,
  classId,
  studentName: String,
  guardianName: String,
  email: String,
  tokenHash: { type: String, select: false },
  'submissionKeyHash?': {
    type: String,
    cast: false,
    select: false,
    maxlength: 64,
    match: /^[a-f0-9]{64}$/,
    validate: (value) => value !== null,
  },
  status: choice(['submitted', 'approved', 'rejected', 'enrolled']),
  'note?': String,
  'studentId?': user,
  'guardianAssociationVersion?': revision,
  'guardianAssociation?': { type: guardianAssociation, select: false },
  'guardianNewAuthorization?': { type: guardianNewAuthorization, select: false },
  'guardianLegacyPaymentId?': { ...ref('Payment'), select: false },
  'guardianParentId?': user,
}, [], [[{ submissionKeyHash: 1 }, {
  name: 'application_submission_key_hash_unique',
  unique: true,
  partialFilterExpression: { submissionKeyHash: { $type: 'string' } },
}]])

const { transform } = Application.schema.options.toJSON
Application.schema.set('toJSON', {
  ...Application.schema.options.toJSON,
  transform(doc, output) {
    delete output.submissionKeyHash
    delete output.guardianAssociation
    delete output.guardianNewAuthorization
    delete output.guardianLegacyPaymentId
    return transform(doc, output)
  },
})
