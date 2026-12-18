export async function page(query, { page, limit }) {
  const total = await query.clone().countDocuments()
  const rows = await query
    .sort({ createdAt: -1, _id: -1 })
    .skip((page - 1) * limit)
    .limit(limit)
  return {
    rows,
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  }
}
