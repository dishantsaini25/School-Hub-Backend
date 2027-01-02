import {
  acceptInvitationSchema,
  changePasswordSchema,
  confirmEmailChangeSchema,
  emailChangeSchema,
  forgotPasswordSchema,
  loginSchema,
  logoutSchema,
  meSchema,
  refreshSchema,
  resetPasswordSchema,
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
  ...[
    ['/auth/accept-invitation', 'public', 'null', acceptInvitationSchema],
    ['/auth/forgot-password', 'public', 'accepted', forgotPasswordSchema],
    ['/auth/reset-password', 'public', 'null', resetPasswordSchema],
    ['/auth/email-change', 'any', 'accepted', emailChangeSchema],
    ['/auth/confirm-email-change', 'public', 'null', confirmEmailChangeSchema],
    ['/auth/logout-all', 'any', 'null', logoutSchema],
  ].map(([path, access, output, schema]) => entry({ method: 'POST', path, access, status: 200, output, schema })),
]
