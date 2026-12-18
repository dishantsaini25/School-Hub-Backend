import express from 'express'
import { bindLegacyRoutes } from '../http.js'

// These bindings are removed at C4-J after the native routers are in place.
function legacyRouter() {
  const router = express.Router()
  const contract = []
  return { router, contract, ...bindLegacyRoutes(router, contract) }
}

export const health = legacyRouter()
export const auth = legacyRouter()
export const identity = legacyRouter()
export const cms = legacyRouter()
export const academics = legacyRouter()
export const student = legacyRouter()
export const teacher = legacyRouter()
export const family = legacyRouter()
