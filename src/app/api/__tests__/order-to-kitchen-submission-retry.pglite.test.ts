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

it('replays a lost send once and refuses a competing stale request', async () => {
  const bill = await (await create(post('', { orderType: 'takeaway', items: [line()] }))).json()
  const key = crypto.randomUUID()
  const first = await send(bill.id, bill.updatedAt, key)
  expect(first.status).toBe(200)
  const result = await first.json()
  expect(logAndBroadcast).toHaveBeenCalledWith(f.a.tenantId,'kitchen-order','created',result.batch.id,
    {branchIds:[result.order.branchId]},{restaurantOrderId:bill.id})
  const retry = await send(bill.id, bill.updatedAt, key)
  expect(retry.headers.get('Idempotent-Replay')).toBe('true')
  expect(await retry.json()).toEqual(result)
  expect((await send(bill.id, bill.updatedAt)).status).toBe(409)
  expect(await batches()).toEqual([{ restaurant_order_id: bill.id, batch_no: 1 }])
  expect((logAndBroadcast as jest.Mock).mock.calls.filter(call => call[1] === 'kitchen-order')).toHaveLength(1)
})

it('aborts the batch and key if a line cannot be inserted', async () => {
  const bill = f.a2.order
  const key = crypto.randomUUID()
  const before = await batches()
  const stamp = (await pg.query<{ updated_at: Date }>("select updated_at AT TIME ZONE 'UTC' AS updated_at from restaurant_orders where id=$1", [bill.id])).rows[0].updated_at
  await pg.exec(`create function fail_alloc() returns trigger language plpgsql as $$
    begin raise exception 'injected'; end $$;
    create trigger reject_alloc after insert on kitchen_order_items for each row execute function fail_alloc()`)
  try {
    expect((await send(bill.id, stamp.toISOString(), key)).status).toBe(500)
    expect(await batches()).toEqual(before)
    expect(logAndBroadcast).not.toHaveBeenCalled()
  } finally {
    await pg.exec('drop trigger reject_alloc on kitchen_order_items')
  }
  expect((await send(bill.id, stamp.toISOString(), key)).status).toBe(200)
})


it('can lose publication after commit without repeating it on replay', async () => {
  const bill = await (await create(post('', { orderType: 'takeaway', items: [line()] }))).json()
  const effects = await import('@/lib/effects/scope')
  const key = crypto.randomUUID()
  jest.clearAllMocks()
  const boundary: number[] = []
  const interrupt = jest.spyOn(effects, 'flushEffects').mockImplementationOnce(queue => {
    boundary.push(Date.now())
    expect(queue.length).toBeGreaterThan(0)
  })
  try {
    const started = Date.now()
    const response = await send(bill.id, bill.updatedAt, key)
    expect(response.status).toBe(200)
    expect(boundary[0]).toBeGreaterThanOrEqual(started)
    expect(boundary[0]).toBeLessThanOrEqual(Date.now())
    expect((await send(bill.id, bill.updatedAt, key)).headers.get('Idempotent-Replay')).toBe('true')
    expect(logAndBroadcast).not.toHaveBeenCalled()
    expect((await batches()).filter(row => (row as {restaurant_order_id:string}).restaurant_order_id === bill.id)).toHaveLength(1)
  } finally {
    interrupt.mockRestore()
  }
})
