import { createServer } from 'node:http'
import { app } from './app.js'
import { applicationConnection, connect } from './config/database.js'
import { env } from './config/env.js'
import { createLiveTargetHandler } from './verification/liveTarget.js'

// Wait for replica checks and index creation before accepting requests.
await connect()
const verifyLiveTarget = createLiveTargetHandler({ env, connection: applicationConnection })
const server = createServer((req, res) => verifyLiveTarget(req, res, app))
server.listen(Number(env.PORT) || 5000, () =>
  console.log('SchoolHub listening'),
)
