import { contract, router } from '../http.js'
import { healthContract } from '../contracts/health.contract.js'
import { authContract } from '../contracts/auth.contract.js'
import { healthRouter } from './health.router.js'
import { authRouter } from './auth.router.js'
import { identityContract } from '../contracts/identity.contract.js'
import { cmsContract } from '../contracts/cms.contract.js'
import { identityRouter } from './identity.router.js'
import { cmsRouter } from './cms.router.js'
import { academics, family, student, teacher } from './legacy.js'
import '../academics/routes.js'
import '../communication/teacher.js'
import '../family/routes.js'

router.use(healthRouter)
router.use(authRouter)
router.use(identityRouter)
router.use(cmsRouter)
router.use(academics.router)
router.use(student.router)
router.use(teacher.router)
router.use(family.router)

contract.push(
  ...healthContract,
  ...authContract,
  ...identityContract,
  ...cmsContract,
  ...academics.contract,
  ...student.contract,
  ...teacher.contract,
  ...family.contract,
)

export { router }
