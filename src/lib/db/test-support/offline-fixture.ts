import { createHash,generateKeyPairSync,sign } from 'node:crypto'
import { authWithCompany } from '@/lib/auth'
import { drizzle } from 'drizzle-orm/pglite'
import { createMigratedPglite,pgliteAsPool } from './replay-migrations'
import { seedRestaurantFixture, seedLegacyBatch, seedStationBranch } from './restaurant-fixture'
import { POST as challenge } from '@/app/api/pos/offline/challenges/route'
import { POST as register } from '@/app/api/pos/offline/devices/route'

let mockShared:import('pg').Pool|undefined
let mockConnect:(()=>Promise<unknown>)|undefined
let clientHeaders:Record<string,string>={}
export function configurePostgresFixture(pool:import('pg').Pool,connect:()=>Promise<unknown>,suffix='',clientIp?:string){
  clientHeaders=clientIp ? {'x-forwarded-for':clientIp} : {}
  origin='https://kitchen-a'+suffix+'.test'
  mockShared=pool
  mockConnect=connect
}
let pg: Awaited<ReturnType<typeof createMigratedPglite>>
jest.mock('@/lib/auth',()=>({authWithCompany:jest.fn(),resolveUserIdRequired:async(session:{user:{id:string}})=>session.user.id}))
jest.mock('@/lib/db/pool',()=>({
  getTenantPool:()=>mockConnect?{connect:mockConnect}:pgliteAsPool(pg),getSharedPool:()=>mockShared??({
    connect:async()=>pgliteAsPool(pg).connect(),
    query:async(...args:Parameters<Awaited<ReturnType<ReturnType<typeof pgliteAsPool>['connect']>>['query']>)=>
      (await pgliteAsPool(pg).connect()).query(...args),
  }),closeSharedPool:jest.fn(),
}))

// Exercise real post-commit publishers without needing a separate WebSocket server.
// A delivery test can still install its own processor and assert the actual messages.
const previousProcessor=globalThis.__broadcastProcessor
beforeEach(()=>{globalThis.__broadcastProcessor=jest.fn()})
afterEach(()=>{globalThis.__broadcastProcessor=previousProcessor})

export let origin='https://kitchen-a.test'
export function login(id:string,tenantId:string,role='owner',extra:Record<string,unknown>={}){
  ;(authWithCompany as jest.Mock).mockImplementation(async()=>({user:{id,tenantId,role,mode:'company',tenantSlug:new URL(origin).hostname.split('.')[0],sessionToken:'test-session',sessionVersion:0,...extra}}))
}
export async function setup(){
  process.env.DATABASE_APP_ROLE='app_user'
  process.env.NEXT_PUBLIC_BASE_DOMAIN='test'
  pg=await createMigratedPglite()
  const f=await seedRestaurantFixture(pg)
  const b2=await f.b.branch('B2',false)
  login(f.cashier,f.a.tenantId)
  return {...f,b2,pg}
}

export async function setupKitchenStations() {
  const f = await setup()
  const stationsA = await seedStationBranch(f.pg, f.a1)
  const stationsB = await seedStationBranch(f.pg, f.b1)
  const unresolved = await seedLegacyBatch(f.pg, f.a2, f.cashier, 1, 'uncertain', true)
  const handed = await seedLegacyBatch(f.pg, f.b2, f.foreign, 1, 'handed')
  return { ...f, stationsA, stationsB, unresolved, handed }
}
export function fixtureDb(f:Pick<Awaited<ReturnType<typeof setup>>,'pg'>){
  return drizzle(f.pg)
}
export function pair(){
  const {publicKey,privateKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'})
  const {kty,crv,x,y}=publicKey.export({format:'jwk'})
  const jwk={kty,crv,x,y}
  const keyThumbprint=createHash('sha256').update(JSON.stringify({crv,kty,x,y})).digest('hex')
  return {privateKey,jwk,keyThumbprint}
}
export function call<T extends Record<string,string>>(fn:(request:Request,ctx:{params:Promise<T>})=>Promise<Response>,body:unknown,params={} as T,key=crypto.randomUUID()){
  return fn(new Request(origin+'/api/pos/offline',{method:'POST',headers:{...clientHeaders,host:new URL(origin).host,origin,'Idempotency-Key':key,'Content-Type':'application/json'},body:JSON.stringify(body)}),{params:Promise.resolve(params)})
}
export async function prove(key:ReturnType<typeof pair>,body:Record<string,string>){
  const r=await call(challenge,body)
  const data=await r.json()
  if(!r.ok)throw Error(JSON.stringify(data))
  const deviceProof=sign('sha256',Buffer.from(data.challenge),{key:key.privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url')
  return {challenge:data.challenge,challengeId:data.challengeId,deviceProof}
}
export async function enroll(f:Pick<Awaited<ReturnType<typeof setup>>,'a1'|'openings'>,key:ReturnType<typeof pair>){
  const target={branchId:f.a1.branchId,posProfileId:f.openings[0].posProfileId}
  const proof=await prove(key,{purpose:'enroll',...target,keyThumbprint:key.keyThumbprint})
  const body={...target,label:'Counter',publicKey:key.jwk,...proof}
  const id=crypto.randomUUID()
  const res=await call(register,body,{},id)
  const device=await res.json()
  if(res.status!==201)throw Error(JSON.stringify(device))
  expect(await (await call(register,body,{},id)).json()).toEqual(device)
  return device
}
