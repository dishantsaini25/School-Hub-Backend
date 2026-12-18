import { v2 as cloudinary } from 'cloudinary'
import { Media } from '../models/media.model.js'
import { active } from '../utils/records.util.js'
import { digest } from '../utils/crypto.util.js'
import { archiveRecord, saveRecord } from './crud.service.js'
import { runWrite } from './write.service.js'

function uploadImage({ buffer }) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream({ resource_type: 'image' }, (error, result) => {
      if (error) reject(error)
      else resolve(result)
    })
    stream.once('error', reject)
    stream.end(buffer)
  })
}

async function confirmedMedia(file) {
  try {
    const { secure_url: url, public_id: publicId } = await uploadImage(file)
    if (typeof url !== 'string' || typeof publicId !== 'string' || !publicId.trim()) {
      throw new Error('Incomplete provider response')
    }
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
      throw new Error('Invalid provider URL')
    }
    return { url, publicId }
  } catch {
    throw new Error('Media provider upload failed')
  }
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

export function archiveMedia(input) {
  return runWrite(input, { action: 'DELETE /admin/media/:id' }, (attempt) =>
    archiveRecord(Media, attempt),
  )
}
