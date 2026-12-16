import { model, ref, choice, date, positive } from '../schema.js'
import { user } from '../identity/models.js'
import { sectionId, subjectId } from '../academics/models.js'

const work = {
  sectionId,
  subjectId,
  teacherId: user,
  title: String,
  description: String,
}

export const Assignment = model('Assignment', {
  ...work,
  maxMarks: {
    type: Number,
    validate: {
      validator: (value) => positive.safeParse(value).success,
      message: 'Maximum marks must be a positive integer no greater than 100000000',
    },
  },
  dueDate: {
    type: String,
    validate: {
      validator: (value) => date.safeParse(value).success,
      message: 'Due date must be a valid ISO calendar date',
    },
  },
  status: choice(['draft', 'published']),
})

export const Resource = model('Resource', {
  ...work,
  'url?': String,
})

export const Submission = model(
  'Submission',
  {
    assignmentId: ref('Assignment'),
    studentId: user,
    text: String,
    isLate: Boolean,
    'marks?': Number,
    'feedback?': String,
  },
  ['assignmentId studentId'],
)

export const Conversation = model(
  'Conversation',
  {
    studentId: user,
    teacherId: user,
    otherId: user,
  },
  ['studentId teacherId otherId'],
)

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

export const notify = (userId, text) =>
  Notification.create({ userId, text, read: false })
