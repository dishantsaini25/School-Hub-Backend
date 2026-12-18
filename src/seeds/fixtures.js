import bcrypt from 'bcryptjs'
import { User } from '../models/user.model.js'
import { ParentLink } from '../models/parentLink.model.js'
import { password } from '../validators/common.validator.js'

export async function fixtures(pass) {
  // The synthetic accounts share a demo password. Validate and hash it once before creating any account.
  const passwordHash = await bcrypt.hash(password.parse(pass), 12)
  const ids = {}
  for (const name of [
    'admin',
    'teacher',
    'teacher2',
    'student',
    'student2',
    'student3',
    'student4',
    'parent',
    'parent2',
  ]) {
    const user = await User.create({
      name,
      email: name + '@school.test',
      role: name.replace(/\d+$/, ''),
      passwordHash,
    })
    ids[name] = user.id
  }

  // Leave student4 unlinked for guardian access checks.
  for (const [parentId, studentId] of [
    [ids.parent, ids.student],
    [ids.parent, ids.student2],
    [ids.parent2, ids.student3],
  ]) {
    await ParentLink.create({ parentId, studentId, relation: 'guardian' })
  }
  return ids
}
