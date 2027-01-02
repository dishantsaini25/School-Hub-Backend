import { isDeepStrictEqual } from 'node:util'

const deferredEnquiryIndexes = new Set([
  'email_1_createdAt_-1__id_-1',
  'archived_1_createdAt_-1__id_-1',
  'createdAt_-1__id_-1',
])

export function requiredIndexes(models) {
  return Object.values(models).map((Model) => ({
    collection: Model.collection.name,
    ...(['EmailOutbox', 'IdentityClaim'].includes(Model.modelName) && { rejectUnexpectedTtl: true }),
    indexes: Model.schema.indexes().flatMap(([key, options]) => {
      const name = options.name ?? Object.entries(key).flat().join('_')
      if (Model.modelName === 'Enquiry' && deferredEnquiryIndexes.has(name)) return []
      const { unique, sparse, partialFilterExpression, expireAfterSeconds, collation } = options
      return [{ name, key, unique, sparse, partialFilterExpression, expireAfterSeconds, collation }]
    }),
  }))
}

function equivalent(actual, expected) {
  return isDeepStrictEqual(Object.entries(actual.key), Object.entries(expected.key)) &&
    Boolean(actual.unique) === Boolean(expected.unique) &&
    Boolean(actual.sparse) === Boolean(expected.sparse) &&
    ['partialFilterExpression', 'expireAfterSeconds', 'collation']
      .every((key) => isDeepStrictEqual(actual[key], expected[key]))
}

export async function enforceIndexes(db, manifest, { create = false } = {}) {
  const collections = new Set((await db.listCollections({}, { nameOnly: true }).toArray())
    .map(({ name }) => name))
  for (const { collection, indexes, rejectUnexpectedTtl } of manifest) {
    if (!collections.has(collection)) {
      if (!create) throw new Error('Required collection missing: ' + collection)
      await db.createCollection(collection)
    }
    const target = db.collection(collection)
    const actual = await target.listIndexes().toArray()
    if (rejectUnexpectedTtl && actual.some((index) => index.expireAfterSeconds !== undefined &&
        !indexes.some((expected) => expected.name === index.name && expected.expireAfterSeconds !== undefined))) {
      throw new Error('Required index policy violation: ' + collection +
        (collection === 'emailoutboxes' ? ' allows TTL only on purgeAt' : ' does not allow TTL'))
    }
    for (const expected of indexes) {
      const found = actual.find(({ name }) => name === expected.name)
      if (found && equivalent(found, expected)) continue
      if (found) throw new Error('Required index differs: ' + collection + '.' + expected.name)
      if (!create) throw new Error('Required index missing: ' + collection + '.' + expected.name)
      const { key, ...options } = expected
      await target.createIndex(key, Object.fromEntries(
        Object.entries(options).filter(([, value]) => value !== undefined),
      ))
    }
  }
}
