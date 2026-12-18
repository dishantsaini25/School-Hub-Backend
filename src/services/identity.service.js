import { User } from '../models/user.model.js'
import { active } from '../utils/records.util.js'

export const account = (key, role) =>
  User.findOne({ _id: key, role, ...active })
