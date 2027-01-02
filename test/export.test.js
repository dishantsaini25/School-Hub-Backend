import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { devNull, tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { extractForms } from '../export.js'
import { contract } from '../src/contracts/index.js'
import { familyContract } from '../src/contracts/family.contract.js'

const creation = contract.find(({ method, path }) => method === 'POST' && path === '/public/enquiries')
const application = familyContract.find(({ replayStatus }) => replayStatus === 200)
const exporterUrl = new URL('../export.js', import.meta.url)
const runNode = promisify(execFile)
const childOptions = {
  env: { ...process.env, DOTENV_PATH: devNull, DOTENV_CONFIG_PATH: devNull }, windowsHide: true,
}

test('export validates known optional metadata alongside required fields', () => {
  assert.ok(extractForms([creation, application]))
  assert.ok(extractForms([{ ...application, alternateSuccessStatuses: [200, 202] }]))
  for (const change of [
    { extra: true }, { status: '201' }, { body: { type: 'string' } },
    { alternateSuccessStatuses: null }, { alternateSuccessStatuses: [] }, { alternateSuccessStatuses: [200, 200] },
    { alternateSuccessStatuses: [201] }, { alternateSuccessStatuses: [300] }, { alternateSuccessStatuses: ['200'] },
    { alternateSuccessStatuses: [200], status: 400 }, { replayStatus: 201 }, { replayStatus: 500 },
    { replayStatus: '200' }, { replayStatus: 202, alternateSuccessStatuses: [200] },
    { headers: null }, { headers: {} }, { headers: [] }, { headers: { 'Bad Name': 'valid description' } },
    { headers: { 'X-Token': 12 } }, { headers: { 'X-Token': ' ' } },
    { headers: { 'X-Token': 'valid', 'x-token': 'duplicate' } },
  ]) assert.throws(() => extractForms([{ ...creation, ...change }]), /contract fields|metadata|body|success statuses|replay status|request headers/)
  const { path: _path, ...incomplete } = creation
  assert.throws(() => extractForms([incomplete]), /required contract fields/)
  const roster = contract.find(({ path }) => path === '/teacher/classes/:id/students')
  assert.ok(extractForms([roster]))
  assert.throws(() => extractForms([{ ...roster, query: { anyOf: [{ type: 'string' }, roster.query.anyOf[0]] } }]),
    /query alternative 1/)
})

test('exporter CLI preserves full API order and optional metadata in an isolated directory', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'schoolhub export r10-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const script = fileURLToPath(exporterUrl)
  const { stdout } = await runNode(process.execPath, [script, directory], childOptions)
  const read = async name => JSON.parse(await readFile(join(directory, name + '.json'), 'utf8'))
  const [api, models, forms] = await Promise.all(['api', 'models', 'forms'].map(read))
  assert.match(stdout, /Exported 227 API operations, 39 models/)
  assert.equal(familyContract.length, 33)
  assert.equal(api.length, 227)
  assert.equal(models.length, 39)
  assert.deepEqual(api, JSON.parse(JSON.stringify(contract)))
  assert.deepEqual(api.find(({ path, method }) => path === creation.path && method === creation.method)
    .alternateSuccessStatuses, [200])
  assert.ok(forms['POST /public/enquiries'])
})

test('importing the exporter with or without a main script produces no CLI output or files', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'schoolhub export import-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const importer = 'import exporter.mjs'
  const importCode = 'await import(' + JSON.stringify(exporterUrl.href) + ')'
  await writeFile(join(directory, importer), importCode)

  for (const args of [
    [importer, 'unexpected output'],
    ['--input-type=module', '--eval', 'if (process.argv[1] !== undefined) throw Error("Unexpected entry"); ' + importCode],
  ]) {
    const { stdout, stderr } = await runNode(process.execPath, args, { ...childOptions, cwd: directory })
    assert.equal(stdout, '')
    assert.equal(stderr, '')
    assert.deepEqual(await readdir(directory), [importer])
  }
})
