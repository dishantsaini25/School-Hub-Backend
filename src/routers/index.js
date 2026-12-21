import express from 'express'
import { healthRouter } from './health.router.js'
import { authRouter } from './auth.router.js'
import { identityRouter } from './identity.router.js'
import { cmsRouter } from './cms.router.js'
import { academicsRouter } from './academics.router.js'
import { studentRouter } from './student.router.js'
import { teacherRouter } from './teacher.router.js'
import { familyRouter } from './family.router.js'

export const router = express.Router()

// Mount each group once. The parity suite compares this traversal order with the public contract.
router.use(healthRouter)
router.use(authRouter)
router.use(identityRouter)
router.use(cmsRouter)
router.use(academicsRouter)
router.use(studentRouter)
router.use(teacherRouter)
router.use(familyRouter)
