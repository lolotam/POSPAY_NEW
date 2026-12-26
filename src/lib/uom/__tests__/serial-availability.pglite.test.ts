/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { withTenant } from '@/lib/db/tenant-context'
import { BranchScopeError } from '@/lib/branches/errors'
import {
  createLegacyItem,
  createUomTenant,
  seedReferenceFixture,
  setStock,
  type ReferenceFixture,
  type UomTenantFixture,
} from '@/lib/uom/test-support/fixtures'
import { assertSerialPhysicalAvailability, loadScopedSerialPhysicalAvailability } from '@/lib/inventory/available-serial-stock'
import {
  allocateSalePhysicalSerials,
  selectDeterministicAvailableSerials,
  validateSalePhysicalSerials,
} from '@/lib/inventory/serial-numbers'
import { isUomError } from '../errors'

let pg: PGlite
let mockPool: ReturnType<typeof pgliteAsPool>
let previousDatabaseAppRole: string | undefined
let tenantSequence = 0
const SALE_REF_ALL = '11111111-1111-4111-8111-111111111101'
const SALE_REF_AUTO = '11111111-1111-4111-8111-111111111102'
const RETURN_REF_OK = '11111111-1111-4111-8111-111111111103'
const RETURN_REF_INVALID = '11111111-1111-4111-8111-111111111104'
const RETURN_REF_MISSING = '11111111-1111-4111-8111-111111111105'
const SALE_REF_ZERO = '11111111-1111-4111-8111-111111111106'
jest.setTimeout(300000)
jest.mock('@/lib/db/pool', () => ({ getTenantPool: () => mockPool, getSharedPool: () => mockPool, closeSharedPool: async () => {} }))

function session(tenant: UomTenantFixture) {
  return { user: {
    id: tenant.userId,
    accountId: null,
    email: `${tenant.slug}@example.test`,
    name: 'Owner',
    role: 'owner' as const,
    tenantId: tenant.tenantId,
    tenantSlug: tenant.slug,
    tenantName: tenant.slug,
    businessType: 'retail' as const,
    aiEnabled: false,
    isSuperAdmin: false,
    isOwner: true,
    mode: 'company' as const,
  } }
}

function createTenant(slug: string) {
  tenantSequence += 1
  return createUomTenant(pg, `${slug}-${tenantSequence}`)
}

async function expectCode(action: () => Promise<unknown>, code: string): Promise<void> {
  try {
    await action()
  } catch (error) {
    expect(isUomError(error)).toBe(true)
    if (isUomError(error)) expect(error.code).toBe(code)
    return
  }
  throw new Error(`Expected UOM refusal ${code}`)
}

interface MovementRow {
  serial_number_id: string
  from_status: string | null
  to_status: string
  reference_type: string | null
  changed_by: string | null
  from_warehouse_id: string | null
  to_warehouse_id: string | null
}

async function expectMovements(
  tenant: UomTenantFixture,
  referenceId: string,
  expected: {
    count: number
    fromStatus: string
    toStatus: string
    referenceType: string
  },
): Promise<void> {
  const movements = await pg.query<MovementRow>(
    `SELECT serial_number_id, from_status::text AS from_status, to_status::text AS to_status,
            reference_type, changed_by, from_warehouse_id, to_warehouse_id
     FROM serial_number_movements
     WHERE tenant_id = $1 AND reference_id = $2
     ORDER BY serial_number_id`,
    [tenant.tenantId, referenceId],
  )
  expect(movements.rows).toHaveLength(expected.count)
  expect(movements.rows.every((row) => (
    row.from_status === expected.fromStatus
    && row.to_status === expected.toStatus
    && row.reference_type === expected.referenceType
    && row.changed_by === tenant.userId
    && row.from_warehouse_id === tenant.warehouseId
    && row.to_warehouse_id === tenant.warehouseId
  ))).toBe(true)
}

async function load(
  tenant: UomTenantFixture,
  fixture: ReferenceFixture,
  options: {
    lock?: boolean
    branchId?: string
    warehouseId?: string
    scope?: { mode: 'company' } | { mode: 'scoped'; branchIds: string[] }
    excludeHeldSaleId?: string
    ownHoldMills?: bigint
  } = {},
) {
  const scope = options.scope ?? { mode: 'company' as const }
  return withTenant(session(tenant), (db) => loadScopedSerialPhysicalAvailability(db, {
    tenantId: tenant.tenantId,
    branchId: options.branchId ?? tenant.branchId,
    warehouseId: options.warehouseId ?? tenant.warehouseId,
    itemId: fixture.itemId,
    scope,
    lock: options.lock,
    excludeHeldSaleId: options.excludeHeldSaleId,
    ownHoldMills: options.ownHoldMills,
  }))
}

beforeAll(async () => {
  previousDatabaseAppRole = process.env.DATABASE_APP_ROLE
  process.env.DATABASE_APP_ROLE = 'app_user'
  pg = await createMigratedPglite()
  mockPool = pgliteAsPool(pg)
})

afterAll(async () => {
  if (previousDatabaseAppRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = previousDatabaseAppRole
  if (pg) await pg.close()
})

describe('serial physical availability under forced RLS', () => {
  it.each([false, true])('returns exact stock and unit identity with lock=%s', async (lock) => {
    const tenant = await createTenant('serial-availability-exact')
    const fixture = await seedReferenceFixture(pg, tenant, 'S')
    await setStock(pg, tenant.tenantId, tenant.warehouseId, fixture.itemId, '12.000')

    const result = await load(tenant, fixture, { lock })
    expect(result).toMatchObject({
      physicalStock: '12.000',
      baseUnitCode: 'pcs',
      baseUnitId: fixture.baseUnitId,
      availableWholeSerialUnits: 12,
      eligibleSerialCount: 12,
    })
  })

  it('counts persistent and active commitments once, excludes one own hold, and ignores expired or cancelled sources', async () => {
    const tenant = await createTenant('serial-availability-reservations')
    const fixture = await seedReferenceFixture(pg, tenant, 'S')
    if (!fixture.cartonMappingId) throw new Error('Expected cartonMappingId on S fixture')
    await setStock(pg, tenant.tenantId, tenant.warehouseId, fixture.itemId, '24.000', '2.000')

    const workOrder = await pg.query<{ id: string }>(
      `INSERT INTO work_orders (tenant_id, order_no, branch_id, warehouse_id, status)
       VALUES ($1, 'SERIAL-WO-1', $2, $3, 'confirmed') RETURNING id`,
      [tenant.tenantId, tenant.branchId, tenant.warehouseId],
    )
    await pg.query(
      `INSERT INTO work_order_parts (tenant_id, work_order_id, item_id, quantity, unit_price, total)
       VALUES ($1, $2, $3, '1.000', '1.000', '1.000')`,
      [tenant.tenantId, workOrder.rows[0]?.id, fixture.itemId],
    )
    const cancelled = await pg.query<{ id: string }>(
      `INSERT INTO work_orders (tenant_id, order_no, branch_id, warehouse_id, status)
       VALUES ($1, 'SERIAL-WO-CANCELLED', $2, $3, 'cancelled') RETURNING id`,
      [tenant.tenantId, tenant.branchId, tenant.warehouseId],
    )
    await pg.query(
      `INSERT INTO work_order_parts (tenant_id, work_order_id, item_id, quantity, unit_price, total)
       VALUES ($1, $2, $3, '4.000', '1.000', '4.000')`,
      [tenant.tenantId, cancelled.rows[0]?.id, fixture.itemId],
    )

    const estimate = await pg.query<{ id: string }>(
      `INSERT INTO insurance_estimates (tenant_id, estimate_no, estimate_type, customer_id, warehouse_id, incident_description, hold_stock, status)
       VALUES ($1, 'SERIAL-EST-1', 'direct', $2, $3, 'availability test', true, 'draft') RETURNING id`,
      [tenant.tenantId, tenant.customerId, tenant.warehouseId],
    )
    await pg.query(
      `INSERT INTO insurance_estimate_items (tenant_id, estimate_id, item_type, item_id, quantity, unit_price, original_amount, approved_amount, status)
       VALUES ($1, $2, 'part', $3, '1.000', '1.000', '1.000', '1.000', 'pending')`,
      [tenant.tenantId, estimate.rows[0]?.id, fixture.itemId],
    )
    const noHoldEstimate = await pg.query<{ id: string }>(
      `INSERT INTO insurance_estimates (tenant_id, estimate_no, estimate_type, customer_id, warehouse_id, incident_description, hold_stock, status)
       VALUES ($1, 'SERIAL-EST-NOHOLD', 'direct', $2, $3, 'no hold test', false, 'draft') RETURNING id`,
      [tenant.tenantId, tenant.customerId, tenant.warehouseId],
    )
    await pg.query(
      `INSERT INTO insurance_estimate_items (tenant_id, estimate_id, item_type, item_id, quantity, unit_price, original_amount, approved_amount, status)
       VALUES ($1, $2, 'part', $3, '5.000', '1.000', '5.000', '5.000', 'pending')`,
      [tenant.tenantId, noHoldEstimate.rows[0]?.id, fixture.itemId],
    )
    const cancelledEstimate = await pg.query<{ id: string }>(
      `INSERT INTO insurance_estimates (tenant_id, estimate_no, estimate_type, customer_id, warehouse_id, incident_description, hold_stock, status)
       VALUES ($1, 'SERIAL-EST-CANCEL', 'direct', $2, $3, 'cancelled test', true, 'cancelled') RETURNING id`,
      [tenant.tenantId, tenant.customerId, tenant.warehouseId],
    )
    await pg.query(
      `INSERT INTO insurance_estimate_items (tenant_id, estimate_id, item_type, item_id, quantity, unit_price, original_amount, approved_amount, status)
       VALUES ($1, $2, 'part', $3, '6.000', '1.000', '6.000', '6.000', 'pending')`,
      [tenant.tenantId, cancelledEstimate.rows[0]?.id, fixture.itemId],
    )

    const structuredHold = await pg.query<{ id: string }>(
      `INSERT INTO held_sales (tenant_id, hold_number, customer_id, warehouse_id, branch_id, cart_items, subtotal, held_by, expires_at)
       VALUES ($1, 'S-HOLD-STRUCT-1', $2, $3, $4, $5::jsonb, '120.000', $6, now() + interval '1 day') RETURNING id`,
      [tenant.tenantId, tenant.customerId, tenant.warehouseId, tenant.branchId,
        JSON.stringify([{
          itemId: fixture.itemId,
          itemUnitId: fixture.cartonMappingId,
          unitCode: 'carton',
          baseUnitCode: 'pcs',
          conversionFactor: '12.000000000',
          quantityIncrement: '1.0000',
          unitVersion: 1,
          quantity: '1',
          baseQuantity: '12.000',
        }]), tenant.userId],
    )
    await pg.query(
      `INSERT INTO held_sales (tenant_id, hold_number, customer_id, warehouse_id, branch_id, cart_items, subtotal, held_by, expires_at)
       VALUES ($1, 'S-HOLD-LEGACY-1', $2, $3, $4, $5::jsonb, '2.000', $6, now() + interval '1 day')`,
      [tenant.tenantId, tenant.customerId, tenant.warehouseId, tenant.branchId,
        JSON.stringify([{ itemId: fixture.itemId, quantity: 2 }]), tenant.userId],
    )
    await pg.query(
      `INSERT INTO held_sales (tenant_id, hold_number, customer_id, warehouse_id, branch_id, cart_items, subtotal, held_by, expires_at)
       VALUES ($1, 'S-HOLD-EXP-1', $2, $3, $4, $5::jsonb, '8.000', $6, now() - interval '1 day')`,
      [tenant.tenantId, tenant.customerId, tenant.warehouseId, tenant.branchId,
        JSON.stringify([{ itemId: fixture.itemId, quantity: 8 }]), tenant.userId],
    )

    const all = await load(tenant, fixture)
    expect(all.effectiveReserved).toBe('18.000')
    expect(all.availableQuantity).toBe('6.000')
    expect(all.availableWholeSerialUnits).toBe(6)
    expect(all.eligibleSerialCount).toBe(12)

    const withOwnHoldMillsOnly = await load(tenant, fixture, { ownHoldMills: BigInt(12000) })
    expect(withOwnHoldMillsOnly.effectiveReserved).toBe('6.000')
    expect(withOwnHoldMillsOnly.availableQuantity).toBe('18.000')
    expect(withOwnHoldMillsOnly.availableWholeSerialUnits).toBe(12)

    const excludingByIdOnly = await load(tenant, fixture, { excludeHeldSaleId: structuredHold.rows[0]?.id })
    expect(excludingByIdOnly.effectiveReserved).toBe('6.000')
    expect(excludingByIdOnly.availableQuantity).toBe('18.000')
    expect(excludingByIdOnly.availableWholeSerialUnits).toBe(12)

    const excludingByIdAndOwnHoldMills = await load(tenant, fixture, {
      excludeHeldSaleId: structuredHold.rows[0]?.id,
      ownHoldMills: BigInt(12000),
    })
    expect(excludingByIdAndOwnHoldMills.effectiveReserved).toBe('6.000')
    expect(excludingByIdAndOwnHoldMills.availableQuantity).toBe('18.000')
    expect(excludingByIdAndOwnHoldMills.availableWholeSerialUnits).toBe(12)
  })

  it('caps physical availability by eligible serial count and enforces that cap', async () => {
    const tenant = await createTenant('serial-availability-cap')
    const fixture = await seedReferenceFixture(pg, tenant, 'S')
    await setStock(pg, tenant.tenantId, tenant.warehouseId, fixture.itemId, '12.000')
    await pg.query("UPDATE item_serial_numbers SET status = 'sold' WHERE id = $1", [fixture.serialIds[0]])

    const result = await load(tenant, fixture)
    expect(result.eligibleSerialCount).toBe(11)
    expect(result.availableWholeSerialUnits).toBe(11)
    await expectCode(async () => assertSerialPhysicalAvailability(result, BigInt(12000)), 'INSUFFICIENT_STOCK')
    expect(assertSerialPhysicalAvailability(result, BigInt(11000))).toBe(11)
  })

  it('refuses foreign tenant references, branch/warehouse mismatches and out-of-scope branches', async () => {
    const tenantA = await createTenant('serial-availability-scope-a')
    const tenantB = await createTenant('serial-availability-scope-b')
    const fixtureA = await seedReferenceFixture(pg, tenantA, 'S')
    const fixtureB = await seedReferenceFixture(pg, tenantB, 'S')
    await setStock(pg, tenantA.tenantId, tenantA.warehouseId, fixtureA.itemId, '12.000')
    await setStock(pg, tenantB.tenantId, tenantB.warehouseId, fixtureB.itemId, '12.000')

    await expectCode(() => load(tenantB, fixtureA), 'UOM_REFERENCE_INVALID')
    await expectCode(() => load(tenantB, fixtureB, { warehouseId: tenantA.warehouseId }), 'UOM_REFERENCE_INVALID')
    await expectCode(() => load(tenantA, fixtureA, { excludeHeldSaleId: 'not-a-uuid' }), 'UOM_REFERENCE_INVALID')

    const branch = await pg.query<{ id: string }>(
      `INSERT INTO branches (tenant_id, activity_id, code, name, is_default)
       VALUES ($1, $2, 'B2', 'Branch 2', false) RETURNING id`,
      [tenantA.tenantId, tenantA.activityId],
    )
    const warehouse = await pg.query<{ id: string }>(
      `INSERT INTO warehouses (tenant_id, branch_id, code, name, is_default)
       VALUES ($1, $2, 'W2', 'Warehouse 2', false) RETURNING id`,
      [tenantA.tenantId, branch.rows[0]?.id],
    )
    await expectCode(() => load(tenantA, fixtureA, { branchId: tenantA.branchId, warehouseId: warehouse.rows[0]?.id ?? '' }), 'UOM_REFERENCE_INVALID')

    await expect(load(tenantA, fixtureA, {
      branchId: branch.rows[0]?.id,
      warehouseId: warehouse.rows[0]?.id,
      scope: { mode: 'scoped', branchIds: [tenantA.branchId] },
    })).rejects.toBeInstanceOf(BranchScopeError)
    await expect(load(tenantA, fixtureA, {
      branchId: branch.rows[0]?.id,
      warehouseId: warehouse.rows[0]?.id,
      scope: { mode: 'scoped', branchIds: [tenantA.branchId] },
    })).rejects.toMatchObject({ reason: 'BRANCH_OUT_OF_SCOPE' })
  })
})

describe('sale physical serial validation and allocation', () => {
  it('validates and allocates an unsorted carton selection in ascending id order with audit rows', async () => {
    const tenant = await createTenant('serial-sale-all')
    const fixture = await seedReferenceFixture(pg, tenant, 'S')
    const serialIds = [...fixture.serialIds].reverse()
    const scope = { mode: 'company' as const }

    const validated = await withTenant(session(tenant), (db) => validateSalePhysicalSerials(scope, db, {
      tenantId: tenant.tenantId,
      lines: [{ itemId: fixture.itemId, warehouseId: tenant.warehouseId, baseMills: BigInt(12000), serialNumberIds: serialIds }],
      lock: true,
    }))
    expect(validated).toEqual([{ itemId: fixture.itemId, warehouseId: tenant.warehouseId, count: 12, serialIds: [...serialIds].sort() }])

    const allocated = await withTenant(session(tenant), (db) => allocateSalePhysicalSerials(scope, db, {
      tenantId: tenant.tenantId,
      branchId: tenant.branchId,
      itemId: fixture.itemId,
      warehouseId: tenant.warehouseId,
      baseMills: BigInt(12000),
      serialNumberIds: serialIds,
      newStatus: 'sold',
      referenceType: 'sale',
      referenceId: SALE_REF_ALL,
      changedBy: tenant.userId,
      lock: true,
    }))
    expect(allocated).toEqual({ count: 12, serialIds: [...serialIds].sort() })
    const statuses = await pg.query<{ status: string }>(
      'SELECT status::text AS status FROM item_serial_numbers WHERE tenant_id = $1 AND item_id = $2 ORDER BY id',
      [tenant.tenantId, fixture.itemId],
    )
    expect(statuses.rows.every((row) => row.status === 'sold')).toBe(true)
    await expectMovements(tenant, SALE_REF_ALL, {
      count: 12,
      fromStatus: 'available',
      toStatus: 'sold',
      referenceType: 'sale',
    })
    expect((await load(tenant, fixture)).availableWholeSerialUnits).toBe(0)
  })

  it('rejects count, duplicate, fractional, status, item, warehouse and tenant mismatches', async () => {
    const tenant = await createTenant('serial-sale-refusals')
    const foreignTenant = await createTenant('serial-sale-refusals-foreign')
    const fixture = await seedReferenceFixture(pg, tenant, 'S')
    const foreignFixture = await seedReferenceFixture(pg, foreignTenant, 'S')
    const otherItemId = await createLegacyItem(pg, tenant.tenantId, { name: 'Other serial item', sku: 'OTHER-S', trackSerialNumbers: true })
    const scope = { mode: 'company' as const }
    const call = (lines: Parameters<typeof validateSalePhysicalSerials>[2]['lines']) => withTenant(session(tenant), (db) => validateSalePhysicalSerials(scope, db, { tenantId: tenant.tenantId, lines }))
    const full = fixture.serialIds

    await expectCode(() => call([{ itemId: fixture.itemId, warehouseId: tenant.warehouseId, baseMills: BigInt(12000), serialNumberIds: full.slice(0, 11) }]), 'UOM_SERIAL_COUNT_MISMATCH')
    await expectCode(() => call([{ itemId: fixture.itemId, warehouseId: tenant.warehouseId, baseMills: BigInt(12000), serialNumberIds: [full[0] ?? '', full[0] ?? '', ...full.slice(2)] }]), 'UOM_SERIAL_INVALID')
    await expectCode(() => call([
      { itemId: fixture.itemId, warehouseId: tenant.warehouseId, baseMills: BigInt(1000), serialNumberIds: [full[0] ?? ''] },
      { itemId: fixture.itemId, warehouseId: tenant.warehouseId, baseMills: BigInt(1000), serialNumberIds: [full[0] ?? ''] },
    ]), 'UOM_SERIAL_INVALID')
    await expectCode(() => call([{ itemId: fixture.itemId, warehouseId: tenant.warehouseId, baseMills: BigInt(1200), serialNumberIds: [full[0] ?? ''] }]), 'UOM_QTY_NOT_DIVISIBLE')
    await expectCode(() => call([{ itemId: otherItemId, warehouseId: tenant.warehouseId, baseMills: BigInt(1000), serialNumberIds: [full[0] ?? ''] }]), 'UOM_SERIAL_INVALID')
    await expectCode(() => call([{ itemId: fixture.itemId, warehouseId: tenant.warehouseId, baseMills: BigInt(1000), serialNumberIds: [foreignFixture.serialIds[0] ?? ''] }]), 'UOM_SERIAL_INVALID')

    const branch = await pg.query<{ id: string }>(
      `INSERT INTO branches (tenant_id, activity_id, code, name, is_default)
       VALUES ($1, $2, 'B2', 'Branch 2', false) RETURNING id`,
      [tenant.tenantId, tenant.activityId],
    )
    const warehouse = await pg.query<{ id: string }>(
      `INSERT INTO warehouses (tenant_id, branch_id, code, name, is_default)
       VALUES ($1, $2, 'W2', 'Warehouse 2', false) RETURNING id`,
      [tenant.tenantId, branch.rows[0]?.id],
    )
    await pg.query('UPDATE item_serial_numbers SET warehouse_id = $1 WHERE id = $2', [warehouse.rows[0]?.id, full[2]])
    await expectCode(() => call([{ itemId: fixture.itemId, warehouseId: tenant.warehouseId, baseMills: BigInt(1000), serialNumberIds: [full[2] ?? ''] }]), 'UOM_SERIAL_INVALID')
    await expectCode(() => withTenant(session(tenant), (db) => validateSalePhysicalSerials(
      { mode: 'scoped', branchIds: [tenant.branchId] }, db,
      { tenantId: tenant.tenantId, lines: [{ itemId: fixture.itemId, warehouseId: warehouse.rows[0]?.id, baseMills: BigInt(1000), serialNumberIds: [full[2] ?? ''] }] },
    )), 'UOM_SERIAL_INVALID')

    await pg.query("UPDATE item_serial_numbers SET status = 'sold' WHERE id = $1", [full[0]])
    await expectCode(() => call([{ itemId: fixture.itemId, warehouseId: tenant.warehouseId, baseMills: BigInt(1000), serialNumberIds: [full[0] ?? ''] }]), 'UOM_SERIAL_INVALID')
    await pg.query("UPDATE item_serial_numbers SET status = 'defective' WHERE id = $1", [full[1]])
    await expectCode(() => call([{ itemId: fixture.itemId, warehouseId: tenant.warehouseId, baseMills: BigInt(1000), serialNumberIds: [full[1] ?? ''] }]), 'UOM_SERIAL_INVALID')
    await expectCode(() => call([{ itemId: fixture.itemId, warehouseId: tenant.warehouseId, baseMills: BigInt(1000), serialNumberIds: [full[3] ?? ''], requireAvailable: false }]), 'UOM_SERIAL_INVALID')
    await expectCode(() => withTenant(session(tenant), (db) => allocateSalePhysicalSerials(scope, db, {
      tenantId: tenant.tenantId,
      branchId: tenant.branchId,
      itemId: fixture.itemId,
      warehouseId: tenant.warehouseId,
      baseMills: BigInt(0),
      serialNumberIds: [full[3] ?? ''],
      newStatus: 'sold',
      referenceType: 'sale',
      referenceId: SALE_REF_ZERO,
      changedBy: tenant.userId,
    })), 'UOM_SERIAL_COUNT_MISMATCH')
    await expectCode(() => withTenant(session(tenant), (db) => allocateSalePhysicalSerials(scope, db, {
      tenantId: tenant.tenantId,
      branchId: tenant.branchId,
      itemId: fixture.itemId,
      warehouseId: tenant.warehouseId,
      baseMills: BigInt(1000),
      serialNumberIds: [full[3] ?? ''],
      newStatus: 'sold',
      referenceType: 'sale',
      referenceId: 'not-a-uuid',
      changedBy: tenant.userId,
    })), 'UOM_REFERENCE_INVALID')
  })

  it('selects the first available IDs deterministically, respects exclusions and refuses shortfall', async () => {
    const tenant = await createTenant('serial-sale-auto')
    const fixture = await seedReferenceFixture(pg, tenant, 'S')
    const scope = { mode: 'company' as const }
    const sorted = [...fixture.serialIds].sort()
    const choose = (baseMills: bigint, excludeSerialIds?: readonly string[], lock?: boolean) => withTenant(session(tenant), (db) => selectDeterministicAvailableSerials(scope, db, {
      tenantId: tenant.tenantId,
      branchId: tenant.branchId,
      warehouseId: tenant.warehouseId,
      itemId: fixture.itemId,
      baseMills,
      excludeSerialIds,
      lock,
    }))

    await expect(choose(BigInt(3000))).resolves.toEqual(sorted.slice(0, 3))
    await expect(choose(BigInt(3000), undefined, true)).resolves.toEqual(sorted.slice(0, 3))
    await expect(choose(BigInt(2000), sorted.slice(0, 1))).resolves.toEqual(sorted.slice(1, 3))
    await expectCode(() => choose(BigInt(13000)), 'INSUFFICIENT_STOCK')
    await expectCode(() => choose(BigInt(1200)), 'UOM_QTY_NOT_DIVISIBLE')

    const branch = await pg.query<{ id: string }>(
      `INSERT INTO branches (tenant_id, activity_id, code, name, is_default)
       VALUES ($1, $2, 'B2', 'Branch 2', false) RETURNING id`,
      [tenant.tenantId, tenant.activityId],
    )
    const warehouse = await pg.query<{ id: string }>(
      `INSERT INTO warehouses (tenant_id, branch_id, code, name, is_default)
       VALUES ($1, $2, 'W2', 'Warehouse 2', false) RETURNING id`,
      [tenant.tenantId, branch.rows[0]?.id],
    )
    await expectCode(() => withTenant(session(tenant), (db) => selectDeterministicAvailableSerials(scope, db, {
      tenantId: tenant.tenantId, branchId: tenant.branchId, warehouseId: warehouse.rows[0]?.id ?? '',
      itemId: fixture.itemId, baseMills: BigInt(1000),
    })), 'UOM_REFERENCE_INVALID')
    await expect(withTenant(session(tenant), (db) => selectDeterministicAvailableSerials(
      { mode: 'scoped', branchIds: [tenant.branchId] }, db,
      { tenantId: tenant.tenantId, branchId: branch.rows[0]?.id ?? '', warehouseId: warehouse.rows[0]?.id ?? '',
        itemId: fixture.itemId, baseMills: BigInt(1000) },
    ))).rejects.toBeInstanceOf(BranchScopeError)

    const allocated = await withTenant(session(tenant), (db) => allocateSalePhysicalSerials(scope, db, {
      tenantId: tenant.tenantId,
      branchId: tenant.branchId,
      itemId: fixture.itemId,
      warehouseId: tenant.warehouseId,
      baseMills: BigInt(3000),
      newStatus: 'sold',
      referenceType: 'sale',
      referenceId: SALE_REF_AUTO,
      changedBy: tenant.userId,
      lock: true,
    }))
    expect(allocated).toEqual({ count: 3, serialIds: sorted.slice(0, 3) })
    const dbStatuses = await pg.query<{ id: string; status: string }>(
      'SELECT id, status::text AS status FROM item_serial_numbers WHERE tenant_id = $1 AND item_id = $2 ORDER BY id',
      [tenant.tenantId, fixture.itemId],
    )
    const soldSet = new Set(allocated.serialIds)
    expect(dbStatuses.rows).toHaveLength(12)
    expect(dbStatuses.rows.filter((row) => row.status === 'sold').map((row) => row.id)).toEqual(allocated.serialIds)
    expect(dbStatuses.rows.filter((row) => !soldSet.has(row.id)).every((row) => row.status === 'available')).toBe(true)
    await expectMovements(tenant, SALE_REF_AUTO, {
      count: 3,
      fromStatus: 'available',
      toStatus: 'sold',
      referenceType: 'sale',
    })
  })

  it('returns sold serials with audit history and rejects ineligible or missing ids', async () => {
    const tenant = await createTenant('serial-sale-return')
    const fixture = await seedReferenceFixture(pg, tenant, 'S')
    const scope = { mode: 'company' as const }
    const soldIds = fixture.serialIds.slice(0, 3)
    await pg.query("UPDATE item_serial_numbers SET status = 'sold' WHERE id = ANY($1::uuid[])", [soldIds])

    const returned = await withTenant(session(tenant), (db) => allocateSalePhysicalSerials(scope, db, {
      tenantId: tenant.tenantId,
      branchId: tenant.branchId,
      itemId: fixture.itemId,
      warehouseId: tenant.warehouseId,
      baseMills: BigInt(3000),
      serialNumberIds: soldIds,
      newStatus: 'returned',
      referenceType: 'customer_return',
      referenceId: RETURN_REF_OK,
      changedBy: tenant.userId,
      requireAvailable: false,
      allowedStatuses: ['sold'],
      lock: true,
    }))
    expect(returned).toEqual({ count: 3, serialIds: [...soldIds].sort() })
    const returnedCount = await pg.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM item_serial_numbers WHERE tenant_id = $1 AND id = ANY($2::uuid[]) AND status = 'returned'",
      [tenant.tenantId, soldIds],
    )
    expect(returnedCount.rows[0]?.count).toBe('3')
    await expectMovements(tenant, RETURN_REF_OK, {
      count: 3,
      fromStatus: 'sold',
      toStatus: 'returned',
      referenceType: 'customer_return',
    })

    await expectCode(() => withTenant(session(tenant), (db) => allocateSalePhysicalSerials(scope, db, {
      tenantId: tenant.tenantId, branchId: tenant.branchId, itemId: fixture.itemId, warehouseId: tenant.warehouseId,
      baseMills: BigInt(1000), serialNumberIds: [fixture.serialIds[3] ?? ''], newStatus: 'returned',
      referenceType: 'customer_return', referenceId: RETURN_REF_INVALID, changedBy: tenant.userId,
      requireAvailable: false, allowedStatuses: ['sold'],
    })), 'UOM_SERIAL_INVALID')
    await expectCode(() => withTenant(session(tenant), (db) => allocateSalePhysicalSerials(scope, db, {
      tenantId: tenant.tenantId, branchId: tenant.branchId, itemId: fixture.itemId, warehouseId: tenant.warehouseId,
      baseMills: BigInt(1000), newStatus: 'returned', referenceType: 'customer_return',
      referenceId: RETURN_REF_MISSING, changedBy: tenant.userId,
    })), 'UOM_SERIAL_COUNT_MISMATCH')
  })
})
