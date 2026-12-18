import { Audit } from '../identity/models.js'

export const audit = (actor, action, target, reason, before) =>
  Audit.create({ actorId: actor?.id, action, target, reason, before })
