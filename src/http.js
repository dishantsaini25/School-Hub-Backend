import { router } from './routers/index.js'
import { contract } from './contracts/index.js'
import { z } from 'zod'
import { transaction } from './config.js'
import { authorize } from './middleware/auth.middleware.js'
import { errors } from './middleware/error.middleware.js'
import { limiter } from './middleware/rateLimit.middleware.js'
import { active, check, id, one, reason } from './schema.js'
import { audit } from './services/audit.service.js'
import { page } from './utils/pagination.util.js'
import { sendList, sendSuccess } from './utils/response.util.js'
import { pages } from './validators/common.validator.js'

export { audit, errors, limiter, page }

export { router, contract }
export const { route, crud } = bindLegacyRoutes(router, contract)

export function bindLegacyRoutes(destination, metadata) {
  const route = registerRoute.bind(null, destination, metadata)
  return { route, crud: registerCrud.bind(null, route) }
}

// A single declaration drives Express routing and the exported API contract.
function registerRoute(
  destination,
  metadata,
  method,
  path,
  access,
  fields,
  output,
  handler,
  options = {},
) {
  const write = method !== 'GET'
  const body = z.strictObject(fields)
  const query = z.strictObject({
    ...options.query,
    ...(options.list ? pages : {}),
  })
  const status = options.status ?? (method === 'POST' ? 201 : 200)
  metadata.push({
    method,
    path,
    access,
    status,
    output,
    body: z.toJSONSchema(body, { io: 'input' }),
    query: z.toJSONSchema(query, { io: 'input' }),
    list: Boolean(options.list),
  })

  destination[method.toLowerCase()](
    path,
    ...(options.limit ? [limiter(options.limit)] : []),
    authorize(access),
    ...(options.middleware || []),
    async (req, res) => {
      const key = req.params.id ? id.parse(req.params.id) : undefined
      const ctx = {
        actor: req.actor,
        key,
        body: options.raw ? req.body : body.parse(req.body ?? {}),
        query: query.parse(req.query),
        req,
        res,
      }

      async function run() {
        // A retried transaction must discard the previous attempt's side effects.
        ctx.afterCommit = undefined
        const value = await handler(ctx)
        if (write && !options.skipAudit)
          await audit(
            ctx.actor,
            method + ' ' + path,
            key || value?._id?.toString(),
            ctx.body?.reason,
          )
        return value
      }

      const result =
        write && !options.external ? await transaction(run) : await run()
      ctx.afterCommit?.()
      if (options.list) sendList(res, status, result)
      else sendSuccess(res, status, result)
    },
  )
}

function registerCrud(
  route,
  path,
  Model,
  fields,
  {
    access = 'admin',
    scope = () => ({}),
    patch = fields,
    validate = () => {},
    remove = () => {},
    after = () => {},
  } = {},
) {
  const name = Model.modelName
  const find = async (ctx) =>
    one(Model, { ...(await scope(ctx)), _id: ctx.key })

  route(
    'GET',
    path,
    access,
    {},
    name + '[]',
    async (ctx) =>
      page(Model.find({ ...(await scope(ctx)), ...active }), ctx.query),
    { list: true },
  )
  route('GET', path + '/:id', access, {}, name, find)

  async function save(ctx) {
    const doc = ctx.key ? await find(ctx) : new Model()
    const previous = doc.status
    if (ctx.key) check(Object.keys(ctx.body).length, 400, 'Empty edit')
    const values = { ...ctx.body }
    delete values.password
    doc.set(values)
    await validate(doc, ctx)
    await doc.save()
    await after(doc, previous)
    return doc
  }

  route('POST', path, access, fields, name, save)
  route(
    'PATCH',
    path + '/:id',
    access,
    z.object(patch).partial().shape,
    name,
    save,
  )
  route('DELETE', path + '/:id', access, reason, name, async (ctx) => {
    const doc = await find(ctx)
    await remove(doc, ctx)
    doc.archived = true
    doc.archiveReason = ctx.body.reason
    return doc.save()
  })
}
