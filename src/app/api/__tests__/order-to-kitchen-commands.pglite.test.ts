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

import { PUT } from '../restaurant-orders/[id]/route'
import { logAndBroadcast } from '@/lib/websocket/broadcast'

async function version() {
  const result = await pg.query<{ updated_at: Date }>(
    "select updated_at AT TIME ZONE 'UTC' AS updated_at from restaurant_orders where tenant_id=$1 and id=$2", [f.a.tenantId, f.a1.order.id])
  return result.rows[0].updated_at
}

function edit(key: string, expectedUpdatedAt: string, tipAmount = '0.100', id = f.a1.order.id) {
  return PUT(new NextRequest('http://localhost/api/restaurant-orders/' + id, {
    method: 'PUT', headers: { 'content-type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify({ expectedUpdatedAt, tipAmount }),
  }), { params: Promise.resolve({ id }) })
}

it('binds the authenticated reservation to the bill, request, actor and branch before replay', async () => {
  const key = crypto.randomUUID()
  const stamp = (await version()).toISOString()
  const first = await edit(key, stamp)
  expect(first.status).toBe(200)
  const result = await first.json()
  expect(new Date(result.updatedAt).getTime()).toBeGreaterThan(Date.parse(stamp))
  const reservations = await pg.query<{ route_resources: unknown }>(`select user_id,branch_id,route_resources,request_hash,status from idempotency_keys
    where tenant_id=$1 and key=$2`, [f.a.tenantId, key])
  expect(reservations.rows).toEqual([expect.objectContaining({
    user_id: f.cashier, branch_id: f.a1.branchId, status: 'done', request_hash: expect.stringMatching(/^[a-f0-9]{64}$/),
  })])
  expect(JSON.stringify(reservations.rows[0].route_resources)).toContain(f.a1.order.id)
  jest.clearAllMocks()
  const repeat = await edit(key, stamp)
  expect(repeat.headers.get('Idempotent-Replay')).toBe('true')
  expect(await repeat.json()).toEqual(result)
  expect((await edit(key, stamp, '0.200')).status).toBe(422)
  expect((await edit(key, stamp, '0.100', f.a2.order.id)).status).toBe(422)
  expect(logAndBroadcast).not.toHaveBeenCalled()
})

it.each([-1, 1])('rejects a version offset by %i ms without retaining a key or publishing', async offset => {
  const key = crypto.randomUUID()
  const before = await version()
  const response = await edit(key, new Date(before.getTime() + offset).toISOString())
  expect(response.status).toBe(409)
  expect(await version()).toEqual(before)
  expect((await pg.query('select key from idempotency_keys where tenant_id=$1 and key=$2', [f.a.tenantId, key])).rows).toEqual([])
  expect(logAndBroadcast).not.toHaveBeenCalled()
})

it('advances even if database time is earlier than the last accepted millisecond', async () => {
  await pg.query("update restaurant_orders set updated_at=now()+interval '1 day' where tenant_id=$1 and id=$2",
    [f.a.tenantId, f.a1.order.id])
  const before = await version()
  expect((await edit(crypto.randomUUID(), before.toISOString())).status).toBe(200)
  expect((await version()).getTime()).toBeGreaterThan(before.getTime())
})

it('rechecks authority on replay and conceals foreign orders', async () => {
  const stamp = (await version()).toISOString()
  const key = crypto.randomUUID()
  const first = await edit(key, stamp)
  expect(first.status).toBe(200)
  await pg.query('update users set is_active=false where tenant_id=$1 and id=$2', [f.a.tenantId, f.cashier])
  try {
    expect([401, 403, 404]).toContain((await edit(key, stamp)).status)
  } finally {
    await pg.query('update users set is_active=true where tenant_id=$1 and id=$2', [f.a.tenantId, f.cashier])
  }
  expect((await edit(crypto.randomUUID(), stamp, '0.100', f.b1.order.id)).status).toBe(404)
})

it('rolls back the reservation, order and effects if the write fails', async () => {
  const key = crypto.randomUUID()
  const before = await version()
  await pg.exec(`create function fail_order_update() returns trigger language plpgsql as $$
    begin raise exception 'fixture failure'; end $$;
    create trigger fail_order before update on restaurant_orders for each row execute function fail_order_update()`)
  try {
    expect((await edit(key, before.toISOString())).status).toBe(500)
    expect(await version()).toEqual(before)
    expect((await pg.query('select key from idempotency_keys where tenant_id=$1 and key=$2', [f.a.tenantId, key])).rows).toEqual([])
    expect(logAndBroadcast).not.toHaveBeenCalled()
  } finally {
    await pg.exec('drop trigger fail_order on restaurant_orders')
  }
})

it('conceals a saved result after the actor loses its branch', async () => {
  const user = { id: f.waiter, tenantId: f.a.tenantId, tenantSlug: 'kitchen-a',
    role: 'manager', mode: 'company', isOwner: false, businessType: 'restaurant' }
  const auth = authWithCompany as jest.Mock
  auth.mockImplementation(async () => ({ user: { ...user } }))
  const stamp = (await version()).toISOString()
  const key = crypto.randomUUID()
  expect((await edit(key, stamp, '0.150')).status).toBe(200)
  await pg.query('update user_scopes set branch_id=$1 where tenant_id=$2 and user_id=$3',
    [f.a2.branchId, f.a.tenantId, f.waiter])
  try {
    const replay = await edit(key, stamp, '0.150')
    expect(replay.status).toBe(404)
    expect(replay.headers.get('Idempotent-Replay')).toBeNull()
    expect(JSON.stringify(await replay.json())).not.toContain(f.a1.order.id)
  } finally {
    await pg.query('update user_scopes set branch_id=$1 where tenant_id=$2 and user_id=$3',
      [f.a1.branchId, f.a.tenantId, f.waiter])
  }
})
