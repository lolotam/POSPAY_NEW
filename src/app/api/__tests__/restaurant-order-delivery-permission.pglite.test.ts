/** @jest-environment node */

/**
 * The dispatch of a delivery is the work of the station of the restaurant.
 *
 * A company may grant the permission of driving the station
 * (manageRestaurantOrders) to a role that never takes the orders of the
 * restaurant (takeRestaurantOrders). That role dispatches the driver, and it
 * changes nothing else: every other change of the order stays with the
 * people who take the orders.
 */
import { bill, f, pg, request, PUT } from '@/lib/db/test-support/kitchen-settlement'
import { authWithCompany } from '@/lib/auth'
import { invalidatePermissionCache, loadPermissionsForRequest } from '@/lib/auth/permission-cache'

afterEach(async () => {
  await pg.query("update users set role='owner' where tenant_id=$1 and id=$2", [f.a.tenantId, f.cashier])
  await pg.query('delete from role_permission_overrides where tenant_id=$1', [f.a.tenantId])
  invalidatePermissionCache(f.a.tenantId)
})

async function asRole(role: string) {
  await pg.query('update users set role=$1 where tenant_id=$2 and id=$3', [role, f.a.tenantId, f.cashier])
  const session = await authWithCompany() as { user: Record<string, unknown> }
  ;(authWithCompany as jest.Mock).mockResolvedValue({ user: { ...session.user, role, isOwner: role === 'owner' } })
}

/** The grants of the company, as the company writes them. */
async function overrides(rows: [string, string, boolean][]) {
  await pg.query('delete from role_permission_overrides where tenant_id=$1', [f.a.tenantId])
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

/** A delivery that waits for its driver. */
async function deliveryWaitingForItsDriver() {
  const body = await bill()
  const id = body.restaurantOrderId
  await pg.query(
    `update restaurant_orders set order_type='delivery',delivery_status='pending',
      delivery_policy_state='manual',delivery_decision_revision=1,delivery_accepted_at=now() where id=$1`,
    [id],
  )
  const { rows } = await pg.query<{ updated_at: Date }>(
    "select updated_at AT TIME ZONE 'UTC' AS updated_at from restaurant_orders where id=$1",
    [id],
  )
  return { id, expectedUpdatedAt: rows[0].updated_at.toISOString() }
}

function dispatch(order: { id: string; expectedUpdatedAt: string }, driverName = 'Driver') {
  return PUT(
    request('restaurant-orders/' + order.id, 'PUT', {
      deliveryStatus: 'dispatched',
      expectedUpdatedAt: order.expectedUpdatedAt,
      driverName,
      driverPhone: '12345678',
    }),
    { params: Promise.resolve({ id: order.id }) },
  )
}

it('refuses the dispatch of a delivery to a role that is not allowed the delivery even when it manages the orders and takes the orders', async () => {
  const order = await deliveryWaitingForItsDriver()
  await overrides([
    ['sales_manager', 'manageRestaurantOrders', true],
    ['sales_manager', 'takeRestaurantOrders', true],
  ])
  await asRole('sales_manager')

  const result = await dispatch(order)

  expect(result.status).toBe(403)
  expect(await result.json()).toMatchObject({ code: 'ORDER_TYPE_NOT_ALLOWED' })
  const { rows } = await pg.query<{ delivery_status: string; driver_name: string | null }>(
    'select delivery_status,driver_name from restaurant_orders where id=$1',
    [order.id],
  )
  expect(rows[0].delivery_status).toBe('pending')
  expect(rows[0].driver_name).toBeNull()
})

it('refuses the dispatch of a delivery to the waiter and leaves the row unchanged', async () => {
  const order = await deliveryWaitingForItsDriver()
  await overrides([])
  await asRole('waiter')

  const result = await dispatch(order)

  expect(result.status).toBe(403)
  expect(await result.json()).toMatchObject({ code: 'ORDER_TYPE_NOT_ALLOWED' })
  const { rows } = await pg.query<{
    delivery_status: string
    driver_name: string | null
    driver_phone: string | null
    updated_at: Date
  }>(
    "select delivery_status,driver_name,driver_phone,updated_at AT TIME ZONE 'UTC' AS updated_at from restaurant_orders where id=$1",
    [order.id],
  )
  expect(rows[0].delivery_status).toBe('pending')
  expect(rows[0].driver_name).toBeNull()
  expect(rows[0].driver_phone).toBeNull()
  expect(rows[0].updated_at.toISOString()).toBe(order.expectedUpdatedAt)
})

it('lets the chef dispatch a delivery when the company took takeRestaurantOrders from the kitchen station', async () => {
  const order = await deliveryWaitingForItsDriver()
  await overrides([
    ['chef', 'manageRestaurantOrders', true],
    ['chef', 'takeRestaurantOrders', false],
  ])
  await asRole('chef')

  const result = await dispatch(order)

  expect(result.status).toBe(200)
  const accepted = await result.json()
  expect(accepted.deliveryStatus).toBe('dispatched')
  const { rows } = await pg.query<{ delivery_status: string; driver_name: string | null }>(
    'select delivery_status,driver_name from restaurant_orders where id=$1',
    [order.id],
  )
  expect(rows[0].delivery_status).toBe('dispatched')
  expect(rows[0].driver_name).toBe('Driver')
})

it.each(['chef', 'manager', 'owner'])('lets the %s dispatch a delivery', async (role) => {
  const order = await deliveryWaitingForItsDriver()
  await overrides([])
  await asRole(role)

  const result = await dispatch(order)

  expect(result.status).toBe(200)
  const accepted = await result.json()
  expect(accepted.deliveryStatus).toBe('dispatched')
  expect(accepted.driverName).toBe('Driver')
  const { rows } = await pg.query<{ delivery_status: string; driver_name: string | null }>(
    'select delivery_status,driver_name from restaurant_orders where id=$1',
    [order.id],
  )
  expect(rows[0].delivery_status).toBe('dispatched')
  expect(rows[0].driver_name).toBe('Driver')
})

it('refuses every change that is not a dispatch to a role that never takes the orders', async () => {
  const order = await deliveryWaitingForItsDriver()
  await overrides([
    ['sales_manager', 'manageRestaurantOrders', true],
    ['sales_manager', 'takeRestaurantOrders', false],
  ])
  await asRole('sales_manager')

  // The tip of the order is the work of the people who take the orders.
  const tip = await PUT(
    request('restaurant-orders/' + order.id, 'PUT', {
      tipAmount: '1.000',
      expectedUpdatedAt: order.expectedUpdatedAt,
    }),
    { params: Promise.resolve({ id: order.id }) },
  )
  expect(tip.status).toBe(403)

  // The notes of the delivery are the work of the people who take the orders.
  const notes = await PUT(
    request('restaurant-orders/' + order.id, 'PUT', {
      deliveryNotes: 'call before',
      expectedUpdatedAt: order.expectedUpdatedAt,
    }),
    { params: Promise.resolve({ id: order.id }) },
  )
  expect(notes.status).toBe(403)

  // Nothing was written: the order still waits for its driver, without a tip
  // and without notes.
  const { rows } = await pg.query<{ delivery_status: string; tip_amount: string; delivery_notes: string | null }>(
    'select delivery_status,tip_amount,delivery_notes from restaurant_orders where id=$1',
    [order.id],
  )
  expect(rows[0].delivery_status).toBe('pending')
  expect(Number(rows[0].tip_amount)).toBe(0)
  expect(rows[0].delivery_notes ?? null).toBeNull()
})

it('keeps the dispatch with the station of the restaurant: the cashier never dispatches', async () => {
  const order = await deliveryWaitingForItsDriver()
  // The cashier takes the orders of the restaurant and never drives the
  // station of it: the grants of the company are the ones of the system.
  await overrides([])
  await asRole('cashier')

  const result = await PUT(
    request('restaurant-orders/' + order.id, 'PUT', {
      deliveryStatus: 'dispatched',
      expectedUpdatedAt: order.expectedUpdatedAt,
      driverName: 'Driver',
    }),
    { params: Promise.resolve({ id: order.id }) },
  )

  expect(result.status).toBe(403)
  const { rows } = await pg.query<{ delivery_status: string }>(
    'select delivery_status from restaurant_orders where id=$1',
    [order.id],
  )
  expect(rows[0].delivery_status).toBe('pending')
})
