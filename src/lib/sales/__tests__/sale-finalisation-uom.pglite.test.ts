/** @jest-environment node */

/**
 * 018 Wave-2 Slice 2Q (T090): physical stock projections, movement source
 * lineage (`sale_item_id`), structured hold reservations, serialised physical
 * counts, deterministic T029 lock ordering, and tenant/branch isolation for
 * `src/lib/sales/sale-finalisation.ts` and `src/lib/sales/stock-reservations.ts`.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import type { PoolClient } from 'pg'
import { BranchScopeError } from '@/lib/branches/errors'
import type { BranchScope } from '@/lib/branches/scope'
import * as schema from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { isUomError } from '@/lib/uom/errors'
import {
  computeEffectiveReservedMills,
  loadFreshHeldStockReservationsMills,
  loadSaleStockReservations,
} from '@/lib/sales/stock-reservations'
import {
  createFreshHoldCache,
  finaliseSaleStock,
  prelockSaleStock,
} from '@/lib/sales/sale-finalisation'

interface RecordedSql {
  text: string
  normalized: string
  values: unknown[]
}

const sqlLog: RecordedSql[] = []

function recordSql(
  queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
  values?: unknown[],
): void {
  const text = typeof queryOrText === 'string' ? queryOrText : queryOrText?.text
  if (!text) return
  const boundValues =
    values ?? (typeof queryOrText === 'object' && queryOrText !== null ? queryOrText.values : undefined) ?? []
  sqlLog.push({
    text,
    normalized: text.replace(/\s+/g, ' ').trim().toLowerCase(),
    values: [...boundValues],
  })
}

let pglite: PGliteType

const TENANT_A = '11111111-1111-4111-8111-1111111120a1'
const TENANT_B = '11111111-1111-4111-8111-1111111120b1'
const USER_A = '22222222-2222-4222-8222-2222222220a1'
const USER_B = '22222222-2222-4222-8222-2222222220b1'
const ACT_A = '33333333-3333-4333-8333-3333333320a1'
const ACT_B = '33333333-3333-4333-8333-3333333320b1'
const BRANCH_A1 = '44444444-4444-4444-8444-4444444420a1'
const BRANCH_A2 = '44444444-4444-4444-8444-4444444420a2'
const BRANCH_B1 = '44444444-4444-4444-8444-4444444420b1'
const WH_A1 = '55555555-5555-4555-8555-5555555520a1'
const WH_B1 = '55555555-5555-4555-8555-5555555520b1'

// Strictly ascending UUIDs: ITEM_A < ITEM_B < SERIAL_ITEM < UNTRACKED_ITEM < RETURN_ITEM.
const ITEM_A = '71000000-0000-4000-8000-000000000001'
const ITEM_B = '71000000-0000-4000-8000-000000000002'
const SERIAL_ITEM = '71000000-0000-4000-8000-000000000003'
const UNTRACKED_ITEM = '71000000-0000-4000-8000-000000000004'
const RETURN_ITEM = '71000000-0000-4000-8000-000000000005'
const ITEM_B_TENANT = '72000000-0000-4000-8000-000000000001'

// Test 8 only, seeded and removed by the test itself: a product that tracks
// serial numbers but no stock, so the fixture gives it no row in
// warehouse_stock. UNTRACKED_SERIAL_ITEM sorts after RETURN_ITEM.
const UNTRACKED_SERIAL_ITEM = '71000000-0000-4000-8000-000000000006'
const SERIAL_UNTRACKED = '61000000-0000-4000-8000-000000000004'

const SALE_A = '81000000-0000-4000-8000-000000000001'
const RETURN_SALE_A = '81000000-0000-4000-8000-000000000002'
const SALE_ITEM_1 = '82000000-0000-4000-8000-000000000001'
const SALE_ITEM_2 = '82000000-0000-4000-8000-000000000002'
const SALE_ITEM_RET = '82000000-0000-4000-8000-000000000003'

const HOLD_A = '83000000-0000-4000-8000-000000000001'
const HOLD_B = '83000000-0000-4000-8000-0000000000b1'

const SERIAL_1 = '61000000-0000-4000-8000-000000000001'
const SERIAL_2 = '61000000-0000-4000-8000-000000000002'
const SERIAL_3 = '61000000-0000-4000-8000-000000000003'

let cartonMappingIdA = ''
let cartonMappingIdB = ''

const COMPANY_SCOPE: BranchScope = { mode: 'company' }

function findSqlIndex(predicate: (entry: RecordedSql) => boolean, fromIndex = 0): number {
  for (let i = fromIndex; i < sqlLog.length; i += 1) {
    if (predicate(sqlLog[i])) return i
  }
  return -1
}

function getErrorCode(error: unknown): string | undefined {
  if (isUomError(error)) return error.code
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code?: unknown }).code
    return typeof code === 'string' ? code : undefined
  }
  return undefined
}

async function withRecordingTenantTx<T>(
  tenantId: string,
  branchScope: string,
  fn: (tx: TenantDb) => Promise<T>,
): Promise<T> {
  const pool = pgliteAsPool(pglite)
  const rawClient = await pool.connect()
  const recordingClient = {
    async query(
      queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
      values?: unknown[],
    ) {
      recordSql(queryOrText, values)
      return rawClient.query(queryOrText, values)
    },
    release() {
      rawClient.release()
    },
  }
  try {
    return await drizzle(recordingClient as unknown as PoolClient, { schema }).transaction(async (tx) => {
      await recordingClient.query('SET LOCAL ROLE app_user')
      await recordingClient.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId])
      await recordingClient.query("SELECT set_config('app.branch_ids', $1, true)", [branchScope])
      return fn(tx as unknown as TenantDb)
    })
  } finally {
    recordingClient.release()
  }
}

async function setStock(
  tenantId: string,
  warehouseId: string,
  itemId: string,
  currentStock: string,
  reservedStock = '0.000',
): Promise<void> {
  await pglite.query(
    'DELETE FROM warehouse_stock WHERE tenant_id = $1 AND warehouse_id = $2 AND item_id = $3',
    [tenantId, warehouseId, itemId],
  )
  await pglite.query(
    `INSERT INTO warehouse_stock (tenant_id, warehouse_id, item_id, current_stock, reserved_stock, min_stock)
     VALUES ($1, $2, $3, $4, $5, '0.000')`,
    [tenantId, warehouseId, itemId, currentStock, reservedStock],
  )
}

async function getStock(tenantId: string, warehouseId: string, itemId: string): Promise<string | null> {
  const result = await pglite.query<{ current_stock: string }>(
    'SELECT current_stock::text AS current_stock FROM warehouse_stock WHERE tenant_id = $1 AND warehouse_id = $2 AND item_id = $3',
    [tenantId, warehouseId, itemId],
  )
  return result.rows[0]?.current_stock ?? null
}

async function getMovements(tenantId: string) {
  const result = await pglite.query<{
    item_id: string
    type: string
    quantity: string
    sale_item_id: string | null
    reference_type: string | null
    reference_id: string | null
    branch_id: string
  }>(
    `SELECT item_id, type::text AS type, quantity::text AS quantity, sale_item_id, reference_type, reference_id, branch_id
     FROM stock_movements
     WHERE tenant_id = $1
     ORDER BY created_at ASC, id ASC`,
    [tenantId],
  )
  return result.rows
}

async function resetMutable(): Promise<void> {
  sqlLog.length = 0
  await pglite.query('DELETE FROM stock_movements WHERE tenant_id IN ($1, $2)', [TENANT_A, TENANT_B])
  await pglite.query('DELETE FROM serial_number_movements WHERE tenant_id IN ($1, $2)', [TENANT_A, TENANT_B])
  await pglite.query('DELETE FROM held_sales WHERE tenant_id IN ($1, $2)', [TENANT_A, TENANT_B])
  await pglite.query('DELETE FROM warehouse_stock WHERE tenant_id IN ($1, $2)', [TENANT_A, TENANT_B])
  await pglite.query('DELETE FROM item_serial_numbers WHERE tenant_id = $1', [TENANT_A])

  await setStock(TENANT_A, WH_A1, ITEM_A, '48.000', '0.000')
  await setStock(TENANT_A, WH_A1, ITEM_B, '20.000', '0.000')
  await setStock(TENANT_A, WH_A1, SERIAL_ITEM, '4.000', '0.000')
  await setStock(TENANT_B, WH_B1, ITEM_B_TENANT, '30.000', '0.000')

  await pglite.query(
    `INSERT INTO item_serial_numbers (id, tenant_id, item_id, warehouse_id, serial_number, status)
     VALUES
       ($1, $4, $5, $6, 'SN-UOM-01', 'available'),
       ($2, $4, $5, $6, 'SN-UOM-02', 'available'),
       ($3, $4, $5, $6, 'SN-UOM-03', 'available')`,
    [SERIAL_1, SERIAL_2, SERIAL_3, TENANT_A, SERIAL_ITEM, WH_A1],
  )
}

async function insertStructuredCartonHold(params: {
  id: string
  tenantId: string
  branchId: string
  warehouseId: string
  holdNumber: string
  itemId: string
  itemUnitId: string
  heldBy: string
}): Promise<void> {
  const cartItems = [
    {
      itemId: params.itemId.toUpperCase(),
      name: 'Fixture W',
      itemUnitId: params.itemUnitId,
      unitCode: 'carton',
      baseUnitCode: 'pcs',
      unitVersion: 1,
      conversionFactor: '24.000000000',
      quantityIncrement: '1.0000',
      quantity: '1.000',
      baseQuantity: '24.000',
      unitPrice: '7.800',
      total: '7.800',
      pricingBaseAmount: null,
    },
  ]
  await pglite.query(
    `INSERT INTO held_sales (id, tenant_id, hold_number, branch_id, warehouse_id, cart_items, subtotal, held_by, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, '7.800', $7, NOW() + interval '1 hour')`,
    [
      params.id,
      params.tenantId,
      params.holdNumber,
      params.branchId,
      params.warehouseId,
      JSON.stringify(cartItems),
      params.heldBy,
    ],
  )
}

/** The status of one serial number, as the column stores it. */
async function getSerialStatus(tenantId: string, serialId: string): Promise<string | null> {
  const result = await pglite.query<{ status: string }>(
    'SELECT status::text AS status FROM item_serial_numbers WHERE tenant_id = $1 AND id = $2',
    [tenantId, serialId],
  )
  return result.rows[0]?.status ?? null
}

/** How many stock rows the stock locations of a company hold for an item. */
async function countStockRows(tenantId: string, itemId: string): Promise<number> {
  const result = await pglite.query<{ count: number }>(
    'SELECT count(*)::int AS count FROM warehouse_stock WHERE tenant_id = $1 AND item_id = $2',
    [tenantId, itemId],
  )
  return result.rows[0].count
}

/**
 * Seeds the item of test 8 and its serial number. The item tracks serial
 * numbers but no stock, so no row of `warehouse_stock` is seeded for it.
 */
async function insertUntrackedSerialFixture(): Promise<void> {
  await pglite.query(
    `INSERT INTO items (id, tenant_id, name, sku, unit, kind, selling_price, cost_price, track_stock, track_serial_numbers, requires_whole_quantity, is_active)
     VALUES ($1, $2, 'Untracked Serial Device', 'UOM-USN', 'pcs', 'product', '40.000', '25.000', false, true, true, true)`,
    [UNTRACKED_SERIAL_ITEM, TENANT_A],
  )
  await pglite.query(
    `INSERT INTO item_serial_numbers (id, tenant_id, item_id, warehouse_id, serial_number, status)
     VALUES ($1, $2, $3, $4, 'SN-UOM-USN-01', 'available')`,
    [SERIAL_UNTRACKED, TENANT_A, UNTRACKED_SERIAL_ITEM, WH_A1],
  )
}

/**
 * Removes what test 8 seeded and wrote, in the order of the foreign keys: the
 * serial movements point at the serial number, and the serial number and the
 * stock rows point at the item.
 */
async function deleteUntrackedSerialFixture(): Promise<void> {
  await pglite.query(
    'DELETE FROM serial_number_movements WHERE tenant_id = $1 AND serial_number_id = $2',
    [TENANT_A, SERIAL_UNTRACKED],
  )
  await pglite.query('DELETE FROM item_serial_numbers WHERE tenant_id = $1 AND id = $2', [TENANT_A, SERIAL_UNTRACKED])
  await pglite.query('DELETE FROM stock_movements WHERE tenant_id = $1 AND item_id = $2', [TENANT_A, UNTRACKED_SERIAL_ITEM])
  await pglite.query('DELETE FROM warehouse_stock WHERE tenant_id = $1 AND item_id = $2', [TENANT_A, UNTRACKED_SERIAL_ITEM])
  await pglite.query('DELETE FROM items WHERE tenant_id = $1 AND id = $2', [TENANT_A, UNTRACKED_SERIAL_ITEM])
}

describe('sale finalisation physical UOM, reservations and lock order (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    process.env.DATABASE_APP_ROLE = 'app_user'
    pglite = await createMigratedPglite()

    await pglite.query(
      `INSERT INTO tenants (id, name, slug, email, currency) VALUES
       ($1, 'UOM Finalise A', 'uom-finalise-a', 'a@uom.test', 'KWD'),
       ($2, 'UOM Finalise B', 'uom-finalise-b', 'b@uom.test', 'KWD')`,
      [TENANT_A, TENANT_B],
    )
    await pglite.query(
      `INSERT INTO activities (id, tenant_id, name, business_type, is_default, is_active) VALUES
       ($1, $3, 'Retail A', 'retail', true, true),
       ($2, $4, 'Retail B', 'retail', true, true)`,
      [ACT_A, ACT_B, TENANT_A, TENANT_B],
    )
    await pglite.query(
      `INSERT INTO branches (id, tenant_id, activity_id, name, code, is_default, is_active) VALUES
       ($1, $4, $6, 'Branch A1', 'BR-A1', true, true),
       ($2, $4, $6, 'Branch A2', 'BR-A2', false, true),
       ($3, $5, $7, 'Branch B1', 'BR-B1', true, true)`,
      [BRANCH_A1, BRANCH_A2, BRANCH_B1, TENANT_A, TENANT_B, ACT_A, ACT_B],
    )
    await pglite.query(
      `INSERT INTO warehouses (id, tenant_id, branch_id, name, code, is_default, is_active) VALUES
       ($1, $3, $5, 'Main A', 'WH-A1', true, true),
       ($2, $4, $6, 'Main B', 'WH-B1', true, true)`,
      [WH_A1, WH_B1, TENANT_A, TENANT_B, BRANCH_A1, BRANCH_B1],
    )
    await pglite.query(
      `INSERT INTO users (id, tenant_id, email, password_hash, full_name, role, access_mode, is_active) VALUES
       ($1, $3, 'a@uom.test', 'h', 'Owner A', 'owner', 'company', true),
       ($2, $4, 'b@uom.test', 'h', 'Owner B', 'owner', 'company', true)`,
      [USER_A, USER_B, TENANT_A, TENANT_B],
    )
    await pglite.query(
      `INSERT INTO items (id, tenant_id, name, sku, unit, selling_price, cost_price, track_stock, track_serial_numbers, requires_whole_quantity, is_active) VALUES
       ($1, $7, 'Carton Item A', 'UOM-A', 'pcs', '0.350', '0.200', true, false, true, true),
       ($2, $7, 'Item B', 'UOM-B', 'pcs', '1.000', '0.500', true, false, false, true),
       ($3, $7, 'Serial Device', 'UOM-SN', 'pcs', '50.000', '30.000', true, true, true, true),
       ($4, $7, 'Untracked Fee', 'UOM-UT', 'pcs', '5.000', '0.000', false, false, false, true),
       ($5, $7, 'Return Only Item', 'UOM-RT', 'pcs', '2.000', '1.000', true, false, false, true),
       ($6, $8, 'Tenant B Item', 'UOM-TB', 'pcs', '0.350', '0.200', true, false, true, true)`,
      [ITEM_A, ITEM_B, SERIAL_ITEM, UNTRACKED_ITEM, RETURN_ITEM, ITEM_B_TENANT, TENANT_A, TENANT_B],
    )

    // Add carton units/mappings (1 carton = 24 pcs) for structured hold tests.
    const cartonUnitA = await pglite.query<{ id: string }>(
      `INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar)
       VALUES ($1, 'carton', 'Carton', 'كرتون') RETURNING id`,
      [TENANT_A],
    )
    const mappingA = await pglite.query<{ id: string }>(
      `INSERT INTO item_units (tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
        is_base, allow_purchase, allow_sale, allow_consumption, is_default_purchase, is_default_sale,
        selling_price, is_active, version)
       VALUES ($1, $2, $3, '24', '1.0000', false, true, true, false, true, false, '7.800', true, 1)
       RETURNING id`,
      [TENANT_A, ITEM_A, cartonUnitA.rows[0].id],
    )
    cartonMappingIdA = mappingA.rows[0].id

    const cartonUnitB = await pglite.query<{ id: string }>(
      `INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar)
       VALUES ($1, 'carton', 'Carton', 'كرتون') RETURNING id`,
      [TENANT_B],
    )
    const mappingB = await pglite.query<{ id: string }>(
      `INSERT INTO item_units (tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
        is_base, allow_purchase, allow_sale, allow_consumption, is_default_purchase, is_default_sale,
        selling_price, is_active, version)
       VALUES ($1, $2, $3, '24', '1.0000', false, true, true, false, true, false, '7.800', true, 1)
       RETURNING id`,
      [TENANT_B, ITEM_B_TENANT, cartonUnitB.rows[0].id],
    )
    cartonMappingIdB = mappingB.rows[0].id

    // Seed real sales and sale_items so stock_movements.sale_item_id FK succeeds.
    await pglite.query(
      `INSERT INTO sales (id, tenant_id, invoice_no, branch_id, warehouse_id, status, is_return, subtotal, total, paid_amount) VALUES
       ($1, $3, 'INV-UOM-0001', $4, $5, 'completed', false, '9.550', '9.550', '9.550'),
       ($2, $3, 'RTN-UOM-0001', $4, $5, 'completed', true, '6.000', '6.000', '6.000')`,
      [SALE_A, RETURN_SALE_A, TENANT_A, BRANCH_A1, WH_A1],
    )
    await pglite.query(
      `INSERT INTO sale_items (id, tenant_id, sale_id, item_id, item_name, quantity, unit_price, total) VALUES
       ($1, $4, $5, $7, 'Carton Item A', '1.000', '7.800', '7.800'),
       ($2, $4, $5, $7, 'Carton Item A', '5.000', '0.350', '1.750'),
       ($3, $4, $6, $8, 'Return Only Item', '-3.000', '2.000', '6.000')`,
      [SALE_ITEM_1, SALE_ITEM_2, SALE_ITEM_RET, TENANT_A, SALE_A, RETURN_SALE_A, ITEM_A, RETURN_ITEM],
    )
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    await pglite?.close()
  })

  beforeEach(async () => {
    await resetMutable()
  })

  // 1. Mixed-unit physical projections & movement source lineage
  it('deducts mixed-unit baseMills and persists distinct sale_item_id lineage on stock_movements', async () => {
    await withRecordingTenantTx(TENANT_A, '*', async (tx) => {
      await finaliseSaleStock({
        tx,
        tenantId: TENANT_A,
        userId: USER_A,
        warehouseId: WH_A1,
        warehouseBranchId: BRANCH_A1,
        referenceType: 'sale',
        referenceId: SALE_A,
        isReturn: false,
        scope: COMPANY_SCOPE,
        lines: [
          {
            itemId: ITEM_A,
            name: 'Carton Item A',
            quantity: 1,
            baseMills: BigInt(24000),
            baseQuantity: '24.000',
            saleItemId: SALE_ITEM_1,
          },
          {
            itemId: ITEM_A,
            name: 'Carton Item A',
            quantity: 5,
            baseMills: BigInt(5000),
            baseQuantity: '5.000',
            saleItemId: SALE_ITEM_2,
          },
        ],
      })
    })

    expect(await getStock(TENANT_A, WH_A1, ITEM_A)).toBe('19.000')
    const movements = await getMovements(TENANT_A)
    expect(movements).toHaveLength(2)
    expect(movements.map((m) => ({
      type: m.type,
      quantity: m.quantity,
      saleItemId: m.sale_item_id,
      branchId: m.branch_id,
    }))).toEqual(expect.arrayContaining([
      { type: 'out', quantity: '24.000', saleItemId: SALE_ITEM_1, branchId: BRANCH_A1 },
      { type: 'out', quantity: '5.000', saleItemId: SALE_ITEM_2, branchId: BRANCH_A1 },
    ]))
  })

  // 2. Grouped physical demand refusal before first write
  it('refuses grouped demand exceeding physical stock before writing any movement', async () => {
    await setStock(TENANT_A, WH_A1, ITEM_A, '28.000', '0.000')

    await expect(
      withRecordingTenantTx(TENANT_A, '*', async (tx) => {
        await finaliseSaleStock({
          tx,
          tenantId: TENANT_A,
          userId: USER_A,
          warehouseId: WH_A1,
          warehouseBranchId: BRANCH_A1,
          referenceType: 'sale',
          referenceId: SALE_A,
          isReturn: false,
          scope: COMPANY_SCOPE,
          lines: [
            {
              itemId: ITEM_A,
              name: 'Carton Item A',
              quantity: 1,
              baseMills: BigInt(24000),
              baseQuantity: '24.000',
              saleItemId: SALE_ITEM_1,
            },
            {
              itemId: ITEM_A,
              name: 'Carton Item A',
              quantity: 5,
              baseMills: BigInt(5000),
              baseQuantity: '5.000',
              saleItemId: SALE_ITEM_2,
            },
          ],
        })
      }),
    ).rejects.toThrow(/INSUFFICIENT_STOCK/)

    expect(sqlLog.some((e) => e.normalized.startsWith('insert into "stock_movements"'))).toBe(false)
    expect(await getMovements(TENANT_A)).toHaveLength(0)
    expect(await getStock(TENANT_A, WH_A1, ITEM_A)).toBe('28.000')
  })

  // 3. Structured active hold reservation math & own-hold exclusion
  it('respects structured carton holds in exact mills and excludes own hold exactly once', async () => {
    await setStock(TENANT_A, WH_A1, ITEM_A, '30.000', '0.000')
    await insertStructuredCartonHold({
      id: HOLD_A,
      tenantId: TENANT_A,
      branchId: BRANCH_A1,
      warehouseId: WH_A1,
      holdNumber: 'HOLD-UOM-01',
      itemId: ITEM_A,
      itemUnitId: cartonMappingIdA,
      heldBy: USER_A,
    })

    const { snapshot, freshHeld } = await withRecordingTenantTx(TENANT_A, '*', async (tx) => ({
      snapshot: await loadSaleStockReservations(tx, { tenantId: TENANT_A, warehouseId: WH_A1 }),
      freshHeld: await loadFreshHeldStockReservationsMills(tx, { tenantId: TENANT_A, warehouseId: WH_A1 }),
    }))

    expect(snapshot.snapshotMills.get(ITEM_A)).toBe(BigInt(24000))
    expect(snapshot.heldSnapshotMills.get(ITEM_A)).toBe(BigInt(24000))
    expect(freshHeld.heldSnapshotMills.get(ITEM_A)).toBe(BigInt(24000))
    expect(freshHeld.heldSnapshot.get(ITEM_A)).toBe(24)

    const effectiveReserved = computeEffectiveReservedMills({
      snapshotMills: snapshot.snapshotMills.get(ITEM_A) ?? BigInt(0),
      heldSnapshotMills: snapshot.heldSnapshotMills.get(ITEM_A) ?? BigInt(0),
      freshHeldMills: freshHeld.heldSnapshotMills.get(ITEM_A) ?? BigInt(0),
    })
    expect(effectiveReserved).toBe(BigInt(24000))

    // 30.000 - 24.000 held = 6.000 available -> 7.000 must fail.
    await expect(
      withRecordingTenantTx(TENANT_A, '*', async (tx) => {
        await finaliseSaleStock({
          tx,
          tenantId: TENANT_A,
          userId: USER_A,
          warehouseId: WH_A1,
          warehouseBranchId: BRANCH_A1,
          referenceType: 'sale',
          referenceId: SALE_A,
          isReturn: false,
          scope: COMPANY_SCOPE,
          reservations: {
            snapshot: snapshot.snapshot,
            heldSnapshot: snapshot.heldSnapshot,
            snapshotMills: snapshot.snapshotMills,
            heldSnapshotMills: snapshot.heldSnapshotMills,
          },
          freshHolds: createFreshHoldCache(),
          lines: [{ itemId: ITEM_A, name: 'Carton Item A', quantity: 7, baseMills: BigInt(7000) }],
        })
      }),
    ).rejects.toThrow(/INSUFFICIENT_STOCK/)
    expect(await getStock(TENANT_A, WH_A1, ITEM_A)).toBe('30.000')
    expect(await getMovements(TENANT_A)).toHaveLength(0)

    // Exactly 6.000 available -> succeeds.
    await withRecordingTenantTx(TENANT_A, '*', async (tx) => {
      await finaliseSaleStock({
        tx,
        tenantId: TENANT_A,
        userId: USER_A,
        warehouseId: WH_A1,
        warehouseBranchId: BRANCH_A1,
        referenceType: 'sale',
        referenceId: SALE_A,
        isReturn: false,
        scope: COMPANY_SCOPE,
        reservations: {
          snapshot: snapshot.snapshot,
          heldSnapshot: snapshot.heldSnapshot,
          snapshotMills: snapshot.snapshotMills,
          heldSnapshotMills: snapshot.heldSnapshotMills,
        },
        freshHolds: createFreshHoldCache(),
        lines: [{ itemId: ITEM_A, name: 'Carton Item A', quantity: 6, baseMills: BigInt(6000) }],
      })
    })
    expect(await getStock(TENANT_A, WH_A1, ITEM_A)).toBe('24.000')

    // Excluding own hold frees its 24.000 exactly once so a 24.000 sale succeeds against 30.000.
    await setStock(TENANT_A, WH_A1, ITEM_A, '30.000', '0.000')
    const ownExcluded = await withRecordingTenantTx(TENANT_A, '*', async (tx) =>
      loadSaleStockReservations(tx, {
        tenantId: TENANT_A,
        warehouseId: WH_A1,
        excludeHeldSaleId: HOLD_A,
      }),
    )
    expect(ownExcluded.heldSnapshotMills.get(ITEM_A) ?? BigInt(0)).toBe(BigInt(0))

    await withRecordingTenantTx(TENANT_A, '*', async (tx) => {
      await finaliseSaleStock({
        tx,
        tenantId: TENANT_A,
        userId: USER_A,
        warehouseId: WH_A1,
        warehouseBranchId: BRANCH_A1,
        referenceType: 'sale',
        referenceId: SALE_A,
        isReturn: false,
        scope: COMPANY_SCOPE,
        reservations: {
          snapshot: ownExcluded.snapshot,
          heldSnapshot: ownExcluded.heldSnapshot,
          snapshotMills: ownExcluded.snapshotMills,
          heldSnapshotMills: ownExcluded.heldSnapshotMills,
          excludeHeldSaleId: HOLD_A,
        },
        freshHolds: createFreshHoldCache(),
        lines: [{ itemId: ITEM_A, name: 'Carton Item A', quantity: 24, baseMills: BigInt(24000) }],
      })
    })
    expect(await getStock(TENANT_A, WH_A1, ITEM_A)).toBe('6.000')
  })

  // 4. Return line, untracked item and invalid saleItemId
  it('adds returned stock with no existing row, skips untracked items, and rejects non-UUID saleItemId', async () => {
    await withRecordingTenantTx(TENANT_A, '*', async (tx) => {
      await finaliseSaleStock({
        tx,
        tenantId: TENANT_A,
        userId: USER_A,
        warehouseId: WH_A1,
        warehouseBranchId: BRANCH_A1,
        referenceType: 'return',
        referenceId: RETURN_SALE_A,
        isReturn: true,
        scope: COMPANY_SCOPE,
        lines: [
          {
            itemId: RETURN_ITEM,
            name: 'Return Only Item',
            quantity: -3,
            baseMills: BigInt(-3000),
            baseQuantity: '-3.000',
            saleItemId: SALE_ITEM_RET,
          },
          {
            itemId: UNTRACKED_ITEM,
            name: 'Untracked Fee',
            quantity: 1,
            baseMills: BigInt(1000),
            trackStock: false,
          },
        ],
      })
    })

    expect(await getStock(TENANT_A, WH_A1, RETURN_ITEM)).toBe('3.000')
    expect(await getStock(TENANT_A, WH_A1, UNTRACKED_ITEM)).toBeNull()
    const movements = await getMovements(TENANT_A)
    expect(movements).toHaveLength(1)
    expect(movements[0]).toMatchObject({
      item_id: RETURN_ITEM,
      type: 'in',
      quantity: '3.000',
      sale_item_id: SALE_ITEM_RET,
      reference_type: 'return',
      reference_id: RETURN_SALE_A,
    })

    let invalidRefError: unknown
    try {
      await withRecordingTenantTx(TENANT_A, '*', async (tx) => {
        await finaliseSaleStock({
          tx,
          tenantId: TENANT_A,
          userId: USER_A,
          warehouseId: WH_A1,
          warehouseBranchId: BRANCH_A1,
          referenceType: 'sale',
          referenceId: SALE_A,
          isReturn: false,
          scope: COMPANY_SCOPE,
          lines: [
            {
              itemId: ITEM_A,
              name: 'Carton Item A',
              quantity: 1,
              baseMills: BigInt(1000),
              saleItemId: 'not-a-uuid',
            },
          ],
        })
      })
    } catch (error) {
      invalidRefError = error
    }
    expect(invalidRefError).toBeDefined()
    expect(
      getErrorCode(invalidRefError) === 'UOM_REFERENCE_INVALID' ||
        (invalidRefError instanceof Error && invalidRefError.message.includes('UOM_REFERENCE_INVALID')),
    ).toBe(true)
  })

  // 5. Serialised physical count, fractional refusal, duplicate serials, reserved_stock rules
  it('validates whole serial counts, rejects duplicates/fractions, and applies reserved_stock only to serial items', async () => {
    // Wrong serial count (1 for 2.000 physical units)
    await expect(
      withRecordingTenantTx(TENANT_A, '*', async (tx) => {
        await finaliseSaleStock({
          tx,
          tenantId: TENANT_A,
          userId: USER_A,
          warehouseId: WH_A1,
          warehouseBranchId: BRANCH_A1,
          referenceType: 'sale',
          referenceId: SALE_A,
          isReturn: false,
          scope: COMPANY_SCOPE,
          lines: [
            {
              itemId: SERIAL_ITEM,
              name: 'Serial Device',
              quantity: 2,
              baseMills: BigInt(2000),
              serialNumberIds: [SERIAL_1],
            },
          ],
        })
      }),
    ).rejects.toThrow(/SERIAL_MISMATCH/)

    // Fractional demand on serialised item
    let fractionalErr: unknown
    try {
      await withRecordingTenantTx(TENANT_A, '*', async (tx) => {
        await finaliseSaleStock({
          tx,
          tenantId: TENANT_A,
          userId: USER_A,
          warehouseId: WH_A1,
          warehouseBranchId: BRANCH_A1,
          referenceType: 'sale',
          referenceId: SALE_A,
          isReturn: false,
          scope: COMPANY_SCOPE,
          lines: [
            {
              itemId: SERIAL_ITEM,
              name: 'Serial Device',
              quantity: 1.5,
              baseMills: BigInt(1500),
              serialNumberIds: [SERIAL_1],
            },
          ],
        })
      })
    } catch (error) {
      fractionalErr = error
    }
    expect(fractionalErr).toBeDefined()
    expect(
      getErrorCode(fractionalErr) === 'UOM_QTY_NOT_DIVISIBLE' ||
        (fractionalErr instanceof Error && fractionalErr.message.includes('UOM_QTY_NOT_DIVISIBLE')),
    ).toBe(true)

    // Duplicate serial across two lines in the same finaliseSaleStock call
    await expect(
      withRecordingTenantTx(TENANT_A, '*', async (tx) => {
        await finaliseSaleStock({
          tx,
          tenantId: TENANT_A,
          userId: USER_A,
          warehouseId: WH_A1,
          warehouseBranchId: BRANCH_A1,
          referenceType: 'sale',
          referenceId: SALE_A,
          isReturn: false,
          scope: COMPANY_SCOPE,
          lines: [
            { itemId: SERIAL_ITEM, name: 'Serial Device', quantity: 1, baseMills: BigInt(1000), serialNumberIds: [SERIAL_1] },
            { itemId: SERIAL_ITEM, name: 'Serial Device', quantity: 1, baseMills: BigInt(1000), serialNumberIds: [SERIAL_1] },
          ],
        })
      }),
    ).rejects.toThrow()

    // Reserved stock: serial item subtracts reserved_stock; non-serial item ignores it (POS rule).
    await setStock(TENANT_A, WH_A1, SERIAL_ITEM, '4.000', '3.000')
    await setStock(TENANT_A, WH_A1, ITEM_B, '4.000', '3.000')
    await expect(
      withRecordingTenantTx(TENANT_A, '*', async (tx) => {
        await finaliseSaleStock({
          tx,
          tenantId: TENANT_A,
          userId: USER_A,
          warehouseId: WH_A1,
          warehouseBranchId: BRANCH_A1,
          referenceType: 'sale',
          referenceId: SALE_A,
          isReturn: false,
          scope: COMPANY_SCOPE,
          lines: [
            {
              itemId: SERIAL_ITEM,
              name: 'Serial Device',
              quantity: 2,
              baseMills: BigInt(2000),
              serialNumberIds: [SERIAL_1, SERIAL_2],
            },
          ],
        })
      }),
    ).rejects.toThrow(/INSUFFICIENT_STOCK/)

    await withRecordingTenantTx(TENANT_A, '*', async (tx) => {
      await finaliseSaleStock({
        tx,
        tenantId: TENANT_A,
        userId: USER_A,
        warehouseId: WH_A1,
        warehouseBranchId: BRANCH_A1,
        referenceType: 'sale',
        referenceId: SALE_A,
        isReturn: false,
        scope: COMPANY_SCOPE,
        lines: [{ itemId: ITEM_B, name: 'Item B', quantity: 2, baseMills: BigInt(2000) }],
      })
    })
    expect(await getStock(TENANT_A, WH_A1, ITEM_B)).toBe('2.000')

    // Valid serial sale marks both serials as sold.
    await setStock(TENANT_A, WH_A1, SERIAL_ITEM, '4.000', '0.000')
    await withRecordingTenantTx(TENANT_A, '*', async (tx) => {
      await finaliseSaleStock({
        tx,
        tenantId: TENANT_A,
        userId: USER_A,
        warehouseId: WH_A1,
        warehouseBranchId: BRANCH_A1,
        referenceType: 'sale',
        referenceId: SALE_A,
        isReturn: false,
        scope: COMPANY_SCOPE,
        lines: [
          {
            itemId: SERIAL_ITEM,
            name: 'Serial Device',
            quantity: 2,
            baseMills: BigInt(2000),
            serialNumberIds: [SERIAL_2, SERIAL_1],
          },
        ],
      })
    })

    const serials = await pglite.query<{ id: string; status: string }>(
      'SELECT id, status::text AS status FROM item_serial_numbers WHERE id = ANY($1::uuid[]) ORDER BY id ASC',
      [[SERIAL_1, SERIAL_2, SERIAL_3]],
    )
    expect(serials.rows).toEqual([
      { id: SERIAL_1, status: 'sold' },
      { id: SERIAL_2, status: 'sold' },
      { id: SERIAL_3, status: 'available' },
    ])
  })

  // 6. Deterministic T029 SQL lock order: 11a -> 11c -> 11d before 12
  it('acquires 11a -> 11c -> 11d locks in ascending order strictly before first stock_movements insert', async () => {
    await withRecordingTenantTx(TENANT_A, '*', async (tx) => {
      const prelock = await prelockSaleStock({
        tx,
        tenantId: TENANT_A,
        warehouseId: WH_A1,
        lines: [
          { itemId: ITEM_B, name: 'Item B', quantity: 1, baseMills: BigInt(1000) },
          { itemId: SERIAL_ITEM, name: 'Serial Device', quantity: 1, baseMills: BigInt(1000), serialNumberIds: [SERIAL_1] },
          { itemId: ITEM_A, name: 'Carton Item A', quantity: 1, baseMills: BigInt(1000) },
        ],
      })
      expect(prelock).toBeDefined()

      await finaliseSaleStock({
        tx,
        tenantId: TENANT_A,
        userId: USER_A,
        warehouseId: WH_A1,
        warehouseBranchId: BRANCH_A1,
        referenceType: 'sale',
        referenceId: SALE_A,
        isReturn: false,
        scope: COMPANY_SCOPE,
        prelock,
        lines: [
          { itemId: ITEM_B, name: 'Item B', quantity: 1, baseMills: BigInt(1000) },
          { itemId: SERIAL_ITEM, name: 'Serial Device', quantity: 1, baseMills: BigInt(1000), serialNumberIds: [SERIAL_1] },
          { itemId: ITEM_A, name: 'Carton Item A', quantity: 1, baseMills: BigInt(1000) },
        ],
      })
    })

    const itemsIdx = findSqlIndex(
      (e) =>
        e.normalized.includes('from "items"') &&
        /\bfor update\b/.test(e.normalized) &&
        /order by\s+(?:"items"\.)?"id"/.test(e.normalized),
    )
    const stockIdx = findSqlIndex(
      (e) =>
        e.normalized.includes('from "warehouse_stock"') &&
        /\bfor update\b/.test(e.normalized) &&
        /order by\s+(?:"warehouse_stock"\.)?"item_id"/.test(e.normalized),
      itemsIdx + 1,
    )
    const serialIdx = findSqlIndex(
      (e) =>
        e.normalized.includes('from "item_serial_numbers"') &&
        /\bfor update\b/.test(e.normalized) &&
        /order by\s+(?:"item_serial_numbers"\.)?"id"/.test(e.normalized),
      stockIdx + 1,
    )
    const firstMovementIdx = findSqlIndex((e) => e.normalized.startsWith('insert into "stock_movements"'))

    expect(itemsIdx).toBeGreaterThanOrEqual(0)
    expect(stockIdx).toBeGreaterThan(itemsIdx)
    expect(serialIdx).toBeGreaterThan(stockIdx)
    expect(firstMovementIdx).toBeGreaterThan(serialIdx)
  })

  // 7. Two-tenant & branch scope isolation
  it('enforces BranchScopeError on out-of-scope warehouse and isolates Tenant B holds from Tenant A', async () => {
    const restrictedScope: BranchScope = { mode: 'scoped', branchIds: [BRANCH_A2] }

    await expect(
      withRecordingTenantTx(TENANT_A, BRANCH_A2, async (tx) => {
        await finaliseSaleStock({
          tx,
          tenantId: TENANT_A,
          userId: USER_A,
          warehouseId: WH_A1,
          warehouseBranchId: BRANCH_A1,
          referenceType: 'sale',
          referenceId: SALE_A,
          isReturn: false,
          scope: restrictedScope,
          lines: [{ itemId: ITEM_A, name: 'Carton Item A', quantity: 1, baseMills: BigInt(1000) }],
        })
      }),
    ).rejects.toBeInstanceOf(BranchScopeError)

    expect(await getMovements(TENANT_A)).toHaveLength(0)
    expect(await getStock(TENANT_A, WH_A1, ITEM_A)).toBe('48.000')

    // Tenant B holds a structured carton on WH_B1; Tenant A must never see it.
    await insertStructuredCartonHold({
      id: HOLD_B,
      tenantId: TENANT_B,
      branchId: BRANCH_B1,
      warehouseId: WH_B1,
      holdNumber: 'HOLD-TB-01',
      itemId: ITEM_B_TENANT,
      itemUnitId: cartonMappingIdB,
      heldBy: USER_B,
    })

    const tenantAReservations = await withRecordingTenantTx(TENANT_A, '*', async (tx) => ({
      all: await loadSaleStockReservations(tx, { tenantId: TENANT_A, warehouseId: WH_A1 }),
      fresh: await loadFreshHeldStockReservationsMills(tx, { tenantId: TENANT_A, warehouseId: WH_A1 }),
    }))
    const tenantBReservations = await withRecordingTenantTx(TENANT_B, '*', async (tx) =>
      loadFreshHeldStockReservationsMills(tx, { tenantId: TENANT_B, warehouseId: WH_B1 }),
    )

    expect(tenantBReservations.heldSnapshotMills.get(ITEM_B_TENANT)).toBe(BigInt(24000))
    expect(tenantAReservations.all.heldSnapshotMills.size).toBe(0)
    expect(tenantAReservations.fresh.heldSnapshotMills.size).toBe(0)
  })

  // 8. Serialised item that tracks no stock and has no stock row
  it('moves the serials of a serialised item that tracks no stock to sold and returned, with no stock lock, stock row or movement', async () => {
    try {
      await insertUntrackedSerialFixture()

      // A. The sale: the serial number is sold. The item (11a) and the serial
      // number (11d) are locked, the stock row (11c) is not, and no stock is
      // written.
      sqlLog.length = 0
      await withRecordingTenantTx(TENANT_A, '*', async (tx) => {
        await finaliseSaleStock({
          tx,
          tenantId: TENANT_A,
          userId: USER_A,
          warehouseId: WH_A1,
          warehouseBranchId: BRANCH_A1,
          referenceType: 'sale',
          referenceId: SALE_A,
          isReturn: false,
          scope: COMPANY_SCOPE,
          lines: [
            {
              itemId: UNTRACKED_SERIAL_ITEM,
              name: 'Untracked Serial Device',
              quantity: 1,
              baseMills: BigInt(1000),
              serialNumberIds: [SERIAL_UNTRACKED],
            },
          ],
        })
      })

      expect(await getSerialStatus(TENANT_A, SERIAL_UNTRACKED)).toBe('sold')
      expect(await countStockRows(TENANT_A, UNTRACKED_SERIAL_ITEM)).toBe(0)
      expect((await getMovements(TENANT_A)).filter((m) => m.item_id === UNTRACKED_SERIAL_ITEM)).toHaveLength(0)

      const itemsLockIdx = findSqlIndex(
        (e) =>
          e.normalized.includes('from "items"') &&
          /\bfor update\b/.test(e.normalized) &&
          /order by\s+(?:"items"\.)?"id"/.test(e.normalized),
      )
      const serialsLockIdx = findSqlIndex(
        (e) =>
          e.normalized.includes('from "item_serial_numbers"') &&
          /\bfor update\b/.test(e.normalized) &&
          /order by\s+(?:"item_serial_numbers"\.)?"id"/.test(e.normalized),
      )
      const stockLockIdx = findSqlIndex(
        (e) => e.normalized.includes('from "warehouse_stock"') && /\bfor update\b/.test(e.normalized),
      )

      expect(itemsLockIdx).toBeGreaterThanOrEqual(0)
      expect(serialsLockIdx).toBeGreaterThan(itemsLockIdx)
      expect(stockLockIdx).toBe(-1)

      // B. The return: the serial number comes back. Still no stock row and
      // no stock movement.
      await withRecordingTenantTx(TENANT_A, '*', async (tx) => {
        await finaliseSaleStock({
          tx,
          tenantId: TENANT_A,
          userId: USER_A,
          warehouseId: WH_A1,
          warehouseBranchId: BRANCH_A1,
          referenceType: 'return',
          referenceId: RETURN_SALE_A,
          isReturn: true,
          scope: COMPANY_SCOPE,
          lines: [
            {
              itemId: UNTRACKED_SERIAL_ITEM,
              name: 'Untracked Serial Device',
              quantity: -1,
              baseMills: BigInt(-1000),
              serialNumberIds: [SERIAL_UNTRACKED],
            },
          ],
        })
      })

      expect(await getSerialStatus(TENANT_A, SERIAL_UNTRACKED)).toBe('returned')
      expect(await countStockRows(TENANT_A, UNTRACKED_SERIAL_ITEM)).toBe(0)
      expect((await getMovements(TENANT_A)).filter((m) => m.item_id === UNTRACKED_SERIAL_ITEM)).toHaveLength(0)
    } finally {
      await deleteUntrackedSerialFixture()
    }
  })
})
