import { User } from '../models/user.model.js'
import { active } from '../utils/records.util.js'
import { notify } from './notification.service.js'
import { runWrite } from './write.service.js'

export function sendAnnouncement(input) {
  return runWrite(input, { action: 'POST /admin/announcements' }, async ({ body }) => {
    const users = await User.find({ role: body.role, ...active }).select('_id').lean()
    const recipients = new Set(users.map(({ _id }) => String(_id)))
    for (const userId of recipients) await notify(userId, body.text)
    return { sent: recipients.size }
  })
}
