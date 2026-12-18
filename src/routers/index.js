import { contract, router } from '../http.js'
import { healthContract } from '../contracts/health.contract.js'
import { authContract } from '../contracts/auth.contract.js'
import { healthRouter } from './health.router.js'
import { authRouter } from './auth.router.js'
import { identityContract } from '../contracts/identity.contract.js'
import { cmsContract } from '../contracts/cms.contract.js'
import { identityRouter } from './identity.router.js'
import { cmsRouter } from './cms.router.js'
import { academicsContract } from '../contracts/academics.contract.js'
import { studentContract } from '../contracts/student.contract.js'
import { academicsRouter } from './academics.router.js'
import { studentRouter } from './student.router.js'
import { teacherContract } from '../contracts/teacher.contract.js'
import { teacherRouter } from './teacher.router.js'
import { family } from './legacy.js'
import '../family/routes.js'

router.use(healthRouter)
router.use(authRouter)
router.use(identityRouter)
router.use(cmsRouter)
router.use(academicsRouter)
router.use(studentRouter)
router.use(teacherRouter)
router.use(family.router)

contract.push(
  ...healthContract,
  ...authContract,
  ...identityContract,
  ...cmsContract,
  ...academicsContract,
  ...studentContract,
  ...teacherContract,
  ...family.contract,
)

export { router }
