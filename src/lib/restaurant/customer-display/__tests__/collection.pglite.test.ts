/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import type { PGlite } from '@electric-sql/pglite'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { seedDisplayFixture } from '@/lib/db/test-support/customer-display-fixture'
import { withTenant } from '@/lib/db/tenant-context'
import { restaurantOrders } from '@/lib/db/schema'
import type { Bill } from '@/lib/pos/restaurant-bill'
import { kitchenProjection, prepareTicket, submitHeld } from '@/lib/pos/restaurant-kitchen'
import type { RestaurantOrderType } from '@/lib/pos/restaurant-order-type-policy'
import { loadSingleOrderEvidence } from '@/lib/restaurant/customer-display/evidence'
import { evaluateOrderReadiness, type Portion } from '@/lib/restaurant/customer-display/projection'
import {
  CustomerDisplayCollectionError,
  recordCashierCollection,
} from '@/lib/restaurant/customer-display/collection'

let pg: PGlite

const mockLogActivityTx = jest.fn((...args: unknown[]) =>
  (jest.requireActual<typeof import('@/lib/utils/activity-log')>('@/lib/utils/activity-log')
    .logActivityTx as (...input: unknown[]) => Promise<void>)(...args),
)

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
}))
jest.mock('@/lib/websocket/broadcast', () => ({
  logAndBroadcast: jest.fn(),
  broadcastChange: jest.fn(),
}))
jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
  logWarning: jest.fn(),
}))
jest.mock('@/lib/utils/activity-log', () => {
  const actual = jest.requireActual<typeof import('@/lib/utils/activity-log')>('@/lib/utils/activity-log')
  return {
    ...actual,
    logActivityTx: (...args: unknown[]) => mockLogActivityTx(...args),
  }
})

jest.setTimeout(120000)

const previousAppRole = process.env.DATABASE_APP_ROLE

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
type KitchenProjection = Awaited<ReturnType<typeof kitchenProjection>>
type KitchenBatch = KitchenProjection['kitchenOrders'][number]
type ReadinessSnapshot = {
  preparationRevision: number
  readyCycle: number
  readySince: string | null
}
type CollectionHeader = {
  id: string
  handed_by: string
  source: string
  payment_checked: boolean | null
  preparationRevision: number
  handed_at: string
  order_id: string
  branch_id: string
  tenant_id: string
}
type CollectionItem = {
  tenant_id: string
  branch_id: string
  order_id: string
  collection_id: string
  kitchen_order_id: string
  kitchen_order_item_id: string
  restaurant_order_item_id: string
  covered_quantity: number
}

let fixture: Fixture
let branchSequence = 0
const itemByTenant = new Map<string, { id: string; name: string }>()
let orderSequence = 0

const asUser = (tenantId: string, id: string) => ({ user: { tenantId, id } })

function nextOrderNo(): string {
  orderSequence += 1
  return 'RO-31' + String(orderSequence).padStart(4, '0')
}

async function createCompanyCashier(tenantId: string): Promise<string> {
  const result = await pg.query<{ id: string }>(
    `insert into users (tenant_id, full_name, email, password_hash, role, access_mode)
     values ($1, 'Collection Cashier', $2, 'fixture', 'cashier', 'company')
     returning id::text as id`,
    [tenantId, `cashier-${randomUUID()}@collection.test`],
  )
  const id = result.rows[0]?.id
  if (!id) throw new Error('Missing collection cashier')
  return id
}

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
      await pg.query(
        `insert into kitchen_order_items
           (id, tenant_id, kitchen_order_id, restaurant_order_item_id, submitted_quantity, status)
         values ($1, $2, $3, $4, $5, $6)`,
        [
          randomUUID(),
          tenantId,
          batchId,
          lineIds[allocation.lineIndex],
          allocation.submittedQuantity,
          allocation.status,
        ],
      )
    }
  }

  return { orderId, lineIds, batchIds }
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

async function loadBill(db: Parameters<typeof kitchenProjection>[0], tenantId: string, orderId: string): Promise<Bill> {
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

async function readinessOf(
  tenantId: string,
  branchId: string,
  orderId: string,
): Promise<ReadinessSnapshot | null> {
  const result = await pg.query<{
    preparation_revision: string
    ready_cycle: string
    ready_since: string | null
  }>(
    `select preparation_revision::text as preparation_revision,
            ready_cycle::text as ready_cycle,
            case when ready_since is null then null
                 else to_char(ready_since at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') end as ready_since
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
  }
}

async function requireReadiness(tenantId: string, branchId: string, orderId: string): Promise<ReadinessSnapshot> {
  const row = await readinessOf(tenantId, branchId, orderId)
  if (!row) throw new Error(`Missing readiness row for order ${orderId}`)
  return row
}

async function projectionState(tenantId: string, actorUserId: string, branchId: string, orderId: string) {
  const evaluated = await withTenant(asUser(tenantId, actorUserId), async db => {
    const loaded = await loadSingleOrderEvidence(db, tenantId, branchId, orderId)
    if (!loaded) return null
    const evaluation = evaluateOrderReadiness(loaded.order)
    return {
      state: evaluation.state,
      coverageCount: evaluation.coverage.length,
    }
  })
  if (!evaluated) return null
  const readiness = await readinessOf(tenantId, branchId, orderId)
  return {
    ...evaluated,
    readyCycle: readiness?.readyCycle ?? 0,
  }
}

async function allocationsOf(tenantId: string, batchId: string) {
  const result = await pg.query<{
    id: string
    restaurant_order_item_id: string
    submitted_quantity: number
    kitchen_order_id: string
  }>(
    `select id::text as id,
            restaurant_order_item_id::text as restaurant_order_item_id,
            submitted_quantity,
            kitchen_order_id::text as kitchen_order_id
       from kitchen_order_items
      where tenant_id = $1 and kitchen_order_id = $2
      order by id`,
    [tenantId, batchId],
  )
  return result.rows
}

async function collectionsOf(tenantId: string, branchId: string, orderId: string): Promise<CollectionHeader[]> {
  const result = await pg.query<{
    id: string
    handed_by: string
    source: string
    payment_checked: boolean | null
    preparation_revision: string
    handed_at: string
    order_id: string
    branch_id: string
    tenant_id: string
  }>(
    `select id::text as id,
            handed_by::text as handed_by,
            source,
            payment_checked,
            preparation_revision::text as preparation_revision,
            to_char(handed_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as handed_at,
            order_id::text as order_id,
            branch_id::text as branch_id,
            tenant_id::text as tenant_id
       from restaurant_customer_collections
      where tenant_id = $1 and branch_id = $2 and order_id = $3
      order by handed_at, id`,
    [tenantId, branchId, orderId],
  )
  return result.rows.map(row => ({
    id: row.id,
    handed_by: row.handed_by,
    source: row.source,
    payment_checked: row.payment_checked,
    preparationRevision: Number(row.preparation_revision),
    handed_at: row.handed_at,
    order_id: row.order_id,
    branch_id: row.branch_id,
    tenant_id: row.tenant_id,
  }))
}

async function collectionItemsOf(collectionId: string): Promise<CollectionItem[]> {
  const result = await pg.query<{
    tenant_id: string
    branch_id: string
    order_id: string
    collection_id: string
    kitchen_order_id: string
    kitchen_order_item_id: string
    restaurant_order_item_id: string
    covered_quantity: number
  }>(
    `select tenant_id::text as tenant_id,
            branch_id::text as branch_id,
            order_id::text as order_id,
            collection_id::text as collection_id,
            kitchen_order_id::text as kitchen_order_id,
            kitchen_order_item_id::text as kitchen_order_item_id,
            restaurant_order_item_id::text as restaurant_order_item_id,
            covered_quantity
       from restaurant_customer_collection_items
      where collection_id = $1
      order by kitchen_order_item_id`,
    [collectionId],
  )
  return result.rows
}

async function collectionDigestOf(collectionId: string): Promise<string> {
  const result = await pg.query<{ coverage_digest: string }>(
    `select coverage_digest
       from restaurant_customer_collections
      where id = $1`,
    [collectionId],
  )
  return result.rows[0]?.coverage_digest ?? ''
}

async function collectionItemCountForOrder(tenantId: string, orderId: string): Promise<number> {
  const result = await pg.query<{ count: number }>(
    `select count(*)::int as count
       from restaurant_customer_collection_items
      where tenant_id = $1 and order_id = $2`,
    [tenantId, orderId],
  )
  return Number(result.rows[0]?.count ?? 0)
}

async function activityRowsOf(tenantId: string, entityId: string) {
  const result = await pg.query<{
    user_id: string | null
    action: string
    entity_type: string
    entity_id: string
    metadata: Record<string, unknown> | null
  }>(
    `select user_id::text as user_id,
            action,
            entity_type,
            entity_id::text as entity_id,
            metadata
       from activity_logs
      where tenant_id = $1 and entity_type = 'restaurant_customer_collection' and entity_id = $2
      order by created_at, id`,
    [tenantId, entityId],
  )
  return result.rows
}

function asUserErrorInfo(error: unknown): { code: string | null; messages: string } {
  let current: unknown = error
  let code: string | null = null
  const messages: string[] = []
  for (let depth = 0; depth < 6 && current; depth += 1) {
    const candidate = current as { code?: unknown; message?: unknown; cause?: unknown }
    if (typeof candidate.code === 'string' && code === null) code = candidate.code
    if (typeof candidate.message === 'string') messages.push(candidate.message)
    current = candidate.cause
  }
  return { code, messages: messages.join(' | ') }
}

async function collect(input: {
  tenantId: string
  branchId: string
  orderId: string
  actorUserId: string
  expectedPreparationRevision: string
  paymentChecked?: boolean
}) {
  const { expectedPreparationRevision, paymentChecked = true, ...rest } = input
  return withTenant(asUser(input.tenantId, input.actorUserId), db =>
    recordCashierCollection(db, {
      ...rest,
      expectedPreparationRevision,
      paymentChecked,
    }),
  )
}

async function collectionRefusalOf(run: () => Promise<unknown>) {
  try {
    await run()
    return null
  } catch (error) {
    if (error instanceof CustomerDisplayCollectionError) {
      return { status: error.status, code: error.code }
    }
    throw error
  }
}

beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  pg = await createMigratedPglite()
  fixture = await seedDisplayFixture(pg)
})

beforeEach(() => {
  mockLogActivityTx.mockReset()
  mockLogActivityTx.mockImplementation((...args: unknown[]) =>
    (jest.requireActual<typeof import('@/lib/utils/activity-log')>('@/lib/utils/activity-log')
      .logActivityTx as (...input: unknown[]) => Promise<void>)(...args),
  )
})

afterAll(async () => {
  if (previousAppRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = previousAppRole
  await pg?.close()
})

describe('restaurant customer display cashier collection (PGlite)', () => {
  it('records cashier attribution, positive allocation coverage, inactive readiness and one transactional audit row', async () => {
    const tenantId = fixture.a.tenantId
    const cashier = await createCompanyCashier(tenantId)
    const owner = fixture.roles[0].owner
    const branchId = await createRestaurantBranch(tenantId)
    const orderNo = nextOrderNo()
    const order = await createReadyOrder(tenantId, owner, branchId, orderNo, {
      lines: [
        { quantity: 1, unitPrice: '1.250' },
        { quantity: 2, unitPrice: '2.000' },
      ],
    })
    const allocations = await allocationsOf(tenantId, order.batchId)
    expect(allocations.length).toBe(2)
    const before = await requireReadiness(tenantId, branchId, order.orderId)
    expect(before.preparationRevision).toBe(1)
    expect(before.readyCycle).toBe(1)
    expect(before.readySince !== null).toBe(true)

    const outcome = await collect({
      tenantId,
      branchId,
      orderId: order.orderId,
      actorUserId: cashier,
      expectedPreparationRevision: '1',
    })

    expect(outcome.result.pickedUp).toBe(true)
    expect(outcome.result.orderNo).toBe(orderNo)
    expect(typeof outcome.result.handedAt === 'string' && !Number.isNaN(Date.parse(outcome.result.handedAt))).toBe(true)
    expect(outcome.kitchenOrderIds.length).toBe(1)
    expect(outcome.kitchenOrderIds[0] === order.batchId).toBe(true)

    const collections = await collectionsOf(tenantId, branchId, order.orderId)
    expect(collections.length).toBe(1)
    const collection = collections[0]
    if (!collection) throw new Error('Missing collection row')
    expect(collection.id).toBe(outcome.collectionId)
    expect(collection.source).toBe('cashier')
    expect(collection.handed_by).toBe(cashier)
    expect(collection.payment_checked).toBe(true)
    expect(collection.preparationRevision).toBe(1)
    expect(collection.order_id).toBe(order.orderId)
    expect(collection.branch_id).toBe(branchId)
    expect(collection.tenant_id).toBe(tenantId)
    expect(Date.parse(collection.handed_at)).toBe(Date.parse(outcome.result.handedAt))

    const items = await collectionItemsOf(outcome.collectionId)
    const expectedItems = allocations
      .map(allocation => ({
        kitchen_order_id: allocation.kitchen_order_id,
        kitchen_order_item_id: allocation.id,
        restaurant_order_item_id: allocation.restaurant_order_item_id,
        covered_quantity: allocation.submitted_quantity,
      }))
      .sort((left, right) => left.kitchen_order_item_id.localeCompare(right.kitchen_order_item_id))
    const actualItems = items
      .map(item => ({
        kitchen_order_id: item.kitchen_order_id,
        kitchen_order_item_id: item.kitchen_order_item_id,
        restaurant_order_item_id: item.restaurant_order_item_id,
        covered_quantity: item.covered_quantity,
      }))
      .sort((left, right) => left.kitchen_order_item_id.localeCompare(right.kitchen_order_item_id))
    expect(actualItems.length).toBe(expectedItems.length)
    expect(JSON.stringify(actualItems) === JSON.stringify(expectedItems)).toBe(true)
    expect(items.every(item => item.collection_id === outcome.collectionId
      && item.order_id === order.orderId
      && item.branch_id === branchId
      && item.tenant_id === tenantId)).toBe(true)

    const after = await requireReadiness(tenantId, branchId, order.orderId)
    expect(after.readySince === null).toBe(true)
    expect(after.preparationRevision).toBe(2)
    expect(after.readyCycle).toBe(1)

    const activities = await activityRowsOf(tenantId, outcome.collectionId)
    expect(activities.length).toBe(1)
    const activity = activities[0]
    if (!activity) throw new Error('Missing collection activity row')
    expect(activity.action).toBe('create')
    expect(activity.entity_type).toBe('restaurant_customer_collection')
    expect(activity.entity_id).toBe(outcome.collectionId)
    expect(activity.user_id).toBe(cashier)
    const rawMetadata = activity.metadata
    const parsedMetadata: unknown = typeof rawMetadata === 'string'
      ? JSON.parse(rawMetadata)
      : rawMetadata
    const metadata = (parsedMetadata ?? {}) as Record<string, unknown>
    expect(metadata.orderId === order.orderId).toBe(true)
    expect(metadata.orderNo === orderNo).toBe(true)
    expect(metadata.branchId === branchId).toBe(true)
    expect(metadata.source === 'cashier').toBe(true)
    expect(metadata.preparationRevision === 1).toBe(true)
    expect(metadata.coveredAllocations === 2).toBe(true)
    expect(metadata.paymentChecked === true).toBe(true)
  })

  it('still permits cashier collection when display publication is disabled or has no policy row', async () => {
    const tenantId = fixture.a.tenantId
    const cashier = await createCompanyCashier(tenantId)
    const owner = fixture.roles[0].owner

    const disabledBranch = await createRestaurantBranch(tenantId)
    await pg.query(
      `insert into restaurant_customer_display_policies
         (tenant_id, branch_id, enabled, order_types, revision, authorization_generation, updated_by)
       values ($1, $2, false, ARRAY['takeaway','delivery']::text[], 1, 1, $3)`,
      [tenantId, disabledBranch, owner],
    )
    const policyState = await pg.query<{ enabled: boolean }>(
      `select enabled from restaurant_customer_display_policies where tenant_id = $1 and branch_id = $2`,
      [tenantId, disabledBranch],
    )
    expect(policyState.rows[0]?.enabled).toBe(false)
    const disabledOrder = await createReadyOrder(tenantId, owner, disabledBranch, nextOrderNo())
    const disabledOutcome = await collect({
      tenantId,
      branchId: disabledBranch,
      orderId: disabledOrder.orderId,
      actorUserId: cashier,
      expectedPreparationRevision: '1',
    })
    expect(disabledOutcome.result.pickedUp).toBe(true)
    expect((await collectionsOf(tenantId, disabledBranch, disabledOrder.orderId)).length).toBe(1)

    const absentBranch = await createRestaurantBranch(tenantId)
    const absentPolicy = await pg.query<{ count: number }>(
      `select count(*)::int as count from restaurant_customer_display_policies where tenant_id = $1 and branch_id = $2`,
      [tenantId, absentBranch],
    )
    expect(absentPolicy.rows[0]?.count).toBe(0)
    const absentOrder = await createReadyOrder(tenantId, owner, absentBranch, nextOrderNo())
    const absentOutcome = await collect({
      tenantId,
      branchId: absentBranch,
      orderId: absentOrder.orderId,
      actorUserId: cashier,
      expectedPreparationRevision: '1',
    })
    expect(absentOutcome.result.pickedUp).toBe(true)
    const absentCollections = await collectionsOf(tenantId, absentBranch, absentOrder.orderId)
    expect(absentCollections.length).toBe(1)
    expect(absentCollections[0]?.source).toBe('cashier')
    expect(absentCollections[0]?.handed_by).toBe(cashier)
  })

  it('keeps Batch 1 immutable while a later Batch 2 becomes Ready at cycle 2 and is collectible by another cashier', async () => {
    const tenantId = fixture.a.tenantId
    const cashierA = await createCompanyCashier(tenantId)
    const cashierB = await createCompanyCashier(tenantId)
    const owner = fixture.roles[0].owner
    const branchId = await createRestaurantBranch(tenantId)
    const order = await createReadyOrder(tenantId, owner, branchId, nextOrderNo())
    const batch1Allocations = await allocationsOf(tenantId, order.batchId)
    expect(batch1Allocations.length).toBe(1)
    const allocation1 = batch1Allocations[0]
    if (!allocation1) throw new Error('Missing Batch 1 allocation')

    const first = await collect({
      tenantId,
      branchId,
      orderId: order.orderId,
      actorUserId: cashierA,
      expectedPreparationRevision: '1',
    })
    const collection1BeforeRows = await collectionsOf(tenantId, branchId, order.orderId)
    expect(collection1BeforeRows.length).toBe(1)
    const collection1Before = collection1BeforeRows[0]
    if (!collection1Before) throw new Error('Missing first collection')
    const collection1DigestBefore = await collectionDigestOf(first.collectionId)
    const collection1ItemsBefore = await collectionItemsOf(first.collectionId)
    expect(collection1ItemsBefore.length).toBe(1)
    expect(collection1ItemsBefore[0]?.kitchen_order_item_id).toBe(allocation1.id)
    expect((await projectionState(tenantId, owner, branchId, order.orderId))?.state).toBe('inactive')

    const line2Id = await addOrderLine(tenantId, order.orderId, 1, '2.500')
    const batch2 = await submitOrder(tenantId, owner, order.orderId)
    await prepareTicketFor(tenantId, owner, order.orderId, batch2.batchId, 'all_ready')
    const batch2Allocations = await allocationsOf(tenantId, batch2.batchId)
    expect(batch2Allocations.length).toBe(1)
    const allocation2 = batch2Allocations[0]
    if (!allocation2) throw new Error('Missing Batch 2 allocation')
    expect(allocation2.id === allocation1.id).toBe(false)
    expect(allocation2.restaurant_order_item_id).toBe(line2Id)

    const readyBatch2 = await requireReadiness(tenantId, branchId, order.orderId)
    expect(readyBatch2.preparationRevision).toBe(3)
    expect(readyBatch2.readyCycle).toBe(2)
    expect(readyBatch2.readySince !== null).toBe(true)
    const projectionBatch2 = await projectionState(tenantId, owner, branchId, order.orderId)
    expect(projectionBatch2?.state).toBe('ready')
    expect(projectionBatch2?.readyCycle).toBe(2)
    expect(projectionBatch2?.coverageCount).toBe(1)

    const second = await collect({
      tenantId,
      branchId,
      orderId: order.orderId,
      actorUserId: cashierB,
      expectedPreparationRevision: '3',
    })
    expect(second.result.pickedUp).toBe(true)

    const allCollections = await collectionsOf(tenantId, branchId, order.orderId)
    expect(allCollections.length).toBe(2)
    const collection1After = allCollections.find(row => row.id === first.collectionId)
    const collection2 = allCollections.find(row => row.id === second.collectionId)
    if (!collection1After || !collection2) throw new Error('Missing collections after second pickup')

    expect(collection1After.handed_by).toBe(cashierA)
    expect(collection1After.source).toBe('cashier')
    expect(collection1After.payment_checked).toBe(true)
    expect(collection1After.preparationRevision).toBe(1)
    expect(collection1After.handed_at).toBe(collection1Before.handed_at)
    expect((await collectionDigestOf(first.collectionId)) === collection1DigestBefore).toBe(true)
    const collection1ItemsAfter = await collectionItemsOf(first.collectionId)
    expect(collection1ItemsAfter.length).toBe(1)
    expect(collection1ItemsAfter[0]?.kitchen_order_item_id).toBe(allocation1.id)
    expect(collection1ItemsAfter[0]?.restaurant_order_item_id).toBe(order.lineIds[0])

    expect(collection2.handed_by).toBe(cashierB)
    expect(collection2.source).toBe('cashier')
    expect(collection2.payment_checked).toBe(true)
    expect(collection2.preparationRevision).toBe(3)
    expect(collection2.order_id).toBe(order.orderId)
    expect(collection2.branch_id).toBe(branchId)
    const collection2Items = await collectionItemsOf(second.collectionId)
    expect(collection2Items.length).toBe(1)
    expect(collection2Items[0]?.kitchen_order_id).toBe(batch2.batchId)
    expect(collection2Items[0]?.kitchen_order_item_id).toBe(allocation2.id)
    expect(collection2Items[0]?.restaurant_order_item_id).toBe(line2Id)
    expect(collection2Items[0]?.covered_quantity).toBe(1)
    expect(await collectionItemCountForOrder(tenantId, order.orderId)).toBe(2)

    const finalReadiness = await requireReadiness(tenantId, branchId, order.orderId)
    expect(finalReadiness.readySince === null).toBe(true)
    expect(finalReadiness.readyCycle).toBe(2)
    expect(finalReadiness.preparationRevision).toBe(4)
  })

  it('rejects a missing payment verification flag without writing any collection rows', async () => {
    const tenantId = fixture.a.tenantId
    const cashier = await createCompanyCashier(tenantId)
    const owner = fixture.roles[0].owner
    const branchId = await createRestaurantBranch(tenantId)
    const order = await createReadyOrder(tenantId, owner, branchId, nextOrderNo())
    const before = await requireReadiness(tenantId, branchId, order.orderId)

    const refusal = await collectionRefusalOf(() => collect({
      tenantId,
      branchId,
      orderId: order.orderId,
      actorUserId: cashier,
      expectedPreparationRevision: '1',
      paymentChecked: false,
    }))
    expect(refusal !== null && refusal.status === 400 && refusal.code === 'CUSTOMER_DISPLAY_PAYMENT_CHECK_REQUIRED').toBe(true)
    expect((await collectionsOf(tenantId, branchId, order.orderId)).length).toBe(0)
    expect(await collectionItemCountForOrder(tenantId, order.orderId)).toBe(0)
    const after = await requireReadiness(tenantId, branchId, order.orderId)
    expect(after.preparationRevision).toBe(before.preparationRevision)
    expect(after.readyCycle).toBe(before.readyCycle)
    expect(after.readySince === before.readySince).toBe(true)
  })

  it('rejects a stale expected preparation revision without writing any collection rows', async () => {
    const tenantId = fixture.a.tenantId
    const cashier = await createCompanyCashier(tenantId)
    const owner = fixture.roles[0].owner
    const branchId = await createRestaurantBranch(tenantId)
    const order = await createReadyOrder(tenantId, owner, branchId, nextOrderNo())
    const before = await requireReadiness(tenantId, branchId, order.orderId)

    const refusal = await collectionRefusalOf(() => collect({
      tenantId,
      branchId,
      orderId: order.orderId,
      actorUserId: cashier,
      expectedPreparationRevision: '99',
    }))
    expect(refusal !== null && refusal.status === 409 && refusal.code === 'CUSTOMER_DISPLAY_PREPARATION_CHANGED').toBe(true)
    expect((await collectionsOf(tenantId, branchId, order.orderId)).length).toBe(0)
    expect(await collectionItemCountForOrder(tenantId, order.orderId)).toBe(0)
    const after = await requireReadiness(tenantId, branchId, order.orderId)
    expect(after.preparationRevision).toBe(before.preparationRevision)
    expect(after.readyCycle).toBe(before.readyCycle)
    expect(after.readySince === before.readySince).toBe(true)
  })

  it('rejects a preparing order, a draft order and a Ready order with a saved unsent addition as not ready', async () => {
    const tenantId = fixture.a.tenantId
    const cashier = await createCompanyCashier(tenantId)
    const owner = fixture.roles[0].owner
    const branchId = await createRestaurantBranch(tenantId)

    const preparing = await seedOrder({
      tenantId,
      branchId,
      orderNo: nextOrderNo(),
      lines: [{ quantity: 1, unitPrice: '1.250' }],
    })
    await submitOrder(tenantId, owner, preparing.orderId)
    const preparingBefore = await requireReadiness(tenantId, branchId, preparing.orderId)
    expect(preparingBefore.readySince === null).toBe(true)
    const preparingRefusal = await collectionRefusalOf(() => collect({
      tenantId,
      branchId,
      orderId: preparing.orderId,
      actorUserId: cashier,
      expectedPreparationRevision: '1',
    }))
    expect(preparingRefusal !== null && preparingRefusal.status === 409
      && preparingRefusal.code === 'CUSTOMER_DISPLAY_NOT_READY').toBe(true)
    expect((await collectionsOf(tenantId, branchId, preparing.orderId)).length).toBe(0)
    expect(await collectionItemCountForOrder(tenantId, preparing.orderId)).toBe(0)

    const draft = await seedOrder({
      tenantId,
      branchId,
      orderNo: nextOrderNo(),
      lines: [{ quantity: 1, unitPrice: '1.250' }],
    })
    const draftRefusal = await collectionRefusalOf(() => collect({
      tenantId,
      branchId,
      orderId: draft.orderId,
      actorUserId: cashier,
      expectedPreparationRevision: '1',
    }))
    expect(draftRefusal !== null && draftRefusal.status === 409
      && draftRefusal.code === 'CUSTOMER_DISPLAY_NOT_READY').toBe(true)
    expect((await readinessOf(tenantId, branchId, draft.orderId)) === null).toBe(true)
    expect((await collectionsOf(tenantId, branchId, draft.orderId)).length).toBe(0)

    const ready = await createReadyOrder(tenantId, owner, branchId, nextOrderNo())
    const readyBefore = await requireReadiness(tenantId, branchId, ready.orderId)
    expect(readyBefore.readySince !== null).toBe(true)
    await addOrderLine(tenantId, ready.orderId, 1, '0.750')
    const unsentRefusal = await collectionRefusalOf(() => collect({
      tenantId,
      branchId,
      orderId: ready.orderId,
      actorUserId: cashier,
      expectedPreparationRevision: '1',
    }))
    expect(unsentRefusal !== null && unsentRefusal.status === 409
      && unsentRefusal.code === 'CUSTOMER_DISPLAY_NOT_READY').toBe(true)
    expect((await collectionsOf(tenantId, branchId, ready.orderId)).length).toBe(0)
    expect(await collectionItemCountForOrder(tenantId, ready.orderId)).toBe(0)
    const readyAfter = await requireReadiness(tenantId, branchId, ready.orderId)
    expect(readyAfter.preparationRevision).toBe(readyBefore.preparationRevision)
    expect(readyAfter.readyCycle).toBe(readyBefore.readyCycle)
    expect(readyAfter.readySince === readyBefore.readySince).toBe(true)
  })

  it('rejects duplicate pickup and preserves cd_allocation_pk against a direct duplicate allocation insert', async () => {
    const tenantId = fixture.a.tenantId
    const cashier = await createCompanyCashier(tenantId)
    const owner = fixture.roles[0].owner
    const branchId = await createRestaurantBranch(tenantId)
    const order = await createReadyOrder(tenantId, owner, branchId, nextOrderNo())
    const allocations = await allocationsOf(tenantId, order.batchId)
    const allocation = allocations[0]
    if (!allocation) throw new Error('Missing allocation')

    const first = await collect({
      tenantId,
      branchId,
      orderId: order.orderId,
      actorUserId: cashier,
      expectedPreparationRevision: '1',
    })
    expect(first.result.pickedUp).toBe(true)
    expect((await collectionsOf(tenantId, branchId, order.orderId)).length).toBe(1)

    const duplicate = await collectionRefusalOf(() => collect({
      tenantId,
      branchId,
      orderId: order.orderId,
      actorUserId: cashier,
      expectedPreparationRevision: '2',
    }))
    expect(duplicate !== null && duplicate.status === 409
      && duplicate.code === 'CUSTOMER_DISPLAY_ALREADY_PICKED_UP').toBe(true)
    expect((await collectionsOf(tenantId, branchId, order.orderId)).length).toBe(1)
    expect(await collectionItemCountForOrder(tenantId, order.orderId)).toBe(1)

    let duplicateInsertError: unknown = null
    try {
      await pg.transaction(async tx => {
        const duplicateCollectionId = randomUUID()
        await tx.query(
          `insert into restaurant_customer_collections
             (tenant_id, branch_id, order_id, id, handed_by, source, payment_checked, coverage_digest, preparation_revision)
           values ($1, $2, $3, $4, $5, 'cashier', true, $6, 2)`,
          [tenantId, branchId, order.orderId, duplicateCollectionId, cashier, 'c'.repeat(64)],
        )
        await tx.query(
          `insert into restaurant_customer_collection_items
             (tenant_id, branch_id, order_id, collection_id, kitchen_order_id,
              kitchen_order_item_id, restaurant_order_item_id, covered_quantity)
           values ($1, $2, $3, $4, $5, $6, $7, 1)`,
          [
            tenantId,
            branchId,
            order.orderId,
            duplicateCollectionId,
            order.batchId,
            allocation.id,
            allocation.restaurant_order_item_id,
          ],
        )
      })
    } catch (error) {
      duplicateInsertError = error
    }
    const errorInfo = asUserErrorInfo(duplicateInsertError)
    expect(errorInfo.code === '23505').toBe(true)
    expect(errorInfo.messages.includes('cd_allocation_pk')).toBe(true)
    expect((await collectionsOf(tenantId, branchId, order.orderId)).length).toBe(1)
  })

  it('rolls back collection, coverage items and readiness when the mandatory audit write fails', async () => {
    const tenantId = fixture.a.tenantId
    const cashier = await createCompanyCashier(tenantId)
    const owner = fixture.roles[0].owner
    const branchId = await createRestaurantBranch(tenantId)
    const order = await createReadyOrder(tenantId, owner, branchId, nextOrderNo())
    const before = await requireReadiness(tenantId, branchId, order.orderId)
    expect(before.preparationRevision).toBe(1)
    expect(before.readyCycle).toBe(1)
    expect(before.readySince !== null).toBe(true)

    mockLogActivityTx.mockRejectedValueOnce(new Error('audit unavailable'))
    let thrown: unknown = null
    try {
      await collect({
        tenantId,
        branchId,
        orderId: order.orderId,
        actorUserId: cashier,
        expectedPreparationRevision: '1',
      })
    } catch (error) {
      thrown = error
    }
    expect(thrown instanceof Error && thrown.message === 'audit unavailable').toBe(true)
    expect(mockLogActivityTx.mock.calls.length >= 1).toBe(true)

    expect((await collectionsOf(tenantId, branchId, order.orderId)).length).toBe(0)
    expect(await collectionItemCountForOrder(tenantId, order.orderId)).toBe(0)
    const after = await requireReadiness(tenantId, branchId, order.orderId)
    expect(after.preparationRevision).toBe(before.preparationRevision)
    expect(after.readyCycle).toBe(before.readyCycle)
    expect(after.readySince !== null).toBe(true)
    expect(after.readySince === before.readySince).toBe(true)
    const auditCount = await pg.query<{ count: number }>(
      `select count(*)::int as count
         from activity_logs
        where tenant_id = $1 and entity_type = 'restaurant_customer_collection'
          and metadata->>'orderId' = $2`,
      [tenantId, order.orderId],
    )
    expect(auditCount.rows[0]?.count).toBe(0)
  })
})
