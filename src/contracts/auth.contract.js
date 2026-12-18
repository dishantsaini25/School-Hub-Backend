import {
  changePasswordSchema,
  loginSchema,
  logoutSchema,
  meSchema,
  refreshSchema,
} from '../validators/auth.validator.js'
import { entry } from './entry.js'

export const authContract = [
  entry({
    method: 'POST',
    path: '/auth/login',
    access: 'public',
    status: 200,
    output: 'user, accessToken + cookie',
    schema: loginSchema,
  }),
  entry({
    method: 'POST',
    path: '/auth/refresh',
    access: 'public',
    status: 200,
    output: 'user, accessToken + cookie',
    schema: refreshSchema,
  }),
  entry({
    method: 'POST',
    path: '/auth/logout',
    access: 'any',
    status: 200,
    output: 'null',
    schema: logoutSchema,
  }),
  entry({
    method: 'GET',
    path: '/auth/me',
    access: 'any',
    status: 200,
    output: 'User',
    schema: meSchema,
  }),
  entry({
    method: 'PATCH',
    path: '/auth/password',
    access: 'any',
    status: 200,
    output: 'null',
    schema: changePasswordSchema,
  }),
]
