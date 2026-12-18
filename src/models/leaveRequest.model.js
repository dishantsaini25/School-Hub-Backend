import { model, choice } from '../utils/schema.util.js'
import { user, sectionId } from '../utils/modelRefs.util.js'

export const LeaveRequest = model('LeaveRequest', {
  studentId: user,
  parentId: user,
  sectionId,
  fromDate: String,
  toDate: String,
  reason: String,
  status: choice(['pending', 'approved', 'rejected']),
  'note?': String,
})
