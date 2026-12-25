/** @jest-environment node */
/**
 * Station 021 (T095, Phase 10) — regression evidence for existing restaurant
 * workflows with an absent, incompatible or revoked customer display.
 *
 * Exercises the real API routes against a migrated PGlite database:
 *   - absent display policy: order submission, kitchen preparation, settlement,
 *     completion and invoice void all succeed with exact KWD totals and
 *     KWD 0.000 drift; the guest snapshot refuses with neutral 401;
 *   - incompatible kitchen output (`cashier`, the stored print-only output)
 *     refuses policy configuration with 409 CUSTOMER_DISPLAY_KDS_REQUIRED while
 *     kitchen preparation and settlement continue unaffected (AC-031);
 *   - a revoked display returns neutral 401 private, no-store while staff
 *     order, kitchen, sale and void workflows keep working (AC-118, SC-014);
 *   - public/sw.js (T084) never mentions or caches customer-display snapshots
 *     and serves only `/pos/register`, `/pos` navigation fallback and the
 *     manifest `shell.assets`.
 */
import { randomBytes, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { seedDisplayFixture } from '@/lib/db/test-support/customer-display-fixture'
import { withTenant } from '@/lib/db/tenant-context'
import { authWithCompany } from '@/lib/auth'
import type { Portion } from '@/lib/restaurant/customer-display/projection'
import {
  activateDisplayPairing,
  registerCustomerDisplay,
  revokeCustomerDisplay,
} from '@/lib/restaurant/customer-display/pairing'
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
import { PUT as updateKitchenOrder } from '@/app/api/kitchen-orders/[id]/route'
import { POST as createSale } from '@/app/api/sales/route'
import { PUT as voidSale } from '@/app/api/sales/[id]/route'
import { PUT as putDisplayPolicy } from '@/app/api/restaurant-customer-displays/policy/route'
import { GET as getDisplaySnapshot } from '@/app/api/customer-display/snapshot/route'

jest.setTimeout(120000)

const previousEnv = {
  DATABASE_APP_ROLE: process.env.DATABASE_APP_ROLE,
  CUSTOMER_DISPLAY_KEY: process.env.CUSTOMER_DISPLAY_KEY,
}

const SNAPSHOT_PATH = '/api/customer-display/snapshot'
const DISPLAY_COOKIE_NAME = 'pospay_customer_display'

type Fixture = Awaited<ReturnType<typeof seedDisplayFixture>>
type OrderType = 'takeaway' | 'dine_in' | 'delivery' | 'drive_through'
type SeedLine = { quantity: number; unitPrice: string }
type SeedBatch = {
  batchNo: number
  status: 'pending' | 'preparing' | 'ready'
  items: ReadonlyArray<{
    lineIndex: number
    submittedQuantity: number
    status: Portion['status']
  }>
}
type SeededOrder = {
  orderId: string
  orderType: OrderType
  lineIds: string[]
  lineRows: Array<{
    id: string
    itemId: string
    itemName: string
    quantity: number
    unitPrice: string
    lineTotal: string
  }>
  batchIds: string[]
  subtotal: string
  total: string
}
type InvoiceResponse = { id: string; total: string; status: string }
type FinancialState = {
  saleTotal: string
  salePaid: string
  saleStatus: string
  paymentCount: number
  paymentTotal: string
  paymentVoided: number
  orderTotal: string
  orderStatus: string
  orderSaleIdMatches: boolean
}

let fixture: Fixture
let owner: string
let orderSequence = 0

const syntheticKey = () => randomBytes(32).toString('base64')
const asUser = (tenantId: string, id: string) => ({ user: { tenantId, id } })

function nextOrderNo(): string {
  orderSequence += 1
  return 'RO-0900' + String(orderSequence).padStart(2, '0')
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
  lines: readonly SeedLine[]
  batches?: readonly SeedBatch[]
}): Promise<SeededOrder> {
  const {
    tenantId, branchId, orderNo, orderType = 'takeaway', status = 'closed',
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
       (id, tenant_id, branch_id, table_id, order_no, order_type, status,
        subtotal, total, created_by)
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
  const lineRows: SeededOrder['lineRows'] = []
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
  for (const batch of batches) {
    const batchId = randomUUID()
    batchIds.push(batchId)
    await pg.query(
      `insert into kitchen_orders
         (id, tenant_id, restaurant_order_id, batch_no, status, created_at, updated_at)
       values ($1,$2,$3,$4,$5,statement_timestamp(),statement_timestamp())`,
      [batchId, tenantId, orderId, batch.batchNo, batch.status],
    )
    for (const allocation of batch.items) {
      const lineId = lineIds[allocation.lineIndex]
      if (!lineId) throw new Error('Kitchen allocation line index out of range')
      await pg.query(
        `insert into kitchen_order_items
           (id, tenant_id, kitchen_order_id, restaurant_order_item_id, submitted_quantity, status)
         values ($1,$2,$3,$4,$5,$6)`,
        [
          randomUUID(), tenantId, batchId, lineId,
          allocation.submittedQuantity, allocation.status,
        ],
      )
    }
  }

  return { orderId, orderType, lineIds, lineRows, batchIds, subtotal: total, total }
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

function jsonRequest(pathname: string, method: string, body: object): NextRequest {
  return new NextRequest('http://localhost/api/' + pathname, {
    method,
    headers: {
      'content-type': 'application/json',
      'Idempotency-Key': randomUUID(),
    },
    body: JSON.stringify(body),
  })
}

function snapshotRequest(credential?: string): NextRequest {
  const headers = new Headers()
  if (credential !== undefined) {
    headers.set('cookie', DISPLAY_COOKIE_NAME + '=' + credential)
  }
  return new NextRequest('http://localhost' + SNAPSHOT_PATH, { method: 'GET', headers })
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

function settlementBody(
  order: SeededOrder,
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

async function prepareViaRoute(order: SeededOrder): Promise<void> {
  const batchId = order.batchIds[0]
  if (!batchId) throw new Error('Missing kitchen batch')
  const response = await updateKitchenOrder(
    jsonRequest('kitchen-orders/' + batchId, 'PUT', { action: 'all_ready' }),
    { params: Promise.resolve({ id: batchId }) },
  )
  expect(response.status).toBe(200)
  const body = await response.json() as { outcome?: string }
  expect(body.outcome).toBe('complete')
}

async function settleAndComplete(
  order: SeededOrder,
  paymentAmount: string,
): Promise<InvoiceResponse> {
  const settledResponse = await createSale(jsonRequest(
    'sales',
    'POST',
    settlementBody(order, await currentOrderVersion(order.orderId), [
      { method: 'cash', amount: paymentAmount },
    ]),
  ))
  expect(settledResponse.status).toBe(200)
  const invoice = await settledResponse.json() as InvoiceResponse
  expect(invoice.total).toBe(paymentAmount)

  const completedResponse = await updateRestaurantOrder(
    jsonRequest('restaurant-orders/' + order.orderId, 'PUT', {
      status: 'completed',
      skipSaleCreation: true,
      saleId: invoice.id,
      expectedUpdatedAt: await currentOrderVersion(order.orderId),
    }),
    { params: Promise.resolve({ id: order.orderId }) },
  )
  expect(completedResponse.status).toBe(200)
  return invoice
}

async function voidInvoice(invoiceId: string): Promise<void> {
  const response = await voidSale(
    jsonRequest('sales/' + invoiceId, 'PUT', { voidReason: 'Regression void' }),
    { params: Promise.resolve({ id: invoiceId }) },
  )
  expect(response.status).toBe(200)
}

async function financialState(
  tenantId: string,
  orderId: string,
  saleId: string,
): Promise<FinancialState> {
  const saleResult = await pg.query<{
    total: string
    paid_amount: string
    status: string
  }>(
    `select total::text as total, paid_amount::text as paid_amount, status::text as status
       from sales
      where tenant_id = $1 and id = $2`,
    [tenantId, saleId],
  )
  const paymentResult = await pg.query<{
    count: number
    total: string
    voided: number
  }>(
    `select count(*)::int as count,
            coalesce(sum(amount), 0)::numeric(14,3)::text as total,
            count(*) filter (where voided_at is not null)::int as voided
       from payments
      where tenant_id = $1 and sale_id = $2`,
    [tenantId, saleId],
  )
  const orderResult = await pg.query<{
    total: string
    status: string
    sale_id: string | null
  }>(
    `select total::text as total, status::text as status, sale_id::text as sale_id
       from restaurant_orders
      where tenant_id = $1 and id = $2`,
    [tenantId, orderId],
  )
  const sale = saleResult.rows[0]
  const payment = paymentResult.rows[0]
  const order = orderResult.rows[0]
  if (!sale || !payment || !order) throw new Error('Missing financial rows')
  return {
    saleTotal: sale.total,
    salePaid: sale.paid_amount,
    saleStatus: sale.status,
    paymentCount: payment.count,
    paymentTotal: payment.total,
    paymentVoided: payment.voided,
    orderTotal: order.total,
    orderStatus: order.status,
    orderSaleIdMatches: order.sale_id === saleId,
  }
}

function completedOrderWithBatch(orderNo: string, unitPrice: string) {
  return seedOrder({
    tenantId: fixture.a.tenantId,
    branchId: fixture.a1.branchId,
    orderNo,
    orderType: 'takeaway',
    status: 'closed',
    lines: [{ quantity: 1, unitPrice }],
    batches: [{
      batchNo: 1,
      status: 'pending',
      items: [{ lineIndex: 0, submittedQuantity: 1, status: 'pending' }],
    }],
  })
}

beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  process.env.CUSTOMER_DISPLAY_KEY = syntheticKey()
  pg = await createMigratedPglite()
  fixture = await seedDisplayFixture(pg)
  owner = fixture.cashier
  await pg.query(
    `update restaurant_orders o
        set status = 'cancelled'
      where o.tenant_id = $1 and o.branch_id = $2
        and o.order_no = 'RO-000001'
        and not exists (
          select 1 from sales s
           where s.tenant_id = o.tenant_id and s.restaurant_order_id = o.id
        )`,
    [fixture.a.tenantId, fixture.a1.branchId],
  )
})

beforeEach(() => {
  ;(authWithCompany as jest.Mock).mockReset()
  ;(authWithCompany as jest.Mock).mockResolvedValue(ownerSession())
  ;(logAndBroadcast as jest.Mock).mockReset()
})

afterAll(async () => {
  if (previousEnv.DATABASE_APP_ROLE === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = previousEnv.DATABASE_APP_ROLE
  if (previousEnv.CUSTOMER_DISPLAY_KEY === undefined) delete process.env.CUSTOMER_DISPLAY_KEY
  else process.env.CUSTOMER_DISPLAY_KEY = previousEnv.CUSTOMER_DISPLAY_KEY
  await pg?.close()
})

describe('restaurant customer display existing-workflow regression (T095)', () => {
  it('T095: an absent display policy refuses the guest with 401 while order, kitchen, sale, completion and void workflows succeed with exact KWD totals', async () => {
    const tenantId = fixture.a.tenantId
    const branchId = fixture.a1.branchId

    const policyCount = await pg.query<{ count: number }>(
      `select count(*)::int as count
         from restaurant_customer_display_policies
        where tenant_id = $1 and branch_id = $2`,
      [tenantId, branchId],
    )
    expect(Number(policyCount.rows[0]?.count)).toBe(0)

    const unpaired = await getDisplaySnapshot(snapshotRequest())
    expect(unpaired.status).toBe(401)
    expect(unpaired.headers.get('cache-control')).toBe('private, no-store')

    const orderNo = nextOrderNo()
    const order = await completedOrderWithBatch(orderNo, '5.000')
    await prepareViaRoute(order)
    const invoice = await settleAndComplete(order, '5.000')

    const beforeVoid = await financialState(tenantId, order.orderId, invoice.id)
    expect(beforeVoid).toEqual({
      saleTotal: '5.000',
      salePaid: '5.000',
      saleStatus: 'completed',
      paymentCount: 1,
      paymentTotal: '5.000',
      paymentVoided: 0,
      orderTotal: '5.000',
      orderStatus: 'completed',
      orderSaleIdMatches: true,
    })

    await voidInvoice(invoice.id)

    const afterVoid = await financialState(tenantId, order.orderId, invoice.id)
    expect(afterVoid).toEqual({
      saleTotal: '5.000',
      salePaid: '5.000',
      saleStatus: 'void',
      paymentCount: 1,
      paymentTotal: '5.000',
      paymentVoided: 1,
      orderTotal: '5.000',
      orderStatus: 'closed',
      orderSaleIdMatches: false,
    })
    expect(afterVoid.saleTotal).toBe(beforeVoid.saleTotal)
    expect(afterVoid.paymentTotal).toBe(beforeVoid.paymentTotal)
    expect(afterVoid.orderTotal).toBe(beforeVoid.orderTotal)
    expect(afterVoid.orderTotal.endsWith('.000')).toBe(true)
  })

  it('T095: incompatible print-only kitchen output refuses display policy with 409 CUSTOMER_DISPLAY_KDS_REQUIRED while kitchen and sale workflows succeed (AC-031, SC-014)', async () => {
    const tenantId = fixture.a.tenantId
    const branchId = fixture.a1.branchId

    const before = await pg.query<{ kitchen_output: string }>(
      `select kitchen_output::text as kitchen_output
         from branches
        where tenant_id = $1 and id = $2`,
      [tenantId, branchId],
    )
    expect(before.rows[0]?.kitchen_output).toBe('kds')

    // The stored domain is kds | cashier | cashier_kds | kitchen_pc; the legacy
    // print-only output is `cashier` (there is no `print` value in the schema).
    await pg.query(
      `update branches set kitchen_output = 'cashier'
        where tenant_id = $1 and id = $2`,
      [tenantId, branchId],
    )
    try {
      const refused = await putDisplayPolicy(jsonRequest(
        'restaurant-customer-displays/policy',
        'PUT',
        {
          branchId,
          enabled: true,
          orderTypes: ['takeaway'],
          expectedRevision: 0,
        },
      ))
      expect(refused.status).toBe(409)
      const refusal = await refused.json() as { status?: number; code?: string; error?: string }
      expect(refusal.code).toBe('CUSTOMER_DISPLAY_KDS_REQUIRED')
      expect(refusal.error).toBe('CUSTOMER_DISPLAY_KDS_REQUIRED')

      const policyCount = await pg.query<{ count: number }>(
        `select count(*)::int as count
           from restaurant_customer_display_policies
          where tenant_id = $1 and branch_id = $2`,
        [tenantId, branchId],
      )
      expect(Number(policyCount.rows[0]?.count)).toBe(0)

      const orderNo = nextOrderNo()
      const order = await completedOrderWithBatch(orderNo, '3.250')
      await prepareViaRoute(order)
      const invoice = await settleAndComplete(order, '3.250')
      expect(invoice.total).toBe('3.250')

      const after = await pg.query<{ kitchen_output: string }>(
        `select kitchen_output::text as kitchen_output
           from branches
          where tenant_id = $1 and id = $2`,
        [tenantId, branchId],
      )
      expect(after.rows[0]?.kitchen_output).toBe('cashier')
    } finally {
      await pg.query(
        `update branches set kitchen_output = 'kds'
          where tenant_id = $1 and id = $2`,
        [tenantId, branchId],
      )
    }
  })

  it('T095: revoking the only display returns 401 private, no-store while staff order, kitchen, sale and void routes continue cleanly (AC-118, SC-014)', async () => {
    const tenantId = fixture.a.tenantId
    const branchId = fixture.a1.branchId

    const policyResponse = await putDisplayPolicy(jsonRequest(
      'restaurant-customer-displays/policy',
      'PUT',
      {
        branchId,
        enabled: true,
        orderTypes: ['takeaway'],
        expectedRevision: 0,
      },
    ))
    expect(policyResponse.status).toBe(200)
    const policy = await policyResponse.json() as { revision?: number }
    expect(policy.revision).toBe(1)

    const issued = await withTenant(asUser(tenantId, owner), db =>
      registerCustomerDisplay(db, tenantId, owner, {
        branchId,
        label: 'Regression Board',
        expectedPolicyRevision: 1,
      }),
    )
    const activated = await activateDisplayPairing(issued.pairing)
    if (!activated) throw new Error('Display activation failed')

    const revoked = await withTenant(asUser(tenantId, owner), db =>
      revokeCustomerDisplay(db, tenantId, owner, issued.display.id, {
        branchId,
        expectedDeviceRevision: activated.display.deviceRevision,
      }),
    )
    expect(revoked.state).toBe('revoked')

    const snapshotResponse = await getDisplaySnapshot(snapshotRequest(activated.credential))
    expect(snapshotResponse.status).toBe(401)
    expect(snapshotResponse.headers.get('cache-control')).toBe('private, no-store')
    const refusal = await snapshotResponse.json() as { status?: number; code?: string; error?: string }
    expect(refusal.code).toBe('CUSTOMER_DISPLAY_UNAUTHORIZED')
    expect(refusal.error).toBe('CUSTOMER_DISPLAY_UNAUTHORIZED')

    const orderNo = nextOrderNo()
    const order = await completedOrderWithBatch(orderNo, '4.500')
    await prepareViaRoute(order)
    const invoice = await settleAndComplete(order, '4.500')
    await voidInvoice(invoice.id)

    const final = await financialState(tenantId, order.orderId, invoice.id)
    expect(final.saleStatus).toBe('void')
    expect(final.saleTotal).toBe('4.500')
    expect(final.paymentTotal).toBe('4.500')
    expect(final.paymentVoided).toBe(1)
    expect(final.orderStatus).toBe('closed')
    expect(final.orderSaleIdMatches).toBe(false)
  })

  it('T084: public/sw.js never references customer-display snapshots and caches only POS shell surfaces', () => {
    const source = readFileSync(path.join(process.cwd(), 'public', 'sw.js'), 'utf8')
    expect(/customer[-_\s]?display/i.test(source)).toBe(false)
    expect(source.includes('/api/customer-display')).toBe(false)
    expect(/snapshot/i.test(source)).toBe(false)

    expect(source.includes("request.mode === 'navigate' && url.pathname === '/pos/register'")).toBe(true)
    expect(source.includes(')?\\/pos$/')).toBe(true)
    expect(source.includes('shell.assets.some(asset => asset.url === url.pathname)')).toBe(true)
    expect(source.includes('await cache.put(asset.url, response)')).toBe(true)
    expect(source.includes("await cache.put(activated, new Response")).toBe(true)
    expect((source.match(/cache\.put\(/g) ?? []).length).toBe(2)
  })
})
