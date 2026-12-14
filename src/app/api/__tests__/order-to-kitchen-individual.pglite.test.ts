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
it('checks the remaining quantity, isolates siblings and never propagates to the financial line',async()=>{
  const { PUT }=await import('../kitchen-orders/[id]/items/[itemId]/route')
  const bill=await burger(2)
  const raised=await (await correct(bill,{quantity:3})).json()
  const sent=await (await send(bill.id,raised.updatedAt)).json()
  const reduced=await (await correct(sent.order,{quantity:1,...reason})).json()
  const [batch,exhausted]=reduced.kitchenOrders
  const act=(data:object,b=batch,key=crypto.randomUUID())=>PUT(new NextRequest('http://localhost/api/kitchen-orders/'+b.id,{
    method:'PUT',headers:{'content-type':'application/json','Idempotency-Key':key},body:JSON.stringify(data),
  }),{params:Promise.resolve({id:b.id,itemId:b.items[0].id})})
  const body={status:'preparing',expectedStatus:'pending',expectedRemainingQuantity:1}
  expect((await act({status:'preparing'})).status).toBe(400)
  const stale=await act({...body,expectedRemainingQuantity:2})
  expect(stale.status).toBe(409)
  expect(await stale.json()).toMatchObject({item:{remainingQuantity:1}})
  expect((await act(body,exhausted)).status).toBe(409)
  const key=crypto.randomUUID()
  expect((await act(body,batch,key)).status).toBe(200)
  expect((await act(body,batch,key)).headers.get('Idempotent-Replay')).toBe('true')
  expect((await pg.query('select status from restaurant_order_items where id=$1',[bill.items[0].id])).rows).toEqual([{status:'pending'}])
  expect((await pg.query('select status from kitchen_order_items where kitchen_order_id=$1',[exhausted.id])).rows).toEqual([{status:'cancelled'}])
  expect((await act({...body,status:'ready',expectedStatus:'preparing'})).status).toBe(200)
  expect((await act({...body,status:'served',expectedStatus:'ready'})).status).toBe(200)
  expect((await act(body)).status).toBe(409)
  expect((await pg.query('select id from kitchen_orders where tenant_id=$1',[f.b.tenantId])).rows).toEqual([])
})
