import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import mongoose from 'mongoose'
import '../models/index.js'
import { connectVerifiedTarget } from '../config/database.js'
import { env } from '../config/env.js'
import { bootstrapAdmin } from '../services/adminBootstrap.service.js'

async function main() {
  if (process.argv.length !== 2 || !process.stdin.isTTY || !process.stdout.isTTY ||
      !env.OPS_MONGODB_URI || !env.DB_EXPECTED_NAME)
    throw new Error('Interactive approved target required')
  let muted = false
  const output = new Writable({
    write(chunk, encoding, callback) {
      if (!muted) process.stdout.write(chunk, encoding)
      callback()
    },
  })
  const prompt = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 })
  async function secretInput(label) {
    process.stdout.write(label)
    muted = true
    try {
      return await prompt.question('')
    } finally {
      muted = false
      process.stdout.write('\n')
    }
  }
  try {
    const target = await prompt.question('Type the approved database name: ')
    if (target !== env.DB_EXPECTED_NAME) throw new Error('Target confirmation failed')
    const name = await prompt.question('Admin name: ')
    const email = await prompt.question('Admin email: ')
    const password = await secretInput('Admin password: ')
    if (password !== await secretInput('Repeat password: ')) throw new Error('Passwords do not match')
    await connectVerifiedTarget(env.OPS_MONGODB_URI, target)
    const result = await bootstrapAdmin({ name, email, password })
    console.log('First Admin provisioned', result.userId)
  } finally {
    prompt.close()
    await mongoose.disconnect()
  }
}

try {
  await main()
} catch (error) {
  console.error(error.http === 409 ? 'An Admin already exists' : 'Bootstrap refused; check target, credentials and policy')
  process.exitCode = 1
}
