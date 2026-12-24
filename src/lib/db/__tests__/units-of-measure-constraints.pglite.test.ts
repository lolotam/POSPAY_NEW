/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { createMigratedPglite } from '@/lib/db/test-support/replay-migrations'
import { acquireUomNamespaceLocks } from '@/lib/uom/locks'
import { asAppUser, createLegacyItem, createUomTenant, type UomTenantFixture } from '@/lib/uom/test-support/fixtures'
import { allocateFixture, issueFixture } from '@/lib/db/test-support/split-ancestry'

jest.setTimeout(300000)

const ROLLBACK = new Error('ROLLBACK_CONSTRAINT_TEST')

interface DbFailure {
  code?: string
  message: string
  constraint?: string
}

function normalizeDbError(error: unknown): DbFailure {
  if (error && typeof error === 'object') {
    const candidate = error as { code?: string; message?: string; constraint?: string }
    return {
      code: candidate.code,
      message: candidate.message ?? String(error),
      constraint: candidate.constraint,
    }
  }
  return { message: String(error) }
}

async function expectFailure(
  run: () => Promise<unknown>,
  code: string,
  pattern?: RegExp,
): Promise<DbFailure> {
  let failure: DbFailure | null = null
  try {
    await run()
  } catch (error) {
    failure = normalizeDbError(error)
  }
  if (!failure) throw new Error('Expected the database statement to fail')
  expect(failure.code).toBe(code)
  if (pattern) expect(failure.message).toMatch(pattern)
  return failure
}

interface ItemUnitValues {
  itemId: string
  unitId: string
  factor?: string
  increment?: string
  isBase?: boolean
  allowPurchase?: boolean
  allowSale?: boolean
  allowConsumption?: boolean
  defaultPurchase?: boolean
  defaultSale?: boolean
  price?: string | null
  version?: number
  active?: boolean
}

describe('units of measure database constraints (T008)', () => {
  let pg: PGlite
  let a: UomTenantFixture
  let b: UomTenantFixture
  let itemKgA: string
  let itemPcsA: string
  let itemSerialA: string
  let unitKgA: string
  let unitPcsA: string
  let unitPcsB: string
  let unitCartonA: string
  let unitCrateA: string
  let unitPairA: string
  let unitBadA: string
  let baseKgMapping: string
  let basePcsMapping: string
  let cartonKgMapping: string
  let cratePcsMapping: string
  let poA: string
  let poLineA: string
  let receiptA: string
  let receiptItemA: string
  let purchaseA: string
  let purchaseItemA: string
  let saleA: string
  let saleItemKgA: string
  let saleItemPcsA: string
  let serialA: string
  let restaurantOrderA: string
  let restaurantPartA: string
  let restaurantOrderItemA: string
  let restaurantOrderItemB: string
  let splitSaleA: string
  let splitPartLines: { id: string; restaurant_order_item_id: string }[]

  // Every assertion runs under the application role with the tenant context set,
  // matching production persistence paths where RLS and invoker-rights triggers apply.
  beforeEach(async () => {
    await pg.exec('SET ROLE app_user')
    await pg.query("SELECT set_config('app.tenant_id', $1, false)", [a.tenantId])
    await pg.query("SELECT set_config('app.branch_ids', '*', false)")
  })

  afterEach(async () => {
    await pg.exec('RESET ROLE')
    await pg.query("SELECT set_config('app.tenant_id', '', false)")
    await pg.query("SELECT set_config('app.branch_ids', '', false)")
  })

  const insertMapping = (values: ItemUnitValues) => pg.query<{ id: string }>(
    `INSERT INTO item_units (tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
        is_base, allow_purchase, allow_sale, allow_consumption, is_default_purchase, is_default_sale,
        selling_price, is_active, version)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING id`,
    [
      a.tenantId, values.itemId, values.unitId, values.factor ?? '1', values.increment ?? '0.0010',
      values.isBase ?? false, values.allowPurchase ?? true, values.allowSale ?? true,
      values.allowConsumption ?? true, values.defaultPurchase ?? false, values.defaultSale ?? false,
      values.price ?? null, values.active ?? true, values.version ?? 1,
    ],
  )

  beforeAll(async () => {
    pg = await createMigratedPglite()
    a = await createUomTenant(pg, 'uom-constraints-a')
    b = await createUomTenant(pg, 'uom-constraints-b')
    itemKgA = await createLegacyItem(pg, a.tenantId, { name: 'Flour A', unit: 'kg' })
    itemPcsA = await createLegacyItem(pg, a.tenantId, { name: 'Water A', unit: 'pcs' })
    itemSerialA = await createLegacyItem(pg, a.tenantId, { name: 'Device A', unit: 'pcs', trackSerialNumbers: true })
    await createLegacyItem(pg, b.tenantId, { name: 'B Thing', unit: 'pcs' })

    const unitId = async (tenantId: string, code: string) => (await pg.query<{ id: string }>(
      'SELECT id FROM units_of_measure WHERE tenant_id = $1 AND lower(btrim(code)) = lower($2)', [tenantId, code],
    )).rows[0].id
    unitKgA = await unitId(a.tenantId, 'kg')
    unitPcsA = await unitId(a.tenantId, 'pcs')
    unitPcsB = await unitId(b.tenantId, 'pcs')

    const addUnit = async (code: string) => (await pg.query<{ id: string }>(
      `INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [a.tenantId, code, code, code],
    )).rows[0].id
    unitCartonA = await addUnit('carton')
    unitCrateA = await addUnit('crate')
    unitPairA = await addUnit('pair')
    unitBadA = await addUnit('badunit')

    const mappingId = async (itemId: string, unitIdValue: string) => (await pg.query<{ id: string }>(
      'SELECT id FROM item_units WHERE tenant_id = $1 AND item_id = $2 AND unit_id = $3',
      [a.tenantId, itemId, unitIdValue],
    )).rows[0].id
    baseKgMapping = await mappingId(itemKgA, unitKgA)
    basePcsMapping = await mappingId(itemPcsA, unitPcsA)
    cartonKgMapping = (await pg.query<{ id: string }>(
      `INSERT INTO item_units (tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
          is_base, allow_purchase, allow_sale, allow_consumption, is_default_purchase, is_default_sale,
          selling_price, is_active, version)
       VALUES ($1, $2, $3, 12, 1.0000, false, true, true, false, false, false, 6.000, true, 1) RETURNING id`,
      [a.tenantId, itemKgA, unitCartonA],
    )).rows[0].id
    cratePcsMapping = (await pg.query<{ id: string }>(
      `INSERT INTO item_units (tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
          is_base, allow_purchase, allow_sale, allow_consumption, is_default_purchase, is_default_sale,
          is_active, version)
       VALUES ($1, $2, $3, 20, 1.0000, false, true, false, false, false, false, true, 1) RETURNING id`,
      [a.tenantId, itemPcsA, unitCrateA],
    )).rows[0].id

    poA = (await pg.query<{ id: string }>(
      `INSERT INTO purchase_orders (tenant_id, order_no, supplier_id, warehouse_id, branch_id)
       VALUES ($1, 'PO-C-1', $2, $3, $4) RETURNING id`,
      [a.tenantId, a.supplierId, a.warehouseId, a.branchId],
    )).rows[0].id
    poLineA = (await pg.query<{ id: string }>(
      `INSERT INTO purchase_order_items (tenant_id, purchase_order_id, item_id, item_name, quantity, unit_price, total)
       VALUES ($1, $2, $3, 'Flour A', 10.000, 1.200, 12.000) RETURNING id`,
      [a.tenantId, poA, itemKgA],
    )).rows[0].id
    receiptA = (await pg.query<{ id: string }>(
      `INSERT INTO purchase_receipts (tenant_id, receipt_no, purchase_order_id, receipt_date, supplier_id, warehouse_id)
       VALUES ($1, 'GRN-C-1', $2, '2026-02-01', $3, $4) RETURNING id`,
      [a.tenantId, poA, a.supplierId, a.warehouseId],
    )).rows[0].id
    receiptItemA = (await pg.query<{ id: string }>(
      `INSERT INTO purchase_receipt_items (tenant_id, receipt_id, purchase_order_item_id, item_id, item_name,
          quantity_received, quantity_accepted, quantity_rejected)
       VALUES ($1, $2, $3, $4, 'Flour A', 4.000, 4.000, 0.000) RETURNING id`,
      [a.tenantId, receiptA, poLineA, itemKgA],
    )).rows[0].id
    purchaseA = (await pg.query<{ id: string }>(
      `INSERT INTO purchases (tenant_id, purchase_no, purchase_order_id, supplier_id, warehouse_id, branch_id)
       VALUES ($1, 'PUR-C-1', $2, $3, $4, $5) RETURNING id`,
      [a.tenantId, poA, a.supplierId, a.warehouseId, a.branchId],
    )).rows[0].id
    purchaseItemA = (await pg.query<{ id: string }>(
      `INSERT INTO purchase_items (tenant_id, purchase_id, item_id, item_name, quantity, unit_price, total)
       VALUES ($1, $2, $3, 'Flour A', 4.000, 1.200, 4.800) RETURNING id`,
      [a.tenantId, purchaseA, itemKgA],
    )).rows[0].id
    await pg.query(
      `INSERT INTO purchase_items (tenant_id, purchase_id, item_id, item_name, quantity, unit_price, total)
       VALUES ($1, $2, $3, 'Water A', 2.000, 1.000, 2.000)`,
      [a.tenantId, purchaseA, itemPcsA],
    )

    saleA = (await pg.query<{ id: string }>(
      `INSERT INTO sales (tenant_id, invoice_no, branch_id) VALUES ($1, 'INV-C-1', $2) RETURNING id`,
      [a.tenantId, a.branchId],
    )).rows[0].id
    saleItemKgA = (await pg.query<{ id: string }>(
      `INSERT INTO sale_items (tenant_id, sale_id, item_id, item_name, quantity, unit_price, total)
       VALUES ($1, $2, $3, 'Flour A', 2.000, 2.400, 4.800) RETURNING id`,
      [a.tenantId, saleA, itemKgA],
    )).rows[0].id
    saleItemPcsA = (await pg.query<{ id: string }>(
      `INSERT INTO sale_items (tenant_id, sale_id, item_id, item_name, quantity, unit_price, total)
       VALUES ($1, $2, $3, 'Water A', 2.000, 0.350, 0.700) RETURNING id`,
      [a.tenantId, saleA, itemPcsA],
    )).rows[0].id

    serialA = (await pg.query<{ id: string }>(
      `INSERT INTO item_serial_numbers (tenant_id, item_id, warehouse_id, serial_number)
       VALUES ($1, $2, $3, 'SN-CON-1') RETURNING id`,
      [a.tenantId, itemSerialA, a.warehouseId],
    )).rows[0].id

    restaurantOrderA = (await pg.query<{ id: string }>(
      `INSERT INTO restaurant_orders (tenant_id, order_no, branch_id, order_type, subtotal, total)
       VALUES ($1, 'RO-C-1', $2, 'takeaway', 20.000, 20.000) RETURNING id`,
      [a.tenantId, a.branchId],
    )).rows[0].id
    restaurantOrderItemA = (await pg.query<{ id: string }>(
      `INSERT INTO restaurant_order_items (tenant_id, order_id, item_id, item_name, quantity, unit_price)
       VALUES ($1, $2, $3, 'Flour A', 2, 5.000) RETURNING id`,
      [a.tenantId, restaurantOrderA, itemKgA],
    )).rows[0].id
    restaurantOrderItemB = (await pg.query<{ id: string }>(
      `INSERT INTO restaurant_order_items (tenant_id, order_id, item_id, item_name, quantity, unit_price)
       VALUES ($1, $2, $3, 'Water A', 2, 5.000) RETURNING id`,
      [a.tenantId, restaurantOrderA, itemPcsA],
    )).rows[0].id
    await pg.query(
      `with t as (
        insert into restaurant_tables (tenant_id, name, status, current_order_id, occupied_at)
        values ($1, 'T1', 'occupied', $2, now()) returning id
      ) update restaurant_orders set table_id = t.id, order_type = 'dine_in' from t
        where restaurant_orders.tenant_id = $1 and restaurant_orders.id = $2`,
      [a.tenantId, restaurantOrderA],
    )
    restaurantPartA = await allocateFixture(pg, restaurantOrderA, a.userId)
    splitSaleA = (await pg.query<{ id: string }>(issueFixture, [restaurantPartA, 'INV-SPLIT-C-1'])).rows[0].id
    splitPartLines = (await pg.query<{ id: string; restaurant_order_item_id: string }>(
      `SELECT id, restaurant_order_item_id FROM restaurant_bill_part_lines
       WHERE tenant_id = $1 AND part_id = $2 ORDER BY restaurant_order_item_id`,
      [a.tenantId, restaurantPartA],
    )).rows
  })

  afterAll(async () => {
    if (pg) await pg.close()
  })

  it('rejects cross-tenant references, wrong-item mappings and immutable mapping identity', async () => {
    const badMapping = (tenantId: string, itemId: string, unitIdValue: string) => pg.query(
      `INSERT INTO item_units (tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
          allow_purchase, allow_sale, allow_consumption)
       VALUES ($1, $2, $3, 1, 0.0010, true, true, true)`,
      [tenantId, itemId, unitIdValue],
    )
    await expectFailure(() => asAppUser(pg, b.tenantId, () => badMapping(b.tenantId, itemKgA, unitPcsB)),
      '23503', /item_units_item_fk/)
    await expectFailure(() => badMapping(a.tenantId, itemKgA, unitPcsB), '23503', /item_units_unit_fk/)

    const recipeId = (await pg.query<{ id: string }>(
      `INSERT INTO recipes (tenant_id, name, item_id) VALUES ($1, 'Constraint Recipe', $2) RETURNING id`,
      [a.tenantId, itemKgA],
    )).rows[0].id
    await expectFailure(() => pg.query(
      `INSERT INTO recipe_ingredients (tenant_id, recipe_id, ingredient_item_id, quantity, unit,
          item_unit_id, conversion_factor, base_quantity, base_unit_code, unit_version, quantity_increment)
       VALUES ($1, $2, $3, 1.0000, 'pcs', $4, 1, 1, 'pcs', 1, 0.0010)`,
      [a.tenantId, recipeId, itemKgA, basePcsMapping],
    ), '23503', /recipe_ingredients_item_unit_fk/)
    await expectFailure(() => pg.query(
      `INSERT INTO waste_log (tenant_id, item_id, quantity, unit, reason,
          item_unit_id, conversion_factor, base_quantity, base_unit_code, unit_version, quantity_increment)
       VALUES ($1, $2, 1.0000, 'pcs', 'spoilage', $3, 1, 1, 'pcs', 1, 0.0010)`,
      [a.tenantId, itemKgA, basePcsMapping],
    ), '23503', /waste_log_item_unit_fk/)

    await expectFailure(() => pg.query(
      `INSERT INTO purchase_order_items (tenant_id, purchase_order_id, item_id, item_name, quantity, unit_price, total,
          item_unit_id, unit_code, base_unit_code, conversion_factor, quantity_increment, unit_version, base_quantity)
       VALUES ($1, $2, $3, 'Wrong', 1, 1, 1, $4, 'pcs', 'pcs', 1, 0.0010, 1, 1)`,
      [a.tenantId, poA, itemKgA, basePcsMapping],
    ), '23503', /purchase_order_items_item_unit_fk/)
    await expectFailure(() => pg.query(
      `INSERT INTO purchase_receipt_items (tenant_id, receipt_id, item_id, item_name, quantity_received,
          quantity_accepted, item_unit_id, unit_code, base_unit_code, conversion_factor, quantity_increment,
          unit_version, base_quantity_received, base_quantity_accepted, base_quantity_rejected)
       VALUES ($1, $2, $3, 'Wrong', 1, 1, $4, 'pcs', 'pcs', 1, 0.0010, 1, 1, 1, 0)`,
      [a.tenantId, receiptA, itemKgA, basePcsMapping],
    ), '23503', /purchase_receipt_items_item_unit_fk/)

    await expectFailure(
      () => pg.query('UPDATE item_units SET item_id = $2 WHERE id = $1', [cartonKgMapping, itemPcsA]),
      '23514', /UOM_MAPPING_IDENTITY_IMMUTABLE/,
    )
    await expectFailure(
      () => pg.query('UPDATE item_units SET unit_id = $2 WHERE id = $1', [cartonKgMapping, unitPcsA]),
      '23514', /UOM_MAPPING_IDENTITY_IMMUTABLE/,
    )
    await expect(pg.transaction(async (tx) => {
      await tx.query('UPDATE item_units SET selling_price = $2 WHERE id = $1', [cartonKgMapping, '7.500'])
      expect((await tx.query<{ version: number }>('SELECT version FROM item_units WHERE id = $1', [cartonKgMapping])).rows[0].version)
        .toBe(2)
      throw ROLLBACK
    })).rejects.toBe(ROLLBACK)
  })

  it('keeps exactly one active base at commit and replaces a base atomically', async () => {
    await expectFailure(() => pg.transaction(async (tx) => {
      await tx.query('DELETE FROM item_units WHERE id = $1', [baseKgMapping])
    }), '23514', /UOM_BASE_INTEGRITY/)

    await expectFailure(() => pg.query(
      `INSERT INTO item_units (tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
          is_base, allow_purchase, allow_sale, allow_consumption)
       VALUES ($1, $2, $3, 1, 0.0010, true, true, true, true)`,
      [a.tenantId, itemKgA, unitPairA],
    ), '23505', /item_units_active_base_key/)
    await expectFailure(() => pg.query(
      `INSERT INTO item_units (tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
          is_base, allow_purchase, allow_sale, allow_consumption)
       VALUES ($1, $2, $3, 2, 0.0010, true, true, true, true)`,
      [a.tenantId, itemKgA, unitPairA],
    ), '23514', /item_units_base_rule/)

    const replaceable = await createLegacyItem(pg, a.tenantId, { name: 'Replace Me', unit: 'pcs' })
    const oldBase = (await pg.query<{ id: string }>(
      'SELECT id FROM item_units WHERE tenant_id = $1 AND item_id = $2 AND is_base', [a.tenantId, replaceable],
    )).rows[0].id
    // Failed replacement rolls back the delete and the invalid insert together.
    await expectFailure(() => pg.transaction(async (tx) => {
      await tx.query('DELETE FROM item_units WHERE id = $1', [oldBase])
      await tx.query(
        `INSERT INTO item_units (tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
            is_base, allow_purchase, allow_sale, allow_consumption)
         VALUES ($1, $2, $3, 2, 0.0010, true, true, true, true)`,
        [a.tenantId, replaceable, unitPairA],
      )
    }), '23514', /item_units_base_rule/)
    expect((await pg.query('SELECT id FROM item_units WHERE id = $1', [oldBase])).rows).toHaveLength(1)
    // A complete replacement commits with exactly one active base.
    await pg.transaction(async (tx) => {
      await tx.query('DELETE FROM item_units WHERE id = $1', [oldBase])
      await tx.query(
        `INSERT INTO item_units (tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
            is_base, allow_purchase, allow_sale, allow_consumption, is_default_purchase, is_active, version)
         VALUES ($1, $2, $3, 1, 0.0010, true, true, true, true, true, true, 1)`,
        [a.tenantId, replaceable, unitPairA],
      )
    })
    const bases = await pg.query<{ unit_id: string; is_active: boolean }>(
      'SELECT unit_id, is_active FROM item_units WHERE tenant_id = $1 AND item_id = $2 AND is_base AND is_active',
      [a.tenantId, replaceable],
    )
    expect(bases.rows).toEqual([{ unit_id: unitPairA, is_active: true }])
  })

  it('enforces defaults and single active defaults per item and context', async () => {
    const badUnit = { itemId: itemPcsA, unitId: unitBadA, factor: '1', increment: '0.0010' }
    await expectFailure(() => insertMapping({ ...badUnit, allowPurchase: false, defaultPurchase: true }),
      '23514', /item_units_default_purchase_rule/)
    await expectFailure(() => insertMapping({ ...badUnit, allowSale: false, defaultSale: true }),
      '23514', /item_units_default_sale_rule/)
    await pg.query('UPDATE item_units SET is_default_purchase = true WHERE id = $1', [basePcsMapping])
    await expectFailure(() => pg.query('UPDATE item_units SET is_default_purchase = true WHERE id = $1', [cratePcsMapping]),
      '23505', /item_units_default_purchase_key/)
  })

  it('enforces finite positive factors, increments, prices, versions and vocabulary checks', async () => {
    const bad = { itemId: itemPcsA, unitId: unitBadA }
    await expectFailure(() => insertMapping({ ...bad, factor: '0' }), '23514', /item_units_amounts_finite/)
    await expectFailure(() => insertMapping({ ...bad, factor: '-1' }), '23514', /item_units_amounts_finite/)
    await expectFailure(() => insertMapping({ ...bad, factor: 'Infinity' }), '22003')
    await expectFailure(() => insertMapping({ ...bad, increment: '0' }), '23514', /item_units_amounts_finite/)
    await expectFailure(() => insertMapping({ ...bad, increment: '-0.1' }), '23514', /item_units_amounts_finite/)
    await expectFailure(() => insertMapping({ ...bad, increment: 'Infinity' }), '22003')
    await expectFailure(() => pg.query('UPDATE item_units SET conversion_factor = 0 WHERE id = $1', [cartonKgMapping]),
      '23514', /item_units_amounts_finite/)
    await expectFailure(() => pg.query('UPDATE item_units SET quantity_increment = 0 WHERE id = $1', [cartonKgMapping]),
      '23514', /item_units_amounts_finite/)
    await expectFailure(() => pg.query('UPDATE item_units SET selling_price = -0.001 WHERE id = $1', [cartonKgMapping]),
      '23514', /item_units_price_rule/)
    await expectFailure(() => pg.query("UPDATE item_units SET selling_price = 'Infinity'::numeric WHERE id = $1", [cartonKgMapping]),
      '22003')
    await expectFailure(() => pg.query('UPDATE item_units SET version = 0 WHERE id = $1', [cartonKgMapping]),
      '23514', /UOM_MAPPING_VERSION_INVALID/)

    await expectFailure(() => pg.query(
      `INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar) VALUES ($1, '  ', 'Blank', 'فارغ')`, [a.tenantId],
    ), '23514', /units_of_measure_code_nonblank/)
    await expectFailure(() => pg.query(
      `INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar) VALUES ($1, 'okcode', ' ', 'فارغ')`, [a.tenantId],
    ), '23514', /units_of_measure_name_en_nonblank/)
    await expectFailure(() => pg.query(
      `INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar) VALUES ($1, 'okcode2', 'Ok', '  ')`, [a.tenantId],
    ), '23514', /units_of_measure_name_ar_nonblank/)
    await expectFailure(() => pg.query(
      `INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar) VALUES ($1, ' KG ', 'Kilogram', 'كيلوغرام')`, [a.tenantId],
    ), '23505', /units_of_measure_tenant_code_key/)
  })

  it('guards unit identity and in-use codes while allowing name and unused-code edits', async () => {
    await expectFailure(
      () => pg.query('UPDATE units_of_measure SET tenant_id = $2 WHERE id = $1', [unitCartonA, b.tenantId]),
      '23514', /UOM_UNIT_IDENTITY_IMMUTABLE/,
    )
    await expectFailure(
      () => pg.query("UPDATE units_of_measure SET code = 'kg2' WHERE id = $1", [unitKgA]),
      '23514', /UOM_UNIT_CODE_IMMUTABLE/,
    )
    const unusedUnit = (await pg.query<{ id: string }>(
      `INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar)
       VALUES ($1, 'tempunit', 'Temp', 'مؤقت') RETURNING id`,
      [a.tenantId],
    )).rows[0].id
    await expect(pg.transaction(async (tx) => {
      await tx.query(
        "UPDATE units_of_measure SET code = 'tempunit2', name_en = 'Temp 2', name_ar = 'مؤقت 2' WHERE id = $1",
        [unusedUnit],
      )
      await tx.query(
        "UPDATE units_of_measure SET name_en = 'Carton Edited', name_ar = 'كرتون معدل' WHERE id = $1",
        [unitCartonA],
      )
      expect((await tx.query<{ code: string; name_en: string }>(
        'SELECT code, name_en FROM units_of_measure WHERE id = $1', [unusedUnit],
      )).rows[0]).toEqual({ code: 'tempunit2', name_en: 'Temp 2' })
      throw ROLLBACK
    })).rejects.toBe(ROLLBACK)
  })

  it('refuses deactivating a unit that is an active base while allowing non-base deactivation', async () => {
    await expectFailure(
      () => pg.transaction(async (tx) => {
        await tx.query('UPDATE units_of_measure SET is_active = false WHERE id = $1', [unitKgA])
      }),
      '23514', /UOM_BASE_INACTIVE_UNIT/,
    )
    await expect(pg.transaction(async (tx) => {
      await tx.query('UPDATE units_of_measure SET is_active = false WHERE id = $1', [unitCrateA])
      await tx.query('SET CONSTRAINTS ALL IMMEDIATE')
      expect((await tx.query<{ is_active: boolean }>(
        'SELECT is_active FROM units_of_measure WHERE id = $1', [unitCrateA],
      )).rows[0].is_active).toBe(false)
      throw ROLLBACK
    })).rejects.toBe(ROLLBACK)
    expect((await pg.query<{ is_active: boolean }>(
      'SELECT is_active FROM units_of_measure WHERE id = $1', [unitKgA],
    )).rows[0].is_active).toBe(true)
  })

  it('protects snapshots, validates receipt reconciliation and independent PO and receipt units', async () => {
    const poLine = (await pg.query<{ id: string }>(
      `INSERT INTO purchase_order_items (tenant_id, purchase_order_id, item_id, item_name, quantity, unit_price, total,
          item_unit_id, unit_code, base_unit_code, conversion_factor, quantity_increment, unit_version, base_quantity)
       VALUES ($1, $2, $3, 'Carton Flour', 2.000, 6.000, 12.000, $4, 'carton', 'kg', 12, 1.0000, 1, 24.000)
       RETURNING id`,
      [a.tenantId, poA, itemKgA, cartonKgMapping],
    )).rows[0].id
    await pg.query("UPDATE purchase_order_items SET item_name = 'Carton Flour Renamed' WHERE id = $1", [poLine])
    expect((await pg.query<{ received_base_quantity: string | null }>(
      'SELECT received_base_quantity::text AS received_base_quantity FROM purchase_order_items WHERE id = $1', [poLine],
    )).rows[0].received_base_quantity).toBeNull()
    // Nullable inexact PO projection is accepted independently of received_quantity.
    await pg.query('UPDATE purchase_order_items SET received_base_quantity = 0.333 WHERE id = $1', [poLine])
    await expectFailure(() => pg.query('UPDATE purchase_order_items SET received_base_quantity = -0.001 WHERE id = $1', [poLine]),
      '23514', /purchase_order_items_received_base/)
    // Draft PO lines remain editable; confirmed snapshots become immutable.
    await pg.query("UPDATE purchase_order_items SET unit_code = 'box' WHERE id = $1", [poLine])
    await pg.query("UPDATE purchase_order_items SET unit_code = 'carton' WHERE id = $1", [poLine])
    await pg.query("UPDATE purchase_orders SET status = 'confirmed' WHERE id = $1", [poA])
    await expectFailure(() => pg.query("UPDATE purchase_order_items SET unit_code = 'box' WHERE id = $1", [poLine]),
      '23514', /UOM_SNAPSHOT_IMMUTABLE/)

    await expectFailure(() => pg.query(
      `INSERT INTO purchase_order_items (tenant_id, purchase_order_id, item_id, item_name, quantity, unit_price, total,
          item_unit_id)
       VALUES ($1, $2, $3, 'Incomplete', 1, 1, 1, $4)`,
      [a.tenantId, poA, itemKgA, baseKgMapping],
    ), '23514', /uom_snapshot_complete/)
    await expectFailure(() => pg.query(
      `INSERT INTO purchase_order_items (tenant_id, purchase_order_id, item_id, item_name, quantity, unit_price, total,
          item_unit_id, unit_code, base_unit_code, conversion_factor, quantity_increment, unit_version, base_quantity)
       VALUES ($1, $2, NULL, 'No Item', 1, 1, 1, $3, 'kg', 'kg', 1, 0.0010, 1, 1)`,
      [a.tenantId, poA, baseKgMapping],
    ), '23514', /uom_item_required/)
    await expectFailure(() => pg.query(
      `INSERT INTO purchase_order_items (tenant_id, purchase_order_id, item_id, item_name, quantity, unit_price, total,
          ordered_components)
       VALUES ($1, $2, $3, 'Bad Components', 1, 1, 1, '[]'::jsonb)`,
      [a.tenantId, poA, itemKgA],
    ), '23514', /purchase_order_items_components/)

    const receiptLine = (await pg.query<{ id: string }>(
      `INSERT INTO purchase_receipt_items (tenant_id, receipt_id, item_id, item_name, quantity_received,
          quantity_accepted, quantity_rejected, item_unit_id, unit_code, base_unit_code, conversion_factor,
          quantity_increment, unit_version, base_quantity_received, base_quantity_accepted, base_quantity_rejected,
          unit_price, received_value, accepted_value)
       VALUES ($1, $2, $3, 'Base Flour', 10.000, 8.000, 2.000, $4, 'kg', 'kg', 1, 0.0010, 1, 10.000, 8.000, 2.000,
          1.200, 12.000, 9.600) RETURNING id`,
      [a.tenantId, receiptA, itemKgA, baseKgMapping],
    )).rows[0].id
    await expectFailure(() => pg.query("UPDATE purchase_receipt_items SET base_unit_code = 'g' WHERE id = $1", [receiptLine]),
      '23514', /UOM_SNAPSHOT_IMMUTABLE/)
    await expectFailure(() => pg.query(
      `INSERT INTO purchase_receipt_items (tenant_id, receipt_id, item_id, item_name, quantity_received,
          quantity_accepted, quantity_rejected, item_unit_id, unit_code, base_unit_code, conversion_factor,
          quantity_increment, unit_version, base_quantity_received, base_quantity_accepted, base_quantity_rejected)
       VALUES ($1, $2, $3, 'Unbalanced', 10.000, 8.000, 1.000, $4, 'kg', 'kg', 1, 0.0010, 1, 10.000, 8.000, 1.000)`,
      [a.tenantId, receiptA, itemKgA, baseKgMapping],
    ), '23514', /base_quantities/)
    await expectFailure(() => pg.query(
      `INSERT INTO purchase_receipt_items (tenant_id, receipt_id, item_id, item_name, quantity_received,
          quantity_accepted, quantity_rejected, item_unit_id, unit_code, base_unit_code, conversion_factor,
          quantity_increment, unit_version)
       VALUES ($1, $2, $3, 'No Bases', 1.000, 1.000, 0.000, $4, 'kg', 'kg', 1, 0.0010, 1)`,
      [a.tenantId, receiptA, itemKgA, baseKgMapping],
    ), '23514', /uom_base_quantities/)
    // Independent receipt unit snapshot: carton on the PO line, piece/kilogram on the receipt.
    await pg.query(
      `INSERT INTO purchase_receipt_items (tenant_id, receipt_id, item_id, item_name, quantity_received,
          quantity_accepted, quantity_rejected, item_unit_id, unit_code, base_unit_code, conversion_factor,
          quantity_increment, unit_version, base_quantity_received, base_quantity_accepted, base_quantity_rejected)
       VALUES ($1, $2, $3, 'Independent Unit', 1.000, 1.000, 0.000, $4, 'carton', 'kg', 12, 1.0000, 1, 12.000, 12.000, 0.000)`,
      [a.tenantId, receiptA, itemKgA, cartonKgMapping],
    )
    await expectFailure(() => pg.query(
      `INSERT INTO purchase_receipt_items (tenant_id, receipt_id, item_id, item_name, quantity_received,
          quantity_accepted, quantity_rejected, received_components)
       VALUES ($1, $2, $3, 'Bad Components', 1, 1, 0, '[]'::jsonb)`,
      [a.tenantId, receiptA, itemKgA],
    ), '23514', /purchase_receipt_items_components/)
    await expectFailure(() => pg.query(
      `INSERT INTO purchase_items (tenant_id, purchase_id, item_id, item_name, quantity, unit_price, total,
          allocated_components)
       VALUES ($1, $2, $3, 'Bad Components', 1, 1, 1, '[]'::jsonb)`,
      [a.tenantId, purchaseA, itemKgA],
    ), '23514', /purchase_items_components/)
  })

  it('validates cost evidence, zero versus null values and source lineage', async () => {
    const insertCost = (values: { itemId?: string; commercialValue: string | null; purchaseItemId?: string | null; receiptItemId?: string | null }) => pg.query(
      `INSERT INTO item_cost_history (tenant_id, item_id, source, previous_cost_price, new_cost_price,
          purchase_item_id, purchase_receipt_item_id, commercial_value)
       VALUES ($1, $2, 'purchase', 0.250, 0.300, $3, $4, $5) RETURNING id`,
      [a.tenantId, values.itemId ?? itemKgA, values.purchaseItemId ?? null, values.receiptItemId ?? null, values.commercialValue],
    )
    const zeroCost = await insertCost({ commercialValue: '0', purchaseItemId: purchaseItemA, receiptItemId: receiptItemA })
    await insertCost({ commercialValue: null })
    await expectFailure(() => insertCost({ commercialValue: '-0.001' }), '23514', /item_cost_history_commercial_value/)
    await expectFailure(() => insertCost({
      itemId: itemPcsA, commercialValue: '1', purchaseItemId: purchaseItemA,
    }), '23514', /UOM_SOURCE_LINEAGE_MISMATCH/)
    await expectFailure(() => insertCost({
      itemId: itemPcsA, commercialValue: '1', receiptItemId: receiptItemA,
    }), '23514', /UOM_SOURCE_LINEAGE_MISMATCH/)
    const costRow = (await pg.query<{ id: string }>('SELECT id FROM item_cost_history WHERE purchase_item_id = $1', [purchaseItemA])).rows[0]
    await expectFailure(() => pg.query("UPDATE item_cost_history SET commercial_value = 1 WHERE id = $1", [costRow.id]),
      '23514', /UOM_SNAPSHOT_IMMUTABLE/)
    expect(zeroCost.rows).toHaveLength(1)

    // Stock movement source lineage: wrong item fails, matching item passes.
    const movement = (itemId: string, lineage: { sale?: string; purchase?: string; receipt?: string }) => pg.query(
      `INSERT INTO stock_movements (tenant_id, branch_id, warehouse_id, item_id, type, quantity,
          sale_item_id, purchase_item_id, purchase_receipt_item_id)
       VALUES ($1, $2, $3, $4, 'in', 1.000, $5, $6, $7) RETURNING id`,
      [a.tenantId, a.branchId, a.warehouseId, itemId, lineage.sale ?? null, lineage.purchase ?? null, lineage.receipt ?? null],
    )
    await expectFailure(() => movement(itemKgA, { sale: saleItemPcsA }), '23514', /UOM_SOURCE_LINEAGE_MISMATCH/)
    await expectFailure(() => movement(itemPcsA, { purchase: purchaseItemA }), '23514', /UOM_SOURCE_LINEAGE_MISMATCH/)
    await expectFailure(() => movement(itemPcsA, { receipt: receiptItemA }), '23514', /UOM_SOURCE_LINEAGE_MISMATCH/)
    await movement(itemKgA, { sale: saleItemKgA, purchase: purchaseItemA, receipt: receiptItemA })

    // Purchase item lineage: original, PO line and receipt line must name the same item.
    const purchaseLine = (itemId: string, lineage: { original?: string; po?: string; receipt?: string }) => pg.query(
      `INSERT INTO purchase_items (tenant_id, purchase_id, item_id, item_name, quantity, unit_price, total,
          original_purchase_item_id, purchase_order_item_id, purchase_receipt_item_id)
       VALUES ($1, $2, $3, 'Lineage', 1.000, 1.000, 1.000, $4, $5, $6) RETURNING id`,
      [a.tenantId, purchaseA, itemId, lineage.original ?? null, lineage.po ?? null, lineage.receipt ?? null],
    )
    await expectFailure(() => purchaseLine(itemPcsA, { original: purchaseItemA }), '23514', /UOM_SOURCE_LINEAGE_MISMATCH/)
    await expectFailure(() => purchaseLine(itemPcsA, { po: poLineA }), '23514', /UOM_SOURCE_LINEAGE_MISMATCH/)
    await expectFailure(() => purchaseLine(itemPcsA, { receipt: receiptItemA }), '23514', /UOM_SOURCE_LINEAGE_MISMATCH/)
    await purchaseLine(itemKgA, { original: purchaseItemA, po: poLineA, receipt: receiptItemA })

    // Serial movement lineage: serial must exist and belong to the linked purchase item.
    const serialPurchaseItem = (await pg.query<{ id: string }>(
      `INSERT INTO purchase_items (tenant_id, purchase_id, item_id, item_name, quantity, unit_price, total)
       VALUES ($1, $2, $3, 'Serial Device', 1.000, 6.000, 6.000) RETURNING id`,
      [a.tenantId, purchaseA, itemSerialA],
    )).rows[0].id
    const serialMovement = (serialId: string, purchaseItemId: string | null, receiptItemId: string | null) => pg.query(
      `INSERT INTO serial_number_movements (tenant_id, serial_number_id, to_status,
          purchase_item_id, purchase_receipt_item_id)
       VALUES ($1, $2, 'sold', $3, $4) RETURNING id`,
      [a.tenantId, serialId, purchaseItemId, receiptItemId],
    )
    await expectFailure(() => serialMovement(serialA, purchaseItemA, null), '23514', /UOM_SERIAL_LINEAGE_MISMATCH/)
    await expectFailure(() => serialMovement(serialA, null, receiptItemA), '23514', /UOM_SERIAL_LINEAGE_MISMATCH/)
    await expectFailure(() => serialMovement(crypto.randomUUID(), null, null), '23514', /UOM_SERIAL_LINEAGE_MISMATCH/)
    await serialMovement(serialA, serialPurchaseItem, null)
  })

  it('protects PO command evidence and keeps command uniqueness across cancellation', async () => {
    const commandId = crypto.randomUUID()
    const insertPurchase = (input: {
      id?: string
      no: string
      orderId?: string | null
      commandId?: string | null
      actorId?: string | null
      hash?: string | null
      result?: string | null
    }) => pg.query<{ id: string }>(
      `INSERT INTO purchases (tenant_id, purchase_no, purchase_order_id, supplier_id, warehouse_id, branch_id,
          po_command_id, po_command_actor_id, po_command_hash, po_command_result)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb) RETURNING id`,
      [
        a.tenantId, input.no, input.orderId === undefined ? poA : input.orderId, a.supplierId, a.warehouseId, a.branchId,
        input.commandId ?? null, input.actorId ?? null, input.hash ?? null, input.result ?? null,
      ],
    )
    await expectFailure(() => insertPurchase({ no: 'CMD-BAD-1', commandId: crypto.randomUUID() }),
      '23514', /UOM_PO_COMMAND_INVALID/)
    await expectFailure(() => insertPurchase({ no: 'CMD-BAD-2', orderId: null, commandId: crypto.randomUUID(), actorId: a.userId, hash: 'h', result: '{}' }),
      '23514', /UOM_PO_COMMAND_INVALID/)
    await expectFailure(() => insertPurchase({ no: 'CMD-BAD-3', commandId: crypto.randomUUID(), actorId: b.userId, hash: 'h', result: '{}' }),
      '23514', /UOM_PO_COMMAND_INVALID/)
    await expectFailure(() => insertPurchase({ no: 'CMD-BAD-4', commandId: crypto.randomUUID(), actorId: a.userId, hash: 'h', result: '[]' }),
      '23514', /UOM_PO_COMMAND_INVALID/)

    const first = await insertPurchase({
      no: 'CMD-OK-1', commandId, actorId: a.userId, hash: 'hash-1', result: '{"ok":true}',
    })
    await expectFailure(() => insertPurchase({
      no: 'CMD-DUP-1', commandId, actorId: a.userId, hash: 'hash-1', result: '{"ok":true}',
    }), '23505', /purchases_po_command_key/)
    await expectFailure(() => pg.query("UPDATE purchases SET po_command_hash = 'changed' WHERE id = $1", [first.rows[0].id]),
      '23514', /UOM_PO_COMMAND_IMMUTABLE/)
    await pg.query("UPDATE purchases SET status = 'cancelled' WHERE id = $1", [first.rows[0].id])
    await expectFailure(() => insertPurchase({
      no: 'CMD-DUP-2', commandId, actorId: a.userId, hash: 'hash-2', result: '{"ok":true}',
    }), '23505', /purchases_po_command_key/)
  })

  it('checks pricing basis, split allocation and physical split serial counts', async () => {
    const insertSaleLine = (input: {
      saleId?: string
      itemId?: string
      quantity: string
      baseQuantity?: string | null
      pricingBaseAmount?: string | null
      partId?: string | null
      partLineId?: string | null
      orderItemId?: string | null
      serialIds?: string | null
      name?: string
      snapshot?: {
        mappingId: string
        unitCode: string
        baseUnitCode: string
        factor: string
        increment: string
        version: number
      }
    }) => {
      const itemId = input.itemId ?? itemKgA
      const snapshot = input.snapshot ?? (input.baseQuantity == null
        ? { mappingId: null, unitCode: null, baseUnitCode: null, factor: null, increment: null, version: null }
        : itemId === itemPcsA
          ? { mappingId: basePcsMapping, unitCode: 'pcs', baseUnitCode: 'pcs', factor: '1', increment: '0.0010', version: 1 }
          : { mappingId: baseKgMapping, unitCode: 'kg', baseUnitCode: 'kg', factor: '1', increment: '0.0010', version: 1 })
      return pg.query(
        `INSERT INTO sale_items (tenant_id, sale_id, item_id, item_name, quantity, unit_price, total,
            base_quantity, pricing_base_amount, restaurant_bill_part_id, serial_number_ids,
            restaurant_branch_id, restaurant_order_id, restaurant_bill_part_line_id, restaurant_order_item_id,
            item_unit_id, unit_code, base_unit_code, conversion_factor, quantity_increment, unit_version, line_cogs)
         VALUES ($1, $2, $3, $4, $5, 5.000, 10.000, $6, $7, $8, $9::jsonb, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20)
         RETURNING id`,
        [
          a.tenantId, input.saleId ?? saleA, itemId, input.name ?? 'Split Line',
          input.quantity, input.baseQuantity ?? null, input.pricingBaseAmount ?? null,
          input.partId ?? null, input.serialIds ?? null,
          input.partId ? a.branchId : null, input.partId ? restaurantOrderA : null,
          input.partLineId ?? null, input.orderItemId ?? null,
          snapshot.mappingId, snapshot.unitCode, snapshot.baseUnitCode, snapshot.factor, snapshot.increment,
          snapshot.version, snapshot.mappingId ? '1.000' : null,
        ],
      )
    }
    await expectFailure(() => insertSaleLine({ quantity: '1.000', pricingBaseAmount: '-0.001' }),
      '23514', /sale_items_pricing_basis/)
    await insertSaleLine({ quantity: '1.000', pricingBaseAmount: '5.000' })

    const extraOrderItem = (await pg.query<{ id: string }>(
      `INSERT INTO restaurant_order_items (tenant_id, order_id, item_id, item_name, quantity, unit_price)
       VALUES ($1, $2, $3, 'Extra Order Item', 1, 5.000) RETURNING id`,
      [a.tenantId, restaurantOrderA, itemKgA],
    )).rows[0].id
    const insertPartLine = (allocatedBaseQuantity: string) => pg.query(
      `INSERT INTO restaurant_bill_part_lines (tenant_id, branch_id, order_id, part_id, restaurant_order_item_id,
          quantity_numerator, quantity_denominator, posting_quantity, gross_amount, discount_amount, tax_amount,
          tax_breakdown, total, allocated_cost, allocated_base_quantity)
       VALUES ($1, $2, $3, $4, $5, 1, 2, 1.000, 5.000, 0, 0, '{}'::jsonb, 5.000, 5.000, $6)`,
      [a.tenantId, a.branchId, restaurantOrderA, restaurantPartA, extraOrderItem, allocatedBaseQuantity],
    )
    await expectFailure(() => insertPartLine('-0.001'), '23514', /allocated_base_quantity_check/)
    await insertPartLine('0.500')

    // Physical split serial counts: the base quantity is authoritative over the commercial quantity.
    expect(splitPartLines).toHaveLength(2)
    expect(new Set(splitPartLines.map((line) => line.restaurant_order_item_id)))
      .toEqual(new Set([restaurantOrderItemA, restaurantOrderItemB]))
    await expectFailure(() => insertSaleLine({
      saleId: splitSaleA, quantity: '2.000', baseQuantity: '2.000', partId: restaurantPartA,
      partLineId: splitPartLines[0].id, orderItemId: splitPartLines[0].restaurant_order_item_id,
      serialIds: '["s1","s2","s3"]',
    }), '23514', /SPLIT_SERIAL_MISMATCH/)
    await expectFailure(() => insertSaleLine({
      saleId: splitSaleA, quantity: '2.000', baseQuantity: '2.000', partId: restaurantPartA,
      partLineId: splitPartLines[0].id, orderItemId: splitPartLines[0].restaurant_order_item_id,
      serialIds: '["s1","s1"]',
    }), '23514', /SPLIT_SERIAL_MISMATCH/)
    // Two serials for base_quantity 2 match even though the commercial quantity is also two.
    await insertSaleLine({
      saleId: splitSaleA, quantity: '2.000', baseQuantity: '2.000', partId: restaurantPartA,
      partLineId: splitPartLines[0].id, orderItemId: splitPartLines[0].restaurant_order_item_id,
      serialIds: '["s1","s2"]', name: 'Split Serial Line',
    })

    // Commercial qty 1 with conversion factor 2 (base_quantity 2) must carry 2 distinct serials.
    const secondSplitLine = splitPartLines[1]
    const secondSplitItemId = secondSplitLine.restaurant_order_item_id === restaurantOrderItemB ? itemPcsA : itemKgA
    const secondSplitBaseUnitCode = secondSplitItemId === itemPcsA ? 'pcs' : 'kg'
    const packUnitId = (await pg.query<{ id: string }>(
      `INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar)
       VALUES ($1, 'pack2', 'Pack of 2', 'عبوة من 2') RETURNING id`,
      [a.tenantId],
    )).rows[0].id
    const pack2Mapping = (await insertMapping({
      itemId: secondSplitItemId,
      unitId: packUnitId,
      factor: '2',
      increment: '1.0000',
    })).rows[0].id
    const pack2Snapshot = {
      mappingId: pack2Mapping,
      unitCode: 'pack2',
      baseUnitCode: secondSplitBaseUnitCode,
      factor: '2',
      increment: '1.0000',
      version: 1,
    }
    await expectFailure(() => insertSaleLine({
      saleId: splitSaleA, itemId: secondSplitItemId, quantity: '1.000', baseQuantity: '2.000',
      partId: restaurantPartA, partLineId: secondSplitLine.id,
      orderItemId: secondSplitLine.restaurant_order_item_id,
      serialIds: '["s1"]', snapshot: pack2Snapshot,
    }), '23514', /SPLIT_SERIAL_MISMATCH/)
    await expectFailure(() => insertSaleLine({
      saleId: splitSaleA, itemId: secondSplitItemId, quantity: '1.000', baseQuantity: '2.000',
      partId: restaurantPartA, partLineId: secondSplitLine.id,
      orderItemId: secondSplitLine.restaurant_order_item_id,
      serialIds: '["s1","s1"]', snapshot: pack2Snapshot,
    }), '23514', /SPLIT_SERIAL_MISMATCH/)
    await insertSaleLine({
      saleId: splitSaleA, itemId: secondSplitItemId, quantity: '1.000', baseQuantity: '2.000',
      partId: restaurantPartA, partLineId: secondSplitLine.id,
      orderItemId: secondSplitLine.restaurant_order_item_id,
      serialIds: '["s1","s2"]', snapshot: pack2Snapshot, name: 'Split Base Serial Line',
    })
  })

  it('accepts signed return snapshots when quantity and base quantity agree in sign', async () => {
    const insertSale = (quantity: string, baseQuantity: string, name: string) => pg.query(
      `INSERT INTO sale_items (tenant_id, sale_id, item_id, item_name, quantity, unit_price, total,
          item_unit_id, unit_code, base_unit_code, conversion_factor, quantity_increment, unit_version, base_quantity, line_cogs)
       VALUES ($1, $2, $3, $4, $5, 1.000, $5, $6, 'kg', 'kg', 1, 0.0010, 1, $7, 1.000) RETURNING id`,
      [a.tenantId, saleA, itemKgA, name, quantity, baseKgMapping, baseQuantity],
    )
    await expectFailure(() => insertSale('-1.000', '-1.000', 'Unlinked Return Sale'),
      '23514', /UOM_SOURCE_LINEAGE_MISMATCH/)
    await expectFailure(() => insertSale('1.000', '-1.000', 'Mismatched Issue Sale'),
      '23514', /sale_items_uom_values/)

    const insertPurchase = (quantity: string, baseQuantity: string, name: string) => pg.query(
      `INSERT INTO purchase_items (tenant_id, purchase_id, item_id, item_name, quantity, unit_price, total,
          item_unit_id, unit_code, base_unit_code, conversion_factor, quantity_increment, unit_version, base_quantity)
       VALUES ($1, $2, $3, $4, $5, 1.000, $5, $6, 'kg', 'kg', 1, 0.0010, 1, $7) RETURNING id`,
      [a.tenantId, purchaseA, itemKgA, name, quantity, baseKgMapping, baseQuantity],
    )
    await insertPurchase('-1.000', '-1.000', 'Signed Return Purchase')
    await expectFailure(() => insertPurchase('-1.000', '1.000', 'Mismatched Return Purchase'),
      '23514', /purchase_items_uom_values/)
    await expectFailure(() => insertPurchase('1.000', '-1.000', 'Mismatched Issue Purchase'),
      '23514', /purchase_items_uom_values/)
  })

  it('enforces barcode and PLU claims including same-item non-base mappings', async () => {
    const itemWithCode = await createLegacyItem(pg, a.tenantId, {
      name: 'Barcode Guard Item', unit: 'pcs', barcode: 'BC-GUARD-1', pluCode: 'PLU-GUARD-1',
    })
    const insertBarcodeMapping = (unitId: string, barcode: string) => pg.query<{ id: string }>(
      `INSERT INTO item_units (tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
          is_base, allow_purchase, allow_sale, allow_consumption, barcode, is_active, version)
       VALUES ($1, $2, $3, 12, 1.0000, false, true, true, false, $4, true, 1) RETURNING id`,
      [a.tenantId, itemWithCode, unitId, barcode],
    )
    await expectFailure(() => insertBarcodeMapping(unitCrateA, 'BC-GUARD-1'),
      '23505', /UOM_BARCODE_DUPLICATE/)
    await expectFailure(() => insertBarcodeMapping(unitCrateA, 'PLU-GUARD-1'),
      '23505', /UOM_BARCODE_DUPLICATE/)
    const nonBase = (await insertBarcodeMapping(unitCrateA, 'BC-MAP-1')).rows[0].id
    await expectFailure(() => pg.query("UPDATE items SET barcode = 'BC-MAP-1' WHERE id = $1", [itemWithCode]),
      '23505', /UOM_BARCODE_DUPLICATE/)
    const baseMapping = (await pg.query<{ id: string }>(
      'SELECT id FROM item_units WHERE tenant_id = $1 AND item_id = $2 AND is_base', [a.tenantId, itemWithCode],
    )).rows[0].id
    await pg.query("UPDATE item_units SET barcode = 'BC-GUARD-1' WHERE id = $1", [baseMapping])
    await expectFailure(() => pg.query("UPDATE item_units SET barcode = 'BC-GUARD-1' WHERE id = $1", [nonBase]),
      '23505', /UOM_BARCODE_DUPLICATE/)
    await pg.query('UPDATE item_units SET selling_price = 7.500 WHERE id = $1', [nonBase])
  })

  it('allows draft and open line edits while freezing confirmed and posted snapshots', async () => {
    const draftPurchaseId = (await pg.query<{ id: string }>(
      `INSERT INTO purchases (tenant_id, purchase_no, supplier_id, warehouse_id, branch_id, status)
       VALUES ($1, 'PUR-DRAFT-G', $2, $3, $4, 'draft') RETURNING id`,
      [a.tenantId, a.supplierId, a.warehouseId, a.branchId],
    )).rows[0].id
    const draftPurchaseLine = (await pg.query<{ id: string }>(
      `INSERT INTO purchase_items (tenant_id, purchase_id, item_id, item_name, quantity, unit_price, total,
          item_unit_id, unit_code, base_unit_code, conversion_factor, quantity_increment, unit_version, base_quantity)
       VALUES ($1, $2, $3, 'Draft Purchase Line', 2.000, 1.000, 2.000, $4, 'kg', 'kg', 1, 0.0010, 1, 2.000)
       RETURNING id`,
      [a.tenantId, draftPurchaseId, itemKgA, baseKgMapping],
    )).rows[0].id
    await pg.query('UPDATE purchase_items SET base_quantity = 3.000 WHERE id = $1', [draftPurchaseLine])
    await pg.query("UPDATE purchases SET status = 'pending' WHERE id = $1", [draftPurchaseId])
    await expectFailure(() => pg.query('UPDATE purchase_items SET base_quantity = 4.000 WHERE id = $1', [draftPurchaseLine]),
      '23514', /UOM_SNAPSHOT_IMMUTABLE/)
    await expectFailure(() => pg.query('UPDATE purchase_items SET stock_posted = true WHERE id = $1', [draftPurchaseLine]),
      '23514', /UOM_SNAPSHOT_IMMUTABLE/)
    const validEvidence = JSON.stringify({
      currency: 'KWD', subtotal: '2.000', discounts: { line: '0.000', document: '0.000' },
      netSubtotal: '2.000', taxComponents: [], total: '2.000', eligibleCost: '2.000',
    })
    await expectFailure(() => pg.query('UPDATE purchase_items SET allocated_components = $2::jsonb WHERE id = $1', [draftPurchaseLine, validEvidence]),
      '23514', /UOM_SNAPSHOT_IMMUTABLE/)

    const quotationId = (await pg.query<{ id: string }>(
      `INSERT INTO supplier_quotations (tenant_id, quotation_no, supplier_id, status)
       VALUES ($1, 'SQ-GATE-1', $2, 'draft') RETURNING id`,
      [a.tenantId, a.supplierId],
    )).rows[0].id
    const quotationLine = (await pg.query<{ id: string }>(
      `INSERT INTO supplier_quotation_items (tenant_id, quotation_id, item_id, item_name, quantity, unit_price, total,
          item_unit_id, unit_code, base_unit_code, conversion_factor, quantity_increment, unit_version, base_quantity)
       VALUES ($1, $2, $3, 'Draft Quote Line', 2.000, 1.000, 2.000, $4, 'kg', 'kg', 1, 0.0010, 1, 2.000)
       RETURNING id`,
      [a.tenantId, quotationId, itemKgA, baseKgMapping],
    )).rows[0].id
    await pg.query("UPDATE supplier_quotation_items SET unit_code = 'box' WHERE id = $1", [quotationLine])
    await pg.query("UPDATE supplier_quotations SET status = 'received' WHERE id = $1", [quotationId])
    await pg.query("UPDATE supplier_quotation_items SET unit_code = 'kg' WHERE id = $1", [quotationLine])
    await pg.query("UPDATE supplier_quotations SET status = 'awarded' WHERE id = $1", [quotationId])
    await expectFailure(() => pg.query("UPDATE supplier_quotation_items SET unit_code = 'box' WHERE id = $1", [quotationLine]),
      '23514', /UOM_SNAPSHOT_IMMUTABLE/)

    const orderId = (await pg.query<{ id: string }>(
      `INSERT INTO sales_orders (tenant_id, order_no, warehouse_id, customer_id, subtotal, total)
       VALUES ($1, 'SO-GATE-1', $2, $3, 2.000, 2.000) RETURNING id`,
      [a.tenantId, a.warehouseId, a.customerId],
    )).rows[0].id
    const orderLine = (await pg.query<{ id: string }>(
      `INSERT INTO sales_order_items (tenant_id, sales_order_id, item_id, item_name, quantity, unit_price, total,
          item_unit_id, unit_code, base_unit_code, conversion_factor, quantity_increment, unit_version, base_quantity)
       VALUES ($1, $2, $3, 'Draft Order Line', 2.000, 1.000, 2.000, $4, 'kg', 'kg', 1, 0.0010, 1, 2.000)
       RETURNING id`,
      [a.tenantId, orderId, itemKgA, baseKgMapping],
    )).rows[0].id
    await pg.query('UPDATE sales_order_items SET base_quantity = 3.000 WHERE id = $1', [orderLine])
    await pg.query("UPDATE sales_orders SET status = 'confirmed' WHERE id = $1", [orderId])
    await expectFailure(() => pg.query('UPDATE sales_order_items SET base_quantity = 4.000 WHERE id = $1', [orderLine]),
      '23514', /UOM_SNAPSHOT_IMMUTABLE/)

    const openRestaurantOrder = (await pg.query<{ id: string }>(
      `INSERT INTO restaurant_orders (tenant_id, order_no, branch_id, order_type, subtotal, total)
       VALUES ($1, 'RO-GATE-1', $2, 'takeaway', 5.000, 5.000) RETURNING id`,
      [a.tenantId, a.branchId],
    )).rows[0].id
    const restaurantLine = (await pg.query<{ id: string }>(
      `INSERT INTO restaurant_order_items (tenant_id, order_id, item_id, item_name, quantity, unit_price,
          item_unit_id, unit_code, base_unit_code, conversion_factor, quantity_increment, unit_version, base_quantity)
       VALUES ($1, $2, $3, 'Open Restaurant Line', 2, 5.000, $4, 'kg', 'kg', 1, 0.0010, 1, 2.000)
       RETURNING id`,
      [a.tenantId, openRestaurantOrder, itemKgA, baseKgMapping],
    )).rows[0].id
    await pg.query('UPDATE restaurant_order_items SET pricing_base_amount = 5.000 WHERE id = $1', [restaurantLine])
    await pg.query("UPDATE restaurant_orders SET status = 'closed' WHERE id = $1", [openRestaurantOrder])
    await expectFailure(() => pg.query('UPDATE restaurant_order_items SET pricing_base_amount = 6.000 WHERE id = $1', [restaurantLine]),
      '23514', /UOM_SNAPSHOT_IMMUTABLE/)
  })

  it('requires applicable structured COGS and protects them from tampering', async () => {
    const issueLine = (input: { name: string; lineCogs?: string | null; returnedCogs?: string | null }) => pg.query<{ id: string }>(
      `INSERT INTO sale_items (tenant_id, sale_id, item_id, item_name, quantity, unit_price, total,
          item_unit_id, unit_code, base_unit_code, conversion_factor, quantity_increment, unit_version, base_quantity,
          line_cogs, returned_cogs)
       VALUES ($1, $2, $3, $4, 2.000, 1.000, 2.000, $5, 'kg', 'kg', 1, 0.0010, 1, 2.000, $6, $7)
       RETURNING id`,
      [a.tenantId, saleA, itemKgA, input.name, baseKgMapping, input.lineCogs ?? null, input.returnedCogs ?? null],
    )
    await expectFailure(() => issueLine({ name: 'Missing Issue Cogs' }), '23514', /sale_items_cogs/)
    await expectFailure(() => issueLine({ name: 'Issue With Returned Cogs', returnedCogs: '1.000' }), '23514', /sale_items_cogs/)
    await expectFailure(() => issueLine({ name: 'Issue With Both Cogs', lineCogs: '1.000', returnedCogs: '1.000' }), '23514', /sale_items_cogs/)
    const structuredSale = (await issueLine({ name: 'Structured Sale Costs', lineCogs: '2.000' })).rows[0].id
    await expectFailure(() => pg.query('UPDATE sale_items SET quantity = 3.000 WHERE id = $1', [structuredSale]),
      '23514', /UOM_SNAPSHOT_IMMUTABLE/)
    await expectFailure(() => pg.query('UPDATE sale_items SET unit_price = 2.000 WHERE id = $1', [structuredSale]),
      '23514', /UOM_SNAPSHOT_IMMUTABLE/)
    await expectFailure(() => pg.query('UPDATE sale_items SET pricing_base_amount = 5.000 WHERE id = $1', [structuredSale]),
      '23514', /UOM_SNAPSHOT_IMMUTABLE/)
    await expectFailure(() => pg.query('UPDATE sale_items SET line_cogs = 1.000 WHERE id = $1', [structuredSale]),
      '23514', /UOM_SNAPSHOT_IMMUTABLE/)
    await expectFailure(() => pg.query('UPDATE sale_items SET returned_cogs = 1.000 WHERE id = $1', [structuredSale]),
      '23514', /UOM_SNAPSHOT_IMMUTABLE/)

    const returnSale = (await pg.query<{ id: string }>(
      `INSERT INTO sales (tenant_id, invoice_no, branch_id, original_branch_id, is_return, return_against)
       VALUES ($1, 'RET-C-1', $2, $2, true, $3) RETURNING id`,
      [a.tenantId, a.branchId, saleA],
    )).rows[0].id
    const returnLine = (input: { name: string; lineCogs?: string; returnedCogs?: string },
      source: string | null = structuredSale, base = '-2.000') => pg.query<{ id: string }>(
      `INSERT INTO sale_items (tenant_id, sale_id, item_id, item_name, quantity, unit_price, total,
          original_sale_item_id, item_unit_id, unit_code, base_unit_code, conversion_factor,
          quantity_increment, unit_version, base_quantity, line_cogs, returned_cogs)
       VALUES ($1, $2, $3, $4, -2.000, 1.000, -2.000, $5, $6, 'kg', 'kg', 1, 0.0010, 1, $9, $7, $8)
       RETURNING id`,
      [a.tenantId, returnSale, itemKgA, input.name, source, baseKgMapping, input.lineCogs ?? null, input.returnedCogs ?? null, base],
    )
    await expectFailure(() => returnLine({ name: 'No Original', lineCogs: '1.000' }, null),
      '23514', /UOM_SOURCE_LINEAGE_MISMATCH/)
    await expectFailure(() => returnLine({ name: 'Wrong Item', returnedCogs: '1.000' }, saleItemPcsA),
      '23514', /UOM_SOURCE_LINEAGE_MISMATCH/)
    await expectFailure(() => returnLine({ name: 'Wrong Sign', returnedCogs: '1.000' }, structuredSale, '2.000'),
      '23514', /sale_items_uom_values/)
    await expectFailure(() => returnLine({ name: 'Missing Return Cogs' }), '23514', /sale_items_cogs/)
    await expectFailure(() => returnLine({ name: 'Return With Line Cogs', lineCogs: '1.000' }), '23514', /sale_items_cogs/)
    const structuredReturn = (await returnLine({ name: 'Structured Return Costs', returnedCogs: '2.000' })).rows[0].id
    await expectFailure(() => pg.query('UPDATE sale_items SET quantity = -3.000 WHERE id = $1', [structuredReturn]),
      '23514', /UOM_SNAPSHOT_IMMUTABLE/)
    await expectFailure(() => pg.query('UPDATE sale_items SET original_sale_item_id = $2 WHERE id = $1',
      [structuredReturn, saleItemKgA]), '23514', /UOM_SNAPSHOT_IMMUTABLE/)
    await expectFailure(() => pg.query('UPDATE sales SET return_against = NULL, original_branch_id = NULL WHERE id = $1',
      [returnSale]), '23514', /UOM_SOURCE_LINEAGE_MISMATCH/)

    // Legacy lines remain accepted with both COGS columns null, but not with both set.
    await pg.query(
      `INSERT INTO sale_items (tenant_id, sale_id, item_id, item_name, quantity, unit_price, total)
       VALUES ($1, $2, $3, 'Legacy No Cogs', 1.000, 1.000, 1.000)`,
      [a.tenantId, saleA, itemKgA],
    )
    await expectFailure(() => pg.query(
      `INSERT INTO sale_items (tenant_id, sale_id, item_id, item_name, quantity, unit_price, total, line_cogs, returned_cogs)
       VALUES ($1, $2, $3, 'Both Cogs', 1.000, 1.000, 1.000, 1.000, 1.000)`,
      [a.tenantId, saleA, itemKgA],
    ), '23514', /sale_items_cogs/)
  })


  it('leaves legacy lines editable after 0184 while snapshotted lines stay frozen', async () => {
    const legacySale = (await pg.query<{ id: string }>(
      `INSERT INTO sale_items (tenant_id, sale_id, item_id, item_name, quantity, unit_price, total)
       VALUES ($1, $2, $3, 'Legacy Editable', 1.000, 1.000, 1.000) RETURNING id`,
      [a.tenantId, saleA, itemKgA],
    )).rows[0].id
    await pg.query('UPDATE sale_items SET quantity = 2.000, unit_price = 1.500, total = 3.000 WHERE id = $1', [legacySale])
    const saleRow = (await pg.query<{ quantity: string; total: string }>(
      'SELECT quantity::text, total::text FROM sale_items WHERE id = $1', [legacySale])).rows[0]
    expect(saleRow).toEqual({ quantity: '2.000', total: '3.000' })

    await pg.transaction(async (tx) => {
      const legacyOrderItem = (await tx.query<{ id: string }>(
        `INSERT INTO restaurant_order_items (tenant_id, order_id, item_id, item_name, quantity, unit_price)
         VALUES ($1, $2, $3, 'Legacy Order Editable', 1, 5.000) RETURNING id`,
        [a.tenantId, restaurantOrderA, itemKgA],
      )).rows[0].id
      await tx.query("UPDATE restaurant_orders SET status = 'completed' WHERE id = $1", [restaurantOrderA])
      await tx.query('UPDATE restaurant_order_items SET quantity = 3, unit_price = 4.000 WHERE id = $1', [legacyOrderItem])
      const row = (await tx.query<{ quantity: string }>(
        'SELECT quantity::text FROM restaurant_order_items WHERE id = $1', [legacyOrderItem])).rows[0]
      expect(Number(row.quantity)).toBe(3)
      await tx.rollback()
    })

    const snapshotted = (await pg.query<{ id: string }>(
      `INSERT INTO sale_items (tenant_id, sale_id, item_id, item_name, quantity, unit_price, total,
          item_unit_id, unit_code, base_unit_code, conversion_factor, quantity_increment, unit_version, base_quantity, line_cogs)
       VALUES ($1, $2, $3, 'Snapshotted Frozen', 2.000, 1.000, 2.000, $4, 'kg', 'kg', 1, 0.0010, 1, 2.000, 2.000)
       RETURNING id`,
      [a.tenantId, saleA, itemKgA, baseKgMapping],
    )).rows[0].id
    await expectFailure(() => pg.query('UPDATE sale_items SET quantity = 9.000 WHERE id = $1', [snapshotted]),
      '23514', /UOM_SNAPSHOT_IMMUTABLE/)
    await expectFailure(() => pg.query('UPDATE sale_items SET item_unit_id = NULL WHERE id = $1', [snapshotted]),
      '23514')
    // A table without item_unit_id stays guarded.
    const costRow = (await pg.query<{ id: string }>('SELECT id FROM item_cost_history WHERE commercial_value IS NOT NULL LIMIT 1')).rows[0]
    await expectFailure(() => pg.query('UPDATE item_cost_history SET commercial_value = commercial_value + 1 WHERE id = $1', [costRow.id]),
      '23514', /UOM_SNAPSHOT_IMMUTABLE/)
  })

  it('rejects incomplete component evidence objects and accepts complete allocations', async () => {
    const evidence = {
      currency: 'KWD',
      subtotal: '12.000',
      discounts: { line: '0.000', document: '0.000' },
      netSubtotal: '12.000',
      taxComponents: [{ id: 'tax-1', rate: '5.000', accountId: 'acct-1', inclusive: false, amount: '0.600' }],
      total: '12.600',
      eligibleCost: '12.000',
    }
    const json = (value: unknown) => JSON.stringify(value)
    const insertOrderLine = (components: unknown) => pg.query(
      `INSERT INTO purchase_order_items (tenant_id, purchase_order_id, item_id, item_name, quantity, unit_price, total, ordered_components)
       VALUES ($1, $2, $3, 'Component Line', 1.000, 1.000, 1.000, $4::jsonb) RETURNING id`,
      [a.tenantId, poA, itemKgA, json(components)],
    )
    await insertOrderLine(evidence)
    await expectFailure(() => insertOrderLine({}), '23514', /purchase_order_items_components/)
    const missingCost: Record<string, unknown> = { ...evidence }
    delete missingCost.eligibleCost
    await expectFailure(() => insertOrderLine(missingCost), '23514', /purchase_order_items_components/)
    await expectFailure(() => insertOrderLine({ ...evidence, total: '12.6' }), '23514', /purchase_order_items_components/)
    await expectFailure(() => insertOrderLine({
      ...evidence, taxComponents: [{ ...evidence.taxComponents[0], accountId: '' }],
    }), '23514', /purchase_order_items_components/)
    const nullableAccount = { ...evidence, taxComponents: [{ ...evidence.taxComponents[0], accountId: null }] }
    await insertOrderLine(nullableAccount)
    const missingAccount = { ...evidence.taxComponents[0] } as Record<string, unknown>
    delete missingAccount.accountId
    await expectFailure(() => insertOrderLine({
      ...evidence, taxComponents: [missingAccount],
    }), '23514', /purchase_order_items_components/)
    await expectFailure(() => insertOrderLine({
      ...evidence, taxComponents: [{ ...evidence.taxComponents[0], accountId: 42 }],
    }), '23514', /purchase_order_items_components/)

    const insertReceiptLine = (components: unknown) => pg.query(
      `INSERT INTO purchase_receipt_items (tenant_id, receipt_id, item_id, item_name, quantity_received,
          quantity_accepted, quantity_rejected, received_components, accepted_components)
       VALUES ($1, $2, $3, 'Component Receipt', 1.000, 1.000, 0.000, $4::jsonb, $4::jsonb) RETURNING id`,
      [a.tenantId, receiptA, itemKgA, json(components)],
    )
    await insertReceiptLine(evidence)
    await insertReceiptLine(nullableAccount)
    await expectFailure(() => insertReceiptLine({}), '23514', /purchase_receipt_items_components/)
    await expectFailure(() => insertReceiptLine({ ...evidence, taxComponents: [missingAccount] }),
      '23514', /purchase_receipt_items_components/)

    const insertPurchaseLine = (components: unknown) => pg.query(
      `INSERT INTO purchase_items (tenant_id, purchase_id, item_id, item_name, quantity, unit_price, total, allocated_components)
       VALUES ($1, $2, $3, 'Component Purchase', 1.000, 1.000, 1.000, $4::jsonb) RETURNING id`,
      [a.tenantId, purchaseA, itemKgA, json(components)],
    )
    await insertPurchaseLine(evidence)
    await insertPurchaseLine(nullableAccount)
    await expectFailure(() => insertPurchaseLine({}), '23514', /purchase_items_components/)
    await expectFailure(() => insertPurchaseLine({ ...evidence, taxComponents: [missingAccount] }),
      '23514', /purchase_items_components/)
  })

  it('enforces item-match lineage for sale order items and receipt purchase order items', async () => {
    const orderId = (await pg.query<{ id: string }>(
      `INSERT INTO sales_orders (tenant_id, order_no, warehouse_id, customer_id, subtotal, total)
       VALUES ($1, 'SO-LINEAGE-1', $2, $3, 2.000, 2.000) RETURNING id`,
      [a.tenantId, a.warehouseId, a.customerId],
    )).rows[0].id
    const orderItemPcs = (await pg.query<{ id: string }>(
      `INSERT INTO sales_order_items (tenant_id, sales_order_id, item_id, item_name, quantity, unit_price, total)
       VALUES ($1, $2, $3, 'Order Item Pcs', 1.000, 1.000, 1.000) RETURNING id`,
      [a.tenantId, orderId, itemPcsA],
    )).rows[0].id
    await expectFailure(() => pg.query(
      `INSERT INTO sale_items (tenant_id, sale_id, item_id, item_name, quantity, unit_price, total, sales_order_item_id)
       VALUES ($1, $2, $3, 'Wrong Order Item Sale', 1.000, 1.000, 1.000, $4)`,
      [a.tenantId, saleA, itemKgA, orderItemPcs],
    ), '23514', /UOM_SOURCE_LINEAGE_MISMATCH/)
    await pg.query(
      `INSERT INTO sale_items (tenant_id, sale_id, item_id, item_name, quantity, unit_price, total, sales_order_item_id)
       VALUES ($1, $2, $3, 'Matching Order Item Sale', 1.000, 1.000, 1.000, $4)`,
      [a.tenantId, saleA, itemPcsA, orderItemPcs],
    )

    await expectFailure(() => pg.query(
      `INSERT INTO purchase_receipt_items (tenant_id, receipt_id, purchase_order_item_id, item_id, item_name,
          quantity_received, quantity_accepted, quantity_rejected)
       VALUES ($1, $2, $3, $4, 'Wrong Receipt Item', 1.000, 1.000, 0.000)`,
      [a.tenantId, receiptA, poLineA, itemPcsA],
    ), '23514', /UOM_SOURCE_LINEAGE_MISMATCH/)
    await pg.query(
      `INSERT INTO purchase_receipt_items (tenant_id, receipt_id, purchase_order_item_id, item_id, item_name,
          quantity_received, quantity_accepted, quantity_rejected)
       VALUES ($1, $2, $3, $4, 'Matching Receipt Item', 1.000, 1.000, 0.000)`,
      [a.tenantId, receiptA, poLineA, itemKgA],
    )

    const otherPo = (await pg.query<{ id: string }>(
      `INSERT INTO purchase_orders (tenant_id, order_no, supplier_id, warehouse_id, branch_id)
       VALUES ($1, 'PO-C-2', $2, $3, $4) RETURNING id`,
      [a.tenantId, a.supplierId, a.warehouseId, a.branchId],
    )).rows[0].id
    const otherPoLine = (await pg.query<{ id: string }>(
      `INSERT INTO purchase_order_items (tenant_id, purchase_order_id, item_id, item_name, quantity, unit_price, total)
       VALUES ($1, $2, $3, 'Flour A', 5.000, 1.200, 6.000) RETURNING id`,
      [a.tenantId, otherPo, itemKgA],
    )).rows[0].id
    await expectFailure(() => pg.query(
      `INSERT INTO purchase_receipt_items (tenant_id, receipt_id, purchase_order_item_id, item_id, item_name,
          quantity_received, quantity_accepted, quantity_rejected)
       VALUES ($1, $2, $3, $4, 'Other PO Receipt Item', 1.000, 1.000, 0.000)`,
      [a.tenantId, receiptA, otherPoLine, itemKgA],
    ), '23514', /UOM_SOURCE_LINEAGE_MISMATCH/)
    await expectFailure(() => pg.query(
      'UPDATE purchase_receipts SET purchase_order_id = $2 WHERE id = $1',
      [receiptA, otherPo],
    ), '23514', /UOM_SOURCE_LINEAGE_MISMATCH/)
  })

  it('freezes accepted commercial inputs on structured lines while draft and open documents remain editable', async () => {
    const po = (await pg.query<{ id: string }>(
      `INSERT INTO purchase_orders (tenant_id, order_no, supplier_id, warehouse_id, branch_id)
       VALUES ($1, 'PO-IMM-1', $2, $3, $4) RETURNING id`,
      [a.tenantId, a.supplierId, a.warehouseId, a.branchId],
    )).rows[0].id
    const poLine = (await pg.query<{ id: string }>(
      `INSERT INTO purchase_order_items (tenant_id, purchase_order_id, item_id, item_name, quantity,
          received_quantity, unit_price, total,
          item_unit_id, unit_code, base_unit_code, conversion_factor, quantity_increment, unit_version, base_quantity)
       VALUES ($1, $2, $3, 'Immutable PO Line', 2.000, 0.000, 1.200, 2.400, $4, 'kg', 'kg', 1, 0.0010, 1, 2.000)
       RETURNING id`,
      [a.tenantId, po, itemKgA, baseKgMapping],
    )).rows[0].id
    await pg.query('UPDATE purchase_order_items SET quantity = 3.000, base_quantity = 3.000 WHERE id = $1', [poLine])
    await pg.query("UPDATE purchase_orders SET status = 'confirmed' WHERE id = $1", [po])
    await expectFailure(() => pg.query('UPDATE purchase_order_items SET quantity = 4.000 WHERE id = $1', [poLine]),
      '23514', /UOM_SNAPSHOT_IMMUTABLE/)
    await expectFailure(() => pg.query('UPDATE purchase_order_items SET unit_price = 2.000 WHERE id = $1', [poLine]),
      '23514', /UOM_SNAPSHOT_IMMUTABLE/)
    // Progress counters remain mutable after acceptance.
    await pg.query('UPDATE purchase_order_items SET received_quantity = 1.000, received_base_quantity = 1.000 WHERE id = $1', [poLine])

    const so = (await pg.query<{ id: string }>(
      `INSERT INTO sales_orders (tenant_id, order_no, warehouse_id, customer_id, subtotal, total)
       VALUES ($1, 'SO-IMM-1', $2, $3, 2.000, 2.000) RETURNING id`,
      [a.tenantId, a.warehouseId, a.customerId],
    )).rows[0].id
    const soLine = (await pg.query<{ id: string }>(
      `INSERT INTO sales_order_items (tenant_id, sales_order_id, item_id, item_name, quantity, unit_price, total,
          item_unit_id, unit_code, base_unit_code, conversion_factor, quantity_increment, unit_version, base_quantity)
       VALUES ($1, $2, $3, 'Immutable SO Line', 2.000, 1.000, 2.000, $4, 'kg', 'kg', 1, 0.0010, 1, 2.000)
       RETURNING id`,
      [a.tenantId, so, itemKgA, baseKgMapping],
    )).rows[0].id
    await pg.query('UPDATE sales_order_items SET quantity = 3.000, base_quantity = 3.000 WHERE id = $1', [soLine])
    await pg.query("UPDATE sales_orders SET status = 'confirmed' WHERE id = $1", [so])
    await expectFailure(() => pg.query('UPDATE sales_order_items SET quantity = 4.000 WHERE id = $1', [soLine]),
      '23514', /UOM_SNAPSHOT_IMMUTABLE/)
    await expectFailure(() => pg.query('UPDATE sales_order_items SET unit_price = 2.000 WHERE id = $1', [soLine]),
      '23514', /UOM_SNAPSHOT_IMMUTABLE/)

    const quotationId = (await pg.query<{ id: string }>(
      `INSERT INTO supplier_quotations (tenant_id, quotation_no, supplier_id, status)
       VALUES ($1, 'SQ-IMM-1', $2, 'draft') RETURNING id`,
      [a.tenantId, a.supplierId],
    )).rows[0].id
    const quotationLine = (await pg.query<{ id: string }>(
      `INSERT INTO supplier_quotation_items (tenant_id, quotation_id, item_id, item_name, quantity, unit_price, total,
          item_unit_id, unit_code, base_unit_code, conversion_factor, quantity_increment, unit_version, base_quantity)
       VALUES ($1, $2, $3, 'Immutable Quote Line', 2.000, 1.000, 2.000, $4, 'kg', 'kg', 1, 0.0010, 1, 2.000)
       RETURNING id`,
      [a.tenantId, quotationId, itemKgA, baseKgMapping],
    )).rows[0].id
    await pg.query('UPDATE supplier_quotation_items SET quantity = 3.000, base_quantity = 3.000 WHERE id = $1', [quotationLine])
    await pg.query("UPDATE supplier_quotations SET status = 'received' WHERE id = $1", [quotationId])
    await pg.query('UPDATE supplier_quotation_items SET quantity = 4.000, base_quantity = 4.000 WHERE id = $1', [quotationLine])
    await pg.query("UPDATE supplier_quotations SET status = 'awarded' WHERE id = $1", [quotationId])
    await expectFailure(() => pg.query('UPDATE supplier_quotation_items SET quantity = 5.000 WHERE id = $1', [quotationLine]),
      '23514', /UOM_SNAPSHOT_IMMUTABLE/)
    await expectFailure(() => pg.query('UPDATE supplier_quotation_items SET unit_price = 2.000 WHERE id = $1', [quotationLine]),
      '23514', /UOM_SNAPSHOT_IMMUTABLE/)

    const purchase = (await pg.query<{ id: string }>(
      `INSERT INTO purchases (tenant_id, purchase_no, supplier_id, warehouse_id, branch_id, status)
       VALUES ($1, 'PUR-IMM-1', $2, $3, $4, 'draft') RETURNING id`,
      [a.tenantId, a.supplierId, a.warehouseId, a.branchId],
    )).rows[0].id
    const purchaseLine = (await pg.query<{ id: string }>(
      `INSERT INTO purchase_items (tenant_id, purchase_id, item_id, item_name, quantity, unit_price, total,
          item_unit_id, unit_code, base_unit_code, conversion_factor, quantity_increment, unit_version, base_quantity)
       VALUES ($1, $2, $3, 'Immutable Purchase Line', 2.000, 1.000, 2.000, $4, 'kg', 'kg', 1, 0.0010, 1, 2.000)
       RETURNING id`,
      [a.tenantId, purchase, itemKgA, baseKgMapping],
    )).rows[0].id
    await pg.query('UPDATE purchase_items SET quantity = 3.000, base_quantity = 3.000, unit_price = 1.500 WHERE id = $1', [purchaseLine])
    await pg.query("UPDATE purchases SET status = 'pending' WHERE id = $1", [purchase])
    await expectFailure(() => pg.query('UPDATE purchase_items SET quantity = 4.000 WHERE id = $1', [purchaseLine]),
      '23514', /UOM_SNAPSHOT_IMMUTABLE/)
    await expectFailure(() => pg.query('UPDATE purchase_items SET unit_price = 2.000 WHERE id = $1', [purchaseLine]),
      '23514', /UOM_SNAPSHOT_IMMUTABLE/)

    const immReceipt = (await pg.query<{ id: string }>(
      `INSERT INTO purchase_receipts (tenant_id, receipt_no, purchase_order_id, receipt_date, supplier_id, warehouse_id)
       VALUES ($1, 'GRN-IMM-1', $2, '2026-02-02', $3, $4) RETURNING id`,
      [a.tenantId, po, a.supplierId, a.warehouseId],
    )).rows[0].id
    const receiptLine = (await pg.query<{ id: string }>(
      `INSERT INTO purchase_receipt_items (tenant_id, receipt_id, item_id, item_name, quantity_received,
          quantity_accepted, quantity_rejected, base_quantity_received, base_quantity_accepted, base_quantity_rejected,
          unit_price, received_value, accepted_value, item_unit_id, unit_code, base_unit_code, conversion_factor,
          quantity_increment, unit_version)
       VALUES ($1, $2, $3, 'Immutable Receipt Line', 2.000, 2.000, 0.000, 2.000, 2.000, 0.000,
          1.000, 2.000, 2.000, $4, 'kg', 'kg', 1, 0.0010, 1) RETURNING id`,
      [a.tenantId, immReceipt, itemKgA, baseKgMapping],
    )).rows[0].id
    await expectFailure(() => pg.query('UPDATE purchase_receipt_items SET quantity_received = 3.000 WHERE id = $1', [receiptLine]),
      '23514', /UOM_SNAPSHOT_IMMUTABLE/)
    await expectFailure(() => pg.query('UPDATE purchase_receipt_items SET quantity_accepted = 1.000 WHERE id = $1', [receiptLine]),
      '23514', /UOM_SNAPSHOT_IMMUTABLE/)
    await expectFailure(() => pg.query('UPDATE purchase_receipt_items SET quantity_rejected = 1.000 WHERE id = $1', [receiptLine]),
      '23514', /UOM_SNAPSHOT_IMMUTABLE/)
    await expectFailure(() => pg.query('UPDATE purchase_receipt_items SET unit_price = 2.000 WHERE id = $1', [receiptLine]),
      '23514', /UOM_SNAPSHOT_IMMUTABLE/)

    const order = (await pg.query<{ id: string }>(
      `INSERT INTO restaurant_orders (tenant_id, order_no, branch_id, order_type, subtotal, total)
       VALUES ($1, 'RO-IMM-1', $2, 'takeaway', 10.000, 10.000) RETURNING id`,
      [a.tenantId, a.branchId],
    )).rows[0].id
    const orderLine = (await pg.query<{ id: string }>(
      `INSERT INTO restaurant_order_items (tenant_id, order_id, item_id, item_name, quantity, unit_price,
          item_unit_id, unit_code, base_unit_code, conversion_factor, quantity_increment, unit_version, base_quantity)
       VALUES ($1, $2, $3, 'Immutable RO Line', 2, 5.000, $4, 'kg', 'kg', 1, 0.0010, 1, 2.000) RETURNING id`,
      [a.tenantId, order, itemKgA, baseKgMapping],
    )).rows[0].id
    await pg.query('UPDATE restaurant_order_items SET quantity = 3, base_quantity = 3.000, unit_price = 6.000 WHERE id = $1', [orderLine])
    await pg.query("UPDATE restaurant_orders SET status = 'closed' WHERE id = $1", [order])
    await expectFailure(() => pg.query('UPDATE restaurant_order_items SET quantity = 4 WHERE id = $1', [orderLine]),
      '23514', /UOM_SNAPSHOT_IMMUTABLE/)
    await expectFailure(() => pg.query('UPDATE restaurant_order_items SET unit_price = 7.000 WHERE id = $1', [orderLine]),
      '23514', /UOM_SNAPSHOT_IMMUTABLE/)

    const layaway = (await pg.query<{ id: string }>(
      `INSERT INTO layaways (tenant_id, layaway_no, customer_id, subtotal, total, deposit_amount, balance_due)
       VALUES ($1, 'LAY-IMM-1', $2, 2.000, 2.000, 0.000, 2.000) RETURNING id`,
      [a.tenantId, a.customerId],
    )).rows[0].id
    const layawayLine = (await pg.query<{ id: string }>(
      `INSERT INTO layaway_items (tenant_id, layaway_id, item_id, item_name, quantity, unit_price, total,
          item_unit_id, unit_code, base_unit_code, conversion_factor, quantity_increment, unit_version, base_quantity,
          pricing_base_amount)
       VALUES ($1, $2, $3, 'Immutable Layaway Line', 2.000, 1.000, 2.000, $4, 'kg', 'kg', 1, 0.0010, 1, 2.000, 2.000)
       RETURNING id`,
      [a.tenantId, layaway, itemKgA, baseKgMapping],
    )).rows[0].id
    await expectFailure(() => pg.query('UPDATE layaway_items SET quantity = 3.000 WHERE id = $1', [layawayLine]),
      '23514', /UOM_SNAPSHOT_IMMUTABLE/)
    await expectFailure(() => pg.query('UPDATE layaway_items SET unit_price = 2.000 WHERE id = $1', [layawayLine]),
      '23514', /UOM_SNAPSHOT_IMMUTABLE/)

    const waste = (await pg.query<{ id: string }>(
      `INSERT INTO waste_log (tenant_id, item_id, quantity, unit, reason,
          item_unit_id, conversion_factor, base_quantity, base_unit_code, unit_version, quantity_increment)
       VALUES ($1, $2, 1.0000, 'kg', 'spoilage', $3, 1, 1.0000000000000, 'kg', 1, 0.0010) RETURNING id`,
      [a.tenantId, itemKgA, baseKgMapping],
    )).rows[0].id
    await expectFailure(() => pg.query('UPDATE waste_log SET quantity = 2.0000 WHERE id = $1', [waste]),
      '23514', /UOM_SNAPSHOT_IMMUTABLE/)
  })

  it('prepares unit namespace locks before item storage writes', async () => {
    const triggers = (await pg.query<{
      tgname: string
      before_row: boolean
      after_row: boolean
      insert_event: boolean
    }>(
      `SELECT t.tgname,
              (t.tgtype & 2) = 2 AS before_row,
              (t.tgtype & 2) = 0 AS after_row,
              (t.tgtype & 4) = 4 AS insert_event
       FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
       WHERE c.relname = 'items' AND NOT t.tgisinternal
         AND t.tgname IN ('uom_items_prepare_base_trg', 'uom_items_create_base_trg', 'track_items_usage')`,
    )).rows
    const byName = new Map(triggers.map((row) => [row.tgname, row]))
    expect(byName.get('uom_items_prepare_base_trg')).toMatchObject({
      before_row: true, after_row: false, insert_event: true,
    })
    expect(byName.get('uom_items_create_base_trg')).toMatchObject({
      before_row: false, after_row: true, insert_event: true,
    })
    expect(byName.get('track_items_usage')?.after_row).toBe(true)
    await expect(pg.transaction(async (tx) => {
      const before = (await tx.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND pid = pg_backend_pid()",
      )).rows[0].n
      await tx.query('SELECT public.uom_prepare_item_unit_locks($1, $2, $3)', [a.tenantId, itemPcsA, 'box'])
      const after = (await tx.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND pid = pg_backend_pid()",
      )).rows[0].n
      expect(after).toBeGreaterThan(before)
      throw ROLLBACK
    })).rejects.toBe(ROLLBACK)
    const definitions = (await pg.query<{ proname: string; definition: string }>(
      `SELECT proname, pg_get_functiondef(oid) AS definition FROM pg_proc
       WHERE proname IN ('uom_prepare_item_unit_locks', 'uom_lock_identifier_namespace')`,
    )).rows
    expect(definitions.find((row) => row.proname === 'uom_prepare_item_unit_locks')?.definition)
      .toContain('ORDER BY k COLLATE "C"')
    await expect(pg.transaction(async (tx) => {
      const before = (await tx.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND pid = pg_backend_pid()",
      )).rows[0].n
      await acquireUomNamespaceLocks(tx, ` ${a.tenantId.toUpperCase()} `, [
        { kind: 'barcode', value: ' Bc-1 ' },
        { kind: 'plu', value: ' PLU-2 ' },
        { kind: 'unit-code', value: ' KG ' },
      ])
      await tx.query('SELECT public.uom_prepare_item_unit_locks($1, NULL, $2)', [a.tenantId, ' KG '])
      await tx.query('SELECT public.uom_lock_identifier_namespace($1, $2::text[])',
        [a.tenantId, ['  BC-1 ', 'bc-1', 'PLU-2', 'plu-2 ']])
      const after = (await tx.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND pid = pg_backend_pid()",
      )).rows[0].n
      expect(after - before).toBe(3)
      throw ROLLBACK
    })).rejects.toBe(ROLLBACK)
  })
})
