import type { PGlite } from '@electric-sql/pglite'

/** Legacy Arabic box label from the specification: U+0639 U+0644 U+0628 U+0629. */
export const ARABIC_BOX_LABEL = 'علبة'

export interface UomTenantFixture {
  slug: string
  tenantId: string
  activityId: string
  branchId: string
  warehouseId: string
  userId: string
  supplierId: string
  customerId: string
}

export interface LegacyItemInput {
  name: string
  sku?: string
  unit?: string | null
  sellingPrice?: string
  costPrice?: string
  trackSerialNumbers?: boolean
  isWeighable?: boolean
  barcode?: string | null
  pluCode?: string | null
  isActive?: boolean
}

export interface SqlRow {
  id: string
}

function one<T>(result: { rows: T[] }, label: string): T {
  const [row] = result.rows
  if (!row) throw new Error('Fixture insert returned no row: ' + label)
  return row
}

/** Creates a tenant with one scope branch/warehouse, an owner, supplier and customer using legacy columns only. */
export async function createUomTenant(pg: PGlite, slug: string): Promise<UomTenantFixture> {
  const tenant = one(await pg.query<SqlRow>(
    `INSERT INTO tenants (slug, name, email, currency, business_type)
     VALUES ($1, $2, $3, 'KWD', 'retail') RETURNING id`,
    [slug, slug, slug + '@example.test'],
  ), 'tenants')
  const activity = one(await pg.query<SqlRow>(
    `INSERT INTO activities (tenant_id, name, business_type, is_default)
     VALUES ($1, 'Retail', 'retail', true) RETURNING id`,
    [tenant.id],
  ), 'activities')
  const branch = one(await pg.query<SqlRow>(
    `INSERT INTO branches (tenant_id, activity_id, code, name, is_default)
     VALUES ($1, $2, 'B1', 'Branch 1', true) RETURNING id`,
    [tenant.id, activity.id],
  ), 'branches')
  const warehouse = one(await pg.query<SqlRow>(
    `INSERT INTO warehouses (tenant_id, branch_id, code, name, is_default)
     VALUES ($1, $2, 'W1', 'Warehouse 1', true) RETURNING id`,
    [tenant.id, branch.id],
  ), 'warehouses')
  const user = one(await pg.query<SqlRow>(
    `INSERT INTO users (tenant_id, full_name, email, password_hash, role, access_mode)
     VALUES ($1, 'Owner', $2, 'fixture', 'owner', 'company') RETURNING id`,
    [tenant.id, slug + '-owner@example.test'],
  ), 'users')
  const supplier = one(await pg.query<SqlRow>(
    `INSERT INTO suppliers (tenant_id, name) VALUES ($1, 'Supplier') RETURNING id`,
    [tenant.id],
  ), 'suppliers')
  const customer = one(await pg.query<SqlRow>(
    `INSERT INTO customers (tenant_id, name) VALUES ($1, 'Customer') RETURNING id`,
    [tenant.id],
  ), 'customers')
  return {
    slug,
    tenantId: tenant.id,
    activityId: activity.id,
    branchId: branch.id,
    warehouseId: warehouse.id,
    userId: user.id,
    supplierId: supplier.id,
    customerId: customer.id,
  }
}

export async function createLegacyItem(
  pg: PGlite,
  tenantId: string,
  input: LegacyItemInput,
): Promise<string> {
  const result = await pg.query<SqlRow>(
    `INSERT INTO items (tenant_id, name, sku, unit, selling_price, cost_price, track_stock,
        track_serial_numbers, is_weighable, barcode, plu_code, is_active)
     VALUES ($1, $2, $3, $4, $5, $6, true, $7, $8, $9, $10, $11)
     RETURNING id`,
    [
      tenantId,
      input.name,
      input.sku ?? input.name.toLowerCase().replace(/\s+/g, '-'),
      input.unit === undefined ? 'pcs' : input.unit,
      input.sellingPrice ?? '0.350',
      input.costPrice ?? '0.250',
      input.trackSerialNumbers ?? false,
      input.isWeighable ?? false,
      input.barcode ?? null,
      input.pluCode ?? null,
      input.isActive ?? true,
    ],
  )
  return one(result, 'items').id
}

export async function setStock(
  pg: PGlite,
  tenantId: string,
  warehouseId: string,
  itemId: string,
  current: string,
  reserved = '0.000',
): Promise<void> {
  await pg.query('DELETE FROM warehouse_stock WHERE tenant_id = $1 AND item_id = $2 AND warehouse_id = $3', [tenantId, itemId, warehouseId])
  await pg.query(
    `INSERT INTO warehouse_stock (tenant_id, warehouse_id, item_id, current_stock, reserved_stock, min_stock)
     VALUES ($1, $2, $3, $4, $5, '0.000')`,
    [tenantId, warehouseId, itemId, current, reserved],
  )
}

/** Runs a callback under the application role with the tenant context set. Re-entrant. */
export async function asAppUser<T>(pg: PGlite, tenantId: string, fn: () => Promise<T>): Promise<T> {
  const state = await pg.query<{ current_user: string; tenant_id: string; branch_ids: string }>(
    "SELECT current_user, COALESCE(current_setting('app.tenant_id', true), '') AS tenant_id, COALESCE(current_setting('app.branch_ids', true), '') AS branch_ids",
  )
  const previous = state.rows[0]
  const alreadyAppUser = previous?.current_user === 'app_user'
  if (!alreadyAppUser) await pg.exec('SET ROLE app_user')
  await pg.query("SELECT set_config('app.tenant_id', $1, false)", [tenantId])
  await pg.query("SELECT set_config('app.branch_ids', '*', false)")
  try {
    return await fn()
  } finally {
    await pg.query("SELECT set_config('app.tenant_id', $1, false)", [previous?.tenant_id ?? ''])
    await pg.query("SELECT set_config('app.branch_ids', $1, false)", [previous?.branch_ids ?? ''])
    if (!alreadyAppUser) await pg.exec('RESET ROLE')
  }
}

export async function tableRows(pg: PGlite, table: string, tenantId: string): Promise<Record<string, unknown>[]> {
  const result = await pg.query<Record<string, unknown>>(
    `SELECT * FROM ${table} WHERE tenant_id = $1 ORDER BY id`,
    [tenantId],
  )
  return result.rows
}

export async function tableCount(pg: PGlite, table: string, tenantId: string): Promise<number> {
  const result = await pg.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM ${table} WHERE tenant_id = $1`,
    [tenantId],
  )
  return Number(result.rows[0]?.count ?? '0')
}

/** Captures the tenant-owned state that a refused or repeated request must leave unchanged. */
export async function captureTenantSnapshot(
  pg: PGlite,
  tenantId: string,
  tables: readonly string[],
): Promise<Record<string, Record<string, unknown>[]>> {
  const snapshot: Record<string, Record<string, unknown>[]> = {}
  for (const table of tables) snapshot[table] = await tableRows(pg, table, tenantId)
  return snapshot
}

export async function expectUnchanged(
  pg: PGlite,
  tenantId: string,
  snapshot: Record<string, Record<string, unknown>[]>,
): Promise<void> {
  for (const [table, rows] of Object.entries(snapshot)) {
    expect(await tableRows(pg, table, tenantId)).toEqual(rows)
  }
}

export type ReferenceFixtureKind = 'W' | 'WD' | 'W12' | 'F' | 'P' | 'M' | 'S'

/**
 * Seeds one reference fixture after migration 0183 with its unit vocabulary,
 * mappings and initial stock (specification "Reference fixtures").
 */
export interface ReferenceFixture {
  itemId: string
  baseUnitId: string
  cartonUnitId: string | null
  gramUnitId: string | null
  baseMappingId: string
  cartonMappingId: string | null
  gramMappingId: string | null
  serialIds: string[]
}

export async function seedReferenceFixture(
  pg: PGlite,
  tenant: UomTenantFixture,
  kind: ReferenceFixtureKind,
): Promise<ReferenceFixture> {
  const base = kind === 'F' || kind === 'P' || kind === 'M' ? 'kg' : 'pcs'
  const baseName = base === 'kg' ? ['Kilogram', 'كيلوغرام'] : ['Piece', 'قطعة']
  const unit = one(await pg.query<SqlRow>(
    `INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (tenant_id, lower(btrim(code))) DO UPDATE SET name_en = EXCLUDED.name_en
     RETURNING id`,
    [tenant.tenantId, base, baseName[0], baseName[1]],
  ), 'base unit')
  const whole = kind === 'W' || kind === 'WD' || kind === 'W12'
  // Migration 0183's item trigger creates the base mapping; replace it atomically
  // with the fixture's explicit version-1 base definition at the same commit.
  const { item, baseMapping } = await pg.transaction(async (tx) => {
    const inserted = one(await tx.query<SqlRow>(
      `INSERT INTO items (tenant_id, name, sku, unit, selling_price, cost_price, track_stock,
          requires_whole_quantity, track_serial_numbers, is_weighable, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, true, $7, $8, $9, true) RETURNING id`,
      [
        tenant.tenantId,
        'Fixture ' + kind,
        'FIX-' + kind,
        base,
        kind === 'M' ? '2.400' : kind === 'S' ? '6.000' : '0.350',
        kind === 'F' || kind === 'M' ? '1.200' : kind === 'P' ? '4.000' : kind === 'S' ? '6.000' : '0.250',
        whole,
        kind === 'S',
        kind === 'M',
      ],
    ), 'item')
    await tx.query(
      'DELETE FROM item_units WHERE tenant_id = $1 AND item_id = $2 AND is_base',
      [tenant.tenantId, inserted.id],
    )
    const mapping = one(await tx.query<SqlRow>(
      `INSERT INTO item_units (tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
          is_base, allow_purchase, allow_sale, allow_consumption, is_default_purchase, is_default_sale, is_active, version)
       VALUES ($1, $2, $3, 1, $4, true, true, true, $5, false, $6, true, 1) RETURNING id`,
      [
        tenant.tenantId,
        inserted.id,
        unit.id,
        whole || kind === 'S' ? '1.0000' : '0.0010',
        kind !== 'S',
        kind === 'W' || kind === 'WD' || kind === 'F' || kind === 'P' || kind === 'M',
      ],
    ), 'base mapping')
    return { item: inserted, baseMapping: mapping }
  })
  let cartonUnitId: string | null = null
  let cartonMappingId: string | null = null
  if (kind === 'W' || kind === 'WD' || kind === 'W12' || kind === 'S') {
    const carton = one(await pg.query<SqlRow>(
      `INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar)
       VALUES ($1, 'carton', 'Carton', 'كرتون')
       ON CONFLICT (tenant_id, lower(btrim(code))) DO UPDATE SET name_en = EXCLUDED.name_en
       RETURNING id`,
      [tenant.tenantId],
    ), 'carton unit')
    cartonUnitId = carton.id
    const factor = kind === 'W12' || kind === 'S' ? '12' : '24'
    // W, W12 and F derive the carton price from the base price; WD and S are explicit.
    const price = kind === 'WD' ? '7.800' : kind === 'S' ? '120.000' : null
    const mapping = one(await pg.query<SqlRow>(
      `INSERT INTO item_units (tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
          is_base, allow_purchase, allow_sale, allow_consumption, is_default_purchase, is_default_sale,
          selling_price, is_active, version)
       VALUES ($1, $2, $3, $4, 1.0000, false, true, true, false, true, false, $5, true, 1) RETURNING id`,
      [tenant.tenantId, item.id, carton.id, factor, price],
    ), 'carton mapping')
    cartonMappingId = mapping.id
  }
  let gramUnitId: string | null = null
  let gramMappingId: string | null = null
  if (kind === 'F' || kind === 'P') {
    const gram = one(await pg.query<SqlRow>(
      `INSERT INTO units_of_measure (tenant_id, code, name_en, name_ar)
       VALUES ($1, 'g', 'Gram', 'غرام')
       ON CONFLICT (tenant_id, lower(btrim(code))) DO UPDATE SET name_en = EXCLUDED.name_en
       RETURNING id`,
      [tenant.tenantId],
    ), 'gram unit')
    gramUnitId = gram.id
    // F accepts purchase and sale at 0.001; P is consumption-only at 0.0001 (FR-009).
    const gramPurchaseSale = kind === 'F'
    const gramMapping = one(await pg.query<SqlRow>(
      `INSERT INTO item_units (tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
          is_base, allow_purchase, allow_sale, allow_consumption, is_default_purchase, is_default_sale,
          is_active, version)
       VALUES ($1, $2, $3, 0.001, $4, false, $5, $5, true, false, false, true, 1) RETURNING id`,
      [tenant.tenantId, item.id, gramUnitId, kind === 'P' ? '0.0001' : '0.0010', gramPurchaseSale],
    ), 'gram mapping')
    gramMappingId = gramMapping.id
  }
  const stock = kind === 'W' || kind === 'WD' ? '48.000'
    : kind === 'W12' ? '24.000'
      : kind === 'F' ? '10.000'
        : kind === 'P' ? '1.000'
          : kind === 'M' ? '5.000'
            : '12.000'
  await setStock(pg, tenant.tenantId, tenant.warehouseId, item.id, stock)
  const serialIds: string[] = []
  if (kind === 'S') {
    for (let index = 1; index <= 12; index += 1) {
      const serial = one(await pg.query<SqlRow>(
        `INSERT INTO item_serial_numbers (tenant_id, item_id, warehouse_id, serial_number)
         VALUES ($1, $2, $3, $4) RETURNING id`,
        [tenant.tenantId, item.id, tenant.warehouseId, 'S-' + String(index).padStart(2, '0')],
      ), 'serial')
      serialIds.push(serial.id)
    }
  }
  return {
    itemId: item.id,
    baseUnitId: unit.id,
    cartonUnitId,
    gramUnitId,
    baseMappingId: baseMapping.id,
    cartonMappingId,
    gramMappingId,
    serialIds,
  }
}

/** Seeds the T fixture: two independent companies each holding their own W fixture. */
export async function seedTenantIsolationFixture(pg: PGlite): Promise<{
  a: UomTenantFixture
  b: UomTenantFixture
  wA: ReferenceFixture
  wB: ReferenceFixture
}> {
  const a = await createUomTenant(pg, 'uom-iso-a')
  const b = await createUomTenant(pg, 'uom-iso-b')
  const wA = await seedReferenceFixture(pg, a, 'W')
  const wB = await seedReferenceFixture(pg, b, 'W')
  return { a, b, wA, wB }
}
