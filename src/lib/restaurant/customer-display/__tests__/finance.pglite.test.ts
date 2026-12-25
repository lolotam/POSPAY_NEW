/** @jest-environment node */
/**
 * Station 021 (US5, T065, AC-040..AC-044, AC-052, AC-101) — financial lifecycle
 * evidence on the guest customer display (PGlite).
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
import { buildGuestBoardSnapshot } from '@/lib/restaurant/customer-display/snapshot'
import { updateDisplayPolicy } from '@/lib/validation/schemas/customer-display'
import { logAndBroadcast } from '@/lib/websocket/broadcast'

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

import { PUT as updateRestaurantOrder } from '@/app/api/restaurant-orders/[id]/route'
import { POST as createSale } from '@/app/api/sales/route'

jest.setTimeout(120000)

const previousEnv = {
  DATABASE_APP_ROLE: process.env.DATABASE_APP_ROLE,
  CUSTOMER_DISPLAY_KEY: process.env.CUSTOMER_DISPLAY_KEY,
}

type Fixture = Awaited<ReturnType<typeof seedDisplayFixture>>
type OrderType = 'takeaway' | 'dine_in' | 'delivery' | 'drive_through'
type SeedLine = { quantity: number; unitPrice: string }
type SeedBatch = {
  batchNo: number
  status?: 'pending' | 'preparing' | 'ready' | 'served' | 'cancelled'
  createdAt?: string
  items: ReadonlyArray<{
    lineIndex: number
    submittedQuantity: number
    status: Portion['status']
  }>
}

let fixture: Fixture
let owner: string
let displayCredential: string
let orderSequence = 0

const asUser = (tenantId: string, id: string) => ({ user: { tenantId, id } })
const syntheticKey = () => randomBytes(32).toString('base64')

function nextOrderNo(): string {
  orderSequence += 1
  return 'RO-0007' + String(orderSequence).padStart(2, '0')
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
  lines: readonly SeedLine[]
  batches?: readonly SeedBatch[]
  subtotal?: string
  total?: string
  discountAmount?: string
  discountType?: string | null
  discountValue?: string | null
  taxAmount?: string
  tipAmount?: string
  deliveryFee?: string
}) {
  const {
    tenantId, branchId, orderNo, orderType = 'takeaway', status = 'closed',
    lines, batches = [], subtotal, total, discountAmount = '0.000',
    discountType = null, discountValue = null, taxAmount = '0.000',
    tipAmount = '0.000',
  } = options
  const item = await tenantMenuItem(tenantId)
  const orderId = randomUUID()
  const deliveryFee = orderType === 'delivery' ? (options.deliveryFee ?? '0.500') : '0.000'
  const computedSubtotalMills = subtotal === undefined
    ? lines.reduce((sum, line) => sum + Math.round(Number(line.unitPrice) * 1000) * line.quantity, 0)
    : null
  const subtotalText = subtotal ?? (
    Math.floor((computedSubtotalMills ?? 0) / 1000) + '.' +
    String((computedSubtotalMills ?? 0) % 1000).padStart(3, '0')
  )
  const totalText = total ?? subtotalText
  const deliveryState = orderType === 'delivery' ? 'manual' : 'unclassified'
  const decisionRevision = orderType === 'delivery' ? 1 : 0
  const acceptedAt = orderType === 'delivery' ? new Date() : null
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
       (id, tenant_id, branch_id, table_id, order_no, order_type, status,
        subtotal, total, discount_amount, discount_type, discount_value,
        tax_amount, tip_amount, delivery_fee, created_by,
        delivery_policy_state, delivery_decision_revision, delivery_accepted_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
    [
      orderId, tenantId, branchId, tableId, orderNo, orderType, status,
      subtotalText, totalText, discountAmount, discountType, discountValue,
      taxAmount, tipAmount, deliveryFee, owner,
      deliveryState, decisionRevision, acceptedAt,
    ],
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
    const lineTotalMills = Math.round(Number(line.unitPrice) * 1000) * line.quantity
    const lineTotal = Math.floor(lineTotalMills / 1000) + '.' +
      String(lineTotalMills % 1000).padStart(3, '0')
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
      [batchId, tenantId, orderId, batch.batchNo, batch.status ?? 'preparing', createdAt],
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
  return {
    orderId, lineIds, lineRows, batchIds, allocationIds,
    subtotal: subtotalText, total: totalText, orderType,
  }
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
  discountAmount?: string
  taxAmount?: string
  tipAmount?: string
  cashTendered?: string | null
  changeAmount?: string | null
}): Promise<string> {
  const id = randomUUID()
  await pg.query(
    `insert into sales
       (id, tenant_id, branch_id, invoice_no, subtotal, discount_amount, tax_amount, tip_amount,
        total, paid_amount, payment_method, status, is_return, restaurant_order_id,
        cash_tendered, change_amount)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'cash',$11,false,$12,$13,$14)`,
    [
      id, input.tenantId, input.branchId, input.invoiceNo, input.subtotal,
      input.discountAmount ?? '0.000', input.taxAmount ?? '0.000', input.tipAmount ?? '0.000',
      input.total, input.paidAmount, input.status, input.restaurantOrderId,
      input.cashTendered ?? null, input.changeAmount ?? null,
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
      label: 'Finance Board',
      expectedPolicyRevision: 1,
    }),
  )
  const activated = await activateDisplayPairing(issued.pairing)
  if (!activated) throw new Error('Display activation failed')
  return activated.credential
}

async function readBoard(credential: string) {
  const board = await withCustomerDisplay(credential, async (db, scope) =>
    buildGuestBoardSnapshot(scope, await loadCustomerDisplayEvidence(
      db, scope.tenantId, scope.branchId, scope.orderTypes,
    )),
  )
  if (!board) throw new Error('Display unauthorized')
  return assertGuestBoard(board)
}

function rawString(board: { preparing: string[]; ready: string[]; announcements: string[]; cursor: string }) {
  return JSON.stringify(board)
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
  // The display fixture seeds a legacy pending order on A1; cancel it so each
  // financial scenario starts from a clean branch board.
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
  const session = {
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
  ;(authWithCompany as jest.Mock).mockReset()
  ;(authWithCompany as jest.Mock).mockResolvedValue(session)
  ;(logAndBroadcast as jest.Mock).mockReset()
})

afterAll(async () => {
  if (previousEnv.DATABASE_APP_ROLE === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = previousEnv.DATABASE_APP_ROLE
  if (previousEnv.CUSTOMER_DISPLAY_KEY === undefined) delete process.env.CUSTOMER_DISPLAY_KEY
  else process.env.CUSTOMER_DISPLAY_KEY = previousEnv.CUSTOMER_DISPLAY_KEY
  await pg?.close()
})

describe('restaurant customer display financial lifecycle (T065)', () => {
  it('AC-040: an unpaid KWD 5.000 takeaway reaches Ready with no paid indicator while KWD 5.000 stays outstanding', async () => {
    const tenantId = fixture.a.tenantId
    const branchId = fixture.a1.branchId
    const orderNo = nextOrderNo()
    const order = await seedOrder({
      tenantId, branchId, orderNo, orderType: 'takeaway', status: 'open',
      lines: [{ quantity: 1, unitPrice: '5.000' }],
      batches: [{ batchNo: 1, status: 'ready', items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }] }],
      taxAmount: '0.000', tipAmount: '0.000',
    })

    const board = await readBoard(displayCredential)
    expect(board.ready.filter(number => number === orderNo).length).toBe(1)
    expect(board.preparing.includes(orderNo)).toBe(false)

    const visible = JSON.stringify({
      preparing: board.preparing, ready: board.ready, announcements: board.announcements,
    })
    for (const indicator of ['paid', 'payment', 'tender', 'outstanding', 'subtotal', 'total', 'tax', 'discount', 'tip']) {
      expect(visible.toLowerCase().includes(indicator)).toBe(false)
    }
    expect(visible.includes(order.total)).toBe(false)
    expect(rawString(board).includes(order.total)).toBe(false)

    const row = await pg.query<{ total: string; sale_id: string | null }>(
      `select total::text as total, sale_id::text as sale_id from restaurant_orders where tenant_id = $1 and id = $2`,
      [tenantId, order.orderId],
    )
    expect(row.rows[0]?.total).toBe('5.000')
    expect(row.rows[0]?.sale_id).toBeNull()
    const sales = await pg.query<{ count: number }>(
      `select count(*)::int as count from sales where tenant_id = $1 and restaurant_order_id = $2`,
      [tenantId, order.orderId],
    )
    expect(Number(sales.rows[0]?.count)).toBe(0)
  })

  it('AC-041: KWD 5.000 Preparing settled with KWD 10.000 cash gives KWD 5.000 change and stays Preparing while completed', async () => {
    const tenantId = fixture.a.tenantId
    const branchId = fixture.a1.branchId
    const orderNo = nextOrderNo()
    const order = await seedOrder({
      tenantId, branchId, orderNo, orderType: 'takeaway', status: 'closed',
      lines: [{ quantity: 1, unitPrice: '5.000' }],
      batches: [{
        batchNo: 1, status: 'preparing',
        items: [{ lineIndex: 0, submittedQuantity: 1, status: 'preparing' }],
      }],
    })
    const settlement = settlementBody(order, await currentOrderVersion(order.orderId), [
      { method: 'cash', amount: '10.000' },
    ])
    const response = await createSale(jsonRequest('sales', 'POST', settlement))
    expect(response.status).toBe(200)
    const invoice = await response.json() as { id: string; total: string; status: string }
    expect(invoice.id).toBeTruthy()

    const sale = await pg.query<{
      total: string; paid_amount: string; cash_tendered: string; change_amount: string; status: string
    }>(
      `select total::text as total, paid_amount::text as paid_amount,
              cash_tendered::text as cash_tendered, change_amount::text as change_amount, status::text as status
         from sales where tenant_id = $1 and id = $2`,
      [tenantId, invoice.id],
    )
    expect(sale.rows[0]?.total).toBe('5.000')
    expect(sale.rows[0]?.paid_amount).toBe('5.000')
    expect(sale.rows[0]?.cash_tendered).toBe('10.000')
    expect(sale.rows[0]?.change_amount).toBe('5.000')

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

    const stored = await pg.query<{ status: string; sale_id: string | null }>(
      `select status::text as status, sale_id::text as sale_id from restaurant_orders where tenant_id = $1 and id = $2`,
      [tenantId, order.orderId],
    )
    expect(stored.rows[0]?.status).toBe('completed')
    expect(stored.rows[0]?.sale_id).toBe(invoice.id)

    const board = await readBoard(displayCredential)
    expect(board.preparing.filter(number => number === orderNo).length).toBe(1)
    expect(board.ready.includes(orderNo)).toBe(false)
  })

  it('AC-042: settlement of a takeaway with unsent portions auto-submits kitchen work once and shows one number', async () => {
    const tenantId = fixture.a.tenantId
    const branchId = fixture.a1.branchId
    const orderNo = nextOrderNo()
    const order = await seedOrder({
      tenantId, branchId, orderNo, orderType: 'takeaway', status: 'closed',
      lines: [{ quantity: 2, unitPrice: '2.500' }],
      batches: [{
        batchNo: 1, status: 'preparing',
        items: [{ lineIndex: 0, submittedQuantity: 1, status: 'preparing' }],
      }],
    })
    const response = await createSale(jsonRequest('sales', 'POST', settlementBody(
      order,
      await currentOrderVersion(order.orderId),
      [{ method: 'cash', amount: '5.000' }],
    )))
    expect(response.status).toBe(200)

    const batches = await pg.query<{ id: string; batch_no: number; left_screen_at: string | null }>(
      `select id::text as id, batch_no, left_screen_at::text as left_screen_at
         from kitchen_orders where tenant_id = $1 and restaurant_order_id = $2 order by batch_no`,
      [tenantId, order.orderId],
    )
    expect(batches.rows.length).toBe(2)
    expect(batches.rows[0]?.batch_no).toBe(1)
    expect(batches.rows[1]?.batch_no).toBe(2)
    const automatic = await pg.query<{ total: number; count: number }>(
      `select coalesce(sum(submitted_quantity),0)::int as total, count(*)::int as count
         from kitchen_order_items where tenant_id = $1 and kitchen_order_id = $2`,
      [tenantId, batches.rows[1]?.id],
    )
    expect(Number(automatic.rows[0]?.count)).toBe(1)
    expect(Number(automatic.rows[0]?.total)).toBe(1)
    const submittedTotal = await pg.query<{ total: number }>(
      `select coalesce(sum(koi.submitted_quantity),0)::int as total
         from kitchen_order_items koi
         join kitchen_orders ko on ko.tenant_id = koi.tenant_id and ko.id = koi.kitchen_order_id
        where koi.tenant_id = $1 and ko.restaurant_order_id = $2`,
      [tenantId, order.orderId],
    )
    expect(Number(submittedTotal.rows[0]?.total)).toBe(2)

    const board = await readBoard(displayCredential)
    expect(board.preparing.filter(number => number === orderNo).length).toBe(1)
    expect(board.ready.includes(orderNo)).toBe(false)
  })

  it('AC-043: settlement requiring automatic submission rolls back when publication fails and leaves earlier work untouched', async () => {
    const tenantId = fixture.a.tenantId
    const branchId = fixture.a1.branchId
    const orderNo = nextOrderNo()
    const order = await seedOrder({
      tenantId, branchId, orderNo, orderType: 'takeaway', status: 'closed',
      lines: [{ quantity: 2, unitPrice: '2.500' }],
      batches: [{
        batchNo: 1, status: 'preparing',
        items: [{ lineIndex: 0, submittedQuantity: 1, status: 'preparing' }],
      }],
    })
    const beforeBoard = await readBoard(displayCredential)
    const beforeBatches = await pg.query(
      `select id::text, batch_no, status::text, to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as created_at
         from kitchen_orders where tenant_id = $1 and restaurant_order_id = $2 order by id`,
      [tenantId, order.orderId],
    )
    const beforeAllocations = await pg.query(
      `select id::text, kitchen_order_id::text, submitted_quantity, status::text
         from kitchen_order_items where tenant_id = $1
           and kitchen_order_id in (select id from kitchen_orders where tenant_id = $1 and restaurant_order_id = $2)
         order by id`,
      [tenantId, order.orderId],
    )
    const beforeOrder = await pg.query(
      `select status::text, sale_id::text, total::text, updated_at::text
         from restaurant_orders where tenant_id = $1 and id = $2`,
      [tenantId, order.orderId],
    )
    const beforeReadiness = await pg.query(
      `select preparation_revision::text, ready_cycle::text, ready_since::text, coverage_digest
         from restaurant_customer_display_readiness where tenant_id = $1 and branch_id = $2 and order_id = $3`,
      [tenantId, branchId, order.orderId],
    )

    ;(logAndBroadcast as jest.Mock).mockImplementationOnce(() => {
      throw new Error('simulated publication failure')
    })
    const response = await createSale(jsonRequest('sales', 'POST', settlementBody(
      order,
      await currentOrderVersion(order.orderId),
      [{ method: 'cash', amount: '5.000' }],
    )))
    expect(response.status).not.toBe(200)
    expect((logAndBroadcast as jest.Mock).mock.calls.length).toBeGreaterThanOrEqual(1)

    const sales = await pg.query<{ count: number }>(
      `select count(*)::int as count from sales where tenant_id = $1 and restaurant_order_id = $2`,
      [tenantId, order.orderId],
    )
    expect(Number(sales.rows[0]?.count)).toBe(0)
    expect((await pg.query(
      `select id::text, batch_no, status::text, to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as created_at
         from kitchen_orders where tenant_id = $1 and restaurant_order_id = $2 order by id`,
      [tenantId, order.orderId],
    )).rows).toEqual(beforeBatches.rows)
    expect((await pg.query(
      `select id::text, kitchen_order_id::text, submitted_quantity, status::text
         from kitchen_order_items where tenant_id = $1
           and kitchen_order_id in (select id from kitchen_orders where tenant_id = $1 and restaurant_order_id = $2)
         order by id`,
      [tenantId, order.orderId],
    )).rows).toEqual(beforeAllocations.rows)
    expect((await pg.query(
      `select status::text, sale_id::text, total::text, updated_at::text
         from restaurant_orders where tenant_id = $1 and id = $2`,
      [tenantId, order.orderId],
    )).rows).toEqual(beforeOrder.rows)
    expect((await pg.query(
      `select preparation_revision::text, ready_cycle::text, ready_since::text, coverage_digest
         from restaurant_customer_display_readiness where tenant_id = $1 and branch_id = $2 and order_id = $3`,
      [tenantId, branchId, order.orderId],
    )).rows).toEqual(beforeReadiness.rows)

    const afterBoard = await readBoard(displayCredential)
    expect(afterBoard.preparing).toEqual(beforeBoard.preparing)
    expect(afterBoard.ready).toEqual(beforeBoard.ready)
    expect(afterBoard.announcements).toEqual(beforeBoard.announcements)
  })

  it('AC-044: a partially settled KWD 6.000 order reaches Ready while KWD 2.000 outstanding and tender details stay private', async () => {
    const tenantId = fixture.a.tenantId
    const branchId = fixture.a1.branchId
    const orderNo = nextOrderNo()
    const order = await seedOrder({
      tenantId, branchId, orderNo, orderType: 'takeaway', status: 'closed',
      lines: [{ quantity: 1, unitPrice: '6.000' }],
      subtotal: '6.000', total: '6.000',
      batches: [{ batchNo: 1, status: 'ready', items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }] }],
    })
    const saleId = await insertSaleRow({
      tenantId, branchId, invoiceNo: 'INV-CD-PARTIAL-' + orderNo, subtotal: '6.000', total: '6.000',
      status: 'partial', paidAmount: '4.000', restaurantOrderId: order.orderId,
    })
    await pg.query(
      `insert into payments
         (tenant_id, branch_id, sale_id, pos_opening_entry_id, amount, applied_amount, method, received_by)
       values ($1,$2,$3,$4,'4.000','4.000','cash',$5)`,
      [tenantId, branchId, saleId, fixture.openings[0].id, owner],
    )
    const outstanding = await pg.query<{ outstanding: string }>(
      `select (total - paid_amount)::numeric(14,3)::text as outstanding
         from sales where tenant_id = $1 and id = $2`,
      [tenantId, saleId],
    )
    expect(outstanding.rows[0]?.outstanding).toBe('2.000')

    const board = await readBoard(displayCredential)
    expect(board.ready.filter(number => number === orderNo).length).toBe(1)
    expect(board.preparing.includes(orderNo)).toBe(false)
    const visible = JSON.stringify({
      preparing: board.preparing, ready: board.ready, announcements: board.announcements,
    })
    for (const forbidden of [
      '2.000', '4.000', '6.000', 'cash', 'partial', 'payment', 'tender',
      'outstanding', 'paid', 'total', 'subtotal', 'discount', 'tax', 'tip',
    ]) {
      expect(visible.toLowerCase().includes(forbidden)).toBe(false)
    }
    expect(rawString(board).includes(saleId)).toBe(false)
    expect(Buffer.from(board.cursor, 'base64url').toString('utf8').includes(saleId)).toBe(false)
  })

  it('AC-052: a 100%-discounted KWD 2.000 to KWD 0.000 order appears on Ready without a minimum-amount gate', async () => {
    const tenantId = fixture.a.tenantId
    const branchId = fixture.a1.branchId
    const orderNo = nextOrderNo()
    const order = await seedOrder({
      tenantId, branchId, orderNo, orderType: 'takeaway', status: 'closed',
      lines: [{ quantity: 1, unitPrice: '2.000' }],
      subtotal: '2.000', total: '0.000', discountAmount: '2.000',
      discountType: 'fixed', discountValue: '2.000',
      batches: [{ batchNo: 1, status: 'ready', items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }] }],
    })
    await insertSaleRow({
      tenantId, branchId, invoiceNo: 'INV-CD-ZERO-' + orderNo, subtotal: '2.000', total: '0.000',
      status: 'completed', paidAmount: '0.000', restaurantOrderId: order.orderId,
      discountAmount: '2.000',
    })
    const stored = await pg.query<{ total: string; discount_amount: string; subtotal: string }>(
      `select total::text as total, discount_amount::text as discount_amount, subtotal::text as subtotal
         from restaurant_orders where tenant_id = $1 and id = $2`,
      [tenantId, order.orderId],
    )
    expect(stored.rows[0]).toEqual({ total: '0.000', discount_amount: '2.000', subtotal: '2.000' })

    const board = await readBoard(displayCredential)
    expect(board.ready.filter(number => number === orderNo).length).toBe(1)
    expect(board.preparing.includes(orderNo)).toBe(false)
  })

  it('AC-101: dine-in settlement leaves the earlier batch off screen and only the newly submitted automatic batch contributes', async () => {
    const tenantId = fixture.a.tenantId
    const branchId = fixture.a1.branchId
    const orderNo = nextOrderNo()
    const order = await seedOrder({
      tenantId, branchId, orderNo, orderType: 'dine_in', status: 'closed',
      lines: [
        { quantity: 1, unitPrice: '2.500' },
        { quantity: 1, unitPrice: '2.500' },
      ],
      subtotal: '5.000', total: '5.000',
      batches: [{
        batchNo: 1, status: 'ready',
        items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }],
      }],
    })
    const response = await createSale(jsonRequest('sales', 'POST', settlementBody(
      order,
      await currentOrderVersion(order.orderId),
      [{ method: 'cash', amount: '5.000' }],
    )))
    expect(response.status).toBe(200)

    const batches = await pg.query<{
      id: string; batch_no: number; left_screen_at: string | null; status: string
    }>(
      `select id::text as id, batch_no, left_screen_at::text as left_screen_at, status::text as status
         from kitchen_orders where tenant_id = $1 and restaurant_order_id = $2 order by batch_no`,
      [tenantId, order.orderId],
    )
    expect(batches.rows.length).toBe(2)
    expect(batches.rows[0]?.batch_no).toBe(1)
    expect(batches.rows[0]?.left_screen_at === null).toBe(false)
    expect(batches.rows[1]?.batch_no).toBe(2)
    expect(batches.rows[1]?.left_screen_at === null).toBe(true)
    const automaticBatchId = batches.rows[1]?.id

    const evaluated = await withTenant(asUser(tenantId, owner), async db => {
      const loaded = await loadSingleOrderEvidence(db, tenantId, branchId, order.orderId)
      if (!loaded) throw new Error('Missing evidence')
      return { order: loaded.order, evaluation: evaluateOrderReadiness(loaded.order) }
    })
    expect(evaluated.order.commercial).toBe('live')
    expect(evaluated.evaluation.state).toBe('preparing')
    expect(evaluated.evaluation.coverage.length).toBe(1)
    expect(evaluated.evaluation.coverage[0]?.kitchenOrderId).toBe(automaticBatchId)
    expect(evaluated.evaluation.coverage[0]?.restaurantOrderItemId).toBe(order.lineIds[1])

    const board = await readBoard(displayCredential)
    expect(board.preparing.filter(number => number === orderNo).length).toBe(1)
    expect(board.ready.includes(orderNo)).toBe(false)
  })
})
