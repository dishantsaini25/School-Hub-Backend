import { Notification } from '../models/notification.model.js'
import { page } from '../utils/pagination.util.js'
import { active, one } from '../utils/records.util.js'
import { audit } from './audit.service.js'
import { runWrite } from './write.service.js'

export function listNotifications({ actor, query }) {
  return page(Notification.find({ userId: actor.id, ...active }), query)
}

export function markNotificationRead(input) {
  const action = 'PATCH /notifications/:id/read'
  return runWrite(input, { action, auditMode: 'custom' }, async ({ actor, key }) => {
    const notification = await one(Notification, { _id: key, userId: actor.id })
    if (!notification.read) {
      notification.read = true
      await notification.save()
      await audit(actor, action, key)
    }
    return notification
  })
}
