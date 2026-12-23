/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import {
  asAppUser,
  captureTenantSnapshot,
  createUomTenant,
  expectUnchanged,
  seedReferenceFixture,
  setStock,
  tableCount,
  type ReferenceFixture,
  type UomTenantFixture,
} from '@/lib/uom/test-support/fixtures'
import type { CompanySession } from '@/lib/auth'

let mockPool: ReturnType<typeof pgliteAsPool>
let mockSession: CompanySession | null = null

jest.mock('@/lib/db/pool', () => ({
  getTenantPool: () => mockPool,
  getSharedPool: () => mockPool,
  closeSharedPool: async () => {},
}))
jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(async () => mockSession),
  resolveUserIdRequired: jest.fn(async (s: CompanySession) => s.user.id),
}))
jest.mock('@/lib/websocket/broadcast', () => ({
  logAndBroadcast: jest.fn(),
  broadcastChange: jest.fn(),
}))
jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import { logError } from '@/lib/ai/error-logger'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { GET as getWorkOrder } from '@/app/api/work-orders/[id]/route'

jest.setTimeout(300000)

const mockLogAndBroadcast = logAndBroadcast as jest.Mock
const mockLogError = logError as jest.Mock

const BASE_UNIT_PRICE_FILS = 350
const ALT_UNIT_PRICE_FILS = 500
const BASE_COST_PRICE_FILS = 250
const SNAPSHOT_TABLES = [
  'work_orders',
  'work_order_parts',
  'insurance_estimates',
  'insurance_estimate_items',
  'warehouse_stock',
  'stock_movements',
  'stock_transfers',
  'stock_transfer_items',
] as const

type TestActor = { id: string; role: 'owner' | 'manager' | 'cashier' }
type WorkOrderStatus = 'draft' | 'confirmed'

type PartSeed = {
  itemId: string
  quantity: number
  unitPriceFils?: number
}

type SeededWorkOrder = {
  workOrderId: string
  partIds: string[]
}

type WorkOrderPartBody = {
  id?: string
  itemId?: string
  item?: {
    id?: string
    unit?: string | null
    currentStock?: unknown
    availableStock?: unknown
  } | null
}

type WorkOrderResponseBody = {
  error?: string
  id?: string
  parts?: WorkOrderPartBody[]
}

type WorkOrderPartView = {
  partId: string | null
  itemId: string | null
  unit: string | null
  currentStock: unknown
  availableStock: unknown
}

function makeSession(tenant: UomTenantFixture, actor?: TestActor): CompanySession {
  const role = actor?.role ?? 'owner'
  const name = role === 'owner' ? 'Owner' : role === 'manager' ? 'Manager' : 'Cashier'
  return {
    user: {
      id: actor?.id ?? tenant.userId,
      accountId: null,
      email: `${tenant.slug}-${role}@example.test`,
      name,
      role,
      tenantId: tenant.tenantId,
      tenantSlug: tenant.slug,
      tenantName: tenant.slug,
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode: 'company',
    },
  }
}

function filsToText(fils: number): string {
  return (fils / 1000).toFixed(3)
}

async function seedVehicle(pg: PGlite, tenant: UomTenantFixture, plate: string): Promise<string> {
  const res = await pg.query<{ id: string }>(
    `INSERT INTO vehicles (tenant_id, customer_id, make, model, year, license_plate)
     VALUES ($1, $2, 'Toyota', 'Corolla', 2024, $3) RETURNING id`,
    [tenant.tenantId, tenant.customerId, plate],
  )
  return res.rows[0].id
}

async function seedWorkOrder(
  pg: PGlite,
  tenant: UomTenantFixture,
  vehicleId: string,
  orderNo: string,
  status: WorkOrderStatus,
  lines: readonly PartSeed[],
  options: { warehouseId?: string | null; branchId?: string } = {},
): Promise<SeededWorkOrder> {
  const totalFils = lines.reduce(
    (sum, line) => sum + line.quantity * (line.unitPriceFils ?? BASE_UNIT_PRICE_FILS),
    0,
  )
  const total = filsToText(totalFils)
  const warehouseId = options.warehouseId === undefined ? tenant.warehouseId : options.warehouseId
  const branchId = options.branchId ?? tenant.branchId
  const wo = await pg.query<{ id: string }>(
    `INSERT INTO work_orders (
       tenant_id, order_no, customer_id, vehicle_id, warehouse_id, branch_id,
       status, priority, odometer_in, subtotal, tax_amount, total, created_by
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'normal', 12000, $8, '0.000', $8, $9)
     RETURNING id`,
    [tenant.tenantId, orderNo, tenant.customerId, vehicleId, warehouseId, branchId, status, total, tenant.userId],
  )
  const workOrderId = wo.rows[0].id
  const partIds: string[] = []
  for (const line of lines) {
    const unitPriceFils = line.unitPriceFils ?? BASE_UNIT_PRICE_FILS
    const part = await pg.query<{ id: string }>(
      `INSERT INTO work_order_parts (tenant_id, work_order_id, item_id, quantity, unit_price, discount, total)
       VALUES ($1, $2, $3, $4, $5, '0.000', $6) RETURNING id`,
      [
        tenant.tenantId,
        workOrderId,
        line.itemId,
        line.quantity.toFixed(3),
        filsToText(unitPriceFils),
        filsToText(line.quantity * unitPriceFils),
      ],
    )
    partIds.push(part.rows[0].id)
  }
  return { workOrderId, partIds }
}

async function seedEstimateWithPart(
  pg: PGlite,
  tenant: UomTenantFixture,
  vehicleId: string,
  estimateNo: string,
  itemId: string,
  quantity: number,
  options: { warehouseId?: string | null; holdStock?: boolean } = {},
): Promise<string> {
  const total = filsToText(quantity * BASE_UNIT_PRICE_FILS)
  const warehouseId = options.warehouseId === undefined ? tenant.warehouseId : options.warehouseId
  const est = await pg.query<{ id: string }>(
    `INSERT INTO insurance_estimates (
       tenant_id, estimate_no, estimate_type, customer_id, vehicle_id, warehouse_id,
       incident_description, odometer_in, status, revision_number,
       original_subtotal, original_tax_amount, original_total,
       approved_subtotal, approved_tax_amount, approved_total, hold_stock, created_by
     ) VALUES ($1, $2, 'direct', $3, $4, $5, 'Work order detail availability test', 15000, 'draft', 1, $6, '0.000', $6, '0.000', '0.000', '0.000', $7, $8)
     RETURNING id`,
    [tenant.tenantId, estimateNo, tenant.customerId, vehicleId, warehouseId, total, options.holdStock ?? false, tenant.userId],
  )
  const estimateId = est.rows[0].id
  await pg.query(
    `INSERT INTO insurance_estimate_items (
       tenant_id, estimate_id, item_type, item_id, part_name,
       quantity, unit_price, original_amount, approved_amount, status, sort_order
     ) VALUES ($1, $2, 'part', $3, 'Fixture W', $4, $5, $6, $6, 'pending', 0)`,
    [tenant.tenantId, estimateId, itemId, quantity.toFixed(3), filsToText(BASE_UNIT_PRICE_FILS), total],
  )
  return estimateId
}

async function seedSecondBranchWarehouse(
  pg: PGlite,
  tenant: UomTenantFixture,
): Promise<{ branchId: string; warehouseId: string }> {
  const branchId = (
    await pg.query<{ id: string }>(
      `INSERT INTO branches (tenant_id, activity_id, code, name, is_default, is_active)
       VALUES ($1, $2, 'B2', 'Branch 2', false, true) RETURNING id`,
      [tenant.tenantId, tenant.activityId],
    )
  ).rows[0].id
  const warehouseId = (
    await pg.query<{ id: string }>(
      `INSERT INTO warehouses (tenant_id, branch_id, code, name, is_default, is_active)
       VALUES ($1, $2, 'W2', 'Warehouse 2', false, true) RETURNING id`,
      [tenant.tenantId, branchId],
    )
  ).rows[0].id
  return { branchId, warehouseId }
}

async function seedStockTransfer(
  pg: PGlite,
  tenant: UomTenantFixture,
  input: {
    transferNo: string
    fromWarehouseId: string
    toWarehouseId: string
    fromBranchId: string
    toBranchId: string
    status: 'approved' | 'in_transit'
    itemId: string
    quantity: number
  },
): Promise<string> {
  const shippedBy = input.status === 'in_transit' ? tenant.userId : null
  const shippedAt = input.status === 'in_transit' ? '2026-12-01T10:00:00' : null
  const transferId = (
    await pg.query<{ id: string }>(
      `INSERT INTO stock_transfers (
         tenant_id, transfer_no, from_warehouse_id, to_warehouse_id,
         from_branch_id, to_branch_id, status, requested_by, approved_by, approved_at,
         shipped_by, shipped_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8, '2026-12-01T09:00:00'::timestamp, $9, $10::timestamp)
       RETURNING id`,
      [
        tenant.tenantId,
        input.transferNo,
        input.fromWarehouseId,
        input.toWarehouseId,
        input.fromBranchId,
        input.toBranchId,
        input.status,
        tenant.userId,
        shippedBy,
        shippedAt,
      ],
    )
  ).rows[0].id

  await pg.query(
    `INSERT INTO stock_transfer_items (tenant_id, transfer_id, item_id, quantity, unit_cost, total_cost)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      tenant.tenantId,
      transferId,
      input.itemId,
      input.quantity.toFixed(3),
      filsToText(BASE_COST_PRICE_FILS),
      filsToText(input.quantity * BASE_COST_PRICE_FILS),
    ],
  )

  if (input.status === 'in_transit') {
    await pg.query(
      `INSERT INTO stock_movements (
         tenant_id, warehouse_id, branch_id, item_id, type, quantity,
         reference_type, reference_id, notes, created_by
       ) VALUES ($1, $2, $3, $4, 'out', $5, 'stock_transfer', $6, 'Transfer shipped in test fixture', $7)`,
      [
        tenant.tenantId,
        input.fromWarehouseId,
        input.fromBranchId,
        input.itemId,
        input.quantity.toFixed(3),
        transferId,
        tenant.userId,
      ],
    )
  }

  return transferId
}

async function readStock(pg: PGlite, tenantId: string, warehouseId: string, itemId: string) {
  const res = await pg.query<{ current: string; reserved: string }>(
    `SELECT current_stock::text AS current, reserved_stock::text AS reserved
     FROM warehouse_stock
     WHERE tenant_id = $1 AND warehouse_id = $2 AND item_id = $3`,
    [tenantId, warehouseId, itemId],
  )
  return res.rows[0] ?? null
}

async function readWorkOrderParts(workOrderId: string, session: CompanySession | null) {
  mockSession = session
  const res = await getWorkOrder(
    new NextRequest(`http://localhost/api/work-orders/${workOrderId}`),
    { params: Promise.resolve({ id: workOrderId }) },
  )
  const body = (await res.json()) as WorkOrderResponseBody
  const parts: WorkOrderPartView[] = Array.isArray(body.parts)
    ? body.parts
        .map((part) => ({
          partId: part.id ?? null,
          itemId: part.item?.id ?? null,
          unit: part.item?.unit ?? null,
          currentStock: part.item?.currentStock,
          availableStock: part.item?.availableStock,
        }))
        .sort((left, right) => (left.partId ?? '').localeCompare(right.partId ?? ''))
    : []
  return {
    status: res.status,
    error: body.error ?? null,
    parts,
  }
}

describe('GET /api/work-orders/[id] item.currentStock and item.availableStock (T071, §5.4)', () => {
  let pg: PGlite
  let prevRole: string | undefined
  let a: UomTenantFixture
  let b: UomTenantFixture
  let wA: ReferenceFixture
  let wB: ReferenceFixture
  let vehicleIdA: string
  let woTenantBId: string
  let caseSeq = 0

  beforeAll(async () => {
    prevRole = process.env.DATABASE_APP_ROLE
    process.env.DATABASE_APP_ROLE = 'app_user'
    pg = await createMigratedPglite()
    mockPool = pgliteAsPool(pg)
  })

  beforeEach(async () => {
    caseSeq += 1
    mockSession = null
    jest.clearAllMocks()
    a = await createUomTenant(pg, `uom-wo-detail-a-${caseSeq}`)
    b = await createUomTenant(pg, `uom-wo-detail-b-${caseSeq}`)
    wA = await seedReferenceFixture(pg, a, 'W')
    wB = await seedReferenceFixture(pg, b, 'W')
    vehicleIdA = await seedVehicle(pg, a, `WOD-A-${caseSeq}`)
    const vehicleIdB = await seedVehicle(pg, b, `WOD-B-${caseSeq}`)

    await setStock(pg, a.tenantId, a.warehouseId, wA.itemId, '30.000', '0.000')
    await setStock(pg, b.tenantId, b.warehouseId, wB.itemId, '50.000', '10.000')
    woTenantBId = (
      await seedWorkOrder(pg, b, vehicleIdB, 'WO-B-0001', 'confirmed', [{ itemId: wB.itemId, quantity: 8 }])
    ).workOrderId
    await seedEstimateWithPart(pg, b, vehicleIdB, 'EST-B-0001', wB.itemId, 7, { holdStock: true })
  })

  afterAll(async () => {
    if (prevRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = prevRole
    if (pg) await pg.close()
  })

  it('US5 FR-044 AC-4 subtracts persistent reserved_stock 2 and other confirmed order 4 once while excluding own 5 (30 -> 24)', async () => {
    await setStock(pg, a.tenantId, a.warehouseId, wA.itemId, '30.000', '2.000')
    await seedWorkOrder(pg, a, vehicleIdA, 'WO-A-COMP', 'confirmed', [{ itemId: wA.itemId, quantity: 4 }])
    const own = await seedWorkOrder(pg, a, vehicleIdA, 'WO-A-OWN', 'draft', [{ itemId: wA.itemId, quantity: 5 }])

    const foreignWorkOrders = await asAppUser(pg, a.tenantId, async () =>
      (await pg.query('SELECT id FROM work_orders WHERE tenant_id = $1', [b.tenantId])).rows,
    )
    const foreignEstimates = await asAppUser(pg, a.tenantId, async () =>
      (await pg.query('SELECT id FROM insurance_estimates WHERE tenant_id = $1', [b.tenantId])).rows,
    )

    const beforeA = await captureTenantSnapshot(pg, a.tenantId, SNAPSHOT_TABLES)
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)

    const first = await readWorkOrderParts(own.workOrderId, makeSession(a))
    const second = await readWorkOrderParts(own.workOrderId, makeSession(a))

    // Expected string contract: 30 current, 30 - 2 persistent - 4 other confirmed = 24 available (own 5 excluded).
    const expected = {
      status: 200,
      error: null,
      parts: [
        {
          partId: own.partIds[0],
          itemId: wA.itemId,
          unit: 'pcs',
          currentStock: '30',
          availableStock: '24',
        },
      ],
    }
    expect({
      first,
      second,
      foreignWorkOrders,
      foreignEstimates,
      holdsA: await tableCount(pg, 'held_sales', a.tenantId),
      holdsB: await tableCount(pg, 'held_sales', b.tenantId),
    }).toEqual({
      first: expected,
      second: expected,
      foreignWorkOrders: [],
      foreignEstimates: [],
      holdsA: 0,
      holdsB: 0,
    })
    await expectUnchanged(pg, a.tenantId, beforeA)
    await expectUnchanged(pg, b.tenantId, beforeB)
    expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    expect(mockLogError).not.toHaveBeenCalled()
  })

  it('US5 FR-044 AC-4 control without persistent reservation returns "30" and "26" with other confirmed order 4 and own 5', async () => {
    await setStock(pg, a.tenantId, a.warehouseId, wA.itemId, '30.000', '0.000')
    await seedWorkOrder(pg, a, vehicleIdA, 'WO-A-COMP', 'confirmed', [{ itemId: wA.itemId, quantity: 4 }])
    const own = await seedWorkOrder(pg, a, vehicleIdA, 'WO-A-OWN', 'draft', [{ itemId: wA.itemId, quantity: 5 }])

    const beforeA = await captureTenantSnapshot(pg, a.tenantId, SNAPSHOT_TABLES)
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)

    const result = await readWorkOrderParts(own.workOrderId, makeSession(a))

    expect({
      result,
      holdsA: await tableCount(pg, 'held_sales', a.tenantId),
      holdsB: await tableCount(pg, 'held_sales', b.tenantId),
    }).toEqual({
      result: {
        status: 200,
        error: null,
        parts: [
          {
            partId: own.partIds[0],
            itemId: wA.itemId,
            unit: 'pcs',
            currentStock: '30',
            availableStock: '26',
          },
        ],
      },
      holdsA: 0,
      holdsB: 0,
    })
    await expectUnchanged(pg, a.tenantId, beforeA)
    await expectUnchanged(pg, b.tenantId, beforeB)
    expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    expect(mockLogError).not.toHaveBeenCalled()
  })

  it('US5 FR-044 AC-4 excludes the viewed work order as a whole across multiple lines of the same item', async () => {
    await setStock(pg, a.tenantId, a.warehouseId, wA.itemId, '30.000', '2.000')
    await seedWorkOrder(pg, a, vehicleIdA, 'WO-A-COMP', 'confirmed', [{ itemId: wA.itemId, quantity: 4 }])
    const own = await seedWorkOrder(pg, a, vehicleIdA, 'WO-A-OWN-MULTI', 'confirmed', [
      { itemId: wA.itemId, quantity: 5, unitPriceFils: BASE_UNIT_PRICE_FILS },
      { itemId: wA.itemId, quantity: 3, unitPriceFils: ALT_UNIT_PRICE_FILS },
    ])

    const beforeA = await captureTenantSnapshot(pg, a.tenantId, SNAPSHOT_TABLES)
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)

    const result = await readWorkOrderParts(own.workOrderId, makeSession(a))
    const expectedParts = [...own.partIds]
      .sort((left, right) => left.localeCompare(right))
      .map((partId) => ({
        partId,
        itemId: wA.itemId,
        unit: 'pcs',
        currentStock: '30',
        availableStock: '24',
      }))

    expect({
      result,
      holdsA: await tableCount(pg, 'held_sales', a.tenantId),
      holdsB: await tableCount(pg, 'held_sales', b.tenantId),
    }).toEqual({
      result: {
        status: 200,
        error: null,
        parts: expectedParts,
      },
      holdsA: 0,
      holdsB: 0,
    })
    await expectUnchanged(pg, a.tenantId, beforeA)
    await expectUnchanged(pg, b.tenantId, beforeB)
    expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    expect(mockLogError).not.toHaveBeenCalled()
  })

  it('US5 FR-044 AC-4 does not double-count an approved outbound stock transfer already represented in persistent reserved_stock', async () => {
    const w2 = await seedSecondBranchWarehouse(pg, a)
    await setStock(pg, a.tenantId, a.warehouseId, wA.itemId, '30.000', '2.000')
    await setStock(pg, a.tenantId, w2.warehouseId, wA.itemId, '40.000', '0.000')
    await seedStockTransfer(pg, a, {
      transferNo: 'ST-A-APPROVED',
      fromWarehouseId: a.warehouseId,
      toWarehouseId: w2.warehouseId,
      fromBranchId: a.branchId,
      toBranchId: w2.branchId,
      status: 'approved',
      itemId: wA.itemId,
      quantity: 2,
    })
    await seedWorkOrder(pg, a, vehicleIdA, 'WO-A-COMP', 'confirmed', [{ itemId: wA.itemId, quantity: 4 }])
    const own = await seedWorkOrder(pg, a, vehicleIdA, 'WO-A-OWN', 'draft', [{ itemId: wA.itemId, quantity: 5 }])

    const beforeA = await captureTenantSnapshot(pg, a.tenantId, SNAPSHOT_TABLES)
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)

    const result = await readWorkOrderParts(own.workOrderId, makeSession(a))

    // 8G: approving the transfer already incremented W1.reserved_stock to 2.000.
    // Expected: 30 - 2 persistent - 4 other confirmed = 24 (never 22).
    expect({
      result,
      stockW1: await readStock(pg, a.tenantId, a.warehouseId, wA.itemId),
      holdsA: await tableCount(pg, 'held_sales', a.tenantId),
      holdsB: await tableCount(pg, 'held_sales', b.tenantId),
    }).toEqual({
      result: {
        status: 200,
        error: null,
        parts: [
          {
            partId: own.partIds[0],
            itemId: wA.itemId,
            unit: 'pcs',
            currentStock: '30',
            availableStock: '24',
          },
        ],
      },
      stockW1: { current: '30.000', reserved: '2.000' },
      holdsA: 0,
      holdsB: 0,
    })
    await expectUnchanged(pg, a.tenantId, beforeA)
    await expectUnchanged(pg, b.tenantId, beforeB)
    expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    expect(mockLogError).not.toHaveBeenCalled()
  })

  it('US5 FR-044 AC-4 does not re-subtract an in_transit outbound stock transfer already deducted from current_stock', async () => {
    const w2 = await seedSecondBranchWarehouse(pg, a)
    await setStock(pg, a.tenantId, a.warehouseId, wA.itemId, '28.000', '0.000')
    await setStock(pg, a.tenantId, w2.warehouseId, wA.itemId, '40.000', '0.000')
    await seedStockTransfer(pg, a, {
      transferNo: 'ST-A-INTRANSIT',
      fromWarehouseId: a.warehouseId,
      toWarehouseId: w2.warehouseId,
      fromBranchId: a.branchId,
      toBranchId: w2.branchId,
      status: 'in_transit',
      itemId: wA.itemId,
      quantity: 2,
    })
    await seedWorkOrder(pg, a, vehicleIdA, 'WO-A-COMP', 'confirmed', [{ itemId: wA.itemId, quantity: 4 }])
    const own = await seedWorkOrder(pg, a, vehicleIdA, 'WO-A-OWN', 'draft', [{ itemId: wA.itemId, quantity: 5 }])

    const beforeA = await captureTenantSnapshot(pg, a.tenantId, SNAPSHOT_TABLES)
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)

    const result = await readWorkOrderParts(own.workOrderId, makeSession(a))

    // 8G: shipping the transfer already decremented W1.current_stock (30 -> 28) and released reserved_stock (2 -> 0).
    // Expected: 28 - 0 persistent - 4 other confirmed = 24 (never 22).
    expect({
      result,
      stockW1: await readStock(pg, a.tenantId, a.warehouseId, wA.itemId),
      holdsA: await tableCount(pg, 'held_sales', a.tenantId),
      holdsB: await tableCount(pg, 'held_sales', b.tenantId),
    }).toEqual({
      result: {
        status: 200,
        error: null,
        parts: [
          {
            partId: own.partIds[0],
            itemId: wA.itemId,
            unit: 'pcs',
            currentStock: '28',
            availableStock: '24',
          },
        ],
      },
      stockW1: { current: '28.000', reserved: '0.000' },
      holdsA: 0,
      holdsB: 0,
    })
    await expectUnchanged(pg, a.tenantId, beforeA)
    await expectUnchanged(pg, b.tenantId, beforeB)
    expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    expect(mockLogError).not.toHaveBeenCalled()
  })

  it('US5 FR-044 AC-4 subtracts independent other holdStock estimate while excluding non-holding estimates and unrelated warehouse', async () => {
    const w2 = await seedSecondBranchWarehouse(pg, a)
    await setStock(pg, a.tenantId, a.warehouseId, wA.itemId, '30.000', '2.000')
    await seedWorkOrder(pg, a, vehicleIdA, 'WO-A-W1-COMP', 'confirmed', [{ itemId: wA.itemId, quantity: 4 }])
    await seedEstimateWithPart(pg, a, vehicleIdA, 'EST-A-W1-HOLD', wA.itemId, 3, { holdStock: true })
    await seedEstimateWithPart(pg, a, vehicleIdA, 'EST-A-W1-NOHOLD', wA.itemId, 6, { holdStock: false })
    const own = await seedWorkOrder(pg, a, vehicleIdA, 'WO-A-W1-OWN', 'draft', [{ itemId: wA.itemId, quantity: 5 }])

    await setStock(pg, a.tenantId, w2.warehouseId, wA.itemId, '40.000', '9.000')
    await seedWorkOrder(
      pg,
      a,
      vehicleIdA,
      'WO-A-W2-COMP',
      'confirmed',
      [{ itemId: wA.itemId, quantity: 7 }],
      { warehouseId: w2.warehouseId, branchId: w2.branchId },
    )
    await seedEstimateWithPart(pg, a, vehicleIdA, 'EST-A-W2-HOLD', wA.itemId, 8, {
      warehouseId: w2.warehouseId,
      holdStock: true,
    })

    const beforeA = await captureTenantSnapshot(pg, a.tenantId, SNAPSHOT_TABLES)
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)

    const result = await readWorkOrderParts(own.workOrderId, makeSession(a))

    // W1 expected: 30 current - 2 persistent - 4 other confirmed WO - 3 holdStock estimate = 21.
    // Own WO (5), non-holding estimate (6), and all W2 rows (40 / 9 / 7 / 8) are excluded.
    expect({
      result,
      stockW1: await readStock(pg, a.tenantId, a.warehouseId, wA.itemId),
      stockW2: await readStock(pg, a.tenantId, w2.warehouseId, wA.itemId),
      holdsA: await tableCount(pg, 'held_sales', a.tenantId),
      holdsB: await tableCount(pg, 'held_sales', b.tenantId),
    }).toEqual({
      result: {
        status: 200,
        error: null,
        parts: [
          {
            partId: own.partIds[0],
            itemId: wA.itemId,
            unit: 'pcs',
            currentStock: '30',
            availableStock: '21',
          },
        ],
      },
      stockW1: { current: '30.000', reserved: '2.000' },
      stockW2: { current: '40.000', reserved: '9.000' },
      holdsA: 0,
      holdsB: 0,
    })
    await expectUnchanged(pg, a.tenantId, beforeA)
    await expectUnchanged(pg, b.tenantId, beforeB)
    expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    expect(mockLogError).not.toHaveBeenCalled()
  })

  it('US5 FR-044 AC-4 clamps availableStock string to "0" when persistent and dynamic commitments exceed stock', async () => {
    await setStock(pg, a.tenantId, a.warehouseId, wA.itemId, '6.000', '2.000')
    await seedWorkOrder(pg, a, vehicleIdA, 'WO-A-CAP-COMP', 'confirmed', [{ itemId: wA.itemId, quantity: 2 }])
    await seedEstimateWithPart(pg, a, vehicleIdA, 'EST-A-CAP-HOLD', wA.itemId, 3, { holdStock: true })
    const own = await seedWorkOrder(pg, a, vehicleIdA, 'WO-A-CAP-OWN', 'draft', [{ itemId: wA.itemId, quantity: 4 }])

    const beforeA = await captureTenantSnapshot(pg, a.tenantId, SNAPSHOT_TABLES)
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)

    const result = await readWorkOrderParts(own.workOrderId, makeSession(a))

    // 6 - (2 persistent + 2 other confirmed WO + 3 holdStock estimate) = -1 -> clamped to "0".
    expect({
      result,
      holdsA: await tableCount(pg, 'held_sales', a.tenantId),
      holdsB: await tableCount(pg, 'held_sales', b.tenantId),
    }).toEqual({
      result: {
        status: 200,
        error: null,
        parts: [
          {
            partId: own.partIds[0],
            itemId: wA.itemId,
            unit: 'pcs',
            currentStock: '6',
            availableStock: '0',
          },
        ],
      },
      holdsA: 0,
      holdsB: 0,
    })
    await expectUnchanged(pg, a.tenantId, beforeA)
    await expectUnchanged(pg, b.tenantId, beforeB)
    expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    expect(mockLogError).not.toHaveBeenCalled()
  })

  it('US5 FR-044 AC-4 aggregates visible stock and commitments without a warehouse for scoped vs owner and enforces RBAC and tenant isolation', async () => {
    const w2 = await seedSecondBranchWarehouse(pg, a)
    const scopedManagerId = (
      await pg.query<{ id: string }>(
        `INSERT INTO users (tenant_id, full_name, email, password_hash, role, access_mode, is_active)
         VALUES ($1, 'Scoped Manager', $2, 'fixture', 'manager', 'scoped', true) RETURNING id`,
        [a.tenantId, `${a.slug}-scoped@example.test`],
      )
    ).rows[0].id
    await pg.query(
      'INSERT INTO user_scopes (tenant_id, user_id, branch_id, created_by) VALUES ($1, $2, $3, $4)',
      [a.tenantId, scopedManagerId, a.branchId, a.userId],
    )
    const cashierId = (
      await pg.query<{ id: string }>(
        `INSERT INTO users (tenant_id, full_name, email, password_hash, role, access_mode, is_active)
         VALUES ($1, 'Cashier', $2, 'fixture', 'cashier', 'company', true) RETURNING id`,
        [a.tenantId, `${a.slug}-cashier@example.test`],
      )
    ).rows[0].id

    await setStock(pg, a.tenantId, a.warehouseId, wA.itemId, '30.000', '2.000')
    await seedWorkOrder(pg, a, vehicleIdA, 'WO-A-SC-W1', 'confirmed', [{ itemId: wA.itemId, quantity: 4 }])
    await seedEstimateWithPart(pg, a, vehicleIdA, 'EST-A-SC-W1-HOLD', wA.itemId, 3, { holdStock: true })
    const ownNoWarehouse = await seedWorkOrder(
      pg,
      a,
      vehicleIdA,
      'WO-A-SC-NOWH',
      'draft',
      [{ itemId: wA.itemId, quantity: 5 }],
      { warehouseId: null, branchId: a.branchId },
    )

    await setStock(pg, a.tenantId, w2.warehouseId, wA.itemId, '40.000', '9.000')
    await seedWorkOrder(
      pg,
      a,
      vehicleIdA,
      'WO-A-SC-W2',
      'confirmed',
      [{ itemId: wA.itemId, quantity: 7 }],
      { warehouseId: w2.warehouseId, branchId: w2.branchId },
    )
    await seedEstimateWithPart(pg, a, vehicleIdA, 'EST-A-SC-W2-HOLD', wA.itemId, 8, {
      warehouseId: w2.warehouseId,
      holdStock: true,
    })
    const ownB2 = await seedWorkOrder(
      pg,
      a,
      vehicleIdA,
      'WO-A-SC-B2-OWN',
      'draft',
      [{ itemId: wA.itemId, quantity: 1 }],
      { warehouseId: w2.warehouseId, branchId: w2.branchId },
    )

    const beforeA = await captureTenantSnapshot(pg, a.tenantId, SNAPSHOT_TABLES)
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)

    const missingId = randomUUID()
    const scopedActor: TestActor = { id: scopedManagerId, role: 'manager' }
    const cashierActor: TestActor = { id: cashierId, role: 'cashier' }

    // Scoped (B1 only, no warehouse): 30 - 2 persistent - 4 B1 WO - 3 W1 holdStock = 21.
    // Owner (company-wide, no warehouse): (30 + 40) - (2 + 9) - (4 + 7 + 1) - (3 + 8) = 36
    // (WO-A-SC-B2-OWN is another reserving draft of quantity 1 when viewing ownNoWarehouse).
    // Owner on B2 (W2): 40 - 9 - 7 - 8 = 16 (WO-A-SC-B2-OWN is excluded as the viewed order).
    expect({
      unauth: await readWorkOrderParts(ownNoWarehouse.workOrderId, null),
      cashierDenied: await readWorkOrderParts(ownNoWarehouse.workOrderId, makeSession(a, cashierActor)),
      scopedNoWarehouseB1: await readWorkOrderParts(ownNoWarehouse.workOrderId, makeSession(a, scopedActor)),
      ownerNoWarehouseB1: await readWorkOrderParts(ownNoWarehouse.workOrderId, makeSession(a)),
      scopedB2: await readWorkOrderParts(ownB2.workOrderId, makeSession(a, scopedActor)),
      scopedMissing: await readWorkOrderParts(missingId, makeSession(a, scopedActor)),
      ownerB2: await readWorkOrderParts(ownB2.workOrderId, makeSession(a)),
      foreignTenant: await readWorkOrderParts(woTenantBId, makeSession(a)),
      holdsA: await tableCount(pg, 'held_sales', a.tenantId),
      holdsB: await tableCount(pg, 'held_sales', b.tenantId),
    }).toEqual({
      unauth: { status: 401, error: 'Unauthorized', parts: [] },
      cashierDenied: { status: 403, error: 'Insufficient permissions', parts: [] },
      scopedNoWarehouseB1: {
        status: 200,
        error: null,
        parts: [
          {
            partId: ownNoWarehouse.partIds[0],
            itemId: wA.itemId,
            unit: 'pcs',
            currentStock: '30',
            availableStock: '21',
          },
        ],
      },
      ownerNoWarehouseB1: {
        status: 200,
        error: null,
        parts: [
          {
            partId: ownNoWarehouse.partIds[0],
            itemId: wA.itemId,
            unit: 'pcs',
            currentStock: '70',
            availableStock: '36',
          },
        ],
      },
      scopedB2: { status: 404, error: 'Work order not found', parts: [] },
      scopedMissing: { status: 404, error: 'Work order not found', parts: [] },
      ownerB2: {
        status: 200,
        error: null,
        parts: [
          {
            partId: ownB2.partIds[0],
            itemId: wA.itemId,
            unit: 'pcs',
            currentStock: '40',
            availableStock: '16',
          },
        ],
      },
      foreignTenant: { status: 404, error: 'Work order not found', parts: [] },
      holdsA: 0,
      holdsB: 0,
    })
    await expectUnchanged(pg, a.tenantId, beforeA)
    await expectUnchanged(pg, b.tenantId, beforeB)
    expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    expect(mockLogError).not.toHaveBeenCalled()
  })

  it('US5 FR-044 AC-4 counts a competing draft work order in the same warehouse while excluding the viewed work order', async () => {
    await setStock(pg, a.tenantId, a.warehouseId, wA.itemId, '30.000', '2.000')
    await seedWorkOrder(pg, a, vehicleIdA, 'WO-A-DRAFT-COMP', 'draft', [{ itemId: wA.itemId, quantity: 3 }])
    const own = await seedWorkOrder(pg, a, vehicleIdA, 'WO-A-DRAFT-OWN', 'draft', [{ itemId: wA.itemId, quantity: 5 }])

    const beforeA = await captureTenantSnapshot(pg, a.tenantId, SNAPSHOT_TABLES)
    const beforeB = await captureTenantSnapshot(pg, b.tenantId, SNAPSHOT_TABLES)

    const result = await readWorkOrderParts(own.workOrderId, makeSession(a))

    // WORK_ORDER_RESERVING_STATUSES includes draft: 30 - 2 persistent - 3 competing draft = 25 (own draft 5 excluded).
    expect({
      result,
      holdsA: await tableCount(pg, 'held_sales', a.tenantId),
      holdsB: await tableCount(pg, 'held_sales', b.tenantId),
    }).toEqual({
      result: {
        status: 200,
        error: null,
        parts: [
          {
            partId: own.partIds[0],
            itemId: wA.itemId,
            unit: 'pcs',
            currentStock: '30',
            availableStock: '25',
          },
        ],
      },
      holdsA: 0,
      holdsB: 0,
    })
    await expectUnchanged(pg, a.tenantId, beforeA)
    await expectUnchanged(pg, b.tenantId, beforeB)
    expect(mockLogAndBroadcast).not.toHaveBeenCalled()
    expect(mockLogError).not.toHaveBeenCalled()
  })
})
