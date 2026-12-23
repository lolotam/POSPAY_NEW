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

import { POST } from '../sales/route'
import { PUT } from '../restaurant-orders/[id]/route'

jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(), checkRefundAnomalies: jest.fn(), checkDuplicateTransaction: jest.fn(),
}))
jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))
jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn() }))
jest.mock('@/lib/notifications/auto-trigger', () => ({ triggerNotification: jest.fn() }))

async function bill() {
  const { a1, a, cashier } = f
  const id = crypto.randomUUID()
  const lineId: string = crypto.randomUUID()
  const itemId = a1.line.itemId
  await pg.query('update items set track_stock=false where tenant_id=$1 and id=$2', [a.tenantId, itemId])
  const result = await pg.query<{ updated_at: Date }>(`insert into restaurant_orders
    (id,tenant_id,branch_id,order_no,order_type,status,subtotal,total,created_by)
    values ($1,$2,$3,$4,'takeaway','closed',1.250,1.250,$5) returning updated_at AT TIME ZONE 'UTC' AS updated_at`, [id, a.tenantId, a1.branchId, id, cashier])
  await pg.query(`insert into restaurant_order_items(id,tenant_id,order_id,item_id,item_name,quantity,unit_price)
    values ($1,$2,$3,$4,'Hummus',1,1.250)`, [lineId, a.tenantId, id, itemId])
  return {
    restaurantOrderId: id, orderType: 'takeaway', expectedUpdatedAt: result.rows[0].updated_at.toISOString(),
    warehouseId: a1.warehouseId, posOpeningEntryId: f.openings[0].id,
    cartItems: [{ restaurantOrderItemId: lineId, itemId, name: 'Hummus', quantity: 1,
      unitPrice: '1.250', total: '1.250', modifiers: [], discount: '0.000', taxAmount: '0.000' }],
    subtotal: '1.250', total: '1.250', discount: '0.000', tax: '0.000', tipAmount: '0.000',
    payments: [{ method: 'cash', amount: '1.250' }],
  }
}

function request(path: string, method: string, body: object) {
  return new NextRequest('http://localhost/api/' + path, {
    method, headers: { 'content-type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify(body),
  })
}

async function unchanged(id: string) {
  expect((await pg.query('select id from sales where tenant_id=$1 and restaurant_order_id=$2', [f.a.tenantId, id])).rows).toEqual([])
  expect((await pg.query('select total from restaurant_orders where tenant_id=$1', [f.b.tenantId])).rows)
    .toEqual([{ total: '1.250' }])
}

it.each(['one fils', 'line substitution', 'discount', 'line tax', 'line discount'])('rejects contradictory POS evidence: %s', async scenario => {
  const body = await bill()
  if (scenario === 'one fils') body.total = body.payments[0].amount = '1.251'
  if (scenario === 'line substitution') body.cartItems[0].restaurantOrderItemId = f.a2.line.id
  if (scenario === 'discount') body.discount = '1.251'
  if (scenario === 'line tax') body.cartItems[0].taxAmount = '0.001'
  if (scenario === 'line discount') body.cartItems[0].discount = '0.001'
  const res = await POST(request('sales', 'POST', body))
  expect(scenario === 'discount' ? [400, 409] : [409]).toContain(res.status)
  await unchanged(body.restaurantOrderId)
})

it.each(['cart', 'price', 'tax', 'discount', 'stale'])('refuses drawer override or stale review: %s', async scenario => {
  const { restaurantOrderId: id, payments, expectedUpdatedAt, cartItems } = await bill()
  const payload = {
    status: 'completed', payments, expectedUpdatedAt,
    ...(scenario === 'cart' && { cartItems }),
    ...(scenario === 'price' && { unitPrice: '1.249' }),
    ...(scenario === 'tax' && { tax: '0.001' }),
    ...(scenario === 'discount' && { discount: '0.001' }),
    ...(scenario === 'stale' && { expectedUpdatedAt: new Date(Date.parse(expectedUpdatedAt) - 1).toISOString() }),
  }
  const res = await PUT(request('restaurant-orders/' + id, 'PUT', payload), { params: Promise.resolve({ id }) })
  expect(scenario === 'stale' ? [409] : [400, 409]).toContain(res.status)
  await unchanged(id)
})

it.each(['forward', 'reverse', 'mixed', 'exempt'])('uses stable persisted lines for %s settlement', async scenario => {
  const body = await bill()
  const { tenantId } = f.a
  const orderId = body.restaurantOrderId
  const template = crypto.randomUUID()
  const guest = crypto.randomUUID()
  const mixed = scenario === 'mixed'
  const exempt = scenario === 'exempt'
  const price = mixed ? '1.050' : '0.010'
  const subtotal = mixed ? '3.150' : '0.030'
  const tax = exempt ? '0.000' : mixed ? '0.300' : '0.002'
  const total = exempt ? '0.029' : mixed ? '3.299' : '0.031'
  await pg.query("insert into customers(id,tenant_id,name,tax_exempt) values ($1,$2,'Guest',$3)", [guest, tenantId, exempt])
  await pg.query("insert into tax_templates(id,tenant_id,name) values ($1,$2,$3)", [template, tenantId, scenario])
  for (const included of mixed ? [true, false] : [false]) {
    await pg.query(`insert into tax_template_items(tenant_id,tax_template_id,tax_name,rate,included_in_price)
      values ($1,$2,'VAT',5,$3)`, [tenantId, template, included])
  }
  await pg.query('update items set tax_template_id=$1,selling_price=$2 where tenant_id=$3 and id=$4',
    [template, price, tenantId, f.a1.line.itemId])
  const first = body.cartItems[0]
  const ids = [first.restaurantOrderItemId, crypto.randomUUID(), crypto.randomUUID()].sort()
  await pg.query('update restaurant_order_items set unit_price=$1 where tenant_id=$2 and order_id=$3', [price, tenantId, orderId])
  for (const id of ids.filter(value => value !== first.restaurantOrderItemId)) {
    await pg.query(`insert into restaurant_order_items(id,tenant_id,order_id,item_id,item_name,quantity,unit_price)
      values ($1,$2,$3,$4,'Hummus',1,$5)`, [id, tenantId, orderId, first.itemId, price])
  }
  const updated = await pg.query<{ updated_at: Date }>(`update restaurant_orders set
    customer_id=$1,subtotal=$2,tax_amount=$3,total=$4,discount_type='fixed',discount_value=0.001,
    discount_amount=0.001,discount_reason='Promotion' where tenant_id=$5 and id=$6 returning updated_at AT TIME ZONE 'UTC' AS updated_at`,
  [guest, subtotal, tax, total, tenantId, orderId])
  const lines = ids.map((restaurantOrderItemId, index) => ({
    itemId: first.itemId, name: first.name, quantity: 1, restaurantOrderItemId, unitPrice: price,
    total: price, modifiers: [], taxAmount: exempt ? '0.000' : mixed ? '0.100' : index === 0 ? '0.000' : '0.001',
  }))
  const result = await POST(request('sales', 'POST', {
    ...body, expectedUpdatedAt: updated.rows[0].updated_at.toISOString(), customerId: guest,
    subtotal, discount: '0.001', discountType: 'fixed', discountReason: 'Promotion', tax, total,
    cartItems: scenario === 'reverse' ? [...lines].reverse() : lines, payments: [{ method: 'cash', amount: total }],
  }))
  expect(result.status).toBe(200)
  const sale = await result.json()
  expect(sale).toMatchObject({ restaurantOrderId: orderId, total, taxAmount: tax, discountAmount: '0.001' })
  const stored = await pg.query(`select restaurant_order_item_id,tax_amount from sale_items
    where tenant_id=$1 and sale_id=$2 order by restaurant_order_item_id`, [tenantId, sale.id])
  expect(stored.rows).toEqual(lines.map(line => ({
    restaurant_order_item_id: line.restaurantOrderItemId, tax_amount: line.taxAmount,
  })))
})
