import 'dotenv/config'
import mongoose from 'mongoose'

export const env = process.env
export const production = env.NODE_ENV === 'production'
export const origins = [env.PORTAL, env.SITE]

// Mongoose binds operations inside the callback to the current session.
mongoose.set('transactionAsyncLocalStorage', true)
export const transaction = (fn) => mongoose.connection.transaction(fn)

function validOrigin(origin) {
  if (!origin || !URL.canParse(origin)) return false
  const url = new URL(origin)
  return (
    url.origin === origin &&
    (url.protocol === 'https:' || (!production && url.protocol === 'http:'))
  )
}

export async function connect() {
  if (
    !env.JWT_SECRET ||
    env.JWT_SECRET.length < 40 ||
    !origins.every(validOrigin)
  )
    throw new Error('Check JWT_SECRET, SITE and PORTAL')
  if (!env.MONGODB_URI) throw new Error('Check MONGODB_URI')
  if (env.RAZORPAY_KEY_ID && !env.RAZORPAY_KEY_ID.startsWith('rzp_test_'))
    throw new Error('Only test keys allowed')

  await mongoose.connect(env.MONGODB_URI)
  const info = await mongoose.connection.db.admin().command({ hello: 1 })
  if (!info.setName && info.msg !== 'isdbgrid')
    throw new Error('Transactions require a replica set')

  // Complete index initialization before the server accepts requests.
  for (const Model of Object.values(mongoose.models)) await Model.init()
}
