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
it.each(['DELETE','PUT'])('withdraws a submitted line by %s without leaving pending work',async method=>{
  const bill=await burger(1)
  const data=method==='DELETE'?reason:{...reason,quantity:0}
  const key=crypto.randomUUID()
  const first=await correct(bill,data,method,key)
  expect(first.status).toBe(200)
  expect(await first.json()).toMatchObject({status:'cancelled',items:[],total:'0.000'})
  expect((await correct(bill,data,method,key)).headers.get('Idempotent-Replay')).toBe('true')
  expect(await voids(bill)).toMatchObject([{quantity:1,value:'3.000'}])
  expect((await pg.query('select status from kitchen_order_items where restaurant_order_item_id=$1',[bill.items[0].id])).rows)
    .toEqual([{status:'cancelled'}])
})
it('consumes held first and then withdraws newest even if served',async()=>{
  const bill=await burger()
  const raised=await (await correct(bill,{quantity:5})).json()
  expect(raised.items[0]).toMatchObject({sentQuantity:2,unsentQuantity:3})
  const partial=await (await correct(raised,{quantity:4})).json()
  expect(await voids(bill)).toEqual([])
  const {batch,order}=await (await send(bill.id,partial.updatedAt)).json()
  await pg.query("update kitchen_order_items set status='served' where kitchen_order_id=$1",[batch.id])
  expect((await correct(order,{quantity:1,...reason})).status).toBe(200)
  expect(await voids(bill)).toContainEqual(expect.objectContaining({kitchen_order_item_id:batch.items[0].id,quantity:2}))
  expect((await pg.query('select status from kitchen_order_items where kitchen_order_id=$1',[batch.id])).rows).toEqual([{status:'served'}])
})
it('removes tea from 4.750 for a confirmed 4.500',async()=>{
  await pg.query('update pos_profiles set allow_rate_change=true where tenant_id=$1',[f.a.tenantId])
  const bill=await (await create(post('',{orderType:'takeaway',posOpeningEntryId:f.openings[0].id,
    items:['4.500','0.250'].map(unitPrice=>({...line(),unitPrice}))}))).json()
  expect(bill.total).toBe('4.750')
  const tea=bill.items.find((i:{unitPrice:string})=>i.unitPrice==='0.250')
  const next=await correct(bill,{},'DELETE',crypto.randomUUID(),tea.id)
  expect(await next.json()).toMatchObject({total:'4.500'})
  expect(await voids(bill)).toEqual([])
})
