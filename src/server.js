import { createServer } from 'node:http'
import { app } from './app.js'
import { connect, env } from './config.js'

await connect()
const server = createServer(app)
server.listen(Number(env.PORT) || 5000, () =>
  console.log('SchoolHub listening'),
)
