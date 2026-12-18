import { model } from '../utils/schema.util.js'
import { user, sessionId, classId } from '../utils/modelRefs.util.js'
import { positive } from '../validators/common.validator.js'

export const Section = model(
  'Section',
  {
    sessionId,
    classId,
    name: String,
    capacity: {
      type: Number,
      validate: {
        validator: (value) => positive.safeParse(value).success,
        message: 'Capacity must be a positive integer no greater than 100000000',
      },
    },
    classTeacherId: user,
  },
  ['sessionId classId name'],
)
