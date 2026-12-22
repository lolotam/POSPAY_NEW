/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'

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
import { withTenant } from '@/lib/db'
import { lockBill } from '../restaurant-bill'
import { kitchenProjection } from '../restaurant-kitchen'
import { scopeOf } from '@/lib/branches/scope'

it.each([
  ['none',2,0], ['pending',3,1], ['cancelled',1,1], ['edited',2,1],
  ['earlier',2,2], ['equal',2,2], ['same',2,2],
] as const)('freezes %s once in carrier order', async (shape, quantity, count) => {
  const { tenantId } = f.a
  const { order, line } = f.a1
  const session = await authWithCompany()
  const ids = [crypto.randomUUID(), crypto.randomUUID()].sort()
  const headers = [crypto.randomUUID(), crypto.randomUUID()]
  await pg.query('delete from kitchen_orders where restaurant_order_id=$1',[order.id])
  await pg.query('update restaurant_order_items set quantity=$1 where id=$2',[shape === 'edited' ? 4 : quantity,line.id])
  for (let i=0;i<count;i++) {
    const header = shape === 'same' ? headers[0] : headers[i]
    if (!i || shape !== 'same') await pg.query(
      'insert into kitchen_orders(id,tenant_id,restaurant_order_id,created_at) values ($1,$2,$3,$4)',
      [header,tenantId,order.id,shape === 'earlier' && !i ? '2026-01-01 18:05' : '2026-01-01 18:00'])
    await pg.query('insert into kitchen_order_items(id,tenant_id,kitchen_order_id,restaurant_order_item_id,status) values ($1,$2,$3,$4,$5)',
      [ids[i],tenantId,header,line.id,shape === 'cancelled' ? shape : 'pending'])
  }
  await pg.query('update restaurant_order_items set quantity=$1 where id=$2',[quantity,line.id])
  const stamp = (await pg.query<{updated_at:Date}>("select updated_at AT TIME ZONE 'UTC' AS updated_at from restaurant_orders where id=$1",[order.id])).rows[0]
  const read = () => withTenant(session!, async db => kitchenProjection(db,
    await lockBill(db,tenantId,scopeOf(session!),order.id,stamp.updated_at.toISOString()),true))
  expect((await read()).items[0]).toMatchObject({ sentQuantity: count ? quantity : 0, unsentQuantity: count ? 0 : quantity })
  const baseline = async () => (await pg.query<{q:number}>('select legacy_baseline_quantity q from kitchen_order_items where restaurant_order_item_id=$1 order by id',[line.id])).rows.map(r=>r.q)
  const expected = count === 2 ? (shape === 'earlier' ? [0,2] : [2,0]) : count ? [quantity] : []
  expect(await baseline()).toEqual(expected)
  if (shape === 'same') {
    await pg.query(`insert into restaurant_order_item_voids(tenant_id,branch_id,correction_id,restaurant_order_id,restaurant_order_item_id,kitchen_order_item_id,quantity,unit_price,value,reason,voided_by,voided_at)
      values ($1,$2,gen_random_uuid(),$3,$4,$5,1,1.25,1.25,'error',$6,now())`,[tenantId,order.branchId,order.id,line.id,ids[0],f.cashier])
    await pg.query('update restaurant_order_items set quantity=1 where id=$1',[line.id])
    expect((await read()).items[0]).toMatchObject({sentQuantity:1,voidedQuantity:1,unsentQuantity:0})
  } else await read()
  expect(await baseline()).toEqual(expected)
  expect((await pg.query('select quantity from restaurant_order_items where tenant_id=$1',[f.b.tenantId])).rows).toEqual([{quantity:1}])
})
