import { Application } from '../models/application.model.js'
import { Audit } from '../models/audit.model.js'
import { Invoice } from '../models/invoice.model.js'
import { User } from '../models/user.model.js'
import { page } from '../utils/pagination.util.js'
import { active } from '../utils/records.util.js'

const auditFields = '_id actorId action target createdAt'

async function auditResponses(rows) {
  const actorIds = [...new Set(rows.flatMap(({ actorId }) => actorId ? [String(actorId)] : []))]
  const actors = actorIds.length
    ? await User.find({ _id: { $in: actorIds } }).select('_id name').lean()
    : []
  const names = new Map(actors.map(({ _id, name }) => [String(_id), name]))

  return rows.map(({ _id, actorId, action, target, createdAt }) => ({
    _id,
    actorId: actorId ?? null,
    actorLabel: actorId ? names.get(String(actorId)) ?? 'Unknown actor' : 'Anonymous / System',
    action,
    target: target ?? null,
    createdAt,
  }))
}

export async function listAuditLogs({ query }) {
  const { rows, pagination } = await page(Audit.find().select(auditFields).lean(), query)
  return { rows: await auditResponses(rows), pagination }
}

export async function readAdminDashboard() {
  const [students, pending, unpaid, recent] = await Promise.all([
    User.countDocuments({ ...active, role: 'student' }),
    Application.countDocuments({ status: 'submitted' }),
    Invoice.countDocuments({ paid: false }),
    Audit.find().select(auditFields).sort({ _id: -1 }).limit(5).lean(),
  ])
  return { students, pending, unpaid, recent: await auditResponses(recent) }
}
