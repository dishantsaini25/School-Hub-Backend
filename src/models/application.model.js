import { model, choice } from '../utils/schema.util.js'
import { user, sessionId, classId } from '../utils/modelRefs.util.js'

export const Application = model('Application', {
  sessionId,
  classId,
  studentName: String,
  guardianName: String,
  email: String,
  tokenHash: { type: String, select: false },
  status: choice(['submitted', 'approved', 'rejected', 'enrolled']),
  'note?': String,
  'studentId?': user,
})
