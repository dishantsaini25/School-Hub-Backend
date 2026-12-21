import { model } from '../utils/schema.util.js'
import { user, sectionId, subjectId } from '../utils/modelRefs.util.js'

export const Allocation = model(
  'Allocation',
  {
    teacherId: user,
    sectionId,
    subjectId,
  },
  ['teacherId sectionId subjectId'],
)
