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

import { PUT as change } from '../restaurant-orders/[id]/route'
function update(bill: { id: string, updatedAt: string }, data: object) {
  return change(new NextRequest('http://localhost/api/restaurant-orders/'+bill.id,{
    method:'PUT',headers:{'content-type':'application/json','Idempotency-Key':crypto.randomUUID()},
    body:JSON.stringify({expectedUpdatedAt:bill.updatedAt,...data}),
  }),{params:Promise.resolve({id:bill.id})})
}
async function table(status='available',active=true) {
  const id = crypto.randomUUID()
  await pg.query("insert into restaurant_tables(id,tenant_id,name,status,is_active,server_id) values ($1,$2,$3,$4,$5,$6)",
    [id,f.a.tenantId,id,status,active,f.waiter])
  return id
}
it('preserves line identity across service changes and locks both fields on send',async()=>{
  const bill = await (await create(post('',{orderType:'dine_in',posOpeningEntryId:f.openings[0].id,items:[line()]}))).json()
  expect(bill.tableId).toBeNull()
  expect((await send(bill.id,bill.updatedAt)).status).toBe(400)
  for(const status of ['closed','completed']) expect((await update(bill,{status})).status).toBe(400)
  const takeaway = await (await update(bill,{orderType:'takeaway'})).json()
  expect(takeaway.orderType).toBe('takeaway')
  const delivery = await (await update(takeaway,{orderType:'delivery'})).json()
  expect(delivery.orderType).toBe('delivery')
  const tableId = await table()
  const assigned = await (await update(delivery,{orderType:'dine_in',tableId})).json()
  expect(assigned).toMatchObject({tableId,items:[{id:bill.items[0].id}]})
  const sent = await (await send(bill.id,assigned.updatedAt)).json()
  expect((await update(sent.order,{orderType:'takeaway',tableId:null})).status).toBe(409)
  expect((await update(sent.order,{tableId:await table()})).status).toBe(409)
  expect((await pg.query('select quantity from restaurant_order_items where tenant_id=$1',[f.b.tenantId])).rows).toEqual([{quantity:1}])
})
it('refuses tables on other types',async()=>{
  for(const orderType of ['delivery','takeaway']) expect((await create(post('',{orderType,items:[line()],tableId:await table()}))).status).toBe(400)
})
