import { env, origins, validOrigin } from './env.js'
import mongoose from 'mongoose'

// Mongoose binds operations inside the callback to the current session.
mongoose.set('transactionAsyncLocalStorage', true)
export const applicationConnection = mongoose.connection
export const transaction = (fn) => applicationConnection.transaction(fn)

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
  // A successful connection alone does not establish support for multi-document transactions.
  const info = await applicationConnection.db.admin().command({ hello: 1 })
  if (!info.setName && info.msg !== 'isdbgrid')
    throw new Error('Transactions require a replica set')

  // Complete index initialization before the server accepts requests.
  for (const Model of Object.values(mongoose.models)) await Model.init()
}
