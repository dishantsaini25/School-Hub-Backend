import bcrypt from 'bcryptjs'
import mongoose from 'mongoose'
import { date, password } from '../validators/common.validator.js'
import { addAcademicFixtures } from './academicFixtures.js'
import { addSchoolworkFixtures } from './schoolworkFixtures.js'
import { addOfficeFixtures } from './officeFixtures.js'
import { addCommunityFixtures } from './communityFixtures.js'

const cohortSizes = { admin: 2, teacher: 12, student: 120, parent: 90 }
const legacyAccounts = new Set(['admin', 'teacher', 'teacher2', 'student', 'student2',
  'student3', 'student4', 'parent', 'parent2'])

export function dateOffset(referenceDate, days) {
  const value = new Date(referenceDate + 'T00:00:00.000Z')
  value.setUTCDate(value.getUTCDate() + days)
  return value.toISOString().slice(0, 10)
}

async function addIdentities(add, pass) {
  const passwordHash = await bcrypt.hash(password.parse(pass), 12)
  const accounts = Object.fromEntries(Object.entries(cohortSizes).map(([role, count]) => [
    role, Array.from({ length: count }, (_, index) => {
      const number = index + 1
      const login = role + (number === 1 ? '' : String(number))
      return add('User', {
        name: legacyAccounts.has(login) ? login : `Example ${role} ${number}`,
        email: login + '@school.test',
        role,
        code: `DEMO-${role.toUpperCase()}-${String(number).padStart(3, '0')}`,
        passwordHash,
      })
    }),
  ]))
  const guardians = new Map()
  accounts.student.forEach((student, index) => {
    if (index === 3) return
    const parent = accounts.parent[index < 2 ? 0 : index === 2 ? 1 : 2 + ((index - 4) % 87)]
    guardians.set(student._id, parent)
    add('ParentLink', { parentId: parent._id, studentId: student._id, relation: 'guardian' })
  })
  return { accounts, guardians }
}

// Build the full graph before the transaction. References survive retries within one run.
export async function fixtures(pass, referenceDate) {
  const reference = date.parse(referenceDate)
  const batches = new Map()
  const onDate = (days) => dateOffset(reference, days)

  function add(model, fields, timestamp = reference) {
    const at = new Date(timestamp + 'T12:00:00.000Z')
    const row = { _id: new mongoose.Types.ObjectId(), createdAt: at, updatedAt: at, ...fields }
    if (!batches.has(model)) batches.set(model, [])
    batches.get(model).push(row)
    return row
  }

  const { accounts, guardians } = await addIdentities(add, pass)
  const academics = addAcademicFixtures(add, { accounts, onDate })
  addSchoolworkFixtures(add, { accounts, guardians, onDate, ...academics })
  addOfficeFixtures(add, { accounts, onDate, ...academics })
  addCommunityFixtures(add, { accounts, guardians, onDate, ...academics })
  return batches
}
