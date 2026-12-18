import { createServer } from 'node:http'
import { app } from './app.js'
import { connect } from './config/database.js'
import { env } from './config/env.js'

// Wait for replica checks and index creation before accepting requests.
await connect()
const server = createServer(app)
server.listen(Number(env.PORT) || 5000, () =>
  console.log('SchoolHub listening'),
)
