export async function page(query, { page, limit }, sort = { createdAt: -1, _id: -1 }) {
  // Counting executes a Mongoose query. Clone it so the original can still fetch the page.
  const total = await query.clone().countDocuments()
  const rows = await query
    .sort(sort)
    .skip((page - 1) * limit)
    .limit(limit)
  return {
    rows,
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  }
}
