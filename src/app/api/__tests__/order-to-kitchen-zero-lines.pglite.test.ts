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
it.each(['DELETE','PUT'])('retains history but omits zero quantities from active projections via %s',async method=>{
  const bill=await burger()
  const {POST}=await import('../restaurant-orders/[id]/items/route')
  const response=await POST(post('',{...line(),unitPrice:'3.000',expectedUpdatedAt:bill.updatedAt}),{params:Promise.resolve({id:bill.id})})
  const current=await response.json()
  const next=await correct(current,method==='DELETE'?reason:{...reason,quantity:0},method,crypto.randomUUID(),bill.items[0].id)
  expect(await next.json()).toMatchObject({items:[{quantity:1}],total:'3.000'})
  expect((await pg.query('select quantity from restaurant_order_items where id=$1',[bill.items[0].id])).rows).toEqual([{quantity:0}])
  expect(await voids(bill)).toHaveLength(1)
})
it('omits a history-only line from menu performance',async()=>{
  const {withTenant}=await import('@/lib/db')
  const {getMenuPerformance}=await import('@/lib/reports/business-specific')
  const {scopeOf}=await import('@/lib/branches/scope')
  const session=await authWithCompany()
  const id=crypto.randomUUID()
  await pg.query("insert into restaurant_order_items(id,tenant_id,order_id,item_name,quantity,unit_price) values ($1,$2,$3,'Ghost',0,3)",[id,f.a.tenantId,f.a1.order.id])
  await pg.query("insert into restaurant_order_items(tenant_id,order_id,item_name,quantity,unit_price) select $1,$2,'Split tea',q,1 from generate_series(0,2)q",[f.a.tenantId,f.a1.order.id])
  const rows=await withTenant(session!,db=>getMenuPerformance(db,f.a.tenantId,{fromDate:'2000-01-01',toDate:'2099-01-01'},'KWD',scopeOf(session!)))
  expect(rows).toEqual(expect.arrayContaining([expect.objectContaining({itemName:'Split tea',orderCount:1,timesOrdered:3})]))
  expect(rows.map((row:{itemName:string|null})=>row.itemName)).not.toContain('Ghost')
})

it('refuses to destroy retained kitchen history on an empty header',async()=>{
  const {DELETE}=await import('../restaurant-orders/[id]/route')
  const id=f.a2.order.id
  await pg.query('delete from restaurant_order_items where order_id=$1',[id])
  await pg.query('insert into kitchen_orders(tenant_id,restaurant_order_id) values ($1,$2)',[f.a.tenantId,id])
  const result=await DELETE(post('',{}),{params:Promise.resolve({id})})
  expect(result.status).toBe(400)
  expect((await pg.query('select id from kitchen_orders where restaurant_order_id=$1',[id])).rows).toHaveLength(1)
})

it.each(['DELETE','PUT'])('denies unauthorized %s and replays a confirmed removal once',async method=>{
 const bill=await burger(1)
 const session=await authWithCompany()
 // The correction of a line is the work of the people who take the orders,
 // so the cashier may correct one. The refusal is asked of a role that may
 // not touch the orders of the restaurant at all.
 ;(authWithCompany as jest.Mock).mockResolvedValueOnce({user:{...session!.user,isOwner:false,role:'pos_user'}})
 const key=crypto.randomUUID()
 const remove=()=>correct(bill,method==='PUT'?{quantity:0,...reason}:reason,method,key)
 expect((await remove()).status).toBe(403)
 expect(await voids(bill)).toEqual([])
 expect((await remove()).status).toBe(200)
 expect((await remove()).headers.get('Idempotent-Replay')).toBe('true')
 expect(await voids(bill)).toHaveLength(1)
})
