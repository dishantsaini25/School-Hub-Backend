import { v2 as cloudinary } from 'cloudinary'
import { Media, providerIdentityToken } from '../models/media.model.js'
import { CMS_heroes } from '../models/cmsHero.model.js'
import { CMS_gallery } from '../models/cmsGallery.model.js'
import { check } from '../utils/error.util.js'
import { active } from '../utils/records.util.js'
import { digest } from '../utils/crypto.util.js'
import { archiveRecord, saveRecord } from './crud.service.js'
import { runWrite } from './write.service.js'
import { discover } from './resourceDiscovery.service.js'

function uploadImage({ buffer }) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      { resource_type: 'image', asset_folder: 'schoolhub' },
      (error, result) => {
        if (error) reject(error)
        else resolve(result)
      },
    )
    stream.once('error', reject)
    stream.end(buffer)
  })
}

const transportCategories = new Map([
  ['ETIMEDOUT', 'timeout'],
  ['ESOCKETTIMEDOUT', 'timeout'],
  ['ECONNRESET', 'connection-reset'],
  ['ENOTFOUND', 'dns-failure'],
  ['EAI_AGAIN', 'dns-failure'],
])

function uploadFailureDetails(error) {
  const details = { stage: 'upload', category: 'unknown-failure' }
  try {
    const status = error?.http_code
    if (Number.isInteger(status) && status >= 100 && status <= 599) {
      details.upstreamStatus = status
    }
    if (status === 401 || status === 403) details.category = 'authorization-rejection'
    else if (error?.name === 'TimeoutError') details.category = 'timeout'
    else {
      details.category = transportCategories.get(error?.code)
        ?? (details.upstreamStatus >= 400 ? 'provider-rejection' : 'unknown-failure')
    }
  } catch {
    // A provider-supplied property accessor can throw. Keep only validated details.
  }
  return details
}

function logProviderFailure(details) {
  try {
    console.error('Media provider diagnostic', details)
  } catch {
    // Diagnostics must not replace the upload failure.
  }
}

const isIdentityToken = (value) => typeof value === 'string' && providerIdentityToken.test(value)

function trustedAccountScope() {
  try {
    return cloudinary.config()?.cloud_name
  } catch {
    // Account scope is optional and configuration details must stay private.
    return undefined
  }
}

async function confirmedMedia(file) {
  let result
  try {
    result = await uploadImage(file)
  } catch (error) {
    logProviderFailure(uploadFailureDetails(error))
    throw new Error('Media provider upload failed')
  }

  let url, publicId
  try {
    ({ secure_url: url, public_id: publicId } = result)
    if (typeof url !== 'string' || typeof publicId !== 'string' || !publicId.trim()) {
      throw new Error('Incomplete provider response')
    }
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
      throw new Error('Invalid provider URL')
    }
  } catch {
    logProviderFailure({ stage: 'response-validation', category: 'invalid-response' })
    throw new Error('Media provider upload failed')
  }

  const { asset_id: assetId, resource_type: resourceType, type: deliveryType } = result
  if ((isIdentityToken(resourceType) && resourceType !== 'image') ||
      (isIdentityToken(deliveryType) && deliveryType !== 'upload')) {
    logProviderFailure({
      stage: 'response-validation', category: 'unsupported-classification', outcome: 'potential-orphan',
    })
    throw new Error('Media provider upload failed')
  }

  if (resourceType === 'image' && deliveryType === 'upload' && isIdentityToken(assetId)) {
    const accountScope = trustedAccountScope()
    if (isIdentityToken(accountScope))
      return { url, publicId, providerIdentity: { accountScope, assetId, resourceType, deliveryType } }
  }
  return { url, publicId }
}

export async function uploadMedia(input, file) {
  // A retry repeats local persistence only. The confirmed asset is already available.
  const body = await confirmedMedia(file)
  try {
    return await runWrite({ ...input, body }, { action: 'POST /admin/media' }, (attempt) =>
      saveRecord(Media, attempt),
    )
  } catch (error) {
    console.error('Media upload requires reconciliation', digest(body.publicId))
    throw error
  }
}

export function listMedia() {
  return Media.find(active).exec()
}

export function listMediaCatalog({ query }) {
  return discover(Media, query, { projection: '_id url archived archiveReason createdAt updatedAt' })
}

export function archiveMedia(input) {
  return runWrite(input, { action: 'DELETE /admin/media/:id' }, (attempt) =>
    archiveRecord(Media, attempt, { remove: async ({ _id }) => {
      const reference = { imageId: _id, ...active }
      check(!(await CMS_heroes.exists(reference)) && !(await CMS_gallery.exists(reference)),
        409, 'Media is used by active editorial content')
    } }),
  )
}
