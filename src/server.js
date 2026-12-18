import { createServer } from 'node:http'
import { app } from './app.js'
import { connect } from './config/database.js'
import { env } from './config/env.js'

await connect()
const server = createServer(app)
server.listen(Number(env.PORT) || 5000, () =>
  console.log('SchoolHub listening'),
)
