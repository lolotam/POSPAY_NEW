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
it('splits one of two submitted burgers from three held and preserves the original',async()=>{
  const bill=await burger()
  const raised=await (await correct(bill,{quantity:5})).json()
  const group=crypto.randomUUID(), id=crypto.randomUUID()
  await pg.query('update items set selling_price=2.750 where id=$1',[f.a1.line.itemId])
  await pg.query("insert into modifier_groups(id,tenant_id,name) values ($1,$2,'Extras')",[group,f.a.tenantId])
  await pg.query("insert into modifiers(id,tenant_id,group_id,name,price) values ($1,$2,$3,'Plain',0)",[id,f.a.tenantId,group])
  await pg.query('insert into modifier_group_items(tenant_id,modifier_group_id,item_id) values ($1,$2,$3)',[f.a.tenantId,group,f.a1.line.itemId])
  const data={modifiers:[{id}],affectedQuantity:1,affectedSentQuantity:1,...reason}
  const key=crypto.randomUUID()
  expect((await correct(raised,{...data,affectedSentQuantity:3})).status).toBe(400)
  expect((await correct(raised,{...data,modifiers:[{id:crypto.randomUUID()}]})).status).toBe(400)
  expect(await voids(bill)).toEqual([])
  const next=await (await correct(raised,data,'PUT',key)).json()
  expect(next.total).toBe('14.750')
  expect(next.items).toContainEqual(expect.objectContaining({id:bill.items[0].id,sentQuantity:1,unsentQuantity:3}))
  expect(next.items).toContainEqual(expect.objectContaining({unitPrice:'2.750',unsentQuantity:1}))
  expect((await correct(raised,data,'PUT',key)).headers.get('Idempotent-Replay')).toBe('true')
  expect(await voids(bill)).toMatchObject([{quantity:1,value:'3.000'}])
})
it('keeps a held note-only edit at its accepted price',async()=>{
  const bill=await burger(3,false)
  await pg.query('update items set selling_price=5 where id=$1',[f.a1.line.itemId])
  const next=await (await correct(bill,{notes:'No salt',affectedQuantity:1,affectedSentQuantity:0})).json()
  expect(next.total).toBe('9.000')
  expect(next.items).toHaveLength(2)
  expect(await voids(bill)).toEqual([])
})
