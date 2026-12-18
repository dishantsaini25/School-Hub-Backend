import multer from 'multer'
import { check } from '../utils/error.util.js'

const parse = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5000000, files: 1, fields: 0, parts: 1 },
}).single('file')

const signatures = new Map([
  ['image/png', Buffer.from('89504e470d0a1a0a', 'hex')],
  ['image/jpeg', Buffer.from('ffd8ff', 'hex')],
])

export function parseMediaUpload(req, res, next) {
  check(req.is('multipart/form-data'), 400, 'Expected a multipart image')
  parse(req, res, (error) => {
    if (error) {
      return next(Object.assign(new Error('Invalid multipart image'), { http: 400 }))
    }

    const file = req.file
    const signature = signatures.get(file?.mimetype)
    if (!signature || !file.buffer.subarray(0, signature.length).equals(signature)) {
      return next(Object.assign(new Error('Expected a PNG or JPEG image'), { http: 400 }))
    }

    res.locals.mediaFile = { buffer: file.buffer, mimeType: file.mimetype }
    next()
  })
}
