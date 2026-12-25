/** @jest-environment node */
import { randomBytes, randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import type { PGlite } from '@electric-sql/pglite'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { seedDisplayFixture } from '@/lib/db/test-support/customer-display-fixture'
import { withTenant, type TenantDb } from '@/lib/db/tenant-context'
import { restaurantOrderItems, restaurantOrders } from '@/lib/db/schema'
import { authWithCompany } from '@/lib/auth'
import type { Bill } from '@/lib/pos/restaurant-bill'
import {
  kitchenProjection,
  prepareLine,
  prepareTicket,
  refreshTicket,
  settleKitchen,
  submitHeld,
  withdraw,
} from '@/lib/pos/restaurant-kitchen'
import type { RestaurantOrderType } from '@/lib/pos/restaurant-order-type-policy'
import { POST as addOrderItemRoute } from '@/app/api/restaurant-orders/[id]/items/route'
import {
  DELETE as deleteOrderItemRoute,
  PUT as updateOrderItemRoute,
} from '@/app/api/restaurant-orders/[id]/items/[itemId]/route'
import { PUT as updateKitchenItemRoute } from '@/app/api/kitchen-orders/[id]/items/[itemId]/route'
import { loadCustomerDisplayEvidence, loadSingleOrderEvidence } from '../evidence'
import {
  evaluateOrderReadiness,
  projectPreparation,
  type Portion,
} from '../projection'
import { syncOrderReadiness } from '../readiness'
import { buildGuestBoardSnapshot } from '../snapshot'

jest.setTimeout(120000)

let pg: PGlite
let capturedSql: string[] | null = null

function recordSql(queryOrText: string | { text: string }): void {
  if (!capturedSql) return
  capturedSql.push(typeof queryOrText === 'string' ? queryOrText : queryOrText.text)
}

async function captureSql<T>(run: () => Promise<T>): Promise<{ result: T; statements: readonly string[] }> {
  const statements: string[] = []
  capturedSql = statements
  try {
    return { result: await run(), statements }
  } finally {
    capturedSql = null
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
            recordSql(queryOrText)
            return client.query(queryOrText, values)
          },
        }
      },
      query: async (
        queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
        values?: unknown[],
      ) => {
        recordSql(queryOrText)
        return (await base.connect()).query(queryOrText, values)
      },
    }
  }
  return { getSharedPool: pool, getTenantPool: pool, closeSharedPool: jest.fn() }
})
jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(async (session: { user: { id: string } }) => session.user.id),
}))
jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
  invalidateStorageCache: jest.fn(),
}))
jest.mock('@/lib/websocket/broadcast', () => ({
  logAndBroadcast: jest.fn(),
  broadcastChange: jest.fn(),
}))
jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
  logWarning: jest.fn(),
}))

const previousAppRole = process.env.DATABASE_APP_ROLE
const previousDisplayKey = process.env.CUSTOMER_DISPLAY_KEY

type Fixture = Awaited<ReturnType<typeof seedDisplayFixture>>
type OrderLineSpec = { quantity: number; unitPrice: string }
type SeedBatchSpec = {
  batchNo: number
  status: Portion['status']
  createdAt: string
  items: ReadonlyArray<{
    lineIndex: number
    submittedQuantity: number
    status: Portion['status']
  }>
}
type SeedOrderOptions = {
  tenantId: string
  branchId: string
  orderNo: string
  orderType?: RestaurantOrderType
  status?: 'open' | 'closed' | 'completed' | 'cancelled'
  lines: readonly OrderLineSpec[]
  batches?: readonly SeedBatchSpec[]
}
type ReadinessRow = {
  preparation_revision: string
  ready_cycle: string
  ready_since: string | null
  evaluated_at: string
  coverage_digest: string
}
type ReadinessSnapshot = {
  preparationRevision: number
  readyCycle: number
  readySince: string | null
  evaluatedAt: string
  coverageDigest: string
}
type KitchenProjection = Awaited<ReturnType<typeof kitchenProjection>>
type KitchenBatch = KitchenProjection['kitchenOrders'][number]
type KitchenItem = KitchenBatch['items'][number]

let fixture: Fixture
let branchSequence = 0
const itemByTenant = new Map<string, { id: string; name: string }>()

const asUser = (tenantId: string, id: string) => ({ user: { tenantId, id } })

async function createRestaurantBranch(tenantId: string): Promise<string> {
  const code = 'CDR' + String(++branchSequence).padStart(4, '0')
  const activity = await pg.query<{ id: string }>(
    `select id::text
       from activities
      where tenant_id = $1 and business_type = 'restaurant' and is_default = true
      limit 1`,
    [tenantId],
  )
  expect(activity.rows.length).toBe(1)
  const branchId = randomUUID()
  await pg.query(
    `insert into branches (id, tenant_id, activity_id, code, name, is_default, is_active, kitchen_output)
     values ($1, $2, $3, $4, $5, false, true, 'kds')`,
    [branchId, tenantId, activity.rows[0]?.id, code, code],
  )
  return branchId
}

async function tenantMenuItem(tenantId: string): Promise<{ id: string; name: string }> {
  const cached = itemByTenant.get(tenantId)
  if (cached) return cached
  const result = await pg.query<{ id: string; name: string }>(
    `select id::text, name
       from items
      where tenant_id = $1
      order by id
      limit 1`,
    [tenantId],
  )
  expect(result.rows.length).toBe(1)
  const item = result.rows[0]
  if (!item) throw new Error(`Missing menu item for tenant ${tenantId}`)
  itemByTenant.set(tenantId, item)
  return item
}

async function seedOrder(options: SeedOrderOptions) {
  const {
    tenantId,
    branchId,
    orderNo,
    orderType = 'takeaway',
    status = 'open',
    lines,
    batches = [],
  } = options
  const orderId = randomUUID()
  const menuItem = await tenantMenuItem(tenantId)
  let tableId: string | null = null

  if (orderType === 'dine_in') {
    tableId = randomUUID()
    await pg.query(
      `insert into restaurant_tables (id, tenant_id, name, status)
       values ($1, $2, $3, 'occupied')`,
      [tableId, tenantId, 'T-' + orderNo.slice(-6) + '-' + tableId.slice(0, 4)],
    )
  }

  await pg.query(
    `insert into restaurant_orders
       (id, tenant_id, branch_id, table_id, order_no, order_type, status)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [orderId, tenantId, branchId, tableId, orderNo, orderType, status],
  )

  const lineIds: string[] = []
  for (const line of lines) {
    const lineId = randomUUID()
    lineIds.push(lineId)
    await pg.query(
      `insert into restaurant_order_items
         (id, tenant_id, order_id, item_id, item_name, quantity, unit_price)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [lineId, tenantId, orderId, menuItem.id, menuItem.name, line.quantity, line.unitPrice],
    )
  }

  const batchIds: string[] = []
  const allocationIds: string[] = []
  for (const batch of batches) {
    const batchId = randomUUID()
    batchIds.push(batchId)
    await pg.query(
      `insert into kitchen_orders
         (id, tenant_id, restaurant_order_id, batch_no, status, created_at, updated_at)
       values ($1, $2, $3, $4, $5, $6::timestamptz, $6::timestamptz)`,
      [batchId, tenantId, orderId, batch.batchNo, batch.status, batch.createdAt],
    )
    for (const allocation of batch.items) {
      const allocationId = randomUUID()
      allocationIds.push(allocationId)
      await pg.query(
        `insert into kitchen_order_items
           (id, tenant_id, kitchen_order_id, restaurant_order_item_id, submitted_quantity, status)
         values ($1, $2, $3, $4, $5, $6)`,
        [
          allocationId,
          tenantId,
          batchId,
          lineIds[allocation.lineIndex],
          allocation.submittedQuantity,
          allocation.status,
        ],
      )
    }
  }

  return { orderId, lineIds, batchIds, allocationIds }
}

async function addOrderLine(
  tenantId: string,
  orderId: string,
  quantity: number,
  unitPrice: string,
): Promise<string> {
  const menuItem = await tenantMenuItem(tenantId)
  const lineId = randomUUID()
  await pg.query(
    `insert into restaurant_order_items
       (id, tenant_id, order_id, item_id, item_name, quantity, unit_price)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [lineId, tenantId, orderId, menuItem.id, menuItem.name, quantity, unitPrice],
  )
  return lineId
}

async function removeOrderLine(tenantId: string, orderId: string, lineId: string): Promise<void> {
  await pg.query(
    'delete from restaurant_order_items where tenant_id = $1 and order_id = $2 and id = $3',
    [tenantId, orderId, lineId],
  )
}

async function findReadiness(
  tenantId: string,
  branchId: string,
  orderId: string,
): Promise<ReadinessSnapshot | null> {
  const result = await pg.query<ReadinessRow>(
    `select preparation_revision::text as preparation_revision,
            ready_cycle::text as ready_cycle,
            ready_since::text as ready_since,
            evaluated_at::text as evaluated_at,
            coverage_digest
       from restaurant_customer_display_readiness
      where tenant_id = $1 and branch_id = $2 and order_id = $3`,
    [tenantId, branchId, orderId],
  )
  const row = result.rows[0]
  if (!row) return null
  return {
    preparationRevision: Number(row.preparation_revision),
    readyCycle: Number(row.ready_cycle),
    readySince: row.ready_since,
    evaluatedAt: row.evaluated_at,
    coverageDigest: row.coverage_digest,
  }
}

async function requireReadiness(
  tenantId: string,
  branchId: string,
  orderId: string,
): Promise<ReadinessSnapshot> {
  const row = await findReadiness(tenantId, branchId, orderId)
  if (!row) throw new Error(`Missing readiness row for order ${orderId}`)
  return row
}

function expectSameReadiness(actual: ReadinessSnapshot, expected: ReadinessSnapshot): void {
  expect(actual.preparationRevision).toBe(expected.preparationRevision)
  expect(actual.readyCycle).toBe(expected.readyCycle)
  expect(actual.readySince === expected.readySince).toBe(true)
  expect(actual.evaluatedAt === expected.evaluatedAt).toBe(true)
  expect(actual.coverageDigest === expected.coverageDigest).toBe(true)
}

function signIn(tenantId: string, userId: string): void {
  ;(authWithCompany as jest.Mock).mockResolvedValue({
    user: {
      id: userId,
      tenantId,
      tenantSlug: 'kitchen-a',
      role: 'owner',
      mode: 'company',
      isOwner: true,
      businessType: 'restaurant',
    },
  })
}

function routeRequest(path: string, method: string, body: unknown): NextRequest {
  return new NextRequest(`http://localhost/api/${path}`, {
    method,
    headers: { 'content-type': 'application/json', 'Idempotency-Key': randomUUID() },
    body: JSON.stringify(body),
  })
}

async function currentOrderVersion(tenantId: string, orderId: string): Promise<string> {
  const result = await pg.query<{ updated_at: string }>(
    `select to_char(updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as updated_at
       from restaurant_orders
      where tenant_id = $1 and id = $2`,
    [tenantId, orderId],
  )
  const version = result.rows[0]?.updated_at
  if (!version) throw new Error(`Missing order version for ${orderId}`)
  return version
}

async function menuItemSellingPrice(tenantId: string, itemId: string): Promise<string> {
  const result = await pg.query<{ selling_price: string }>(
    `select selling_price::text as selling_price
       from items
      where tenant_id = $1 and id = $2`,
    [tenantId, itemId],
  )
  const price = result.rows[0]?.selling_price
  if (!price) throw new Error(`Missing selling price for item ${itemId}`)
  return price
}

async function countReadiness(tenantId: string, branchId: string, orderId: string): Promise<number> {
  const result = await pg.query<{ count: number }>(
    `select count(*)::int as count
       from restaurant_customer_display_readiness
      where tenant_id = $1 and branch_id = $2 and order_id = $3`,
    [tenantId, branchId, orderId],
  )
  return Number(result.rows[0]?.count ?? 0)
}

async function loadBill(db: TenantDb, tenantId: string, orderId: string): Promise<Bill> {
  const [bill] = await db.select().from(restaurantOrders).where(and(
    eq(restaurantOrders.tenantId, tenantId),
    eq(restaurantOrders.id, orderId),
  )).limit(1)
  if (!bill) throw new Error(`Missing restaurant order ${orderId}`)
  return bill
}

function requireBatch(projection: KitchenProjection, batchId: string): KitchenBatch {
  const batch = projection.kitchenOrders.find(entry => entry.id === batchId)
  if (!batch) throw new Error(`Missing kitchen batch ${batchId}`)
  return batch
}

function requireAllocation(batch: KitchenBatch, lineId: string): KitchenItem {
  const allocation = batch.items.find(entry => entry.restaurantOrderItemId === lineId)
  if (!allocation) throw new Error(`Missing kitchen allocation for line ${lineId}`)
  return allocation
}

async function submitOrder(
  tenantId: string,
  userId: string,
  orderId: string,
): Promise<{ batchId: string }> {
  return withTenant(asUser(tenantId, userId), async db => {
    const bill = await loadBill(db, tenantId, orderId)
    const result = await submitHeld(db, bill)
    if (!result.batch) throw new Error(`Expected a new kitchen batch for order ${orderId}`)
    return { batchId: result.batch.id }
  })
}

async function prepareTicketFor(
  tenantId: string,
  userId: string,
  orderId: string,
  batchId: string,
  action: 'all_ready' | 'mark_served',
) {
  return withTenant(asUser(tenantId, userId), async db => {
    const bill = await loadBill(db, tenantId, orderId)
    const projection = await kitchenProjection(db, bill)
    const batch = requireBatch(projection, batchId)
    return prepareTicket(db, projection, batch, action)
  })
}

async function syncOrder(
  tenantId: string,
  userId: string,
  branchId: string,
  orderId: string,
): Promise<void> {
  await withTenant(asUser(tenantId, userId), db =>
    syncOrderReadiness(db, tenantId, branchId, orderId),
  )
}

async function loadProjectionOrder(
  tenantId: string,
  userId: string,
  branchId: string,
  orderTypes: readonly RestaurantOrderType[],
  orderId: string,
) {
  return withTenant(asUser(tenantId, userId), async db => {
    const evidence = await loadCustomerDisplayEvidence(db, tenantId, branchId, orderTypes)
    return projectPreparation({ tenantId, branchId, orderTypes }, evidence)
      .find(order => order.orderId === orderId)
  })
}

async function createReadyOrder(
  tenantId: string,
  userId: string,
  branchId: string,
  orderNo: string,
  options: { orderType?: RestaurantOrderType; lines?: readonly OrderLineSpec[] } = {},
) {
  const { orderType = 'takeaway', lines = [{ quantity: 1, unitPrice: '1.250' }] } = options
  const seeded = await seedOrder({ tenantId, branchId, orderNo, orderType, lines })
  const { batchId } = await submitOrder(tenantId, userId, seeded.orderId)
  await prepareTicketFor(tenantId, userId, seeded.orderId, batchId, 'all_ready')
  return { ...seeded, batchId }
}

beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  process.env.CUSTOMER_DISPLAY_KEY = randomBytes(32).toString('base64')
  pg = await createMigratedPglite()
  fixture = await seedDisplayFixture(pg)
})

afterAll(async () => {
  if (previousAppRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = previousAppRole
  if (previousDisplayKey === undefined) delete process.env.CUSTOMER_DISPLAY_KEY
  else process.env.CUSTOMER_DISPLAY_KEY = previousDisplayKey
  await pg?.close()
})

it('creates no readiness row for a pure unsent draft', async () => {
  const { a, roles } = fixture
  const ownerA = roles[0].owner
  const branchId = await createRestaurantBranch(a.tenantId)
  const draft = await seedOrder({
    tenantId: a.tenantId,
    branchId,
    orderNo: 'RO-200001',
    lines: [{ quantity: 1, unitPrice: '3.750' }],
  })

  await syncOrder(a.tenantId, ownerA, branchId, draft.orderId)

  expect((await findReadiness(a.tenantId, branchId, draft.orderId)) === null).toBe(true)
  expect(await countReadiness(a.tenantId, branchId, draft.orderId)).toBe(0)
})

it('aggregates multi-batch whole-order readiness without premature Ready (AC-009, AC-010)', async () => {
  const { a, roles } = fixture
  const ownerA = roles[0].owner
  const branchId = await createRestaurantBranch(a.tenantId)
  const order = await seedOrder({
    tenantId: a.tenantId,
    branchId,
    orderNo: 'RO-210001',
    lines: [{ quantity: 1, unitPrice: '4.000' }],
  })

  const firstBatch = await submitOrder(a.tenantId, ownerA, order.orderId)
  let row = await requireReadiness(a.tenantId, branchId, order.orderId)
  expect(row.preparationRevision).toBe(1)
  expect(row.readyCycle).toBe(0)
  expect(row.readySince).toBeNull()

  await addOrderLine(a.tenantId, order.orderId, 1, '2.500')
  const secondBatch = await submitOrder(a.tenantId, ownerA, order.orderId)
  row = await requireReadiness(a.tenantId, branchId, order.orderId)
  expect(row.preparationRevision).toBe(2)
  expect(row.readyCycle).toBe(0)
  expect(row.readySince).toBeNull()

  await prepareTicketFor(a.tenantId, ownerA, order.orderId, secondBatch.batchId, 'all_ready')
  row = await requireReadiness(a.tenantId, branchId, order.orderId)
  expect(row.preparationRevision).toBe(2)
  expect(row.readyCycle).toBe(0)
  expect(row.readySince).toBeNull()
  expect((await loadProjectionOrder(a.tenantId, ownerA, branchId, ['takeaway'], order.orderId))?.state)
    .toBe('preparing')

  const digestBeforeFinalReady = row.coverageDigest
  await prepareTicketFor(a.tenantId, ownerA, order.orderId, firstBatch.batchId, 'all_ready')
  row = await requireReadiness(a.tenantId, branchId, order.orderId)
  expect(row.preparationRevision).toBe(2)
  expect(row.coverageDigest === digestBeforeFinalReady).toBe(true)
  expect(row.readyCycle).toBe(1)
  expect(row.readySince).not.toBeNull()
  const projected = await loadProjectionOrder(a.tenantId, ownerA, branchId, ['takeaway'], order.orderId)
  expect(projected?.state).toBe('ready')
  expect(projected?.readyCycle).toBe(1)
  expect(projected?.readySince).not.toBeNull()
})

it('tracks saved unsent additions, removals and sent batch readiness (AC-071, AC-012)', async () => {
  const { a, roles } = fixture
  const ownerA = roles[0].owner
  const branchId = await createRestaurantBranch(a.tenantId)
  const ready = await createReadyOrder(a.tenantId, ownerA, branchId, 'RO-220001')
  let row = await requireReadiness(a.tenantId, branchId, ready.orderId)
  expect(row.preparationRevision).toBe(1)
  expect(row.readyCycle).toBe(1)
  expect(row.readySince).not.toBeNull()

  const unsentLineId = await addOrderLine(a.tenantId, ready.orderId, 1, '0.750')
  await syncOrder(a.tenantId, ownerA, branchId, ready.orderId)
  row = await requireReadiness(a.tenantId, branchId, ready.orderId)
  expect(row.preparationRevision).toBe(2)
  expect(row.readyCycle).toBe(1)
  expect(row.readySince).toBeNull()

  await removeOrderLine(a.tenantId, ready.orderId, unsentLineId)
  await syncOrder(a.tenantId, ownerA, branchId, ready.orderId)
  row = await requireReadiness(a.tenantId, branchId, ready.orderId)
  expect(row.preparationRevision).toBe(3)
  expect(row.readyCycle).toBe(2)
  expect(row.readySince).not.toBeNull()

  await addOrderLine(a.tenantId, ready.orderId, 1, '1.000')
  await syncOrder(a.tenantId, ownerA, branchId, ready.orderId)
  row = await requireReadiness(a.tenantId, branchId, ready.orderId)
  expect(row.preparationRevision).toBe(4)
  expect(row.readyCycle).toBe(2)
  expect(row.readySince).toBeNull()

  const thirdBatch = await submitOrder(a.tenantId, ownerA, ready.orderId)
  row = await requireReadiness(a.tenantId, branchId, ready.orderId)
  expect(row.preparationRevision).toBe(5)
  expect(row.readyCycle).toBe(2)
  expect(row.readySince).toBeNull()

  await prepareTicketFor(a.tenantId, ownerA, ready.orderId, thirdBatch.batchId, 'all_ready')
  row = await requireReadiness(a.tenantId, branchId, ready.orderId)
  expect(row.preparationRevision).toBe(5)
  expect(row.readyCycle).toBe(3)
  expect(row.readySince).not.toBeNull()
  const thirdReady = await loadProjectionOrder(a.tenantId, ownerA, branchId, ['takeaway'], ready.orderId)
  expect(thirdReady?.state).toBe('ready')
  expect(thirdReady?.readyCycle).toBe(3)
})

it('preserves exact microsecond ready_since and ready_cycle on Ready-to-Ready withdrawal (AC-071)', async () => {
  const { a, roles } = fixture
  const ownerA = roles[0].owner
  const branchId = await createRestaurantBranch(a.tenantId)
  const order = await seedOrder({
    tenantId: a.tenantId,
    branchId,
    orderNo: 'RO-230001',
    lines: [
      { quantity: 1, unitPrice: '1.250' },
      { quantity: 1, unitPrice: '2.250' },
    ],
    batches: [{
      batchNo: 1,
      status: 'ready',
      createdAt: '2026-12-22T11:55:00.000000+00',
      items: [
        { lineIndex: 0, submittedQuantity: 1, status: 'ready' },
        { lineIndex: 1, submittedQuantity: 1, status: 'ready' },
      ],
    }],
  })
  const batchId = order.batchIds[0]
  if (!batchId) throw new Error('Missing seeded kitchen batch for readiness timing test')

  const coverageDigest = await withTenant(asUser(a.tenantId, ownerA), async db => {
    const loaded = await loadSingleOrderEvidence(db, a.tenantId, branchId, order.orderId)
    if (!loaded) throw new Error('Missing order evidence for readiness timing test')
    const evaluated = evaluateOrderReadiness(loaded.order)
    expect(evaluated.state).toBe('ready')
    return evaluated.coverageDigest
  })

  await pg.query(
    `insert into restaurant_customer_display_readiness
       (tenant_id, branch_id, order_id, preparation_revision, ready_cycle, ready_since, evaluated_at, coverage_digest)
     values ($1, $2, $3, 1, 1, '2026-12-22T12:00:00.123456+00'::timestamptz,
       '2026-12-22T12:00:00.123456+00'::timestamptz, $4)`,
    [a.tenantId, branchId, order.orderId, coverageDigest],
  )
  const before = await requireReadiness(a.tenantId, branchId, order.orderId)
  expect(before.preparationRevision).toBe(1)
  expect(before.readyCycle).toBe(1)
  expect(before.readySince).not.toBeNull()
  expect((before.readySince ?? '').includes('.123456')).toBe(true)
  expect((await loadProjectionOrder(a.tenantId, ownerA, branchId, ['takeaway'], order.orderId))?.state)
    .toBe('ready')

  await withTenant(asUser(a.tenantId, ownerA), async db => {
    const bill = await loadBill(db, a.tenantId, order.orderId)
    const projection = await kitchenProjection(db, bill)
    const batch = requireBatch(projection, batchId)
    const lineId = order.lineIds[0]
    if (!lineId) throw new Error('Missing order line for withdrawal')
    const line = projection.items.find(item => item.id === lineId)
    if (!line) throw new Error('Missing projected order line for withdrawal')
    const allocation = requireAllocation(batch, lineId)
    const { ids } = await withdraw(db, projection, line, allocation.remainingQuantity, {
      userId: ownerA,
      openingId: null,
      reason: 'Wrong order',
      correctionId: randomUUID(),
      at: new Date(),
    })
    expect(ids.length).toBe(1)
    await db.update(restaurantOrderItems).set({ quantity: 0 }).where(and(
      eq(restaurantOrderItems.tenantId, a.tenantId),
      eq(restaurantOrderItems.orderId, order.orderId),
      eq(restaurantOrderItems.id, lineId),
    ))
    await syncOrderReadiness(db, a.tenantId, branchId, order.orderId)
  })

  const after = await requireReadiness(a.tenantId, branchId, order.orderId)
  expect(after.preparationRevision).toBe(before.preparationRevision + 1)
  expect(after.readyCycle).toBe(before.readyCycle)
  expect(after.readySince === before.readySince).toBe(true)
  expect((after.readySince ?? '').includes('.123456')).toBe(true)
  expect(after.readySince).not.toBeNull()
  expect((await loadProjectionOrder(a.tenantId, ownerA, branchId, ['takeaway'], order.orderId))?.state)
    .toBe('ready')
})

it('announces legacy Ready transitions through the real item routes without false Ready-to-Ready announcements', async () => {
  const { a, roles } = fixture
  const ownerA = roles[0].owner
  const tenantId = a.tenantId
  const menuItem = await tenantMenuItem(tenantId)
  const unitPrice = await menuItemSellingPrice(tenantId, menuItem.id)

  // Path 1: legacy Ready order with two partial Ready-to-Ready withdrawals.
  const withdrawBranchId = await createRestaurantBranch(tenantId)
  const legacyWithdraw = await seedOrder({
    tenantId,
    branchId: withdrawBranchId,
    orderNo: 'RO-290001',
    lines: [{ quantity: 3, unitPrice: '1.500' }],
    batches: [{
      batchNo: 1,
      status: 'ready',
      createdAt: '2026-12-22T11:55:00.000000+00',
      items: [{ lineIndex: 0, submittedQuantity: 3, status: 'ready' }],
    }],
  })
  const withdrawLineId = legacyWithdraw.lineIds[0]
  if (!withdrawLineId) throw new Error('Missing legacy Ready order line for withdrawal test')
  expect((await findReadiness(tenantId, withdrawBranchId, legacyWithdraw.orderId)) === null).toBe(true)

  const withdrawScope = {
    tenantId,
    branchId: withdrawBranchId,
    displayId: randomUUID(),
    orderTypes: ['takeaway'] as const,
    revision: 1,
    deviceRevision: 1,
  }
  const withdrawBaselineEvidence = await withTenant(asUser(tenantId, ownerA), db =>
    loadCustomerDisplayEvidence(db, tenantId, withdrawBranchId, ['takeaway']),
  )
  const withdrawBaseline = buildGuestBoardSnapshot(withdrawScope, withdrawBaselineEvidence)
  expect(withdrawBaseline.ready).toEqual(['RO-290001'])
  expect(withdrawBaseline.announcements).toEqual([])

  signIn(tenantId, ownerA)
  for (const quantity of [2, 1]) {
    const response = await updateOrderItemRoute(
      routeRequest(`restaurant-orders/${legacyWithdraw.orderId}/items/${withdrawLineId}`, 'PUT', {
        expectedUpdatedAt: await currentOrderVersion(tenantId, legacyWithdraw.orderId),
        quantity,
        cancellationReason: 'Wrong order',
      }),
      { params: Promise.resolve({ id: legacyWithdraw.orderId, itemId: withdrawLineId }) },
    )
    expect(response.status).toBe(200)
  }

  const withdrawn = await requireReadiness(tenantId, withdrawBranchId, legacyWithdraw.orderId)
  expect(withdrawn.preparationRevision).toBe(3)
  expect(withdrawn.readyCycle).toBe(1)
  expect(withdrawn.readySince !== null
    && new Date(withdrawn.readySince).toISOString() === '2026-12-22T11:55:00.000Z').toBe(true)
  const withdrawAfterEvidence = await withTenant(asUser(tenantId, ownerA), db =>
    loadCustomerDisplayEvidence(db, tenantId, withdrawBranchId, ['takeaway']),
  )
  const withdrawAfterBoard = buildGuestBoardSnapshot(
    withdrawScope,
    withdrawAfterEvidence,
    withdrawBaseline.cursor,
  )
  expect(withdrawAfterBoard.ready).toEqual(['RO-290001'])
  expect(withdrawAfterBoard.announcements).toEqual([])

  // Path 2: legacy Ready order, then an unsent add and removal via the real routes.
  const addBranchId = await createRestaurantBranch(tenantId)
  const legacyAdd = await seedOrder({
    tenantId,
    branchId: addBranchId,
    orderNo: 'RO-290002',
    lines: [{ quantity: 1, unitPrice: '1.250' }],
    batches: [{
      batchNo: 1,
      status: 'ready',
      createdAt: '2026-12-22T11:56:00.000000+00',
      items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }],
    }],
  })
  expect((await findReadiness(tenantId, addBranchId, legacyAdd.orderId)) === null).toBe(true)

  const addScope = {
    tenantId,
    branchId: addBranchId,
    displayId: randomUUID(),
    orderTypes: ['takeaway'] as const,
    revision: 1,
    deviceRevision: 1,
  }
  const addBaselineEvidence = await withTenant(asUser(tenantId, ownerA), db =>
    loadCustomerDisplayEvidence(db, tenantId, addBranchId, ['takeaway']),
  )
  const addBaseline = buildGuestBoardSnapshot(addScope, addBaselineEvidence)
  expect(addBaseline.ready).toEqual(['RO-290002'])
  expect(addBaseline.announcements).toEqual([])

  signIn(tenantId, ownerA)
  const addResponse = await addOrderItemRoute(
    routeRequest(`restaurant-orders/${legacyAdd.orderId}/items`, 'POST', {
      itemId: menuItem.id,
      quantity: 1,
      unitPrice,
      expectedUpdatedAt: await currentOrderVersion(tenantId, legacyAdd.orderId),
    }),
    { params: Promise.resolve({ id: legacyAdd.orderId }) },
  )
  expect(addResponse.status).toBe(200)

  const preparingRow = await requireReadiness(tenantId, addBranchId, legacyAdd.orderId)
  expect(preparingRow.preparationRevision).toBe(2)
  expect(preparingRow.readyCycle).toBe(1)
  expect(preparingRow.readySince === null).toBe(true)

  const addedLines = await pg.query<{ id: string }>(
    `select id::text as id
       from restaurant_order_items
      where tenant_id = $1 and order_id = $2 and id <> $3 and quantity > 0
      order by id`,
    [tenantId, legacyAdd.orderId, legacyAdd.lineIds[0]],
  )
  expect(addedLines.rows.length).toBe(1)
  const addedLineId = addedLines.rows[0]?.id
  if (!addedLineId) throw new Error('Missing added restaurant order line')

  const deleteResponse = await deleteOrderItemRoute(
    routeRequest(`restaurant-orders/${legacyAdd.orderId}/items/${addedLineId}`, 'DELETE', {
      expectedUpdatedAt: await currentOrderVersion(tenantId, legacyAdd.orderId),
    }),
    { params: Promise.resolve({ id: legacyAdd.orderId, itemId: addedLineId }) },
  )
  expect(deleteResponse.status).toBe(200)

  const readyAgainRow = await requireReadiness(tenantId, addBranchId, legacyAdd.orderId)
  expect(readyAgainRow.preparationRevision).toBe(3)
  expect(readyAgainRow.readyCycle).toBe(2)
  expect(readyAgainRow.readySince !== null).toBe(true)
  const addAfterEvidence = await withTenant(asUser(tenantId, ownerA), db =>
    loadCustomerDisplayEvidence(db, tenantId, addBranchId, ['takeaway']),
  )
  const addAfterBoard = buildGuestBoardSnapshot(addScope, addAfterEvidence, addBaseline.cursor)
  expect(addAfterBoard.ready).toEqual(['RO-290002'])
  expect(addAfterBoard.announcements).toEqual(['RO-290002'])

  // Path 3: legacy Ready order left via mark_served, then new work reaches Ready again.
  const goneBranchId = await createRestaurantBranch(tenantId)
  const legacyGone = await seedOrder({
    tenantId,
    branchId: goneBranchId,
    orderNo: 'RO-290003',
    lines: [{ quantity: 1, unitPrice: '1.250' }],
    batches: [{
      batchNo: 1,
      status: 'ready',
      createdAt: '2026-12-22T11:57:00.000000+00',
      items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }],
    }],
  })
  expect((await findReadiness(tenantId, goneBranchId, legacyGone.orderId)) === null).toBe(true)

  const goneScope = {
    tenantId,
    branchId: goneBranchId,
    displayId: randomUUID(),
    orderTypes: ['takeaway'] as const,
    revision: 1,
    deviceRevision: 1,
  }
  const goneBaselineEvidence = await withTenant(asUser(tenantId, ownerA), db =>
    loadCustomerDisplayEvidence(db, tenantId, goneBranchId, ['takeaway']),
  )
  const goneBaseline = buildGuestBoardSnapshot(goneScope, goneBaselineEvidence)
  expect(goneBaseline.ready).toEqual(['RO-290003'])
  expect(goneBaseline.announcements).toEqual([])

  const legacyBatchId = legacyGone.batchIds[0]
  if (!legacyBatchId) throw new Error('Missing legacy kitchen batch for departure test')
  const servedLegacy = await prepareTicketFor(
    tenantId, ownerA, legacyGone.orderId, legacyBatchId, 'mark_served',
  )
  expect(servedLegacy.outcome).toBe('complete')

  signIn(tenantId, ownerA)
  const goneAddResponse = await addOrderItemRoute(
    routeRequest(`restaurant-orders/${legacyGone.orderId}/items`, 'POST', {
      itemId: menuItem.id,
      quantity: 1,
      unitPrice,
      expectedUpdatedAt: await currentOrderVersion(tenantId, legacyGone.orderId),
    }),
    { params: Promise.resolve({ id: legacyGone.orderId }) },
  )
  expect(goneAddResponse.status).toBe(200)
  const goneAdded = await submitOrder(tenantId, ownerA, legacyGone.orderId)
  await prepareTicketFor(tenantId, ownerA, legacyGone.orderId, goneAdded.batchId, 'all_ready')

  const goneReadyRow = await requireReadiness(tenantId, goneBranchId, legacyGone.orderId)
  expect(goneReadyRow.readyCycle).toBe(2)
  const goneAfterEvidence = await withTenant(asUser(tenantId, ownerA), db =>
    loadCustomerDisplayEvidence(db, tenantId, goneBranchId, ['takeaway']),
  )
  const goneAfterBoard = buildGuestBoardSnapshot(goneScope, goneAfterEvidence, goneBaseline.cursor)
  expect(goneAfterBoard.ready).toEqual(['RO-290003'])
  expect(goneAfterBoard.announcements).toEqual(['RO-290003'])
})

it('performs no readiness update when a Ready evaluation is unchanged', async () => {
  const { a, roles } = fixture
  const ownerA = roles[0].owner
  const branchId = await createRestaurantBranch(a.tenantId)
  const ready = await createReadyOrder(a.tenantId, ownerA, branchId, 'RO-240001')
  const before = await requireReadiness(a.tenantId, branchId, ready.orderId)
  expect(before.readySince).not.toBeNull()

  const { statements } = await captureSql(() =>
    syncOrder(a.tenantId, ownerA, branchId, ready.orderId),
  )
  const readinessUpdates = statements.filter(text =>
    /update\s+"?restaurant_customer_display_readiness"?/i.test(text),
  )
  expect(readinessUpdates.length).toBe(0)

  const after = await requireReadiness(a.tenantId, branchId, ready.orderId)
  expectSameReadiness(after, before)
  expect(after.evaluatedAt === before.evaluatedAt).toBe(true)
  expect(after.readySince === before.readySince).toBe(true)
  expect(after.preparationRevision).toBe(before.preparationRevision)
  expect(after.readyCycle).toBe(before.readyCycle)
})

it('tracks saved additions and removals through the real restaurant item routes', async () => {
  const { a, roles } = fixture
  const ownerA = roles[0].owner
  const tenantId = a.tenantId
  const branchId = await createRestaurantBranch(tenantId)
  const menuItem = await tenantMenuItem(tenantId)
  const unitPrice = await menuItemSellingPrice(tenantId, menuItem.id)
  const order = await seedOrder({
    tenantId,
    branchId,
    orderNo: 'RO-235001',
    lines: [{ quantity: 1, unitPrice: '1.250' }],
  })
  const { batchId } = await submitOrder(tenantId, ownerA, order.orderId)
  await prepareTicketFor(tenantId, ownerA, order.orderId, batchId, 'all_ready')
  const readyBefore = await requireReadiness(tenantId, branchId, order.orderId)
  expect(readyBefore.preparationRevision).toBe(1)
  expect(readyBefore.readyCycle).toBe(1)
  expect(readyBefore.readySince).not.toBeNull()

  signIn(tenantId, ownerA)
  const addResponse = await addOrderItemRoute(
    routeRequest(`restaurant-orders/${order.orderId}/items`, 'POST', {
      itemId: menuItem.id,
      quantity: 1,
      unitPrice,
      expectedUpdatedAt: await currentOrderVersion(tenantId, order.orderId),
    }),
    { params: Promise.resolve({ id: order.orderId }) },
  )
  expect(addResponse.status).toBe(200)

  const addedLines = await pg.query<{ id: string }>(
    `select id::text as id
       from restaurant_order_items
      where tenant_id = $1 and order_id = $2 and id <> $3 and quantity > 0
      order by id`,
    [tenantId, order.orderId, order.lineIds[0]],
  )
  expect(addedLines.rows.length).toBe(1)
  const addedLineId = addedLines.rows[0]?.id
  if (!addedLineId) throw new Error('Missing added restaurant order line')

  const preparingAfterAdd = await requireReadiness(tenantId, branchId, order.orderId)
  expect(preparingAfterAdd.preparationRevision).toBe(readyBefore.preparationRevision + 1)
  expect(preparingAfterAdd.readyCycle).toBe(readyBefore.readyCycle)
  expect(preparingAfterAdd.readySince).toBeNull()
  expect((await loadProjectionOrder(tenantId, ownerA, branchId, ['takeaway'], order.orderId))?.state)
    .toBe('preparing')

  const deleteResponse = await deleteOrderItemRoute(
    routeRequest(`restaurant-orders/${order.orderId}/items/${addedLineId}`, 'DELETE', {
      expectedUpdatedAt: await currentOrderVersion(tenantId, order.orderId),
    }),
    { params: Promise.resolve({ id: order.orderId, itemId: addedLineId }) },
  )
  expect(deleteResponse.status).toBe(200)

  const readyAfterRemoval = await requireReadiness(tenantId, branchId, order.orderId)
  expect(readyAfterRemoval.preparationRevision).toBe(preparingAfterAdd.preparationRevision + 1)
  expect(readyAfterRemoval.readyCycle).toBe(readyBefore.readyCycle + 1)
  expect(readyAfterRemoval.readySince).not.toBeNull()
  expect((await loadProjectionOrder(tenantId, ownerA, branchId, ['takeaway'], order.orderId))?.state)
    .toBe('ready')
})

it('refuses a stale kitchen item update with 409 without changing readiness', async () => {
  const { a, roles } = fixture
  const ownerA = roles[0].owner
  const tenantId = a.tenantId
  const branchId = await createRestaurantBranch(tenantId)
  const order = await seedOrder({
    tenantId,
    branchId,
    orderNo: 'RO-235002',
    lines: [{ quantity: 1, unitPrice: '1.250' }],
  })
  const { batchId } = await submitOrder(tenantId, ownerA, order.orderId)
  await prepareTicketFor(tenantId, ownerA, order.orderId, batchId, 'all_ready')
  const allocation = await pg.query<{ id: string }>(
    `select id::text as id
       from kitchen_order_items
      where tenant_id = $1 and kitchen_order_id = $2
      order by id
      limit 1`,
    [tenantId, batchId],
  )
  const allocationId = allocation.rows[0]?.id
  if (!allocationId) throw new Error('Missing kitchen allocation for stale update')
  const before = await requireReadiness(tenantId, branchId, order.orderId)
  expect(before.readyCycle).toBe(1)
  expect(before.readySince).not.toBeNull()

  signIn(tenantId, ownerA)
  const response = await updateKitchenItemRoute(
    routeRequest(`kitchen-orders/${batchId}/items/${allocationId}`, 'PUT', {
      status: 'served',
      expectedStatus: 'ready',
      expectedRemainingQuantity: 2,
    }),
    { params: Promise.resolve({ id: batchId, itemId: allocationId }) },
  )
  expect(response.status).toBe(409)

  const after = await requireReadiness(tenantId, branchId, order.orderId)
  expectSameReadiness(after, before)
  const status = await pg.query<{ status: string }>(
    `select status from kitchen_order_items where tenant_id = $1 and id = $2`,
    [tenantId, allocationId],
  )
  expect(status.rows[0]?.status).toBe('ready')
})

it('syncs readiness exactly once when settleKitchen submits unsent items', async () => {
  const { a, roles } = fixture
  const ownerA = roles[0].owner
  const tenantId = a.tenantId
  const branchId = await createRestaurantBranch(tenantId)
  const order = await seedOrder({
    tenantId,
    branchId,
    orderNo: 'RO-235003',
    lines: [{ quantity: 1, unitPrice: '1.250' }],
  })
  await submitOrder(tenantId, ownerA, order.orderId)
  await addOrderLine(tenantId, order.orderId, 1, '0.750')
  const before = await requireReadiness(tenantId, branchId, order.orderId)
  expect(before.readyCycle).toBe(0)
  expect(before.readySince).toBeNull()

  const bill = await withTenant(asUser(tenantId, ownerA), db => loadBill(db, tenantId, order.orderId))
  const { statements } = await captureSql(() =>
    withTenant(asUser(tenantId, ownerA), db => settleKitchen(db, bill)),
  )
  const readinessReads = statements.filter(text =>
    /restaurant_customer_display_readiness/i.test(text)
    && /\bfor\s+update\b/i.test(text),
  )
  expect(readinessReads.length).toBe(1)
  const batchCount = await pg.query<{ count: number }>(
    `select count(*)::int as count
       from kitchen_orders
      where tenant_id = $1 and restaurant_order_id = $2`,
    [tenantId, order.orderId],
  )
  expect(batchCount.rows[0]?.count).toBe(2)
  const after = await requireReadiness(tenantId, branchId, order.orderId)
  expect(after.preparationRevision).toBe(before.preparationRevision + 1)
  expect(after.readyCycle).toBe(0)
  expect(after.readySince).toBeNull()
})

it('keeps the order Preparing while any batch or portion remains incomplete', async () => {
  const { a, roles } = fixture
  const ownerA = roles[0].owner

  const multiBranch = await createRestaurantBranch(a.tenantId)
  const multi = await seedOrder({
    tenantId: a.tenantId,
    branchId: multiBranch,
    orderNo: 'RO-250001',
    lines: [{ quantity: 1, unitPrice: '2.000' }],
  })
  const first = await submitOrder(a.tenantId, ownerA, multi.orderId)
  await addOrderLine(a.tenantId, multi.orderId, 1, '1.500')
  const second = await submitOrder(a.tenantId, ownerA, multi.orderId)
  let before = await requireReadiness(a.tenantId, multiBranch, multi.orderId)
  expect(before.preparationRevision).toBe(2)
  expect(before.readyCycle).toBe(0)
  expect(before.readySince).toBeNull()

  await prepareTicketFor(a.tenantId, ownerA, multi.orderId, first.batchId, 'all_ready')
  let after = await requireReadiness(a.tenantId, multiBranch, multi.orderId)
  expectSameReadiness(after, before)
  expect((await loadProjectionOrder(a.tenantId, ownerA, multiBranch, ['takeaway'], multi.orderId))?.state)
    .toBe('preparing')

  await prepareTicketFor(a.tenantId, ownerA, multi.orderId, second.batchId, 'all_ready')
  after = await requireReadiness(a.tenantId, multiBranch, multi.orderId)
  expect(after.preparationRevision).toBe(before.preparationRevision)
  expect(after.readyCycle).toBe(1)
  expect(after.readySince).not.toBeNull()

  const partialBranch = await createRestaurantBranch(a.tenantId)
  const partial = await seedOrder({
    tenantId: a.tenantId,
    branchId: partialBranch,
    orderNo: 'RO-250002',
    lines: [
      { quantity: 1, unitPrice: '2.000' },
      { quantity: 1, unitPrice: '1.500' },
    ],
  })
  const batch = await submitOrder(a.tenantId, ownerA, partial.orderId)
  before = await requireReadiness(a.tenantId, partialBranch, partial.orderId)
  expect(before.preparationRevision).toBe(1)
  expect(before.readyCycle).toBe(0)
  expect(before.readySince).toBeNull()

  const refreshedStatus = await withTenant(asUser(a.tenantId, ownerA), async db => {
    const bill = await loadBill(db, a.tenantId, partial.orderId)
    const projection = await kitchenProjection(db, bill)
    const target = requireBatch(projection, batch.batchId)
    const lineId = partial.lineIds[0]
    if (!lineId) throw new Error('Missing partial order line')
    const readyItem = requireAllocation(target, lineId)
    await prepareLine(db, a.tenantId, readyItem, 'preparing')
    await prepareLine(db, a.tenantId, readyItem, 'ready')
    const ticket = await refreshTicket(db, projection, target)
    await syncOrderReadiness(db, a.tenantId, partialBranch, partial.orderId)
    return ticket.status
  })
  expect(refreshedStatus).toBe('preparing')
  after = await requireReadiness(a.tenantId, partialBranch, partial.orderId)
  expectSameReadiness(after, before)
  expect((await loadProjectionOrder(a.tenantId, ownerA, partialBranch, ['takeaway'], partial.orderId))?.state)
    .toBe('preparing')

  await prepareTicketFor(a.tenantId, ownerA, partial.orderId, batch.batchId, 'all_ready')
  after = await requireReadiness(a.tenantId, partialBranch, partial.orderId)
  expect(after.readyCycle).toBe(1)
  expect(after.readySince).not.toBeNull()
})

it('rolls back prepareLine and readiness changes when the surrounding command rejects (AC-074)', async () => {
  const { a, roles } = fixture
  const ownerA = roles[0].owner
  const branchId = await createRestaurantBranch(a.tenantId)
  const order = await seedOrder({
    tenantId: a.tenantId,
    branchId,
    orderNo: 'RO-260001',
    lines: [{ quantity: 1, unitPrice: '1.250' }],
  })
  const { batchId } = await submitOrder(a.tenantId, ownerA, order.orderId)
  const lineId = order.lineIds[0]
  if (!lineId) throw new Error('Missing order line for rollback test')

  await withTenant(asUser(a.tenantId, ownerA), async db => {
    const bill = await loadBill(db, a.tenantId, order.orderId)
    const projection = await kitchenProjection(db, bill)
    const batch = requireBatch(projection, batchId)
    const item = requireAllocation(batch, lineId)
    await prepareLine(db, a.tenantId, item, 'preparing')
  })
  const before = await requireReadiness(a.tenantId, branchId, order.orderId)
  expect(before.readyCycle).toBe(0)
  expect(before.readySince).toBeNull()

  await expect(
    withTenant(asUser(a.tenantId, ownerA), async db => {
      const bill = await loadBill(db, a.tenantId, order.orderId)
      const projection = await kitchenProjection(db, bill)
      const batch = requireBatch(projection, batchId)
      const item = requireAllocation(batch, lineId)
      await prepareLine(db, a.tenantId, item, 'ready')
      await syncOrderReadiness(db, a.tenantId, branchId, order.orderId)
      throw new Error('ROLLED_BACK_COMMAND')
    }),
  ).rejects.toThrow('ROLLED_BACK_COMMAND')

  expectSameReadiness(await requireReadiness(a.tenantId, branchId, order.orderId), before)
  const statusResult = await pg.query<{ status: string }>(
    `select status
       from kitchen_order_items
      where tenant_id = $1 and kitchen_order_id = $2 and restaurant_order_item_id = $3`,
    [a.tenantId, batchId, lineId],
  )
  expect(statusResult.rows[0]?.status).toBe('preparing')
})

it('clears ready_since on terminal transitions and preserves ready_cycle', async () => {
  const { a, roles } = fixture
  const ownerA = roles[0].owner

  // mark_served on a Ready batch.
  const servedBranch = await createRestaurantBranch(a.tenantId)
  const servedReady = await createReadyOrder(a.tenantId, ownerA, servedBranch, 'RO-270001')
  const servedBefore = await requireReadiness(a.tenantId, servedBranch, servedReady.orderId)
  expect(servedBefore.readySince).not.toBeNull()
  const servedResult = await prepareTicketFor(
    a.tenantId, ownerA, servedReady.orderId, servedReady.batchId, 'mark_served',
  )
  expect(servedResult.outcome).toBe('complete')
  const servedAfter = await requireReadiness(a.tenantId, servedBranch, servedReady.orderId)
  expect(servedAfter.readySince).toBeNull()
  expect(servedAfter.preparationRevision).toBe(servedBefore.preparationRevision + 1)
  expect(servedAfter.readyCycle).toBe(servedBefore.readyCycle)
  expect((await loadProjectionOrder(a.tenantId, ownerA, servedBranch, ['takeaway'], servedReady.orderId)) === undefined)
    .toBe(true)

  // leftScreenAt bump.
  const departedBranch = await createRestaurantBranch(a.tenantId)
  const departedReady = await createReadyOrder(a.tenantId, ownerA, departedBranch, 'RO-270002')
  const departedBefore = await requireReadiness(a.tenantId, departedBranch, departedReady.orderId)
  expect(departedBefore.readySince).not.toBeNull()
  await pg.query(
    'update kitchen_orders set left_screen_at = statement_timestamp() where tenant_id = $1 and id = $2',
    [a.tenantId, departedReady.batchId],
  )
  await syncOrder(a.tenantId, ownerA, departedBranch, departedReady.orderId)
  const departedAfter = await requireReadiness(a.tenantId, departedBranch, departedReady.orderId)
  expect(departedAfter.readySince).toBeNull()
  expect(departedAfter.preparationRevision).toBe(departedBefore.preparationRevision + 1)
  expect(departedAfter.readyCycle).toBe(departedBefore.readyCycle)
  expect((await loadProjectionOrder(a.tenantId, ownerA, departedBranch, ['takeaway'], departedReady.orderId)) === undefined)
    .toBe(true)

  // settleKitchen on a dine-in order.
  const dineInBranch = await createRestaurantBranch(a.tenantId)
  const dineInReady = await createReadyOrder(
    a.tenantId, ownerA, dineInBranch, 'RO-270003', { orderType: 'dine_in' },
  )
  const dineInBefore = await requireReadiness(a.tenantId, dineInBranch, dineInReady.orderId)
  expect(dineInBefore.readySince).not.toBeNull()
  await withTenant(asUser(a.tenantId, ownerA), async db => {
    const bill = await loadBill(db, a.tenantId, dineInReady.orderId)
    await settleKitchen(db, bill)
  })
  const dineInAfter = await requireReadiness(a.tenantId, dineInBranch, dineInReady.orderId)
  expect(dineInAfter.readySince).toBeNull()
  expect(dineInAfter.preparationRevision).toBe(dineInBefore.preparationRevision + 1)
  expect(dineInAfter.readyCycle).toBe(dineInBefore.readyCycle)
  expect((await loadProjectionOrder(a.tenantId, ownerA, dineInBranch, ['dine_in'], dineInReady.orderId)) === undefined)
    .toBe(true)

  // Order cancellation.
  const cancelledBranch = await createRestaurantBranch(a.tenantId)
  const cancelledReady = await createReadyOrder(a.tenantId, ownerA, cancelledBranch, 'RO-270004')
  const cancelledBefore = await requireReadiness(a.tenantId, cancelledBranch, cancelledReady.orderId)
  expect(cancelledBefore.readySince).not.toBeNull()
  await pg.query(
    "update restaurant_orders set status = 'cancelled' where tenant_id = $1 and id = $2",
    [a.tenantId, cancelledReady.orderId],
  )
  await syncOrder(a.tenantId, ownerA, cancelledBranch, cancelledReady.orderId)
  const cancelledAfter = await requireReadiness(a.tenantId, cancelledBranch, cancelledReady.orderId)
  expect(cancelledAfter.readySince).toBeNull()
  expect(cancelledAfter.preparationRevision).toBe(cancelledBefore.preparationRevision + 1)
  expect(cancelledAfter.readyCycle).toBe(cancelledBefore.readyCycle)
  expect((await loadProjectionOrder(a.tenantId, ownerA, cancelledBranch, ['takeaway'], cancelledReady.orderId)) === undefined)
    .toBe(true)
})

it('evaluates pre-existing Ready work without a readiness row and isolates tenants', async () => {
  const { a, b, roles } = fixture
  const ownerA = roles[0].owner
  const ownerB = roles[1].owner
  const branchA = await createRestaurantBranch(a.tenantId)
  const branchB = await createRestaurantBranch(b.tenantId)

  // An eligible order whose confirmed kitchen work is already Ready but has no readiness row.
  const preExisting = await seedOrder({
    tenantId: a.tenantId,
    branchId: branchA,
    orderNo: 'RO-280001',
    lines: [{ quantity: 1, unitPrice: '2.500' }],
    batches: [{
      batchNo: 1,
      status: 'ready',
      createdAt: '2026-12-20T10:00:00.000Z',
      items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }],
    }],
  })
  expect((await findReadiness(a.tenantId, branchA, preExisting.orderId)) === null).toBe(true)
  const evidenceA = await withTenant(asUser(a.tenantId, ownerA), db =>
    loadCustomerDisplayEvidence(db, a.tenantId, branchA, ['takeaway']),
  )
  const targetA = evidenceA.find(order => order.id === preExisting.orderId)
  expect(targetA !== undefined).toBe(true)
  expect(targetA?.readiness === null).toBe(true)
  const projectedA = projectPreparation(
    { tenantId: a.tenantId, branchId: branchA, orderTypes: ['takeaway'] },
    evidenceA,
  ).find(order => order.orderId === preExisting.orderId)
  expect(projectedA?.orderNo).toBe('RO-280001')
  expect(projectedA?.state).toBe('ready')
  expect(projectedA?.readyCycle).toBe(0)
  expect(projectedA?.readySince === null).toBe(true)
  expect((await findReadiness(a.tenantId, branchA, preExisting.orderId)) === null).toBe(true)

  const readyA = await createReadyOrder(a.tenantId, ownerA, branchA, 'RO-280002')
  const readyB = await createReadyOrder(b.tenantId, ownerB, branchB, 'RO-280002')
  const snapshotA = await requireReadiness(a.tenantId, branchA, readyA.orderId)
  const snapshotB = await requireReadiness(b.tenantId, branchB, readyB.orderId)
  expect(snapshotA.readyCycle).toBe(1)
  expect(snapshotB.readyCycle).toBe(1)

  await addOrderLine(b.tenantId, readyB.orderId, 1, '0.500')
  await syncOrder(b.tenantId, ownerB, branchB, readyB.orderId)
  const afterB = await requireReadiness(b.tenantId, branchB, readyB.orderId)
  expect(afterB.preparationRevision).toBe(snapshotB.preparationRevision + 1)
  expect(afterB.readySince).toBeNull()
  expectSameReadiness(await requireReadiness(a.tenantId, branchA, readyA.orderId), snapshotA)

  await expect(withTenant(asUser(b.tenantId, ownerB), async db => {
    await syncOrderReadiness(db, a.tenantId, branchA, readyA.orderId)
    await syncOrderReadiness(db, b.tenantId, branchA, readyA.orderId)
    const crossScope = await loadCustomerDisplayEvidence(db, a.tenantId, branchA, ['takeaway'])
    expect(crossScope.length).toBe(0)
  })).resolves.toBeUndefined()
  expectSameReadiness(await requireReadiness(a.tenantId, branchA, readyA.orderId), snapshotA)
  expectSameReadiness(await requireReadiness(b.tenantId, branchB, readyB.orderId), afterB)

  const evidenceB = await withTenant(asUser(b.tenantId, ownerB), db =>
    loadCustomerDisplayEvidence(db, b.tenantId, branchB, ['takeaway']),
  )
  expect(evidenceB.some(order => order.id === readyA.orderId)).toBe(false)
  expect(evidenceB.some(order => order.id === readyB.orderId)).toBe(true)
  const projectedReadyB = await loadProjectionOrder(b.tenantId, ownerB, branchB, ['takeaway'], readyB.orderId)
  expect(projectedReadyB?.orderNo).toBe('RO-280002')
  expect(projectedReadyB?.state).toBe('preparing')
  const projectedReadyA = await loadProjectionOrder(a.tenantId, ownerA, branchA, ['takeaway'], readyA.orderId)
  expect(projectedReadyA?.orderNo).toBe('RO-280002')
  expect(projectedReadyA?.state).toBe('ready')
})
