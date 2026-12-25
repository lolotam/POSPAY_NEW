/** @jest-environment node */
/**
 * Station 021 — Slice 3 Batch 3E (T054) handover handover tests against a
 * migrated PGlite database.
 *
 * Exercises the real pickup, kitchen, order-item, send and kitchen-board
 * routes together with the real guest board snapshot builder:
 *   - partial KDS service never records a collection or hides the order;
 *   - final KDS service via single item and bulk mark_served records one
 *     `kds` collection with the chef actor and refuses stale cashier pickup;
 *   - unpaid dine-in bump is refused, paid bump leaves the screen without a
 *     false `kds` collection row;
 *   - cashier pickup attribution is preserved on the kitchen board (without
 *     leaking actor ids or financial fields) and across a later chef
 *     mark_served reconciliation;
 *   - a second Batch added, sent and made ready re-announces the order and
 *     produces an independent second collection covering only Batch 2.
 */
import { randomBytes, randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { and, eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { seedDisplayFixture } from '@/lib/db/test-support/customer-display-fixture'
import { withTenant } from '@/lib/db/tenant-context'
import { restaurantOrders } from '@/lib/db/schema'
import { authWithCompany } from '@/lib/auth'
import {
  kitchenProjection,
  prepareTicket,
  submitHeld,
} from '@/lib/pos/restaurant-kitchen'
import type { RestaurantOrderType } from '@/lib/pos/restaurant-order-type-policy'
import { loadCustomerDisplayEvidence } from '@/lib/restaurant/customer-display/evidence'
import {
  buildGuestBoardSnapshot,
  type SnapshotScope,
} from '@/lib/restaurant/customer-display/snapshot'
import { POST as recordPickupRoute } from '@/app/api/restaurant-orders/[id]/picked-up/route'
import { POST as addOrderItemRoute } from '@/app/api/restaurant-orders/[id]/items/route'
import { POST as sendOrderRoute } from '@/app/api/restaurant-orders/[id]/send/route'
import { PUT as updateKitchenOrderRoute } from '@/app/api/kitchen-orders/[id]/route'
import { PUT as updateKitchenItemRoute } from '@/app/api/kitchen-orders/[id]/items/[itemId]/route'
import { GET as getKitchenOrdersRoute } from '@/app/api/kitchen-orders/route'

jest.setTimeout(120000)

let pg: PGlite

function recordSql(queryOrText: string | { text: string }): void {
  // Kept as an intentional observation hook; no query text is retained.
  void (typeof queryOrText === 'string' ? queryOrText : queryOrText.text)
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
type CollectionRow = {
  id: string
  source: string
  handed_by: string
  handed_at: string
  payment_checked: boolean | null
}

let fixture: Fixture
let branchSequence = 0
const itemByTenant = new Map<string, { id: string; name: string }>()

const asUser = (tenantId: string, id: string) => ({ user: { tenantId, id } })

function signIn(tenantId: string, userId: string, role = 'owner'): void {
  ;(authWithCompany as jest.Mock).mockResolvedValue({
    user: {
      id: userId,
      tenantId,
      tenantSlug: 'kitchen-a',
      role,
      mode: 'company',
      isOwner: role === 'owner',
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

async function createRestaurantBranch(tenantId: string): Promise<string> {
  const code = 'CDH' + String(++branchSequence).padStart(4, '0')
  const activity = await pg.query<{ id: string }>(
    `select id::text
       from activities
      where tenant_id = $1 and business_type = 'restaurant' and is_default = true
      limit 1`,
    [tenantId],
  )
  if (activity.rows.length !== 1) throw new Error(`Missing restaurant activity for tenant ${tenantId}`)
  const branchId = randomUUID()
  await pg.query(
    `insert into branches (id, tenant_id, activity_id, code, name, is_default, is_active, kitchen_output)
     values ($1, $2, $3, $4, $5, false, true, 'kds')`,
    [branchId, tenantId, activity.rows[0]?.id, code, code],
  )
  return branchId
}

async function createScopedActor(tenantId: string, branchId: string, role: string): Promise<string> {
  const label = `${role}-${randomUUID()}`
  const result = await pg.query<{ id: string }>(
    `insert into users (tenant_id, full_name, email, password_hash, role, access_mode)
     values ($1, $2, $3, 'fixture', $4, 'scoped')
     returning id::text as id`,
    [tenantId, label, `${label}@display.test`, role],
  )
  const id = result.rows[0]?.id
  if (!id) throw new Error(`Could not create ${role} actor`)
  await pg.query(
    `insert into user_scopes (tenant_id, user_id, branch_id)
     values ($1, $2, $3)`,
    [tenantId, id, branchId],
  )
  return id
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
  const item = result.rows[0]
  if (!item) throw new Error(`Missing menu item for tenant ${tenantId}`)
  itemByTenant.set(tenantId, item)
  return item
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

async function seedOrder(options: {
  tenantId: string
  branchId: string
  orderNo: string
  orderType?: RestaurantOrderType
  lines: readonly OrderLineSpec[]
}) {
  const { tenantId, branchId, orderNo, orderType = 'takeaway', lines } = options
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
     values ($1, $2, $3, $4, $5, $6, 'open')`,
    [orderId, tenantId, branchId, tableId, orderNo, orderType],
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

  return { orderId, lineIds }
}

async function submitOrder(
  tenantId: string,
  userId: string,
  orderId: string,
): Promise<{ batchId: string }> {
  return withTenant(asUser(tenantId, userId), async db => {
    const [bill] = await db.select().from(restaurantOrders).where(and(
      eq(restaurantOrders.tenantId, tenantId),
      eq(restaurantOrders.id, orderId),
    )).limit(1)
    if (!bill) throw new Error(`Missing restaurant order ${orderId}`)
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
    const [bill] = await db.select().from(restaurantOrders).where(and(
      eq(restaurantOrders.tenantId, tenantId),
      eq(restaurantOrders.id, orderId),
    )).limit(1)
    if (!bill) throw new Error(`Missing restaurant order ${orderId}`)
    const projection = await kitchenProjection(db, bill)
    const batch = projection.kitchenOrders.find(entry => entry.id === batchId)
    if (!batch) throw new Error(`Missing kitchen batch ${batchId}`)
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
  const {
    orderType = 'takeaway',
    lines = [{ quantity: 1, unitPrice: '1.250' }],
  } = options
  const seeded = await seedOrder({ tenantId, branchId, orderNo, orderType, lines })
  const { batchId } = await submitOrder(tenantId, userId, seeded.orderId)
  await prepareTicketFor(tenantId, userId, seeded.orderId, batchId, 'all_ready')
  return { ...seeded, batchId }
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

async function requirePreparationRevision(
  tenantId: string,
  branchId: string,
  orderId: string,
): Promise<string> {
  const result = await pg.query<{ preparation_revision: string }>(
    `select preparation_revision::text as preparation_revision
       from restaurant_customer_display_readiness
      where tenant_id = $1 and branch_id = $2 and order_id = $3`,
    [tenantId, branchId, orderId],
  )
  const revision = result.rows[0]?.preparation_revision
  if (!revision) throw new Error(`Missing readiness revision for order ${orderId}`)
  return revision
}

async function requireReadyCycle(
  tenantId: string,
  branchId: string,
  orderId: string,
): Promise<number> {
  const result = await pg.query<{ ready_cycle: string }>(
    `select ready_cycle::text as ready_cycle
       from restaurant_customer_display_readiness
      where tenant_id = $1 and branch_id = $2 and order_id = $3`,
    [tenantId, branchId, orderId],
  )
  const cycle = result.rows[0]?.ready_cycle
  if (cycle === undefined) throw new Error(`Missing readiness cycle for order ${orderId}`)
  return Number(cycle)
}

async function countCollections(
  tenantId: string,
  branchId: string,
  orderId: string,
): Promise<number> {
  const result = await pg.query<{ count: number }>(
    `select count(*)::int as count
       from restaurant_customer_collections
      where tenant_id = $1 and branch_id = $2 and order_id = $3`,
    [tenantId, branchId, orderId],
  )
  return Number(result.rows[0]?.count ?? 0)
}

async function collectionRows(
  tenantId: string,
  branchId: string,
  orderId: string,
): Promise<CollectionRow[]> {
  const result = await pg.query<CollectionRow>(
    `select id::text as id,
            source::text as source,
            handed_by::text as handed_by,
            to_char(handed_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as handed_at,
            payment_checked
       from restaurant_customer_collections
      where tenant_id = $1 and branch_id = $2 and order_id = $3
      order by handed_at, id`,
    [tenantId, branchId, orderId],
  )
  return result.rows
}

async function collectionAllocationIds(
  tenantId: string,
  branchId: string,
  orderId: string,
  collectionId: string,
): Promise<string[]> {
  const result = await pg.query<{ kitchen_order_item_id: string }>(
    `select kitchen_order_item_id::text as kitchen_order_item_id
       from restaurant_customer_collection_items
      where tenant_id = $1 and branch_id = $2 and order_id = $3 and collection_id = $4
      order by kitchen_order_item_id`,
    [tenantId, branchId, orderId, collectionId],
  )
  return result.rows.map(row => row.kitchen_order_item_id)
}

async function countCollectionActivity(tenantId: string, collectionId: string): Promise<number> {
  const result = await pg.query<{ count: number }>(
    `select count(*)::int as count
       from activity_logs
      where tenant_id = $1
        and entity_type::text = 'restaurant_customer_collection'
        and entity_id::text = $2`,
    [tenantId, collectionId],
  )
  return Number(result.rows[0]?.count ?? 0)
}

async function batchAllocationIds(tenantId: string, batchId: string): Promise<string[]> {
  const result = await pg.query<{ id: string }>(
    `select id::text as id
       from kitchen_order_items
      where tenant_id = $1 and kitchen_order_id = $2
      order by id`,
    [tenantId, batchId],
  )
  return result.rows.map(row => row.id)
}

async function markOrderPaid(
  tenantId: string,
  branchId: string,
  orderId: string,
  orderNo: string,
  orderType: RestaurantOrderType,
  actorUserId: string,
): Promise<string> {
  const saleId = randomUUID()
  await pg.query(
    `insert into sales (id, tenant_id, invoice_no, branch_id, restaurant_order_id, restaurant_order_no,
       restaurant_order_type, subtotal, total, paid_amount, status, is_return, payment_method, created_by)
     values ($1, $2, $3, $4, $5, $6, $7, '0.000', '0.000', '0.000', 'completed', false, 'cash', $8)`,
    [saleId, tenantId, 'INV-' + saleId, branchId, orderId, orderNo, orderType, actorUserId],
  )
  return saleId
}

function boardScope(
  tenantId: string,
  branchId: string,
  orderTypes: readonly RestaurantOrderType[] = ['takeaway'],
): SnapshotScope {
  return {
    tenantId,
    branchId,
    displayId: randomUUID(),
    orderTypes,
    revision: 1,
    deviceRevision: 1,
  }
}

async function guestBoard(
  tenantId: string,
  ownerId: string,
  scope: SnapshotScope,
  previousCursor?: string,
) {
  const evidence = await withTenant(asUser(tenantId, ownerId), db =>
    loadCustomerDisplayEvidence(db, tenantId, scope.branchId, scope.orderTypes),
  )
  return buildGuestBoardSnapshot(scope, evidence, previousCursor)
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

describe('customer display handover (021 T054)', () => {
  it('leaves a two-item ready order on the guest display and records no collection for partial KDS service (AC-094)', async () => {
    const { a, roles } = fixture
    const tenantId = a.tenantId
    const ownerId = roles[0].owner
    const branchId = await createRestaurantBranch(tenantId)
    const orderNo = 'RO-540001'
    const chefId = await createScopedActor(tenantId, branchId, 'chef')

    const order = await seedOrder({
      tenantId,
      branchId,
      orderNo,
      lines: [
        { quantity: 1, unitPrice: '1.250' },
        { quantity: 1, unitPrice: '1.250' },
      ],
    })
    const { batchId } = await submitOrder(tenantId, ownerId, order.orderId)
    await prepareTicketFor(tenantId, ownerId, order.orderId, batchId, 'all_ready')

    const allocations = await batchAllocationIds(tenantId, batchId)
    const [firstAllocation, secondAllocation] = allocations
    if (!firstAllocation || !secondAllocation) throw new Error('Expected two ready kitchen items')

    const scope = boardScope(tenantId, branchId)
    const before = await guestBoard(tenantId, ownerId, scope)
    expect(before.ready.includes(orderNo)).toBe(true)

    signIn(tenantId, chefId, 'chef')
    const response = await updateKitchenItemRoute(
      routeRequest(`kitchen-orders/${batchId}/items/${firstAllocation}`, 'PUT', {
        status: 'served',
        expectedStatus: 'ready',
        expectedRemainingQuantity: 1,
      }),
      { params: Promise.resolve({ id: batchId, itemId: firstAllocation }) },
    )
    expect(response.status).toBe(200)
    expect(await countCollections(tenantId, branchId, order.orderId)).toBe(0)

    const after = await guestBoard(tenantId, ownerId, scope)
    expect(after.ready.includes(orderNo)).toBe(true)
    expect(after.preparing.includes(orderNo)).toBe(false)
  })

  it('records one kds collection on the final single-item service and refuses a later cashier pickup (AC-094)', async () => {
    const { a, roles } = fixture
    const tenantId = a.tenantId
    const ownerId = roles[0].owner
    const branchId = await createRestaurantBranch(tenantId)
    const orderNo = 'RO-540002'
    const chefId = await createScopedActor(tenantId, branchId, 'chef')
    const cashierId = await createScopedActor(tenantId, branchId, 'cashier')

    const order = await seedOrder({
      tenantId,
      branchId,
      orderNo,
      lines: [
        { quantity: 1, unitPrice: '1.250' },
        { quantity: 1, unitPrice: '1.250' },
      ],
    })
    const { batchId } = await submitOrder(tenantId, ownerId, order.orderId)
    await prepareTicketFor(tenantId, ownerId, order.orderId, batchId, 'all_ready')

    const allocations = await batchAllocationIds(tenantId, batchId)
    const [firstAllocation, secondAllocation] = allocations
    if (!firstAllocation || !secondAllocation) throw new Error('Expected two ready kitchen items')

    signIn(tenantId, chefId, 'chef')
    const firstService = await updateKitchenItemRoute(
      routeRequest(`kitchen-orders/${batchId}/items/${firstAllocation}`, 'PUT', {
        status: 'served',
        expectedStatus: 'ready',
        expectedRemainingQuantity: 1,
      }),
      { params: Promise.resolve({ id: batchId, itemId: firstAllocation }) },
    )
    expect(firstService.status).toBe(200)
    expect(await countCollections(tenantId, branchId, order.orderId)).toBe(0)

    const finalService = await updateKitchenItemRoute(
      routeRequest(`kitchen-orders/${batchId}/items/${secondAllocation}`, 'PUT', {
        status: 'served',
        expectedStatus: 'ready',
        expectedRemainingQuantity: 1,
      }),
      { params: Promise.resolve({ id: batchId, itemId: secondAllocation }) },
    )
    expect(finalService.status).toBe(200)

    const rows = await collectionRows(tenantId, branchId, order.orderId)
    expect(rows.length).toBe(1)
    const collection = rows[0]
    if (!collection) throw new Error('Missing kds collection')
    expect(collection.source).toBe('kds')
    expect(collection.handed_by).toBe(chefId)
    expect(collection.payment_checked === null).toBe(true)

    const covered = await collectionAllocationIds(
      tenantId, branchId, order.orderId, collection.id,
    )
    expect(covered.length).toBe(2)
    expect(covered.includes(firstAllocation)).toBe(true)
    expect(covered.includes(secondAllocation)).toBe(true)
    expect(await countCollectionActivity(tenantId, collection.id)).toBe(1)

    const scope = boardScope(tenantId, branchId)
    const board = await guestBoard(tenantId, ownerId, scope)
    expect(board.ready.includes(orderNo)).toBe(false)
    expect(board.preparing.includes(orderNo)).toBe(false)

    const revision = await requirePreparationRevision(tenantId, branchId, order.orderId)
    signIn(tenantId, cashierId, 'cashier')
    const attempt = await recordPickupRoute(
      routeRequest(`restaurant-orders/${order.orderId}/picked-up`, 'POST', {
        expectedPreparationRevision: revision,
        paymentChecked: true,
      }),
      { params: Promise.resolve({ id: order.orderId }) },
    )
    expect(attempt.status).toBe(409)
    const refusal = await attempt.json() as { code?: unknown }
    expect(refusal.code).toBe('CUSTOMER_DISPLAY_ALREADY_PICKED_UP')

    const rowsAfter = await collectionRows(tenantId, branchId, order.orderId)
    expect(rowsAfter.length).toBe(1)
    expect(rowsAfter[0]?.handed_by).toBe(chefId)
  })

  it('records one kds collection on bulk mark_served and refuses a later cashier pickup (AC-094)', async () => {
    const { a, roles } = fixture
    const tenantId = a.tenantId
    const ownerId = roles[0].owner
    const branchId = await createRestaurantBranch(tenantId)
    const orderNo = 'RO-540003'
    const chefId = await createScopedActor(tenantId, branchId, 'chef')
    const cashierId = await createScopedActor(tenantId, branchId, 'cashier')

    const order = await seedOrder({
      tenantId,
      branchId,
      orderNo,
      lines: [
        { quantity: 1, unitPrice: '1.250' },
        { quantity: 1, unitPrice: '1.250' },
      ],
    })
    const { batchId } = await submitOrder(tenantId, ownerId, order.orderId)
    await prepareTicketFor(tenantId, ownerId, order.orderId, batchId, 'all_ready')
    const allocations = await batchAllocationIds(tenantId, batchId)
    if (allocations.length !== 2) throw new Error('Expected two ready kitchen items')

    signIn(tenantId, chefId, 'chef')
    const response = await updateKitchenOrderRoute(
      routeRequest(`kitchen-orders/${batchId}`, 'PUT', { action: 'mark_served' }),
      { params: Promise.resolve({ id: batchId }) },
    )
    expect(response.status).toBe(200)

    const rows = await collectionRows(tenantId, branchId, order.orderId)
    expect(rows.length).toBe(1)
    const collection = rows[0]
    if (!collection) throw new Error('Missing kds collection')
    expect(collection.source).toBe('kds')
    expect(collection.handed_by).toBe(chefId)
    expect(collection.payment_checked === null).toBe(true)

    const covered = await collectionAllocationIds(
      tenantId, branchId, order.orderId, collection.id,
    )
    expect(covered.length).toBe(2)
    for (const allocationId of allocations) {
      expect(covered.includes(allocationId)).toBe(true)
    }
    expect(await countCollectionActivity(tenantId, collection.id)).toBe(1)

    const scope = boardScope(tenantId, branchId)
    const board = await guestBoard(tenantId, ownerId, scope)
    expect(board.ready.includes(orderNo)).toBe(false)
    expect(board.preparing.includes(orderNo)).toBe(false)

    const revision = await requirePreparationRevision(tenantId, branchId, order.orderId)
    signIn(tenantId, cashierId, 'cashier')
    const attempt = await recordPickupRoute(
      routeRequest(`restaurant-orders/${order.orderId}/picked-up`, 'POST', {
        expectedPreparationRevision: revision,
        paymentChecked: true,
      }),
      { params: Promise.resolve({ id: order.orderId }) },
    )
    expect(attempt.status).toBe(409)
    const refusal = await attempt.json() as { code?: unknown }
    expect(refusal.code).toBe('CUSTOMER_DISPLAY_ALREADY_PICKED_UP')

    const rowsAfter = await collectionRows(tenantId, branchId, order.orderId)
    expect(rowsAfter.length).toBe(1)
    expect(rowsAfter[0]?.handed_by).toBe(chefId)
  })

  it('keeps the order visible and records no collection when bulk mark_served partially fails on one allocation (AC-094)', async () => {
    const { a, roles } = fixture
    const tenantId = a.tenantId
    const ownerId = roles[0].owner
    const branchId = await createRestaurantBranch(tenantId)
    const orderNo = 'RO-540007'
    const chefId = await createScopedActor(tenantId, branchId, 'chef')

    const order = await seedOrder({
      tenantId,
      branchId,
      orderNo,
      lines: [
        { quantity: 1, unitPrice: '1.250' },
        { quantity: 1, unitPrice: '1.250' },
      ],
    })
    const { batchId } = await submitOrder(tenantId, ownerId, order.orderId)
    await prepareTicketFor(tenantId, ownerId, order.orderId, batchId, 'all_ready')
    const allocations = await batchAllocationIds(tenantId, batchId)
    const [failedAllocation, servedAllocation] = allocations
    if (!failedAllocation || !servedAllocation) throw new Error('Expected two ready kitchen items')

    const suffix = randomUUID().replaceAll('-', '')
    const triggerFunction = `cd_partial_serve_${suffix}`
    const triggerName = `cd_partial_serve_${suffix}`
    await pg.exec(`
      create function ${triggerFunction}() returns trigger language plpgsql as $$
      begin
        if new.id = '${failedAllocation}'::uuid and new.status = 'served' then
          raise exception 'allocation update refused' using errcode = 'P0001';
        end if;
        return new;
      end $$;
      create trigger ${triggerName} before update on kitchen_order_items
        for each row execute function ${triggerFunction}();
    `)

    signIn(tenantId, chefId, 'chef')
    try {
      const response = await updateKitchenOrderRoute(
        routeRequest(`kitchen-orders/${batchId}`, 'PUT', { action: 'mark_served' }),
        { params: Promise.resolve({ id: batchId }) },
      )
      expect(response.status).toBe(200)
      const body = await response.json() as { outcome?: unknown }
      expect(body.outcome).toBe('partial')
    } finally {
      await pg.exec(`
        drop trigger if exists ${triggerName} on kitchen_order_items;
        drop function if exists ${triggerFunction}();
      `)
    }

    const statuses = await pg.query<{ id: string; status: string }>(
      `select id::text as id, status::text as status
         from kitchen_order_items
        where tenant_id = $1 and kitchen_order_id = $2
        order by id`,
      [tenantId, batchId],
    )
    const statusById = new Map(statuses.rows.map(row => [row.id, row.status] as const))
    expect(statusById.get(servedAllocation)).toBe('served')
    expect(statusById.get(failedAllocation)).toBe('ready')
    expect(await countCollections(tenantId, branchId, order.orderId)).toBe(0)

    const board = await guestBoard(tenantId, ownerId, boardScope(tenantId, branchId))
    expect(board.ready.includes(orderNo)).toBe(true)
    expect(board.preparing.includes(orderNo)).toBe(false)
  })

  it('records no final kds collection for a blocked-commercial order while a second ready allocation remains (AC-094)', async () => {
    const { a, roles } = fixture
    const tenantId = a.tenantId
    const ownerId = roles[0].owner
    const branchId = await createRestaurantBranch(tenantId)
    const orderNo = 'RO-540008'
    const chefId = await createScopedActor(tenantId, branchId, 'chef')

    const order = await seedOrder({
      tenantId,
      branchId,
      orderNo,
      lines: [
        { quantity: 1, unitPrice: '1.250' },
        { quantity: 1, unitPrice: '1.250' },
      ],
    })
    const { batchId } = await submitOrder(tenantId, ownerId, order.orderId)
    await prepareTicketFor(tenantId, ownerId, order.orderId, batchId, 'all_ready')
    const allocations = await batchAllocationIds(tenantId, batchId)
    const [firstAllocation, secondAllocation] = allocations
    if (!firstAllocation || !secondAllocation) throw new Error('Expected two ready kitchen items')

    const saleId = randomUUID()
    await pg.query(
      `insert into sales
         (id, tenant_id, invoice_no, branch_id, restaurant_order_id, restaurant_order_no,
          restaurant_order_type, subtotal, total, paid_amount, status, is_return, payment_method, created_by)
       values ($1, $2, $3, $4, $5, $6, 'takeaway', '1.250', '1.250', '0.000', 'void', false, 'cash', $7)`,
      [saleId, tenantId, 'INV-' + saleId, branchId, order.orderId, orderNo, ownerId],
    )

    signIn(tenantId, chefId, 'chef')
    const serveResponse = await updateKitchenItemRoute(
      routeRequest(`kitchen-orders/${batchId}/items/${firstAllocation}`, 'PUT', {
        status: 'served',
        expectedStatus: 'ready',
        expectedRemainingQuantity: 1,
      }),
      { params: Promise.resolve({ id: batchId, itemId: firstAllocation }) },
    )
    expect(serveResponse.status).toBe(200)
    expect(await countCollections(tenantId, branchId, order.orderId)).toBe(0)

    const statuses = await pg.query<{ id: string; status: string }>(
      `select id::text as id, status::text as status
         from kitchen_order_items
        where tenant_id = $1 and kitchen_order_id = $2
        order by id`,
      [tenantId, batchId],
    )
    const statusById = new Map(statuses.rows.map(row => [row.id, row.status] as const))
    expect(statusById.get(firstAllocation)).toBe('served')
    expect(statusById.get(secondAllocation)).toBe('ready')
  })

  it('refuses an unpaid dine-in bump and lets a paid bump leave the screen without a false kds collection (AC-095)', async () => {
    const { a, roles } = fixture
    const tenantId = a.tenantId
    const ownerId = roles[0].owner
    const branchId = await createRestaurantBranch(tenantId)
    const orderNo = 'RO-540004'
    const chefId = await createScopedActor(tenantId, branchId, 'chef')
    const order = await createReadyOrder(tenantId, ownerId, branchId, orderNo, {
      orderType: 'dine_in',
    })
    const scope = boardScope(tenantId, branchId, ['dine_in'])

    const before = await guestBoard(tenantId, ownerId, scope)
    expect(before.ready.includes(orderNo)).toBe(true)

    signIn(tenantId, chefId, 'chef')
    const unpaid = await updateKitchenOrderRoute(
      routeRequest(`kitchen-orders/${order.batchId}`, 'PUT', { action: 'bump' }),
      { params: Promise.resolve({ id: order.batchId }) },
    )
    expect(unpaid.status).toBe(409)
    const unpaidBody = await unpaid.json() as { error?: unknown }
    expect(unpaidBody.error).toBe('Paid ticket required')
    expect(await countCollections(tenantId, branchId, order.orderId)).toBe(0)

    const stillVisible = await guestBoard(tenantId, ownerId, scope)
    expect(stillVisible.ready.includes(orderNo)).toBe(true)

    await markOrderPaid(
      tenantId, branchId, order.orderId, orderNo, 'dine_in', ownerId,
    )
    const paid = await updateKitchenOrderRoute(
      routeRequest(`kitchen-orders/${order.batchId}`, 'PUT', { action: 'bump' }),
      { params: Promise.resolve({ id: order.batchId }) },
    )
    expect(paid.status).toBe(200)

    const left = await pg.query<{ left_screen_at: string | null }>(
      `select left_screen_at::text as left_screen_at
         from kitchen_orders
        where tenant_id = $1 and id = $2`,
      [tenantId, order.batchId],
    )
    const leftRow = left.rows[0]
    expect(leftRow !== undefined && leftRow.left_screen_at !== null).toBe(true)
    expect(await countCollections(tenantId, branchId, order.orderId)).toBe(0)

    const after = await guestBoard(tenantId, ownerId, scope)
    expect(after.ready.includes(orderNo)).toBe(false)
    expect(after.preparing.includes(orderNo)).toBe(false)
  })

  it('preserves cashier attribution, exposes the kitchen collection indication, and reconciles chef mark_served without a duplicate collection (AC-090, T063)', async () => {
    const { a, roles } = fixture
    const tenantId = a.tenantId
    const ownerId = roles[0].owner
    const branchId = await createRestaurantBranch(tenantId)
    const orderNo = 'RO-540005'
    const cashierId = await createScopedActor(tenantId, branchId, 'cashier')
    const chefId = await createScopedActor(tenantId, branchId, 'chef')
    const order = await createReadyOrder(tenantId, ownerId, branchId, orderNo)
    const scope = boardScope(tenantId, branchId)

    const before = await guestBoard(tenantId, ownerId, scope)
    expect(before.ready.includes(orderNo)).toBe(true)

    const revision = await requirePreparationRevision(tenantId, branchId, order.orderId)
    await pg.query(
      `update kitchen_orders set updated_at = now() - interval '2 minutes' where tenant_id = $1 and id = $2`,
      [tenantId, order.batchId],
    )
    const beforePickup = new Date().toISOString()
    signIn(tenantId, cashierId, 'cashier')
    const prePickupDiff = await getKitchenOrdersRoute(
      new NextRequest(`http://localhost/api/kitchen-orders?updatedSince=${encodeURIComponent(beforePickup)}`),
    )
    expect(prePickupDiff.status).toBe(200)
    const prePickupPayload = (await prePickupDiff.json()) as { data?: Array<{ id?: string }> }
    expect((prePickupPayload.data ?? []).some(t => t?.id === order.batchId)).toBe(false)
    const pickup = await recordPickupRoute(
      routeRequest(`restaurant-orders/${order.orderId}/picked-up`, 'POST', {
        expectedPreparationRevision: revision,
        paymentChecked: true,
      }),
      { params: Promise.resolve({ id: order.orderId }) },
    )
    expect(pickup.status).toBe(200)
    const picked = await pickup.json() as { pickedUp?: unknown; handedAt?: unknown; orderNo?: unknown }
    expect(picked.pickedUp === true).toBe(true)
    expect(picked.orderNo === orderNo).toBe(true)
    expect(typeof picked.handedAt === 'string' && !Number.isNaN(Date.parse(picked.handedAt))).toBe(true)

    const updatedResponse = await getKitchenOrdersRoute(
      new NextRequest(
        'http://localhost/api/kitchen-orders?updatedSince=' + encodeURIComponent(beforePickup),
      ),
    )
    expect(updatedResponse.status).toBe(200)
    const updatedBody = await updatedResponse.json() as {
      data?: Array<Record<string, unknown> | null>
    }
    const updatedTicket = updatedBody.data?.find(
      entry => entry !== null && entry !== undefined && entry.id === order.batchId,
    )
    expect(updatedTicket !== undefined && updatedTicket !== null).toBe(true)
    expect(updatedTicket?.collectedByCashier === true).toBe(true)

    const rows = await collectionRows(tenantId, branchId, order.orderId)
    expect(rows.length).toBe(1)
    const collection = rows[0]
    if (!collection) throw new Error('Missing cashier collection')
    expect(collection.source).toBe('cashier')
    expect(collection.handed_by).toBe(cashierId)
    expect(collection.payment_checked === true).toBe(true)

    const afterPickup = await guestBoard(tenantId, ownerId, scope)
    expect(afterPickup.ready.includes(orderNo)).toBe(false)

    signIn(tenantId, chefId, 'chef')
    const listResponse = await getKitchenOrdersRoute(
      new NextRequest('http://localhost/api/kitchen-orders'),
    )
    expect(listResponse.status).toBe(200)
    const tickets = await listResponse.json() as Array<Record<string, unknown>>
    const ticket = tickets.find(entry => entry.id === order.batchId)
    if (!ticket) throw new Error(`Missing kitchen ticket ${order.batchId}`)
    expect(ticket.collected === true).toBe(true)
    expect(ticket.collectedByCashier === true).toBe(true)
    expect(
      typeof ticket.collectedAt === 'string' && !Number.isNaN(Date.parse(ticket.collectedAt)),
    ).toBe(true)
    expect(
      Object.prototype.hasOwnProperty.call(ticket, 'handedBy')
        || Object.prototype.hasOwnProperty.call(ticket, 'handed_by'),
    ).toBe(false)
    const forbiddenFinancialKeys = [
      'paymentChecked',
      'payment_checked',
      'total',
      'subtotal',
      'invoiceTotal',
      'outstanding',
      'tipAmount',
      'discountAmount',
      'taxAmount',
    ]
    expect(
      forbiddenFinancialKeys.some(key => Object.prototype.hasOwnProperty.call(ticket, key)),
    ).toBe(false)
    expect(JSON.stringify(ticket).includes(cashierId)).toBe(false)

    const reconciled = await updateKitchenOrderRoute(
      routeRequest(`kitchen-orders/${order.batchId}`, 'PUT', { action: 'mark_served' }),
      { params: Promise.resolve({ id: order.batchId }) },
    )
    expect(reconciled.status).toBe(200)
    const items = await pg.query<{ status: string }>(
      `select status::text as status
         from kitchen_order_items
        where tenant_id = $1 and kitchen_order_id = $2
        order by id`,
      [tenantId, order.batchId],
    )
    expect(items.rows.length > 0 && items.rows.every(row => row.status === 'served')).toBe(true)

    const rowsAfter = await collectionRows(tenantId, branchId, order.orderId)
    expect(rowsAfter.length).toBe(1)
    const preserved = rowsAfter[0]
    if (!preserved) throw new Error('Missing preserved cashier collection')
    expect(preserved.source).toBe('cashier')
    expect(preserved.handed_by).toBe(cashierId)
    expect(await countCollectionActivity(tenantId, preserved.id)).toBe(1)
  })

  it('re-announces a collected order after Batch 2 work and records an independent second collection covering only Batch 2 (T061, 034 T054)', async () => {
    const { a, roles } = fixture
    const tenantId = a.tenantId
    const ownerId = roles[0].owner
    const branchId = await createRestaurantBranch(tenantId)
    const orderNo = 'RO-540006'
    const cashierId = await createScopedActor(tenantId, branchId, 'cashier')
    const menuItem = await tenantMenuItem(tenantId)
    const unitPrice = await menuItemSellingPrice(tenantId, menuItem.id)

    const seeded = await seedOrder({
      tenantId,
      branchId,
      orderNo,
      lines: [{ quantity: 1, unitPrice: '1.250' }],
    })
    const { batchId: batch1Id } = await submitOrder(tenantId, ownerId, seeded.orderId)
    await prepareTicketFor(tenantId, ownerId, seeded.orderId, batch1Id, 'all_ready')

    const batch1Allocations = await batchAllocationIds(tenantId, batch1Id)
    const batch1Allocation = batch1Allocations[0]
    if (batch1Allocations.length !== 1 || !batch1Allocation) {
      throw new Error('Expected one allocation in Batch 1')
    }

    const scope = boardScope(tenantId, branchId)
    const baseline = await guestBoard(tenantId, ownerId, scope)
    expect(baseline.ready.includes(orderNo)).toBe(true)
    const baselineCursor = baseline.cursor

    const revision1 = await requirePreparationRevision(tenantId, branchId, seeded.orderId)
    signIn(tenantId, cashierId, 'cashier')
    const firstPickup = await recordPickupRoute(
      routeRequest(`restaurant-orders/${seeded.orderId}/picked-up`, 'POST', {
        expectedPreparationRevision: revision1,
        paymentChecked: true,
      }),
      { params: Promise.resolve({ id: seeded.orderId }) },
    )
    expect(firstPickup.status).toBe(200)

    const firstRows = await collectionRows(tenantId, branchId, seeded.orderId)
    expect(firstRows.length).toBe(1)
    const firstCollection = firstRows[0]
    if (!firstCollection) throw new Error('Missing Batch 1 collection')
    const firstId = firstCollection.id
    const firstHandedAt = firstCollection.handed_at
    const firstCovered = await collectionAllocationIds(
      tenantId, branchId, seeded.orderId, firstId,
    )
    expect(firstCovered.length).toBe(1)
    expect(firstCovered.includes(batch1Allocation)).toBe(true)

    const afterCollect = await guestBoard(tenantId, ownerId, scope, baselineCursor)
    expect(afterCollect.ready.includes(orderNo)).toBe(false)
    expect(afterCollect.announcements.includes(orderNo)).toBe(false)

    signIn(tenantId, ownerId, 'owner')
    const addResponse = await addOrderItemRoute(
      routeRequest(`restaurant-orders/${seeded.orderId}/items`, 'POST', {
        itemId: menuItem.id,
        quantity: 1,
        unitPrice,
        expectedUpdatedAt: await currentOrderVersion(tenantId, seeded.orderId),
      }),
      { params: Promise.resolve({ id: seeded.orderId }) },
    )
    expect(addResponse.status).toBe(200)

    const afterAdd = await guestBoard(tenantId, ownerId, scope, baselineCursor)
    expect(afterAdd.preparing.includes(orderNo)).toBe(false)
    expect(afterAdd.ready.includes(orderNo)).toBe(false)
    expect(afterAdd.announcements.includes(orderNo)).toBe(false)

    const sendResponse = await sendOrderRoute(
      routeRequest(`restaurant-orders/${seeded.orderId}/send`, 'POST', {
        expectedUpdatedAt: await currentOrderVersion(tenantId, seeded.orderId),
      }),
      { params: Promise.resolve({ id: seeded.orderId }) },
    )
    expect(sendResponse.status).toBe(200)
    const sent = await sendResponse.json() as { batch?: { id?: unknown } }
    const batch2RawId = sent.batch?.id
    expect(typeof batch2RawId === 'string' && batch2RawId.length > 0).toBe(true)
    if (typeof batch2RawId !== 'string') throw new Error('Missing Batch 2 id')
    const batch2Id = batch2RawId

    const afterSend = await guestBoard(tenantId, ownerId, scope, baselineCursor)
    expect(afterSend.preparing.includes(orderNo)).toBe(true)
    expect(afterSend.ready.includes(orderNo)).toBe(false)

    const readyResponse = await updateKitchenOrderRoute(
      routeRequest(`kitchen-orders/${batch2Id}`, 'PUT', { action: 'all_ready' }),
      { params: Promise.resolve({ id: batch2Id }) },
    )
    expect(readyResponse.status).toBe(200)
    expect(await requireReadyCycle(tenantId, branchId, seeded.orderId)).toBe(2)

    const afterReady = await guestBoard(tenantId, ownerId, scope, baselineCursor)
    expect(afterReady.ready.includes(orderNo)).toBe(true)
    expect(afterReady.announcements.includes(orderNo)).toBe(true)

    const batch2Allocations = await batchAllocationIds(tenantId, batch2Id)
    const batch2Allocation = batch2Allocations[0]
    if (batch2Allocations.length !== 1 || !batch2Allocation) {
      throw new Error('Expected one allocation in Batch 2')
    }

    const revision2 = await requirePreparationRevision(tenantId, branchId, seeded.orderId)
    signIn(tenantId, cashierId, 'cashier')
    const secondPickup = await recordPickupRoute(
      routeRequest(`restaurant-orders/${seeded.orderId}/picked-up`, 'POST', {
        expectedPreparationRevision: revision2,
        paymentChecked: true,
      }),
      { params: Promise.resolve({ id: seeded.orderId }) },
    )
    expect(secondPickup.status).toBe(200)

    const finalRows = await collectionRows(tenantId, branchId, seeded.orderId)
    expect(finalRows.length).toBe(2)
    const preservedFirst = finalRows.find(row => row.id === firstId)
    if (!preservedFirst) throw new Error('Missing original Batch 1 collection row')
    expect(preservedFirst.handed_at === firstHandedAt).toBe(true)
    expect(preservedFirst.source).toBe('cashier')
    expect(preservedFirst.handed_by).toBe(cashierId)

    const secondCollection = finalRows.find(row => row.id !== firstId)
    if (!secondCollection) throw new Error('Missing Batch 2 collection row')
    expect(secondCollection.id !== firstId).toBe(true)
    expect(secondCollection.source).toBe('cashier')
    expect(secondCollection.handed_by).toBe(cashierId)

    const firstCoveredAfter = await collectionAllocationIds(
      tenantId, branchId, seeded.orderId, firstId,
    )
    expect(firstCoveredAfter.length).toBe(1)
    expect(firstCoveredAfter.includes(batch1Allocation)).toBe(true)

    const secondCovered = await collectionAllocationIds(
      tenantId, branchId, seeded.orderId, secondCollection.id,
    )
    expect(secondCovered.length).toBe(1)
    expect(secondCovered.includes(batch2Allocation)).toBe(true)
    expect(secondCovered.includes(batch1Allocation)).toBe(false)

    const afterSecondCollect = await guestBoard(tenantId, ownerId, scope, baselineCursor)
    expect(afterSecondCollect.ready.includes(orderNo)).toBe(false)
  })
})
