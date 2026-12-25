/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { seedDisplayFixture } from '@/lib/db/test-support/customer-display-fixture'
import { withTenant } from '@/lib/db/tenant-context'
import { RESTAURANT_ORDER_TYPES, type RestaurantOrderType } from '@/lib/pos/restaurant-order-type-policy'
import { loadCustomerDisplayEvidence } from '../evidence'
import { projectPreparation, type Portion, type PreparationOrder } from '../projection'

jest.setTimeout(120000)

let pg: PGlite

jest.mock('@/lib/db/pool', () => ({
  getTenantPool: () => pgliteAsPool(pg),
  getSharedPool: () => pgliteAsPool(pg),
  closeSharedPool: jest.fn(),
}))

const previousAppRole = process.env.DATABASE_APP_ROLE

type Fixture = Awaited<ReturnType<typeof seedDisplayFixture>>
type Scope = {
  tenantId: string
  branchId: string
  orderTypes: readonly RestaurantOrderType[]
}
type OrderLineSpec = {
  quantity: number
  unitPrice: string
}
type BatchSpec = {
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
  batches?: readonly BatchSpec[]
}

let fixture: Fixture
let branchSequence = 0
const itemByTenant = new Map<string, { id: string; name: string }>()

const asUser = (tenantId: string, id: string) => ({ user: { tenantId, id } })
const compareText = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0)

function toObservableProjection(orders: ReturnType<typeof projectPreparation>) {
  return orders
    .map(order => ({ orderNo: order.orderNo, state: order.state }))
    .sort((a, b) => compareText(a.orderNo, b.orderNo))
}

function totalCoveredQuantity(order: ReturnType<typeof projectPreparation>[number]): number {
  return order.coverage.reduce((sum, entry) => sum + entry.coveredQuantity, 0)
}

function canonicalizeGroupedEvidence(orders: readonly PreparationOrder[]) {
  return orders
    .map(order => ({
      tenantId: order.tenantId,
      branchId: order.branchId,
      orderType: order.orderType,
      orderNo: order.orderNo,
      status: order.status,
      commercial: order.commercial,
      underReview: order.underReview,
      lineQuantities: order.items.map(line => line.quantity).sort((a, b) => a - b),
      batches: order.kitchenOrders
        .map(batch => ({
          batchNo: batch.batchNo,
          leftScreenAt: batch.leftScreenAt ? batch.leftScreenAt.getTime() : null,
          offlineHandoff: batch.offlineHandoff,
          items: batch.items
            .map(item => ({
              status: item.status,
              submittedQuantity: item.submittedQuantity,
              legacyBaselineQuantity: item.legacyBaselineQuantity,
              voidedQuantity: item.voidedQuantity,
              collected: item.collected ?? false,
            }))
            .sort((a, b) =>
              compareText(
                JSON.stringify(a),
                JSON.stringify(b),
              ),
            ),
        }))
        .sort((a, b) => (a.batchNo ?? -1) - (b.batchNo ?? -1)),
    }))
    .sort((a, b) => compareText(a.orderNo ?? '', b.orderNo ?? ''))
}

function amountTextFromLines(lines: readonly OrderLineSpec[]): string {
  const fils = lines.reduce((sum, line) => {
    const [whole, fraction = ''] = line.unitPrice.split('.')
    const unitFils = Number(whole) * 1000 + Number(fraction.padEnd(3, '0'))
    return sum + unitFils * line.quantity
  }, 0)
  return `${Math.floor(fils / 1000)}.${String(fils % 1000).padStart(3, '0')}`
}

async function createRestaurantBranch(tenantId: string): Promise<string> {
  const code = 'CDJ' + String(++branchSequence).padStart(4, '0')
  const activity = await pg.query<{ id: string }>(
    `select id::text
       from activities
      where tenant_id = $1 and business_type = 'restaurant' and is_default = true
      limit 1`,
    [tenantId],
  )
  expect(activity.rows).toHaveLength(1)
  const branchId = randomUUID()
  await pg.query(
    `insert into branches (id, tenant_id, activity_id, code, name, is_default, is_active, kitchen_output)
     values ($1, $2, $3, $4, $5, false, true, 'kds')`,
    [branchId, tenantId, activity.rows[0].id, code, code],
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
  expect(result.rows).toHaveLength(1)
  itemByTenant.set(tenantId, result.rows[0])
  return result.rows[0]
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
  const total = amountTextFromLines(lines)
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
       (id, tenant_id, branch_id, table_id, order_no, order_type, status, subtotal, total)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $8)`,
    [orderId, tenantId, branchId, tableId, orderNo, orderType, status, total],
  )

  if (tableId && (status === 'open' || status === 'closed')) {
    await pg.query(
      `update restaurant_tables
          set current_order_id = $3
        where tenant_id = $1 and id = $2`,
      [tenantId, tableId, orderId],
    )
  }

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

async function loadEvidence(actorId: string, scope: Scope): Promise<PreparationOrder[]> {
  return withTenant(asUser(scope.tenantId, actorId), db =>
    loadCustomerDisplayEvidence(db, scope.tenantId, scope.branchId, scope.orderTypes),
  )
}

beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  pg = await createMigratedPglite()
  fixture = await seedDisplayFixture(pg)
})

afterAll(async () => {
  if (previousAppRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = previousAppRole
  await pg?.close()
})

it('excludes draft orders and publishes the first confirmed pending and preparing work once', async () => {
  const { a, roles } = fixture
  const ownerA = roles[0].owner
  const branchId = await createRestaurantBranch(a.tenantId)
  const scope: Scope = { tenantId: a.tenantId, branchId, orderTypes: ['takeaway'] }

  // AC-001: saved KWD 3.750 takeaway with no confirmed kitchen submission stays hidden.
  const draft = await seedOrder({
    tenantId: a.tenantId,
    branchId,
    orderNo: 'RO-000042',
    lines: [{ quantity: 1, unitPrice: '3.750' }],
  })
  expect(projectPreparation(scope, await loadEvidence(ownerA, scope))).toEqual([])

  // A kitchen batch header with no submitted allocations still represents no confirmed work.
  await seedOrder({
    tenantId: a.tenantId,
    branchId,
    orderNo: 'RO-000043',
    lines: [{ quantity: 1, unitPrice: '2.500' }],
    batches: [{
      batchNo: 1,
      status: 'pending',
      createdAt: '2026-12-20T10:00:00.000Z',
      items: [],
    }],
  })
  expect(projectPreparation(scope, await loadEvidence(ownerA, scope))).toEqual([])

  // AC-002: first confirmed pending kitchen submission appears once under preparing.
  const batchId = randomUUID()
  const allocationId = randomUUID()
  await pg.query(
    `insert into kitchen_orders
       (id, tenant_id, restaurant_order_id, batch_no, status, created_at, updated_at)
     values ($1, $2, $3, 1, 'pending', '2026-12-20T10:01:00.000Z', '2026-12-20T10:01:00.000Z')`,
    [batchId, a.tenantId, draft.orderId],
  )
  await pg.query(
    `insert into kitchen_order_items
       (id, tenant_id, kitchen_order_id, restaurant_order_item_id, submitted_quantity, status)
     values ($1, $2, $3, $4, 1, 'pending')`,
    [allocationId, a.tenantId, batchId, draft.lineIds[0]],
  )

  const pendingProjected = projectPreparation(scope, await loadEvidence(ownerA, scope))
  expect(toObservableProjection(pendingProjected)).toEqual([
    { orderNo: 'RO-000042', state: 'preparing' },
  ])
  expect(pendingProjected[0].coverage).toHaveLength(1)
  expect(totalCoveredQuantity(pendingProjected[0])).toBe(1)

  // AC-003: starting preparation keeps the order once under preparing.
  await pg.query(
    `update kitchen_order_items set status = 'preparing'
      where tenant_id = $1 and id = $2`,
    [a.tenantId, allocationId],
  )
  await pg.query(
    `update kitchen_orders set status = 'preparing', updated_at = '2026-12-20T10:02:00.000Z'
      where tenant_id = $1 and id = $2`,
    [a.tenantId, batchId],
  )

  const preparingProjected = projectPreparation(scope, await loadEvidence(ownerA, scope))
  expect(toObservableProjection(preparingProjected)).toEqual([
    { orderNo: 'RO-000042', state: 'preparing' },
  ])
  expect(preparingProjected[0].coverage).toHaveLength(1)
  expect(totalCoveredQuantity(preparingProjected[0])).toBe(1)

  // A committed ready order in the same branch surfaces with state ready alongside preparing work.
  await seedOrder({
    tenantId: a.tenantId,
    branchId,
    orderNo: 'RO-000044',
    lines: [{ quantity: 1, unitPrice: '1.500' }],
    batches: [{
      batchNo: 1,
      status: 'ready',
      createdAt: '2026-12-20T10:03:00.000Z',
      items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }],
    }],
  })
  expect(toObservableProjection(projectPreparation(scope, await loadEvidence(ownerA, scope)))).toEqual([
    { orderNo: 'RO-000042', state: 'preparing' },
    { orderNo: 'RO-000044', state: 'ready' },
  ])
})

it('filters orders by requested order types including default takeaway, all four, subset, and empty list', async () => {
  const { a, roles } = fixture
  const ownerA = roles[0].owner
  const branchAll = await createRestaurantBranch(a.tenantId)
  const branchSubset = await createRestaurantBranch(a.tenantId)

  const branchAllOrders: ReadonlyArray<{ orderType: RestaurantOrderType; orderNo: string; unitPrice: string }> = [
    { orderType: 'takeaway', orderNo: 'RO-000011', unitPrice: '3.750' },
    { orderType: 'dine_in', orderNo: 'RO-000012', unitPrice: '8.500' },
    { orderType: 'delivery', orderNo: 'RO-000013', unitPrice: '5.250' },
    { orderType: 'drive_through', orderNo: 'RO-000014', unitPrice: '4.125' },
  ]
  for (const [index, spec] of branchAllOrders.entries()) {
    await seedOrder({
      tenantId: a.tenantId,
      branchId: branchAll,
      orderNo: spec.orderNo,
      orderType: spec.orderType,
      lines: [{ quantity: 1, unitPrice: spec.unitPrice }],
      batches: [{
        batchNo: 1,
        status: 'pending',
        createdAt: `2026-12-20T11:0${index}:00.000Z`,
        items: [{ lineIndex: 0, submittedQuantity: 1, status: 'pending' }],
      }],
    })
  }

  const branchSubsetOrders: ReadonlyArray<{ orderType: RestaurantOrderType; orderNo: string; unitPrice: string }> = [
    { orderType: 'takeaway', orderNo: 'RO-000021', unitPrice: '2.000' },
    { orderType: 'dine_in', orderNo: 'RO-000022', unitPrice: '4.000' },
    { orderType: 'delivery', orderNo: 'RO-000023', unitPrice: '6.000' },
    { orderType: 'drive_through', orderNo: 'RO-000024', unitPrice: '3.000' },
  ]
  for (const [index, spec] of branchSubsetOrders.entries()) {
    await seedOrder({
      tenantId: a.tenantId,
      branchId: branchSubset,
      orderNo: spec.orderNo,
      orderType: spec.orderType,
      lines: [{ quantity: 1, unitPrice: spec.unitPrice }],
      batches: [{
        batchNo: 1,
        status: 'pending',
        createdAt: `2026-12-20T11:1${index}:00.000Z`,
        items: [{ lineIndex: 0, submittedQuantity: 1, status: 'pending' }],
      }],
    })
  }

  // AC-006: default takeaway selection excludes dine_in, delivery, and drive_through.
  const takeawayScope: Scope = { tenantId: a.tenantId, branchId: branchAll, orderTypes: ['takeaway'] }
  const takeawayEvidence = await loadEvidence(ownerA, takeawayScope)
  expect(takeawayEvidence.every(order => order.orderType === 'takeaway' && order.branchId === branchAll)).toBe(true)
  expect(toObservableProjection(projectPreparation(takeawayScope, takeawayEvidence))).toEqual([
    { orderNo: 'RO-000011', state: 'preparing' },
  ])

  // AC-075: all four selected types are published in branchAll.
  const allTypesScope: Scope = { tenantId: a.tenantId, branchId: branchAll, orderTypes: RESTAURANT_ORDER_TYPES }
  const allTypesEvidence = await loadEvidence(ownerA, allTypesScope)
  expect(toObservableProjection(projectPreparation(allTypesScope, allTypesEvidence))).toEqual([
    { orderNo: 'RO-000011', state: 'preparing' },
    { orderNo: 'RO-000012', state: 'preparing' },
    { orderNo: 'RO-000013', state: 'preparing' },
    { orderNo: 'RO-000014', state: 'preparing' },
  ])

  // AC-075: subset selection publishes only delivery and drive_through in branchSubset.
  const subsetScope: Scope = {
    tenantId: a.tenantId,
    branchId: branchSubset,
    orderTypes: ['delivery', 'drive_through'],
  }
  const subsetEvidence = await loadEvidence(ownerA, subsetScope)
  expect(subsetEvidence.every(order =>
    order.branchId === branchSubset && (order.orderType === 'delivery' || order.orderType === 'drive_through'),
  )).toBe(true)
  expect(toObservableProjection(projectPreparation(subsetScope, subsetEvidence))).toEqual([
    { orderNo: 'RO-000023', state: 'preparing' },
    { orderNo: 'RO-000024', state: 'preparing' },
  ])

  // Empty orderTypes selection returns empty without error.
  const emptyTypesScope: Scope = { tenantId: a.tenantId, branchId: branchAll, orderTypes: [] }
  const emptyTypesEvidence = await loadEvidence(ownerA, emptyTypesScope)
  expect(emptyTypesEvidence).toEqual([])
  expect(projectPreparation(emptyTypesScope, emptyTypesEvidence)).toEqual([])
})

it('excludes sibling branches and isolates identical order numbers across tenants', async () => {
  const { a, b, a1, roles } = fixture
  const ownerA = roles[0].owner
  const ownerB = roles[1].owner
  const branchA1 = await createRestaurantBranch(a.tenantId)
  const branchA2 = await createRestaurantBranch(a.tenantId)
  const branchB1 = await createRestaurantBranch(b.tenantId)

  // Identical RO-000042 across A1 (preparing), A2 (ready), and B1 (ready).
  await seedOrder({
    tenantId: a.tenantId,
    branchId: branchA1,
    orderNo: 'RO-000042',
    lines: [{ quantity: 1, unitPrice: '3.750' }],
    batches: [{
      batchNo: 1,
      status: 'pending',
      createdAt: '2026-12-20T12:00:00.000Z',
      items: [{ lineIndex: 0, submittedQuantity: 1, status: 'pending' }],
    }],
  })
  await seedOrder({
    tenantId: a.tenantId,
    branchId: branchA2,
    orderNo: 'RO-000042',
    lines: [{ quantity: 1, unitPrice: '3.750' }],
    batches: [{
      batchNo: 1,
      status: 'ready',
      createdAt: '2026-12-20T12:00:00.000Z',
      items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }],
    }],
  })
  await seedOrder({
    tenantId: a.tenantId,
    branchId: branchA2,
    orderNo: 'RO-000051',
    lines: [{ quantity: 1, unitPrice: '1.000' }],
    batches: [{
      batchNo: 1,
      status: 'ready',
      createdAt: '2026-12-20T12:01:00.000Z',
      items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }],
    }],
  })
  await seedOrder({
    tenantId: b.tenantId,
    branchId: branchB1,
    orderNo: 'RO-000042',
    lines: [{ quantity: 1, unitPrice: '3.750' }],
    batches: [{
      batchNo: 1,
      status: 'ready',
      createdAt: '2026-12-20T12:00:00.000Z',
      items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }],
    }],
  })
  await seedOrder({
    tenantId: b.tenantId,
    branchId: branchB1,
    orderNo: 'RO-000052',
    lines: [{ quantity: 1, unitPrice: '1.000' }],
    batches: [{
      batchNo: 1,
      status: 'ready',
      createdAt: '2026-12-20T12:01:00.000Z',
      items: [{ lineIndex: 0, submittedQuantity: 1, status: 'ready' }],
    }],
  })

  // AC-025: Tenant A branch A1 observes only its own preparing RO-000042 without collision or leak.
  const scopeA1: Scope = { tenantId: a.tenantId, branchId: branchA1, orderTypes: ['takeaway'] }
  const evidenceA1 = await loadEvidence(ownerA, scopeA1)
  expect(evidenceA1.every(order =>
    order.tenantId === a.tenantId && order.branchId === branchA1 && order.orderType === 'takeaway',
  )).toBe(true)
  expect(toObservableProjection(projectPreparation(scopeA1, evidenceA1))).toEqual([
    { orderNo: 'RO-000042', state: 'preparing' },
  ])

  const scopeB1: Scope = { tenantId: b.tenantId, branchId: branchB1, orderTypes: ['takeaway'] }
  const evidenceB1 = await loadEvidence(ownerB, scopeB1)
  expect(evidenceB1.every(order =>
    order.tenantId === b.tenantId && order.branchId === branchB1 && order.orderType === 'takeaway',
  )).toBe(true)
  expect(toObservableProjection(projectPreparation(scopeB1, evidenceB1))).toEqual([
    { orderNo: 'RO-000042', state: 'ready' },
    { orderNo: 'RO-000052', state: 'ready' },
  ])

  // Cross-tenant branch or tenant arguments yield empty evidence under tenant A's session.
  expect(
    await withTenant(asUser(a.tenantId, ownerA), db =>
      loadCustomerDisplayEvidence(db, a.tenantId, branchB1, RESTAURANT_ORDER_TYPES),
    ),
  ).toEqual([])
  expect(
    await withTenant(asUser(a.tenantId, ownerA), db =>
      loadCustomerDisplayEvidence(db, b.tenantId, branchA1, RESTAURANT_ORDER_TYPES),
    ),
  ).toEqual([])

  // Pre-seeded display fixture branch a1 exposes only RO-000001 (a2/b1/b2 stay excluded).
  const seededScope: Scope = { tenantId: a.tenantId, branchId: a1.branchId, orderTypes: ['takeaway'] }
  const seededEvidence = await loadEvidence(ownerA, seededScope)
  expect(seededEvidence.every(order =>
    order.tenantId === a.tenantId && order.branchId === a1.branchId && order.orderType === 'takeaway',
  )).toBe(true)
  expect(toObservableProjection(projectPreparation(seededScope, seededEvidence))).toEqual([
    { orderNo: 'RO-000001', state: 'preparing' },
  ])
})

it('preserves complete public order numbers and withholds malformed or same-branch duplicate numbers', async () => {
  const { a, roles } = fixture
  const ownerA = roles[0].owner
  const branchId = await createRestaurantBranch(a.tenantId)
  const scope: Scope = { tenantId: a.tenantId, branchId, orderTypes: ['takeaway'] }
  const maxLengthNumber = 'RO-' + '0'.repeat(45) + '42'
  expect(maxLengthNumber).toHaveLength(50)

  const validOrders: ReadonlyArray<{ orderNo: string; status: Portion['status'] }> = [
    { orderNo: 'RO-000042', status: 'pending' },
    { orderNo: 'RO-0000042', status: 'preparing' },
    { orderNo: maxLengthNumber, status: 'ready' },
  ]
  for (const [index, spec] of validOrders.entries()) {
    await seedOrder({
      tenantId: a.tenantId,
      branchId,
      orderNo: spec.orderNo,
      lines: [{ quantity: 1, unitPrice: '2.000' }],
      batches: [{
        batchNo: 1,
        status: spec.status,
        createdAt: `2026-12-20T13:0${index}:00.000Z`,
        items: [{ lineIndex: 0, submittedQuantity: 1, status: spec.status }],
      }],
    })
  }

  // AC-069: invalid, non-ASCII, HTML, and UUID order numbers are withheld.
  const invalidNumbers = ['RO-1', 'RO-٠٠٠٠٤٢', '<b>42</b>', randomUUID()]
  for (const [index, orderNo] of invalidNumbers.entries()) {
    await seedOrder({
      tenantId: a.tenantId,
      branchId,
      orderNo,
      lines: [{ quantity: 1, unitPrice: '1.000' }],
      batches: [{
        batchNo: 1,
        status: 'pending',
        createdAt: `2026-12-20T13:1${index}:00.000Z`,
        items: [{ lineIndex: 0, submittedQuantity: 1, status: 'pending' }],
      }],
    })
  }

  // AC-069: duplicate public numbers within the same branch are withheld as ambiguous.
  for (const [index, status] of (['pending', 'ready'] as const).entries()) {
    await seedOrder({
      tenantId: a.tenantId,
      branchId,
      orderNo: 'RO-000099',
      lines: [{ quantity: 1, unitPrice: '1.000' }],
      batches: [{
        batchNo: 1,
        status,
        createdAt: `2026-12-20T13:2${index}:00.000Z`,
        items: [{ lineIndex: 0, submittedQuantity: 1, status }],
      }],
    })
  }

  const expected = [
    { orderNo: 'RO-000042', state: 'preparing' as const },
    { orderNo: 'RO-0000042', state: 'preparing' as const },
    { orderNo: maxLengthNumber, state: 'ready' as const },
  ].sort((left, right) => compareText(left.orderNo, right.orderNo))

  expect(toObservableProjection(projectPreparation(scope, await loadEvidence(ownerA, scope)))).toEqual(expected)
})

it('returns empty evidence and projection when a branch has no eligible work', async () => {
  const { a, b, roles } = fixture
  const ownerA = roles[0].owner
  const ownerB = roles[1].owner
  const emptyBranchA = await createRestaurantBranch(a.tenantId)
  const emptyBranchB = await createRestaurantBranch(b.tenantId)
  const draftOnlyBranch = await createRestaurantBranch(a.tenantId)
  const excludedTypeBranch = await createRestaurantBranch(a.tenantId)

  // AC-008: brand-new empty branches yield no orders or sample numbers.
  for (const [actorId, tenantId, branchId] of [
    [ownerA, a.tenantId, emptyBranchA],
    [ownerB, b.tenantId, emptyBranchB],
  ] as const) {
    const scope: Scope = { tenantId, branchId, orderTypes: RESTAURANT_ORDER_TYPES }
    const evidence = await loadEvidence(actorId, scope)
    expect(evidence).toEqual([])
    expect(projectPreparation(scope, evidence)).toEqual([])
  }

  await seedOrder({
    tenantId: a.tenantId,
    branchId: draftOnlyBranch,
    orderNo: 'RO-000301',
    lines: [{ quantity: 1, unitPrice: '3.750' }],
  })
  const draftScope: Scope = { tenantId: a.tenantId, branchId: draftOnlyBranch, orderTypes: ['takeaway'] }
  expect(projectPreparation(draftScope, await loadEvidence(ownerA, draftScope))).toEqual([])

  await seedOrder({
    tenantId: a.tenantId,
    branchId: excludedTypeBranch,
    orderNo: 'RO-000302',
    orderType: 'dine_in',
    lines: [{ quantity: 1, unitPrice: '8.500' }],
    batches: [{
      batchNo: 1,
      status: 'pending',
      createdAt: '2026-12-20T14:00:00.000Z',
      items: [{ lineIndex: 0, submittedQuantity: 1, status: 'pending' }],
    }],
  })
  const excludedScope: Scope = { tenantId: a.tenantId, branchId: excludedTypeBranch, orderTypes: ['takeaway'] }
  const excludedEvidence = await loadEvidence(ownerA, excludedScope)
  expect(excludedEvidence).toEqual([])
  expect(projectPreparation(excludedScope, excludedEvidence)).toEqual([])
})

it('returns deterministic grouped evidence without multiplying rows across batches', async () => {
  const { a, roles } = fixture
  const ownerA = roles[0].owner
  const branchId = await createRestaurantBranch(a.tenantId)
  const scope: Scope = { tenantId: a.tenantId, branchId, orderTypes: ['takeaway'] }

  // Two source lines spread across three batches (5 allocations total).
  await seedOrder({
    tenantId: a.tenantId,
    branchId,
    orderNo: 'RO-000201',
    lines: [
      { quantity: 3, unitPrice: '1.500' },
      { quantity: 2, unitPrice: '2.000' },
    ],
    batches: [
      {
        batchNo: 1,
        status: 'preparing',
        createdAt: '2026-12-20T15:01:00.000Z',
        items: [
          { lineIndex: 0, submittedQuantity: 1, status: 'pending' },
          { lineIndex: 1, submittedQuantity: 1, status: 'preparing' },
        ],
      },
      {
        batchNo: 2,
        status: 'ready',
        createdAt: '2026-12-20T15:02:00.000Z',
        items: [
          { lineIndex: 0, submittedQuantity: 1, status: 'ready' },
          { lineIndex: 1, submittedQuantity: 1, status: 'ready' },
        ],
      },
      {
        batchNo: 3,
        status: 'preparing',
        createdAt: '2026-12-20T15:03:00.000Z',
        items: [
          { lineIndex: 0, submittedQuantity: 1, status: 'preparing' },
        ],
      },
    ],
  })

  // Second multi-batch order whose allocations are all ready (3 allocations across 2 batches).
  await seedOrder({
    tenantId: a.tenantId,
    branchId,
    orderNo: 'RO-000202',
    lines: [
      { quantity: 2, unitPrice: '1.250' },
      { quantity: 1, unitPrice: '0.750' },
    ],
    batches: [
      {
        batchNo: 1,
        status: 'ready',
        createdAt: '2026-12-20T15:04:00.000Z',
        items: [
          { lineIndex: 0, submittedQuantity: 1, status: 'ready' },
          { lineIndex: 1, submittedQuantity: 1, status: 'ready' },
        ],
      },
      {
        batchNo: 2,
        status: 'ready',
        createdAt: '2026-12-20T15:05:00.000Z',
        items: [
          { lineIndex: 0, submittedQuantity: 1, status: 'ready' },
        ],
      },
    ],
  })

  const firstEvidence = await loadEvidence(ownerA, scope)
  const secondEvidence = await loadEvidence(ownerA, scope)

  expect(firstEvidence).toHaveLength(2)
  expect(new Set(firstEvidence.map(order => order.id)).size).toBe(2)

  for (const order of firstEvidence) {
    expect(new Set(order.items.map(line => line.id)).size).toBe(order.items.length)
    expect(new Set(order.kitchenOrders.map(batch => batch.id)).size).toBe(order.kitchenOrders.length)
    const allocationIds = order.kitchenOrders.flatMap(batch => batch.items.map(item => item.id))
    expect(new Set(allocationIds).size).toBe(allocationIds.length)
    for (const batch of order.kitchenOrders) {
      expect(Number.isFinite(Date.prototype.getTime.call(batch.createdAt))).toBe(true)
    }
  }

  expect(canonicalizeGroupedEvidence(secondEvidence)).toEqual(canonicalizeGroupedEvidence(firstEvidence))

  const byOrderNo = new Map(firstEvidence.map(order => [order.orderNo, order]))
  const preparingOrder = byOrderNo.get('RO-000201')
  const readyOrder = byOrderNo.get('RO-000202')
  expect(preparingOrder).toBeDefined()
  expect(readyOrder).toBeDefined()

  expect(preparingOrder!.items.map(line => line.quantity).sort((x, y) => x - y)).toEqual([2, 3])
  expect(preparingOrder!.kitchenOrders.map(batch => batch.batchNo).sort((x, y) => (x ?? -1) - (y ?? -1))).toEqual([1, 2, 3])
  expect(
    Object.fromEntries(preparingOrder!.kitchenOrders.map(batch => [String(batch.batchNo), batch.items.length])),
  ).toEqual({
    '1': 2,
    '2': 2,
    '3': 1,
  })
  expect(
    preparingOrder!.kitchenOrders.flatMap(batch => batch.items).reduce((sum, item) => sum + (item.submittedQuantity ?? 0), 0),
  ).toBe(5)

  expect(readyOrder!.items.map(line => line.quantity).sort((x, y) => x - y)).toEqual([1, 2])
  expect(readyOrder!.kitchenOrders.map(batch => batch.batchNo).sort((x, y) => (x ?? -1) - (y ?? -1))).toEqual([1, 2])
  expect(
    Object.fromEntries(readyOrder!.kitchenOrders.map(batch => [String(batch.batchNo), batch.items.length])),
  ).toEqual({
    '1': 2,
    '2': 1,
  })
  expect(
    readyOrder!.kitchenOrders.flatMap(batch => batch.items).reduce((sum, item) => sum + (item.submittedQuantity ?? 0), 0),
  ).toBe(3)

  const firstProjection = projectPreparation(scope, firstEvidence)
  const secondProjection = projectPreparation(scope, secondEvidence)
  expect(toObservableProjection(firstProjection)).toEqual([
    { orderNo: 'RO-000201', state: 'preparing' },
    { orderNo: 'RO-000202', state: 'ready' },
  ])
  expect(toObservableProjection(secondProjection)).toEqual(toObservableProjection(firstProjection))

  const projectedByNo = new Map(firstProjection.map(row => [row.orderNo, row]))
  const projectedPreparing = projectedByNo.get('RO-000201')!
  const projectedReady = projectedByNo.get('RO-000202')!

  expect(projectedPreparing.coverage).toHaveLength(5)
  expect(new Set(projectedPreparing.coverage.map(entry => entry.kitchenOrderItemId)).size).toBe(5)
  expect(totalCoveredQuantity(projectedPreparing)).toBe(5)

  expect(projectedReady.coverage).toHaveLength(3)
  expect(new Set(projectedReady.coverage.map(entry => entry.kitchenOrderItemId)).size).toBe(3)
  expect(totalCoveredQuantity(projectedReady)).toBe(3)
})
