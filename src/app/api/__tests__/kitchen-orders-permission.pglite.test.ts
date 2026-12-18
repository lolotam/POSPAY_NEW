/** @jest-environment node */

/**
 * The board of the kitchen is read by two roles: the people who take the
 * orders and the people who drive the station. A role that holds one of the
 * two keeps the read, a role that holds neither never reads it, and the
 * writes of the station stay with the people who drive it.
 */
import { f, pg } from '@/lib/db/test-support/kitchen-settlement'
import { authWithCompany } from '@/lib/auth'
import { NextRequest } from 'next/server'
import { GET } from '../kitchen-orders/route'
import { GET as ticket, PUT } from '../kitchen-orders/[id]/route'
import { invalidatePermissionCache, loadPermissionsForRequest } from '@/lib/auth/permission-cache'

const board = () => GET(new NextRequest('http://localhost/api/kitchen-orders?activeOnly=true'))
const detail = (id: string) => ticket(
  new NextRequest('http://localhost/api/kitchen-orders/' + id),
  { params: Promise.resolve({ id }) },
)
const drive = (id: string) => PUT(
  new NextRequest('http://localhost/api/kitchen-orders/' + id, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify({ action: 'all_ready' }),
  }),
  { params: Promise.resolve({ id }) },
)

async function asRole(role: string) {
  const session = await authWithCompany() as { user: Record<string, unknown> }
  ;(authWithCompany as jest.Mock).mockResolvedValue({ user: { ...session.user, role, isOwner: false } })
}

async function overrides(rows: [string, string, boolean][]) {
  for (const [role, permission, granted] of rows) {
    await pg.query(
      'insert into role_permission_overrides (tenant_id,role,permission_key,is_granted) values ($1,$2,$3,$4)',
      [f.a.tenantId, role, permission, granted],
    )
  }
  invalidatePermissionCache(f.a.tenantId)
  // The grants of the company are known before the read: a company whose
  // overrides cannot be read fails closed, and the read would answer 503.
  expect(await loadPermissionsForRequest(f.a.tenantId)).toBe(true)
}

it('keeps the read of the board for a role that drives the station without taking the orders', async () => {
  const { rows: [batch] } = await pg.query<{ id: string }>(
    'insert into kitchen_orders(tenant_id,restaurant_order_id,batch_no,status) values ($1,$2,1,\'pending\') returning id',
    [f.a.tenantId, f.a1.order.id],
  )
  await pg.query(
    'insert into kitchen_order_items(tenant_id,kitchen_order_id,restaurant_order_item_id,submitted_quantity,status) values ($1,$2,$3,1,\'pending\')',
    [f.a.tenantId, batch.id, f.a1.line.id],
  )

  // The company opens the station to the role of the supervisor and takes the
  // taking of the orders away from it.
  await overrides([['sales_manager', 'manageRestaurantOrders', true], ['sales_manager', 'takeRestaurantOrders', false]])
  await asRole('sales_manager')
  expect((await board()).status).toBe(200)
  expect((await detail(batch.id)).status).toBe(200)

  // A role that holds neither of the two never reads the board.
  await overrides([['pos_user', 'manageRestaurantOrders', false], ['pos_user', 'takeRestaurantOrders', false]])
  await asRole('pos_user')
  expect((await board()).status).toBe(403)
  expect((await detail(batch.id)).status).toBe(403)
})

it('keeps the writes of the station with the people who drive it', async () => {
  const { rows: [batch] } = await pg.query<{ id: string }>(
    'insert into kitchen_orders(tenant_id,restaurant_order_id,batch_no,status) values ($1,$2,2,\'pending\') returning id',
    [f.a.tenantId, f.a1.order.id],
  )

  // The cashier takes the orders and never drives the station: he reads the
  // board and never writes it.
  await asRole('cashier')
  expect((await board()).status).toBe(200)
  expect((await drive(batch.id)).status).toBe(403)
})
