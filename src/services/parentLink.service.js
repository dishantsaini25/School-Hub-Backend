import { runWrite } from './write.service.js'
import { ParentLink } from '../models/parentLink.model.js'
import { check } from '../utils/error.util.js'
import { active, get } from '../utils/records.util.js'
import { account } from './identity.service.js'

// An active link alone cannot grant access after the student account is archived or changes role.
export async function linked(parentId, studentId) {
  check(
    (await ParentLink.exists({ parentId, studentId, ...active })) &&
      (await account(studentId, 'student')),
    403,
    'Child unavailable',
  )
}

export function createParentLink(input) {
  return runWrite(input, { action: 'POST /admin/parent-links' }, async ({ body }) => {
    check(
      (await account(body.parentId, 'parent')) &&
        (await account(body.studentId, 'student')),
      400,
      'Check both roles',
    )
    return ParentLink.create(body)
  })
}

export function listParentLinks() {
  return ParentLink.find(active)
}

export function archiveParentLink(input) {
  return runWrite(input, { action: 'DELETE /admin/parent-links/:id' }, async ({ key, body }) =>
    (await get(ParentLink, key))
      .set({ archived: true, archiveReason: body.reason })
      .save(),
  )
}
