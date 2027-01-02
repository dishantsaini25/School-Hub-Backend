import { runWrite } from './write.service.js'
import { audit } from './audit.service.js'
import { ParentLink } from '../models/parentLink.model.js'
import { check } from '../utils/error.util.js'
import { active, get } from '../utils/records.util.js'
import { discover } from './resourceDiscovery.service.js'
import { account } from './identity.service.js'
import { guardIdentityReference } from './accountProvisioning.service.js'

// An active link alone cannot grant access after the student account is archived or changes role.
export async function linked(parentId, studentId) {
  check(
    (await ParentLink.exists({ parentId, studentId, ...active })) &&
      (await account(studentId, 'student')),
    403,
    'Child unavailable',
  )
}

async function guardLinkAccounts({ parentId, studentId }, status) {
  const targets = [
    { id: String(parentId), role: 'parent' },
    { id: String(studentId), role: 'student' },
  ].sort((a, b) => a.id.localeCompare(b.id))
  for (const { id, role } of targets) {
    check(await guardIdentityReference({ userId: id, role, allowPending: true }), status, 'Check both roles')
  }
}

export function createParentLink(input) {
  return runWrite(input, { action: 'POST /admin/parent-links' }, async ({ body }) => {
    await guardLinkAccounts(body, 400)
    return ParentLink.create(body)
  })
}

export function updateParentLink(input) {
  const action = 'PATCH /admin/parent-links/:id'
  return runWrite(input, { action, auditMode: 'custom' }, async ({ actor, key, body }) => {
    const link = check(await ParentLink.findById(key), 404, 'Relationship unavailable')
    check(!link.archived, 409, 'Archived relationships cannot be edited')
    check(link.relation === body.expectedRelation, 409, 'Relationship changed. Refresh before editing.')
    await guardLinkAccounts(link, 404)
    if (link.relation === body.relation) return link

    const before = JSON.stringify({ relation: link.relation })
    await link.set({ relation: body.relation }).save()
    await audit(actor, action, key, body.reason, before)
    return link
  })
}

export function restoreParentLink(input) {
  const action = 'POST /admin/parent-links/:id/restore'
  return runWrite(input, { action, auditMode: 'custom' }, async ({ actor, key, body }) => {
    const link = check(await ParentLink.findById(key), 404, 'Relationship unavailable')
    check(link.archived, 409, 'Relationship is already active')
    await guardLinkAccounts(link, 404)
    const before = JSON.stringify({ archived: true, archiveReason: link.archiveReason })
    // The active-pair unique index also protects against concurrent creation.
    await link.set({ archived: false, archiveReason: undefined }).save()
    await audit(actor, action, key, body.reason, before)
    return link
  })
}

export function listParentLinks() {
  return ParentLink.find(active)
}

export function browseParentLinks({ query }) {
  return discover(ParentLink, query, { fields: ['parentId', 'studentId'] })
}

export function archiveParentLink(input) {
  return runWrite(input, { action: 'DELETE /admin/parent-links/:id' }, async ({ key, body }) =>
    (await get(ParentLink, key))
      .set({ archived: true, archiveReason: body.reason })
      .save(),
  )
}
