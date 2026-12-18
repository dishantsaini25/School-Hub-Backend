import { Notification } from '../models/notification.model.js'

export { Assignment } from '../models/assignment.model.js'
export { Resource } from '../models/resource.model.js'
export { Submission } from '../models/submission.model.js'
export { Conversation } from '../models/conversation.model.js'
export { Message } from '../models/message.model.js'
export { Notification }

export const notify = (userId, text) =>
  Notification.create({ userId, text, read: false })
