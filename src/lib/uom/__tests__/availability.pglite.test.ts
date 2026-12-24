/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { asAppUser, createUomTenant, seedReferenceFixture, setStock, tableCount, type ReferenceFixture, type UomTenantFixture } from '@/lib/uom/test-support/fixtures'
import type { CompanySession } from '@/lib/auth'
import { withTenant } from '@/lib/db/tenant-context'
import { computeHoldExpiry } from '@/lib/held-sales/references'
import { loadSaleStockReservations } from '@/lib/sales/stock-reservations'
import { availableSerialStock } from '@/lib/inventory/available-serial-stock'

let mockPool: ReturnType<typeof pgliteAsPool>
let mockSession: CompanySession | null = null
jest.mock('@/lib/db/pool', () => ({ getTenantPool: () => mockPool, getSharedPool: () => mockPool, closeSharedPool: async () => {} }))
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn(async () => mockSession), resolveUserIdRequired: jest.fn(async (s: CompanySession) => s.user.id) }))
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: jest.fn(async () => null) }))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn(), broadcastChange: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

import { POST as createWorkOrder } from '@/app/api/work-orders/route'
import { POST as convertEstimate } from '@/app/api/insurance-estimates/[id]/convert/route'
import { GET as listItems } from '@/app/api/items/route'
import { GET as getItemReservations } from '@/app/api/items/[id]/reservations/route'

jest.setTimeout(300000)

function makeSession(tenant: UomTenantFixture, actor?: { id: string; role: 'owner' | 'manager' }): CompanySession {
  const role = actor?.role ?? 'owner'
  return { user: {
    id: actor?.id ?? tenant.userId, accountId: null, email: tenant.slug + '-' + role + '@example.test', name: role === 'owner' ? 'Owner' : 'Manager',
    role, tenantId: tenant.tenantId, tenantSlug: tenant.slug, tenantName: tenant.slug,
    businessType: 'retail', aiEnabled: false, isSuperAdmin: false, isOwner: role === 'owner', mode: 'company',
  } }
}

async function insertHold(pg: PGlite, tenant: UomTenantFixture, holdNumber: string, subtotal: string, cartItems: Array<Record<string, unknown>>, options: { warehouseId?: string; branchId?: string } = {}): Promise<string> {
  const res = await pg.query<{ id: string }>(
    `INSERT INTO held_sales (tenant_id, hold_number, customer_id, warehouse_id, branch_id, cart_items, subtotal, held_by, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9::timestamptz) RETURNING id`,
    [tenant.tenantId, holdNumber, tenant.customerId, options.warehouseId ?? tenant.warehouseId, options.branchId ?? tenant.branchId, JSON.stringify(cartItems), subtotal, tenant.userId, computeHoldExpiry(24).toISOString()],
  )
  return res.rows[0].id
}

function jsonRequest(url: string, body: unknown): NextRequest {
  return new NextRequest(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
}

async function seedVehicle(pg: PGlite, tenant: UomTenantFixture, plate: string): Promise<string> {
  const res = await pg.query<{ id: string }>(
    `INSERT INTO vehicles (tenant_id, customer_id, make, model, year, license_plate)
     VALUES ($1, $2, 'Toyota', 'Corolla', 2024, $3) RETURNING id`,
    [tenant.tenantId, tenant.customerId, plate],
  )
  return res.rows[0].id
}

type EstimateLineSeed = {
  itemType: 'part' | 'service'
  itemId?: string
  partName?: string
  description?: string
  quantity?: number
  unitPrice?: string
  hours?: string
  rate?: string
  amount: string
}

async function seedDirectEstimate(pg: PGlite, tenant: UomTenantFixture, vehicleId: string, lines: EstimateLineSeed[], options: { holdStock?: boolean } = {}): Promise<{ estimateId: string; lineIds: string[] }> {
  const total = lines.reduce((sum, line) => sum + Number(line.amount), 0).toFixed(3)
  const est = await pg.query<{ id: string }>(
    `INSERT INTO insurance_estimates (
       tenant_id, estimate_no, estimate_type, customer_id, vehicle_id, warehouse_id,
       incident_description, odometer_in, status, revision_number,
       original_subtotal, original_tax_amount, original_total,
       approved_subtotal, approved_tax_amount, approved_total, hold_stock, created_by
     ) VALUES ($1, 'EST-T064-0001', 'direct', $2, $3, $4, 'Availability test', 15000, 'draft', 1, $5, '0.000', $5, '0.000', '0.000', '0.000', $6, $7) RETURNING id`,
    [tenant.tenantId, tenant.customerId, vehicleId, tenant.warehouseId, total, options.holdStock ?? false, tenant.userId],
  )
  const estimateId = est.rows[0].id
  const lineIds: string[] = []
  for (const [index, line] of lines.entries()) {
    const row = await pg.query<{ id: string }>(
      `INSERT INTO insurance_estimate_items (
         tenant_id, estimate_id, item_type, item_id, part_name, description,
         hours, rate, quantity, unit_price, original_amount, approved_amount, status, sort_order
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11, 'pending', $12) RETURNING id`,
      [tenant.tenantId, estimateId, line.itemType, line.itemId ?? null, line.partName ?? null, line.description ?? null, line.hours ?? null, line.rate ?? null, line.quantity === undefined ? null : line.quantity.toFixed(3), line.unitPrice ?? null, line.amount, index],
    )
    lineIds.push(row.rows[0].id)
  }
  return { estimateId, lineIds }
}

describe('shared reservation reader red slice (T064)', () => {
  let pg: PGlite
  let prevRole: string | undefined
  let a: UomTenantFixture
  let b: UomTenantFixture
  let wA: ReferenceFixture
  let wB: ReferenceFixture
  let cartonHoldId: string
  let caseSeq = 0
  let vehicleIdA: string

  beforeAll(async () => {
    prevRole = process.env.DATABASE_APP_ROLE
    process.env.DATABASE_APP_ROLE = 'app_user'
    pg = await createMigratedPglite()
    mockPool = pgliteAsPool(pg)
  })

  beforeEach(async () => {
    caseSeq += 1
    mockSession = null
    a = await createUomTenant(pg, 'uom-avail-a-' + caseSeq)
    b = await createUomTenant(pg, 'uom-avail-b-' + caseSeq)
    wA = await seedReferenceFixture(pg, a, 'W')
    wB = await seedReferenceFixture(pg, b, 'W')
    vehicleIdA = await seedVehicle(pg, a, 'T064-1')
    await setStock(pg, a.tenantId, a.warehouseId, wA.itemId, '30.000', '0.000')
    await setStock(pg, b.tenantId, b.warehouseId, wB.itemId, '5.000', '0.000')
    cartonHoldId = await insertHold(pg, a, 'HOLD-A-0001', '8.400', [{
      itemId: wA.itemId, name: 'Fixture W', quantity: 1, unitPrice: '8.400', total: '8.400',
      itemUnitId: wA.cartonMappingId, unitCode: 'carton', baseUnitCode: 'pcs',
      conversionFactor: '24.000000000', quantityIncrement: '1.0000', unitVersion: 1, baseQuantity: '24.000',
    }])
    await insertHold(pg, b, 'HOLD-B-0001', '16.800', [{
      itemId: wB.itemId, name: 'Fixture W', quantity: 2, unitPrice: '8.400', total: '16.800',
      itemUnitId: wB.cartonMappingId, unitCode: 'carton', baseUnitCode: 'pcs',
      conversionFactor: '24.000000000', quantityIncrement: '1.0000', unitVersion: 1, baseQuantity: '48.000',
    }])
  })

  afterAll(async () => {
    if (prevRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = prevRole
    if (pg) await pg.close()
  })

  it('US5 FR-044 AC-1 counts accepted 24-piece carton hold once and leaves 6', async () => {
    expect(wA.cartonMappingId).toBeTruthy()
    const mapping = await pg.query<{ factor: string; version: number }>('SELECT conversion_factor::text AS factor, version FROM item_units WHERE tenant_id = $1 AND id = $2', [a.tenantId, wA.cartonMappingId])
    expect(mapping.rows[0]).toEqual({ factor: '24.000000000', version: 1 })
    const stock = await pg.query<{ current: string; reserved: string }>('SELECT current_stock::text AS current, reserved_stock::text AS reserved FROM warehouse_stock WHERE tenant_id = $1 AND warehouse_id = $2 AND item_id = $3', [a.tenantId, a.warehouseId, wA.itemId])
    expect(stock.rows[0]).toEqual({ current: '30.000', reserved: '0.000' })
    const persisted = await pg.query<{ cart_items: Array<Record<string, unknown>> }>('SELECT cart_items FROM held_sales WHERE tenant_id = $1 AND id = $2', [a.tenantId, cartonHoldId])
    expect(persisted.rows[0]?.cart_items[0]).toMatchObject({ quantity: 1, conversionFactor: '24.000000000', baseQuantity: '24.000' })
    expect(await asAppUser(pg, a.tenantId, async () => (await pg.query('SELECT id FROM held_sales WHERE tenant_id = $1', [b.tenantId])).rows)).toEqual([])
    expect(await tableCount(pg, 'held_sales', a.tenantId)).toBe(1)
    expect(await tableCount(pg, 'held_sales', b.tenantId)).toBe(1)

    const onHand = Number(stock.rows[0].current)
    const single = await withTenant(makeSession(a), (db) => loadSaleStockReservations(db, { tenantId: a.tenantId, warehouseId: a.warehouseId }))
    expect(single.heldSnapshot.get(wA.itemId)).toBe(24)
    expect(single.snapshot.get(wA.itemId)).toBe(24)
    expect(onHand - (single.snapshot.get(wA.itemId) ?? 0)).toBe(6)
  })

  it('US5 FR-044 AC-1 preserves a legacy hold alongside the 24-piece carton hold', async () => {
    await insertHold(pg, a, 'HOLD-A-0002', '0.700', [{ itemId: wA.itemId, name: 'Legacy Water', quantity: 2, unitPrice: '0.350', total: '0.700' }])
    expect(await tableCount(pg, 'held_sales', a.tenantId)).toBe(2)
    expect(await tableCount(pg, 'held_sales', b.tenantId)).toBe(1)

    const both = await withTenant(makeSession(a), (db) => loadSaleStockReservations(db, { tenantId: a.tenantId, warehouseId: a.warehouseId }))
    expect(both.heldSnapshot.get(wA.itemId)).toBe(26)
    expect(30 - (both.snapshot.get(wA.itemId) ?? 0)).toBe(4)
  })

  it.each([
    { label: 'sole carton', withLegacy: false, exclude: 'carton' as const, expectedReserved: 0, expectedAvailable: 30 },
    { label: 'carton with legacy 2', withLegacy: true, exclude: 'carton' as const, expectedReserved: 2, expectedAvailable: 28 },
    { label: 'legacy alongside carton', withLegacy: true, exclude: 'legacy' as const, expectedReserved: 24, expectedAvailable: 6 },
  ])('US5 FR-044 AC-1 excludes $label hold once', async ({ withLegacy, exclude, expectedReserved, expectedAvailable }) => {
    const legacyHoldId = withLegacy
      ? await insertHold(pg, a, 'HOLD-A-0002', '0.700', [{ itemId: wA.itemId, name: 'Legacy Water', quantity: 2, unitPrice: '0.350', total: '0.700' }])
      : null
    expect(await tableCount(pg, 'held_sales', a.tenantId)).toBe(withLegacy ? 2 : 1)
    expect(await tableCount(pg, 'held_sales', b.tenantId)).toBe(1)

    const excludeHeldSaleId = exclude === 'carton' ? cartonHoldId : legacyHoldId
    const res = await withTenant(makeSession(a), (db) => loadSaleStockReservations(db, { tenantId: a.tenantId, warehouseId: a.warehouseId, excludeHeldSaleId }))
    expect(res.heldSnapshot.get(wA.itemId) ?? 0).toBe(expectedReserved)
    expect(res.snapshot.get(wA.itemId) ?? 0).toBe(expectedReserved)
    expect(30 - (res.snapshot.get(wA.itemId) ?? 0)).toBe(expectedAvailable)
  })

  async function expectStockAndHoldsUnchanged(): Promise<void> {
    const stock = await pg.query<{ current: string; reserved: string }>('SELECT current_stock::text AS current, reserved_stock::text AS reserved FROM warehouse_stock WHERE tenant_id = $1 AND warehouse_id = $2 AND item_id = $3', [a.tenantId, a.warehouseId, wA.itemId])
    expect(stock.rows[0]).toEqual({ current: '30.000', reserved: '0.000' })
    expect(await tableCount(pg, 'held_sales', a.tenantId)).toBe(1)
    expect(await tableCount(pg, 'held_sales', b.tenantId)).toBe(1)
  }

  function workOrderPayload(parts: Array<{ itemId: string; quantity: number; unitPrice: string; discount: string }>) {
    return { customerId: a.customerId, vehicleId: vehicleIdA, warehouseId: a.warehouseId, odometerIn: 12000, priority: 'normal', services: [], parts }
  }

  it.each([
    { label: '7', parts: () => [{ itemId: wA.itemId, quantity: 7, unitPrice: '0.350', discount: '0' }] },
    { label: '4+3 repeated', parts: () => [{ itemId: wA.itemId, quantity: 4, unitPrice: '0.350', discount: '0' }, { itemId: wA.itemId, quantity: 3, unitPrice: '0.350', discount: '0' }] },
  ])('US5 FR-044 AC-4 refuses work-order POST for $label pieces atomically when 24 of 30 are held', async ({ parts }) => {
    mockSession = makeSession(a)
    const res = await createWorkOrder(jsonRequest('http://localhost/api/work-orders', workOrderPayload(parts())))
    const body = (await res.json()) as { error?: unknown }
    const workOrderCount = await tableCount(pg, 'work_orders', a.tenantId)
    const partCount = await tableCount(pg, 'work_order_parts', a.tenantId)
    const serviceCount = await tableCount(pg, 'work_order_services', a.tenantId)
    expect({
      status: res.status,
      hasInsufficientError: typeof body.error === 'string' && /insufficient stock/i.test(body.error),
      workOrders: workOrderCount,
      workOrderParts: partCount,
      workOrderServices: serviceCount,
    }).toEqual({
      status: 400,
      hasInsufficientError: true,
      workOrders: 0,
      workOrderParts: 0,
      workOrderServices: 0,
    })
    await expectStockAndHoldsUnchanged()
  })

  it('US5 FR-044 AC-4 permits work-order POST for 6 pieces when 24 of 30 are held', async () => {
    mockSession = makeSession(a)
    const res = await createWorkOrder(jsonRequest('http://localhost/api/work-orders', workOrderPayload([{ itemId: wA.itemId, quantity: 6, unitPrice: '0.350', discount: '0' }])))
    expect(res.status).toBe(200)
    expect(await tableCount(pg, 'work_orders', a.tenantId)).toBe(1)
    expect(await tableCount(pg, 'work_order_parts', a.tenantId)).toBe(1)
    const part = await pg.query<{ quantity: string }>('SELECT quantity::text AS quantity FROM work_order_parts WHERE tenant_id = $1', [a.tenantId])
    expect(Number(part.rows[0]?.quantity)).toBe(6)
    await expectStockAndHoldsUnchanged()
  })

  it.each([
    { label: '7 shortage', qty: 7, expectedIssue: true, expectedIssuesCount: 1 },
    { label: '6 valid control', qty: 6, expectedIssue: false, expectedIssuesCount: 0 },
  ])('US5 FR-044 AC-4 estimate convert checkOnly reports 6 available for $label', async ({ qty, expectedIssue, expectedIssuesCount }) => {
    const est = await seedDirectEstimate(pg, a, vehicleIdA, [{ itemType: 'part', itemId: wA.itemId, partName: 'Fixture W', quantity: qty, unitPrice: '0.350', amount: (qty * 0.35).toFixed(3) }])
    mockSession = makeSession(a)
    const res = await convertEstimate(jsonRequest(`http://localhost/api/insurance-estimates/${est.estimateId}/convert`, { checkOnly: true }), { params: Promise.resolve({ id: est.estimateId }) })
    expect(res.status).toBe(200)
    const body = (await res.json()) as { checkOnly: boolean; hasStockIssues: boolean; stockInfo: Array<Record<string, unknown>>; itemsWithStockIssues: Array<Record<string, unknown>> }
    expect(body.checkOnly).toBe(true)
    expect(body.hasStockIssues).toBe(expectedIssue)
    expect(body.itemsWithStockIssues).toHaveLength(expectedIssuesCount)
    expect(body.stockInfo[0]).toMatchObject({ itemId: est.lineIds[0], inventoryItemId: wA.itemId, requiredQty: qty, availableStock: 6, hasStockIssue: expectedIssue, trackStock: true })
    expect(await tableCount(pg, 'work_orders', a.tenantId)).toBe(0)
    expect(await tableCount(pg, 'work_order_parts', a.tenantId)).toBe(0)
    const row = await pg.query<{ status: string }>('SELECT status FROM insurance_estimates WHERE tenant_id = $1 AND id = $2', [a.tenantId, est.estimateId])
    expect(row.rows[0]?.status).toBe('draft')
    const line = await pg.query<{ reason: string | null }>('SELECT conversion_skipped_reason AS reason FROM insurance_estimate_items WHERE tenant_id = $1 AND id = $2', [a.tenantId, est.lineIds[0]])
    expect(line.rows[0]?.reason).toBeNull()
    await expectStockAndHoldsUnchanged()
  })

  it('US5 FR-044 AC-4 estimate convert returns 400 with skippedItems for unadjusted part-only 7', async () => {
    const est = await seedDirectEstimate(pg, a, vehicleIdA, [{ itemType: 'part', itemId: wA.itemId, partName: 'Fixture W', quantity: 7, unitPrice: '0.350', amount: '2.450' }])
    mockSession = makeSession(a)
    const res = await convertEstimate(jsonRequest(`http://localhost/api/insurance-estimates/${est.estimateId}/convert`, {}), { params: Promise.resolve({ id: est.estimateId }) })
    const body = (await res.json()) as { error?: unknown; skippedItems?: unknown[] }
    const workOrderCount = await tableCount(pg, 'work_orders', a.tenantId)
    const partCount = await tableCount(pg, 'work_order_parts', a.tenantId)
    expect({
      status: res.status,
      hasError: typeof body.error === 'string' && body.error.trim().length > 0,
      skippedCount: Array.isArray(body.skippedItems) ? body.skippedItems.length : 0,
      workOrders: workOrderCount,
      workOrderParts: partCount,
    }).toEqual({
      status: 400,
      hasError: true,
      skippedCount: 1,
      workOrders: 0,
      workOrderParts: 0,
    })
    const row = await pg.query<{ status: string; work_order_id: string | null }>('SELECT status, work_order_id FROM insurance_estimates WHERE tenant_id = $1 AND id = $2', [a.tenantId, est.estimateId])
    expect(row.rows[0]).toEqual({ status: 'draft', work_order_id: null })
    const line = await pg.query<{ converted_to_work_order_id: string | null }>('SELECT converted_to_work_order_id FROM insurance_estimate_items WHERE tenant_id = $1 AND id = $2', [a.tenantId, est.lineIds[0]])
    expect(line.rows[0]?.converted_to_work_order_id).toBeNull()
    await expectStockAndHoldsUnchanged()
  })

  it('US5 FR-044 AC-4 estimate convert returns 200 converting service and skipping unadjusted 7 part', async () => {
    const est = await seedDirectEstimate(pg, a, vehicleIdA, [
      { itemType: 'service', description: 'Inspection', hours: '1.000', rate: '5.000', amount: '5.000' },
      { itemType: 'part', itemId: wA.itemId, partName: 'Fixture W', quantity: 7, unitPrice: '0.350', amount: '2.450' },
    ])
    mockSession = makeSession(a)
    const res = await convertEstimate(jsonRequest(`http://localhost/api/insurance-estimates/${est.estimateId}/convert`, {}), { params: Promise.resolve({ id: est.estimateId }) })
    const body = (await res.json()) as { workOrder?: { id?: string } | null; converted?: Record<string, number>; skipped?: Record<string, number> }
    const workOrderId = body.workOrder?.id ?? null
    const workOrders = await tableCount(pg, 'work_orders', a.tenantId)
    const workOrderServices = await tableCount(pg, 'work_order_services', a.tenantId)
    const workOrderParts = await tableCount(pg, 'work_order_parts', a.tenantId)
    const estRow = await pg.query<{ status: string; work_order_id: string | null }>('SELECT status, work_order_id FROM insurance_estimates WHERE tenant_id = $1 AND id = $2', [a.tenantId, est.estimateId])
    const svc = await pg.query<{ converted_to_work_order_id: string | null }>('SELECT converted_to_work_order_id FROM insurance_estimate_items WHERE tenant_id = $1 AND id = $2', [a.tenantId, est.lineIds[0]])
    const part = await pg.query<{ converted_to_work_order_id: string | null; reason: string | null }>('SELECT converted_to_work_order_id, conversion_skipped_reason AS reason FROM insurance_estimate_items WHERE tenant_id = $1 AND id = $2', [a.tenantId, est.lineIds[1]])
    const stock = await pg.query<{ current: string; reserved: string }>('SELECT current_stock::text AS current, reserved_stock::text AS reserved FROM warehouse_stock WHERE tenant_id = $1 AND warehouse_id = $2 AND item_id = $3', [a.tenantId, a.warehouseId, wA.itemId])
    const holdsA = await tableCount(pg, 'held_sales', a.tenantId)
    const holdsB = await tableCount(pg, 'held_sales', b.tenantId)
    expect({
      status: res.status,
      hasWorkOrderId: typeof workOrderId === 'string' && workOrderId.length > 0,
      converted: body.converted,
      skipped: body.skipped,
      workOrders,
      workOrderServices,
      workOrderParts,
      estimate: estRow.rows[0],
      serviceConvertedToWorkOrderId: svc.rows[0]?.converted_to_work_order_id,
      partConvertedToWorkOrderId: part.rows[0]?.converted_to_work_order_id,
      partReason: part.rows[0]?.reason,
      stock: stock.rows[0],
      holdsA,
      holdsB,
    }).toEqual({
      status: 200,
      hasWorkOrderId: true,
      converted: { services: 1, parts: 0, partialParts: 0 },
      skipped: { noStock: 1, noInventoryLink: 0, byUser: 0, zeroHourServices: 0 },
      workOrders: 1,
      workOrderServices: 1,
      workOrderParts: 0,
      estimate: { status: 'work_order_created', work_order_id: workOrderId },
      serviceConvertedToWorkOrderId: workOrderId,
      partConvertedToWorkOrderId: null,
      partReason: expect.stringMatching(/insufficient stock/i),
      stock: { current: '30.000', reserved: '0.000' },
      holdsA: 1,
      holdsB: 1,
    })
  })

  it('US5 FR-044 AC-4 estimate convert permits unadjusted 6-piece part', async () => {
    const est = await seedDirectEstimate(pg, a, vehicleIdA, [{ itemType: 'part', itemId: wA.itemId, partName: 'Fixture W', quantity: 6, unitPrice: '0.350', amount: '2.100' }])
    mockSession = makeSession(a)
    const res = await convertEstimate(jsonRequest(`http://localhost/api/insurance-estimates/${est.estimateId}/convert`, {}), { params: Promise.resolve({ id: est.estimateId }) })
    expect(res.status).toBe(200)
    const body = (await res.json()) as { workOrder: { id: string }; converted: Record<string, number>; skipped: Record<string, number> }
    expect(body.converted).toEqual({ services: 0, parts: 1, partialParts: 0 })
    expect(body.skipped).toEqual({ noStock: 0, noInventoryLink: 0, byUser: 0, zeroHourServices: 0 })
    const part = await pg.query<{ quantity: string }>('SELECT quantity::text AS quantity FROM work_order_parts WHERE tenant_id = $1 AND work_order_id = $2', [a.tenantId, body.workOrder.id])
    expect(Number(part.rows[0]?.quantity)).toBe(6)
    const line = await pg.query<{ converted_to_work_order_id: string | null; reason: string | null }>('SELECT converted_to_work_order_id, conversion_skipped_reason AS reason FROM insurance_estimate_items WHERE tenant_id = $1 AND id = $2', [a.tenantId, est.lineIds[0]])
    expect(line.rows[0]).toEqual({ converted_to_work_order_id: body.workOrder.id, reason: null })
    await expectStockAndHoldsUnchanged()
  })

  it('US5 FR-044 AC-4 estimate convert refuses partial 7 atomically', async () => {
    const est = await seedDirectEstimate(pg, a, vehicleIdA, [{ itemType: 'part', itemId: wA.itemId, partName: 'Fixture W', quantity: 7, unitPrice: '0.350', amount: '2.450' }])
    mockSession = makeSession(a)
    const res = await convertEstimate(jsonRequest(`http://localhost/api/insurance-estimates/${est.estimateId}/convert`, { itemAdjustments: [{ itemId: est.lineIds[0], action: 'partial', quantity: 7 }] }), { params: Promise.resolve({ id: est.estimateId }) })
    const body = (await res.json()) as { error?: unknown }
    const workOrderCount = await tableCount(pg, 'work_orders', a.tenantId)
    const partCount = await tableCount(pg, 'work_order_parts', a.tenantId)
    expect({
      status: res.status,
      hasError: typeof body.error === 'string' && body.error.trim().length > 0,
      workOrders: workOrderCount,
      workOrderParts: partCount,
    }).toEqual({
      status: 400,
      hasError: true,
      workOrders: 0,
      workOrderParts: 0,
    })
    const estRow = await pg.query<{ status: string; work_order_id: string | null }>('SELECT status, work_order_id FROM insurance_estimates WHERE tenant_id = $1 AND id = $2', [a.tenantId, est.estimateId])
    expect(estRow.rows[0]).toEqual({ status: 'draft', work_order_id: null })
    const line = await pg.query<{ converted_to_work_order_id: string | null; reason: string | null }>('SELECT converted_to_work_order_id, conversion_skipped_reason AS reason FROM insurance_estimate_items WHERE tenant_id = $1 AND id = $2', [a.tenantId, est.lineIds[0]])
    expect(line.rows[0]).toEqual({ converted_to_work_order_id: null, reason: null })
    await expectStockAndHoldsUnchanged()
  })

  it('US5 FR-044 AC-4 estimate convert permits partial 6 and records partial note', async () => {
    const est = await seedDirectEstimate(pg, a, vehicleIdA, [{ itemType: 'part', itemId: wA.itemId, partName: 'Fixture W', quantity: 7, unitPrice: '0.350', amount: '2.450' }])
    mockSession = makeSession(a)
    const res = await convertEstimate(jsonRequest(`http://localhost/api/insurance-estimates/${est.estimateId}/convert`, { itemAdjustments: [{ itemId: est.lineIds[0], action: 'partial', quantity: 6 }] }), { params: Promise.resolve({ id: est.estimateId }) })
    expect(res.status).toBe(200)
    const body = (await res.json()) as { workOrder: { id: string }; converted: Record<string, number>; skipped: Record<string, number> }
    expect(body.converted).toEqual({ services: 0, parts: 1, partialParts: 1 })
    expect(body.skipped).toEqual({ noStock: 0, noInventoryLink: 0, byUser: 0, zeroHourServices: 0 })
    const part = await pg.query<{ quantity: string }>('SELECT quantity::text AS quantity FROM work_order_parts WHERE tenant_id = $1 AND work_order_id = $2', [a.tenantId, body.workOrder.id])
    expect(Number(part.rows[0]?.quantity)).toBe(6)
    const line = await pg.query<{ converted_to_work_order_id: string | null; reason: string | null }>('SELECT converted_to_work_order_id, conversion_skipped_reason AS reason FROM insurance_estimate_items WHERE tenant_id = $1 AND id = $2', [a.tenantId, est.lineIds[0]])
    expect(line.rows[0]).toEqual({ converted_to_work_order_id: body.workOrder.id, reason: 'Partial: 6 of 7 converted' })
    await expectStockAndHoldsUnchanged()
  })

  it('US5 FR-044 AC-4 estimate convert skips 7-piece part when user chooses skip', async () => {
    const est = await seedDirectEstimate(pg, a, vehicleIdA, [
      { itemType: 'service', description: 'Inspection', hours: '1.000', rate: '5.000', amount: '5.000' },
      { itemType: 'part', itemId: wA.itemId, partName: 'Fixture W', quantity: 7, unitPrice: '0.350', amount: '2.450' },
    ])
    mockSession = makeSession(a)
    const res = await convertEstimate(jsonRequest(`http://localhost/api/insurance-estimates/${est.estimateId}/convert`, { itemAdjustments: [{ itemId: est.lineIds[1], action: 'skip' }] }), { params: Promise.resolve({ id: est.estimateId }) })
    expect(res.status).toBe(200)
    const body = (await res.json()) as { converted: Record<string, number>; skipped: Record<string, number> }
    expect(body.converted).toEqual({ services: 1, parts: 0, partialParts: 0 })
    expect(body.skipped).toEqual({ noStock: 0, noInventoryLink: 0, byUser: 1, zeroHourServices: 0 })
    expect(await tableCount(pg, 'work_orders', a.tenantId)).toBe(1)
    expect(await tableCount(pg, 'work_order_services', a.tenantId)).toBe(1)
    expect(await tableCount(pg, 'work_order_parts', a.tenantId)).toBe(0)
    const part = await pg.query<{ converted_to_work_order_id: string | null; reason: string | null }>('SELECT converted_to_work_order_id, conversion_skipped_reason AS reason FROM insurance_estimate_items WHERE tenant_id = $1 AND id = $2', [a.tenantId, est.lineIds[1]])
    expect(part.rows[0]).toEqual({ converted_to_work_order_id: null, reason: 'Skipped by user during conversion' })
    await expectStockAndHoldsUnchanged()
  })

  it('US5 FR-044 AC-4 estimate convert replaces only its own holdStock 6 without affecting the unrelated 24 carton hold', async () => {
    const est = await seedDirectEstimate(pg, a, vehicleIdA, [{ itemType: 'part', itemId: wA.itemId, partName: 'Fixture W', quantity: 6, unitPrice: '0.350', amount: '2.100' }], { holdStock: true })
    const before = await withTenant(makeSession(a), (db) => loadSaleStockReservations(db, { tenantId: a.tenantId, warehouseId: a.warehouseId }))

    mockSession = makeSession(a)
    const checkRes = await convertEstimate(jsonRequest(`http://localhost/api/insurance-estimates/${est.estimateId}/convert`, { checkOnly: true }), { params: Promise.resolve({ id: est.estimateId }) })
    const checkBody = (await checkRes.json()) as { checkOnly?: boolean; hasStockIssues?: boolean; stockInfo?: Array<Record<string, unknown>>; itemsWithStockIssues?: unknown[] }
    const afterCheckWorkOrders = await tableCount(pg, 'work_orders', a.tenantId)
    const afterCheckParts = await tableCount(pg, 'work_order_parts', a.tenantId)
    const afterCheckEst = await pg.query<{ status: string; work_order_id: string | null }>('SELECT status, work_order_id FROM insurance_estimates WHERE tenant_id = $1 AND id = $2', [a.tenantId, est.estimateId])
    const afterCheckLine = await pg.query<{ converted_to_work_order_id: string | null; reason: string | null }>('SELECT converted_to_work_order_id, conversion_skipped_reason AS reason FROM insurance_estimate_items WHERE tenant_id = $1 AND id = $2', [a.tenantId, est.lineIds[0]])

    mockSession = makeSession(a)
    const res = await convertEstimate(jsonRequest(`http://localhost/api/insurance-estimates/${est.estimateId}/convert`, {}), { params: Promise.resolve({ id: est.estimateId }) })
    const body = (await res.json()) as { workOrder?: { id?: string } | null; converted?: Record<string, number>; skipped?: Record<string, number> }
    const workOrderId = body.workOrder?.id ?? null
    const workOrders = await tableCount(pg, 'work_orders', a.tenantId)
    const workOrderParts = await tableCount(pg, 'work_order_parts', a.tenantId)
    const partRow = workOrderId ? await pg.query<{ quantity: string }>('SELECT quantity::text AS quantity FROM work_order_parts WHERE tenant_id = $1 AND work_order_id = $2', [a.tenantId, workOrderId]) : { rows: [] }
    const estRow = await pg.query<{ status: string; work_order_id: string | null }>('SELECT status, work_order_id FROM insurance_estimates WHERE tenant_id = $1 AND id = $2', [a.tenantId, est.estimateId])
    const lineRow = await pg.query<{ converted_to_work_order_id: string | null; reason: string | null }>('SELECT converted_to_work_order_id, conversion_skipped_reason AS reason FROM insurance_estimate_items WHERE tenant_id = $1 AND id = $2', [a.tenantId, est.lineIds[0]])
    const after = await withTenant(makeSession(a), (db) => loadSaleStockReservations(db, { tenantId: a.tenantId, warehouseId: a.warehouseId }))
    const stock = await pg.query<{ current: string; reserved: string }>('SELECT current_stock::text AS current, reserved_stock::text AS reserved FROM warehouse_stock WHERE tenant_id = $1 AND warehouse_id = $2 AND item_id = $3', [a.tenantId, a.warehouseId, wA.itemId])
    const holdsA = await tableCount(pg, 'held_sales', a.tenantId)
    const holdsB = await tableCount(pg, 'held_sales', b.tenantId)

    expect({
      beforeHeld: before.heldSnapshot.get(wA.itemId) ?? 0,
      beforeTotal: before.snapshot.get(wA.itemId) ?? 0,
      checkStatus: checkRes.status,
      checkOnly: checkBody.checkOnly,
      checkHasStockIssues: checkBody.hasStockIssues,
      checkIssuesCount: Array.isArray(checkBody.itemsWithStockIssues) ? checkBody.itemsWithStockIssues.length : -1,
      checkStockInfo: checkBody.stockInfo?.[0],
      afterCheckWorkOrders,
      afterCheckParts,
      afterCheckEst: afterCheckEst.rows[0],
      afterCheckLine: afterCheckLine.rows[0],
      status: res.status,
      hasWorkOrderId: typeof workOrderId === 'string' && workOrderId.length > 0,
      converted: body.converted,
      skipped: body.skipped,
      workOrders,
      workOrderParts,
      partQuantity: partRow.rows.length === 1 ? Number(partRow.rows[0].quantity) : null,
      estimate: estRow.rows[0],
      estimateLine: lineRow.rows[0],
      afterHeld: after.heldSnapshot.get(wA.itemId) ?? 0,
      afterTotal: after.snapshot.get(wA.itemId) ?? 0,
      stock: stock.rows[0],
      holdsA,
      holdsB,
    }).toEqual({
      beforeHeld: 24,
      beforeTotal: 30,
      checkStatus: 200,
      checkOnly: true,
      checkHasStockIssues: false,
      checkIssuesCount: 0,
      checkStockInfo: expect.objectContaining({ itemId: est.lineIds[0], inventoryItemId: wA.itemId, requiredQty: 6, availableStock: 6, hasStockIssue: false, trackStock: true }),
      afterCheckWorkOrders: 0,
      afterCheckParts: 0,
      afterCheckEst: { status: 'draft', work_order_id: null },
      afterCheckLine: { converted_to_work_order_id: null, reason: null },
      status: 200,
      hasWorkOrderId: true,
      converted: { services: 0, parts: 1, partialParts: 0 },
      skipped: { noStock: 0, noInventoryLink: 0, byUser: 0, zeroHourServices: 0 },
      workOrders: 1,
      workOrderParts: 1,
      partQuantity: 6,
      estimate: { status: 'work_order_created', work_order_id: workOrderId },
      estimateLine: { converted_to_work_order_id: workOrderId, reason: null },
      afterHeld: 24,
      afterTotal: 30,
      stock: { current: '30.000', reserved: '0.000' },
      holdsA: 1,
      holdsB: 1,
    })
  })

  it('US5 FR-044 AC-4 estimate convert does not silently convert repeated 4+3 parts when only 6 are available', async () => {
    const est = await seedDirectEstimate(pg, a, vehicleIdA, [
      { itemType: 'part', itemId: wA.itemId, partName: 'Fixture W', quantity: 4, unitPrice: '0.350', amount: '1.400' },
      { itemType: 'part', itemId: wA.itemId, partName: 'Fixture W', quantity: 3, unitPrice: '0.350', amount: '1.050' },
    ])

    mockSession = makeSession(a)
    const checkRes = await convertEstimate(jsonRequest(`http://localhost/api/insurance-estimates/${est.estimateId}/convert`, { checkOnly: true }), { params: Promise.resolve({ id: est.estimateId }) })
    const checkBody = (await checkRes.json()) as { checkOnly?: boolean; hasStockIssues?: boolean }
    const afterCheckWorkOrders = await tableCount(pg, 'work_orders', a.tenantId)
    const afterCheckParts = await tableCount(pg, 'work_order_parts', a.tenantId)
    const afterCheckEst = await pg.query<{ status: string; work_order_id: string | null }>('SELECT status, work_order_id FROM insurance_estimates WHERE tenant_id = $1 AND id = $2', [a.tenantId, est.estimateId])
    const afterCheckLines = await pg.query<{ converted_to_work_order_id: string | null; reason: string | null }>('SELECT converted_to_work_order_id, conversion_skipped_reason AS reason FROM insurance_estimate_items WHERE tenant_id = $1 AND estimate_id = $2 ORDER BY sort_order', [a.tenantId, est.estimateId])

    mockSession = makeSession(a)
    const res = await convertEstimate(jsonRequest(`http://localhost/api/insurance-estimates/${est.estimateId}/convert`, {}), { params: Promise.resolve({ id: est.estimateId }) })
    const body = (await res.json()) as { workOrder?: { id?: string } | null; error?: unknown; skippedItems?: unknown[]; converted?: Record<string, number>; skipped?: Record<string, number> }
    const workOrderId = body.workOrder?.id ?? null
    const workOrders = await tableCount(pg, 'work_orders', a.tenantId)
    const workOrderParts = await tableCount(pg, 'work_order_parts', a.tenantId)
    const sumRow = await pg.query<{ total: string }>('SELECT COALESCE(SUM(CAST(quantity AS DECIMAL)), 0)::text AS total FROM work_order_parts WHERE tenant_id = $1 AND item_id = $2', [a.tenantId, wA.itemId])
    const convertedSum = Number(sumRow.rows[0]?.total ?? '0')
    const savedParts = workOrderId ? await pg.query<{ quantity: string }>('SELECT quantity::text AS quantity FROM work_order_parts WHERE tenant_id = $1 AND work_order_id = $2', [a.tenantId, workOrderId]) : { rows: [] }
    const estRow = await pg.query<{ status: string; work_order_id: string | null }>('SELECT status, work_order_id FROM insurance_estimates WHERE tenant_id = $1 AND id = $2', [a.tenantId, est.estimateId])
    const lineRows = await pg.query<{ sort_order: number; quantity: string; converted_to_work_order_id: string | null; reason: string | null }>('SELECT sort_order, quantity::text AS quantity, converted_to_work_order_id, conversion_skipped_reason AS reason FROM insurance_estimate_items WHERE tenant_id = $1 AND estimate_id = $2 ORDER BY sort_order', [a.tenantId, est.estimateId])
    const convertedLines = lineRows.rows.filter((row) => row.converted_to_work_order_id !== null)
    const skippedLines = lineRows.rows.filter((row) => row.converted_to_work_order_id === null)
    const stock = await pg.query<{ current: string; reserved: string }>('SELECT current_stock::text AS current, reserved_stock::text AS reserved FROM warehouse_stock WHERE tenant_id = $1 AND warehouse_id = $2 AND item_id = $3', [a.tenantId, a.warehouseId, wA.itemId])
    const holdsA = await tableCount(pg, 'held_sales', a.tenantId)
    const holdsB = await tableCount(pg, 'held_sales', b.tenantId)

    expect(convertedSum).toBeLessThanOrEqual(6)
    expect({
      checkStatus: checkRes.status,
      checkOnly: checkBody.checkOnly,
      checkHasStockIssues: checkBody.hasStockIssues,
      afterCheckWorkOrders,
      afterCheckParts,
      afterCheckEst: afterCheckEst.rows[0],
      afterCheckLines: afterCheckLines.rows,
      stock: stock.rows[0],
      holdsA,
      holdsB,
    }).toEqual({
      checkStatus: 200,
      checkOnly: true,
      checkHasStockIssues: true,
      afterCheckWorkOrders: 0,
      afterCheckParts: 0,
      afterCheckEst: { status: 'draft', work_order_id: null },
      afterCheckLines: [
        { converted_to_work_order_id: null, reason: null },
        { converted_to_work_order_id: null, reason: null },
      ],
      stock: { current: '30.000', reserved: '0.000' },
      holdsA: 1,
      holdsB: 1,
    })

    expect([200, 400]).toContain(res.status)
    if (res.status === 200) {
      expect(convertedLines).toHaveLength(1)
      expect(skippedLines).toHaveLength(1)
      const [linkedLine] = convertedLines
      const [skippedLine] = skippedLines
      expect([0, 1]).toContain(linkedLine.sort_order)
      const expectedQty = linkedLine.sort_order === 0 ? 4 : 3
      const expectedSkippedSortOrder = linkedLine.sort_order === 0 ? 1 : 0
      const expectedSkippedQty = expectedSkippedSortOrder === 0 ? 4 : 3
      expect({
        hasWorkOrderId: typeof workOrderId === 'string' && workOrderId.length > 0,
        converted: body.converted,
        skipped: body.skipped,
        workOrders,
        workOrderParts,
        savedPartCount: savedParts.rows.length,
        savedPartQuantity: savedParts.rows.length === 1 ? Number(savedParts.rows[0].quantity) : null,
        convertedSum,
        estimate: estRow.rows[0],
        linkedQuantity: Number(linkedLine.quantity),
        linkedWorkOrderId: linkedLine.converted_to_work_order_id,
        linkedReason: linkedLine.reason,
        skippedSortOrder: skippedLine.sort_order,
        skippedQuantity: Number(skippedLine.quantity),
        skippedWorkOrderId: skippedLine.converted_to_work_order_id,
        skippedReason: skippedLine.reason,
      }).toEqual({
        hasWorkOrderId: true,
        converted: { services: 0, parts: 1, partialParts: 0 },
        skipped: { noStock: 1, noInventoryLink: 0, byUser: 0, zeroHourServices: 0 },
        workOrders: 1,
        workOrderParts: 1,
        savedPartCount: 1,
        savedPartQuantity: expectedQty,
        convertedSum: expectedQty,
        estimate: { status: 'work_order_created', work_order_id: workOrderId },
        linkedQuantity: expectedQty,
        linkedWorkOrderId: workOrderId,
        linkedReason: null,
        skippedSortOrder: expectedSkippedSortOrder,
        skippedQuantity: expectedSkippedQty,
        skippedWorkOrderId: null,
        skippedReason: expect.stringMatching(/insufficient stock/i),
      })
    } else {
      expect({
        hasError: typeof body.error === 'string' && body.error.trim().length > 0,
        hasSkippedItems: Array.isArray(body.skippedItems) && body.skippedItems.length >= 1,
        workOrders,
        workOrderParts,
        savedPartCount: savedParts.rows.length,
        convertedSum,
        estimate: estRow.rows[0],
        convertedLineCount: convertedLines.length,
      }).toEqual({
        hasError: true,
        hasSkippedItems: true,
        workOrders: 0,
        workOrderParts: 0,
        savedPartCount: 0,
        convertedSum: 0,
        estimate: { status: 'draft', work_order_id: null },
        convertedLineCount: 0,
      })
    }
  })

  type ListBody = { data?: Array<{ id?: string; currentStock?: string; reservedStock?: string; availableStock?: string }> }
  type DetailBody = { item?: { id?: string; currentStock?: string }; totalReserved?: number; availableStock?: number; reservations?: Array<{ type?: string; referenceId?: string; quantity?: number }> }

  async function readList(itemId: string, actor?: { id: string; role: 'owner' | 'manager' }, warehouseId?: string) {
    mockSession = makeSession(a, actor)
    const qs = warehouseId ? `warehouseId=${warehouseId}&ids=${itemId}` : `ids=${itemId}`
    const res = await listItems(new NextRequest(`http://localhost/api/items?${qs}`))
    const body = (await res.json()) as ListBody
    const item = Array.isArray(body.data) ? body.data.find((row) => row.id === itemId) : undefined
    return {
      status: res.status,
      id: item?.id ?? null,
      current: item?.currentStock !== undefined ? Number(item.currentStock) : null,
      reserved: item?.reservedStock !== undefined ? Number(item.reservedStock) : null,
      available: item?.availableStock !== undefined ? Number(item.availableStock) : null,
    }
  }

  async function readDetail(itemId: string, holdIds: string[], actor?: { id: string; role: 'owner' | 'manager' }) {
    mockSession = makeSession(a, actor)
    const res = await getItemReservations(new NextRequest(`http://localhost/api/items/${itemId}/reservations`), { params: Promise.resolve({ id: itemId }) })
    const body = (await res.json()) as DetailBody
    const holds = holdIds.map((holdId) => {
      const entry = Array.isArray(body.reservations) ? body.reservations.find((row) => row.referenceId === holdId) : undefined
      return entry ? { type: entry.type ?? null, quantity: entry.quantity ?? null } : null
    })
    return { status: res.status, id: body.item?.id ?? null, current: body.item?.currentStock !== undefined ? Number(body.item.currentStock) : null, totalReserved: body.totalReserved ?? null, available: body.availableStock ?? null, holds }
  }

  async function observeItemReaders(itemId: string, warehouseId: string, holdIds: string[], actor?: { id: string; role: 'owner' | 'manager' }) {
    const stock = await pg.query<{ current: string; reserved: string }>('SELECT current_stock::text AS current, reserved_stock::text AS reserved FROM warehouse_stock WHERE tenant_id = $1 AND warehouse_id = $2 AND item_id = $3', [a.tenantId, warehouseId, itemId])
    const reader = await withTenant(makeSession(a, actor), (db) => loadSaleStockReservations(db, { tenantId: a.tenantId, warehouseId }))
    const held = reader.heldSnapshot.get(itemId) ?? 0
    const snapshot = reader.snapshot.get(itemId) ?? 0
    const serialAvailable = availableSerialStock(Number(stock.rows[0]?.current), Number(stock.rows[0]?.reserved), snapshot)
    const list = await readList(itemId, actor, warehouseId)
    const detail = await readDetail(itemId, holdIds, actor)
    return { stock: stock.rows[0], held, snapshot, serialAvailable, list, detail, holdsA: await tableCount(pg, 'held_sales', a.tenantId), holdsB: await tableCount(pg, 'held_sales', b.tenantId) }
  }

  it.each([
    { kind: 'regular' as const, current: '30.000', reserved: '2.000', held: 24, available: 4, holdsA: 1 },
    { kind: 'serial' as const, current: '15.000', reserved: '2.000', held: 12, available: 1, holdsA: 2 },
  ])('T064 readers align list, detail, reader, and serial formula for $kind item', async ({ kind, current, reserved, held, available, holdsA }) => {
    const fixture = kind === 'regular' ? wA : await seedReferenceFixture(pg, a, 'S')
    await setStock(pg, a.tenantId, a.warehouseId, fixture.itemId, current, reserved)
    if (kind === 'serial') {
      for (let index = 13; index <= 15; index += 1) {
        await pg.query('INSERT INTO item_serial_numbers (tenant_id, item_id, warehouse_id, serial_number) VALUES ($1, $2, $3, $4)', [a.tenantId, fixture.itemId, a.warehouseId, 'S-' + String(index).padStart(2, '0')])
      }
    }
    const holdId = kind === 'regular'
      ? cartonHoldId
      : await insertHold(pg, a, 'HOLD-A-S-0001', '120.000', [{ itemId: fixture.itemId, name: 'Fixture S', quantity: 1, unitPrice: '120.000', total: '120.000', itemUnitId: fixture.cartonMappingId, unitCode: 'carton', baseUnitCode: 'pcs', conversionFactor: '12.000000000', quantityIncrement: '1.0000', unitVersion: 1, baseQuantity: '12.000' }])
    const obs = await observeItemReaders(fixture.itemId, a.warehouseId, [holdId])
    const serialCount = kind === 'serial'
      ? Number((await pg.query<{ count: string }>('SELECT count(*)::text AS count FROM item_serial_numbers WHERE tenant_id = $1 AND item_id = $2 AND warehouse_id = $3', [a.tenantId, fixture.itemId, a.warehouseId])).rows[0]?.count ?? '0')
      : null
    const expectedCurrent = Number(current)
    const expectedReserved = held + Number(reserved)
    expect({ ...obs, serialCount }).toEqual({
      stock: { current, reserved },
      held,
      snapshot: held,
      serialAvailable: available,
      list: { status: 200, id: fixture.itemId, current: expectedCurrent, reserved: expectedReserved, available },
      detail: { status: 200, id: fixture.itemId, current: expectedCurrent, totalReserved: expectedReserved, available, holds: [{ type: 'held_sale', quantity: held }] },
      holdsA,
      holdsB: 1,
      serialCount: kind === 'serial' ? 15 : null,
    })
  })

  it('T064 readers isolate same-tenant reservations and stock to scoped user branch', async () => {
    await setStock(pg, a.tenantId, a.warehouseId, wA.itemId, '30.000', '2.000')
    const branch2Id = (await pg.query<{ id: string }>("INSERT INTO branches (tenant_id, activity_id, code, name, is_default, is_active) VALUES ($1, $2, 'B2', 'Branch 2', false, true) RETURNING id", [a.tenantId, a.activityId])).rows[0].id
    const warehouse2Id = (await pg.query<{ id: string }>("INSERT INTO warehouses (tenant_id, branch_id, code, name, is_default, is_active) VALUES ($1, $2, 'W2', 'Warehouse 2', false, true) RETURNING id", [a.tenantId, branch2Id])).rows[0].id
    const scopedUserId = (await pg.query<{ id: string }>("INSERT INTO users (tenant_id, full_name, email, password_hash, role, access_mode, is_active) VALUES ($1, 'Scoped Manager', $2, 'fixture', 'manager', 'scoped', true) RETURNING id", [a.tenantId, a.slug + '-scoped@example.test'])).rows[0].id
    await pg.query('INSERT INTO user_scopes (tenant_id, user_id, branch_id, created_by) VALUES ($1, $2, $3, $4)', [a.tenantId, scopedUserId, a.branchId, a.userId])
    await setStock(pg, a.tenantId, warehouse2Id, wA.itemId, '40.000', '3.000')
    const otherHoldId = await insertHold(pg, a, 'HOLD-A-B2-0001', '8.400', [{
      itemId: wA.itemId, name: 'Fixture W', quantity: 1, unitPrice: '8.400', total: '8.400',
      itemUnitId: wA.cartonMappingId, unitCode: 'carton', baseUnitCode: 'pcs',
      conversionFactor: '24.000000000', quantityIncrement: '1.0000', unitVersion: 1, baseQuantity: '24.000',
    }], { warehouseId: warehouse2Id, branchId: branch2Id })
    const scoped = { id: scopedUserId, role: 'manager' as const }
    const holdIds = [cartonHoldId, otherHoldId]
    const stockW2 = (await pg.query<{ current: string; reserved: string }>('SELECT current_stock::text AS current, reserved_stock::text AS reserved FROM warehouse_stock WHERE tenant_id = $1 AND warehouse_id = $2 AND item_id = $3', [a.tenantId, warehouse2Id, wA.itemId])).rows[0]
    const scopedW1 = await observeItemReaders(wA.itemId, a.warehouseId, holdIds, scoped)
    const scopedAll = await readList(wA.itemId, scoped)
    const scopedW2 = await readList(wA.itemId, scoped, warehouse2Id)
    const ownerW2 = await readList(wA.itemId, undefined, warehouse2Id)
    const ownerDetail = await readDetail(wA.itemId, holdIds)
    expect({ stockW2, scopedW1, scopedAll, scopedW2, ownerW2, ownerDetail }).toEqual({
      stockW2: { current: '40.000', reserved: '3.000' },
      scopedW1: {
        stock: { current: '30.000', reserved: '2.000' },
        held: 24,
        snapshot: 24,
        serialAvailable: 4,
        list: { status: 200, id: wA.itemId, current: 30, reserved: 26, available: 4 },
        detail: { status: 200, id: wA.itemId, current: 30, totalReserved: 26, available: 4, holds: [{ type: 'held_sale', quantity: 24 }, null] },
        holdsA: 2,
        holdsB: 1,
      },
      scopedAll: { status: 200, id: wA.itemId, current: 30, reserved: 26, available: 4 },
      scopedW2: { status: 200, id: wA.itemId, current: 0, reserved: 0, available: 0 },
      ownerW2: { status: 200, id: wA.itemId, current: 40, reserved: 27, available: 13 },
      ownerDetail: { status: 200, id: wA.itemId, current: 70, totalReserved: 53, available: 17, holds: [{ type: 'held_sale', quantity: 24 }, { type: 'held_sale', quantity: 24 }] },
    })
  })

  it('aggregates valid per-row warehouse stock above single-row numeric(12,3) max in item GETs (PRRT_kwDOWEI51s7IFkYk)', async () => {
    const aggItem = await seedReferenceFixture(pg, a, 'F')
    const warehouse2Id = (
      await pg.query<{ id: string }>(
        `INSERT INTO warehouses (tenant_id, branch_id, code, name, is_default, is_active)
         VALUES ($1, $2, 'W2-AGG', 'Warehouse 2 Aggregate', false, true)
         RETURNING id`,
        [a.tenantId, a.branchId],
      )
    ).rows[0].id
    await setStock(pg, a.tenantId, a.warehouseId, aggItem.itemId, '600000000.000', '0.000')
    await setStock(pg, a.tenantId, warehouse2Id, aggItem.itemId, '600000000.000', '0.000')

    mockSession = makeSession(a)
    const listRes = await listItems(
      new NextRequest(`http://localhost/api/items?ids=${aggItem.itemId}`),
    )
    expect(listRes.status).toBe(200)
    const listBody = (await listRes.json()) as ListBody
    const item = Array.isArray(listBody.data)
      ? listBody.data.find((row) => row.id === aggItem.itemId)
      : undefined
    expect(item).toBeDefined()
    expect(Number(item?.currentStock)).toBe(1200000000)
    expect(Number(item?.availableStock)).toBe(1200000000)

    mockSession = makeSession(a)
    const detailRes = await getItemReservations(
      new NextRequest(`http://localhost/api/items/${aggItem.itemId}/reservations`),
      { params: Promise.resolve({ id: aggItem.itemId }) },
    )
    expect(detailRes.status).toBe(200)
    const detailBody = (await detailRes.json()) as DetailBody
    expect(Number(detailBody.item?.currentStock)).toBe(1200000000)
    expect(detailBody.availableStock).toBe(1200000000)
  })
})
