import { model } from '../utils/schema.util.js'
import { user, sessionId, sectionId } from '../utils/modelRefs.util.js'

export const Enrollment = model(
  'Enrollment',
  {
    studentId: user,
    sessionId,
    sectionId,
    rollNo: String,
  },
  ['studentId sessionId', 'sectionId rollNo'],
)
