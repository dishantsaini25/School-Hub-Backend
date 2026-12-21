
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { globSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import net from 'node:net'
import { devNull } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const root = fileURLToPath(new URL('../../', import.meta.url))
const evidenceDir = resolve(root, '../important/SchoolHub-v5/Day-05/S1-Postman-Verification')
const plan = JSON.parse(await readFile(new URL('./s1-day5-plan.json', import.meta.url), 'utf8'))
const sourcePath = resolve(root, 'docs/postman/s1-day5.postman_collection.json')
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
const raw = await readFile(sourcePath)
const collection = JSON.parse(raw)
const shaBefore = sha256(raw)
const loopback = '127.0.0.1'
const runId = randomUUID()
const dbName = 'schoolhub_s1_' + runId.replaceAll('-', '')
const cases = new Map()
const captured = new Map()
const results = []
const outcome = new Map()
const fixtures = []
const permittedPorts = new Set()
const cleanup = {}
const scriptWarnings = [...collection.event,...collection.item.flatMap(folder=>
  folder.item.flatMap(item=>item.event))].flatMap(event=>event.script.exec).join('\n')
let mongoose, db, bootstrap, mongo, mongoClosed, storage, server, stopped
let apiBase, mongoPort
let blockedConnections = 0
let outboundGuard
let schoolCookie
const started = performance.now()
const actorIds = new Map()
const vars = new Map(collection.variable.map(({ key, value }) => [key, value]))
const catalogSecrets = {
  catalogPassword: 'catalog-' + randomBytes(16).toString('hex'),
  catalogCurrentPassword: 'admin-' + randomBytes(16).toString('hex'),
  catalogNewPassword: 'rotated-' + randomBytes(16).toString('hex'),
  teacherPassword: 'teacher-' + randomBytes(16).toString('hex'),
}

class VerificationError extends Error { }
function verify(condition, label) {
  if (!condition) throw new VerificationError(label)
}
const id = value => /^[a-f0-9]{24}$/.test(String(value))
const text = value => typeof value === 'string' && value.length > 0
const stableId = (f,i) => String(f).padStart(2,'0')+'.'+String(i+1).padStart(2,'0')
const digestFile = async file => sha256(await readFile(resolve(root,file)))
const protectedFiles = [plan.source,'docs/ERD.md','export.js','test/fixtures/v4-baseline.json']
const originalDigests = Object.fromEntries(await Promise.all(protectedFiles.map(async file => [file,await digestFile(file)])))

function inventory() {
  assert.equal(process.versions.node.split('.')[0], '24', 'Node 24 is required')
  assert.equal(shaBefore, plan.collectionSha256, 'Collection hash differs from approved plan')
  assert.equal(plan.source,'docs/postman/s1-day5.postman_collection.json')
  assert.deepEqual(plan.network,{bind:loopback,redirects:false,providerMode:false})
  const counts = collection.item.map(f => f.item.length)
  const catalog = counts.slice(1,8).reduce((a,b)=>a+b,0)
  assert.deepEqual({catalog,workflow:counts[8],negative:counts[9],cleanup:counts[10],
    providerDependent:counts[11],total:counts.reduce((a,b)=>a+b,0)},plan.inventory)
  collection.item.forEach((folder,f)=>folder.item.forEach((request,i)=>{
    cases.set(stableId(f,i), request)
  }))
  const keys = collection.item.slice(1,8).flatMap(f=>f.item.map(i=>i.request.method+' '+i.request.url))
  assert.equal(new Set(keys).size,78)
  const scheduled = new Set()
  for (const step of plan.steps) {
    verify(!scheduled.has(step.id) && (step.requires??[]).every(x=>scheduled.has(x)), 'Plan dependency order is invalid')
    const source = cases.get(step.source??step.id)
    verify(source && (step.source || source.name===step.request), 'Plan source reference is invalid')
    if (!step.source) {
      verify(source.request.method===step.method, 'Plan method differs from collection')
      const test = source.event.find(e=>e.listen==='test').script.exec.join('\n')
      verify(test.includes('have.status('+step.status+')'), 'Plan status differs from collection')
    }
    verify(step.mode==='catalog' || step.mode==='workflow' || (step.mode==='never' && text(step.skip)), 'Provider mode and unexplained skips are forbidden')
    scheduled.add(step.id)
  }
  verify([...cases.keys()].every(id=>scheduled.has(id)), 'Missing collection requests')
  for(const event of [...collection.event,...[...cases.values()].flatMap(x=>x.event)]) {
    verify(['prerequest','test'].includes(event.listen) && event.script.type==='text/javascript', 'Incompatible collection script type')
    new vm.Script(event.script.exec.join('\n'))
  }
}

// Narrow compatibility layer for the actual collection scripts. Unknown calls or
// assertion properties fail the step. A sandbox error before Send blocks execution.
function expectation(value, count) {
  let negate=false, includes=false
  const check = (condition,label) => {
    count()
    verify(Boolean(condition)!==negate,'Collection assertion failed: '+label)
    negate=false
    includes=false
    return chain
  }
  const methods = {
    equal: expected=>check(value===expected,'equal'),
    a: type=>check(type==='array'?Array.isArray(value):value!==null&&typeof value===type,'type '+type),
    match: pattern=>check(typeof value==='string'&&pattern.test(value),'match'),
    property: key=>check(value!=null&&Object.hasOwn(value,key),'property '+key),
    keys: (...keys)=>check(value!=null&&keys.every(k=>Object.hasOwn(value,k))&&(includes||Object.keys(value).length===keys.length),'object keys'),
    least: n=>check(value>=n,'minimum'),
    most: n=>check(value<=n,'maximum'),
    within: (a,b)=>check(value>=a&&value<=b,'range'),
  }
  const links=new Set(['to','be','have','all','at','and'])
  const chain=new Proxy({}, {get(_,key){
    if(key==='not'){negate=!negate;return chain}
    if(key==='include'){includes=true;return chain}
    if(key==='empty')return check(value!=null&&value.length===0,'empty')
    if(key==='an')return methods.a
    if(links.has(key))return chain
    if(Object.hasOwn(methods,key))return methods[key]
    throw new VerificationError('Unsupported Postman assertion property')
  }})
  return chain
}

const skipSignal=Symbol('skipRequest')
function sandbox(headers, requestBody) {
  const local=new Map()
  let response, tests=0, assertions=0, nextCalls=0
  let warning
  const count=()=>{assertions++}
  const pm={
    collectionVariables:{get:k=>vars.get(k),set:(k,v)=>vars.set(k,v)},
    variables:{get:k=>local.has(k)?local.get(k):vars.get(k),set:(k,v)=>local.set(k,v),
      replaceIn(value){ return value.replace(/\{\{(\$guid|\w+)\}\}/g,(_,k)=>k==='$guid'?randomUUID():String(local.get(k)??vars.get(k)??'')) }},
    request:{body:requestBody,headers:{upsert:({key,value})=>headers.set(key.toLowerCase(),value)}},
    execution:{setNextRequest(value){verify(value===null,'Unsupported automatic request scheduling');nextCalls++},
      skipRequest(){throw skipSignal}},
    response:{
      json:()=>response.body,
      headers:{get:name=>{const value=response.headers[name.toLowerCase()];return Array.isArray(value)?value[0]:value??null}},
      to:{have:{status(value){count();verify(response.status===value,'Collection HTTP status assertion')}}},
    },
    expect: value=>expectation(value,count),
    test(_name, callback){tests++;callback()},
  }
  const context=vm.createContext({pm,console:{warn(message){
    if (text(message)&&scriptWarnings.includes(JSON.stringify(message))) warning=message
  }}},{codeGeneration:{strings:false,wasm:false}})
  return {
    execute(events, listen){for (const event of events.filter(e=>e.listen===listen))new vm.Script(event.script.exec.join('\n')).runInContext(context,{timeout:1000})},
    nextCalls:()=>nextCalls,
    warning:()=>warning,
    counts:()=>({tests,assertions}),
    respond:value=>{response=value},
    interpolate(value){
      return value.replace(/\{\{(\w+)\}\}/g,(_,key)=>{
        const v=pm.variables.get(key)
        verify(v!==undefined&&v!==null,'Unresolved collection variable '+key)
        return String(v)
      })
    },
  }
}

function listen(target) {
  target.listen(0,loopback)
  return once(target,'listening').then(()=>target.address().port)
}
async function closeServer(target) {
  if (target?.listening) {
    const closed=once(target,'close')
    target.close()
    target.closeAllConnections?.()
    await closed
  }
}
async function startRuntime() {
  storage=await mkdtemp(join(evidenceDir,'s1-replica-'))
  const probe=net.createServer()
  try { mongoPort=await listen(probe) } finally { await closeServer(probe) }
  permittedPorts.add(mongoPort)
  const connect=net.Socket.prototype.connect
  outboundGuard=connect
  net.Socket.prototype.connect=function (...args) {
    const first=Array.isArray(args[0])?args[0][0]:args[0]
    const destination=typeof first==='object'&&first!==null?first:{port:first,host:args[1]}
    if (destination.host!==loopback || !permittedPorts.has(Number(destination.port)) || destination.path) {
      blockedConnections++
      throw new VerificationError('Outbound connection blocked: destination outside isolated loopback ports')
    }
    return connect.apply(this,args)
  }

  const executable=process.env.TEST_MONGOD || (process.platform==='win32'&&process.env.ProgramFiles
    ?globSync('MongoDB/Server/*/bin/mongod.exe',{cwd:process.env.ProgramFiles})
      .sort((a,b)=>a.localeCompare(b,enUS,{numeric:true})).map(p=>join(process.env.ProgramFiles,p)).at(-1)
    :undefined) || 'mongod'
  mongo=spawn(executable,['--dbpath',storage,'--bind_ip',loopback,'--port',String(mongoPort),
    '--replSet','s1verify','--oplogSize','50','--wiredTigerCacheSizeGB','0.25'],{windowsHide:true,stdio:'ignore'})
  mongoClosed=once(mongo,'close').catch(()=>[])
  await once(mongo,'spawn')
  const uri='mongodb://'+loopback+':'+mongoPort+'/'+dbName
  Object.assign(process.env,{
    DOTENV_CONFIG_PATH:devNull,DOTENV_PATH:devNull,NODE_ENV:'test',
    MONGODB_URI:uri+'?replicaSet=s1verify',
    JWT_SECRET:randomBytes(32).toString('hex'),PORTAL:'http://127.0.0.1:5173',SITE:'http://127.0.0.1:3000',
    CLOUDINARY_URL:'',RAZORPAY_KEY_ID:'',RAZORPAY_KEY_SECRET:'',RAZORPAY_WEBHOOK_SECRET:'',OPENAI_API_KEY:'',
  })
  mongoose=(await import('mongoose')).default
  bootstrap=new mongoose.mongo.MongoClient(uri+'?directConnection=true',{serverSelectionTimeoutMS:15000})
  verify(bootstrap.db().databaseName===dbName && new URL(uri).hostname===loopback,'Disposable MongoDB target check failed')
  await bootstrap.connect()
  await bootstrap.db('admin').command({replSetInitiate:{_id:'s1verify',members:[{_id:0,host:loopback+':'+mongoPort}]}})
  await bootstrap.close()
  bootstrap=undefined
  const { app }=await import('../../src/app.js')
  const { connect: connectApp }=await import('../../src/config/database.js')
  await connectApp()
  db=mongoose.connection.db
  const hello=await db.admin().command({hello:1})
  verify(db.databaseName===dbName && hello.setName==='s1verify' && hello.isWritablePrimary &&
    hello.logicalSessionTimeoutMinutes && hello.hosts.length===1 && hello.hosts[0]===loopback+':'+mongoPort,
  'Replica set identity, primary or session prerequisites failed')
  await mongoose.connection.transaction(async session=>{
    await db.collection('media').findOne({}, {session})
  })

  const { makeUser }=await import('../../src/services/identity.service.js')
  for(const role of ['admin','teacher']){
    const email='s1-fixture-'+role+'@example.test'
    const password=role==='admin'?catalogSecrets.catalogCurrentPassword:catalogSecrets.teacherPassword
    const user=await makeUser({email,password,role,name:'Synthetic S1 '+role})
    actorIds.set(role,user.id)
    vars.set(role+'Email',email)
    vars.set(role+'Password',password)
    fixtures.push({model:'User',role,id:user.id})
  }
  const media=await mongoose.model('Media').create({url:'https://cdn.example.test/s1-fixture.png',publicId:'synthetic-s1-no-remote-asset'})
  captured.set('fixtureMedia',media.id)
  fixtures.push({model:'Media',id:media.id,purpose:'Shared CMS prerequisite with no remote asset'})
  Object.entries(catalogSecrets).filter(([k])=>k.startsWith('catalog')).forEach(([k,v])=>vars.set(k,v))
  vars.set('portalOrigin',process.env.PORTAL)
  server=app.listen(0,loopback)
  await once(server,'listening')
  verify(server.address().address===loopback,'HTTP listener is not loopback')
  const port=server.address().port
  permittedPorts.add(port)
  apiBase='http://'+loopback+':'+port+'/api/v1'
  vars.set('baseUrl',apiBase)
}
const enUS='en-US'

function send(url, method, headers, body) {
  const target=new URL(url)
  const base=new URL(apiBase)
  verify(target.origin===base.origin&&target.pathname.startsWith('/api/v1/')&&!target.username&&!target.password,
    'Request target is outside the approved loopback listener')
  verify(!headers.has('cookie'),'Auth cookie must come from the runner cookie jar')
  if(schoolCookie&&target.pathname.startsWith('/api/v1/auth/')) headers.set('cookie','school='+schoolCookie)
  if(body!==undefined) headers.set('content-length',String(Buffer.byteLength(body)))
  return new Promise((resolveResponse,reject)=>{
    const req=request(target,{method,headers:Object.fromEntries(headers),agent:false,timeout:8000},res=>{
      const chunks=[]
      res.on('data',chunk=>chunks.push(chunk))
      res.on('error',reject)
      res.on('end',()=>{
        const cookies=res.headers['set-cookie']??[]
        for(const cookie of cookies){
          const match=cookie.match(/^school=([^;]*);/i)
          if(!match)continue
          const validPath=/;\s*Path=\/api\/v1\/auth(?:;|$)/i.test(cookie)
          verifyCookie(validPath && !/;\s*Domain=/i.test(cookie) && !/;\s*Secure(?:;|$)/i.test(cookie),reject)
          if(!validPath||/;\s*(?:Domain=|Secure(?:;|$))/i.test(cookie))return
          schoolCookie=match[1]||undefined
        }
        try { resolveResponse({status:res.statusCode,headers:res.headers,body:JSON.parse(Buffer.concat(chunks).toString())}) }
        catch { reject(new VerificationError('API returned invalid JSON')) }
      })
    })
    req.on('timeout',()=>req.destroy(new VerificationError('HTTP timeout; outcome may be uncertain')))
    req.on('error',reject)
    req.end(body)
  })
}
function verifyCookie(condition,reject) {
  if(!condition)reject(new VerificationError('Unsupported server cookie attributes for isolated HTTP runner'))
}

const sessionKey=token=>{
  if(!token)return undefined
  const part=token.split('.')[1]
  if(!part)return undefined
  const value=JSON.parse(Buffer.from(part,'base64url').toString()).sid
  verify(id(value),'Malformed returned session ID')
  return value
}
const collectionFor=name=>db.collection(mongoose.model(name).collection.name)
const _id=value=>new mongoose.Types.ObjectId(value)
const find=(name,value)=>collectionFor(name).findOne({_id:_id(value)})
const stringify=value=>JSON.stringify(value)
const snapshot=async()=>stringify(await Promise.all(mongoose.modelNames().map(name=>
  collectionFor(name).find().sort({_id:1}).toArray())))
const byAction=async action=>collectionFor('Audit').find({action}).sort({_id:1}).toArray()
const safeAuditFields=['_id','action','actorId','actorLabel','createdAt','target'].sort()
const sameSet=(x,y)=>stringify([...x].sort())===stringify([...y].sort())
const resourceModels={users:'User',students:'User',teachers:'User',parents:'User','parent-links':'ParentLink',
  pages:'CMS_pages',heroes:'CMS_heroes',gallery:'CMS_gallery',notices:'CMS_notices',events:'CMS_events',faqs:'CMS_faqs',settings:'CMS_settings',
  enquiries:'Enquiry','audit-logs':'Audit',media:'Media'}

async function projection(url,data,payload,step) {
  let checks=0
  const ensure=(condition,label)=>{verify(condition,label);checks++}
  if(step.assertId)ensure(data._id===captured.get(step.assertId),'Captured resource identity mismatch')
  for(const [field,ref] of Object.entries(step.present??{})){
    const rows=field==='list'?data:data[field]
    ensure(rows.some(x=>x._id===captured.get(ref)),'Expected captured record is missing')
  }
  for(const [field,ref] of Object.entries(step.absent??{})){
    const rows=field==='list'?data:data[field]
    ensure(rows.every(x=>x._id!==captured.get(ref)),'Archived resource leaked in active projection')
  }
  const p=url.pathname.slice('/api/v1'.length)
  if(p==='/admin/dashboard'){
    const [students,pending,unpaid,recent]=await Promise.all([
      collectionFor('User').countDocuments({role:'student',archived:false}),
      collectionFor('Application').countDocuments({status:'submitted'}),
      collectionFor('Invoice').countDocuments({paid:false}),
      collectionFor('Audit').find().sort({_id:-1}).limit(5).toArray(),
    ])
    ensure(data.students===students&&data.pending===pending&&data.unpaid===unpaid,'Dashboard count does not match storage')
    ensure(data.recent.every(row=>sameSet(Object.keys(row),safeAuditFields)),'Dashboard audit DTO leaked fields')
    ensure(stringify(data.recent.map(r=>r._id))===stringify(recent.map(r=>String(r._id))),'Dashboard recent order mismatch')
  }
  if(payload.pagination){
    const {page,limit,total,totalPages}=payload.pagination
    const requestedPage=Number(url.searchParams.get('page')??1)
    const requestedLimit=Number(url.searchParams.get('limit')??25)
    ensure(page===requestedPage&&limit===requestedLimit&&totalPages===Math.ceil(total/limit),'Pagination window does not match request')
    const bucket=p.split('/').at(-1), model=resourceModels[bucket]
    ensure(!!model,'Unexpected paginated output')
    const filter=['enquiries','audit-logs'].includes(bucket)?{}:{archived:false}
    const roles={students:'student',teachers:'teacher',parents:'parent'}
    if(roles[bucket])filter.role=roles[bucket]
    const col=collectionFor(model)
    ensure(await col.countDocuments(filter)===total,'Pagination total does not match database scope')
    const rows=await col.find(filter).sort({createdAt:-1,_id:-1}).skip((page-1)*limit).limit(limit).toArray()
    ensure(stringify(data.map(r=>r._id))===stringify(rows.map(r=>String(r._id))),'Pagination order or membership mismatch')
    if(bucket==='audit-logs')ensure(data.every(row=>sameSet(Object.keys(row),safeAuditFields)),'Audit response exposed internal fields')
  }
  const publicItems=p==='/public/home'?Object.entries(data).map(([k,v])=>[k,v]):
    p.startsWith('/public/pages/')?[['pages',[data]]]:
    p.startsWith('/public/')?[[p.split('/').at(-1),data]]:[]
  for(const [bucket,rows] of publicItems){
    const wrapped=bucket==='pages'
    const filter={archived:false,status:'published',...(wrapped?{slug:decodeURIComponent(p.split('/').at(-1))}:{})}
    const docs=await collectionFor(resourceModels[bucket]).find(filter).sort({updatedAt:-1,_id:-1}).toArray()
    const projected=[]
    for(const doc of docs){
      const fields=['_id','title','body','status','createdAt','updatedAt']
      if(wrapped)fields.push('slug')
      if(bucket==='events')fields.push('date')
      const expected=Object.fromEntries(fields.map(k=>[k,doc[k]]))
      if(bucket==='heroes'||bucket==='gallery'){
        const media=await collectionFor('Media').findOne({_id:doc.imageId,archived:false})
        if(!media)continue
        expected.imageId={url:media.url}
      }
      projected.push(expected)
    }
    ensure(rows.length===projected.length,'Public projection count differs from eligible stored records')
    for(const [i,row] of rows.entries()){
      ensure(sameSet(Object.keys(row),Object.keys(projected[i])),'Public projection leaked or omitted fields')
      for(const k of Object.keys(row))ensure(stringify(row[k])===stringify(projected[i][k]),'Public projection value does not match eligible source')
    }
  }
  if(p==='/admin/media'){
    const docs=await collectionFor('Media').find({archived:false}).toArray()
    ensure(sameSet(data.map(r=>r._id),docs.map(r=>String(r._id))),'Media list contains missing or inactive rows')
  }
  if(p==='/auth/me') {
    const actor=step.actor==='teacher'?'teacher':'admin'
    ensure(data._id===actorIds.get(actor)&&data.role===actor,'Current identity differs from expected real session')
  }
  return checks
}

async function persistence(step, result, requestData, prior, url, action) {
  if(step.verify==='no-mutation'){
    verify(await snapshot()===prior.snapshot,'Rejected request changed persisted state')
    return {checks:1,proof:'No database document changed'}
  }
  if(step.verify==='projection')return {checks:await projection(url,result.data,result,step),proof:'Stored scope and response projection checked where applicable'}
  const audits=await byAction(action)
  const newRows=audits.filter(x=>!prior.auditIds.has(String(x._id)))
  verify(newRows.length===1,'Expected exactly one committed audit for the operation')
  const audit=newRows[0]
  let checks=1
  const ensure=(condition,label)=>{verify(condition,label);checks++}
  const data=result.data
  if(step.verify==='session'){
    const path=url.pathname.slice('/api/v1'.length)
    if(path==='/auth/login'||path==='/auth/refresh'){
      const role=step.actor==='teacher login'?'teacher':'admin'
      const sid=sessionKey(data.accessToken)
      const login=await find('Login',sid)
      ensure(login?.archived===false&&String(login.userId)===actorIds.get(role)&&data.user._id===actorIds.get(role),'Returned token has no active session for the expected actor')
      ensure(text(schoolCookie)&&schoolCookie!==prior.cookie,'School cookie missing or not rotated')
      if(path.endsWith('/refresh')){
        ensure(id(prior.sid)&&prior.sid!==sid&&(await find('Login',prior.sid))?.archived===true,'Refresh did not revoke the previous session')
      }
    }else{
      ensure(id(prior.sid)&&(await find('Login',prior.sid))?.archived===true,'Authenticated session was not revoked')
      ensure(!schoolCookie,'School cookie was not cleared')
      ensure(String(audit.actorId)===actorIds.get(step.actor),'Auth audit actor mismatch')
      if(path.endsWith('/password')){
        const active=await collectionFor('Login').countDocuments({userId:_id(actorIds.get(step.actor)),archived:false})
        ensure(active===0,'Password change left active sessions')
        const { compare }=(await import('bcryptjs')).default
        const user=await find('User',actorIds.get(step.actor))
        ensure(await compare(requestData.newPassword,user.passwordHash),'Changed password was not persisted')
      }
    }
    return {checks,proof:'Session state, cookie and committed auth audit checked'}
  }
  const model=step.model
  const recordId=model==='Enquiry'?data.ticketId:data._id
  ensure(!!model&&id(recordId),'Write did not return a supported resource identifier')
  const row=await find(model,recordId)
  ensure(!!row,'Committed record not found by returned ID')
  if(step.method==='DELETE'){
    ensure(row.archived===true&&row.archiveReason===requestData.reason,'Soft archive state or reason mismatch')
    ensure(audit.reason===requestData.reason,'Archive audit reason mismatch')
  }else{
    ensure(row.archived===false,'Created or updated record is unexpectedly inactive')
    for(const [key,value] of Object.entries(requestData)){
      if(key==='password'){
        const bcrypt=(await import('bcryptjs')).default
        ensure(await bcrypt.compare(value,row.passwordHash),'Created account did not store the expected credential hash')
      }else ensure(String(row[key])===String(value),'Persisted write field differs from request: '+key)
    }
  }
  if(step.actor==='admin')ensure(String(audit.actorId)===actorIds.get('admin'),'Write audit actor mismatch')
  if(model!=='Enquiry')ensure(audit.target===recordId,'Write audit target mismatch')
  else ensure(audit.target===undefined,'Public enquiry audit unexpectedly exposes a ticket target')
  if(step.capture)captured.set(step.capture,recordId)
  return {checks,proof:'Committed record, input fields and audit checked',resourceId:recordId}
}

function resolveInput(value) {
  if (typeof value!=='string'||!value.startsWith('@'))return value
  const slot=value.slice(1)
  if(slot==='teacherBearer'){
    verify(vars.get('teacherAccessToken'),'Required teacher session is missing')
    return vars.get('teacherAccessToken')
  }
  const resolved=slot==='rotatedPassword'?catalogSecrets.catalogNewPassword:captured.get(slot)
  verify(resolved,'Required captured fixture is missing: '+slot)
  return resolved
}

async function execute(step) {
  const item=cases.get(step.source??step.id)
  const startedStep=performance.now()
  const base={id:step.id,name:step.request,source:step.source??step.id,supplemental:!!step.source,expectedStatus:step.status}
  if(step.skip)return {...base,result:'SKIPPED',reason:step.skip}
  const dependency=step.requires?.find(id=>outcome.get(id)!=='PASS')
  if(stopped||dependency)return {...base,result:'BLOCKED',reason:stopped?'Stopped after '+stopped+'; no retry of uncertain requests.':'Prerequisite '+dependency+' did not pass.'}
  let status, sent=false, phase='pre-request', runner
  const previous=new Map()
  try{
    vars.set('executionMode',step.mode)
    verify(!vars.get('confirmRealUpload')&&step.mode!=='provider','Provider confirmation is disabled')
    for(const [k,v] of Object.entries(step.inputs??{})){
      if(k==='body')continue
      previous.set(k,vars.get(k));vars.set(k,resolveInput(v))
    }
    const req=item.request
    const headers=new Map(req.header.map(({key,value})=>[key.toLowerCase(),value]))
    const method=req.method
    verify(req.auth?.type==='noauth','Unsupported Postman auth helper')
    verify(!req.body||req.body.mode==='raw','No multipart or external upload permitted')
    runner=sandbox(headers,req.body)
    runner.execute(collection.event,'prerequest')
    runner.execute(item.event,'prerequest')
    verify(runner.nextCalls()===1,'Collection Runner stop guard did not execute')
    const route=new URL(runner.interpolate(req.url))
    for(const [k,v] of Object.entries(step.query??{}))route.searchParams.set(k,String(v))
    for(const [k,v] of headers)headers.set(k,runner.interpolate(v))
    const input=req.body?JSON.parse(runner.interpolate(req.body.raw)):undefined
    if(step.inputs?.body){
      verify(input&&typeof input==='object','Supplemental body requires the catalog body')
      Object.assign(input,step.inputs.body)
    }
    if(method==='POST'&&route.pathname==='/api/v1/admin/media')verify(!input&&step.status===400,
      'Only the approved bodyless media validation request is allowed')
    const action=method+' '+(step.path??item.request.url.slice(11).split('?')[0]).replace(/\{\{pageId\}\}/g,':id')
    const prior={cookie:schoolCookie}
    if(step.verify==='no-mutation')prior.snapshot=await snapshot()
    if(step.verify==='session'){
      const preToken=headers.get('authorization')?.slice(7)??(step.mode==='workflow'?vars.get('adminAccessToken'):vars.get('catalogAccessToken'))
      // Workflow refresh clears the bearer in its pre-request guard. Save the
      // preceding confirmed token for a read-only rotation assertion.
      prior.sid=sessionKey(preToken||previousAdminToken)
    }
    if(['session','write-and-audit'].includes(step.verify))prior.auditIds=new Set((await byAction(action)).map(x=>String(x._id)))
    phase='HTTP';sent=true
    const result=await send(route.href,method,headers,input===undefined?undefined:JSON.stringify(input))
    status=result.status
    verify(status===step.status,'Unexpected HTTP status')
    phase='response assertions'
    if(!step.source||step.runCollectionTest){
      runner.respond(result);runner.execute(item.event,'test')
      verify(runner.counts().tests>0&&runner.counts().assertions>0,'No collection response assertions ran')
    }else{
      verify(result.body.success===false&&result.body.code===({400:'INVALID',401:'UNAUTHORIZED',403:'FORBIDDEN',404:'NOT_FOUND',409:'CONFLICT'})[status]&&
        text(result.body.message)&&result.body.fieldErrors&&typeof result.body.fieldErrors==='object'&&!Array.isArray(result.body.fieldErrors),
      'Supplemental negative error envelope mismatch')
    }
    phase='persistence assertions'
    const proof=await persistence(step,result.body,input,prior,route,action)
    if(vars.get('adminAccessToken'))previousAdminToken=vars.get('adminAccessToken')
    return {...base,result:'PASS',status,durationMs:Math.round(performance.now()-startedStep),
      response:step.source&&!step.runCollectionTest?{tests:1,assertions:1,source:'supplemental error envelope'}:{...runner.counts(),source:'collection'},
      persistence:proof}
  }catch(error){
    const reason=error===skipSignal?(runner?.warning()??'The approved collection pre-request guard skipped this step.'):error instanceof VerificationError?error.message:'Unexpected '+(typeof error?.name==='string'?error.name:'error')+' in '+phase+'.'
    stopped=step.id+' ('+phase+')'
    return {...base,result:sent?'FAIL':'BLOCKED',status,phase,reason,durationMs:Math.round(performance.now()-startedStep),
      ...(runner?{responseAssertionsAttempted:runner.counts()}:{}),...(sent?{review:'Preserve the attempt until the disposable fixture is torn down. No retry.'}:{})}
  }finally{
    for(const [k,v] of previous)vars.set(k,v)
  }
}
let previousAdminToken
let fatal
let architecture
try{
  inventory()
  await mkdir(evidenceDir,{recursive:true})
  await startRuntime()
  const { contract }=await import('../../src/contracts/index.js')
  const { assertContractParity, assertApiMount, assertRuntimeParity, inspectRoutes, loadRegression, routerGroups }=await import('../../test/helpers/apiRegression.js')
  const { baseline,additions }=loadRegression()
  const { app }=await import('../../src/app.js')
  const { router }=await import('../../src/routers/index.js')
  const groups=Object.fromEntries(await Promise.all(routerGroups.map(async group=>[
    group,(await import('../../src/routers/'+group+'.router.js'))[group+'Router'],
  ])))
  assertContractParity(contract,baseline,additions)
  assertApiMount(app,router)
  assertRuntimeParity(inspectRoutes(router,groups),contract,baseline,additions)
  verify(contract.length===196&&baseline.contract.length===163&&additions.length===33&&
    additions.filter(x=>x.runtime.group==='cms').length===14&&mongoose.modelNames().length===36,
  'Contract/model architecture does not match approved counts')
  architecture={operations:196,original:163,additions:33,s1Additions:14,models:36,routerGroups:routerGroups.length,mounts:1}
  for(const step of plan.steps){
    const result=await execute(step)
    results.push(result)
    outcome.set(step.id,result.result)
  }
}catch(error){
  fatal=error instanceof VerificationError?error.message:'Isolated setup or architecture check failed ('+String(error?.name??'Error')+').'
  for(const step of plan.steps.filter(step=>!outcome.has(step.id))){
    results.push({id:step.id,name:step.request,source:step.source??step.id,supplemental:!!step.source,
      expectedStatus:step.status,result:step.skip?'SKIPPED':'BLOCKED',reason:step.skip??fatal})
  }
}finally{
  try{await closeServer(server);cleanup.httpClosed=!server?.listening}catch{cleanup.httpClosed=false}
  try{await bootstrap?.close();await mongoose?.disconnect();cleanup.mongoConnectionsClosed=!mongoose||mongoose.connections.every(connection=>connection.readyState===0)}
  catch{cleanup.mongoConnectionsClosed=false}
  try{
    if(mongo?.pid&&mongo.exitCode===null&&mongo.signalCode===null)mongo.kill()
    if(mongoClosed)await mongoClosed
    cleanup.replicaStopped=!mongo?.pid||mongo.exitCode!==null||mongo.signalCode!==null
  }catch{cleanup.replicaStopped=false}
  if(outboundGuard)net.Socket.prototype.connect=outboundGuard
  try{
    if(storage){
      verify(resolve(storage).startsWith(evidenceDir+sep+'s1-replica-'),'Temporary directory escaped evidence root')
      await rm(storage,{recursive:true,force:true,maxRetries:5})
    }
    cleanup.replicaStorageRemoved=true
  }catch{cleanup.replicaStorageRemoved=false}
}

const unchanged=Object.fromEntries(await Promise.all(protectedFiles.map(async file=>[file,await digestFile(file)===originalDigests[file]])))
const totals = rows=>Object.fromEntries(['PASS','FAIL','SKIPPED','BLOCKED'].map(status=>[status,rows.filter(x=>x.result===status).length]))
const report={
  runner:'SchoolHub scoped Postman compatibility runner v'+plan.version+' / Node '+process.versions.node,
  collection:{before:shaBefore,after:await digestFile(plan.source),inventory:plan.inventory}, unchanged,
  architecture, isolation:{database:dbName,mongoPort,httpBase:apiBase,
    replicaChecked:!!architecture,redirectsFollowed:false,realProviderMode:false,blockedConnections,
    cookieScope:'School cookie held in memory for this listener and /api/v1/auth only. No browser cookie enforcement claim.'},
  fixtures,results,counts:totals(results.filter(x=>!x.supplemental)),supplementalCounts:totals(results.filter(x=>x.supplemental)),
  workflowProgress:Object.fromEntries(Object.entries(JSON.parse(vars.get('workflowState')||'{}')).filter(([key])=>
    ['run','pageId','ticketId','adminLoginAttempted','refreshAttempted','teacherLoginAttempted',
      'pageCreateAttempted','pagePublishAttempted','pageArchiveAttempted','enquiryAttempted','completed'].includes(key))),
  cleanup,durationMs:Math.round(performance.now()-started),fatal,
}
const reportPath=join(evidenceDir,'s1-day5-'+runId+'.json')
await mkdir(evidenceDir,{recursive:true})
await writeFile(reportPath,JSON.stringify(report,null,2)+'\n',{flag:'wx'})
console.log(JSON.stringify({reportPath,counts:report.counts,supplemental:report.supplementalCounts,cleanup,fatal,durationMs:report.durationMs,
  firstFailure:results.find(x=>x.result==='FAIL'||x.result==='BLOCKED')}))
if(fatal||stopped||blockedConnections||Object.values(cleanup).includes(false)||Object.values(unchanged).includes(false))process.exitCode=1
