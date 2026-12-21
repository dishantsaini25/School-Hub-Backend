import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { globSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import mongoose from 'mongoose'

// Use a private, disposable single-node replica set for transaction tests.
export async function startReplica(t) {
  let executable = process.env.TEST_MONGOD
  if (!executable && process.platform === 'win32' && process.env.ProgramFiles) {
    executable = globSync('MongoDB/Server/*/bin/mongod.exe', {
      cwd: process.env.ProgramFiles,
    })
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
      .map((file) => join(process.env.ProgramFiles, file))
      .at(-1)
  }
  // Ask the OS for a loopback port so concurrent suites can start independent replica sets.
  const probe = createServer()
  probe.listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const { port } = probe.address()
  await new Promise((resolve) => probe.close(resolve))

  const dir = await mkdtemp(join(tmpdir(), 'schoolhub-test-'))
  const host = '127.0.0.1:' + port
  const server = spawn(
    executable || 'mongod',
    [
      '--dbpath',
      dir,
      '--bind_ip',
      '127.0.0.1',
      '--port',
      String(port),
      '--replSet',
      'test',
      '--oplogSize',
      '50',
      '--wiredTigerCacheSizeGB',
      '0.25',
    ],
    { windowsHide: true, stdio: 'ignore' },
  )
  const closed = new Promise((resolve) => server.once('close', resolve))
  t.after(async () => {
    await mongoose.disconnect()
    if (server.pid && server.exitCode === null) server.kill()
    await closed
    await rm(dir, { recursive: true, force: true, maxRetries: 5 })
  })
  try {
    await once(server, 'spawn')
  } catch (error) {
    if (error.code !== 'ENOENT' || process.env.TEST_MONGOD) throw error
    t.skip(
      'Set TEST_MONGOD to a local mongod executable to run transaction tests',
    )
    return
  }

  const uri = 'mongodb://' + host + '/schoolhub_test'
  const client = new mongoose.mongo.MongoClient(
    uri + '?directConnection=true',
    {
      serverSelectionTimeoutMS: 15000,
    },
  )
  try {
    await client.connect()
    await client.db('admin').command({
      replSetInitiate: { _id: 'test', members: [{ _id: 0, host }] },
    })
  } finally {
    await client.close()
  }
  return uri + '?replicaSet=test'
}
