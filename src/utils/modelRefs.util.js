import { ref } from './schema.util.js'

// Reference models by name so cross-domain relationships cannot change registration order.
export const user = ref('User')
export const sessionId = ref('AcademicSession')
export const classId = ref('Class')
export const sectionId = ref('Section')
export const subjectId = ref('Subject')
