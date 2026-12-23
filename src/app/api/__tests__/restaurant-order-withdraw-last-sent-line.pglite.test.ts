/** @jest-environment node */

/**
 * Withdrawing the last line of a restaurant order cancels the order.
 *
 * The cashier takes the orders of the restaurant, but once the kitchen got
 * the order only the station of the restaurant may cancel it. Withdrawing
 * the last line of a sent order therefore asks manageRestaurantOrders,
 * exactly as cancelling the order through its own route does.
 */
import { bill, f, pg, request } from '@/lib/db/test-support/kitchen-settlement'
import { authWithCompany } from '@/lib/auth'
import { PUT as withdrawLine } from '../restaurant-orders/[id]/items/[itemId]/route'

async function asRole(role: string) {
  const session = await authWithCompany() as { user: Record<string, unknown> }
  ;(authWithCompany as jest.Mock).mockResolvedValue({ user: { ...session.user, role, isOwner: false } })
}

/** A dine-in order of the table, open, with its lines and its version. */
async function openDiningBill(lineCount = 1) {
  const body = await bill()
  const id = body.restaurantOrderId
  const table = crypto.randomUUID()
  await pg.query(
    "insert into restaurant_tables(id,tenant_id,name,status,current_order_id) values ($1,$2,$4,'occupied',$3)",
    [table, f.a.tenantId, id, table],
  )
  await pg.query("update restaurant_orders set status='open',order_type='dine_in',table_id=$1 where id=$2", [table, id])
  const lineIds = [body.cartItems[0].restaurantOrderItemId]
  for (let i = 1; i < lineCount; i++) {
    const lineId = crypto.randomUUID()
    await pg.query(
      `insert into restaurant_order_items(id,tenant_id,order_id,item_id,item_name,quantity,unit_price)
       values ($1,$2,$3,$4,'Hummus',1,1.250)`,
      [lineId, f.a.tenantId, id, f.a1.line.itemId],
    )
    lineIds.push(lineId)
  }
  return { id, table, lineIds, expectedUpdatedAt: body.expectedUpdatedAt }
}

/** The kitchen got every line of the order. */
async function sentToKitchen(order: Awaited<ReturnType<typeof openDiningBill>>) {
  const ticket = crypto.randomUUID()
  await pg.query('insert into kitchen_orders(id,tenant_id,restaurant_order_id) values ($1,$2,$3)',
    [ticket, f.a.tenantId, order.id])
  for (const lineId of order.lineIds) {
    await pg.query(
      `insert into kitchen_order_items(id,tenant_id,kitchen_order_id,restaurant_order_item_id,submitted_quantity)
       values ($1,$2,$3,$4,1)`,
      [crypto.randomUUID(), f.a.tenantId, ticket, lineId],
    )
  }
}

function withdraw(order: Awaited<ReturnType<typeof openDiningBill>>, itemId: string) {
  return withdrawLine(
    request('restaurant-orders/' + order.id + '/items/' + itemId, 'PUT', {
      expectedUpdatedAt: order.expectedUpdatedAt,
      quantity: 0,
      cancellationReason: 'Wrong order',
    }),
    { params: Promise.resolve({ id: order.id, itemId }) },
  )
}

it('refuses the cashier withdrawing the last sent line and leaves the order and its table unchanged', async () => {
  const order = await openDiningBill()
  await sentToKitchen(order)
  await asRole('cashier')

  const result = await withdraw(order, order.lineIds[0])

  expect(result.status).toBe(403)
  expect(await result.json()).toMatchObject({
    code: 'INSUFFICIENT_PERMISSIONS',
    error: 'Only the station of the restaurant may cancel an order that was sent to the kitchen',
  })
  const { rows: orders } = await pg.query<{ status: string; updated_at: Date }>(
    "select status, updated_at AT TIME ZONE 'UTC' AS updated_at from restaurant_orders where id=$1", [order.id])
  expect(orders[0].status).toBe('open')
  expect(orders[0].updated_at.toISOString()).toBe(order.expectedUpdatedAt)
  const { rows: tables } = await pg.query<{ status: string; current_order_id: string | null }>(
    'select status,current_order_id from restaurant_tables where id=$1', [order.table])
  expect(tables).toEqual([{ status: 'occupied', current_order_id: order.id }])
  const { rows: lines } = await pg.query<{ quantity: number }>(
    'select quantity from restaurant_order_items where id=$1', [order.lineIds[0]])
  expect(Number(lines[0].quantity)).toBe(1)
  const voids = await pg.query('select id from restaurant_order_item_voids where restaurant_order_id=$1', [order.id])
  expect(voids.rows).toHaveLength(0)
})

it('lets the manager withdraw the last sent line, cancels the order and frees its table', async () => {
  const order = await openDiningBill()
  await sentToKitchen(order)
  await asRole('manager')

  const result = await withdraw(order, order.lineIds[0])

  expect(result.status).toBe(200)
  const { rows: orders } = await pg.query<{ status: string }>(
    'select status from restaurant_orders where id=$1', [order.id])
  expect(orders[0].status).toBe('cancelled')
  const { rows: tables } = await pg.query<{ status: string; current_order_id: string | null }>(
    'select status,current_order_id from restaurant_tables where id=$1', [order.table])
  expect(tables).toEqual([{ status: 'available', current_order_id: null }])
})

it('lets the cashier withdraw a sent line while another sent line keeps the order open', async () => {
  const order = await openDiningBill(2)
  await sentToKitchen(order)
  await asRole('cashier')

  const result = await withdraw(order, order.lineIds[0])

  expect(result.status).toBe(200)
  const { rows: orders } = await pg.query<{ status: string }>(
    'select status from restaurant_orders where id=$1', [order.id])
  expect(orders[0].status).toBe('open')
  const { rows: tables } = await pg.query<{ status: string; current_order_id: string | null }>(
    'select status,current_order_id from restaurant_tables where id=$1', [order.table])
  expect(tables).toEqual([{ status: 'occupied', current_order_id: order.id }])
  const { rows: lines } = await pg.query<{ id: string; quantity: number }>(
    'select id,quantity from restaurant_order_items where order_id=$1 order by id', [order.id])
  expect(Number(lines.find(row => row.id === order.lineIds[0])?.quantity)).toBe(0)
  expect(Number(lines.find(row => row.id === order.lineIds[1])?.quantity)).toBe(1)
  const voids = await pg.query<{ restaurant_order_item_id: string }>(
    'select restaurant_order_item_id from restaurant_order_item_voids where restaurant_order_id=$1', [order.id])
  expect(voids.rows).toEqual([{ restaurant_order_item_id: order.lineIds[0] }])
})
