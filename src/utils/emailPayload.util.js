import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

function readKey(config, keyId) {
  const key = JSON.parse(config.EMAIL_OUTBOX_KEYS ?? '{}')[keyId]
  if (typeof key !== 'string' || !/^[a-f0-9]{64}$/i.test(key))
    throw new Error('Email encryption key unavailable')
  return Buffer.from(key, 'hex')
}

const associatedData = ({ eventKey, templateKey, templateVersion }) =>
  Buffer.from(JSON.stringify([eventKey, templateKey, templateVersion]))

export function validateEmailKey(config) {
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(config.EMAIL_ACTIVE_KEY_ID ?? ''))
    throw new Error('Email encryption key unavailable')
  readKey(config, config.EMAIL_ACTIVE_KEY_ID)
}

export function encryptEmailPayload(metadata, data, config) {
  const keyId = config.EMAIL_ACTIVE_KEY_ID
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', readKey(config, keyId), iv)
  cipher.setAAD(associatedData(metadata))
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(data), 'utf8'), cipher.final()])
  return { keyId, iv: iv.toString('hex'), tag: cipher.getAuthTag().toString('hex'), ciphertext: ciphertext.toString('base64') }
}

export function decryptEmailPayload(metadata, payload, config) {
  const decipher = createDecipheriv('aes-256-gcm', readKey(config, payload.keyId), Buffer.from(payload.iv, 'hex'))
  decipher.setAAD(associatedData(metadata))
  decipher.setAuthTag(Buffer.from(payload.tag, 'hex'))
  return JSON.parse(Buffer.concat([
    decipher.update(Buffer.from(payload.ciphertext, 'base64')), decipher.final(),
  ]).toString('utf8'))
}
