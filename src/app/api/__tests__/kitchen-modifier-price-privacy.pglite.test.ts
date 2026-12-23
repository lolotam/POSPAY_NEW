/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { seedRestaurantFixture } from '@/lib/db/test-support/restaurant-fixture'
import { authWithCompany } from '@/lib/auth'
import { kitchenDocument } from '@/lib/print/documents'
import { capturePrintContext } from '@/lib/print/print-context'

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
jest.mock('@/lib/auth', () => ({
  get resolveUserIdRequired() {
    return jest.requireActual('@/lib/auth/resolve-user').resolveUserIdRequired
  },
  get resolveUserId() {
    return jest.requireActual('@/lib/auth/resolve-user').resolveUserId
  },
  authWithCompany: jest.fn(),
}))
jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
  invalidateStorageCache: jest.fn(),
}))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn(), broadcastChange: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn(), logWarning: jest.fn() }))
jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(),
  checkRefundAnomalies: jest.fn(),
  checkDuplicateTransaction: jest.fn(),
}))
jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))
jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn() }))
jest.mock('@/lib/notifications/auto-trigger', () => ({ triggerNotification: jest.fn() }))

import { POST as createOrder } from '../restaurant-orders/route'
import { GET as getOrder } from '../restaurant-orders/[id]/route'
import { POST as sendOrder } from '../restaurant-orders/[id]/send/route'
import { PUT as updateOrderItem } from '../restaurant-orders/[id]/items/[itemId]/route'
import { GET as listKitchenOrders } from '../kitchen-orders/route'
import { GET as getKitchenOrder, PUT as updateKitchenOrder } from '../kitchen-orders/[id]/route'
import { GET as listRetractions } from '../kitchen-orders/retractions/route'
import { POST as createSale } from '../sales/route'

const oldRole = process.env.DATABASE_APP_ROLE
let f: Awaited<ReturnType<typeof seedRestaurantFixture>>

function setSession(userId: string, tenantId: string, tenantSlug: string) {
  ;(authWithCompany as jest.Mock).mockResolvedValue({
    user: {
      id: userId,
      tenantId,
      tenantSlug,
      role: 'owner',
      mode: 'company',
      isOwner: true,
      businessType: 'restaurant',
    },
  })
}

function asTenantA() {
  setSession(f.cashier, f.a.tenantId, 'kitchen-a')
}

function asTenantB() {
  setSession(f.foreign, f.b.tenantId, 'kitchen-b')
}

function jsonRequest(url: string, method: string, body: unknown, key: string = crypto.randomUUID()) {
  return new NextRequest(url, {
    method,
    headers: { 'content-type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify(body),
  })
}

type OrderResponse = {
  id: string
  updatedAt: string
  items: { id: string; quantity: number; modifiers: Record<string, unknown>[] }[]
}

type KitchenModifierPayload = { id?: string; name: string; [key: string]: unknown }

type KitchenItem = {
  id: string
  itemName: string
  modifiers: KitchenModifierPayload[]
  remainingQuantity: number
  voidedQuantity: number
}

type KitchenTicket = {
  id: string
  restaurantOrderId: string
  batchNo: number | null
  orderNo: string
  orderType: string
  createdAt: string
  branchTimeZone?: string | null
  status: string
  items: KitchenItem[]
  printItems?: KitchenItem[]
  withdrawals?: { id: string; kitchenOrderItemId: string; quantity: number; reason: string; voidedAt: string }[]
}

function expectSanitizedModifier(modifiers: Record<string, unknown>[], expectedId: string, expectedName: string) {
  expect(modifiers).toEqual([{ id: expectedId, name: expectedName }])
  for (const mod of modifiers) {
    expect('price' in mod).toBe(false)
    expect(Object.keys(mod).sort()).toEqual(['id', 'name'])
  }
}

async function seedModifierForItem(params: {
  tenantId: string
  itemId: string
  basePrice: string
  modifierId: string
  modifierName: string
  modifierPrice: string
}) {
  const groupId = crypto.randomUUID()
  await pg.query('update items set selling_price=$1, track_stock=false where tenant_id=$2 and id=$3', [
    params.basePrice,
    params.tenantId,
    params.itemId,
  ])
  await pg.query(
    'insert into modifier_groups (id, tenant_id, name, is_active) values ($1, $2, $3, true)',
    [groupId, params.tenantId, params.modifierName + ' Group'],
  )
  await pg.query(
    'insert into modifiers (id, tenant_id, group_id, name, price, is_active) values ($1, $2, $3, $4, $5, true)',
    [params.modifierId, params.tenantId, groupId, params.modifierName, params.modifierPrice],
  )
  await pg.query(
    'insert into modifier_group_items (tenant_id, modifier_group_id, item_id) values ($1, $2, $3)',
    [params.tenantId, groupId, params.itemId],
  )
}

async function createAndSendOrder(params: {
  posOpeningEntryId: string
  itemId: string
  unitPrice: string
  quantity: number
  modifierId: string
}) {
  const createRes = await createOrder(
    jsonRequest('http://localhost/api/restaurant-orders', 'POST', {
      orderType: 'takeaway',
      posOpeningEntryId: params.posOpeningEntryId,
      items: [
        {
          itemId: params.itemId,
          quantity: params.quantity,
          unitPrice: params.unitPrice,
          modifiers: [{ id: params.modifierId }],
        },
      ],
    }),
  )
  expect(createRes.status).toBe(200)
  const created = (await createRes.json()) as OrderResponse

  const sendRes = await sendOrder(
    jsonRequest(`http://localhost/api/restaurant-orders/${created.id}/send`, 'POST', {
      expectedUpdatedAt: created.updatedAt,
    }),
    { params: Promise.resolve({ id: created.id }) },
  )
  expect(sendRes.status).toBe(200)
  const sent = (await sendRes.json()) as { order: OrderResponse; batch: { id: string } }
  expect(sent.batch?.id).toBeTruthy()
  return { order: sent.order, ticketId: sent.batch.id }
}

beforeAll(async () => {
  pg = await createMigratedPglite()
  f = await seedRestaurantFixture(pg)
  process.env.DATABASE_APP_ROLE = 'app_user'
}, 120000)

beforeEach(() => {
  jest.clearAllMocks()
  asTenantA()
})

afterAll(async () => {
  if (oldRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = oldRole
  await pg?.close()
})

it('strips modifier prices across kitchen endpoints and retractions while preserving POS and sale snapshots', async () => {
  const modIdA = crypto.randomUUID()
  const modIdB = crypto.randomUUID()

  await seedModifierForItem({
    tenantId: f.a.tenantId,
    itemId: f.a1.line.itemId,
    basePrice: '2.500',
    modifierId: modIdA,
    modifierName: 'Extra Cheese',
    modifierPrice: '0.250',
  })
  await seedModifierForItem({
    tenantId: f.b.tenantId,
    itemId: f.b1.line.itemId,
    basePrice: '4.000',
    modifierId: modIdB,
    modifierName: 'Tenant B Truffle',
    modifierPrice: '1.500',
  })

  // Seed Tenant A: qty 2 @ 2.750 (2.500 + 0.250 Extra Cheese), sent to kitchen.
  asTenantA()
  const tenantA = await createAndSendOrder({
    posOpeningEntryId: f.openings[0].id,
    itemId: f.a1.line.itemId,
    unitPrice: '2.750',
    quantity: 2,
    modifierId: modIdA,
  })
  const lineIdA = tenantA.order.items[0].id

  // Seed Tenant B: qty 2 @ 5.500 (4.000 + 1.500 Tenant B Truffle), sent + 1 qty retracted
  // so Tenant B has both a live kitchen ticket and an unacknowledged retraction notice.
  asTenantB()
  const tenantB = await createAndSendOrder({
    posOpeningEntryId: f.openings[3].id,
    itemId: f.b1.line.itemId,
    unitPrice: '5.500',
    quantity: 2,
    modifierId: modIdB,
  })
  const lineIdB = tenantB.order.items[0].id
  const retractBRes = await updateOrderItem(
    jsonRequest(
      `http://localhost/api/restaurant-orders/${tenantB.order.id}/items/${lineIdB}`,
      'PUT',
      {
        expectedUpdatedAt: tenantB.order.updatedAt,
        quantity: 1,
        cancellationReason: 'Wrong order',
      },
    ),
    { params: Promise.resolve({ id: tenantB.order.id, itemId: lineIdB }) },
  )
  expect(retractBRes.status).toBe(200)
  expect(
    (
      await pg.query<{ c: number }>(
        'select count(*)::int as c from restaurant_order_item_voids where tenant_id=$1 and acknowledged_at is null',
        [f.b.tenantId],
      )
    ).rows,
  ).toEqual([{ c: 1 }])

  const tenantBSnapshot = () =>
    Promise.all(
      [
        'restaurant_orders',
        'restaurant_order_items',
        'kitchen_orders',
        'kitchen_order_items',
        'restaurant_order_item_voids',
      ].map(async (table) =>
        (
          await pg.query(`select * from ${table} where tenant_id=$1 order by id`, [
            f.b.tenantId,
          ])
        ).rows,
      ),
    )
  const beforeB = await tenantBSnapshot()

  // Switch back to Tenant A for all assertions.
  asTenantA()

  // 1. GET /api/kitchen-orders?activeOnly=true and GET /api/kitchen-orders
  for (const url of [
    'http://localhost/api/kitchen-orders?activeOnly=true',
    'http://localhost/api/kitchen-orders',
  ]) {
    const res = await listKitchenOrders(new NextRequest(url))
    expect(res.status).toBe(200)
    const body = (await res.json()) as KitchenTicket[]
    const serialized = JSON.stringify(body)
    expect(serialized).not.toMatch(/"price"\s*:/)
    expect(serialized).not.toContain('"0.250"')
    expect(serialized).not.toContain('"1.500"')
    expect(serialized).not.toContain('Tenant B Truffle')
    const ticket = body.find((t) => t.id === tenantA.ticketId)
    expect(ticket).toBeDefined()
    expect(body.find((t) => t.id === tenantB.ticketId)).toBeUndefined()
    expectSanitizedModifier(ticket!.items[0].modifiers, modIdA, 'Extra Cheese')
  }

  // 2. GET /api/kitchen-orders/[id] + kitchenDocument HTML rendering
  const detailRes = await getKitchenOrder(
    new NextRequest(`http://localhost/api/kitchen-orders/${tenantA.ticketId}`),
    { params: Promise.resolve({ id: tenantA.ticketId }) },
  )
  expect(detailRes.status).toBe(200)
  const detail = (await detailRes.json()) as KitchenTicket
  expectSanitizedModifier(detail.items[0].modifiers, modIdA, 'Extra Cheese')
  expect(detail.printItems).toBeDefined()
  expectSanitizedModifier(detail.printItems![0].modifiers, modIdA, 'Extra Cheese')
  const serializedDetail = JSON.stringify(detail)
  expect(serializedDetail).not.toMatch(/"price"\s*:/)
  expect(serializedDetail).not.toContain('"0.250"')
  const html = kitchenDocument(
    {
      ...detail,
      printItems: detail.printItems!,
      withdrawals: detail.withdrawals ?? [],
    },
    capturePrintContext({ branchTimeZone: detail.branchTimeZone }),
    (key) => key,
  )
  expect(html).toContain('Extra Cheese')
  expect(html).not.toContain('0.250')

  // 3. PUT /api/kitchen-orders/[id] (all_ready)
  const putRes = await updateKitchenOrder(
    jsonRequest(`http://localhost/api/kitchen-orders/${tenantA.ticketId}`, 'PUT', {
      action: 'all_ready',
    }),
    { params: Promise.resolve({ id: tenantA.ticketId }) },
  )
  expect(putRes.status).toBe(200)
  const updated = (await putRes.json()) as KitchenTicket
  expectSanitizedModifier(updated.items[0].modifiers, modIdA, 'Extra Cheese')
  const serializedUpdated = JSON.stringify(updated)
  expect(serializedUpdated).not.toMatch(/"price"\s*:/)
  expect(serializedUpdated).not.toContain('"0.250"')

  // 4. Withdraw 1 qty of Tenant A's sent line, then GET /api/kitchen-orders/retractions
  const retractARes = await updateOrderItem(
    jsonRequest(
      `http://localhost/api/restaurant-orders/${tenantA.order.id}/items/${lineIdA}`,
      'PUT',
      {
        expectedUpdatedAt: tenantA.order.updatedAt,
        quantity: 1,
        cancellationReason: 'Wrong order',
      },
    ),
    { params: Promise.resolve({ id: tenantA.order.id, itemId: lineIdA }) },
  )
  expect(retractARes.status).toBe(200)
  const retractedOrderA = (await retractARes.json()) as OrderResponse

  const retractionsRes = await listRetractions(
    new NextRequest('http://localhost/api/kitchen-orders/retractions'),
  )
  expect(retractionsRes.status).toBe(200)
  const notices = (await retractionsRes.json()) as {
    restaurantOrderId: string
    quantity: number
    modifiers: Record<string, unknown>[]
  }[]
  const serializedNotices = JSON.stringify(notices)
  expect(serializedNotices).not.toMatch(/"price"\s*:/)
  expect(serializedNotices).not.toContain('"0.250"')
  expect(serializedNotices).not.toContain('"1.500"')
  expect(serializedNotices).not.toContain('Tenant B Truffle')
  expect(notices).toHaveLength(1)
  const noticeA = notices.find((n) => n.restaurantOrderId === tenantA.order.id)
  expect(noticeA).toBeDefined()
  expect(noticeA!.quantity).toBe(1)
  expectSanitizedModifier(noticeA!.modifiers, modIdA, 'Extra Cheese')

  // 5. POS / Checkout / Sale snapshot preservation (Tenant A) + Tenant B untouched
  const orderRes = await getOrder(
    new NextRequest(`http://localhost/api/restaurant-orders/${tenantA.order.id}`),
    { params: Promise.resolve({ id: tenantA.order.id }) },
  )
  expect(orderRes.status).toBe(200)
  const currentOrderA = (await orderRes.json()) as OrderResponse
  const expectedModifiersA = [{ id: modIdA, name: 'Extra Cheese', price: '0.250' }]
  expect(currentOrderA.items[0].modifiers).toEqual(expectedModifiersA)
  expect(currentOrderA.updatedAt).toBe(retractedOrderA.updatedAt)

  const saleRes = await createSale(
    jsonRequest('http://localhost/api/sales', 'POST', {
      restaurantOrderId: tenantA.order.id,
      orderType: 'takeaway',
      expectedUpdatedAt: currentOrderA.updatedAt,
      warehouseId: f.a1.warehouseId,
      posOpeningEntryId: f.openings[0].id,
      cartItems: [
        {
          restaurantOrderItemId: lineIdA,
          itemId: f.a1.line.itemId,
          name: 'Hummus',
          quantity: 1,
          unitPrice: '2.750',
          total: '2.750',
          modifiers: expectedModifiersA,
          discount: '0.000',
          taxAmount: '0.000',
        },
      ],
      subtotal: '2.750',
      total: '2.750',
      discount: '0.000',
      tax: '0.000',
      tipAmount: '0.000',
      payments: [{ method: 'cash', amount: '2.750' }],
    }),
  )
  expect(saleRes.status).toBe(200)

  expect(
    (
      await pg.query(
        'select unit_price, restaurant_modifiers from sale_items where tenant_id=$1 and restaurant_order_item_id=$2',
        [f.a.tenantId, lineIdA],
      )
    ).rows,
  ).toEqual([{ unit_price: '2.750', restaurant_modifiers: expectedModifiersA }])

  expect((await pg.query('select id from sales where tenant_id=$1', [f.b.tenantId])).rows).toEqual([])
  expect(
    (
      await pg.query('select total from restaurant_orders where tenant_id=$1 and id=$2', [
        f.b.tenantId,
        tenantB.order.id,
      ])
    ).rows,
  ).toEqual([{ total: '5.500' }])
  expect(
    (
      await pg.query('select modifiers from restaurant_order_items where tenant_id=$1 and id=$2', [
        f.b.tenantId,
        lineIdB,
      ])
    ).rows,
  ).toEqual([{ modifiers: [{ id: modIdB, name: 'Tenant B Truffle', price: '1.500' }] }])
  expect(await tenantBSnapshot()).toEqual(beforeB)
})
