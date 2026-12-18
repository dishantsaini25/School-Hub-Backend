import { contract, router } from '../http.js'
import { healthContract } from '../contracts/health.contract.js'
import { authContract } from '../contracts/auth.contract.js'
import { healthRouter } from './health.router.js'
import { authRouter } from './auth.router.js'
import { academics, cms, family, identity, student, teacher } from './legacy.js'
import '../identity/routes.js'
import '../identity/cms.js'
import '../academics/routes.js'
import '../communication/teacher.js'
import '../family/routes.js'

router.use(healthRouter)
router.use(authRouter)
router.use(identity.router)
router.use(cms.router)
router.use(academics.router)
router.use(student.router)
router.use(teacher.router)
router.use(family.router)

contract.push(
  ...healthContract,
  ...authContract,
  ...identity.contract,
  ...cms.contract,
  ...academics.contract,
  ...student.contract,
  ...teacher.contract,
  ...family.contract,
)

export { router }
