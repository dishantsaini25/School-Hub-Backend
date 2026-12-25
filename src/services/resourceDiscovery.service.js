import { page } from '../utils/pagination.util.js'

export function discover(Model, query, { fields = [], prefixFields = [], sorts = {}, filter = {}, projection } = {}) {
  const criteria = { ...filter }
  if (query.status && query.status !== 'all') criteria.archived = query.status === 'archived'
  if (query.id !== undefined) criteria._id = query.id
  for (const field of fields) {
    if (query[field] !== undefined) criteria[field] = query[field]
  }
  if (query.q) {
    const literal = query.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replaceAll('\0', '\\x00')
    criteria.$or = prefixFields.map((field) => ({ [field]: { $regex: '^' + literal, $options: 'i' } }))
  }
  const sort = query.sort === 'oldest' ? { createdAt: 1, _id: 1 } : sorts[query.sort]
  return page(Model.find(criteria, projection), query, sort)
}

export function inclusiveDates(from, to) {
  return { ...(from && { $gte: from }), ...(to && { $lte: to }) }
}
