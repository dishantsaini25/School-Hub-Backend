import bcrypt from 'bcryptjs'
import { z } from 'zod'
import { User } from '../models/user.model.js'
import { password as passwordSchema, text } from '../validators/common.validator.js'
import { email } from '../validators/identity.validator.js'
import { audit } from './audit.service.js'
import { transaction } from '../config/database.js'
import { check } from '../utils/error.util.js'
import { requireIdentityAddress } from './identityClaim.service.js'

const firstAdminId = '000000000000000000000001'
const credentials = z.strictObject({ name: text, email, password: passwordSchema })

// The command checks the target and required indexes before invoking this service.
export async function bootstrapAdmin(input) {
  const record = credentials.parse(input)
  const passwordHash = await bcrypt.hash(record.password, 12)
  try {
    return await transaction(async () => {
      check(!(await User.exists({ role: 'admin' })), 409, 'An Admin already exists')
      await requireIdentityAddress(record.email)
      const user = await User.create({
        _id: firstAdminId,
        role: 'admin',
        name: record.name,
        email: record.email,
        passwordHash,
        activationState: 'active',
        activatedAt: new Date(),
      })
      await audit(null, 'cli.admin.bootstrap', user.id)
      return { userId: user.id }
    })
  } catch (error) {
    if (error.code === 11000 && await User.exists({ role: 'admin' }))
      check(false, 409, 'An Admin already exists')
    throw error
  }
}
