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
import { POST as add } from '../restaurant-orders/[id]/items/route'
import { logAndBroadcast } from '@/lib/websocket/broadcast'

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

async function batches() {
  return (await pg.query('select restaurant_order_id,batch_no from kitchen_orders order by batch_no')).rows
}

it.each(['takeaway','delivery','dine_in'])('holds %s until send and submits only later additions', async orderType => {
  const tableId = orderType === 'dine_in' ? crypto.randomUUID() : undefined
  if (tableId) await pg.query("insert into restaurant_tables(id,tenant_id,name) values ($1,$2,'Table')",[tableId,f.a.tenantId])
  const response = await create(post('', { orderType, tableId, items: [line()], posOpeningEntryId: f.openings[0].id }))
  expect(response.status).toBe(200)
  const bill = await response.json()
  const start = (await batches()).filter(row => (row as { restaurant_order_id: string }).restaurant_order_id === bill.id)
  expect(start).toEqual([])
  expect(bill.items[0]).toMatchObject({ unsentQuantity: 1, sentQuantity: 0 })
  const first = await send(bill.id, bill.updatedAt)
  expect(first.status).toBe(200)
  const { order, batch, sentQuantity } = await first.json()
  expect(sentQuantity).toBe(1)
  expect(batch).toMatchObject({ batchNo: 1, restaurantOrderId: bill.id, items: [{ submittedQuantity: 1, notes: 'Half' }] })
  const empty = await send(bill.id, order.updatedAt)
  expect(await empty.json()).toMatchObject({ batch: null, sentQuantity: 0 })
  await pg.query("update kitchen_order_items set status='preparing' where tenant_id=$1 and kitchen_order_id=$2", [f.a.tenantId, batch.id])
  const saved = await add(post('/' + bill.id + '/items', { ...line(), expectedUpdatedAt: order.updatedAt }),
    { params: Promise.resolve({ id: bill.id }) })
  expect(saved.status).toBe(200)
  const current = await saved.json()
  expect((await pg.query('select id from kitchen_orders where restaurant_order_id=$1', [bill.id])).rows).toHaveLength(1)
  const next = await send(bill.id, current.updatedAt)
  expect(await next.json()).toMatchObject({ batch: { batchNo: 2 }, sentQuantity: 1 })
  expect((await pg.query('select status,submitted_quantity from kitchen_order_items where kitchen_order_id=$1', [batch.id])).rows)
    .toEqual([{ status: 'preparing', submitted_quantity: 1 }])
  expect((logAndBroadcast as jest.Mock).mock.calls.filter(call => call[1] === 'kitchen-order' && call[2] === 'created')).toHaveLength(2)
  expect((await pg.query('select id from kitchen_orders where tenant_id=$1', [f.b.tenantId])).rows).toEqual([])
})


it('refuses dine-in submission until assigned',async () => {
  const bill = await (await create(post('',{orderType:'dine_in',items:[line()]}))).json()
  expect((await send(bill.id,bill.updatedAt)).status).toBe(400)
})

it('returns the confirmed plural projection on detail, list and item reads',async () => {
  const { GET: detail } = await import('../restaurant-orders/[id]/route')
  const { GET: list } = await import('../restaurant-orders/route')
  const { GET: items } = await import('../restaurant-orders/[id]/items/route')
  const bill = await (await create(post('',{orderType:'takeaway',items:[line()]}))).json()
  const result = await (await send(bill.id,bill.updatedAt)).json()
  const request = new NextRequest('http://localhost/api/restaurant-orders?all=true')
  const args = {params:Promise.resolve({id:bill.id})}
  const item = expect.objectContaining({id:bill.items[0].id,sentQuantity:1,unsentQuantity:0,voidedQuantity:0})
  const order = expect.objectContaining({id:bill.id,hasSent:true,unsentQuantity:0,items:[item],
    kitchenOrders:[expect.objectContaining({id:result.batch.id})]})
  expect(await (await detail(request,args)).json()).toEqual(order)
  expect(await (await list(request)).json()).toContainEqual(order)
  expect(await (await items(request,args)).json()).toEqual([item])
})
