import { healthContract } from './health.contract.js'
import { authContract } from './auth.contract.js'
import { identityContract } from './identity.contract.js'
import { cmsContract } from './cms.contract.js'
import { academicsContract } from './academics.contract.js'
import { studentContract } from './student.contract.js'
import { teacherContract } from './teacher.contract.js'
import { familyContract } from './family.contract.js'

// Keep these groups in router mount order. Metadata must load without registering models.
export const contract = [
  ...healthContract,
  ...authContract,
  ...identityContract,
  ...cmsContract,
  ...academicsContract,
  ...studentContract,
  ...teacherContract,
  ...familyContract,
]
