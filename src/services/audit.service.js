import { Audit } from '../models/audit.model.js'

export const audit = (actor, action, target, reason, before) =>
  Audit.create({ actorId: actor?.id, action, target, reason, before })
