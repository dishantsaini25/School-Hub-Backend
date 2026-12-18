export function sendSuccess(res, status, data) {
  return res.status(status).json({ success: true, message: 'OK', data })
}

export function sendList(res, status, { rows, pagination }) {
  return res.status(status).json({
    success: true,
    message: 'OK',
    data: rows,
    pagination,
  })
}

// Controllers call this after commit so failed transaction attempts cannot publish cookies.
export function applyEffects(res, effects) {
  if (!Array.isArray(effects)) throw new TypeError('Invalid response effects')
  for (const effect of effects) {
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
  }
  for (const effect of effects) {
    if (effect.kind === 'setCookie')
      res.cookie(effect.name, effect.value, effect.options)
    else
      res.clearCookie(effect.name, effect.options)
  }
}
