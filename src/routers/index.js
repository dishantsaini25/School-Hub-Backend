import { contract, router } from '../http.js'
import { academics, auth, cms, family, health, identity, student, teacher } from './legacy.js'
import '../identity/routes.js'
import '../identity/cms.js'
import '../academics/routes.js'
import '../communication/teacher.js'
import '../family/routes.js'

router.use(health.router)
router.use(auth.router)
router.use(identity.router)
router.use(cms.router)
router.use(academics.router)
router.use(student.router)
router.use(teacher.router)
router.use(family.router)

contract.push(
  ...health.contract,
  ...auth.contract,
  ...identity.contract,
  ...cms.contract,
  ...academics.contract,
  ...student.contract,
  ...teacher.contract,
  ...family.contract,
)

export { router }
