import express from 'express'
import { rateLimit } from 'express-rate-limit'
import { z } from 'zod'
import { transaction } from './config.js'
import { identify } from './identity/auth.js'
import { Audit } from './identity/models.js'
import { active, check, id, one, reason } from './schema.js'

export const router = express.Router()
export const contract = []

const pages = {
  page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
}

export async function page(
  query,
  { page, limit },
  sort = { createdAt: -1, _id: -1 },
) {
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

export const limiter = (limit) =>
  rateLimit({
    windowMs: 60000,
    limit,
    handler: (req, res, next) =>
      next(Object.assign(new Error('Try again later'), { http: 429 })),
  })

export const audit = (actor, action, target, reason, before) =>
  Audit.create({ actorId: actor?.id, action, target, reason, before })

function authorize(access) {
  return async (req, res, next) => {
    // Handlers with their own signature or status token verify it separately.
    if (['public', 'signed', 'applicant'].includes(access)) return next()
    if (access === 'payer' && req.get('X-Status-Token')) return next()

    const token = req.get('Authorization')?.match(/^Bearer (.+)$/)?.[1]
    req.actor = await identify(token)
    const roles = access === 'payer' ? ['parent'] : access.split('|')
    check(
      access === 'any' || roles.includes(req.actor.role),
      403,
      'Role denied',
    )
    next()
  }
}

// A single declaration drives Express routing and the exported API contract.
export function route(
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
  contract.push({
    method,
    path,
    access,
    status,
    output,
    body: z.toJSONSchema(body, { io: 'input' }),
    query: z.toJSONSchema(query, { io: 'input' }),
    list: Boolean(options.list),
  })

  router[method.toLowerCase()](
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
      const payload = options.list
        ? { data: result.rows, pagination: result.pagination }
        : { data: result }
      res.status(status).json({ success: true, message: 'OK', ...payload })
    },
  )
}

export function crud(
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
    await after(doc, previous, ctx)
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

const errorCodes = {
  400: 'INVALID',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  429: 'LIMIT',
  500: 'INTERNAL',
}

function errorStatus(error) {
  if (error.http) return error.http
  if (error.code === 11000 || error.name === 'VersionError') return 409
  if (
    error instanceof z.ZodError ||
    ['ValidationError', 'MulterError', 'CastError'].includes(error.name) ||
    [400, 413].includes(error.status)
  )
    return 400
  return 500
}

export function errors(error, req, res, next) {
  if (res.headersSent) return next(error)
  const status = errorStatus(error)
  const code = errorCodes[status]
  const fieldErrors = Object.fromEntries(
    (error.issues || []).map((issue) => [issue.path.join('.'), issue.message]),
  )
  if (status === 500) console.error(req.method, req.route?.path, error.name)
  res.status(status).json({
    success: false,
    code,
    message: error.http ? error.message : code,
    fieldErrors,
  })
}
