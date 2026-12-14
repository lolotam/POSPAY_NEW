/** @jest-environment node */
import { randomUUID, createHmac } from 'node:crypto'
import { signingFixture } from '../test-support/fixtures'
import { signToken, verifyToken } from '../token'
jest.mock('server-only', () => ({}), { virtual: true })

const env = signingFixture()
const input = { tenantId: randomUUID(), branchId: randomUUID(), windowStart: 900, windowEnd: 930, windowSeconds: 30 as const }
const claims = { v:1, purpose:'attendance', kid:'first', ...input }
function signed(raw: string) {
  const prefix = 'AQ1.' + Buffer.from(raw).toString('base64url')
  const key = Buffer.from(JSON.parse(env.ATTENDANCE_QR_HMAC_KEYS).first,'base64')
  return prefix + '.' + createHmac('sha256', key).update(prefix).digest('base64url')
}

test('only canonical authenticated claims, exact start inclusive and end exclusive', () => {
  const token = signToken(input,env)
  expect(token === signed(JSON.stringify(claims))).toBe(true)
  for (const ms of [900000,929999]) expect(verifyToken(token,input,new Date(ms),env)).toEqual(claims)
  expect(() => verifyToken(token,input,new Date(930000),env)).toThrow('QR_EXPIRED')
  expect(() => verifyToken(token,input,new Date(899999),env)).toThrow('QR_NOT_CURRENT')
  for (const mismatch of [{ branchId:randomUUID() },{ tenantId:randomUUID() }]) {
    expect(() => verifyToken(token,{ ...input,...mismatch },new Date(901000),env)).toThrow('INVALID_QR')
  }
})

test('malformed claims fail even with a valid MAC', () => {
  for (const change of [{ v:2 },{ purpose:'salon-attendance' },{ purpose:'other' },{ kid:'' },{ kid:'unknown' },{ employee:true },{ tenantId:'x' },
    { windowStart:900.5 },{ windowEnd:945 },{ windowSeconds:'30' },{ windowSeconds:31,windowEnd:931 }]) {
    expect(() => verifyToken(signed(JSON.stringify({ ...claims,...change })),input,new Date(910000),env)).toThrow('INVALID_QR')
  }
})

test('strict base64url, serialization, signature and maximum size', () => {
  const token = signToken(input,env)
  for (const malformed of [token + '=', token + '.', token.slice(0,-2), token.replace('AQ1','AQ2'),
    signed(' ' + JSON.stringify(claims)), token.replace('.', '.!'), 'a'.repeat(2049),
    token.split('.').slice(0,2).join('.') + '.' + 'A'.repeat(43)]) {
    expect(() => verifyToken(malformed,input,new Date(910000),env)).toThrow('INVALID_QR')
  }
})

test('rotation preserves remaining validity only, revocation is immediate', () => {
  const token = signToken(input,env)
  const rotated = { ...env, ATTENDANCE_QR_ACTIVE_KID:'second' }
  expect(verifyToken(token,input,new Date(929999),rotated)).toEqual(claims)
  expect(() => verifyToken(token,input,new Date(930000),rotated)).toThrow('QR_EXPIRED')
  const { second } = JSON.parse(env.ATTENDANCE_QR_HMAC_KEYS)
  rotated.ATTENDANCE_QR_HMAC_KEYS = JSON.stringify({ second })
  expect(() => verifyToken(token,input,new Date(910000),rotated)).toThrow('INVALID_QR')
})

test('invalid configurations fail closed for issue and scan', () => {
  const token = signToken(input,env)
  for (const bad of [{},{ ...env, ATTENDANCE_QR_ACTIVE_KID:'bad' },{ ...env,ATTENDANCE_QR_HMAC_KEYS:'{' },
    { ...env, ATTENDANCE_QR_HMAC_KEYS:'{"first":"YWJj"}' }]) {
    expect(() => signToken(input,bad)).toThrow('SIGNING_UNAVAILABLE')
    expect(() => verifyToken(token,input,new Date(910000),bad)).toThrow('SIGNING_UNAVAILABLE')
  }
})
