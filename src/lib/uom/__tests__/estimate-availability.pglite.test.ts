/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import {
  asAppUser,
  createUomTenant,
  seedReferenceFixture,
  setStock,
  tableCount,
  type ReferenceFixture,
  type UomTenantFixture,
} from '@/lib/uom/test-support/fixtures'
import type { CompanySession } from '@/lib/auth'

let mockPool: ReturnType<typeof pgliteAsPool>
let mockSession: CompanySession | null = null

jest.mock('@/lib/db/pool', () => ({ getTenantPool: () => mockPool, getSharedPool: () => mockPool, closeSharedPool: async () => {} }))
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn(async () => mockSession), resolveUserIdRequired: jest.fn(async (s: CompanySession) => s.user.id) }))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn(), broadcastChange: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

import { GET as getEstimate } from '@/app/api/insurance-estimates/[id]/route'

jest.setTimeout(300000)

type TestActor = { id: string; role: 'owner' | 'manager' | 'cashier' }

type EstimateItemBody = {
  itemId?: string | null
  item?: {
    id?: string
    unit?: string | null
    currentStock?: string
    availableStock?: string
  } | null
}

type EstimateResponseBody = {
  error?: string
  id?: string
  items?: EstimateItemBody[]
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

async function seedVehicle(pg: PGlite, tenant: UomTenantFixture, plate: string): Promise<string> {
  const res = await pg.query<{ id: string }>(
    `INSERT INTO vehicles (tenant_id, customer_id, make, model, year, license_plate)
     VALUES ($1, $2, 'Toyota', 'Corolla', 2024, $3) RETURNING id`,
    [tenant.tenantId, tenant.customerId, plate],
  )
  return res.rows[0].id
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
  const total = (quantity * 0.35).toFixed(3)
  const warehouseId = options.warehouseId === undefined ? tenant.warehouseId : options.warehouseId
  const est = await pg.query<{ id: string }>(
    `INSERT INTO insurance_estimates (
       tenant_id, estimate_no, estimate_type, customer_id, vehicle_id, warehouse_id,
       incident_description, odometer_in, status, revision_number,
       original_subtotal, original_tax_amount, original_total,
       approved_subtotal, approved_tax_amount, approved_total, hold_stock, created_by
     ) VALUES ($1, $2, 'direct', $3, $4, $5, 'Estimate availability test', 15000, 'draft', 1, $6, '0.000', $6, '0.000', '0.000', '0.000', $7, $8) RETURNING id`,
    [tenant.tenantId, estimateNo, tenant.customerId, vehicleId, warehouseId, total, options.holdStock ?? false, tenant.userId],
  )
  const estimateId = est.rows[0].id
  await pg.query(
    `INSERT INTO insurance_estimate_items (
       tenant_id, estimate_id, item_type, item_id, part_name,
       quantity, unit_price, original_amount, approved_amount, status, sort_order
     ) VALUES ($1, $2, 'part', $3, 'Fixture W', $4, '0.350', $5, $5, 'pending', 0)`,
    [tenant.tenantId, estimateId, itemId, quantity.toFixed(3), total],
  )
  return estimateId
}

async function seedDraftWorkOrderWithPart(
  pg: PGlite,
  tenant: UomTenantFixture,
  vehicleId: string,
  orderNo: string,
  itemId: string,
  quantity: number,
  options: { warehouseId?: string; branchId?: string } = {},
): Promise<string> {
  const total = (quantity * 0.35).toFixed(3)
  const wo = await pg.query<{ id: string }>(
    `INSERT INTO work_orders (
       tenant_id, order_no, customer_id, vehicle_id, warehouse_id, branch_id,
       status, priority, odometer_in, subtotal, tax_amount, total, created_by
     ) VALUES ($1, $2, $3, $4, $5, $6, 'draft', 'normal', 12000, $7, '0.000', $7, $8) RETURNING id`,
    [
      tenant.tenantId,
      orderNo,
      tenant.customerId,
      vehicleId,
      options.warehouseId ?? tenant.warehouseId,
      options.branchId ?? tenant.branchId,
      total,
      tenant.userId,
    ],
  )
  const workOrderId = wo.rows[0].id
  await pg.query(
    `INSERT INTO work_order_parts (tenant_id, work_order_id, item_id, quantity, unit_price, discount, total)
     VALUES ($1, $2, $3, $4, '0.350', '0.000', $5)`,
    [tenant.tenantId, workOrderId, itemId, quantity.toFixed(3), total],
  )
  return workOrderId
}

async function seedSecondBranchWarehouse(pg: PGlite, tenant: UomTenantFixture): Promise<{ branchId: string; warehouseId: string }> {
  const branchId = (await pg.query<{ id: string }>(
    `INSERT INTO branches (tenant_id, activity_id, code, name, is_default, is_active)
     VALUES ($1, $2, 'B2', 'Branch 2', false, true) RETURNING id`,
    [tenant.tenantId, tenant.activityId],
  )).rows[0].id
  const warehouseId = (await pg.query<{ id: string }>(
    `INSERT INTO warehouses (tenant_id, branch_id, code, name, is_default, is_active)
     VALUES ($1, $2, 'W2', 'Warehouse 2', false, true) RETURNING id`,
    [tenant.tenantId, branchId],
  )).rows[0].id
  return { branchId, warehouseId }
}

async function readEstimateItem(estimateId: string, session: CompanySession | null) {
  mockSession = session
  const res = await getEstimate(
    new NextRequest(`http://localhost/api/insurance-estimates/${estimateId}`),
    { params: Promise.resolve({ id: estimateId }) },
  )
  const body = (await res.json()) as EstimateResponseBody
  const line = body.items?.[0]
  return {
    status: res.status,
    error: body.error ?? null,
    itemId: line?.item?.id ?? null,
    unit: line?.item?.unit ?? null,
    current: line?.item?.currentStock !== undefined ? Number(line.item.currentStock) : null,
    available: line?.item?.availableStock !== undefined ? Number(line.item.availableStock) : null,
  }
}

describe('GET /api/insurance-estimates/[id] item.availableStock (T071)', () => {
  let pg: PGlite
  let prevRole: string | undefined
  let a: UomTenantFixture
  let b: UomTenantFixture
  let wA: ReferenceFixture
  let wB: ReferenceFixture
  let vehicleIdA: string
  let estTenantBId: string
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
    a = await createUomTenant(pg, `uom-est-avail-a-${caseSeq}`)
    b = await createUomTenant(pg, `uom-est-avail-b-${caseSeq}`)
    wA = await seedReferenceFixture(pg, a, 'W')
    wB = await seedReferenceFixture(pg, b, 'W')
    vehicleIdA = await seedVehicle(pg, a, `EST-A-${caseSeq}`)
    const vehicleIdB = await seedVehicle(pg, b, `EST-B-${caseSeq}`)

    await setStock(pg, a.tenantId, a.warehouseId, wA.itemId, '30.000', '0.000')
    await setStock(pg, b.tenantId, b.warehouseId, wB.itemId, '50.000', '10.000')
    await seedDraftWorkOrderWithPart(pg, b, vehicleIdB, 'WO-B-0001', wB.itemId, 8)
    estTenantBId = await seedEstimateWithPart(pg, b, vehicleIdB, 'EST-B-0001', wB.itemId, 7, { holdStock: true })
  })

  afterAll(async () => {
    if (prevRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = prevRole
    if (pg) await pg.close()
  })

  it('US5 FR-044 AC-4 control returns full warehouse stock in base units when no commitments exist', async () => {
    const mapping = await pg.query<{ factor: string; version: number }>(
      'SELECT conversion_factor::text AS factor, version FROM item_units WHERE tenant_id = $1 AND id = $2',
      [a.tenantId, wA.cartonMappingId],
    )
    expect(mapping.rows[0]).toEqual({ factor: '24.000000000', version: 1 })

    const estimateId = await seedEstimateWithPart(pg, a, vehicleIdA, 'EST-A-CTRL', wA.itemId, 5, { holdStock: false })
    const foreignEstimates = await asAppUser(pg, a.tenantId, async () =>
      (await pg.query('SELECT id FROM insurance_estimates WHERE tenant_id = $1', [b.tenantId])).rows,
    )
    const foreignWorkOrders = await asAppUser(pg, a.tenantId, async () =>
      (await pg.query('SELECT id FROM work_orders WHERE tenant_id = $1', [b.tenantId])).rows,
    )

    const result = await readEstimateItem(estimateId, makeSession(a))
    expect({
      result,
      foreignEstimates,
      foreignWorkOrders,
      holdsA: await tableCount(pg, 'held_sales', a.tenantId),
      holdsB: await tableCount(pg, 'held_sales', b.tenantId),
    }).toEqual({
      result: { status: 200, error: null, itemId: wA.itemId, unit: 'pcs', current: 30, available: 30 },
      foreignEstimates: [],
      foreignWorkOrders: [],
      holdsA: 0,
      holdsB: 0,
    })
  })

  it('US5 FR-044 AC-4 subtracts persistent, active work order, and other holdStock commitments once in base units while excluding own holdStock and unrelated warehouse', async () => {
    const w2 = await seedSecondBranchWarehouse(pg, a)
    await setStock(pg, a.tenantId, a.warehouseId, wA.itemId, '30.000', '2.000')
    await seedDraftWorkOrderWithPart(pg, a, vehicleIdA, 'WO-A-W1', wA.itemId, 3)
    await seedEstimateWithPart(pg, a, vehicleIdA, 'EST-A-W1-OTHER', wA.itemId, 4, { holdStock: true })
    await seedEstimateWithPart(pg, a, vehicleIdA, 'EST-A-W1-NOHOLD', wA.itemId, 6, { holdStock: false })
    const ownEstimateId = await seedEstimateWithPart(pg, a, vehicleIdA, 'EST-A-W1-OWN', wA.itemId, 5, { holdStock: true })

    await setStock(pg, a.tenantId, w2.warehouseId, wA.itemId, '40.000', '9.000')
    await seedDraftWorkOrderWithPart(pg, a, vehicleIdA, 'WO-A-W2', wA.itemId, 7, { warehouseId: w2.warehouseId, branchId: w2.branchId })
    await seedEstimateWithPart(pg, a, vehicleIdA, 'EST-A-W2-OTHER', wA.itemId, 8, { warehouseId: w2.warehouseId, holdStock: true })

    const first = await readEstimateItem(ownEstimateId, makeSession(a))
    const second = await readEstimateItem(ownEstimateId, makeSession(a))
    const stockW1 = (await pg.query<{ current: string; reserved: string }>(
      'SELECT current_stock::text AS current, reserved_stock::text AS reserved FROM warehouse_stock WHERE tenant_id = $1 AND warehouse_id = $2 AND item_id = $3',
      [a.tenantId, a.warehouseId, wA.itemId],
    )).rows[0]
    const stockW2 = (await pg.query<{ current: string; reserved: string }>(
      'SELECT current_stock::text AS current, reserved_stock::text AS reserved FROM warehouse_stock WHERE tenant_id = $1 AND warehouse_id = $2 AND item_id = $3',
      [a.tenantId, w2.warehouseId, wA.itemId],
    )).rows[0]

    // W1 expected: 30 current - 2 persistent reserved - 3 draft WO - 4 other holdStock estimate = 21.
    // Own holdStock (5), non-holding estimate (6), and all W2 rows (40 / 9 / 7 / 8) are excluded.
    expect({
      first,
      second,
      stockW1,
      stockW2,
      holdsA: await tableCount(pg, 'held_sales', a.tenantId),
      holdsB: await tableCount(pg, 'held_sales', b.tenantId),
    }).toEqual({
      first: { status: 200, error: null, itemId: wA.itemId, unit: 'pcs', current: 30, available: 21 },
      second: { status: 200, error: null, itemId: wA.itemId, unit: 'pcs', current: 30, available: 21 },
      stockW1: { current: '30.000', reserved: '2.000' },
      stockW2: { current: '40.000', reserved: '9.000' },
      holdsA: 0,
      holdsB: 0,
    })
  })

  it('US5 FR-044 AC-4 clamps item.availableStock at 0 when persistent and dynamic commitments exceed stock', async () => {
    await setStock(pg, a.tenantId, a.warehouseId, wA.itemId, '6.000', '2.000')
    await seedDraftWorkOrderWithPart(pg, a, vehicleIdA, 'WO-A-CAP', wA.itemId, 2)
    await seedEstimateWithPart(pg, a, vehicleIdA, 'EST-A-CAP-OTHER', wA.itemId, 3, { holdStock: true })
    const ownEstimateId = await seedEstimateWithPart(pg, a, vehicleIdA, 'EST-A-CAP-OWN', wA.itemId, 4, { holdStock: true })

    // 6 - (2 persistent + 2 draft WO + 3 other holdStock) = -1 -> clamped to 0.
    const result = await readEstimateItem(ownEstimateId, makeSession(a))
    expect(result).toEqual({ status: 200, error: null, itemId: wA.itemId, unit: 'pcs', current: 6, available: 0 })
  })

  it('US5 FR-044 AC-4 preserves branch-scoped access, warehouse-less aggregation, and RBAC', async () => {
    const w2 = await seedSecondBranchWarehouse(pg, a)
    const scopedManagerId = (await pg.query<{ id: string }>(
      `INSERT INTO users (tenant_id, full_name, email, password_hash, role, access_mode, is_active)
       VALUES ($1, 'Scoped Manager', $2, 'fixture', 'manager', 'scoped', true) RETURNING id`,
      [a.tenantId, `${a.slug}-scoped@example.test`],
    )).rows[0].id
    await pg.query(
      'INSERT INTO user_scopes (tenant_id, user_id, branch_id, created_by) VALUES ($1, $2, $3, $4)',
      [a.tenantId, scopedManagerId, a.branchId, a.userId],
    )
    const cashierId = (await pg.query<{ id: string }>(
      `INSERT INTO users (tenant_id, full_name, email, password_hash, role, access_mode, is_active)
       VALUES ($1, 'Cashier', $2, 'fixture', 'cashier', 'company', true) RETURNING id`,
      [a.tenantId, `${a.slug}-cashier@example.test`],
    )).rows[0].id

    await setStock(pg, a.tenantId, a.warehouseId, wA.itemId, '30.000', '2.000')
    await seedDraftWorkOrderWithPart(pg, a, vehicleIdA, 'WO-A-SC-W1', wA.itemId, 3)
    await seedEstimateWithPart(pg, a, vehicleIdA, 'EST-A-SC-W1-OTHER', wA.itemId, 4, { holdStock: true })
    const estB1Id = await seedEstimateWithPart(pg, a, vehicleIdA, 'EST-A-SC-W1-OWN', wA.itemId, 5, { holdStock: true })

    await setStock(pg, a.tenantId, w2.warehouseId, wA.itemId, '40.000', '9.000')
    await seedDraftWorkOrderWithPart(pg, a, vehicleIdA, 'WO-A-SC-W2', wA.itemId, 7, { warehouseId: w2.warehouseId, branchId: w2.branchId })
    await seedEstimateWithPart(pg, a, vehicleIdA, 'EST-A-SC-W2-OTHER', wA.itemId, 8, { warehouseId: w2.warehouseId, holdStock: true })
    const estB2Id = await seedEstimateWithPart(pg, a, vehicleIdA, 'EST-A-SC-W2-OWN', wA.itemId, 6, { warehouseId: w2.warehouseId, holdStock: true })

    const estNoWarehouseId = await seedEstimateWithPart(pg, a, vehicleIdA, 'EST-A-SC-NOWH', wA.itemId, 1, { warehouseId: null, holdStock: false })

    const scopedSession = makeSession(a, { id: scopedManagerId, role: 'manager' })
    const ownerSession = makeSession(a)
    const cashierSession = makeSession(a, { id: cashierId, role: 'cashier' })
    const missingId = randomUUID()

    // B1: 30 - 2 - 3 - 4 = 21. B2: 40 - 9 - 7 - 8 = 16.
    // Company-wide (no warehouse): (30 + 40) - (2 + 9) - (3 + 7) - (4 + 5 + 8 + 6) = 26.
    expect({
      unauth: await readEstimateItem(estB1Id, null),
      cashierDenied: await readEstimateItem(estB1Id, cashierSession),
      scopedB1: await readEstimateItem(estB1Id, scopedSession),
      scopedB2: await readEstimateItem(estB2Id, scopedSession),
      scopedMissing: await readEstimateItem(missingId, scopedSession),
      scopedNoWarehouse: await readEstimateItem(estNoWarehouseId, scopedSession),
      ownerB2: await readEstimateItem(estB2Id, ownerSession),
      ownerNoWarehouse: await readEstimateItem(estNoWarehouseId, ownerSession),
      foreignTenant: await readEstimateItem(estTenantBId, ownerSession),
      holdsA: await tableCount(pg, 'held_sales', a.tenantId),
      holdsB: await tableCount(pg, 'held_sales', b.tenantId),
    }).toEqual({
      unauth: { status: 401, error: 'Unauthorized', itemId: null, unit: null, current: null, available: null },
      cashierDenied: { status: 403, error: 'Insufficient permissions', itemId: null, unit: null, current: null, available: null },
      scopedB1: { status: 200, error: null, itemId: wA.itemId, unit: 'pcs', current: 30, available: 21 },
      scopedB2: { status: 404, error: 'Insurance estimate not found', itemId: null, unit: null, current: null, available: null },
      scopedMissing: { status: 404, error: 'Insurance estimate not found', itemId: null, unit: null, current: null, available: null },
      scopedNoWarehouse: { status: 404, error: 'Insurance estimate not found', itemId: null, unit: null, current: null, available: null },
      ownerB2: { status: 200, error: null, itemId: wA.itemId, unit: 'pcs', current: 40, available: 16 },
      ownerNoWarehouse: { status: 200, error: null, itemId: wA.itemId, unit: 'pcs', current: 70, available: 26 },
      foreignTenant: { status: 404, error: 'Insurance estimate not found', itemId: null, unit: null, current: null, available: null },
      holdsA: 0,
      holdsB: 0,
    })
  })
})
