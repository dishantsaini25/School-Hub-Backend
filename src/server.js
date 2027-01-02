import { createServer } from 'node:http'
import { app } from './app.js'
import { applicationConnection, connect } from './config/database.js'
import { env } from './config/env.js'
import { createLiveTargetHandler } from './verification/liveTarget.js'
import { startEmailWorker } from './services/emailWorker.service.js'

// Wait for target, replica, collection and required-index checks before listening.
await connect()
const verifyLiveTarget = createLiveTargetHandler({ env, connection: applicationConnection })
const server = createServer((req, res) => verifyLiveTarget(req, res, app))
server.once('close', startEmailWorker())
server.listen(Number(env.PORT) || 5000, () =>
  console.log('SchoolHub listening'),
)
