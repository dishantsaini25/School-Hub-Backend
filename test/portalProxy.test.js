import assert from 'node:assert/strict'
import { devNull } from 'node:os'
import test from 'node:test'
import request from 'supertest'

Object.assign(process.env, {
  DOTENV_CONFIG_PATH: devNull, NODE_ENV: 'test', JWT_SECRET: 'a'.repeat(48),
  PORTAL: 'https://portal.example.test', SITE: 'https://public.example.test',
  PORTAL_PROXY_REQUIRED: '1', PORTAL_PROXY_SECRET: 's'.repeat(48),
})
const { app } = await import('../src/app.js')
const api = request(app)
const login = () => api.post('/api/v1/auth/login').set('Origin', process.env.PORTAL)
  .set('X-Portal', '1').send({})
const internal = (call) => call.set('X-SchoolHub-Proxy-Secret', process.env.PORTAL_PROXY_SECRET)
  .set('X-SchoolHub-Client-IP', '192.0.2.2')

test('hosted auth requires a verified gateway, exact origin and unambiguous network identity', async () => {
  await login().expect(403)
  await login().set('X-SchoolHub-Client-IP', '192.0.2.2').expect(403)
  await login().set('X-SchoolHub-Proxy-Secret', 'x'.repeat(48)).expect(403)
  await internal(login()).set('X-SchoolHub-Client-IP', '192.0.2.2, 192.0.2.4').expect(403)
  await internal(login()).set('X-SchoolHub-Client-IP', ['192.0.2.2', '192.0.2.4']).expect(403)
  await internal(login()).set('X-SchoolHub-Proxy-Secret', ['s'.repeat(48), 's'.repeat(48)]).expect(403)
  await internal(login()).set('Origin', process.env.SITE).expect(403)
  await internal(login()).set('X-Portal', '0').expect(403)
  const validBoundary = await internal(login()).set('X-Forwarded-For', '198.51.100.10').expect(400)
  assert.equal(validBoundary.headers['cache-control'], 'no-store')
  await api.get('/api/v1/health').set('Origin', process.env.SITE).expect(200)
  await api.get('/api/v1/student/dashboard').expect(401)
})
