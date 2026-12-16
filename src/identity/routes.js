import { z } from 'zod'
import { route } from '../http.js'
import { get, password } from '../schema.js'
import { login, logout, refresh } from './auth.js'
import { User } from './models.js'

export const email = z.email().max(160).toLowerCase()

route('GET', '/health', 'public', {}, 'status', () => ({ status: 'up' }))

route(
  'POST',
  '/auth/login',
  'public',
  { email, password },
  'user, accessToken + cookie',
  login,
  { status: 200, limit: 15 },
)

route(
  'POST',
  '/auth/refresh',
  'public',
  {},
  'user, accessToken + cookie',
  refresh,
  { status: 200, limit: 30 },
)

route('POST', '/auth/logout', 'any', {}, 'null', logout, { status: 200 })
route('GET', '/auth/me', 'any', {}, 'User', (ctx) => get(User, ctx.actor.id))

// The password-change branch of logout revokes every session for this user.
route(
  'PATCH',
  '/auth/password',
  'any',
  { currentPassword: password, newPassword: password },
  'null',
  logout,
)
