import { validOrigin } from '../config/env.js'

const actions = {
  invite: ['Activate your SchoolHub account', '/activate'],
  'password-reset': ['Reset your SchoolHub password', '/reset-password'],
  'email-change': ['Verify your email address', '/confirm-email-change'],
}

export function renderTemplate(key, version, { token } = {}, portalOrigin) {
  if (version !== 1) throw new Error('Unsupported email template version')
  const action = Object.hasOwn(actions, key) && actions[key]
  if (action) {
    if (!validOrigin(portalOrigin) || !/^[a-f0-9]{64}$/.test(token ?? ''))
      throw new Error('Invalid email action')
    const [subject, path] = action
    const link = new URL(path, portalOrigin)
    link.hash = 'token=' + token
    return { subject, text: subject + ':\n' + link.href + '\n\nIf you did not request this, contact the school office.' }
  }
  if (key === 'password-changed')
    return { subject: 'SchoolHub password changed', text: 'Your password was changed. Contact the school office if you did not expect this.' }
  if (key === 'email-changed')
    return { subject: 'SchoolHub email changed', text: 'The email on your account changed. Contact the school office if you did not expect this.' }
  throw new Error('Unsupported email template')
}
