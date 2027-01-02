import { realtimeEvents } from '../realtime/events.js'
import { deferCommittedEvent } from './write.service.js'
import { Notification } from '../models/notification.model.js'

// Callers choose the recipient and await this insert inside the transaction that triggered it.
export async function notify(userId, text) {
  const notification = await Notification.create({ userId, text, read: false })
  deferCommittedEvent(realtimeEvents.notification, { notificationId: notification.id }, String(notification.userId))
  return notification
}
