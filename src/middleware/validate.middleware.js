import { id } from '../validators/common.validator.js'

// Keep parsed values in response locals so controllers receive defaults and coercions consistently.
export function validateRequest(schema, { raw = false } = {}) {
  return (req, res, next) => {
    const key = req.params.id ? id.parse(req.params.id) : undefined
    const body = raw ? req.body : schema.body.parse(req.body ?? {})
    const query = schema.query.parse(req.query)
    res.locals.validated = { key, body, query }
    next()
  }
}
