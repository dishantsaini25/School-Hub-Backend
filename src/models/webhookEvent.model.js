import { model, ref } from '../utils/schema.util.js'

export const WebhookEvent = model('WebhookEvent', {
  eventId: { type: String, unique: true },
  paymentId: ref('Payment'),
})
