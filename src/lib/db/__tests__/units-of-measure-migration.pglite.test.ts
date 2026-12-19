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
import { collectReconciliationBaseline, reconcileUnitsOfMeasure } from '@/lib/uom/reconciliation'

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
  const purchase = await pg.query<{ total: string }>('SELECT total::text AS total FROM purchases WHERE tenant_id = $1', [a.tenantId])
  const labels: Record<string, string | null> = {}
  for (const [key, id] of Object.entries(items)) {
    const row = (await pg.query<{ unit: string | null }>('SELECT unit FROM items WHERE id = $1', [id])).rows[0]
    labels[key] = row.unit
  }
  void itemBBlank
  void purchase
  return {
    pg, a, b, items, labels, poItemId: poItem, soItemId: soItem,
    recipeIngredientMatchedId: ri1, recipeIngredientUnresolvedId: ri2,
    wasteMatchedId: w1, wasteUnresolvedId: w2, stockBefore,
    purchaseTotalBefore: '4.800',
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
    expected: { reason: string; ids: string[] },
  ): Promise<void> {
    const beforeItems = await pg.query<{ count: string }>('SELECT count(*)::text AS count FROM items')
    let message = ''
    try {
      await pg.transaction(async (tx) => {
        await tx.exec('ALTER TABLE purchase_receipt_items DISABLE TRIGGER ALL')
        await seed(tx)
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
    for (const id of expected.ids) expect(message).toContain(id)
    expect(message).not.toContain(b.tenantId)
    const after = await pg.query<{ count: string }>('SELECT count(*)::text AS count FROM items')
    expect(after.rows[0].count).toBe(beforeItems.rows[0].count)
    const table = await pg.query<{ name: string | null }>("SELECT to_regclass('public.units_of_measure')::text AS name")
    expect(table.rows[0].name).toBeNull()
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
    }, { reason: 'missing_or_foreign_purchase_order_item', ids: [] })
  })

  it('reports a foreign-tenant purchase-order line without disclosing foreign row details', async () => {
    const foreignLine = (await pg.query<{ id: string }>(
      'SELECT id FROM purchase_order_items WHERE tenant_id = $1 LIMIT 1', [b.tenantId],
    )).rows[0].id
    await expectPreflightFailure(async (tx) => {
      return insertReceiptItem(tx, { receiptId: receipt1, poItemId: foreignLine, itemId: itemA })
    }, { reason: 'missing_or_foreign_purchase_order_item', ids: [] })
  })

  it('reports a receipt linked to a line of another purchase order', async () => {
    await expectPreflightFailure(async (tx) => {
      return insertReceiptItem(tx, { receiptId: receiptForPo2, poItemId: line1, itemId: itemA })
    }, { reason: 'receipt_purchase_order_mismatch', ids: [] })
  })

  it('reports a receipt line whose item differs from its purchase-order line', async () => {
    const otherItem = await createLegacyItem(pg, a.tenantId, { name: 'Other Item' })
    await expectPreflightFailure(async (tx) => {
      return insertReceiptItem(tx, { receiptId: receipt1, poItemId: line1, itemId: otherItem })
    }, { reason: 'item_mismatch', ids: [] })
  })

  it('reports a receipt line whose item belongs to another tenant', async () => {
    await expectPreflightFailure(async (tx) => {
      return insertReceiptItem(tx, { receiptId: receipt1, poItemId: line1, itemId: itemB })
    }, { reason: 'item_tenant_mismatch', ids: [] })
  })
})
