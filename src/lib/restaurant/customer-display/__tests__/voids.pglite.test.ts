/** @jest-environment node */
/**
 * Station 021 (US5, T066, AC-045..AC-047, AC-050, AC-104) — cancellation,
 * withdrawal, invoice void and replacement evidence (PGlite).
 */
import { randomBytes, randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { seedDisplayFixture } from '@/lib/db/test-support/customer-display-fixture'
import { assertGuestBoard } from '@/lib/db/test-support/customer-display-assertions'
import { withCustomerDisplay, withTenant } from '@/lib/db/tenant-context'
import { authWithCompany } from '@/lib/auth'
import { saveDisplayPolicy } from '@/lib/restaurant/customer-display/policy'
import {
  activateDisplayPairing,
  registerCustomerDisplay,
} from '@/lib/restaurant/customer-display/pairing'
import { loadCustomerDisplayEvidence, loadSingleOrderEvidence } from '@/lib/restaurant/customer-display/evidence'
import { evaluateOrderReadiness, type Portion } from '@/lib/restaurant/customer-display/projection'
import { syncOrderReadiness } from '@/lib/restaurant/customer-display/readiness'
import { buildGuestBoardSnapshot } from '@/lib/restaurant/customer-display/snapshot'
import { updateDisplayPolicy } from '@/lib/validation/schemas/customer-display'
import { recordCashierCollection } from '@/lib/restaurant/customer-display/collection'

let pg: PGlite

jest.mock('@/lib/db/pool', () => {
  function pool() {
    const base = pgliteAsPool(pg)
    return {
      connect: async () => {
        const client = await base.connect()
        return {
          ...client,
          query: async (
            queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
            values?: unknown[],
          ) => client.query(queryOrText, values),
        }
      },
      query: async (
        queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
        values?: unknown[],
      ) => (await base.connect()).query(queryOrText, values),
    }
  }
  return { getSharedPool: pool, getTenantPool: pool, closeSharedPool: jest.fn() }
})
jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(async (session: { user: { id: string } }) => session.user.id),
  resolveUserId: jest.fn(async (session: { user: { id: string } }) => session.user.id),
}))
jest.mock('@/lib/websocket/broadcast', () => ({
  logAndBroadcast: jest.fn(),
  broadcastChange: jest.fn(),
}))
jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
  logWarning: jest.fn(),
  logInfo: jest.fn(),
}))
jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
  invalidateStorageCache: jest.fn(),
}))
jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(),
  checkRefundAnomalies: jest.fn(),
  checkDuplicateTransaction: jest.fn(),
}))
jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))
jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn() }))
jest.mock('@/lib/notifications/auto-trigger', () => ({ triggerNotification: jest.fn(async () => undefined) }))

// Model the detached audit writer separately from this fixture's single PGlite session.
jest.mock('@/lib/utils/activity-log', () => ({
  ...jest.requireActual<typeof import('@/lib/utils/activity-log')>('@/lib/utils/activity-log'),
  logActivity: jest.fn(async () => {}),
}))

import { PUT as updateRestaurantOrder } from '@/app/api/restaurant-orders/[id]/route'
import { PUT as updateOrderItem } from '@/app/api/restaurant-orders/[id]/items/[itemId]/route'
import { POST as createSale } from '@/app/api/sales/route'
import { GET as getSale, PUT as voidSale } from '@/app/api/sales/[id]/route'

jest.setTimeout(120000)

const previousEnv = {
  DATABASE_APP_ROLE: process.env.DATABASE_APP_ROLE,
  CUSTOMER_DISPLAY_KEY: process.env.CUSTOMER_DISPLAY_KEY,
}

type Fixture = Awaited<ReturnType<typeof seedDisplayFixture>>
type OrderType = 'takeaway' | 'dine_in' | 'delivery' | 'drive_through'
type SeedBatch = {
  batchNo: number
  status?: 'pending' | 'preparing' | 'ready' | 'served' | 'cancelled'
  createdAt?: string
  items: ReadonlyArray<{ lineIndex: number; submittedQuantity: number; status: Portion['status'] }>
}

let fixture: Fixture
let owner: string
let cashier: string
let displayCredential: string
let orderSequence = 0

const asUser = (tenantId: string, id: string) => ({ user: { tenantId, id } })
const syntheticKey = () => randomBytes(32).toString('base64')

function nextOrderNo(): string {
  orderSequence += 1
  return 'RO-0008' + String(orderSequence).padStart(2, '0')
}

function formatMills(mills: number): string {
  return Math.floor(mills / 1000) + '.' + String(mills % 1000).padStart(3, '0')
}

async function tenantMenuItem(tenantId: string): Promise<{ id: string; name: string }> {
  const result = await pg.query<{ id: string; name: string }>(
    `select i.id::text as id, i.name
       from items i
       join warehouse_stock ws
         on ws.tenant_id = i.tenant_id
        and ws.item_id = i.id
        and ws.warehouse_id = $2
      where i.tenant_id = $1
        and i.track_serial_numbers = false
        and ws.current_stock >= 10
      order by i.name asc, i.id asc
      limit 1`,
    [tenantId, fixture.a1.warehouseId],
  )
  const item = result.rows[0]
  if (!item) throw new Error('Missing menu item')
  return item
}

async function seedOrder(options: {
  tenantId: string
  branchId: string
  orderNo: string
  orderType?: OrderType
  status?: string
  lines: ReadonlyArray<{ quantity: number; unitPrice: string }>
  batches?: readonly SeedBatch[]
}) {
  const {
    tenantId, branchId, orderNo, orderType = 'takeaway', status = 'open',
    lines, batches = [],
  } = options
  const item = await tenantMenuItem(tenantId)
  const orderId = randomUUID()
  const subtotalMills = lines.reduce(
    (sum, line) => sum + Math.round(Number(line.unitPrice) * 1000) * line.quantity,
    0,
  )
  const total = formatMills(subtotalMills)
  let tableId: string | null = null
  if (orderType === 'dine_in') {
    tableId = randomUUID()
    await pg.query(
      `insert into restaurant_tables (id, tenant_id, name, status)
       values ($1, $2, $3, 'occupied')`,
      [tableId, tenantId, 'T-' + orderNo + '-' + tableId.slice(0, 4)],
    )
  }
  await pg.query(
    `insert into restaurant_orders
       (id, tenant_id, branch_id, table_id, order_no, order_type, status, subtotal, total, created_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [orderId, tenantId, branchId, tableId, orderNo, orderType, status, total, total, owner],
  )
  if (tableId) {
    await pg.query(
      `update restaurant_tables set current_order_id = $1 where tenant_id = $2 and id = $3`,
      [orderId, tenantId, tableId],
    )
  }
  const lineIds: string[] = []
  const lineRows: Array<{
    id: string; itemId: string; itemName: string; quantity: number; unitPrice: string; lineTotal: string
  }> = []
  for (const line of lines) {
    const lineId = randomUUID()
    lineIds.push(lineId)
    const lineTotal = formatMills(Math.round(Number(line.unitPrice) * 1000) * line.quantity)
    lineRows.push({
      id: lineId, itemId: item.id, itemName: item.name,
      quantity: line.quantity, unitPrice: line.unitPrice, lineTotal,
    })
    await pg.query(
      `insert into restaurant_order_items
         (id, tenant_id, order_id, item_id, item_name, quantity, unit_price)
       values ($1,$2,$3,$4,$5,$6,$7)`,
      [lineId, tenantId, orderId, item.id, item.name, line.quantity, line.unitPrice],
    )
  }
  const batchIds: string[] = []
  const allocationIds: string[] = []
  for (const batch of batches) {
    const batchId = randomUUID()
    const createdAt = batch.createdAt ?? new Date(Date.now() - 60_000).toISOString()
    batchIds.push(batchId)
    await pg.query(
      `insert into kitchen_orders
         (id, tenant_id, restaurant_order_id, batch_no, status, created_at, updated_at)
       values ($1,$2,$3,$4,$5,$6::timestamptz,$6::timestamptz)`,
      [batchId, tenantId, orderId, batch.batchNo, batch.status ?? 'pending', createdAt],
    )
    for (const allocation of batch.items) {
      const allocationId = randomUUID()
      allocationIds.push(allocationId)
      await pg.query(
        `insert into kitchen_order_items
           (id, tenant_id, kitchen_order_id, restaurant_order_item_id, submitted_quantity, status)
         values ($1,$2,$3,$4,$5,$6)`,
        [
          allocationId, tenantId, batchId, lineIds[allocation.lineIndex],
          allocation.submittedQuantity, allocation.status,
        ],
      )
    }
  }
  return { orderId, lineIds, lineRows, batchIds, allocationIds, subtotal: total, total, orderType }
}

async function insertSaleRow(input: {
  tenantId: string
  branchId: string
  invoiceNo: string
  subtotal: string
  total: string
  status: string
  paidAmount: string
  restaurantOrderId: string
}): Promise<string> {
  const id = randomUUID()
  await pg.query(
    `insert into sales
       (id, tenant_id, branch_id, invoice_no, subtotal, total, paid_amount, payment_method, status, is_return, restaurant_order_id)
     values ($1,$2,$3,$4,$5,$6,$7,'cash',$8,false,$9)`,
    [
      id, input.tenantId, input.branchId, input.invoiceNo, input.subtotal,
      input.total, input.paidAmount, input.status, input.restaurantOrderId,
    ],
  )
  await pg.query(
    `update restaurant_orders set sale_id = $1 where tenant_id = $2 and id = $3`,
    [id, input.tenantId, input.restaurantOrderId],
  )
  return id
}

async function issueDisplay(tenantId: string, userId: string, branchId: string): Promise<string> {
  await withTenant(asUser(tenantId, userId), db =>
    saveDisplayPolicy(db, tenantId, userId, updateDisplayPolicy.parse({
      branchId,
      enabled: true,
      orderTypes: ['takeaway', 'dine_in', 'delivery'],
      expectedRevision: 0,
    })),
  )
  const issued = await withTenant(asUser(tenantId, userId), db =>
    registerCustomerDisplay(db, tenantId, userId, {
      branchId,
      label: 'Void Board',
      expectedPolicyRevision: 1,
    }),
  )
  const activated = await activateDisplayPairing(issued.pairing)
  if (!activated) throw new Error('Display activation failed')
  return activated.credential
}

async function readBoard(credential: string, previousCursor?: string) {
  const board = await withCustomerDisplay(credential, async (db, scope) =>
    buildGuestBoardSnapshot(scope, await loadCustomerDisplayEvidence(
      db, scope.tenantId, scope.branchId, scope.orderTypes,
    ), previousCursor ?? null),
  )
  if (!board) throw new Error('Display unauthorized')
  return assertGuestBoard(board)
}

async function currentOrderVersion(orderId: string): Promise<string> {
  const result = await pg.query<{ updated_at: Date }>(
    `select updated_at AT TIME ZONE 'UTC' AS updated_at from restaurant_orders where id = $1`,
    [orderId],
  )
  const value = result.rows[0]?.updated_at
  if (!value) throw new Error('Missing order')
  return new Date(value).toISOString()
}

function jsonRequest(path: string, method: string, body: object): NextRequest {
  return new NextRequest('http://localhost/api/' + path, {
    method,
    headers: {
      'content-type': 'application/json',
      'Idempotency-Key': randomUUID(),
    },
    body: JSON.stringify(body),
  })
}

function ownerSession() {
  return {
    user: {
      id: owner,
      tenantId: fixture.a.tenantId,
      tenantSlug: 'kitchen-a',
      role: 'owner',
      mode: 'company',
      isOwner: true,
      businessType: 'restaurant',
    },
  }
}

function cashierSession() {
  return {
    user: {
      id: cashier,
      tenantId: fixture.a.tenantId,
      tenantSlug: 'kitchen-a',
      role: 'cashier',
      mode: 'company',
      isOwner: false,
      businessType: 'restaurant',
    },
  }
}

function settlementBody(
  order: Awaited<ReturnType<typeof seedOrder>>,
  expectedUpdatedAt: string,
  payments: ReadonlyArray<{ method: string; amount: string }>,
) {
  return {
    restaurantOrderId: order.orderId,
    expectedUpdatedAt,
    orderType: order.orderType,
    warehouseId: fixture.a1.warehouseId,
    posOpeningEntryId: fixture.openings[0].id,
    cartItems: order.lineRows.map(line => ({
      restaurantOrderItemId: line.id,
      itemId: line.itemId,
      name: line.itemName,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      total: line.lineTotal,
      modifiers: [],
      discount: '0.000',
      taxAmount: '0.000',
    })),
    subtotal: order.subtotal,
    total: order.total,
    discount: '0.000',
    tax: '0.000',
    tipAmount: '0.000',
    payments,
  }
}

beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  process.env.CUSTOMER_DISPLAY_KEY = syntheticKey()
  pg = await createMigratedPglite()
  fixture = await seedDisplayFixture(pg)
  owner = fixture.cashier
  cashier = fixture.roles[0].cashier
  await pg.query(
    `update restaurant_orders o
        set status = 'cancelled'
      where o.tenant_id = $1 and o.branch_id = $2
        and o.order_no = 'RO-000001'
        and not exists (select 1 from sales s where s.tenant_id = o.tenant_id and s.restaurant_order_id = o.id)`,
    [fixture.a.tenantId, fixture.a1.branchId],
  )
  displayCredential = await issueDisplay(fixture.a.tenantId, owner, fixture.a1.branchId)
})

beforeEach(() => {
  ;(authWithCompany as jest.Mock).mockReset()
  ;(authWithCompany as jest.Mock).mockResolvedValue(ownerSession())
})

afterAll(async () => {
  if (previousEnv.DATABASE_APP_ROLE === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = previousEnv.DATABASE_APP_ROLE
  if (previousEnv.CUSTOMER_DISPLAY_KEY === undefined) delete process.env.CUSTOMER_DISPLAY_KEY
  else process.env.CUSTOMER_DISPLAY_KEY = previousEnv.CUSTOMER_DISPLAY_KEY
  await pg?.close()
})

describe('restaurant customer display cancellation, void and replacement (T066)', () => {
  it('AC-045: cancelling a submitted unpaid KWD 4.500 order removes the number immediately and keeps retraction staff-only', async () => {
    const tenantId = fixture.a.tenantId
    const branchId = fixture.a1.branchId
    const orderNo = nextOrderNo()
    const order = await seedOrder({
      tenantId, branchId, orderNo, orderType: 'takeaway', status: 'open',
      lines: [{ quantity: 1, unitPrice: '4.500' }],
      batches: [{
        batchNo: 1, status: 'preparing',
        items: [{ lineIndex: 0, submittedQuantity: 1, status: 'preparing' }],
      }],
    })
    const before = await readBoard(displayCredential)
    expect(before.preparing.includes(orderNo)).toBe(true)

    const response = await updateRestaurantOrder(
      jsonRequest('restaurant-orders/' + order.orderId, 'PUT', {
        status: 'cancelled',
        cancellationReason: 'Customer request',
        expectedUpdatedAt: await currentOrderVersion(order.orderId),
      }),
      { params: Promise.resolve({ id: order.orderId }) },
    )
    expect(response.status).toBe(200)

    const stored = await pg.query<{ status: string; cancellation_reason: string | null }>(
      `select status::text as status, cancellation_reason
         from restaurant_orders where tenant_id = $1 and id = $2`,
      [tenantId, order.orderId],
    )
    expect(stored.rows[0]?.status).toBe('cancelled')
    expect(stored.rows[0]?.cancellation_reason).toBe('Customer request')

    const after = await readBoard(displayCredential)
    expect(after.preparing.includes(orderNo)).toBe(false)
    expect(after.ready.includes(orderNo)).toBe(false)
    const raw = JSON.stringify(after)
    expect(raw.includes('Customer request')).toBe(false)

    const voids = await pg.query<{ count: number }>(
      `select count(*)::int as count from restaurant_order_item_voids
        where tenant_id = $1 and restaurant_order_id = $2`,
      [tenantId, order.orderId],
    )
    expect(Number(voids.rows[0]?.count)).toBeGreaterThan(0)
    const tickets = await pg.query<{ count: number }>(
      `select count(*)::int as count from kitchen_orders
        where tenant_id = $1 and restaurant_order_id = $2`,
      [tenantId, order.orderId],
    )
    expect(Number(tickets.rows[0]?.count)).toBeGreaterThan(0)

    const evaluated = await withTenant(asUser(tenantId, owner), async db => {
      const loaded = await loadSingleOrderEvidence(db, tenantId, branchId, order.orderId)
      return loaded ? evaluateOrderReadiness(loaded.order).state : 'missing'
    })
    expect(evaluated).toBe('inactive')
  })

  it('AC-046: a cashier without permission to withdraw the final submitted line gets 403 INSUFFICIENT_PERMISSIONS and leaves the board unchanged', async () => {
    const tenantId = fixture.a.tenantId
    const branchId = fixture.a1.branchId
    const orderNo = nextOrderNo()
    const order = await seedOrder({
      tenantId, branchId, orderNo, orderType: 'takeaway', status: 'open',
      lines: [{ quantity: 1, unitPrice: '3.250' }],
      batches: [{
        batchNo: 1, status: 'pending',
        items: [{ lineIndex: 0, submittedQuantity: 1, status: 'pending' }],
      }],
    })
    const beforeBoard = await readBoard(displayCredential)
    expect(beforeBoard.preparing.includes(orderNo)).toBe(true)
    ;(authWithCompany as jest.Mock).mockResolvedValue(cashierSession())

    const response = await updateOrderItem(
      jsonRequest('restaurant-orders/' + order.orderId + '/items/' + order.lineIds[0], 'PUT', {
        expectedUpdatedAt: await currentOrderVersion(order.orderId),
        quantity: 0,
        cancellationReason: 'Wrong order',
      }),
      { params: Promise.resolve({ id: order.orderId, itemId: order.lineIds[0] }) },
    )
    expect(response.status).toBe(403)
    const body = await response.json() as { code?: string }
    expect(body.code).toBe('INSUFFICIENT_PERMISSIONS')

    const line = await pg.query<{ quantity: number }>(
      `select quantity from restaurant_order_items where tenant_id = $1 and id = $2`,
      [tenantId, order.lineIds[0]],
    )
    expect(Number(line.rows[0]?.quantity)).toBe(1)
    const voids = await pg.query<{ count: number }>(
      `select count(*)::int as count from restaurant_order_item_voids
        where tenant_id = $1 and restaurant_order_id = $2`,
      [tenantId, order.orderId],
    )
    expect(Number(voids.rows[0]?.count)).toBe(0)

    const afterBoard = await readBoard(displayCredential)
    expect(afterBoard.preparing).toEqual(beforeBoard.preparing)
    expect(afterBoard.ready).toEqual(beforeBoard.ready)
    expect(afterBoard.announcements).toEqual(beforeBoard.announcements)
  })

  it('AC-047: voiding a paid KWD 7.500 takeaway hides it, reopening alone cannot restore it and a valid replacement invoice restores eligible work', async () => {
    const tenantId = fixture.a.tenantId
    const branchId = fixture.a1.branchId
    const orderNo = nextOrderNo()
    const order = await seedOrder({
      tenantId, branchId, orderNo, orderType: 'takeaway', status: 'closed',
      lines: [{ quantity: 1, unitPrice: '7.500' }],
      batches: [{
        batchNo: 1, status: 'preparing',
        items: [{ lineIndex: 0, submittedQuantity: 1, status: 'preparing' }],
      }],
    })
    const settled = await createSale(jsonRequest('sales', 'POST', settlementBody(
      order,
      await currentOrderVersion(order.orderId),
      [{ method: 'cash', amount: '7.500' }],
    )))
    expect(settled.status).toBe(200)
    const invoice = await settled.json() as { id: string }
    const completed = await updateRestaurantOrder(
      jsonRequest('restaurant-orders/' + order.orderId, 'PUT', {
        status: 'completed',
        skipSaleCreation: true,
        saleId: invoice.id,
        expectedUpdatedAt: await currentOrderVersion(order.orderId),
      }),
      { params: Promise.resolve({ id: order.orderId }) },
    )
    expect(completed.status).toBe(200)
    const before = await readBoard(displayCredential)
    expect(before.preparing.includes(orderNo)).toBe(true)

    const voided = await voidSale(
      jsonRequest('sales/' + invoice.id, 'PUT', { voidReason: 'Customer returned the order' }),
      { params: Promise.resolve({ id: invoice.id }) },
    )
    expect(voided.status).toBe(200)

    const reopened = await pg.query<{
      status: string; sale_id: string | null; sale_status: string
    }>(
      `select o.status::text as status, o.sale_id::text as sale_id, s.status::text as sale_status
         from restaurant_orders o
         join sales s on s.tenant_id = o.tenant_id and s.id = $2
        where o.tenant_id = $1 and o.id = $3`,
      [tenantId, invoice.id, order.orderId],
    )
    expect(reopened.rows[0]).toEqual({ status: 'closed', sale_id: null, sale_status: 'void' })

    const hidden = await readBoard(displayCredential)
    expect(hidden.preparing.includes(orderNo)).toBe(false)
    expect(hidden.ready.includes(orderNo)).toBe(false)
    const blocked = await withTenant(asUser(tenantId, owner), async db => {
      const loaded = await loadSingleOrderEvidence(db, tenantId, branchId, order.orderId)
      if (!loaded) throw new Error('Missing evidence')
      return {
        commercial: loaded.order.commercial,
        evaluation: evaluateOrderReadiness(loaded.order).state,
      }
    })
    expect(blocked.commercial).toBe('blocked')
    expect(blocked.evaluation).toBe('inactive')
    const readiness = await pg.query<{ ready_since: string | null; preparation_revision: string }>(
      `select ready_since::text as ready_since, preparation_revision::text as preparation_revision
         from restaurant_customer_display_readiness
        where tenant_id = $1 and branch_id = $2 and order_id = $3`,
      [tenantId, branchId, order.orderId],
    )
    expect(readiness.rows[0]?.ready_since).toBeNull()
    expect(Number(readiness.rows[0]?.preparation_revision)).toBeGreaterThanOrEqual(1)

    // Reopening the order alone (while the voided invoice remains linked by order id)
    // cannot restore the number.
    await pg.query(
      `update restaurant_orders set status = 'open' where tenant_id = $1 and id = $2`,
      [tenantId, order.orderId],
    )
    await withTenant(asUser(tenantId, owner), db =>
      syncOrderReadiness(db, tenantId, branchId, order.orderId),
    )
    const stillHidden = await readBoard(displayCredential)
    expect(stillHidden.preparing.includes(orderNo)).toBe(false)
    expect(stillHidden.ready.includes(orderNo)).toBe(false)
    const stillBlocked = await withTenant(asUser(tenantId, owner), async db => {
      const loaded = await loadSingleOrderEvidence(db, tenantId, branchId, order.orderId)
      return loaded ? evaluateOrderReadiness(loaded.order).state : 'missing'
    })
    expect(stillBlocked).toBe('inactive')

    // Issuing a valid replacement invoice restores only the remaining eligible work.
    const replacement = await createSale(jsonRequest('sales', 'POST', settlementBody(
      order,
      await currentOrderVersion(order.orderId),
      [{ method: 'cash', amount: '7.500' }],
    )))
    expect(replacement.status).toBe(200)
    const replacementInvoice = await replacement.json() as { id: string }
    expect(replacementInvoice.id === invoice.id).toBe(false)
    const stored = await pg.query<{ sale_id: string | null }>(
      `select sale_id::text as sale_id from restaurant_orders where tenant_id = $1 and id = $2`,
      [tenantId, order.orderId],
    )
    expect(stored.rows[0]?.sale_id).toBe(replacementInvoice.id)
    const restored = await readBoard(displayCredential)
    expect(restored.preparing.filter(number => number === orderNo).length).toBe(1)
    expect(restored.ready.includes(orderNo)).toBe(false)
  })

  it('AC-050: reading a receipt or repeated snapshot polls never resurrects a collected or cancelled order number', async () => {
    const tenantId = fixture.a.tenantId
    const branchId = fixture.a1.branchId

    // Collected order with a live paid invoice.
    const collectedNo = nextOrderNo()
    const collectedOrder = await seedOrder({
      tenantId, branchId, orderNo: collectedNo, orderType: 'takeaway', status: 'closed',
      lines: [{ quantity: 1, unitPrice: '2.750' }],
      batches: [{
        batchNo: 1, status: 'ready',
        items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }],
      }],
    })
    const invoiceId = await insertSaleRow({
      tenantId, branchId, invoiceNo: 'INV-CD-COLLECT-0001',
      subtotal: '2.750', total: '2.750', status: 'completed', paidAmount: '2.750',
      restaurantOrderId: collectedOrder.orderId,
    })
    await withTenant(asUser(tenantId, owner), db =>
      syncOrderReadiness(db, tenantId, branchId, collectedOrder.orderId),
    )
    const readiness = await pg.query<{ preparation_revision: string }>(
      `select preparation_revision::text as preparation_revision
         from restaurant_customer_display_readiness
        where tenant_id = $1 and branch_id = $2 and order_id = $3`,
      [tenantId, branchId, collectedOrder.orderId],
    )
    const preparationRevision = readiness.rows[0]?.preparation_revision
    if (!preparationRevision) throw new Error('Missing readiness')
    await withTenant(asUser(tenantId, owner), db =>
      recordCashierCollection(db, {
        tenantId,
        branchId,
        orderId: collectedOrder.orderId,
        actorUserId: owner,
        expectedPreparationRevision: preparationRevision,
        paymentChecked: true,
      }),
    )

    // Cancelled order without an invoice.
    const cancelledNo = nextOrderNo()
    const cancelledOrder = await seedOrder({
      tenantId, branchId, orderNo: cancelledNo, orderType: 'takeaway', status: 'open',
      lines: [{ quantity: 1, unitPrice: '1.500' }],
      batches: [{
        batchNo: 1, status: 'preparing',
        items: [{ lineIndex: 0, submittedQuantity: 1, status: 'preparing' }],
      }],
    })
    const cancelled = await updateRestaurantOrder(
      jsonRequest('restaurant-orders/' + cancelledOrder.orderId, 'PUT', {
        status: 'cancelled',
        cancellationReason: 'Customer request',
        expectedUpdatedAt: await currentOrderVersion(cancelledOrder.orderId),
      }),
      { params: Promise.resolve({ id: cancelledOrder.orderId }) },
    )
    expect(cancelled.status).toBe(200)

    for (const number of [collectedNo, cancelledNo]) {
      const board = await readBoard(displayCredential)
      expect(board.preparing.includes(number)).toBe(false)
      expect(board.ready.includes(number)).toBe(false)
    }

    // Rendering the receipt of the collected invoice must not publish its number.
    const receipt = await getSale(
      new NextRequest('http://localhost/api/sales/' + invoiceId),
      { params: Promise.resolve({ id: invoiceId }) },
    )
    expect(receipt.status).toBe(200)
    const receiptBody = await receipt.json() as { id?: string }
    expect(receiptBody.id).toBe(invoiceId)
    expect(JSON.stringify(receiptBody).includes(collectedNo)).toBe(false)

    let cursor: string | undefined
    for (let poll = 0; poll < 4; poll += 1) {
      const board = await readBoard(displayCredential, cursor)
      expect(board.preparing.includes(collectedNo)).toBe(false)
      expect(board.ready.includes(collectedNo)).toBe(false)
      expect(board.preparing.includes(cancelledNo)).toBe(false)
      expect(board.ready.includes(cancelledNo)).toBe(false)
      cursor = board.cursor
    }
  })

  it('AC-104: a stale expectedUpdatedAt returns 409 CONFLICT and the failed write cannot advance preparation or remove the entry', async () => {
    const tenantId = fixture.a.tenantId
    const branchId = fixture.a1.branchId
    const orderNo = nextOrderNo()
    const order = await seedOrder({
      tenantId, branchId, orderNo, orderType: 'takeaway', status: 'open',
      lines: [{ quantity: 1, unitPrice: '4.000' }],
      batches: [{
        batchNo: 1, status: 'pending',
        items: [{ lineIndex: 0, submittedQuantity: 1, status: 'pending' }],
      }],
    })
    const fresh = await currentOrderVersion(order.orderId)
    const stale = new Date(Date.parse(fresh) - 5_000).toISOString()
    const beforeBoard = await readBoard(displayCredential)
    expect(beforeBoard.preparing.includes(orderNo)).toBe(true)
    const beforeOrder = await pg.query(
      `select status::text, updated_at::text, cancellation_reason, cancelled_at::text
         from restaurant_orders where tenant_id = $1 and id = $2`,
      [tenantId, order.orderId],
    )
    const beforeKitchen = await pg.query(
      `select id::text, batch_no, status::text, left_screen_at::text, updated_at::text
         from kitchen_orders where tenant_id = $1 and restaurant_order_id = $2 order by id`,
      [tenantId, order.orderId],
    )
    const beforeAllocations = await pg.query(
      `select id::text, status::text, submitted_quantity
         from kitchen_order_items where tenant_id = $1
           and kitchen_order_id in (select id from kitchen_orders where tenant_id = $1 and restaurant_order_id = $2)
         order by id`,
      [tenantId, order.orderId],
    )

    const response = await updateRestaurantOrder(
      jsonRequest('restaurant-orders/' + order.orderId, 'PUT', {
        status: 'cancelled',
        cancellationReason: 'Customer request',
        expectedUpdatedAt: stale,
      }),
      { params: Promise.resolve({ id: order.orderId }) },
    )
    expect(response.status).toBe(409)
    const body = await response.json() as { code?: string }
    expect(body.code).toBe('CONFLICT')

    expect((await pg.query(
      `select status::text, updated_at::text, cancellation_reason, cancelled_at::text
         from restaurant_orders where tenant_id = $1 and id = $2`,
      [tenantId, order.orderId],
    )).rows).toEqual(beforeOrder.rows)
    expect((await pg.query(
      `select id::text, batch_no, status::text, left_screen_at::text, updated_at::text
         from kitchen_orders where tenant_id = $1 and restaurant_order_id = $2 order by id`,
      [tenantId, order.orderId],
    )).rows).toEqual(beforeKitchen.rows)
    expect((await pg.query(
      `select id::text, status::text, submitted_quantity
         from kitchen_order_items where tenant_id = $1
           and kitchen_order_id in (select id from kitchen_orders where tenant_id = $1 and restaurant_order_id = $2)
         order by id`,
      [tenantId, order.orderId],
    )).rows).toEqual(beforeAllocations.rows)
    const voids = await pg.query<{ count: number }>(
      `select count(*)::int as count from restaurant_order_item_voids
        where tenant_id = $1 and restaurant_order_id = $2`,
      [tenantId, order.orderId],
    )
    expect(Number(voids.rows[0]?.count)).toBe(0)

    const afterBoard = await readBoard(displayCredential)
    expect(afterBoard.preparing).toEqual(beforeBoard.preparing)
    expect(afterBoard.ready).toEqual(beforeBoard.ready)
    expect(afterBoard.announcements).toEqual(beforeBoard.announcements)
  })
})
