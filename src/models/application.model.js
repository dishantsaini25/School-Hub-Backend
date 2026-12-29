import { model, choice } from '../utils/schema.util.js'
import { user, sessionId, classId } from '../utils/modelRefs.util.js'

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
    return transform(doc, output)
  },
})
