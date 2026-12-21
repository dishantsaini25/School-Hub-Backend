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
  // A student has one active placement per session. Roll numbers are unique within each section.
  ['studentId sessionId', 'sectionId rollNo'],
)
