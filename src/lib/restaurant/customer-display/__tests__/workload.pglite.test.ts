/** @jest-environment node */
/**
 * Station 021 (T094, Phase 10) — workload, bounded-query, independent-display
 * and repeated-observation evidence on a migrated PGlite database.
 *
 * The suite seeds sixty active eligible orders on branch A1 (mixed takeaway,
 * dine-in and delivery; multi-batch, partial-withdrawal, Preparing and Ready
 * orders), plus distinct active orders on A2 and tenant B's B1. It then checks:
 *   - one snapshot over sixty orders is bounded bulk SQL (no N+1 writes/reads);
 *   - every order is grouped once and only once, with strict tenant/branch
 *     isolation (SC-003, SC-005);
 *   - sixty Ready orders keep the cursor inside its 40..4096 bound;
 *   - twenty repeated polls across two independent A1 displays write nothing,
 *     duplicate no announcement and change sales/orders totals by KWD 0.000
 *     (SC-011);
 *   - targeted revocation of one display leaves its peer fully operational
 *     (AC-118);
 *   - the public evidence/projection helpers never import next-auth.
 */
import { randomBytes, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { PGlite } from '@electric-sql/pglite'
import { and, eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { seedDisplayFixture } from '@/lib/db/test-support/customer-display-fixture'
import { assertGuestBoard } from '@/lib/db/test-support/customer-display-assertions'
import { withTenant } from '@/lib/db/tenant-context'
import { restaurantOrders } from '@/lib/db/schema'
import { authWithCompany } from '@/lib/auth'
import { subMoney } from '@/lib/money'
import { saveDisplayPolicy } from '@/lib/restaurant/customer-display/policy'
import {
  activateDisplayPairing,
  registerCustomerDisplay,
  revokeCustomerDisplay,
} from '@/lib/restaurant/customer-display/pairing'
import type { Portion } from '@/lib/restaurant/customer-display/projection'
import { syncOrderReadiness } from '@/lib/restaurant/customer-display/readiness'
import { kitchenProjection, prepareTicket } from '@/lib/pos/restaurant-kitchen'
import { updateDisplayPolicy } from '@/lib/validation/schemas/customer-display'

let pg: PGlite

type SqlObservation = {
  queryCount: number
  sawSetLocalAppUser: boolean
  sawRepeatableRead: boolean
  sawReadOnly: boolean
  sawWrite: boolean
}

let sqlObservation: SqlObservation = emptyObservation()

function emptyObservation(): SqlObservation {
  return {
    queryCount: 0,
    sawSetLocalAppUser: false,
    sawRepeatableRead: false,
    sawReadOnly: false,
    sawWrite: false,
  }
}

function resetSqlObservation(): void {
  sqlObservation = emptyObservation()
}

// Observe SQL statement kinds and a data-statement count only; never retain
// query text or bound parameters.
function recordSqlStatement(queryOrText: string | { text: string }): void {
  const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
  if (/^\s*set\s+local\s+role\s+app_user(?:\s|;|$)/i.test(text)) {
    sqlObservation.sawSetLocalAppUser = true
  }
  if (/^\s*(?:begin|start\s+transaction|set\s+transaction)\b[\s\S]*\bisolation\s+level\s+repeatable\s+read\b/i.test(text)) {
    sqlObservation.sawRepeatableRead = true
  }
  if (/^\s*(?:begin|start\s+transaction|set\s+transaction)\b[\s\S]*\bread\s+only\b/i.test(text)) {
    sqlObservation.sawReadOnly = true
  }
  if (/^\s*(?:insert|update|delete|merge|truncate|alter|drop|create)\b/i.test(text)) {
    sqlObservation.sawWrite = true
  }
  // Count row-reading or row-writing statements; transaction control and
  // session configuration are tracked by the flags above instead.
  if (/^\s*(?:select|insert|update|delete|merge|with)\b/i.test(text)
    && !/^\s*select\s+set_config\s*\(/i.test(text)) {
    sqlObservation.queryCount += 1
  }
}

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
          ) => {
            recordSqlStatement(queryOrText)
            return client.query(queryOrText, values)
          },
        }
      },
      query: async (
        queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
        values?: unknown[],
      ) => {
        recordSqlStatement(queryOrText)
        return (await base.connect()).query(queryOrText, values)
      },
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

import { GET as getDisplaySnapshot } from '@/app/api/customer-display/snapshot/route'

jest.setTimeout(120000)

const SNAPSHOT_PATH = '/api/customer-display/snapshot'
const DISPLAY_COOKIE_NAME = 'pospay_customer_display'
const CURSOR_HEADER = 'x-customer-display-cursor'
const OPAQUE_CURSOR_PATTERN = /^[A-Za-z0-9_-]{40,4096}$/

const previousEnv = {
  DATABASE_APP_ROLE: process.env.DATABASE_APP_ROLE,
  CUSTOMER_DISPLAY_KEY: process.env.CUSTOMER_DISPLAY_KEY,
}

type Fixture = Awaited<ReturnType<typeof seedDisplayFixture>>
type OrderType = 'takeaway' | 'dine_in' | 'delivery' | 'drive_through'
type SeedLine = { quantity: number; unitPrice: string }
type SeedBatch = {
  batchNo: number
  status: 'pending' | 'preparing' | 'ready'
  createdAt?: string
  items: ReadonlyArray<{
    lineIndex: number
    submittedQuantity: number
    status: Portion['status']
  }>
}
type SeededOrder = {
  orderId: string
  orderNo: string
  orderType: OrderType
  lineIds: string[]
  batchIds: string[]
  allocationIds: string[]
  needsTransition: boolean
}
type ActivatedDisplay = {
  displayId: string
  branchId: string
  credential: string
  deviceRevision: number
}
type FinancialTotals = {
  count: number
  total: string
}

let fixture: Fixture
let ownerA: string
let ownerB: string
let displayA1One: ActivatedDisplay
let displayA1Two: ActivatedDisplay
let displayA2: ActivatedDisplay
let displayB1: ActivatedDisplay
let a1Orders: SeededOrder[]
const itemByTenant = new Map<string, { id: string; name: string }>()

const syntheticKey = () => randomBytes(32).toString('base64')
const asUser = (tenantId: string, id: string) => ({ user: { tenantId, id } })

function formatMills(mills: number): string {
  return Math.floor(mills / 1000) + '.' + String(mills % 1000).padStart(3, '0')
}

function snapshotRequest(options: { credential?: string; cursor?: string } = {}): NextRequest {
  const headers = new Headers()
  if (options.cursor !== undefined) headers.set(CURSOR_HEADER, options.cursor)
  if (options.credential !== undefined) {
    headers.set('cookie', DISPLAY_COOKIE_NAME + '=' + options.credential)
  }
  return new NextRequest('http://localhost' + SNAPSHOT_PATH, { method: 'GET', headers })
}

async function fetchBoard(credential: string, cursor?: string) {
  const response = await getDisplaySnapshot(snapshotRequest({ credential, cursor }))
  expect(response.status).toBe(200)
  expect(response.headers.get('cache-control')).toBe('private, no-store')
  const raw = (await response.json()) as unknown
  return { response, raw, board: assertGuestBoard(raw) }
}

async function tenantMenuItem(tenantId: string): Promise<{ id: string; name: string }> {
  const cached = itemByTenant.get(tenantId)
  if (cached) return cached
  const result = await pg.query<{ id: string; name: string }>(
    `select id::text as id, name
       from items
      where tenant_id = $1
      order by id asc
      limit 1`,
    [tenantId],
  )
  const item = result.rows[0]
  if (!item) throw new Error('Missing menu item')
  itemByTenant.set(tenantId, item)
  return item
}

async function seedOrder(options: {
  tenantId: string
  branchId: string
  actorId: string
  orderNo: string
  orderType: OrderType
  status: 'open' | 'closed'
  lines: readonly SeedLine[]
  batches: readonly SeedBatch[]
  withdrawFirstAllocation?: boolean
}): Promise<SeededOrder> {
  const {
    tenantId, branchId, actorId, orderNo, orderType, status,
    lines, batches, withdrawFirstAllocation = false,
  } = options
  const item = await tenantMenuItem(tenantId)
  const orderId = randomUUID()
  const subtotalMills = lines.reduce(
    (sum, line) => sum + Math.round(Number(line.unitPrice) * 1000) * line.quantity,
    0,
  )
  const subtotal = formatMills(subtotalMills)
  const deliveryState = orderType === 'delivery' ? 'manual' : 'unclassified'
  const decisionRevision = orderType === 'delivery' ? 1 : 0
  const acceptedAt = orderType === 'delivery' ? new Date().toISOString() : null
  const deliveryFee = '0.000'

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
        subtotal, total, discount_amount, tax_amount, tip_amount, delivery_fee,
        created_by, delivery_policy_state, delivery_decision_revision, delivery_accepted_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,'0.000','0.000','0.000',$10,$11,$12,$13,$14)`,
    [
      orderId, tenantId, branchId, tableId, orderNo, orderType, status,
      subtotal, subtotal, deliveryFee, actorId,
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
  for (const line of lines) {
    const lineId = randomUUID()
    lineIds.push(lineId)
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
      [batchId, tenantId, orderId, batch.batchNo, batch.status, createdAt],
    )
    for (const allocation of batch.items) {
      const lineId = lineIds[allocation.lineIndex]
      if (!lineId) throw new Error('Kitchen allocation line index out of range')
      const allocationId = randomUUID()
      allocationIds.push(allocationId)
      await pg.query(
        `insert into kitchen_order_items
           (id, tenant_id, kitchen_order_id, restaurant_order_item_id, submitted_quantity, status)
         values ($1,$2,$3,$4,$5,$6)`,
        [
          allocationId, tenantId, batchId, lineId,
          allocation.submittedQuantity, allocation.status,
        ],
      )
    }
  }

  if (withdrawFirstAllocation) {
    const lineId = lineIds[0]
    const allocationId = allocationIds[0]
    const line = lines[0]
    if (!lineId || !allocationId || !line) throw new Error('Missing withdrawal target')
    await pg.query(
      `insert into restaurant_order_item_voids
         (tenant_id, branch_id, correction_id, restaurant_order_id,
          restaurant_order_item_id, kitchen_order_item_id, quantity,
          unit_price, value, reason, voided_by, voided_at)
       values ($1,$2,$3,$4,$5,$6,1,$7,$7,'Partial withdrawal',$8,now())`,
      [
        tenantId, branchId, randomUUID(), orderId,
        lineId, allocationId, line.unitPrice, actorId,
      ],
    )
    // Match real partial withdrawal: reduce the line and reprice the order while
    // the kitchen allocation keeps its submitted quantity and the void offsets it.
    await pg.query(
      `update restaurant_order_items
          set quantity = quantity - 1
        where tenant_id = $1 and id = $2`,
      [tenantId, lineId],
    )
    const netTotal = formatMills(subtotalMills - Math.round(Number(line.unitPrice) * 1000))
    await pg.query(
      `update restaurant_orders
          set subtotal = $3, total = $3
        where tenant_id = $1 and id = $2`,
      [tenantId, orderId, netTotal],
    )
  }

  return {
    orderId, orderNo, orderType, lineIds, batchIds, allocationIds,
    needsTransition: batches.some(batch =>
      batch.items.some(allocation => allocation.status !== 'ready')),
  }
}

async function enableBranchPolicy(
  tenantId: string,
  ownerId: string,
  branchId: string,
): Promise<void> {
  await withTenant(asUser(tenantId, ownerId), db =>
    saveDisplayPolicy(db, tenantId, ownerId, updateDisplayPolicy.parse({
      branchId,
      enabled: true,
      orderTypes: ['takeaway', 'dine_in', 'delivery'],
      expectedRevision: 0,
    })),
  )
}

async function pairDisplay(
  tenantId: string,
  ownerId: string,
  branchId: string,
  label: string,
): Promise<ActivatedDisplay> {
  const issued = await withTenant(asUser(tenantId, ownerId), db =>
    registerCustomerDisplay(db, tenantId, ownerId, {
      branchId,
      label,
      expectedPolicyRevision: 1,
    }),
  )
  const activated = await activateDisplayPairing(issued.pairing)
  if (!activated) throw new Error('Display activation failed')
  return {
    displayId: issued.display.id,
    branchId,
    credential: activated.credential,
    deviceRevision: activated.display.deviceRevision,
  }
}

async function markOrderReady(
  tenantId: string,
  actorId: string,
  branchId: string,
  orderId: string,
): Promise<void> {
  await withTenant(asUser(tenantId, actorId), async db => {
    const [parent] = await db
      .select()
      .from(restaurantOrders)
      .where(and(eq(restaurantOrders.tenantId, tenantId), eq(restaurantOrders.id, orderId)))
      .limit(1)
    if (!parent) throw new Error('Order not found for kitchen preparation')
    const projection = await kitchenProjection(db, parent, true, true)
    for (const batch of projection.kitchenOrders) {
      const outcome = await prepareTicket(db, projection, batch, 'all_ready')
      if (outcome.outcome === 'failed') throw new Error('Kitchen preparation failed')
    }
    await syncOrderReadiness(db, tenantId, branchId, orderId)
  })
}

async function readFinancialTotals(
  tenantId: string,
  branchId: string,
): Promise<{ sales: FinancialTotals; orders: FinancialTotals }> {
  const sales = await pg.query<FinancialTotals>(
    `select count(*)::int as count,
            coalesce(sum(total), 0)::numeric(14,3)::text as total
       from sales
      where tenant_id = $1 and branch_id = $2`,
    [tenantId, branchId],
  )
  const orders = await pg.query<FinancialTotals>(
    `select count(*)::int as count,
            coalesce(sum(total), 0)::numeric(14,3)::text as total
       from restaurant_orders
      where tenant_id = $1 and branch_id = $2`,
    [tenantId, branchId],
  )
  const salesTotals = sales.rows[0]
  const orderTotals = orders.rows[0]
  if (!salesTotals || !orderTotals) throw new Error('Missing financial totals')
  return { sales: salesTotals, orders: orderTotals }
}

function expectBoardOrdering(board: { preparing: string[]; ready: string[] }): void {
  expect(new Set(board.preparing).size).toBe(board.preparing.length)
  expect(new Set(board.ready).size).toBe(board.ready.length)
  const preparing = new Set(board.preparing)
  expect(board.ready.some(number => preparing.has(number))).toBe(false)
}

function buildA1Specification(index: number): {
  orderType: OrderType
  status: 'open' | 'closed'
  lines: SeedLine[]
  batches: SeedBatch[]
  withdrawFirstAllocation: boolean
} {
  const mode = index % 6
  if (mode === 0) {
    return {
      orderType: 'takeaway', status: 'open',
      lines: [{ quantity: 1, unitPrice: '1.000' }],
      batches: [{
        batchNo: 1, status: 'preparing',
        items: [{ lineIndex: 0, submittedQuantity: 1, status: 'preparing' }],
      }],
      withdrawFirstAllocation: false,
    }
  }
  if (mode === 1) {
    return {
      orderType: 'takeaway', status: 'closed',
      lines: [{ quantity: 1, unitPrice: '1.000' }],
      batches: [{
        batchNo: 1, status: 'ready',
        items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }],
      }],
      withdrawFirstAllocation: false,
    }
  }
  if (mode === 2) {
    return {
      orderType: 'dine_in', status: 'open',
      lines: [{ quantity: 2, unitPrice: '1.000' }],
      batches: [
        {
          batchNo: 1, status: 'ready', createdAt: '2026-12-22T10:00:00.000Z',
          items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }],
        },
        {
          batchNo: 2, status: 'preparing', createdAt: '2026-12-22T10:05:00.000Z',
          items: [{ lineIndex: 0, submittedQuantity: 1, status: 'preparing' }],
        },
      ],
      withdrawFirstAllocation: false,
    }
  }
  if (mode === 3) {
    return {
      orderType: 'delivery', status: 'closed',
      lines: [{ quantity: 1, unitPrice: '1.000' }],
      batches: [{
        batchNo: 1, status: 'ready',
        items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }],
      }],
      withdrawFirstAllocation: false,
    }
  }
  if (mode === 4) {
    return {
      orderType: 'takeaway', status: 'closed',
      lines: [{ quantity: 2, unitPrice: '1.000' }],
      batches: [{
        batchNo: 1, status: 'ready',
        items: [{ lineIndex: 0, submittedQuantity: 2, status: 'ready' }],
      }],
      withdrawFirstAllocation: true,
    }
  }
  return {
    orderType: 'dine_in', status: 'open',
    lines: [{ quantity: 1, unitPrice: '1.000' }],
    batches: [{
      batchNo: 1, status: 'pending',
      items: [{ lineIndex: 0, submittedQuantity: 1, status: 'pending' }],
    }],
    withdrawFirstAllocation: false,
  }
}

beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  process.env.CUSTOMER_DISPLAY_KEY = syntheticKey()
  pg = await createMigratedPglite()
  fixture = await seedDisplayFixture(pg)
  ownerA = fixture.cashier
  ownerB = fixture.roles[1].owner

  // Cancel the fixture's legacy unpaid pending order on each used branch so the
  // workload counts contain only the orders this suite seeds.
  const legacyTargets: ReadonlyArray<{ tenantId: string; branchId: string; orderNo: string }> = [
    { tenantId: fixture.a.tenantId, branchId: fixture.a1.branchId, orderNo: 'RO-000001' },
    { tenantId: fixture.a.tenantId, branchId: fixture.a2.branchId, orderNo: 'RO-000002' },
    { tenantId: fixture.b.tenantId, branchId: fixture.b1.branchId, orderNo: 'RO-000003' },
  ]
  for (const target of legacyTargets) {
    await pg.query(
      `update restaurant_orders o
          set status = 'cancelled'
        where o.tenant_id = $1 and o.branch_id = $2
          and o.order_no = $3
          and not exists (
            select 1 from sales s
             where s.tenant_id = o.tenant_id and s.restaurant_order_id = o.id
          )`,
      [target.tenantId, target.branchId, target.orderNo],
    )
  }

  a1Orders = []
  for (let index = 0; index < 60; index += 1) {
    const spec = buildA1Specification(index)
    const orderNo = 'RO-010' + String(index + 1).padStart(3, '0')
    const seeded = await seedOrder({
      tenantId: fixture.a.tenantId,
      branchId: fixture.a1.branchId,
      actorId: ownerA,
      orderNo,
      orderType: spec.orderType,
      status: spec.status,
      lines: spec.lines,
      batches: spec.batches,
      withdrawFirstAllocation: spec.withdrawFirstAllocation,
    })
    a1Orders.push(seeded)
  }

  const otherOrders: SeededOrder[] = []
  for (const [branchId, prefix, tenantId, actorId, orderType] of [
    [fixture.a2.branchId, 'RO-020', fixture.a.tenantId, ownerA, 'takeaway'],
    [fixture.b1.branchId, 'RO-030', fixture.b.tenantId, ownerB, 'takeaway'],
  ] as const) {
    for (let offset = 0; offset < 2; offset += 1) {
      const seeded = await seedOrder({
        tenantId,
        branchId,
        actorId,
        orderNo: prefix + String(offset + 1).padStart(3, '0'),
        orderType,
        status: offset === 0 ? 'closed' : 'open',
        lines: [{ quantity: 1, unitPrice: '1.000' }],
        batches: [{
          batchNo: 1,
          status: offset === 0 ? 'ready' : 'preparing',
          items: [{
            lineIndex: 0,
            submittedQuantity: 1,
            status: offset === 0 ? 'ready' : 'preparing',
          }],
        }],
      })
      otherOrders.push(seeded)
    }
  }

  await withTenant(asUser(fixture.a.tenantId, ownerA), async db => {
    for (const order of a1Orders) {
      await syncOrderReadiness(db, fixture.a.tenantId, fixture.a1.branchId, order.orderId)
    }
    for (const order of otherOrders.filter(order => order.orderNo.startsWith('RO-020'))) {
      await syncOrderReadiness(db, fixture.a.tenantId, fixture.a2.branchId, order.orderId)
    }
  })
  await withTenant(asUser(fixture.b.tenantId, ownerB), async db => {
    for (const order of otherOrders.filter(order => order.orderNo.startsWith('RO-030'))) {
      await syncOrderReadiness(db, fixture.b.tenantId, fixture.b1.branchId, order.orderId)
    }
  })

  await enableBranchPolicy(fixture.a.tenantId, ownerA, fixture.a1.branchId)
  displayA1One = await pairDisplay(fixture.a.tenantId, ownerA, fixture.a1.branchId, 'Workload A1 One')
  displayA1Two = await pairDisplay(fixture.a.tenantId, ownerA, fixture.a1.branchId, 'Workload A1 Two')

  await enableBranchPolicy(fixture.a.tenantId, ownerA, fixture.a2.branchId)
  displayA2 = await pairDisplay(fixture.a.tenantId, ownerA, fixture.a2.branchId, 'Workload A2')

  await enableBranchPolicy(fixture.b.tenantId, ownerB, fixture.b1.branchId)
  displayB1 = await pairDisplay(fixture.b.tenantId, ownerB, fixture.b1.branchId, 'Workload B1')
})

beforeEach(() => {
  jest.clearAllMocks()
  resetSqlObservation()
  ;(authWithCompany as jest.Mock).mockReset()
  ;(authWithCompany as jest.Mock).mockResolvedValue(null)
})

afterAll(async () => {
  if (previousEnv.DATABASE_APP_ROLE === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = previousEnv.DATABASE_APP_ROLE
  if (previousEnv.CUSTOMER_DISPLAY_KEY === undefined) delete process.env.CUSTOMER_DISPLAY_KEY
  else process.env.CUSTOMER_DISPLAY_KEY = previousEnv.CUSTOMER_DISPLAY_KEY
  await pg?.close()
})

describe('restaurant customer display workload evidence (T094)', () => {
  it('T094: one snapshot over 60 active orders uses bounded bulk SQL inside the restricted read-only transaction', async () => {
    resetSqlObservation()
    const { board } = await fetchBoard(displayA1One.credential)
    // queryCount counts data queries (no BEGIN/SET LOCAL/set_config/COMMIT/RESET); constant at 60 orders.
    expect(sqlObservation.queryCount <= 15).toBe(true)
    expect(sqlObservation.queryCount >= 1).toBe(true)
    expect(sqlObservation.sawSetLocalAppUser).toBe(true)
    expect(sqlObservation.sawRepeatableRead).toBe(true)
    expect(sqlObservation.sawReadOnly).toBe(true)
    expect(sqlObservation.sawWrite).toBe(false)
    expect(board.preparing.length + board.ready.length).toBe(60)
    expect(board.announcements).toEqual([])
    expect(authWithCompany).not.toHaveBeenCalled()
  })

  it('T094: 60 active orders are grouped once per list with strict tenant and branch isolation (SC-003, SC-005)', async () => {
    const a1Board = (await fetchBoard(displayA1One.credential)).board
    expectBoardOrdering(a1Board)
    expect(a1Board.preparing.length + a1Board.ready.length).toBe(60)
    const a1Visible = new Set([...a1Board.preparing, ...a1Board.ready])
    expect(a1Visible.size).toBe(60)
    const a1Expected = new Set(a1Orders.map(order => order.orderNo))
    expect([...a1Visible].sort()).toEqual([...a1Expected].sort())
    expect(a1Board.preparing.length > 0 && a1Board.ready.length > 0).toBe(true)

    const a2Board = (await fetchBoard(displayA2.credential)).board
    expectBoardOrdering(a2Board)
    expect(a2Board.preparing.length + a2Board.ready.length).toBe(2)
    expect([...a2Board.preparing, ...a2Board.ready].every(number => number.startsWith('RO-020'))).toBe(true)

    const b1Board = (await fetchBoard(displayB1.credential)).board
    expectBoardOrdering(b1Board)
    expect(b1Board.preparing.length + b1Board.ready.length).toBe(2)
    expect([...b1Board.preparing, ...b1Board.ready].every(number => number.startsWith('RO-030'))).toBe(true)

    const a2Visible = new Set([...a2Board.preparing, ...a2Board.ready])
    const b1Visible = new Set([...b1Board.preparing, ...b1Board.ready])
    expect([...a1Visible].some(number => a2Visible.has(number) || b1Visible.has(number))).toBe(false)
    expect([...a2Visible].some(number => a1Visible.has(number))).toBe(false)
    expect([...b1Visible].some(number => a1Visible.has(number))).toBe(false)
  })

  it('T094: all 60 Ready orders keep a valid guest board and an opaque cursor strictly inside 40..4096 characters', async () => {
    for (const order of a1Orders) {
      if (!order.needsTransition) continue
      await markOrderReady(
        fixture.a.tenantId,
        ownerA,
        fixture.a1.branchId,
        order.orderId,
      )
    }

    resetSqlObservation()
    const { board } = await fetchBoard(displayA1One.credential)
    expect(sqlObservation.sawWrite).toBe(false)
    expect(sqlObservation.sawReadOnly).toBe(true)
    expect(board.preparing).toEqual([])
    expect(board.ready.length).toBe(60)
    expectBoardOrdering(board)
    const cursorLength = board.cursor.length
    expect(cursorLength > 40).toBe(true)
    expect(cursorLength < 4096).toBe(true)
    expect(OPAQUE_CURSOR_PATTERN.test(board.cursor)).toBe(true)
    expect(new Set(board.ready).size).toBe(60)
  })

  it('T094: 20 repeated polls across two independent A1 displays stay write-free and preserve KWD 0.000 financial totals (AC-118, SC-011)', async () => {
    const before = await readFinancialTotals(fixture.a.tenantId, fixture.a1.branchId)

    const baselineOne = await fetchBoard(displayA1One.credential)
    expect(baselineOne.board.announcements).toEqual([])
    expect(baselineOne.board.ready.length).toBe(60)
    let cursorOne = baselineOne.board.cursor

    const baselineTwo = await fetchBoard(displayA1Two.credential)
    expect(baselineTwo.board.announcements).toEqual([])
    expect(baselineTwo.board.ready.length).toBe(60)
    let cursorTwo = baselineTwo.board.cursor

    for (let poll = 0; poll < 20; poll += 1) {
      const useFirst = poll % 2 === 0
      const display = useFirst ? displayA1One : displayA1Two
      const cursor = useFirst ? cursorOne : cursorTwo
      resetSqlObservation()
      const { board } = await fetchBoard(display.credential, cursor)
      expect(sqlObservation.sawWrite).toBe(false)
      expect(sqlObservation.sawReadOnly).toBe(true)
      expect(board.announcements).toEqual([])
      expect(board.ready.length).toBe(60)
      expectBoardOrdering(board)
      if (useFirst) cursorOne = board.cursor
      else cursorTwo = board.cursor
    }

    const after = await readFinancialTotals(fixture.a.tenantId, fixture.a1.branchId)
    expect(after.sales.count).toBe(before.sales.count)
    expect(after.sales.total).toBe(before.sales.total)
    expect(after.orders.count).toBe(before.orders.count)
    expect(after.orders.total).toBe(before.orders.total)
    expect(subMoney(after.sales.total, before.sales.total, 'KWD')).toBe('0.000')
    expect(subMoney(after.orders.total, before.orders.total, 'KWD')).toBe('0.000')
  })

  it('T094: targeted revocation of one A1 display returns 401 while its peer keeps serving the full 60-order board (AC-118)', async () => {
    const revoked = await withTenant(
      asUser(fixture.a.tenantId, ownerA),
      db => revokeCustomerDisplay(db, fixture.a.tenantId, ownerA, displayA1One.displayId, {
        branchId: fixture.a1.branchId,
        expectedDeviceRevision: displayA1One.deviceRevision,
      }),
    )
    expect(revoked.state).toBe('revoked')

    resetSqlObservation()
    const unauthorized = await getDisplaySnapshot(snapshotRequest({ credential: displayA1One.credential }))
    expect(unauthorized.status).toBe(401)
    expect(unauthorized.headers.get('cache-control')).toBe('private, no-store')
    const refusal = await unauthorized.json() as { status?: number; code?: string; error?: string }
    expect(refusal.code).toBe('CUSTOMER_DISPLAY_UNAUTHORIZED')
    expect(refusal.error).toBe('CUSTOMER_DISPLAY_UNAUTHORIZED')
    expect(sqlObservation.sawWrite).toBe(false)

    resetSqlObservation()
    const peer = await fetchBoard(displayA1Two.credential)
    expect(sqlObservation.sawWrite).toBe(false)
    expect(peer.board.ready.length).toBe(60)
    expect(peer.board.preparing).toEqual([])
    expectBoardOrdering(peer.board)
    expect(new Set([...peer.board.ready, ...peer.board.preparing]).size).toBe(60)
  })

  it('T094: the public evidence and projection helpers never import next-auth', () => {
    const files = [
      path.join(process.cwd(), 'src', 'lib', 'restaurant', 'customer-display', 'evidence.ts'),
      path.join(process.cwd(), 'src', 'lib', 'restaurant', 'customer-display', 'projection.ts'),
    ]
    for (const file of files) {
      const source = readFileSync(file, 'utf8')
      expect(source.includes('next-auth')).toBe(false)
      expect(source.includes("from '@/lib/auth'")).toBe(false)
    }
  })
})
