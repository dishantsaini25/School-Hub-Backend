import { ParentLink } from '../models/parentLink.model.js'
import { check } from '../utils/error.util.js'
import { active } from '../utils/records.util.js'
import { account } from './identity.service.js'

export async function linked(parentId, studentId) {
  check(
    (await ParentLink.exists({ parentId, studentId, ...active })) &&
      (await account(studentId, 'student')),
    403,
    'Child unavailable',
  )
}
