/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { seedRestaurantFixture } from '@/lib/db/test-support/restaurant-fixture'
import { authWithCompany } from '@/lib/auth'

let pg: PGlite
jest.mock('@/lib/db/pool', () => {
  function pool() {
    const clients = pgliteAsPool(pg)
    return {
      ...clients,
      query: async (q: string, v?: unknown[]) => (await clients.connect()).query(q, v),
    }
  }
  return { getSharedPool: pool, getTenantPool: pool, closeSharedPool: jest.fn() }
})
jest.mock('@/lib/auth', () => ({ ...jest.requireActual('@/lib/auth/resolve-user'), authWithCompany: jest.fn() }))
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: jest.fn(async () => null) }))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn(), broadcastChange: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn(), logWarning: jest.fn() }))

const oldRole = process.env.DATABASE_APP_ROLE
let f: Awaited<ReturnType<typeof seedRestaurantFixture>>
beforeAll(async () => {
  pg = await createMigratedPglite()
  f = await seedRestaurantFixture(pg)
  process.env.DATABASE_APP_ROLE = 'app_user'
}, 120000)

beforeEach(() => {
  jest.clearAllMocks()
  const user = { id: f.cashier, tenantId: f.a.tenantId, tenantSlug: 'kitchen-a',
    role: 'owner', mode: 'company', isOwner: true, businessType: 'restaurant' }
  ;(authWithCompany as jest.Mock).mockResolvedValue({ user })
})

afterAll(async () => {
  if (oldRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = oldRole
  await pg?.close()
})
import { POST as create } from '../restaurant-orders/route'

function post(path: string, data: unknown, key: string = crypto.randomUUID()) {
  return new NextRequest('http://localhost/api/restaurant-orders' + path, {
    method: 'POST', headers: { 'content-type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify(data),
  })
}

function line() {
  return { itemId: f.a1.line.itemId, itemName: 'Hummus', quantity: 1, unitPrice: '1.250', notes: 'Half' }
}

async function send(id: string, expectedUpdatedAt: string, key?: string) {
  const { POST } = await import('../restaurant-orders/[id]/send/route')
  return POST(post('/' + id + '/send', { expectedUpdatedAt }, key), { params: Promise.resolve({ id }) })
}

type TestBill = {id:string;updatedAt:string;items:{id:string;quantity:number}[]}
async function burger(quantity=2,sent=true) {
  await pg.query('update items set selling_price=3 where id=$1',[f.a1.line.itemId])
  const bill=await (await create(post('',{orderType:'takeaway',posOpeningEntryId:f.openings[0].id,
    items:[{...line(),unitPrice:'3.000',quantity}]}))).json()
  expect(bill.id).toBeTruthy()
  return (sent ? (await (await send(bill.id,bill.updatedAt)).json()).order : bill) as TestBill
}
async function correct(bill:TestBill, data:object, method='PUT',key:string=crypto.randomUUID(),itemId=bill.items[0].id){
  const route=await import('../restaurant-orders/[id]/items/[itemId]/route')
  const request=new NextRequest('http://localhost/api/restaurant-orders/'+bill.id+'/items/'+itemId,{
    method,headers:{'content-type':'application/json','Idempotency-Key':key},
    body:JSON.stringify({expectedUpdatedAt:bill.updatedAt,...data}),
  })
  return (method==='DELETE'?route.DELETE:route.PUT)(request,{params:Promise.resolve({id:bill.id,itemId})})
}
const reason={cancellationReason:'Wrong order'}
async function voids(bill:TestBill){
  expect((await pg.query('select id from restaurant_order_item_voids where tenant_id=$1',[f.b.tenantId])).rows).toEqual([])
  return (await pg.query('select * from restaurant_order_item_voids where restaurant_order_id=$1 order by voided_at',[bill.id])).rows
}
it('keeps the original notice after cancellation and acknowledges it once',async()=>{
  const {GET}=await import('../kitchen-orders/retractions/route')
  const {POST}=await import('../kitchen-orders/retractions/[id]/acknowledge/route')
  const bill=await burger(1)
  expect((await correct(bill,reason,'DELETE')).status).toBe(200)
  const notices=async()=> (await GET(new NextRequest('http://localhost/api/kitchen-orders/retractions'))).json()
  const rows=await notices()
  expect(rows).toMatchObject([{restaurantOrderId:bill.id,notes:'Half',quantity:1,reason:'Wrong order'}])
  const id=rows[0].id
  const ack=(key:string)=>POST(post('',{},key),{params:Promise.resolve({id})})
  const key=crypto.randomUUID()
  const first=await (await ack(key)).json()
  expect(first.acknowledgedAt).toBeTruthy()
  expect(await (await ack(key)).json()).toEqual(first)
  expect(await (await ack(crypto.randomUUID())).json()).toEqual(first)
  expect(await notices()).toEqual([])
  expect(await voids(bill)).toMatchObject([{acknowledged_by:f.cashier}])
})

it('keeps independent partial notices through final removal and denies an unauthorized reader',async()=>{
 const {GET}=await import('../kitchen-orders/retractions/route')
 const bill=await burger(3)
 const first=await correct(bill,{quantity:2,...reason})
 expect(first.status).toBe(200)
 const second=await correct(await first.json(),reason,'DELETE')
 expect(second.status).toBe(200)
 const read=()=>GET(new NextRequest('http://localhost/api/kitchen-orders/retractions'))
 const rows=await (await read()).json()
 expect(rows).toMatchObject([{quantity:1,notes:'Half'},{quantity:2,notes:'Half'}])
 expect(new Set(rows.map((row:{id:string})=>row.id)).size).toBe(2)
 const session=await authWithCompany()
 ;(authWithCompany as jest.Mock).mockResolvedValue({user:{...session!.user,isOwner:false,role:'cashier'}})
 expect((await read()).status).toBe(403)
 expect(await voids(bill)).toHaveLength(2)
})
