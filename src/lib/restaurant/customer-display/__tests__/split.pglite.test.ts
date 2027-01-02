/** @jest-environment node */
/**
 * Station 021 (US5, T068, AC-099..AC-101) — split invoice evidence, exact
 * fractional returns, delivery replacement parts and dine-in departure (PGlite).
 */
import { randomBytes, randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { seedSplitFixture, storedOrderVersion } from '@/lib/db/test-support/restaurant-bill-split-fixture'
import { assertGuestBoard } from '@/lib/db/test-support/customer-display-assertions'
import { errorContractHeaders } from '@/lib/errors/contract'
import { authWithCompany } from '@/lib/auth'
import { withCustomerDisplay, withTenant } from '@/lib/db/tenant-context'
import { saveDisplayPolicy } from '@/lib/restaurant/customer-display/policy'
import {
  activateDisplayPairing,
  registerCustomerDisplay,
} from '@/lib/restaurant/customer-display/pairing'
import { loadCustomerDisplayEvidence } from '@/lib/restaurant/customer-display/evidence'
import { evaluateOrderReadiness } from '@/lib/restaurant/customer-display/projection'
import { buildGuestBoardSnapshot } from '@/lib/restaurant/customer-display/snapshot'
import { updateDisplayPolicy } from '@/lib/validation/schemas/customer-display'
import { replacementPartId } from '@/lib/pos/restaurant-bill-split-id'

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
// The deferred sale activity write would reuse the board's only PGlite client.
jest.mock('@/lib/utils/activity-log', () => ({
  ...jest.requireActual('@/lib/utils/activity-log'),
  logActivity: jest.fn(),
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

import { POST as splitOrder } from '@/app/api/restaurant-orders/[id]/split/route'
import { POST as checkout } from '@/app/api/sales/route'
import { PUT as voidSale } from '@/app/api/sales/[id]/route'

jest.setTimeout(120000)

const previousDisplayKey = process.env.CUSTOMER_DISPLAY_KEY
const previousAppRole = process.env.DATABASE_APP_ROLE
const syntheticKey = () => randomBytes(32).toString('base64')
const asUser = (tenantId: string, id: string) => ({ user: { tenantId, id } })

type Fixture = Awaited<ReturnType<typeof seedSplitFixture>>
type Rows = (sql: string, args?: unknown[]) => Promise<Record<string, unknown>[]>
type OrderLine = { id: string; itemId: string; itemName: string; quantity: number; unitPrice: string }

let fixture: Fixture
const rows: Rows = async (sql, args = []) => (await pg.query<Record<string, unknown>>(sql, args)).rows
let branchSequence = 0
let orderSequence = 0
const displayByBranch = new Map<string, string>()

function nextOrderNo(): string {
  orderSequence += 1
  return 'RO-0010' + String(orderSequence).padStart(2, '0')
}

function formatMills(mills: number): string {
  return Math.floor(mills / 1000) + '.' + String(mills % 1000).padStart(3, '0')
}

async function tenantMenuItem(): Promise<{ id: string; name: string }> {
  const [item] = await rows(
    `select id::text as id, name from items where tenant_id = $1 order by id limit 1`,
    [fixture.a.tenantId],
  )
  if (!item) throw new Error('Missing menu item')
  return { id: String(item.id), name: String(item.name) }
}

async function createFreshBranch(): Promise<string> {
  const tenantId = fixture.a.tenantId
  const code = 'CDSP' + String(++branchSequence).padStart(4, '0')
  const [activity] = await rows(
    `select id::text as id from activities
      where tenant_id = $1 and business_type = 'restaurant' and is_default = true limit 1`,
    [tenantId],
  )
  if (!activity) throw new Error('Missing restaurant activity')
  const branchId = randomUUID()
  await rows(
    `insert into branches (id, tenant_id, activity_id, code, name, is_default, is_active, kitchen_output)
     values ($1,$2,$3,$4,$5,false,true,'kds')`,
    [branchId, tenantId, String(activity.id), code, code],
  )
  return branchId
}

async function ensureDisplay(branchId: string): Promise<string> {
  const cached = displayByBranch.get(branchId)
  if (cached) return cached
  const tenantId = fixture.a.tenantId
  const owner = fixture.cashier
  await withTenant(asUser(tenantId, owner), db =>
    saveDisplayPolicy(db, tenantId, owner, updateDisplayPolicy.parse({
      branchId,
      enabled: true,
      orderTypes: ['takeaway', 'dine_in', 'delivery'],
      expectedRevision: 0,
    })),
  )
  const issued = await withTenant(asUser(tenantId, owner), db =>
    registerCustomerDisplay(db, tenantId, owner, {
      branchId,
      label: 'Split Board',
      expectedPolicyRevision: 1,
    }),
  )
  const activated = await activateDisplayPairing(issued.pairing)
  if (!activated) throw new Error('Display activation failed')
  displayByBranch.set(branchId, activated.credential)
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

async function seedOrder(options: {
  tenantId: string
  branchId: string
  orderNo: string
  orderType?: 'takeaway' | 'dine_in' | 'delivery'
  status?: string
  lines: ReadonlyArray<{ quantity: number; unitPrice: string }>
  tableId?: string | null
}): Promise<{ orderId: string; lineIds: string[]; lineRows: OrderLine[]; subtotal: string }> {
  const {
    tenantId, branchId, orderNo, orderType = 'takeaway', status = 'closed',
    lines,
  } = options
  const item = await tenantMenuItem()
  const orderId = randomUUID()
  const subtotalMills = lines.reduce(
    (sum, line) => sum + Math.round(Number(line.unitPrice) * 1000) * line.quantity,
    0,
  )
  const subtotal = formatMills(subtotalMills)
  let tableId: string | null = options.tableId ?? null
  if (orderType === 'dine_in' && !tableId) {
    tableId = randomUUID()
    await rows(
      `insert into restaurant_tables (id, tenant_id, name, status) values ($1,$2,$3,'occupied')`,
      [tableId, tenantId, 'T-' + orderNo + '-' + tableId.slice(0, 4)],
    )
  }
  const deliveryState = orderType === 'delivery' ? 'manual' : 'unclassified'
  const decisionRevision = orderType === 'delivery' ? 1 : 0
  const acceptedAt = orderType === 'delivery' ? new Date().toISOString() : null
  await rows(
    `insert into restaurant_orders
       (id, tenant_id, branch_id, table_id, order_no, order_type, status, subtotal, total, created_by,
        delivery_policy_state, delivery_decision_revision, delivery_accepted_at, delivery_fee)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'0.000')`,
    [
      orderId, tenantId, branchId, tableId, orderNo, orderType, status, subtotal, subtotal, fixture.cashier,
      deliveryState, decisionRevision, acceptedAt,
    ],
  )
  if (tableId) {
    await rows(
      `update restaurant_tables set current_order_id = $1 where tenant_id = $2 and id = $3`,
      [orderId, tenantId, tableId],
    )
  }
  const lineIds: string[] = []
  const lineRows: OrderLine[] = []
  for (const line of lines) {
    const lineId = randomUUID()
    lineIds.push(lineId)
    lineRows.push({
      id: lineId, itemId: item.id, itemName: item.name,
      quantity: line.quantity, unitPrice: line.unitPrice,
    })
    await rows(
      `insert into restaurant_order_items
         (id, tenant_id, order_id, item_id, item_name, quantity, unit_price)
       values ($1,$2,$3,$4,$5,$6,$7)`,
      [lineId, tenantId, orderId, item.id, item.name, line.quantity, line.unitPrice],
    )
  }
  return { orderId, lineIds, lineRows, subtotal }
}

async function addBatch(input: {
  tenantId: string
  orderId: string
  batchNo: number
  status?: string
  createdAt?: string
  allocations: ReadonlyArray<{ lineId: string; quantity: number; status: string }>
}): Promise<string> {
  const batchId = randomUUID()
  const createdAt = input.createdAt ?? new Date(Date.now() - (10 - input.batchNo) * 60_000).toISOString()
  await rows(
    `insert into kitchen_orders
       (id, tenant_id, restaurant_order_id, batch_no, status, created_at, updated_at)
     values ($1,$2,$3,$4,$5,$6::timestamptz,$6::timestamptz)`,
    [batchId, input.tenantId, input.orderId, input.batchNo, input.status ?? 'ready', createdAt],
  )
  for (const allocation of input.allocations) {
    await rows(
      `insert into kitchen_order_items
         (id, tenant_id, kitchen_order_id, restaurant_order_item_id, submitted_quantity, status)
       values ($1,$2,$3,$4,$5,$6)`,
      [randomUUID(), input.tenantId, batchId, allocation.lineId, allocation.quantity, allocation.status],
    )
  }
  return batchId
}

async function insertPart(input: {
  tenantId: string
  branchId: string
  orderId: string
  partNo: number
  mode: 'equal' | 'item' | 'remaining'
  subtotal: string
  total: string
  lines: ReadonlyArray<{
    orderItemId: string
    numerator: string
    denominator: string
    postingQuantity: string
    grossAmount: string
    total: string
    allocatedCost?: string | null
  }>
}, query: Rows = rows) {
  const partId = randomUUID()
  await query(
    `insert into restaurant_bill_parts
       (id, tenant_id, branch_id, order_id, part_no, mode, subtotal, discount_amount, tax_amount,
        tax_breakdown, tip_amount, delivery_fee, service_amount, total, created_by)
     values ($1,$2,$3,$4,$5,$6,$7,'0.000','0.000','[]'::jsonb,'0.000','0.000',null,$8,$9)`,
    [
      partId, input.tenantId, input.branchId, input.orderId, input.partNo, input.mode,
      input.subtotal, input.total, fixture.cashier,
    ],
  )
  const lines: Array<{
    id: string; orderItemId: string; numerator: string; denominator: string; postingQuantity: string
    grossAmount: string; total: string; allocatedCost: string | null
  }> = []
  for (const line of input.lines) {
    const lineId = randomUUID()
    await query(
      `insert into restaurant_bill_part_lines
         (id, tenant_id, branch_id, order_id, part_id, restaurant_order_item_id,
          quantity_numerator, quantity_denominator, posting_quantity, gross_amount,
          discount_amount, service_eligible_base, tax_amount, tax_breakdown, total,
          allocated_cost, allocated_base_quantity)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'0.000',null,'0.000','[]'::jsonb,$11,$12,null)`,
      [
        lineId, input.tenantId, input.branchId, input.orderId, partId, line.orderItemId,
        line.numerator, line.denominator, line.postingQuantity, line.grossAmount, line.total,
        line.allocatedCost ?? null,
      ],
    )
    lines.push({
      id: lineId, orderItemId: line.orderItemId, numerator: line.numerator,
      denominator: line.denominator, postingQuantity: line.postingQuantity,
      grossAmount: line.grossAmount, total: line.total, allocatedCost: line.allocatedCost ?? null,
    })
  }
  return { partId, partNo: input.partNo, mode: input.mode, subtotal: input.subtotal, total: input.total, lines }
}

type SeededPart = Awaited<ReturnType<typeof insertPart>>

// split_order_check is deferred but fires per statement. The order's split
// columns and its restaurant_bill_parts rows must become visible together.
async function activateSplitWithParts(
  tenantId: string,
  orderId: string,
  inputs: ReadonlyArray<Parameters<typeof insertPart>[0]>,
): Promise<SeededPart[]> {
  return pg.transaction(async tx => {
    const query: Rows = async (sql, args = []) =>
      (await tx.query<Record<string, unknown>>(sql, args)).rows
    await query(
      `update restaurant_orders
          set split_mode = 'equal', split_currency = 'KWD', split_allocation_digest = $1
        where tenant_id = $2 and id = $3`,
      ['a'.repeat(64), tenantId, orderId],
    )
    const parts: SeededPart[] = []
    for (const input of inputs) parts.push(await insertPart(input, query))
    return parts
  })
}

async function insertPartInvoice(input: {
  tenantId: string
  branchId: string
  orderId: string
  orderType: 'takeaway' | 'dine_in' | 'delivery'
  part: SeededPart
  partCount: number
  invoiceNo: string
  lineInfo: Map<string, OrderLine>
}): Promise<{ saleId: string; itemIds: Map<string, string> }> {
  const saleId = randomUUID()
  await rows(
    `insert into sales
       (id, tenant_id, branch_id, invoice_no, subtotal, total, status, is_return, restaurant_order_id,
        paid_amount, payment_method, restaurant_bill_part_id, restaurant_part_no, restaurant_part_count,
        restaurant_part_mode, restaurant_allocated_total, restaurant_allocated_tip, restaurant_added_tip,
        restaurant_loyalty_reduction, restaurant_receipt_evidence, restaurant_order_type, delivery_fee_charged)
     values ($1,$2,$3,$4,$5,$6,'completed',false,$7,$6,'cash',$8,$9,$10,$11,$12,'0.000','0.000','0.000','{}'::jsonb,$13,null)`,
    [
      saleId, input.tenantId, input.branchId, input.invoiceNo, input.part.subtotal, input.part.total,
      input.orderId, input.part.partId, input.part.partNo, input.partCount, input.part.mode,
      input.part.total, input.orderType,
    ],
  )
  const itemIds = new Map<string, string>()
  for (const line of input.part.lines) {
    const orderLine = input.lineInfo.get(line.orderItemId)
    if (!orderLine) throw new Error('Missing order line for part')
    const itemId = randomUUID()
    await rows(
      `insert into sale_items
         (id, tenant_id, sale_id, item_id, item_name, quantity, unit_price, total,
          discount, tax, tax_amount, tax_rate, original_sale_item_id, line_kind,
          restaurant_bill_part_id, restaurant_bill_part_line_id, restaurant_order_item_id,
          restaurant_branch_id, restaurant_order_id)
       values ($1,$2,$3,$4,$5,$6,$7,$8,0,0,0,0,null,'goods',$9,$10,$11,$12,$13)`,
      [
        itemId, input.tenantId, saleId, orderLine.itemId, orderLine.itemName,
        line.postingQuantity, orderLine.unitPrice, line.total,
        input.part.partId, line.id, line.orderItemId, input.branchId, input.orderId,
      ],
    )
    itemIds.set(line.id, itemId)
  }
  return { saleId, itemIds }
}

async function insertSplitReturn(input: {
  tenantId: string
  branchId: string
  orderId: string
  orderType: 'takeaway' | 'dine_in' | 'delivery'
  part: SeededPart
  partCount: number
  originalSaleId: string
  originalItemId: string
  line: SeededPart['lines'][number]
  orderLine: OrderLine
  invoiceNo: string
  numerator: string
  denominator: string
  quantity: string
  total: string
}): Promise<string> {
  const saleId = randomUUID()
  await rows(
    `insert into sales
       (id, tenant_id, branch_id, invoice_no, subtotal, total, status, is_return, return_against,
        original_branch_id, restaurant_order_id, paid_amount, payment_method,
        restaurant_bill_part_id, restaurant_part_no, restaurant_part_count, restaurant_part_mode,
        restaurant_allocated_total, restaurant_allocated_tip, restaurant_added_tip,
        restaurant_loyalty_reduction, restaurant_receipt_evidence, restaurant_order_type, delivery_fee_charged)
     values ($1,$2,$3,$4,$5,$6,'completed',true,$7,$8,$9,'0.000','cash',
             $10,$11,$12,$13,$14,'0.000','0.000','0.000','{}'::jsonb,$15,null)`,
    [
      saleId, input.tenantId, input.branchId, input.invoiceNo, input.total, input.total,
      input.originalSaleId, input.branchId, input.orderId,
      input.part.partId, input.part.partNo, input.partCount, input.part.mode, input.part.total,
      input.orderType,
    ],
  )
  await rows(
    `insert into sale_items
       (id, tenant_id, sale_id, item_id, item_name, quantity, unit_price, total,
        discount, tax, tax_amount, tax_rate, original_sale_item_id, line_kind,
        restaurant_bill_part_id, restaurant_bill_part_line_id, restaurant_order_item_id,
        restaurant_branch_id, restaurant_order_id,
        restaurant_return_quantity_numerator, restaurant_return_quantity_denominator)
     values ($1,$2,$3,$4,$5,$6,$7,$8,0,0,0,0,$9,'goods',$10,$11,$12,$13,$14,$15,$16)`,
    [
      randomUUID(), input.tenantId, saleId, input.orderLine.itemId, input.orderLine.itemName,
      input.quantity, input.orderLine.unitPrice, input.total,
      input.originalItemId, input.part.partId, input.line.id, input.line.orderItemId,
      input.branchId, input.orderId, input.numerator, input.denominator,
    ],
  )
  return saleId
}

async function loadOrderEvidence(tenantId: string, branchId: string, orderId: string) {
  return withTenant(asUser(tenantId, fixture.cashier), async db => {
    const orders = await loadCustomerDisplayEvidence(db, tenantId, branchId, ['takeaway', 'dine_in', 'delivery'])
    const order = orders.find(entry => entry.id === orderId)
    return order ? { order, evaluation: evaluateOrderReadiness(order) } : null
  })
}

async function readOrderState(orderId: string) {
  const [row] = await rows(
    `select to_char(updated_at,'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as updated_at, split_allocation_digest
       from restaurant_orders where id = $1`,
    [orderId],
  )
  if (!row) throw new Error('Missing order')
  return { updatedAt: String(row.updated_at), digest: String(row.split_allocation_digest) }
}

async function readPart(orderId: string, partId: string) {
  const [part] = await rows(
    `select id::text as id, part_no, mode, subtotal::text as subtotal, total::text as total
       from restaurant_bill_parts where order_id = $1 and id = $2`,
    [orderId, partId],
  )
  if (!part) throw new Error('Missing part')
  const lines = await rows(
    `select id::text as id, restaurant_order_item_id::text as restaurant_order_item_id,
            gross_amount::text as gross_amount, quantity_numerator::text as quantity_numerator,
            quantity_denominator::text as quantity_denominator
       from restaurant_bill_part_lines where order_id = $1 and part_id = $2 order by id`,
    [orderId, partId],
  )
  return {
    id: String(part.id), partNo: Number(part.part_no), mode: String(part.mode),
    subtotal: String(part.subtotal), total: String(part.total),
    lines: lines.map(line => ({
      id: String(line.id),
      restaurantOrderItemId: String(line.restaurant_order_item_id),
      grossAmount: String(line.gross_amount),
      quantityNumerator: String(line.quantity_numerator),
      quantityDenominator: String(line.quantity_denominator),
    })),
  }
}

function buildPartBody(part: Awaited<ReturnType<typeof readPart>>, expectedUpdatedAt: string, digest: string, order: {
  orderId: string; orderType: string; orderLines: Map<string, OrderLine>
}) {
  return {
    cartItems: part.lines.map(line => {
      const source = order.orderLines.get(line.restaurantOrderItemId)
      if (!source) throw new Error('Missing source line')
      return {
        restaurantOrderItemId: source.id,
        itemId: source.itemId,
        name: source.itemName,
        unitPrice: source.unitPrice,
        restaurantBillPartLineId: line.id,
        total: line.grossAmount,
        quantityShare: { numerator: line.quantityNumerator, denominator: line.quantityDenominator },
      }
    }),
    restaurantOrderId: order.orderId,
    restaurantBillPartId: part.id,
    expectedUpdatedAt,
    allocationDigest: digest,
    orderType: order.orderType,
    warehouseId: fixture.a1.warehouseId,
    posOpeningEntryId: fixture.openings[0].id,
    paymentMethod: 'cash',
    subtotal: part.subtotal,
    total: part.total,
    amountPaid: part.total,
  }
}

async function createSplitScenario(options: { closed?: boolean; deliveryFee?: string }) {
  const { a, a1, t7 } = fixture
  const tableId = options.deliveryFee === undefined ? randomUUID() : null
  const orderType = tableId ? 'dine_in' : 'delivery'
  const orderId = randomUUID()
  if (tableId) {
    await pg.query('insert into restaurant_tables(id,tenant_id,name) values($1,$2,$3)', [tableId, a.tenantId, orderId])
  }
  await pg.query(
    `insert into restaurant_orders
       (id,tenant_id,branch_id,table_id,order_no,status,order_type,subtotal,total,updated_at,delivery_fee)
     values($1,$2,$3,$4,$5,$6,$7,5.250,5.250,now(),$8)`,
    [
      orderId, a.tenantId, a1.branchId, tableId, orderId,
      options.closed ? 'closed' : 'open', orderType, options.deliveryFee ?? '0',
    ],
  )
  if (options.deliveryFee !== undefined) {
    await pg.query(
      `update restaurant_orders set delivery_policy_state='manual',
         delivery_decision_revision=1, delivery_accepted_at=now() where id=$1`,
      [orderId],
    )
  }
  const updatedAt = await storedOrderVersion(pg, orderId)
  if (tableId) {
    await pg.query(
      "update restaurant_tables set status='occupied',current_order_id=$1 where id=$2",
      [orderId, tableId],
    )
  }
  const sources = t7.sources.map(source => ({ ...source, id: randomUUID(), orderId }))
  for (const line of sources) {
    await pg.query(
      `insert into restaurant_order_items(id,tenant_id,order_id,item_id,item_name,quantity,unit_price)
       values ($1,$2,$3,$4,$5,$6,$7)`,
      [line.id, a.tenantId, orderId, line.itemId, line.itemName, line.quantity, line.unitPrice],
    )
  }
  const split = (body: object) => splitOrder(
    new NextRequest('http://localhost/api/restaurant-orders/' + orderId + '/split', {
      method: 'POST',
      headers: {
        ...errorContractHeaders(),
        'Content-Type': 'application/json',
        'Idempotency-Key': randomUUID(),
      },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: orderId }) },
  )
  const sale = (body: object) => checkout(
    new NextRequest('http://localhost/api/sales', {
      method: 'POST',
      headers: {
        ...errorContractHeaders(),
        'Content-Type': 'application/json',
        'Idempotency-Key': randomUUID(),
      },
      body: JSON.stringify(body),
    }),
  )
  const confirm = async (customerId?: string, count?: number) => {
    if (customerId) {
      await pg.query('update restaurant_orders set customer_id=$1 where id=$2', [customerId, orderId])
    }
    const draft = {
      expectedUpdatedAt: updatedAt.toISOString(),
      ...(count ? { mode: 'equal', partCount: count } : { mode: 'item', parts: t7.parts }),
    }
    const preview = await split({ ...draft, action: 'preview' })
    expect(preview.status).toBe(200)
    const confirmed = await split({
      ...draft,
      action: 'confirm',
      previewDigest: (await preview.json() as { previewDigest: string }).previewDigest,
    })
    expect(confirmed.status).toBe(200)
    const saved = await confirmed.json() as {
      updatedAt: string
      split: { allocationDigest: string; parts: Array<{ id: string }> }
    }
    return { saved }
  }
  return {
    orderId, orderType, sources,
    t7: {
      ...t7,
      order: { ...t7.order, id: orderId, tableId, orderType, updatedAt },
      sources,
    },
    confirm, sale,
  }
}

beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  process.env.CUSTOMER_DISPLAY_KEY = syntheticKey()
  pg = await createMigratedPglite()
  fixture = await seedSplitFixture(pg)
})

beforeEach(() => {
  ;(authWithCompany as jest.Mock).mockReset()
  ;(authWithCompany as jest.Mock).mockResolvedValue({
    user: {
      id: fixture.cashier,
      tenantId: fixture.a.tenantId,
      tenantSlug: 'kitchen-a',
      role: 'owner',
      mode: 'company',
      isOwner: true,
      businessType: 'restaurant',
    },
  })
})

afterAll(async () => {
  if (previousDisplayKey === undefined) delete process.env.CUSTOMER_DISPLAY_KEY
  else process.env.CUSTOMER_DISPLAY_KEY = previousDisplayKey
  if (previousAppRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = previousAppRole
  await pg?.close()
})

describe('restaurant customer display split evidence (T068)', () => {
  it('AC-099: split orders issued and settled independently show strictly one RO number and never invoice or part identities', async () => {
    const tenantId = fixture.a.tenantId
    const branchId = await createFreshBranch()
    const credential = await ensureDisplay(branchId)
    const orderNo = nextOrderNo()
    const order = await seedOrder({
      tenantId, branchId, orderNo, orderType: 'dine_in', status: 'completed',
      lines: [{ quantity: 1, unitPrice: '6.000' }],
    })
    await addBatch({
      tenantId, orderId: order.orderId, batchNo: 1, status: 'ready',
      allocations: [{ lineId: order.lineIds[0]!, quantity: 1, status: 'ready' }],
    })
    const parts = await activateSplitWithParts(tenantId, order.orderId, [
      {
        tenantId, branchId, orderId: order.orderId, partNo: 1, mode: 'equal',
        subtotal: '3.000', total: '3.000',
        lines: [{
          orderItemId: order.lineIds[0]!, numerator: '1', denominator: '2',
          postingQuantity: '0.500', grossAmount: '3.000', total: '3.000',
        }],
      },
      {
        tenantId, branchId, orderId: order.orderId, partNo: 2, mode: 'equal',
        subtotal: '3.000', total: '3.000',
        lines: [{
          orderItemId: order.lineIds[0]!, numerator: '1', denominator: '2',
          postingQuantity: '0.500', grossAmount: '3.000', total: '3.000',
        }],
      },
    ])
    const part1 = parts[0]!
    const part2 = parts[1]!
    const lineInfo = new Map([[order.lineIds[0]!, order.lineRows[0]!]])
    const invoiceNo1 = 'INV-SPLIT-P1-' + orderNo
    const invoiceNo2 = 'INV-SPLIT-P2-' + orderNo
    const invoice1 = await insertPartInvoice({
      tenantId, branchId, orderId: order.orderId, orderType: 'dine_in',
      part: part1, partCount: 2, invoiceNo: invoiceNo1, lineInfo,
    })
    const invoice2 = await insertPartInvoice({
      tenantId, branchId, orderId: order.orderId, orderType: 'dine_in',
      part: part2, partCount: 2, invoiceNo: invoiceNo2, lineInfo,
    })
    const state = await loadOrderEvidence(tenantId, branchId, order.orderId)
    expect(state?.order.commercial).toBe('live')
    expect(state?.evaluation.state).toBe('ready')
    expect(state?.evaluation.coverage.length).toBe(1)

    const board = await readBoard(credential)
    expect(board.ready.filter(number => number === orderNo).length).toBe(1)
    expect(board.preparing.includes(orderNo)).toBe(false)
    expect(board.ready.length).toBe(1)
    const raw = JSON.stringify(board)
    const decodedCursor = Buffer.from(board.cursor, 'base64url').toString('utf8')
    for (const forbidden of [
      invoiceNo1, invoiceNo2, invoice1.saleId, invoice2.saleId,
      part1.partId, part2.partId,
      ...part1.lines.map(line => line.id),
      ...part2.lines.map(line => line.id),
    ]) {
      expect(raw.includes(forbidden)).toBe(false)
      expect(decodedCursor.includes(forbidden)).toBe(false)
    }
  })

  it('AC-099: an unsupported split attempt on a takeaway order retains 409 SPLIT_INELIGIBLE', async () => {
    const tenantId = fixture.a.tenantId
    const branchId = await createFreshBranch()
    const orderNo = nextOrderNo()
    const order = await seedOrder({
      tenantId, branchId, orderNo, orderType: 'takeaway', status: 'open',
      lines: [{ quantity: 1, unitPrice: '2.000' }],
    })
    const [row] = await rows(
      `select updated_at AT TIME ZONE 'UTC' as updated_at
         from restaurant_orders where id = $1`,
      [order.orderId],
    )
    const response = await splitOrder(
      new NextRequest('http://localhost/api/restaurant-orders/' + order.orderId + '/split', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'Idempotency-Key': randomUUID() },
        body: JSON.stringify({
          mode: 'equal', partCount: 2, action: 'preview',
          expectedUpdatedAt: new Date(row?.updated_at as string | Date).toISOString(),
        }),
      }),
      { params: Promise.resolve({ id: order.orderId }) },
    )
    expect(response.status).toBe(409)
    const body = await response.json() as { error?: string; code?: string }
    expect(body.error === 'SPLIT_INELIGIBLE' || body.code === 'SPLIT_INELIGIBLE').toBe(true)
  })

  it('plan §10.4: a 3-way equal split of 1 unit withheld on a single partial part return and fully returned once all three parts return', async () => {
    const tenantId = fixture.a.tenantId
    const branchId = await createFreshBranch()
    const credential = await ensureDisplay(branchId)
    const orderNo = nextOrderNo()
    const order = await seedOrder({
      tenantId, branchId, orderNo, orderType: 'dine_in', status: 'closed',
      lines: [{ quantity: 1, unitPrice: '3.000' }],
    })
    await addBatch({
      tenantId, orderId: order.orderId, batchNo: 1, status: 'ready',
      allocations: [{ lineId: order.lineIds[0]!, quantity: 1, status: 'ready' }],
    })
    const lineInfo = new Map([[order.lineIds[0]!, order.lineRows[0]!]])
    const parts = await activateSplitWithParts(
      tenantId,
      order.orderId,
      [1, 2, 3].map(partNo => ({
        tenantId, branchId, orderId: order.orderId, partNo, mode: 'equal' as const,
        subtotal: '1.000', total: '1.000',
        lines: [{
          orderItemId: order.lineIds[0]!, numerator: '1', denominator: '3',
          postingQuantity: '0.333', grossAmount: '1.000', total: '1.000',
        }],
      })),
    )
    const sales: Array<{ saleId: string; itemIds: Map<string, string> }> = []
    for (let index = 0; index < parts.length; index += 1) {
      const part = parts[index]!
      sales.push(await insertPartInvoice({
        tenantId, branchId, orderId: order.orderId, orderType: 'dine_in',
        part, partCount: 3, invoiceNo: 'INV-CD-THIRD-' + (index + 1) + '-' + orderNo, lineInfo,
      }))
    }

    await insertSplitReturn({
      tenantId, branchId, orderId: order.orderId, orderType: 'dine_in',
      part: parts[0]!, partCount: 3,
      originalSaleId: sales[0]!.saleId, originalItemId: sales[0]!.itemIds.get(parts[0]!.lines[0]!.id)!,
      line: parts[0]!.lines[0]!, orderLine: order.lineRows[0]!,
      invoiceNo: 'RTN-CD-THIRD-1-' + orderNo,
      numerator: '1', denominator: '3', quantity: '-0.333', total: '-1.000',
    })
    const partial = await loadOrderEvidence(tenantId, branchId, order.orderId)
    expect(partial?.order.items[0]?.returnAmbiguous).toBe(true)
    expect(partial?.evaluation.state).toBe('inactive')
    expect(partial?.evaluation.coverage.length).toBe(0)
    expect((await readBoard(credential)).ready.includes(orderNo)).toBe(false)
    expect((await readBoard(credential)).preparing.includes(orderNo)).toBe(false)

    for (let index = 1; index < 3; index += 1) {
      const part = parts[index]!
      const sale = sales[index]!
      await insertSplitReturn({
        tenantId, branchId, orderId: order.orderId, orderType: 'dine_in',
        part, partCount: 3,
        originalSaleId: sale.saleId, originalItemId: sale.itemIds.get(part.lines[0]!.id)!,
        line: part.lines[0]!, orderLine: order.lineRows[0]!,
        invoiceNo: 'RTN-CD-THIRD-' + (index + 1) + '-' + orderNo,
        numerator: '1', denominator: '3', quantity: '-0.333', total: '-1.000',
      })
    }
    const full = await loadOrderEvidence(tenantId, branchId, order.orderId)
    expect(full?.order.items[0]?.returnAmbiguous).toBeUndefined()
    expect(full?.order.items[0]?.returnedQuantity).toBe(1)
    expect(full?.evaluation.state).toBe('inactive')
    expect(full?.evaluation.coverage.length).toBe(0)
    const hidden = await readBoard(credential)
    expect(hidden.ready.includes(orderNo)).toBe(false)
    expect(hidden.preparing.includes(orderNo)).toBe(false)
  })

  it('plan §10.4: returning one 1/1 part of a 2-way split of 2 units leaves one whole equivalent Ready unit', async () => {
    const tenantId = fixture.a.tenantId
    const branchId = await createFreshBranch()
    const credential = await ensureDisplay(branchId)
    const orderNo = nextOrderNo()
    const order = await seedOrder({
      tenantId, branchId, orderNo, orderType: 'dine_in', status: 'closed',
      lines: [{ quantity: 2, unitPrice: '1.000' }],
    })
    await addBatch({
      tenantId, orderId: order.orderId, batchNo: 1, status: 'ready',
      allocations: [{ lineId: order.lineIds[0]!, quantity: 1, status: 'ready' }],
    })
    await addBatch({
      tenantId, orderId: order.orderId, batchNo: 2, status: 'ready',
      allocations: [{ lineId: order.lineIds[0]!, quantity: 1, status: 'ready' }],
    })
    const lineInfo = new Map([[order.lineIds[0]!, order.lineRows[0]!]])
    const parts = await activateSplitWithParts(
      tenantId,
      order.orderId,
      [1, 2].map(partNo => ({
        tenantId, branchId, orderId: order.orderId, partNo, mode: 'equal' as const,
        subtotal: '1.000', total: '1.000',
        lines: [{
          orderItemId: order.lineIds[0]!, numerator: '1', denominator: '1',
          postingQuantity: '1.000', grossAmount: '1.000', total: '1.000',
        }],
      })),
    )
    const sales: Array<{ saleId: string; itemIds: Map<string, string> }> = []
    for (let index = 0; index < parts.length; index += 1) {
      const part = parts[index]!
      sales.push(await insertPartInvoice({
        tenantId, branchId, orderId: order.orderId, orderType: 'dine_in',
        part, partCount: 2, invoiceNo: 'INV-CD-HALF-' + (index + 1) + '-' + orderNo, lineInfo,
      }))
    }
    await insertSplitReturn({
      tenantId, branchId, orderId: order.orderId, orderType: 'dine_in',
      part: parts[0]!, partCount: 2,
      originalSaleId: sales[0]!.saleId, originalItemId: sales[0]!.itemIds.get(parts[0]!.lines[0]!.id)!,
      line: parts[0]!.lines[0]!, orderLine: order.lineRows[0]!,
      invoiceNo: 'RTN-CD-HALF-1-' + orderNo,
      numerator: '1', denominator: '1', quantity: '-1.000', total: '-1.000',
    })
    const state = await loadOrderEvidence(tenantId, branchId, order.orderId)
    expect(state?.evaluation.state).toBe('ready')
    expect(state?.evaluation.coverage.length).toBe(1)
    expect(state?.evaluation.coverage[0]?.coveredQuantity).toBe(1)
    const board = await readBoard(credential)
    expect(board.ready.filter(number => number === orderNo).length).toBe(1)
    expect(board.preparing.includes(orderNo)).toBe(false)
  })

  it('AC-100: voiding a paid delivery split part suspends publication until its replacement part invoice is issued, through a chained second void', async () => {
    const tenantId = fixture.a.tenantId
    const branchId = fixture.a1.branchId
    const credential = await ensureDisplay(branchId)
    const scenario = await createSplitScenario({ deliveryFee: '0.500' })
    const { t7 } = scenario
    const orderId = t7.order.id
    const source = t7.sources[0]!
    await rows('delete from restaurant_order_items where order_id=$1 and id<>$2', [orderId, source.id])
    await rows('update restaurant_order_items set unit_price=1.000, quantity=2 where id=$1', [source.id])
    await rows('update restaurant_orders set subtotal=2.000, total=2.000 where id=$1', [orderId])
    const orderNo = nextOrderNo()
    await rows('update restaurant_orders set order_no=$1 where id=$2', [orderNo, orderId])
    const sourceItemId = source.itemId
    if (!sourceItemId) throw new Error('Missing source itemId')
    const orderLine: OrderLine = {
      id: source.id, itemId: sourceItemId, itemName: source.itemName,
      quantity: 2, unitPrice: '1.000',
    }
    const orderInfo = {
      orderId, orderType: 'delivery',
      orderLines: new Map([[source.id, orderLine]]),
    }
    await addBatch({
      tenantId, orderId, batchNo: 1, status: 'ready',
      allocations: [{ lineId: source.id, quantity: 2, status: 'ready' }],
    })
    const { saved } = await scenario.confirm(undefined, 2)
    const parts = (await rows(
      `select id::text as id, part_no, mode, subtotal::text as subtotal, total::text as total
         from restaurant_bill_parts where order_id=$1 order by part_no`,
      [orderId],
    ))
    expect(parts.length).toBe(2)
    expect(saved.split.parts.length).toBe(2)
    const [part1Row, part2Row] = parts
    const part1 = await readPart(orderId, String(part1Row!.id))
    const part2 = await readPart(orderId, String(part2Row!.id))
    const stateAfterConfirm = await readOrderState(orderId)
    const invoice1Response = await scenario.sale(buildPartBody(part1, stateAfterConfirm.updatedAt, stateAfterConfirm.digest, orderInfo))
    expect(invoice1Response.status).toBe(200)
    const invoice1 = await invoice1Response.json() as { id: string }
    const stateAfterFirst = await readOrderState(orderId)
    const invoice2Response = await scenario.sale(buildPartBody(part2, stateAfterFirst.updatedAt, stateAfterFirst.digest, orderInfo))
    expect(invoice2Response.status).toBe(200)
    const invoice2 = await invoice2Response.json() as { id: string }

    const paidBoard = await readBoard(credential)
    expect(paidBoard.ready.includes(orderNo)).toBe(true)
    expect((await rows('select status from restaurant_orders where id=$1', [orderId]))[0]?.status).toBe('completed')

    const voidRequest = (saleId: string) => new NextRequest(
      'http://localhost/api/sales/' + saleId,
      {
        method: 'PUT',
        headers: {
          'content-type': 'application/json',
          'X-PosPay-Error-Contract': '1',
          'Idempotency-Key': randomUUID(),
        },
        body: JSON.stringify({ voidReason: 'The customer cancelled' }),
      },
    )
    const voided1 = await voidSale(voidRequest(invoice1.id), { params: Promise.resolve({ id: invoice1.id }) })
    expect(voided1.status).toBe(200)
    const replacement1Id = replacementPartId(tenantId, invoice1.id)
    const allPartsAfterVoid1 = await rows(
      `select id::text as id, part_no, mode from restaurant_bill_parts where order_id=$1 order by part_no`,
      [orderId],
    )
    expect(allPartsAfterVoid1.length).toBe(3)
    expect(String(allPartsAfterVoid1[2]?.id)).toBe(replacement1Id)
    expect((await rows('select status from sales where id=$1', [invoice1.id]))[0]?.status).toBe('void')
    expect((await rows('select status from sales where id=$1', [invoice2.id]))[0]?.status).toBe('completed')
    expect((await rows('select status from restaurant_orders where id=$1', [orderId]))[0]?.status).toBe('closed')

    const suspended = await readBoard(credential)
    expect(suspended.ready.includes(orderNo)).toBe(false)
    expect(suspended.preparing.includes(orderNo)).toBe(false)
    const blocked = await loadOrderEvidence(tenantId, branchId, orderId)
    expect(blocked?.order.commercial).toBe('blocked')
    expect(blocked?.evaluation.state).toBe('inactive')

    const stateAfterVoid1 = await readOrderState(orderId)
    const replacement1 = await readPart(orderId, replacement1Id)
    const replacementInvoice1Response = await scenario.sale(
      buildPartBody(replacement1, stateAfterVoid1.updatedAt, stateAfterVoid1.digest, orderInfo),
    )
    expect(replacementInvoice1Response.status).toBe(200)
    const replacementInvoice1 = await replacementInvoice1Response.json() as { id: string }
    const restored = await readBoard(credential)
    expect(restored.ready.filter(number => number === orderNo).length).toBe(1)

    // A second chained void suspends publication again until the second replacement is issued.
    const voided2 = await voidSale(
      voidRequest(replacementInvoice1.id),
      { params: Promise.resolve({ id: replacementInvoice1.id }) },
    )
    expect(voided2.status).toBe(200)
    const replacement2Id = replacementPartId(tenantId, replacementInvoice1.id)
    const allPartsAfterVoid2 = await rows(
      `select id::text as id from restaurant_bill_parts where order_id=$1 order by part_no`,
      [orderId],
    )
    expect(allPartsAfterVoid2.length).toBe(4)
    expect(String(allPartsAfterVoid2[3]?.id)).toBe(replacement2Id)
    const suspendedAgain = await readBoard(credential)
    expect(suspendedAgain.ready.includes(orderNo)).toBe(false)
    expect(suspendedAgain.preparing.includes(orderNo)).toBe(false)
    expect((await loadOrderEvidence(tenantId, branchId, orderId))?.order.commercial).toBe('blocked')

    const stateAfterVoid2 = await readOrderState(orderId)
    const replacement2 = await readPart(orderId, replacement2Id)
    const replacementInvoice2Response = await scenario.sale(
      buildPartBody(replacement2, stateAfterVoid2.updatedAt, stateAfterVoid2.digest, orderInfo),
    )
    expect(replacementInvoice2Response.status).toBe(200)
    const restoredAgain = await readBoard(credential)
    expect(restoredAgain.ready.filter(number => number === orderNo).length).toBe(1)
  })

  it('AC-101: dine-in final split settlement departs earlier batches and only the automatic batch remains eligible', async () => {
    const tenantId = fixture.a.tenantId
    const branchId = fixture.a1.branchId
    const credential = await ensureDisplay(branchId)
    const scenario = await createSplitScenario({})
    const { t7 } = scenario
    const orderId = t7.order.id
    const source = t7.sources[0]!
    await rows('delete from restaurant_order_items where order_id=$1 and id<>$2', [orderId, source.id])
    await rows('update restaurant_order_items set unit_price=1.000, quantity=2 where id=$1', [source.id])
    await rows('update restaurant_orders set subtotal=2.000, total=2.000 where id=$1', [orderId])
    const orderNo = nextOrderNo()
    await rows('update restaurant_orders set order_no=$1 where id=$2', [orderNo, orderId])
    const sourceItemId = source.itemId
    if (!sourceItemId) throw new Error('Missing source itemId')
    const orderLine: OrderLine = {
      id: source.id, itemId: sourceItemId, itemName: source.itemName,
      quantity: 2, unitPrice: '1.000',
    }
    const orderInfo = {
      orderId, orderType: 'dine_in',
      orderLines: new Map([[source.id, orderLine]]),
    }
    const earlierBatchId = await addBatch({
      tenantId, orderId, batchNo: 1, status: 'ready',
      allocations: [{ lineId: source.id, quantity: 1, status: 'ready' }],
    })
    const { saved } = await scenario.confirm(undefined, 2)
    const [part1Row, part2Row] = saved.split.parts
    expect(part1Row && part2Row).toBeTruthy()
    const part1 = await readPart(orderId, part1Row!.id)
    const part2 = await readPart(orderId, part2Row!.id)
    const state0 = await readOrderState(orderId)
    const part1Response = await scenario.sale(
      buildPartBody(part1, state0.updatedAt, state0.digest, orderInfo),
    )
    expect(part1Response.status).toBe(200)
    const state1 = await readOrderState(orderId)
    const part2Response = await scenario.sale(
      buildPartBody(part2, state1.updatedAt, state1.digest, orderInfo),
    )
    expect(part2Response.status).toBe(200)

    const batchRows = await rows(
      `select id::text as id, batch_no, left_screen_at
         from kitchen_orders where restaurant_order_id=$1 order by batch_no`,
      [orderId],
    )
    expect(batchRows.length).toBe(2)
    expect(batchRows[0]?.id).toBe(earlierBatchId)
    expect(batchRows[0]?.left_screen_at === null).toBe(false)
    expect(batchRows[1]?.left_screen_at === null).toBe(true)
    const automaticBatchId = String(batchRows[1]?.id)

    const state = await loadOrderEvidence(tenantId, branchId, orderId)
    expect(state?.order.commercial).toBe('live')
    expect(state?.evaluation.state).toBe('preparing')
    expect(state?.evaluation.coverage.length).toBe(1)
    expect(state?.evaluation.coverage[0]?.kitchenOrderId).toBe(automaticBatchId)
    expect(state?.evaluation.coverage[0]?.restaurantOrderItemId).toBe(source.id)
    const board = await readBoard(credential)
    expect(board.preparing.filter(number => number === orderNo).length).toBe(1)
    expect(board.ready.includes(orderNo)).toBe(false)
  })
})
