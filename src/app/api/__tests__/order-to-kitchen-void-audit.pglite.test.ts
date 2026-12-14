/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { seedRestaurantFixture } from '@/lib/db/test-support/restaurant-fixture'
import { authWithCompany } from '@/lib/auth'

let pg: PGlite
let mockLockedAt=0
jest.mock('@/lib/db/pool', () => {
  function pool() {
    const clients = pgliteAsPool(pg)
    return {
      ...clients,
      async connect(){
        const client=await clients.connect()
        return {...client,query:async(q:Parameters<typeof client.query>[0],v?:unknown[])=>{
          const response=await client.query(q,v)
          const text=typeof q==='string'?q:q.text
          if(/from "restaurant_order_items".*for update/i.test(text)){
            await new Promise(resolve=>setTimeout(resolve,30))
            mockLockedAt=Date.now()
          }
          return response
        }}
      },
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
it('audits submitted price once and stamps the next withdrawal at that price',async()=>{
  await pg.query('update pos_profiles set allow_rate_change=true where tenant_id=$1',[f.a.tenantId])
  const bill=await burger()
  const key=crypto.randomUUID()
  const before=Date.now()
  mockLockedAt=0
  const data={unitPrice:'3.250'}
  const price=await correct(bill,data,'PUT',key)
  expect(price.status).toBe(200)
  expect((await correct(bill,data,'PUT',key)).headers.get('Idempotent-Replay')).toBe('true')
  expect(await voids(bill)).toEqual([])
  const logs=await pg.query<{created_at:Date}>("select user_id,metadata,created_at at time zone 'UTC' as created_at from activity_logs where entity_id=$1 and action='update' and entity_type='restaurant_order_item'",[bill.items[0].id])
  expect(logs.rows).toMatchObject([{user_id:f.cashier,metadata:{restaurantOrderId:bill.id,oldUnitPrice:'3.000',newUnitPrice:'3.250'}}])
  expect(mockLockedAt).toBeGreaterThan(before)
  expect(logs.rows[0].created_at.getTime()).toBeGreaterThanOrEqual(mockLockedAt)
  const next=await price.json()
  expect((await correct(next,{quantity:1,cancellationReason:'Unlisted'})).status).toBe(400)
  expect((await correct(next,{quantity:1,...reason})).status).toBe(200)
  expect(await voids(bill)).toMatchObject([{value:'3.250',voided_by:f.cashier,pos_opening_entry_id:f.openings[0].id}])
})

it('preserves served history and stamps no opening for a colleague without a shift',async()=>{
 const bill=await burger(1)
 await pg.query("update kitchen_order_items set status='served' where restaurant_order_item_id=$1",[bill.items[0].id])
 const session=await authWithCompany()
 ;(authWithCompany as jest.Mock).mockResolvedValue({user:{...session!.user,id:f.waiter}})
 expect((await correct(bill,reason,'DELETE')).status).toBe(200)
 expect(await voids(bill)).toMatchObject([{voided_by:f.waiter,pos_opening_entry_id:null}])
 expect((await pg.query('select status from kitchen_order_items where restaurant_order_item_id=$1',[bill.items[0].id])).rows).toEqual([{status:'served'}])
})
it('rolls back a submitted rate edit if the audit cannot be saved',async()=>{
 const bill=await burger(1)
 await pg.exec("create function fail_price_audit() returns trigger language plpgsql as $$ begin raise exception 'audit unavailable'; end $$; create trigger fail_price before insert on activity_logs for each row execute function fail_price_audit()")
 try {
   expect((await correct(bill,{unitPrice:'3.250'})).status).toBe(500)
   expect((await pg.query('select unit_price from restaurant_order_items where id=$1',[bill.items[0].id])).rows).toEqual([{unit_price:'3.000'}])
   expect(await voids(bill)).toEqual([])
 }finally{await pg.exec('drop trigger fail_price on activity_logs')}
})
it('honours tenant reasons and refuses paid edits',async()=>{
  const bill=await burger()
  await pg.query("insert into cancellation_reasons(tenant_id,document_type,reason) values ($1,'sales_order','Listed')",[f.a.tenantId])
  expect((await correct(bill,{quantity:1,...reason})).status).toBe(400)
  expect((await correct(bill,{quantity:1,cancellationReason:'Listed'})).status).toBe(200)
  await pg.query("update restaurant_orders set status='completed' where id=$1",[bill.id])
  expect((await correct(bill,{quantity:3})).status).toBe(409)
})
