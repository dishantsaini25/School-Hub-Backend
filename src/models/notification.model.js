import { model } from '../utils/schema.util.js'
import { user } from '../utils/modelRefs.util.js'

export const Notification = model(
  'Notification',
  {
    userId: user,
    text: String,
    read: Boolean,
  },
  [],
  [[{ userId: 1, createdAt: -1 }, {}]],
)
