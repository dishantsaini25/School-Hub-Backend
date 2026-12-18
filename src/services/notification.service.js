import { Notification } from '../models/notification.model.js'

// Callers choose the recipient and await this insert inside the transaction that triggered it.
export const notify = (userId, text) =>
  Notification.create({ userId, text, read: false })
