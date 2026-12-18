import { Notification } from '../models/notification.model.js'

export const notify = (userId, text) =>
  Notification.create({ userId, text, read: false })
