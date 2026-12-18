import { transaction } from '../config/database.js'
import { audit } from './audit.service.js'

// Callbacks treat input as read-only, use fresh attempt-local state, and await
// database operations sequentially. External effects belong after commit.
export async function runWrite(input, { action, auditMode = 'standard' }, work) {
  if (auditMode !== 'standard' && auditMode !== 'custom')
    throw new TypeError('Unsupported audit mode')

  return transaction(async () => {
    const effects = []
    function defer(effect) {
      if (
        !effect ||
        typeof effect !== 'object' ||
        Array.isArray(effect) ||
        effect.name !== 'school' ||
        !effect.options ||
        typeof effect.options !== 'object' ||
        Array.isArray(effect.options)
      )
        throw new TypeError('Invalid cookie effect')
      if (effect.kind === 'setCookie') {
        if (typeof effect.value !== 'string')
          throw new TypeError('Invalid cookie effect')
      } else if (effect.kind !== 'clearCookie') {
        throw new TypeError('Unsupported response effect')
      }
      effects.push(effect)
    }

    const data = await work({ ...input, defer })
    if (auditMode === 'standard') {
      await audit(
        input.actor,
        action,
        input.key || data?._id?.toString(),
        input.body?.reason,
      )
    }
    return { data, effects }
  })
}
