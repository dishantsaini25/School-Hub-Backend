import { model, ref } from '../utils/schema.util.js'
import { user } from '../utils/modelRefs.util.js'

export const Message = model(
  'Message',
  {
    conversationId: ref('Conversation'),
    senderId: user,
    text: String,
    clientMsgId: String,
    read: Boolean,
  },
  ['conversationId senderId clientMsgId'],
  [[{ conversationId: 1, createdAt: -1 }, {}]],
)
