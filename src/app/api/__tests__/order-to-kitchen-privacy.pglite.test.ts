/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { seedRestaurantFixture } from '@/lib/db/test-support/restaurant-fixture'
import { authWithCompany } from '@/lib/auth'
import { logError } from '@/lib/ai/error-logger'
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
import { GET as getOrder, PUT as updateOrder } from '../restaurant-orders/[id]/route'
import { POST as sendOrder } from '../restaurant-orders/[id]/send/route'
import { PUT as updateOrderItem } from '../restaurant-orders/[id]/items/[itemId]/route'
import { GET as listKitchenOrders } from '../kitchen-orders/route'
import { GET as getKitchenOrder, PUT as updateKitchenOrder } from '../kitchen-orders/[id]/route'
import { PUT as updateKitchenOrderItem } from '../kitchen-orders/[id]/items/[itemId]/route'
import { POST as printKitchenOrder } from '../kitchen-orders/[id]/print/route'
import { GET as listRetractions } from '../kitchen-orders/retractions/route'

const oldRole = process.env.DATABASE_APP_ROLE
let f: Awaited<ReturnType<typeof seedRestaurantFixture>>

const modA1 = crypto.randomUUID()
const modA2 = crypto.randomUUID()
const modB1 = crypto.randomUUID()

let orderA1: OrderResponse
let orderA2: OrderResponse
let ticketA1: string
let ticketA2: string
let ticketB1: string
let ticketA1ItemId: string

let beforeA2: unknown[]
let beforeB: unknown[]

function asTenantA() {
  ;(authWithCompany as jest.Mock).mockResolvedValue({
    user: {
      id: f.cashier,
      tenantId: f.a.tenantId,
      tenantSlug: 'kitchen-a',
      role: 'owner',
      mode: 'company',
      isOwner: true,
      businessType: 'restaurant',
    },
  })
}

function asBranchA1Manager() {
  ;(authWithCompany as jest.Mock).mockResolvedValue({
    user: {
      id: f.waiter,
      tenantId: f.a.tenantId,
      tenantSlug: 'kitchen-a',
      role: 'manager',
      mode: 'scoped',
      branchIds: [f.a1.branchId],
      isOwner: false,
      businessType: 'restaurant',
    },
  })
}

function asTenantB() {
  ;(authWithCompany as jest.Mock).mockResolvedValue({
    user: {
      id: f.foreign,
      tenantId: f.b.tenantId,
      tenantSlug: 'kitchen-b',
      role: 'owner',
      mode: 'company',
      isOwner: true,
      businessType: 'restaurant',
    },
  })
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
  active: boolean
  items: KitchenItem[]
  printItems?: KitchenItem[]
  withdrawals?: { id: string; kitchenOrderItemId: string; quantity: number; reason: string; voidedAt: string }[]
}

type RecoveryResponse = {
  data: KitchenTicket[]
  cursor: { id: string; updatedAt: string } | null
  hasMore: boolean
  serverTime: string
}

type KitchenLineResponse = {
  item: KitchenItem
  ticket: KitchenTicket
  active: boolean
}

type KitchenLineConflictResponse = {
  error: string
  ticket: KitchenTicket
  item: KitchenItem
}

function expectSanitizedModifier(modifiers: KitchenModifierPayload[], expectedId: string, expectedName: string) {
  expect(modifiers).toEqual([{ id: expectedId, name: expectedName }])
  for (const mod of modifiers) {
    expect('price' in mod).toBe(false)
    expect(Object.keys(mod).sort()).toEqual(['id', 'name'])
  }
}

function expectNoPriceOrOtherBranchSentinels(serialized: string) {
  expect(serialized).not.toMatch(/"price"\s*:/)
  expect(serialized).not.toContain('"0.250"')
  expect(serialized).not.toContain('A2 Sibling Truffle')
  expect(serialized).not.toContain('"0.875"')
  expect(serialized).not.toContain('Tenant B Caviar')
  expect(serialized).not.toContain('"1.500"')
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

async function snapshotBranchA2() {
  const queries: [string, unknown[]][] = [
    ['select * from restaurant_orders where tenant_id=$1 and id=$2 order by id', [f.a.tenantId, orderA2.id]],
    ['select * from restaurant_order_items where tenant_id=$1 and order_id=$2 order by id', [f.a.tenantId, orderA2.id]],
    ['select * from kitchen_orders where tenant_id=$1 and id=$2 order by id', [f.a.tenantId, ticketA2]],
    ['select * from kitchen_order_items where tenant_id=$1 and kitchen_order_id=$2 order by id', [f.a.tenantId, ticketA2]],
    ['select * from restaurant_order_item_voids where tenant_id=$1 and restaurant_order_id=$2 order by id', [f.a.tenantId, orderA2.id]],
  ]
  return Promise.all(queries.map(async ([sql, params]) => (await pg.query(sql, params)).rows))
}

async function snapshotTenantB() {
  const tables = [
    'restaurant_orders',
    'restaurant_order_items',
    'kitchen_orders',
    'kitchen_order_items',
    'restaurant_order_item_voids',
  ]
  return Promise.all(
    tables.map(async (table) =>
      (await pg.query(`select * from ${table} where tenant_id=$1 order by id`, [f.b.tenantId])).rows,
    ),
  )
}

async function markOfflineDeliveryRequired(ticketIds: string[], actorUserId: string) {
  await pg.query(
    `update kitchen_orders
        set offline_submitted_at = now(),
            offline_handoff = 'not_handed',
            offline_handoff_revision = 1,
            offline_handoff_digest = repeat('a', 64),
            offline_handoff_at = now(),
            offline_handoff_by = $2,
            offline_delivery_required = true
      where id = ANY($1::uuid[])`,
    [ticketIds, actorUserId],
  )
}

beforeAll(async () => {
  pg = await createMigratedPglite()
  f = await seedRestaurantFixture(pg)
  process.env.DATABASE_APP_ROLE = 'app_user'

  await pg.query("update branches set kitchen_output='kitchen_pc' where id=$1", [f.a1.branchId])
  await pg.query("update branches set kitchen_output='kitchen_pc' where id=$1", [f.a2.branchId])

  await seedModifierForItem({
    tenantId: f.a.tenantId,
    itemId: f.a1.line.itemId,
    basePrice: '2.500',
    modifierId: modA1,
    modifierName: 'A1 Extra Cheese',
    modifierPrice: '0.250',
  })
  await seedModifierForItem({
    tenantId: f.a.tenantId,
    itemId: f.a2.line.itemId,
    basePrice: '3.000',
    modifierId: modA2,
    modifierName: 'A2 Sibling Truffle',
    modifierPrice: '0.875',
  })
  await seedModifierForItem({
    tenantId: f.b.tenantId,
    itemId: f.b1.line.itemId,
    basePrice: '4.000',
    modifierId: modB1,
    modifierName: 'Tenant B Caviar',
    modifierPrice: '1.500',
  })

  // 1. Tenant A / Branch A1: qty 2 @ 2.750 (2.500 + 0.250)
  asTenantA()
  const seededA1 = await createAndSendOrder({
    posOpeningEntryId: f.openings[0].id,
    itemId: f.a1.line.itemId,
    unitPrice: '2.750',
    quantity: 2,
    modifierId: modA1,
  })
  orderA1 = seededA1.order
  ticketA1 = seededA1.ticketId

  // 2. Tenant A / Sibling Branch A2: qty 2 @ 3.875 (3.000 + 0.875) + 1 qty withdrawn
  const seededA2 = await createAndSendOrder({
    posOpeningEntryId: f.openings[2].id,
    itemId: f.a2.line.itemId,
    unitPrice: '3.875',
    quantity: 2,
    modifierId: modA2,
  })
  orderA2 = seededA2.order
  ticketA2 = seededA2.ticketId

  const lineA2Id = orderA2.items[0].id
  const withdrawA2Res = await updateOrderItem(
    jsonRequest(
      `http://localhost/api/restaurant-orders/${orderA2.id}/items/${lineA2Id}`,
      'PUT',
      {
        expectedUpdatedAt: orderA2.updatedAt,
        quantity: 1,
        cancellationReason: 'Wrong order',
      },
    ),
    { params: Promise.resolve({ id: orderA2.id, itemId: lineA2Id }) },
  )
  expect(withdrawA2Res.status).toBe(200)
  expect(
    (
      await pg.query<{ c: number }>(
        'select count(*)::int as c from restaurant_order_item_voids where branch_id=$1 and acknowledged_at is null',
        [f.a2.branchId],
      )
    ).rows,
  ).toEqual([{ c: 1 }])

  // 3. Tenant B / Branch B1: qty 2 @ 5.500 (4.000 + 1.500)
  asTenantB()
  const seededB1 = await createAndSendOrder({
    posOpeningEntryId: f.openings[3].id,
    itemId: f.b1.line.itemId,
    unitPrice: '5.500',
    quantity: 2,
    modifierId: modB1,
  })
  ticketB1 = seededB1.ticketId

  // Satisfy ko_offline_state check and ko_offline_actor FK while keeping active=true ('not_handed').
  await markOfflineDeliveryRequired([ticketA1, ticketA2], f.cashier)
  await markOfflineDeliveryRequired([ticketB1], f.foreign)

  const itemRows = (
    await pg.query<{ id: string }>(
      'select id from kitchen_order_items where tenant_id=$1 and kitchen_order_id=$2 order by id',
      [f.a.tenantId, ticketA1],
    )
  ).rows
  expect(itemRows).toHaveLength(1)
  ticketA1ItemId = itemRows[0].id

  beforeA2 = await snapshotBranchA2()
  beforeB = await snapshotTenantB()
}, 120000)

beforeEach(() => {
  // Intentionally avoid jest.clearAllMocks() so logError stays observable across all tests.
  asBranchA1Manager()
})

afterAll(async () => {
  if (oldRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = oldRole
  await pg?.close()
})

it('sanitizes modifier prices and isolates sibling branch and foreign tenant on list endpoints', async () => {
  for (const url of [
    'http://localhost/api/kitchen-orders?activeOnly=true',
    'http://localhost/api/kitchen-orders',
  ]) {
    const res = await listKitchenOrders(new NextRequest(url))
    expect(res.status).toBe(200)
    const body = (await res.json()) as KitchenTicket[]
    const serialized = JSON.stringify(body)
    expectNoPriceOrOtherBranchSentinels(serialized)
    expect(body.map((t) => t.id)).toEqual([ticketA1])
    expectSanitizedModifier(body[0].items[0].modifiers, modA1, 'A1 Extra Cheese')
  }
}, 30000)

it('sanitizes ticket detail and returns 404 for sibling branch and foreign tenant tickets', async () => {
  const detailRes = await getKitchenOrder(
    new NextRequest(`http://localhost/api/kitchen-orders/${ticketA1}`),
    { params: Promise.resolve({ id: ticketA1 }) },
  )
  expect(detailRes.status).toBe(200)
  const detail = (await detailRes.json()) as KitchenTicket
  expectNoPriceOrOtherBranchSentinels(JSON.stringify(detail))
  expectSanitizedModifier(detail.items[0].modifiers, modA1, 'A1 Extra Cheese')
  expect(detail.printItems).toBeDefined()
  expectSanitizedModifier(detail.printItems![0].modifiers, modA1, 'A1 Extra Cheese')

  const siblingRes = await getKitchenOrder(
    new NextRequest(`http://localhost/api/kitchen-orders/${ticketA2}`),
    { params: Promise.resolve({ id: ticketA2 }) },
  )
  expect(siblingRes.status).toBe(404)
  const siblingBody = await siblingRes.text()
  expect(siblingBody).not.toContain('A2 Sibling Truffle')
  expect(siblingBody).not.toContain('"0.875"')

  const foreignRes = await getKitchenOrder(
    new NextRequest(`http://localhost/api/kitchen-orders/${ticketB1}`),
    { params: Promise.resolve({ id: ticketB1 }) },
  )
  expect(foreignRes.status).toBe(404)
  const foreignBody = await foreignRes.text()
  expect(foreignBody).not.toContain('Tenant B Caviar')
  expect(foreignBody).not.toContain('"1.500"')
}, 30000)

it('sanitizes and isolates updatedSince and offlineDeliveryRequired recovery queries', async () => {
  const since = encodeURIComponent(new Date(Date.now() - 60000).toISOString())
  const updatedRes = await listKitchenOrders(
    new NextRequest(`http://localhost/api/kitchen-orders?updatedSince=${since}`),
  )
  expect(updatedRes.status).toBe(200)
  const updatedBody = (await updatedRes.json()) as RecoveryResponse
  expectNoPriceOrOtherBranchSentinels(JSON.stringify(updatedBody))
  expect(updatedBody.hasMore).toBe(false)
  expect(updatedBody.serverTime).toBeTruthy()
  expect(updatedBody.cursor?.id).toBe(ticketA1)
  expect(updatedBody.data.map((t) => t.id)).toEqual([ticketA1])
  expectSanitizedModifier(updatedBody.data[0].items[0].modifiers, modA1, 'A1 Extra Cheese')
  expect(updatedBody.data[0].printItems).toBeUndefined()

  const offlineRes = await listKitchenOrders(
    new NextRequest('http://localhost/api/kitchen-orders?offlineDeliveryRequired=true'),
  )
  expect(offlineRes.status).toBe(200)
  const offlineBody = (await offlineRes.json()) as KitchenTicket[]
  expectNoPriceOrOtherBranchSentinels(JSON.stringify(offlineBody))
  expect(offlineBody.map((t) => t.id)).toEqual([ticketA1])
  expectSanitizedModifier(offlineBody[0].items[0].modifiers, modA1, 'A1 Extra Cheese')
  expect(offlineBody[0].printItems).toBeDefined()
  expectSanitizedModifier(offlineBody[0].printItems![0].modifiers, modA1, 'A1 Extra Cheese')
}, 30000)

it('sanitizes line preparation PUT responses on both 200 and 409 conflict', async () => {
  const payload = {
    status: 'preparing',
    expectedStatus: 'pending',
    expectedRemainingQuantity: 2,
  }

  const firstRes = await updateKitchenOrderItem(
    jsonRequest(
      `http://localhost/api/kitchen-orders/${ticketA1}/items/${ticketA1ItemId}`,
      'PUT',
      payload,
    ),
    { params: Promise.resolve({ id: ticketA1, itemId: ticketA1ItemId }) },
  )
  expect(firstRes.status).toBe(200)
  const firstBody = (await firstRes.json()) as KitchenLineResponse
  expectNoPriceOrOtherBranchSentinels(JSON.stringify(firstBody))
  expect(firstBody.active).toBe(true)
  expectSanitizedModifier(firstBody.ticket.items[0].modifiers, modA1, 'A1 Extra Cheese')
  expectSanitizedModifier(firstBody.item.modifiers, modA1, 'A1 Extra Cheese')

  const conflictRes = await updateKitchenOrderItem(
    jsonRequest(
      `http://localhost/api/kitchen-orders/${ticketA1}/items/${ticketA1ItemId}`,
      'PUT',
      payload,
    ),
    { params: Promise.resolve({ id: ticketA1, itemId: ticketA1ItemId }) },
  )
  expect(conflictRes.status).toBe(409)
  const conflictBody = (await conflictRes.json()) as KitchenLineConflictResponse
  expect(conflictBody.error).toBe('Preparation changed')
  expectNoPriceOrOtherBranchSentinels(JSON.stringify(conflictBody))
  expectSanitizedModifier(conflictBody.ticket.items[0].modifiers, modA1, 'A1 Extra Cheese')
  expectSanitizedModifier(conflictBody.item.modifiers, modA1, 'A1 Extra Cheese')
}, 30000)

it('tracks original print vs reprint, omits modifier prices from rendered HTML, and refuses sibling branch print', async () => {
  const firstPrintRes = await printKitchenOrder(
    jsonRequest(`http://localhost/api/kitchen-orders/${ticketA1}/print`, 'POST', {
      branchId: f.a1.branchId,
      screen: 'kds',
    }),
    { params: Promise.resolve({ id: ticketA1 }) },
  )
  expect(firstPrintRes.status).toBe(200)
  expect(await firstPrintRes.json()).toEqual({ copy: false })

  const reprintRes = await printKitchenOrder(
    jsonRequest(`http://localhost/api/kitchen-orders/${ticketA1}/print`, 'POST', {
      branchId: f.a1.branchId,
      screen: 'kds',
    }),
    { params: Promise.resolve({ id: ticketA1 }) },
  )
  expect(reprintRes.status).toBe(200)
  expect(await reprintRes.json()).toEqual({ copy: true })

  const detailRes = await getKitchenOrder(
    new NextRequest(`http://localhost/api/kitchen-orders/${ticketA1}`),
    { params: Promise.resolve({ id: ticketA1 }) },
  )
  expect(detailRes.status).toBe(200)
  const detail = (await detailRes.json()) as KitchenTicket
  const context = capturePrintContext({ branchTimeZone: detail.branchTimeZone })
  const source = {
    ...detail,
    printItems: detail.printItems!,
    withdrawals: detail.withdrawals ?? [],
  }

  const originalHtml = kitchenDocument(source, context, (key) => key, undefined, { copy: false })
  const reprintHtml = kitchenDocument(source, context, (key) => key, undefined, { copy: true })

  for (const html of [originalHtml, reprintHtml]) {
    expect(html).toContain('A1 Extra Cheese')
    expect(html).not.toContain('0.250')
    expect(html).not.toContain('A2 Sibling Truffle')
    expect(html).not.toContain('Tenant B Caviar')
  }
  expect(originalHtml).not.toContain('copy')
  expect(reprintHtml).toContain('copy')

  const siblingPrintRes = await printKitchenOrder(
    jsonRequest(`http://localhost/api/kitchen-orders/${ticketA2}/print`, 'POST', {
      branchId: f.a2.branchId,
      screen: 'kds',
    }),
    { params: Promise.resolve({ id: ticketA2 }) },
  )
  expect(siblingPrintRes.status).toBe(404)
}, 30000)

it('sanitizes departedSince recovery after bump and hides sibling-branch and foreign retractions', async () => {
  const readyRes = await updateKitchenOrder(
    jsonRequest(`http://localhost/api/kitchen-orders/${ticketA1}`, 'PUT', {
      action: 'all_ready',
    }),
    { params: Promise.resolve({ id: ticketA1 }) },
  )
  expect(readyRes.status).toBe(200)
  const readyBody = (await readyRes.json()) as KitchenTicket
  expectNoPriceOrOtherBranchSentinels(JSON.stringify(readyBody))
  expectSanitizedModifier(readyBody.items[0].modifiers, modA1, 'A1 Extra Cheese')

  // bump requires ticket.paid === true; settle A1 as the company owner holding openings[0].
  asTenantA()
  const orderA1Res = await getOrder(
    new NextRequest(`http://localhost/api/restaurant-orders/${orderA1.id}`),
    { params: Promise.resolve({ id: orderA1.id }) },
  )
  expect(orderA1Res.status).toBe(200)
  const currentOrderA1 = (await orderA1Res.json()) as OrderResponse

  const closeRes = await updateOrder(
    jsonRequest(`http://localhost/api/restaurant-orders/${orderA1.id}`, 'PUT', {
      status: 'closed',
      expectedUpdatedAt: currentOrderA1.updatedAt,
    }),
    { params: Promise.resolve({ id: orderA1.id }) },
  )
  expect(closeRes.status).toBe(200)
  const closedOrderA1 = (await closeRes.json()) as OrderResponse

  const completeRes = await updateOrder(
    jsonRequest(`http://localhost/api/restaurant-orders/${orderA1.id}`, 'PUT', {
      status: 'completed',
      expectedUpdatedAt: closedOrderA1.updatedAt,
      payments: [{ method: 'cash', amount: '5.500' }],
    }),
    { params: Promise.resolve({ id: orderA1.id }) },
  )
  expect(completeRes.status).toBe(200)

  asBranchA1Manager()
  const bumpRes = await updateKitchenOrder(
    jsonRequest(`http://localhost/api/kitchen-orders/${ticketA1}`, 'PUT', {
      action: 'bump',
    }),
    { params: Promise.resolve({ id: ticketA1 }) },
  )
  expect(bumpRes.status).toBe(200)
  const bumpedBody = (await bumpRes.json()) as KitchenTicket
  expectNoPriceOrOtherBranchSentinels(JSON.stringify(bumpedBody))
  expect(bumpedBody.active).toBe(false)
  expectSanitizedModifier(bumpedBody.items[0].modifiers, modA1, 'A1 Extra Cheese')

  const departedSince = encodeURIComponent(new Date(Date.now() - 60000).toISOString())
  const departedRes = await listKitchenOrders(
    new NextRequest(`http://localhost/api/kitchen-orders?departedSince=${departedSince}`),
  )
  expect(departedRes.status).toBe(200)
  const departedBody = (await departedRes.json()) as RecoveryResponse
  expectNoPriceOrOtherBranchSentinels(JSON.stringify(departedBody))
  expect(departedBody.data.map((t) => t.id)).toEqual([ticketA1])
  expect(departedBody.data[0].active).toBe(false)
  expectSanitizedModifier(departedBody.data[0].items[0].modifiers, modA1, 'A1 Extra Cheese')
  expect(departedBody.data[0].printItems).toBeUndefined()

  const retractionsRes = await listRetractions(
    new NextRequest('http://localhost/api/kitchen-orders/retractions'),
  )
  expect(retractionsRes.status).toBe(200)
  expect(await retractionsRes.json()).toEqual([])
}, 30000)

it('preserves symmetric Tenant B isolation, zero mutation on sibling/foreign rows, and zero logError calls', async () => {
  asTenantB()

  const listRes = await listKitchenOrders(
    new NextRequest('http://localhost/api/kitchen-orders?activeOnly=true'),
  )
  expect(listRes.status).toBe(200)
  const listBody = (await listRes.json()) as KitchenTicket[]
  const serializedList = JSON.stringify(listBody)
  expect(serializedList).not.toMatch(/"price"\s*:/)
  expect(serializedList).not.toContain('"1.500"')
  expect(serializedList).not.toContain('A1 Extra Cheese')
  expect(serializedList).not.toContain('A2 Sibling Truffle')
  expect(serializedList).not.toContain('"0.250"')
  expect(serializedList).not.toContain('"0.875"')
  expect(listBody.map((t) => t.id)).toEqual([ticketB1])
  expectSanitizedModifier(listBody[0].items[0].modifiers, modB1, 'Tenant B Caviar')

  const detailRes = await getKitchenOrder(
    new NextRequest(`http://localhost/api/kitchen-orders/${ticketB1}`),
    { params: Promise.resolve({ id: ticketB1 }) },
  )
  expect(detailRes.status).toBe(200)
  const detailBody = (await detailRes.json()) as KitchenTicket
  const serializedDetail = JSON.stringify(detailBody)
  expect(serializedDetail).not.toMatch(/"price"\s*:/)
  expect(serializedDetail).not.toContain('"1.500"')
  expect(serializedDetail).not.toContain('A1 Extra Cheese')
  expect(serializedDetail).not.toContain('A2 Sibling Truffle')
  expect(serializedDetail).not.toContain('"0.250"')
  expect(serializedDetail).not.toContain('"0.875"')
  expectSanitizedModifier(detailBody.items[0].modifiers, modB1, 'Tenant B Caviar')
  expect(detailBody.printItems).toBeDefined()
  expectSanitizedModifier(detailBody.printItems![0].modifiers, modB1, 'Tenant B Caviar')

  const crossTenantRes = await getKitchenOrder(
    new NextRequest(`http://localhost/api/kitchen-orders/${ticketA1}`),
    { params: Promise.resolve({ id: ticketA1 }) },
  )
  expect(crossTenantRes.status).toBe(404)
  const crossTenantBody = await crossTenantRes.text()
  expect(crossTenantBody).not.toContain('A1 Extra Cheese')
  expect(crossTenantBody).not.toContain('"0.250"')

  expect(await snapshotBranchA2()).toEqual(beforeA2)
  expect(await snapshotTenantB()).toEqual(beforeB)
  expect(logError).not.toHaveBeenCalled()
}, 30000)
