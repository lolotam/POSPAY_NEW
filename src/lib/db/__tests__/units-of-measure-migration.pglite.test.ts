/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { createMigratedPglite, applyJournaledMigration } from '@/lib/db/test-support/replay-migrations'
import {
  ARABIC_BOX_LABEL,
  createUomTenant,
  createLegacyItem,
  setStock,
  tableRows,
  tableCount,
  type LegacyItemInput,
  type UomTenantFixture,
} from '@/lib/uom/test-support/fixtures'
import {
  collectReconciliationBaseline,
  reconcileUnitsOfMeasure,
  type UomReconciliationBaseline,
} from '@/lib/uom/reconciliation'

jest.setTimeout(300000)

const MIGRATION = '0183_units_of_measure'

async function migrate(pg: PGlite): Promise<void> {
  await pg.transaction(async (tx) => {
    await applyJournaledMigration(tx, MIGRATION)
  })
}

interface LegacyWorld {
  pg: PGlite
  a: UomTenantFixture
  b: UomTenantFixture
  items: Record<string, string>
  labels: Record<string, string | null>
  poItemId: string
  soItemId: string
  recipeIngredientMatchedId: string
  recipeIngredientUnresolvedId: string
  wasteMatchedId: string
  wasteUnresolvedId: string
  stockBefore: Array<Record<string, unknown>>
  purchaseTotalBefore: string
  baselineBefore: UomReconciliationBaseline
}

async function seedLegacyWorld(): Promise<LegacyWorld> {
  const pg = await createMigratedPglite({ until: '0182_service_deposits' })
  const a = await createUomTenant(pg, 'uom-legacy-a')
  const b = await createUomTenant(pg, 'uom-legacy-b')
  const items: Record<string, string> = {}
  const input = (name: string, opts: Omit<LegacyItemInput, 'name'>) =>
    createLegacyItem(pg, a.tenantId, { name, ...opts })
  items.blank = await input('Blank Label', { unit: null })
  items.arabicBox = await input('Arabic Box', { unit: ARABIC_BOX_LABEL, sellingPrice: '3.000', costPrice: '2.000' })
  items.kg = await input('Flour', { unit: 'kg', sellingPrice: '2.400', costPrice: '1.200' })
  items.kgUnresolved = await input('Flour 2', { unit: 'kg', costPrice: '1.200' })
  items.serial = await input('Serial Device', { unit: 'pcs', trackSerialNumbers: true, costPrice: '6.000' })
  items.inactive = await input('Inactive Item', { unit: 'قطعة', isActive: false })
  const itemB = await createLegacyItem(pg, b.tenantId, { name: 'Tenant B Box', unit: ARABIC_BOX_LABEL })
  const itemBBlank = await createLegacyItem(pg, b.tenantId, { name: 'Tenant B Blank', unit: '' })

  await setStock(pg, a.tenantId, a.warehouseId, items.arabicBox, '48.000')
  await setStock(pg, a.tenantId, a.warehouseId, items.kg, '10.000')
  await setStock(pg, b.tenantId, b.warehouseId, itemB, '12.000')

  const po = (await pg.query<{ id: string }>(
    `INSERT INTO purchase_orders (tenant_id, order_no, supplier_id, warehouse_id, branch_id, subtotal, total)
     VALUES ($1, 'PO-LEGACY-1', $2, $3, $4, 4.800, 4.800) RETURNING id`,
    [a.tenantId, a.supplierId, a.warehouseId, a.branchId],
  )).rows[0].id
  const poItem = (await pg.query<{ id: string }>(
    `INSERT INTO purchase_order_items (tenant_id, purchase_order_id, item_id, item_name, quantity, received_quantity, unit_price, total)
     VALUES ($1, $2, $3, 'Flour', 10.000, 4.000, 1.200, 4.800) RETURNING id`,
    [a.tenantId, po, items.kg],
  )).rows[0].id
  const receipt = (await pg.query<{ id: string }>(
    `INSERT INTO purchase_receipts (tenant_id, receipt_no, purchase_order_id, receipt_date, supplier_id, warehouse_id)
     VALUES ($1, 'GRN-LEGACY-1', $2, '2026-01-01', $3, $4) RETURNING id`,
    [a.tenantId, po, a.supplierId, a.warehouseId],
  )).rows[0].id
  await pg.query(
    `INSERT INTO purchase_receipt_items (tenant_id, receipt_id, purchase_order_item_id, item_id, item_name,
        quantity_received, quantity_accepted, quantity_rejected)
     VALUES ($1, $2, $3, $4, 'Flour', 4.000, 4.000, 0.000)`,
    [a.tenantId, receipt, poItem, items.kg],
  )
  const so = (await pg.query<{ id: string }>(
    `INSERT INTO sales_orders (tenant_id, order_no, warehouse_id, customer_id, subtotal, total)
     VALUES ($1, 'SO-LEGACY-1', $2, $3, 3.600, 3.600) RETURNING id`,
    [a.tenantId, a.warehouseId, a.customerId],
  )).rows[0].id
  const soItem = (await pg.query<{ id: string }>(
    `INSERT INTO sales_order_items (tenant_id, sales_order_id, item_id, item_name, quantity, fulfilled_quantity, unit_price, total)
     VALUES ($1, $2, $3, 'Flour', 5.000, 3.000, 1.200, 3.600) RETURNING id`,
    [a.tenantId, so, items.kg],
  )).rows[0].id
  await pg.query(
    `INSERT INTO stock_movements (tenant_id, branch_id, warehouse_id, item_id, type, quantity)
     VALUES ($1, $2, $3, $4, 'in', 4.000)`,
    [a.tenantId, a.branchId, a.warehouseId, items.kg],
  )
  const recipe = (await pg.query<{ id: string }>(
    `INSERT INTO recipes (tenant_id, name, item_id) VALUES ($1, 'Flour Recipe', $2) RETURNING id`,
    [a.tenantId, items.kg],
  )).rows[0].id
  const ri1 = (await pg.query<{ id: string }>(
    `INSERT INTO recipe_ingredients (tenant_id, recipe_id, ingredient_item_id, quantity, unit)
     VALUES ($1, $2, $3, 2.5000, 'kg') RETURNING id`,
    [a.tenantId, recipe, items.kg],
  )).rows[0].id
  const ri2 = (await pg.query<{ id: string }>(
    `INSERT INTO recipe_ingredients (tenant_id, recipe_id, ingredient_item_id, quantity, unit)
     VALUES ($1, $2, $3, 2.5000, 'g') RETURNING id`,
    [a.tenantId, recipe, items.kgUnresolved],
  )).rows[0].id
  const w1 = (await pg.query<{ id: string }>(
    `INSERT INTO waste_log (tenant_id, item_id, quantity, unit, reason)
     VALUES ($1, $2, 1.2500, 'kg', 'spoilage') RETURNING id`,
    [a.tenantId, items.kg],
  )).rows[0].id
  const w2 = (await pg.query<{ id: string }>(
    `INSERT INTO waste_log (tenant_id, item_id, quantity, unit, reason)
     VALUES ($1, $2, 0.5000, 'litre', 'spill') RETURNING id`,
    [a.tenantId, items.kgUnresolved],
  )).rows[0].id
  await pg.query(
    `INSERT INTO waste_log (tenant_id, item_id, quantity, unit, reason)
     VALUES ($1, $2, 1.0000, 'علبة', 'damaged')`,
    [b.tenantId, itemB],
  )
  const stockBefore = await tableRows(pg, 'warehouse_stock', a.tenantId)
  await pg.query(
    `INSERT INTO purchases (tenant_id, purchase_no, purchase_order_id, supplier_id, warehouse_id, branch_id,
        subtotal, total, created_by)
     VALUES ($1, 'PUR-LEGACY-1', $2, $3, $4, $5, 4.800, 4.800, $6)`,
    [a.tenantId, po, a.supplierId, a.warehouseId, a.branchId, a.userId],
  )
  await pg.query(
    `INSERT INTO sales (tenant_id, invoice_no, branch_id, subtotal, total, paid_amount, status, created_by)
     VALUES ($1, 'INV-LEGACY-M1', $2, 1.750, 1.750, 1.750, 'completed', $3)`,
    [a.tenantId, a.branchId, a.userId],
  )
  await pg.query("UPDATE suppliers SET balance = '4.800' WHERE tenant_id = $1 AND id = $2", [a.tenantId, a.supplierId])
  await pg.query("UPDATE customers SET balance = '3.600' WHERE tenant_id = $1 AND id = $2", [a.tenantId, a.customerId])
  const purchase = await pg.query<{ total: string }>('SELECT total::text AS total FROM purchases WHERE tenant_id = $1', [a.tenantId])
  const labels: Record<string, string | null> = {}
  for (const [key, id] of Object.entries(items)) {
    const row = (await pg.query<{ unit: string | null }>('SELECT unit FROM items WHERE id = $1', [id])).rows[0]
    labels[key] = row.unit
  }
  void itemBBlank
  void purchase
  // Captured before migration 0183: item_units does not exist yet.
  await pg.query('UPDATE tenant_usage SET storage_bytes = calculate_tenant_storage_bytes($1) + 17 WHERE tenant_id = $1', [a.tenantId])
  const baselineBefore = await collectReconciliationBaseline(pg, a.tenantId)
  return {
    pg, a, b, items, labels, poItemId: poItem, soItemId: soItem,
    recipeIngredientMatchedId: ri1, recipeIngredientUnresolvedId: ri2,
    wasteMatchedId: w1, wasteUnresolvedId: w2, stockBefore,
    purchaseTotalBefore: '4.800',
    baselineBefore,
  }
}

describe('unit migration backfill and reconciliation (US8)', () => {
  let world: LegacyWorld
  let raw: Array<Record<string, unknown>>
  let mappingIdsBeforeRepeat: string[]
  let unitIdsBeforeRepeat: string[]

  beforeAll(async () => {
    world = await seedLegacyWorld()
    await migrate(world.pg)
    const { pg, a } = world
    raw = await pg.query<Record<string, unknown>>(
      `SELECT i.id, i.unit, m.id AS mapping_id, m.is_base, m.is_active AS mapping_active,
              m.conversion_factor::text AS factor, m.quantity_increment::text AS increment,
              m.allow_purchase, m.allow_sale, m.allow_consumption,
              u.code AS unit_code, u.name_en, u.name_ar, u.is_active AS unit_active
       FROM items i
       LEFT JOIN item_units m ON m.tenant_id = i.tenant_id AND m.item_id = i.id
       LEFT JOIN units_of_measure u ON u.tenant_id = m.tenant_id AND u.id = m.unit_id
       WHERE i.tenant_id = $1 ORDER BY i.id`,
      [a.tenantId],
    ).then((result) => result.rows)
    const units = await pg.query<{ id: string }>(
      'SELECT id FROM units_of_measure WHERE tenant_id = $1 ORDER BY id', [a.tenantId],
    )
    unitIdsBeforeRepeat = units.rows.map((row) => row.id)
    mappingIdsBeforeRepeat = (await pg.query<{ id: string }>(
      'SELECT id FROM item_units WHERE tenant_id = $1 ORDER BY id', [a.tenantId],
    )).rows.map((row) => row.id)
  }, 240000)

  afterAll(async () => {
    if (world?.pg) await world.pg.close()
  })

  it('backfills one active factor-one base per item for active and inactive items, preserving labels per tenant', async () => {
    expect(raw).toHaveLength(6)
    for (const row of raw) {
      expect(row.is_base).toBe(true)
      expect(row.mapping_active).toBe(true)
      expect(row.unit_active).toBe(true)
      expect(Number(row.factor)).toBe(1)
      expect(row.allow_purchase).toBe(true)
      expect(row.allow_sale).toBe(true)
      expect(row.allow_consumption).toBe(true)
    }
    const byItem = new Map(raw.map((row) => [row.id as string, row]))
    expect(byItem.get(world.items.blank)?.unit).toBe('pcs')
    expect(byItem.get(world.items.blank)?.increment).toBe('0.0010')
    expect(byItem.get(world.items.arabicBox)?.unit).toBe(ARABIC_BOX_LABEL)
    expect(byItem.get(world.items.arabicBox)?.unit_code).toBe('box')
    expect(byItem.get(world.items.arabicBox)?.name_en).toBe('Box')
    expect(byItem.get(world.items.arabicBox)?.name_ar).toBe(ARABIC_BOX_LABEL)
    expect(byItem.get(world.items.kg)?.unit_code).toBe('kg')
    expect(byItem.get(world.items.kg)?.name_en).toBe('Kilogram')
    expect(byItem.get(world.items.kg)?.name_ar).toBe('كيلوغرام')
    expect(byItem.get(world.items.serial)?.increment).toBe('1.0000')
    expect(byItem.get(world.items.inactive)?.unit).toBe(world.labels.inactive)
    const bUnits = await tableRows(world.pg, 'units_of_measure', world.b.tenantId)
    expect(bUnits.length).toBeGreaterThan(0)
    expect(bUnits.every((row) => row.tenant_id === world.b.tenantId)).toBe(true)
    const bItems = await world.pg.query<{ unit: string }>(
      'SELECT unit FROM items WHERE tenant_id = $1 ORDER BY name', [world.b.tenantId],
    )
    expect(bItems.rows.map((row) => row.unit)).toEqual(['pcs', ARABIC_BOX_LABEL])
    expect((await tableCount(world.pg, 'item_units', world.b.tenantId))).toBe(2)
  })

  it('initialises legacy counters and only links provable consumption relationships', async () => {
    const poRow = (await world.pg.query<{ received_quantity: string; received_base_quantity: string }>(
      'SELECT received_quantity::text AS received_quantity, received_base_quantity::text AS received_base_quantity FROM purchase_order_items WHERE id = $1',
      [world.poItemId],
    )).rows[0]
    expect(poRow).toEqual({ received_quantity: '4.000', received_base_quantity: '4.000' })
    const soRow = (await world.pg.query<{ fulfilled_quantity: string; fulfilled_base_quantity: string }>(
      'SELECT fulfilled_quantity::text AS fulfilled_quantity, fulfilled_base_quantity::text AS fulfilled_base_quantity FROM sales_order_items WHERE id = $1',
      [world.soItemId],
    )).rows[0]
    expect(soRow).toEqual({ fulfilled_quantity: '3.000', fulfilled_base_quantity: '3.000' })
    const matched = (await world.pg.query<{ item_unit_id: string | null; conversion_factor: string | null; base_quantity: string | null; base_unit_code: string | null; unit_version: number | null; quantity_increment: string | null }>(
      `SELECT item_unit_id, conversion_factor::text AS conversion_factor, base_quantity::text AS base_quantity,
              base_unit_code, unit_version, quantity_increment::text AS quantity_increment
       FROM recipe_ingredients WHERE id = $1`,
      [world.recipeIngredientMatchedId],
    )).rows[0]
    expect(matched).toMatchObject({
      conversion_factor: '1.000000000', base_quantity: '2.5000000000000', base_unit_code: 'kg',
      unit_version: 1, quantity_increment: '0.0010',
    })
    expect(matched.item_unit_id).toBeTruthy()
    const unresolved = (await world.pg.query<{ item_unit_id: string | null; base_quantity: string | null }>(
      'SELECT item_unit_id, base_quantity::text AS base_quantity FROM recipe_ingredients WHERE id = $1',
      [world.recipeIngredientUnresolvedId],
    )).rows[0]
    expect(unresolved).toEqual({ item_unit_id: null, base_quantity: null })
    const wasteMatched = (await world.pg.query<{ item_unit_id: string | null; base_quantity: string | null }>(
      'SELECT item_unit_id, base_quantity::text AS base_quantity FROM waste_log WHERE id = $1',
      [world.wasteMatchedId],
    )).rows[0]
    expect(wasteMatched.item_unit_id).toBeTruthy()
    expect(wasteMatched.base_quantity).toBe('1.2500000000000')
    const wasteUnresolved = (await world.pg.query<{ item_unit_id: string | null }>(
      'SELECT item_unit_id FROM waste_log WHERE id = $1', [world.wasteUnresolvedId],
    )).rows[0]
    expect(wasteUnresolved.item_unit_id).toBeNull()
  })

  it('proves first-migration preservation against a baseline captured before 0183', async () => {
    expect(world.baselineBefore.mappingsCaptured).toBe(false)
    expect(world.baselineBefore.mappings).toEqual([])
    expect(world.baselineBefore.purchases).toHaveLength(1)
    const report = await reconcileUnitsOfMeasure(world.pg, world.a.tenantId, world.baselineBefore)
    expect(report.differences).toEqual([])
    const expected = BigInt(mappingIdsBeforeRepeat.length + unitIdsBeforeRepeat.length) * BigInt(300)
    expect(report.storage).toMatchObject({
      recordedDeltaBytes: String(expected - BigInt(17)), driftCorrectionBytes: '-17', expectedDeltaBytes: String(expected),
    })
    expect(report.differences.some((finding) => finding.kind === 'mapping_added')).toBe(false)
    expect(report.mappingCount).toBe(mappingIdsBeforeRepeat.length)
    expect(report.totalSales).toBe('1.750')
    expect(report.totalPurchases).toBe('4.800')
    expect(report.totalSupplierBalances).toBe('4.800')
    expect(report.totalCustomerBalances).toBe('3.600')
  })

  it('leaves stock, labels, prices and movement quantities numerically unchanged', async () => {
    const stockAfter = await tableRows(world.pg, 'warehouse_stock', world.a.tenantId)
    expect(stockAfter).toEqual(world.stockBefore)
    const price = (await world.pg.query<{ selling_price: string; cost_price: string; unit: string }>(
      'SELECT selling_price::text AS selling_price, cost_price::text AS cost_price, unit FROM items WHERE id = $1',
      [world.items.arabicBox],
    )).rows[0]
    expect(price).toEqual({ selling_price: '3.000', cost_price: '2.000', unit: ARABIC_BOX_LABEL })
    expect((await tableCount(world.pg, 'stock_movements', world.a.tenantId))).toBe(1)
    const total = (await world.pg.query<{ total: string }>(
      "SELECT total::text AS total FROM purchase_orders WHERE tenant_id = $1 AND order_no = 'PO-LEGACY-1'",
      [world.a.tenantId],
    )).rows[0].total
    expect(total).toBe(world.purchaseTotalBefore)
  })

  it('reconciles storage exactly for both tenants and tracks insert and delete triggers by 300 bytes', async () => {
    for (const tenant of [world.a, world.b]) {
      const row = (await world.pg.query<{ recorded: string; recalculated: string }>(
        `SELECT COALESCE((SELECT storage_bytes::text FROM tenant_usage WHERE tenant_id = $1), '0') AS recorded,
                calculate_tenant_storage_bytes($1)::text AS recalculated`,
        [tenant.tenantId],
      )).rows[0]
      expect(row.recorded).toBe(row.recalculated)
    }
    const before = Number((await world.pg.query<{ storage_bytes: string }>(
      'SELECT storage_bytes::text AS storage_bytes FROM tenant_usage WHERE tenant_id = $1', [world.a.tenantId],
    )).rows[0].storage_bytes)
    await world.pg.transaction(async (tx) => {
      const unit = (await tx.query<{ id: string }>(
        `INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar)
         VALUES ($1, 'tray', 'Tray', 'صينية') RETURNING id`, [world.a.tenantId],
      )).rows[0]
      const afterInsert = Number((await tx.query<{ storage_bytes: string }>(
        'SELECT storage_bytes::text AS storage_bytes FROM tenant_usage WHERE tenant_id = $1', [world.a.tenantId],
      )).rows[0].storage_bytes)
      expect(afterInsert - before).toBe(300)
      await tx.query('DELETE FROM units_of_measure WHERE tenant_id = $1 AND id = $2', [world.a.tenantId, unit.id])
    })
    const afterDelete = Number((await world.pg.query<{ storage_bytes: string }>(
      'SELECT storage_bytes::text AS storage_bytes FROM tenant_usage WHERE tenant_id = $1', [world.a.tenantId],
    )).rows[0].storage_bytes)
    expect(afterDelete).toBe(before)
  })

  it('repeat execution returns existing identifiers, adds no mappings or movements and keeps reconciliation clean', async () => {
    const baseline = await collectReconciliationBaseline(world.pg, world.a.tenantId)
    await migrate(world.pg)
    const unitsAfter = await world.pg.query<{ id: string }>(
      'SELECT id FROM units_of_measure WHERE tenant_id = $1 ORDER BY id', [world.a.tenantId],
    )
    const mappingsAfter = await world.pg.query<{ id: string }>(
      'SELECT id FROM item_units WHERE tenant_id = $1 ORDER BY id', [world.a.tenantId],
    )
    expect(unitsAfter.rows.map((row) => row.id)).toEqual(unitIdsBeforeRepeat)
    expect(mappingsAfter.rows.map((row) => row.id)).toEqual(mappingIdsBeforeRepeat)
    expect(await tableCount(world.pg, 'stock_movements', world.a.tenantId)).toBe(1)
    const report = await reconcileUnitsOfMeasure(world.pg, world.a.tenantId, baseline)
    expect(report.differences).toEqual([])
    expect(report.storage).toMatchObject({ recordedDeltaBytes: '0', expectedDeltaBytes: '0', driftCorrectionBytes: '0' })
    const inconsistent = await reconcileUnitsOfMeasure(world.pg, world.a.tenantId, { ...baseline, uomRows: '0' })
    expect(inconsistent.storage.differs).toBe(false)
    expect(inconsistent.differences.map(row => row.kind)).toContain('storage_delta_mismatch')
    expect(report.itemCount).toBe(6)
    expect(report.itemsWithSingleActiveBase).toBe(6)
    expect(report.missingBaseMappings).toBe(0)
    expect(report.duplicateBaseMappings).toBe(0)
    expect(report.invalidBaseFactors).toBe(0)
    expect(report.blankLegacyLabels).toBe(0)
    expect(report.mappingCount).toBe(mappingIdsBeforeRepeat.length)
    expect(report.unresolvedConsumption.map((record) => record.id)).toEqual(
      expect.arrayContaining([world.recipeIngredientUnresolvedId, world.wasteUnresolvedId]),
    )
    expect(report.unresolvedConsumption.every((record) => record.tenantId === world.a.tenantId)).toBe(true)
    expect(report.storage.differs).toBe(false)
    expect(report.storage.recalculatedBytes).toBe(report.storage.recordedBytes)
    expect(report.storage.newTableRows).toBe(mappingIdsBeforeRepeat.length + unitIdsBeforeRepeat.length)
    expect(report.storage.expectedNewTableBytes).toBe(String(report.storage.newTableRows * 300))
    expect(report.currentStock.every((row) => row.itemId && row.warehouseId)).toBe(true)
    expect(report.inconsistentSourceLinks).toEqual([])
  })

  it('reports only tenant-scoped reconciliation rows for the second tenant', async () => {
    const baseline = await collectReconciliationBaseline(world.pg, world.b.tenantId)
    const report = await reconcileUnitsOfMeasure(world.pg, world.b.tenantId, baseline)
    expect(report.differences).toEqual([])
    expect(report.itemCount).toBe(2)
    expect(report.itemsWithSingleActiveBase).toBe(2)
    expect(report.unresolvedConsumption).toEqual([])
    expect(report.currentStock).toHaveLength(1)
    expect(report.storage.differs).toBe(false)
    expect(report.mappingCount).toBe(2)
  })
})

describe('migration ownership preflight (UOM_PREFLIGHT_FAILED)', () => {
  let pg: PGlite
  let a: UomTenantFixture
  let b: UomTenantFixture
  let itemA: string
  let itemB: string
  let po1: string
  let po2: string
  let line1: string
  let receipt1: string
  let receiptForPo2: string

  beforeAll(async () => {
    pg = await createMigratedPglite({ until: '0182_service_deposits' })
    a = await createUomTenant(pg, 'uom-preflight-a')
    b = await createUomTenant(pg, 'uom-preflight-b')
    itemA = await createLegacyItem(pg, a.tenantId, { name: 'A Item' })
    itemB = await createLegacyItem(pg, b.tenantId, { name: 'B Item' })
    const makePo = async (tenantId: string, supplierId: string, warehouseId: string, branchId: string, itemId: string, no: string) => {
      const header = (await pg.query<{ id: string }>(
        `INSERT INTO purchase_orders (tenant_id, order_no, supplier_id, warehouse_id, branch_id) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [tenantId, no, supplierId, warehouseId, branchId],
      )).rows[0].id
      const line = (await pg.query<{ id: string }>(
        `INSERT INTO purchase_order_items (tenant_id, purchase_order_id, item_id, item_name, quantity, unit_price, total)
         VALUES ($1, $2, $3, 'Line', 10.000, 1.000, 10.000) RETURNING id`,
        [tenantId, header, itemId],
      )).rows[0].id
      return { header, line }
    }
    const first = await makePo(a.tenantId, a.supplierId, a.warehouseId, a.branchId, itemA, 'PO-PF-1')
    po1 = first.header
    line1 = first.line
    const second = await makePo(a.tenantId, a.supplierId, a.warehouseId, a.branchId, itemA, 'PO-PF-2')
    po2 = second.header
    receipt1 = (await pg.query<{ id: string }>(
      `INSERT INTO purchase_receipts (tenant_id, receipt_no, purchase_order_id, receipt_date, supplier_id, warehouse_id)
       VALUES ($1, 'GRN-PF-1', $2, '2026-01-01', $3, $4) RETURNING id`,
      [a.tenantId, po1, a.supplierId, a.warehouseId],
    )).rows[0].id
    receiptForPo2 = (await pg.query<{ id: string }>(
      `INSERT INTO purchase_receipts (tenant_id, receipt_no, purchase_order_id, receipt_date, supplier_id, warehouse_id)
       VALUES ($1, 'GRN-PF-2', $2, '2026-01-01', $3, $4) RETURNING id`,
      [a.tenantId, po2, a.supplierId, a.warehouseId],
    )).rows[0].id
    const bPo = await makePo(b.tenantId, b.supplierId, b.warehouseId, b.branchId, itemB, 'PO-PF-B')
    const bReceipt = (await pg.query<{ id: string }>(
      `INSERT INTO purchase_receipts (tenant_id, receipt_no, purchase_order_id, receipt_date, supplier_id, warehouse_id)
       VALUES ($1, 'GRN-PF-B', $2, '2026-01-01', $3, $4) RETURNING id`,
      [b.tenantId, bPo.header, b.supplierId, b.warehouseId],
    )).rows[0].id
    await pg.query(
      `INSERT INTO purchase_receipt_items (tenant_id, receipt_id, purchase_order_item_id, item_id, item_name, quantity_received, quantity_accepted)
       VALUES ($1, $2, $3, $4, 'Line', 1.000, 1.000)`,
      [b.tenantId, bReceipt, bPo.line, itemB],
    )
    // Populated valid and unlinked links in tenant A must remain accepted.
    await pg.query(
      `INSERT INTO purchase_receipt_items (tenant_id, receipt_id, purchase_order_item_id, item_id, item_name, quantity_received, quantity_accepted)
       VALUES ($1, $2, $3, $4, 'Line', 1.000, 1.000)`,
      [a.tenantId, receipt1, line1, itemA],
    )
    await pg.query(
      `INSERT INTO purchase_receipt_items (tenant_id, receipt_id, purchase_order_item_id, item_id, item_name, quantity_received, quantity_accepted)
       VALUES ($1, $2, NULL, $3, 'Unlinked', 1.000, 1.000)`,
      [a.tenantId, receipt1, itemA],
    )
  }, 240000)

  afterAll(async () => {
    if (pg) await pg.close()
  })

  async function expectPreflightFailure(
    seed: (tx: { query: (text: string, params?: unknown[]) => Promise<unknown>; exec: (sql: string) => Promise<unknown> }) => Promise<string>,
    expected: { reason: string; ids?: string[] },
  ): Promise<string> {
    const beforeItems = await pg.query<{ count: string }>('SELECT count(*)::text AS count FROM items')
    let message = ''
    let seededId = ''
    try {
      await pg.transaction(async (tx) => {
        await tx.exec('ALTER TABLE purchase_receipt_items DISABLE TRIGGER ALL')
        seededId = await seed(tx)
        await applyJournaledMigration(tx, MIGRATION)
      })
      message = 'expected the migration preflight to fail'
    } catch (error) {
      message = error instanceof Error ? error.message : String(error)
    }
    expect(message).not.toBe('expected the migration preflight to fail')
    expect(message).toContain('UOM_PREFLIGHT_FAILED')
    expect(message).toContain('tenant_id=' + a.tenantId)
    expect(message).toContain('reason=' + expected.reason)
    const expectedIds = expected.ids ?? (seededId ? [seededId] : [])
    expect(expectedIds.length).toBeGreaterThan(0)
    for (const id of expectedIds) expect(message).toContain(id)
    expect(message).not.toContain(b.tenantId)
    const after = await pg.query<{ count: string }>('SELECT count(*)::text AS count FROM items')
    expect(after.rows[0].count).toBe(beforeItems.rows[0].count)
    const table = await pg.query<{ name: string | null }>("SELECT to_regclass('public.units_of_measure')::text AS name")
    expect(table.rows[0].name).toBeNull()
    return seededId
  }

  const insertReceiptItem = async (
    tx: { query: (text: string, params?: unknown[]) => Promise<unknown> },
    values: { receiptId: string; poItemId: string | null; itemId: string | null; tenantId?: string },
  ): Promise<string> => {
    const result = await tx.query(
      `INSERT INTO purchase_receipt_items (tenant_id, receipt_id, purchase_order_item_id, item_id, item_name, quantity_received, quantity_accepted)
       VALUES ($1, $2, $3, $4, 'Corrupt', 1.000, 1.000) RETURNING id`,
      [values.tenantId ?? a.tenantId, values.receiptId, values.poItemId, values.itemId],
    ) as { rows: Array<{ id: string }> }
    return result.rows[0].id
  }

  it('reports an orphan receipt link with tenant-scoped identifiers and rolls back', async () => {
    let insertedId = ''
    await expectPreflightFailure(async (tx) => {
      insertedId = await insertReceiptItem(tx, { receiptId: receipt1, poItemId: crypto.randomUUID(), itemId: itemA })
      return insertedId
    }, { reason: 'missing_or_foreign_purchase_order_item' })
  })

  it('reports a foreign-tenant purchase-order line without disclosing foreign row details', async () => {
    const foreignLine = (await pg.query<{ id: string }>(
      'SELECT id FROM purchase_order_items WHERE tenant_id = $1 LIMIT 1', [b.tenantId],
    )).rows[0].id
    await expectPreflightFailure(async (tx) => {
      return insertReceiptItem(tx, { receiptId: receipt1, poItemId: foreignLine, itemId: itemA })
    }, { reason: 'missing_or_foreign_purchase_order_item' })
  })

  it('reports a receipt linked to a line of another purchase order', async () => {
    await expectPreflightFailure(async (tx) => {
      return insertReceiptItem(tx, { receiptId: receiptForPo2, poItemId: line1, itemId: itemA })
    }, { reason: 'receipt_purchase_order_mismatch' })
  })

  it('reports a receipt line whose item differs from its purchase-order line', async () => {
    const otherItem = await createLegacyItem(pg, a.tenantId, { name: 'Other Item' })
    await expectPreflightFailure(async (tx) => {
      return insertReceiptItem(tx, { receiptId: receipt1, poItemId: line1, itemId: otherItem })
    }, { reason: 'item_mismatch' })
  })

  it('reports a receipt line whose item belongs to another tenant', async () => {
    await expectPreflightFailure(async (tx) => {
      return insertReceiptItem(tx, { receiptId: receipt1, poItemId: line1, itemId: itemB })
    }, { reason: 'item_tenant_mismatch' })
  })
})

describe('migration reviewer regressions: legacy duplicates, labels, counters, recipes and deferred timing', () => {
  let pg: PGlite
  let a: UomTenantFixture
  let itemDupBarcode: string
  let itemDupCross: string
  let itemDupPlu1: string
  let itemDupPlu2: string
  let itemBox: string
  let itemSind: string
  let itemAlba: string
  let recipeItem: string
  let recipePcsItem: string
  let recipeId: string
  let recipeIngredientId: string
  let recipeUnresolvedId: string
  let recipeItemChangeId: string
  let poId: string
  let baseRecipeMappingId: string

  beforeAll(async () => {
    pg = await createMigratedPglite({ until: '0182_service_deposits' })
    a = await createUomTenant(pg, 'uom-legacy-regressions')
    itemDupBarcode = await createLegacyItem(pg, a.tenantId, {
      name: 'Legacy Barcode Owner', unit: null, barcode: 'LEG-DUP-1', pluCode: 'PLU-A',
    })
    itemDupCross = await createLegacyItem(pg, a.tenantId, {
      name: 'Legacy Cross Owner', unit: '', barcode: 'LEG-OTHER-2', pluCode: 'LEG-DUP-1',
    })
    itemDupPlu1 = await createLegacyItem(pg, a.tenantId, {
      name: 'Legacy PLU One', unit: '   ', pluCode: 'LEG-PLU-9',
    })
    itemDupPlu2 = await createLegacyItem(pg, a.tenantId, {
      name: 'Legacy PLU Two', unit: null, pluCode: 'LEG-PLU-9',
    })
    itemBox = await createLegacyItem(pg, a.tenantId, { name: 'English Box', unit: 'box' })
    itemSind = await createLegacyItem(pg, a.tenantId, { name: 'Arabic Box', unit: 'صندوق' })
    itemAlba = await createLegacyItem(pg, a.tenantId, { name: 'Arabic Tin', unit: ARABIC_BOX_LABEL })
    recipeItem = await createLegacyItem(pg, a.tenantId, { name: 'Recipe Kg', unit: 'kg' })
    recipePcsItem = await createLegacyItem(pg, a.tenantId, { name: 'Recipe Pcs', unit: 'pcs' })
    recipeId = (await pg.query<{ id: string }>(
      "INSERT INTO recipes (tenant_id, name, item_id) VALUES ($1, 'Migration Recipe', $2) RETURNING id",
      [a.tenantId, recipeItem],
    )).rows[0].id
    recipeIngredientId = (await pg.query<{ id: string }>(
      `INSERT INTO recipe_ingredients (tenant_id, recipe_id, ingredient_item_id, quantity, unit)
       VALUES ($1, $2, $3, 2.5000, 'kg') RETURNING id`,
      [a.tenantId, recipeId, recipeItem],
    )).rows[0].id
    recipeUnresolvedId = (await pg.query<{ id: string }>(
      `INSERT INTO recipe_ingredients (tenant_id, recipe_id, ingredient_item_id, quantity, unit)
       VALUES ($1, $2, $3, 1.0000, 'litre') RETURNING id`,
      [a.tenantId, recipeId, recipeItem],
    )).rows[0].id
    recipeItemChangeId = (await pg.query<{ id: string }>(
      `INSERT INTO recipe_ingredients (tenant_id, recipe_id, ingredient_item_id, quantity, unit)
       VALUES ($1, $2, $3, 1.0000, 'kg') RETURNING id`,
      [a.tenantId, recipeId, recipeItem],
    )).rows[0].id
    await migrate(pg)
    await pg.query(`CREATE TABLE uom_deferred_probe (
      id serial PRIMARY KEY,
      probe integer,
      CONSTRAINT uom_deferred_probe_uq UNIQUE (probe) DEFERRABLE INITIALLY IMMEDIATE
    )`)
    await pg.query('INSERT INTO uom_deferred_probe (probe) VALUES (1)')
    poId = (await pg.query<{ id: string }>(
      `INSERT INTO purchase_orders (tenant_id, order_no, supplier_id, warehouse_id, branch_id)
       VALUES ($1, 'PO-REG-1', $2, $3, $4) RETURNING id`,
      [a.tenantId, a.supplierId, a.warehouseId, a.branchId],
    )).rows[0].id
    baseRecipeMappingId = (await pg.query<{ id: string }>(
      `SELECT id FROM item_units WHERE tenant_id = $1 AND item_id = $2 AND is_base`,
      [a.tenantId, recipeItem],
    )).rows[0].id
  }, 240000)

  afterAll(async () => {
    if (pg) await pg.close()
  })

  it('migrates legacy duplicate barcodes and PLUs and only rejects new or changed identifier claims', async () => {
    expect(await tableCount(pg, 'item_units', a.tenantId)).toBeGreaterThanOrEqual(9)
    // Unrelated updates on legacy ambiguous rows must still succeed after migration.
    await pg.query('UPDATE items SET cost_price = cost_price + 0.100 WHERE id = $1', [itemDupBarcode])
    await pg.query('UPDATE items SET cost_price = cost_price + 0.100 WHERE id = $1', [itemDupCross])
    await pg.query('UPDATE items SET cost_price = cost_price + 0.100 WHERE id = $1', [itemDupPlu1])
    await pg.query('UPDATE items SET cost_price = cost_price + 0.100 WHERE id = $1', [itemDupPlu2])

    await pg.query("UPDATE items SET plu_code = 'PLU-NEW' WHERE id = $1", [itemDupCross])
    await expect(pg.query("UPDATE items SET plu_code = 'LEG-DUP-1' WHERE id = $1", [itemDupCross]))
      .rejects.toMatchObject({ code: '23505', message: expect.stringContaining('UOM_BARCODE_DUPLICATE') })
    await expect(createLegacyItem(pg, a.tenantId, {
      name: 'New Duplicate Claim', unit: 'pcs', pluCode: 'LEG-DUP-1',
    })).rejects.toMatchObject({ code: '23505', message: expect.stringContaining('UOM_BARCODE_DUPLICATE') })
    const stillLegacyLabels = await pg.query<{ unit: string }>(
      'SELECT unit FROM items WHERE tenant_id = $1 AND id = ANY($2::uuid[]) ORDER BY id',
      [a.tenantId, [itemDupBarcode, itemDupCross, itemDupPlu1, itemDupPlu2]],
    )
    expect(stillLegacyLabels.rows.map((row) => row.unit)).toEqual(['pcs', 'pcs', 'pcs', 'pcs'])
  })

  it('preserves distinct Arabic packaging labels while reusing equivalent canonical codes', async () => {
    const rows = (await pg.query<{
      item_id: string
      unit_code: string
      name_en: string
      name_ar: string
      unit_id: string
    }>(
      `SELECT i.id AS item_id, u.code AS unit_code, u.name_en, u.name_ar, u.id AS unit_id
       FROM items i
       JOIN item_units m ON m.tenant_id = i.tenant_id AND m.item_id = i.id AND m.is_base
       JOIN units_of_measure u ON u.tenant_id = m.tenant_id AND u.id = m.unit_id
       WHERE i.tenant_id = $1 AND i.id = ANY($2::uuid[])`,
      [a.tenantId, [itemBox, itemSind, itemAlba]],
    )).rows
    const byItem = new Map(rows.map((row) => [row.item_id, row]))
    const box = byItem.get(itemBox)
    const sind = byItem.get(itemSind)
    const alba = byItem.get(itemAlba)
    expect(alba?.name_ar).toBe(ARABIC_BOX_LABEL)
    expect(sind?.name_ar).toBe('صندوق')
    expect(alba?.unit_id).not.toBe(sind?.unit_id)
    expect(box?.unit_code).toBe('box')
    const labels = await pg.query<{ name_ar: string }>(
      'SELECT name_ar FROM units_of_measure WHERE tenant_id = $1 ORDER BY name_ar',
      [a.tenantId],
    )
    expect(labels.rows.map((row) => row.name_ar)).toEqual(
      expect.arrayContaining([ARABIC_BOX_LABEL, 'صندوق']),
    )
  })

  it('retains the received quantity default and keeps legacy cumulative counters synchronized', async () => {
    const legacyLine = (await pg.query<{
      id: string
      received_quantity: string
      received_base_quantity: string
    }>(
      `INSERT INTO purchase_order_items (tenant_id, purchase_order_id, item_id, item_name, quantity, unit_price, total)
       VALUES ($1, $2, $3, 'Legacy Counter', 10.000, 1.000, 10.000)
       RETURNING id, received_quantity::text AS received_quantity, received_base_quantity::text AS received_base_quantity`,
      [a.tenantId, poId, recipeItem],
    )).rows[0]
    expect(legacyLine.received_quantity).toBe('0.000')
    expect(legacyLine.received_base_quantity).toBe('0.000')
    await pg.query('UPDATE purchase_order_items SET received_quantity = 2.500 WHERE id = $1', [legacyLine.id])
    const synced = (await pg.query<{ received_quantity: string; received_base_quantity: string }>(
      `SELECT received_quantity::text AS received_quantity, received_base_quantity::text AS received_base_quantity
       FROM purchase_order_items WHERE id = $1`,
      [legacyLine.id],
    )).rows[0]
    expect(synced).toEqual({ received_quantity: '2.500', received_base_quantity: '2.500' })
    // An explicit base-counter update is not clobbered by the commercial mirror.
    await pg.query('UPDATE purchase_order_items SET received_base_quantity = 7.000 WHERE id = $1', [legacyLine.id])
    expect((await pg.query<{ received_quantity: string; received_base_quantity: string }>(
      `SELECT received_quantity::text AS received_quantity, received_base_quantity::text AS received_base_quantity
       FROM purchase_order_items WHERE id = $1`,
      [legacyLine.id],
    )).rows[0]).toEqual({ received_quantity: '2.500', received_base_quantity: '7.000' })
    await pg.query('UPDATE purchase_order_items SET received_quantity = 4.000, received_base_quantity = 8.000 WHERE id = $1', [legacyLine.id])
    await pg.query('UPDATE purchase_order_items SET received_quantity = NULL, received_base_quantity = 9.000 WHERE id = $1', [legacyLine.id])
    expect((await pg.query<{ received_quantity: string | null; received_base_quantity: string }>(
      `SELECT received_quantity::text AS received_quantity, received_base_quantity::text AS received_base_quantity
       FROM purchase_order_items WHERE id = $1`,
      [legacyLine.id],
    )).rows[0]).toEqual({ received_quantity: null, received_base_quantity: '9.000' })
    const insertExplicitBase = (await pg.query<{ received_quantity: string; received_base_quantity: string }>(
      `INSERT INTO purchase_order_items (tenant_id, purchase_order_id, item_id, item_name, quantity,
          received_quantity, received_base_quantity, unit_price, total)
       VALUES ($1, $2, $3, 'Explicit Base Counter', 10.000, 1.000, 2.000, 1.000, 10.000)
       RETURNING received_quantity::text AS received_quantity, received_base_quantity::text AS received_base_quantity`,
      [a.tenantId, poId, recipeItem],
    )).rows[0]
    expect(insertExplicitBase).toEqual({ received_quantity: '1.000', received_base_quantity: '2.000' })

    const structuredLine = (await pg.query<{ id: string }>(
      `INSERT INTO purchase_order_items (tenant_id, purchase_order_id, item_id, item_name, quantity,
          received_quantity, received_base_quantity, unit_price, total,
          item_unit_id, unit_code, base_unit_code, conversion_factor, quantity_increment, unit_version, base_quantity)
       VALUES ($1, $2, $3, 'Structured Counter', 2.000, 1.000, 24.000, 1.000, 2.000,
          $4, 'kg', 'kg', 1, 0.0010, 1, 2.000) RETURNING id`,
      [a.tenantId, poId, recipeItem, baseRecipeMappingId],
    )).rows[0]
    await pg.query('UPDATE purchase_order_items SET received_quantity = 2.000 WHERE id = $1', [structuredLine.id])
    const structuredAfter = (await pg.query<{ received_quantity: string; received_base_quantity: string }>(
      `SELECT received_quantity::text AS received_quantity, received_base_quantity::text AS received_base_quantity
       FROM purchase_order_items WHERE id = $1`,
      [structuredLine.id],
    )).rows[0]
    expect(structuredAfter).toEqual({ received_quantity: '2.000', received_base_quantity: '24.000' })

    const soId = (await pg.query<{ id: string }>(
      `INSERT INTO sales_orders (tenant_id, order_no, warehouse_id, customer_id, subtotal, total)
       VALUES ($1, 'SO-REG-1', $2, $3, 5.000, 5.000) RETURNING id`,
      [a.tenantId, a.warehouseId, a.customerId],
    )).rows[0].id
    const legacySoLine = (await pg.query<{
      id: string
      fulfilled_quantity: string
      fulfilled_base_quantity: string
    }>(
      `INSERT INTO sales_order_items (tenant_id, sales_order_id, item_id, item_name, quantity, fulfilled_quantity, unit_price, total)
       VALUES ($1, $2, $3, 'Legacy Fulfilment', 5.000, 1.000, 1.000, 5.000)
       RETURNING id, fulfilled_quantity::text AS fulfilled_quantity, fulfilled_base_quantity::text AS fulfilled_base_quantity`,
      [a.tenantId, soId, recipeItem],
    )).rows[0]
    expect(legacySoLine.fulfilled_quantity).toBe('1.000')
    expect(legacySoLine.fulfilled_base_quantity).toBe('1.000')
    await pg.query('UPDATE sales_order_items SET fulfilled_quantity = 3.500 WHERE id = $1', [legacySoLine.id])
    const soSynced = (await pg.query<{ fulfilled_quantity: string; fulfilled_base_quantity: string }>(
      `SELECT fulfilled_quantity::text AS fulfilled_quantity, fulfilled_base_quantity::text AS fulfilled_base_quantity
       FROM sales_order_items WHERE id = $1`,
      [legacySoLine.id],
    )).rows[0]
    expect(soSynced).toEqual({ fulfilled_quantity: '3.500', fulfilled_base_quantity: '3.500' })
    await pg.query('UPDATE sales_order_items SET fulfilled_quantity = 4.000, fulfilled_base_quantity = 8.000 WHERE id = $1', [legacySoLine.id])
    await pg.query('UPDATE sales_order_items SET fulfilled_base_quantity = 9.000 WHERE id = $1', [legacySoLine.id])
    expect((await pg.query<{ fulfilled_quantity: string; fulfilled_base_quantity: string }>(
      `SELECT fulfilled_quantity::text AS fulfilled_quantity, fulfilled_base_quantity::text AS fulfilled_base_quantity
       FROM sales_order_items WHERE id = $1`,
      [legacySoLine.id],
    )).rows[0]).toEqual({ fulfilled_quantity: '4.000', fulfilled_base_quantity: '9.000' })

    const structuredSoLine = (await pg.query<{ id: string }>(
      `INSERT INTO sales_order_items (tenant_id, sales_order_id, item_id, item_name, quantity,
          fulfilled_quantity, fulfilled_base_quantity, unit_price, total,
          item_unit_id, unit_code, base_unit_code, conversion_factor, quantity_increment, unit_version, base_quantity)
       VALUES ($1, $2, $3, 'Structured Fulfilment', 2.000, 1.000, 12.000, 1.000, 2.000,
          $4, 'kg', 'kg', 1, 0.0010, 1, 2.000) RETURNING id`,
      [a.tenantId, soId, recipeItem, baseRecipeMappingId],
    )).rows[0]
    await pg.query('UPDATE sales_order_items SET fulfilled_quantity = 2.000 WHERE id = $1', [structuredSoLine.id])
    const structuredSoAfter = (await pg.query<{ fulfilled_quantity: string; fulfilled_base_quantity: string }>(
      `SELECT fulfilled_quantity::text AS fulfilled_quantity, fulfilled_base_quantity::text AS fulfilled_base_quantity
       FROM sales_order_items WHERE id = $1`,
      [structuredSoLine.id],
    )).rows[0]
    expect(structuredSoAfter).toEqual({ fulfilled_quantity: '2.000', fulfilled_base_quantity: '12.000' })
  })

  it('recomputes recipe snapshots atomically when quantity, unit or ingredient item changes', async () => {
    const matchedBefore = (await pg.query<{
      item_unit_id: string | null
      conversion_factor: string | null
      base_quantity: string | null
      base_unit_code: string | null
    }>(
      `SELECT item_unit_id, conversion_factor::text AS conversion_factor,
              base_quantity::text AS base_quantity, base_unit_code
       FROM recipe_ingredients WHERE id = $1`,
      [recipeIngredientId],
    )).rows[0]
    expect(matchedBefore).toMatchObject({
      conversion_factor: '1.000000000', base_quantity: '2.5000000000000', base_unit_code: 'kg',
    })
    const gramUnitId = (await pg.query<{ id: string }>(
      `INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar)
       VALUES ($1, 'g', 'Gram', 'غرام') RETURNING id`,
      [a.tenantId],
    )).rows[0].id
    const gramMappingId = (await pg.query<{ id: string }>(
      `INSERT INTO item_units (tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
          is_base, allow_purchase, allow_sale, allow_consumption, is_default_purchase, is_default_sale, is_active, version)
       VALUES ($1, $2, $3, 0.001, 0.0010, false, true, true, true, false, false, true, 1) RETURNING id`,
      [a.tenantId, recipeItem, gramUnitId],
    )).rows[0].id

    await pg.query("UPDATE recipe_ingredients SET unit = 'g' WHERE id = $1", [recipeIngredientId])
    const gramRow = (await pg.query<{
      item_unit_id: string
      conversion_factor: string
      base_quantity: string
      base_unit_code: string
    }>(
      `SELECT item_unit_id, conversion_factor::text AS conversion_factor,
              base_quantity::text AS base_quantity, base_unit_code
       FROM recipe_ingredients WHERE id = $1`,
      [recipeIngredientId],
    )).rows[0]
    expect(gramRow).toEqual({
      item_unit_id: gramMappingId,
      conversion_factor: '0.001000000',
      base_quantity: '0.0025000000000',
      base_unit_code: 'kg',
    })

    await pg.query(`UPDATE recipe_ingredients SET quantity = 3000.0000 WHERE id = $1`, [recipeIngredientId])
    expect((await pg.query<{ base_quantity: string }>(
      'SELECT base_quantity::text AS base_quantity FROM recipe_ingredients WHERE id = $1', [recipeIngredientId],
    )).rows[0].base_quantity).toBe('3.0000000000000')

    await pg.query("UPDATE recipe_ingredients SET unit = 'kg' WHERE id = $1", [recipeIngredientId])
    expect((await pg.query<{
      conversion_factor: string
      base_quantity: string
      base_unit_code: string
    }>(
      `SELECT conversion_factor::text AS conversion_factor, base_quantity::text AS base_quantity, base_unit_code
       FROM recipe_ingredients WHERE id = $1`, [recipeIngredientId],
    )).rows[0]).toEqual({
      conversion_factor: '1.000000000', base_quantity: '3000.0000000000000', base_unit_code: 'kg',
    })

    // Changing the ingredient item re-resolves or clears the snapshot without violating the composite FK.
    await pg.query('UPDATE recipe_ingredients SET ingredient_item_id = $2 WHERE id = $1', [recipeItemChangeId, recipePcsItem])
    const cleared = (await pg.query<{
      item_unit_id: string | null
      conversion_factor: string | null
      base_quantity: string | null
      base_unit_code: string | null
      unit_version: number | null
      quantity_increment: string | null
    }>(
      `SELECT item_unit_id, conversion_factor::text AS conversion_factor, base_quantity::text AS base_quantity,
              base_unit_code, unit_version, quantity_increment::text AS quantity_increment
       FROM recipe_ingredients WHERE id = $1`,
      [recipeItemChangeId],
    )).rows[0]
    expect(cleared).toEqual({
      item_unit_id: null, conversion_factor: null, base_quantity: null,
      base_unit_code: null, unit_version: null, quantity_increment: null,
    })
    await pg.query("UPDATE recipe_ingredients SET unit = 'pcs' WHERE id = $1", [recipeItemChangeId])
    const resolvedPcs = (await pg.query<{
      item_unit_id: string
      conversion_factor: string
      base_quantity: string
      base_unit_code: string
    }>(
      `SELECT item_unit_id, conversion_factor::text AS conversion_factor,
              base_quantity::text AS base_quantity, base_unit_code
       FROM recipe_ingredients WHERE id = $1`,
      [recipeItemChangeId],
    )).rows[0]
    expect(resolvedPcs.conversion_factor).toBe('1.000000000')
    expect(resolvedPcs.base_quantity).toBe('1.0000000000000')
    expect(resolvedPcs.base_unit_code).toBe('pcs')
    await pg.query(`UPDATE recipe_ingredients SET quantity = 2.5000 WHERE id = $1`, [recipeItemChangeId])
    expect((await pg.query<{ base_quantity: string }>(
      'SELECT base_quantity::text AS base_quantity FROM recipe_ingredients WHERE id = $1', [recipeItemChangeId],
    )).rows[0].base_quantity).toBe('2.5000000000000')

    // An unresolved historical recipe row remains readable and can be resolved explicitly later.
    expect((await pg.query<{ item_unit_id: string | null }>(
      'SELECT item_unit_id FROM recipe_ingredients WHERE id = $1', [recipeUnresolvedId],
    )).rows[0].item_unit_id).toBeNull()
    await pg.query("UPDATE recipe_ingredients SET unit = 'kg' WHERE id = $1", [recipeUnresolvedId])
    expect((await pg.query<{
      item_unit_id: string | null
      base_quantity: string | null
    }>(
      `SELECT item_unit_id, base_quantity::text AS base_quantity
       FROM recipe_ingredients WHERE id = $1`, [recipeUnresolvedId],
    )).rows[0]).toEqual({ item_unit_id: baseRecipeMappingId, base_quantity: '1.0000000000000' })
  })

  it('validates explicit recipe snapshots and restricts item-label resolution to base mappings', async () => {
    const explicitItem = await createLegacyItem(pg, a.tenantId, { name: 'Explicit Recipe Item', unit: 'kg' })
    const explicitRecipe = (await pg.query<{ id: string }>(
      `INSERT INTO recipes (tenant_id, name, item_id) VALUES ($1, 'Explicit Recipe', $2) RETURNING id`,
      [a.tenantId, explicitItem],
    )).rows[0].id
    const explicitBase = (await pg.query<{ id: string; version: number }>(
      'SELECT id, version FROM item_units WHERE tenant_id = $1 AND item_id = $2 AND is_base',
      [a.tenantId, explicitItem],
    )).rows[0]
    const gramUnit = (await pg.query<{ id: string }>(
      `INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar)
       VALUES ($1, 'gexp', 'Gram Explicit', 'غرام صريح') RETURNING id`,
      [a.tenantId],
    )).rows[0].id
    const gram = (await pg.query<{ id: string; version: number }>(
      `INSERT INTO item_units (tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
          is_base, allow_purchase, allow_sale, allow_consumption, is_default_purchase, is_default_sale, is_active, version)
       VALUES ($1, $2, $3, 0.001, 0.0010, false, true, true, true, false, false, true, 1)
       RETURNING id, version`,
      [a.tenantId, explicitItem, gramUnit],
    )).rows[0]
    const insertIngredient = (input: {
      recipeId?: string
      itemId?: string
      unit: string
      quantity: string
      itemUnitId: string | null
      factor?: string | null
      baseQuantity?: string | null
      baseUnitCode?: string | null
      unitVersion?: number | null
      increment?: string | null
    }) => pg.query<{ id: string }>(
      `INSERT INTO recipe_ingredients (tenant_id, recipe_id, ingredient_item_id, quantity, unit,
          item_unit_id, conversion_factor, base_quantity, base_unit_code, unit_version, quantity_increment)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
      [
        a.tenantId, input.recipeId ?? explicitRecipe, input.itemId ?? explicitItem, input.quantity, input.unit,
        input.itemUnitId, input.factor ?? null, input.baseQuantity ?? null, input.baseUnitCode ?? null,
        input.unitVersion ?? null, input.increment ?? null,
      ],
    )

    // Legacy free text keeps the original precision without an invalid snapshot.
    const legacy = (await insertIngredient({ unit: 'kg', quantity: '1.5005', itemUnitId: null })).rows[0]
    expect((await pg.query('SELECT quantity::text, item_unit_id FROM recipe_ingredients WHERE id = $1', [legacy.id]))
      .rows[0]).toEqual({ quantity: '1.5005', item_unit_id: null })
    const autoBaseId = (await insertIngredient({ unit: 'kg', quantity: '2.5000', itemUnitId: null })).rows[0].id
    expect((await pg.query<{
      item_unit_id: string
      conversion_factor: string
      base_quantity: string
      base_unit_code: string
      unit_version: number
      quantity_increment: string
    }>(
      `SELECT item_unit_id, conversion_factor::text AS conversion_factor, base_quantity::text AS base_quantity,
              base_unit_code, unit_version, quantity_increment::text AS quantity_increment
       FROM recipe_ingredients WHERE id = $1`,
      [autoBaseId],
    )).rows[0]).toEqual({
      item_unit_id: explicitBase.id,
      conversion_factor: '1.000000000',
      base_quantity: '2.5000000000000',
      base_unit_code: 'kg',
      unit_version: explicitBase.version,
      quantity_increment: '0.0010',
    })

    // An explicit complete snapshot is validated against the mapping and preserved even when
    // the free-text label does not match it.
    const explicitId = (await insertIngredient({
      unit: 'label-does-not-match',
      quantity: '2.5000',
      itemUnitId: explicitBase.id,
      factor: '1',
      baseQuantity: '2.5000000000000',
      baseUnitCode: 'kg',
      unitVersion: explicitBase.version,
      increment: '0.0010',
    })).rows[0].id
    expect((await pg.query<{
      item_unit_id: string
      conversion_factor: string
      base_quantity: string
      base_unit_code: string
    }>(
      `SELECT item_unit_id, conversion_factor::text AS conversion_factor,
              base_quantity::text AS base_quantity, base_unit_code
       FROM recipe_ingredients WHERE id = $1`,
      [explicitId],
    )).rows[0]).toEqual({
      item_unit_id: explicitBase.id,
      conversion_factor: '1.000000000',
      base_quantity: '2.5000000000000',
      base_unit_code: 'kg',
    })

    await expect(insertIngredient({ unit: 'kg', quantity: '2.5000', itemUnitId: explicitBase.id }))
      .rejects.toMatchObject({ code: '23514', message: expect.stringContaining('uom_snapshot_complete') })
    await expect(insertIngredient({
      unit: 'kg', quantity: '2.5000', itemUnitId: explicitBase.id, factor: '2',
      baseQuantity: '5.0000000000000', baseUnitCode: 'kg', unitVersion: explicitBase.version, increment: '0.0010',
    })).rejects.toMatchObject({ code: '23514', message: expect.stringContaining('UOM_FACTOR_MISMATCH') })
    await expect(insertIngredient({
      unit: 'kg', quantity: '2.5000', itemUnitId: explicitBase.id, factor: '1',
      baseQuantity: '2.5000000000000', baseUnitCode: 'kg', unitVersion: explicitBase.version + 5, increment: '0.0010',
    })).rejects.toMatchObject({ code: '23514', message: expect.stringContaining('UOM_SNAPSHOT_INVALID') })
    await expect(insertIngredient({
      unit: 'kg', quantity: '2.5000', itemUnitId: explicitBase.id, factor: '1',
      baseQuantity: '2.5000000000000', baseUnitCode: 'g', unitVersion: explicitBase.version, increment: '0.0010',
    })).rejects.toMatchObject({ code: '23514', message: expect.stringContaining('UOM_SNAPSHOT_INVALID') })
    await expect(insertIngredient({
      unit: 'kg', quantity: '2.5000', itemUnitId: explicitBase.id, factor: '1',
      baseQuantity: '3.0000000000000', baseUnitCode: 'kg', unitVersion: explicitBase.version, increment: '0.0010',
    })).rejects.toMatchObject({ code: '23514', message: expect.stringContaining('UOM_BASE_QTY_MISMATCH') })
    await expect(insertIngredient({
      unit: 'kg', quantity: '2.5005', itemUnitId: explicitBase.id, factor: '1',
      baseQuantity: '2.5005000000000', baseUnitCode: 'kg', unitVersion: explicitBase.version, increment: '0.0010',
    })).rejects.toMatchObject({ code: '23514', message: expect.stringContaining('UOM_QTY_INCREMENT') })

    // An explicit mapping update with a non-matching label is preserved instead of re-resolved/cleared.
    await pg.query(
      `UPDATE recipe_ingredients SET unit = 'still-mismatched', item_unit_id = $2, conversion_factor = 0.001,
          base_quantity = 0.0025000000000, base_unit_code = 'kg', unit_version = $3, quantity_increment = 0.0010
       WHERE id = $1`,
      [explicitId, gram.id, gram.version],
    )
    expect((await pg.query<{
      item_unit_id: string
      conversion_factor: string
      base_quantity: string
      unit: string
    }>(
      `SELECT item_unit_id, conversion_factor::text AS conversion_factor,
              base_quantity::text AS base_quantity, unit
       FROM recipe_ingredients WHERE id = $1`,
      [explicitId],
    )).rows[0]).toEqual({
      item_unit_id: gram.id,
      conversion_factor: '0.001000000',
      base_quantity: '0.0025000000000',
      unit: 'still-mismatched',
    })

    const inactiveUnit = (await pg.query<{ id: string }>(
      `INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar)
       VALUES ($1, 'ginactive', 'Gram Inactive', 'غرام غير نشط') RETURNING id`,
      [a.tenantId],
    )).rows[0].id
    const inactiveMapping = (await pg.query<{ id: string; version: number }>(
      `INSERT INTO item_units (tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
          is_base, allow_purchase, allow_sale, allow_consumption, is_default_purchase, is_default_sale, is_active, version)
       VALUES ($1, $2, $3, 0.5, 0.0010, false, true, true, true, false, false, false, 1)
       RETURNING id, version`,
      [a.tenantId, explicitItem, inactiveUnit],
    )).rows[0]
    await expect(insertIngredient({
      unit: 'kg', quantity: '2.0000', itemUnitId: inactiveMapping.id, factor: '0.5',
      baseQuantity: '1.0000000000000', baseUnitCode: 'kg', unitVersion: inactiveMapping.version, increment: '0.0010',
    })).rejects.toMatchObject({ code: '23514', message: expect.stringContaining('UOM_UNIT_INACTIVE') })

    // A non-base consumption mapping must not be matched through the item's base label.
    const strictItem = await createLegacyItem(pg, a.tenantId, { name: 'Strict Resolution Item', unit: 'kg' })
    const strictRecipe = (await pg.query<{ id: string }>(
      `INSERT INTO recipes (tenant_id, name, item_id) VALUES ($1, 'Strict Recipe', $2) RETURNING id`,
      [a.tenantId, strictItem],
    )).rows[0].id
    const strictBase = (await pg.query<{ id: string; version: number }>(
      'SELECT id, version FROM item_units WHERE tenant_id = $1 AND item_id = $2 AND is_base',
      [a.tenantId, strictItem],
    )).rows[0]
    await pg.query('UPDATE item_units SET allow_consumption = false WHERE id = $1', [strictBase.id])
    const strictGramUnit = (await pg.query<{ id: string }>(
      `INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar)
       VALUES ($1, 'gstrict', 'Gram Strict', 'غرام صارم') RETURNING id`,
      [a.tenantId],
    )).rows[0].id
    await pg.query(
      `INSERT INTO item_units (tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
          is_base, allow_purchase, allow_sale, allow_consumption, is_default_purchase, is_default_sale, is_active, version)
       VALUES ($1, $2, $3, 0.001, 0.0010, false, true, true, true, false, false, true, 1)`,
      [a.tenantId, strictItem, strictGramUnit],
    )
    const strictIngredientId = (await insertIngredient({
      recipeId: strictRecipe, itemId: strictItem, unit: 'kg', quantity: '2.0000', itemUnitId: null,
    })).rows[0].id
    expect((await pg.query<{ item_unit_id: string | null; base_quantity: string | null }>(
      `SELECT item_unit_id, base_quantity::text AS base_quantity
       FROM recipe_ingredients WHERE id = $1`,
      [strictIngredientId],
    )).rows[0]).toEqual({ item_unit_id: null, base_quantity: null })
    await expect(insertIngredient({
      recipeId: strictRecipe, itemId: strictItem, unit: 'kg', quantity: '1.0000',
      itemUnitId: strictBase.id, factor: '1', baseQuantity: '1.0000000000000',
      baseUnitCode: 'kg', unitVersion: strictBase.version, increment: '0.0010',
    })).rejects.toMatchObject({ code: '23514', message: expect.stringContaining('UOM_CONTEXT_NOT_ALLOWED') })
  })

  it('scopes deferred constraint timing so unrelated deferrable constraints stay immediate', async () => {
    // The probe constraint is initially immediate. Scoped SET CONSTRAINTS statements must not
    // defer it, so the duplicate fails inside the transaction instead of waiting until commit.
    let failure: unknown = null
    try {
      await pg.transaction(async (tx) => {
        await applyJournaledMigration(tx, MIGRATION)
        await tx.query('INSERT INTO uom_deferred_probe (probe) VALUES (1)')
      })
    } catch (error) {
      failure = error
    }
    expect(failure).toMatchObject({ code: '23505' })
    expect((await pg.query('SELECT probe FROM uom_deferred_probe')).rows).toEqual([{ probe: 1 }])
  })
})
