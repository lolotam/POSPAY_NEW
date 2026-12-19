/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { allocateFixture, issueFixture } from '@/lib/db/test-support/split-ancestry'
import {
  createLegacyItem,
  createUomTenant,
  tableRows,
  type UomTenantFixture,
} from '@/lib/uom/test-support/fixtures'
import { cascadeDeleteTenant } from '../delete-tenant'

jest.setTimeout(300000)

let pg: PGlite
const statements: string[] = []

jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn() }))
jest.mock('@/lib/db/pool', () => {
  const recording = () => {
    const pool = pgliteAsPool(pg)
    return {
      ...pool,
      connect: async () => {
        const client = await pool.connect()
        const query = client.query.bind(client)
        client.query = ((text: unknown, values?: unknown[]) => {
          statements.push(typeof text === 'string' ? text : String((text as { text?: string })?.text ?? ''))
          return query(text as string, values)
        }) as typeof client.query
        return client
      },
    }
  }
  return {
    getSharedPool: () => {
      const pool = recording()
      return { ...pool, query: async (q: string, values?: unknown[]) => (await pool.connect()).query(q, values) }
    },
    getTenantPool: () => recording(),
    closeSharedPool: jest.fn(),
  }
})

const TENANT_TABLES = [
  'units_of_measure', 'item_units', 'items', 'suppliers', 'customers',
  'purchase_orders', 'purchase_order_items', 'purchase_receipts', 'purchase_receipt_items',
  'purchases', 'purchase_items', 'item_cost_history', 'item_serial_numbers', 'serial_number_movements',
  'stock_movements', 'sales', 'sale_items', 'sales_orders', 'sales_order_items',
  'restaurant_tables', 'restaurant_orders', 'restaurant_order_items',
  'restaurant_bill_parts', 'restaurant_bill_part_lines',
] as const

function one<T>(result: { rows: T[] }, label: string): T {
  const [row] = result.rows
  if (!row) throw new Error('Fixture insert returned no row: ' + label)
  return row
}

interface PopulatedTenant {
  itemId: string
  guardItemId: string
}

async function populateTenant(pgInstance: PGlite, tenant: UomTenantFixture): Promise<PopulatedTenant> {
  const itemId = await createLegacyItem(pgInstance, tenant.tenantId, {
    name: 'Tracked Item', sku: 'TRK-' + tenant.slug, unit: 'pcs',
    trackSerialNumbers: true, sellingPrice: '2.000', costPrice: '1.000',
  })
  const guardItemId = await createLegacyItem(pgInstance, tenant.tenantId, {
    name: 'Guard Item', sku: 'GRD-' + tenant.slug, unit: 'pcs',
  })
  const mapping = one(await pgInstance.query<{
    id: string
    unit_id: string
    quantity_increment: string
    version: number
  }>(
    `SELECT id, unit_id, quantity_increment::text AS quantity_increment, version
     FROM item_units WHERE tenant_id = $1 AND item_id = $2 AND is_base`,
    [tenant.tenantId, itemId],
  ), 'base mapping')
  const unitCode = one(await pgInstance.query<{ code: string }>(
    'SELECT code FROM units_of_measure WHERE tenant_id = $1 AND id = $2',
    [tenant.tenantId, mapping.unit_id],
  ), 'base unit code').code

  const poId = one(await pgInstance.query<{ id: string }>(
    `INSERT INTO purchase_orders (tenant_id, order_no, supplier_id, warehouse_id, branch_id)
     VALUES ($1, 'PO-T1', $2, $3, $4) RETURNING id`,
    [tenant.tenantId, tenant.supplierId, tenant.warehouseId, tenant.branchId],
  ), 'purchase order').id
  const poLineId = one(await pgInstance.query<{ id: string }>(
    `INSERT INTO purchase_order_items (tenant_id, purchase_order_id, item_id, item_name, quantity,
        received_quantity, received_base_quantity, unit_price, total,
        item_unit_id, unit_code, base_unit_code, conversion_factor, quantity_increment, unit_version, base_quantity)
     VALUES ($1, $2, $3, 'Tracked Item', 4.000, 1.000, 1.000, 1.000, 4.000,
        $4, $5, $5, 1, $6, $7, 4.000) RETURNING id`,
    [tenant.tenantId, poId, itemId, mapping.id, unitCode, mapping.quantity_increment, mapping.version],
  ), 'purchase order item').id

  const receiptId = one(await pgInstance.query<{ id: string }>(
    `INSERT INTO purchase_receipts (tenant_id, receipt_no, purchase_order_id, warehouse_id, supplier_id, receipt_date, received_by)
     VALUES ($1, 'GRN-T1', $2, $3, $4, '2026-02-01', $5) RETURNING id`,
    [tenant.tenantId, poId, tenant.warehouseId, tenant.supplierId, tenant.userId],
  ), 'purchase receipt').id
  const receiptItemId = one(await pgInstance.query<{ id: string }>(
    `INSERT INTO purchase_receipt_items (tenant_id, receipt_id, purchase_order_item_id, item_id, item_name,
        quantity_received, quantity_accepted, quantity_rejected,
        base_quantity_received, base_quantity_accepted, base_quantity_rejected,
        unit_price, received_value, accepted_value, item_unit_id, unit_code, base_unit_code,
        conversion_factor, quantity_increment, unit_version, stock_posted)
     VALUES ($1, $2, $3, $4, 'Tracked Item', 2.000, 2.000, 0.000, 2.000, 2.000, 0.000,
        1.000, 2.000, 2.000, $5, $6, $6, 1, $7, $8, true) RETURNING id`,
    [
      tenant.tenantId, receiptId, poLineId, itemId, mapping.id, unitCode,
      mapping.quantity_increment, mapping.version,
    ],
  ), 'purchase receipt item').id

  const purchaseId = one(await pgInstance.query<{ id: string }>(
    `INSERT INTO purchases (tenant_id, purchase_no, purchase_order_id, supplier_id, warehouse_id, branch_id,
        created_by, po_command_id, po_command_actor_id, po_command_hash, po_command_result)
     VALUES ($1, 'PUR-T1', $2, $3, $4, $5, $6, $7, $6, $8, '{"ok":true}'::jsonb) RETURNING id`,
    [
      tenant.tenantId, poId, tenant.supplierId, tenant.warehouseId, tenant.branchId,
      tenant.userId, crypto.randomUUID(), 'hash-' + tenant.slug,
    ],
  ), 'purchase').id
  const purchaseItemId = one(await pgInstance.query<{ id: string }>(
    `INSERT INTO purchase_items (tenant_id, purchase_id, item_id, item_name, quantity,
        purchase_order_item_id, purchase_receipt_item_id, unit_price, total,
        item_unit_id, unit_code, base_unit_code, conversion_factor, quantity_increment, unit_version,
        base_quantity, stock_posted)
     VALUES ($1, $2, $3, 'Tracked Item', 2.000, $4, $5, 1.000, 2.000,
        $6, $7, $7, 1, $8, $9, 2.000, true) RETURNING id`,
    [
      tenant.tenantId, purchaseId, itemId, poLineId, receiptItemId,
      mapping.id, unitCode, mapping.quantity_increment, mapping.version,
    ],
  ), 'purchase item').id

  const returnPurchaseId = one(await pgInstance.query<{ id: string }>(
    `INSERT INTO purchases (tenant_id, purchase_no, supplier_id, warehouse_id, branch_id,
        is_return, return_against, return_reason, created_by)
     VALUES ($1, 'PUR-R1', $2, $3, $4, true, $5, 'excess_quantity', $6) RETURNING id`,
    [tenant.tenantId, tenant.supplierId, tenant.warehouseId, tenant.branchId, purchaseId, tenant.userId],
  ), 'supplier return').id
  one(await pgInstance.query<{ id: string }>(
    `INSERT INTO purchase_items (tenant_id, purchase_id, item_id, item_name, quantity,
        original_purchase_item_id, purchase_order_item_id, purchase_receipt_item_id, unit_price, total,
        item_unit_id, unit_code, base_unit_code, conversion_factor, quantity_increment, unit_version, base_quantity)
     VALUES ($1, $2, $3, 'Tracked Item', -1.000, $4, $5, $6, 1.000, -1.000,
        $7, $8, $8, 1, $9, $10, -1.000) RETURNING id`,
    [
      tenant.tenantId, returnPurchaseId, itemId, purchaseItemId, poLineId, receiptItemId,
      mapping.id, unitCode, mapping.quantity_increment, mapping.version,
    ],
  ), 'supplier return item')

  const salesOrderId = one(await pgInstance.query<{ id: string }>(
    `INSERT INTO sales_orders (tenant_id, order_no, customer_id, warehouse_id, subtotal, total, created_by)
     VALUES ($1, 'SO-T1', $2, $3, 2.000, 2.000, $4) RETURNING id`,
    [tenant.tenantId, tenant.customerId, tenant.warehouseId, tenant.userId],
  ), 'sales order').id
  const salesOrderItemId = one(await pgInstance.query<{ id: string }>(
    `INSERT INTO sales_order_items (tenant_id, sales_order_id, item_id, item_name, quantity,
        fulfilled_quantity, fulfilled_base_quantity, unit_price, total,
        item_unit_id, unit_code, base_unit_code, conversion_factor, quantity_increment, unit_version,
        base_quantity, pricing_base_amount)
     VALUES ($1, $2, $3, 'Tracked Item', 2.000, 1.000, 1.000, 1.000, 2.000,
        $4, $5, $5, 1, $6, $7, 2.000, 2.000) RETURNING id`,
    [tenant.tenantId, salesOrderId, itemId, mapping.id, unitCode, mapping.quantity_increment, mapping.version],
  ), 'sales order item').id

  const saleId = one(await pgInstance.query<{ id: string }>(
    `INSERT INTO sales (tenant_id, invoice_no, branch_id, customer_id, sales_order_id,
        subtotal, total, created_by)
     VALUES ($1, 'INV-T1', $2, $3, $4, 2.000, 2.000, $5) RETURNING id`,
    [tenant.tenantId, tenant.branchId, tenant.customerId, salesOrderId, tenant.userId],
  ), 'sale').id
  const saleItemId = one(await pgInstance.query<{ id: string }>(
    `INSERT INTO sale_items (tenant_id, sale_id, item_id, item_name, quantity, unit_price, total,
        sales_order_item_id, base_quantity, pricing_base_amount,
        item_unit_id, unit_code, base_unit_code, conversion_factor, quantity_increment, unit_version, line_cogs)
     VALUES ($1, $2, $3, 'Tracked Item', 2.000, 1.000, 2.000, $4, 2.000, 2.000,
        $5, $6, $6, 1, $7, $8, 1.000) RETURNING id`,
    [
      tenant.tenantId, saleId, itemId, salesOrderItemId, mapping.id, unitCode,
      mapping.quantity_increment, mapping.version,
    ],
  ), 'sale item').id

  const returnSaleId = one(await pgInstance.query<{ id: string }>(
    `INSERT INTO sales (tenant_id, invoice_no, branch_id, original_branch_id, customer_id,
        subtotal, total, is_return, return_against, created_by)
     VALUES ($1, 'RET-T1', $2, $2, $3, -1.000, -1.000, true, $4, $5) RETURNING id`,
    [tenant.tenantId, tenant.branchId, tenant.customerId, saleId, tenant.userId],
  ), 'return sale').id
  one(await pgInstance.query<{ id: string }>(
    `INSERT INTO sale_items (tenant_id, sale_id, item_id, item_name, quantity, original_sale_item_id,
        unit_price, total, base_quantity, pricing_base_amount,
        item_unit_id, unit_code, base_unit_code, conversion_factor, quantity_increment, unit_version, returned_cogs)
     VALUES ($1, $2, $3, 'Tracked Item', -1.000, $4, 1.000, -1.000, -1.000, 1.000,
        $5, $6, $6, 1, $7, $8, 1.000) RETURNING id`,
    [
      tenant.tenantId, returnSaleId, itemId, saleItemId, mapping.id, unitCode,
      mapping.quantity_increment, mapping.version,
    ],
  ), 'return sale item')

  await pgInstance.query(
    `INSERT INTO stock_movements (tenant_id, branch_id, warehouse_id, item_id, type, quantity, sale_item_id, created_by)
     VALUES ($1, $2, $3, $4, 'out', 2.000, $5, $6)`,
    [tenant.tenantId, tenant.branchId, tenant.warehouseId, itemId, saleItemId, tenant.userId],
  )
  await pgInstance.query(
    `INSERT INTO stock_movements (tenant_id, branch_id, warehouse_id, item_id, type, quantity, purchase_item_id, created_by)
     VALUES ($1, $2, $3, $4, 'in', 2.000, $5, $6)`,
    [tenant.tenantId, tenant.branchId, tenant.warehouseId, itemId, purchaseItemId, tenant.userId],
  )
  await pgInstance.query(
    `INSERT INTO stock_movements (tenant_id, branch_id, warehouse_id, item_id, type, quantity, purchase_receipt_item_id, created_by)
     VALUES ($1, $2, $3, $4, 'in', 2.000, $5, $6)`,
    [tenant.tenantId, tenant.branchId, tenant.warehouseId, itemId, receiptItemId, tenant.userId],
  )

  const serialId = one(await pgInstance.query<{ id: string }>(
    `INSERT INTO item_serial_numbers (tenant_id, item_id, warehouse_id, serial_number, created_by)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [tenant.tenantId, itemId, tenant.warehouseId, 'SN-' + tenant.slug, tenant.userId],
  ), 'serial').id
  await pgInstance.query(
    `INSERT INTO serial_number_movements (tenant_id, serial_number_id, to_status, purchase_item_id,
        purchase_receipt_item_id, changed_by)
     VALUES ($1, $2, 'sold', $3, $4, $5)`,
    [tenant.tenantId, serialId, purchaseItemId, receiptItemId, tenant.userId],
  )

  await pgInstance.query(
    `INSERT INTO item_cost_history (tenant_id, item_id, supplier_id, source, previous_cost_price,
        new_cost_price, purchase_item_id, purchase_receipt_item_id, commercial_value, created_by)
     VALUES ($1, $2, $3, 'purchase', 0.900, 1.000, $4, $5, 2.000, $6)`,
    [tenant.tenantId, itemId, tenant.supplierId, purchaseItemId, receiptItemId, tenant.userId],
  )

  const orderId = one(await pgInstance.query<{ id: string }>(
    `INSERT INTO restaurant_orders (tenant_id, order_no, branch_id, order_type, subtotal, total)
     VALUES ($1, 'RO-T1', $2, 'takeaway', 10.000, 10.000) RETURNING id`,
    [tenant.tenantId, tenant.branchId],
  ), 'restaurant order').id
  one(await pgInstance.query<{ id: string }>(
    `INSERT INTO restaurant_order_items (tenant_id, order_id, item_id, item_name, quantity, unit_price,
        item_unit_id, unit_code, base_unit_code, conversion_factor, quantity_increment, unit_version, base_quantity)
     VALUES ($1, $2, $3, 'Tracked Item', 1, 10.000, $4, $5, $5, 1, $6, $7, 1.000) RETURNING id`,
    [
      tenant.tenantId, orderId, itemId, mapping.id, unitCode,
      mapping.quantity_increment, mapping.version,
    ],
  ), 'restaurant order item')
  await pgInstance.query(
    `WITH t AS (
       INSERT INTO restaurant_tables (tenant_id, name, status, current_order_id, occupied_at)
       VALUES ($1, 'T1', 'occupied', $2, now()) RETURNING id
     ) UPDATE restaurant_orders SET table_id = t.id, order_type = 'dine_in' FROM t
       WHERE restaurant_orders.tenant_id = $1 AND restaurant_orders.id = $2`,
    [tenant.tenantId, orderId],
  )
  const partId = await allocateFixture(pgInstance, orderId, tenant.userId)
  const splitSaleId = one(await pgInstance.query<{ id: string }>(
    issueFixture, [partId, 'SPLIT-' + tenant.slug],
  ), 'split sale').id
  const partLine = one(await pgInstance.query<{ id: string; restaurant_order_item_id: string }>(
    `SELECT id, restaurant_order_item_id FROM restaurant_bill_part_lines
     WHERE tenant_id = $1 AND part_id = $2 LIMIT 1`,
    [tenant.tenantId, partId],
  ), 'part line')
  one(await pgInstance.query<{ id: string }>(
    `INSERT INTO sale_items (tenant_id, sale_id, item_id, item_name, quantity, unit_price, total,
        base_quantity, item_unit_id, unit_code, base_unit_code, conversion_factor, quantity_increment, unit_version,
        pricing_base_amount, restaurant_bill_part_id, restaurant_branch_id, restaurant_order_id,
        restaurant_bill_part_line_id, restaurant_order_item_id, serial_number_ids, line_cogs)
     VALUES ($1, $2, $3, 'Split Item', 1.000, 5.000, 5.000,
        1.000, $4, $5, $5, 1, $6, $7,
        5.000, $8, $9, $10, $11, $12, '["s1"]'::jsonb, 5.000) RETURNING id`,
    [
      tenant.tenantId, splitSaleId, itemId, mapping.id, unitCode, mapping.quantity_increment,
      mapping.version, partId, tenant.branchId, orderId, partLine.id, partLine.restaurant_order_item_id,
    ],
  ), 'split sale item')

  return { itemId, guardItemId }
}

function firstDelete(table: string): number {
  const pattern = new RegExp('^\\s*delete\\s+from\\s+"?' + table + '"?\\b', 'i')
  return statements.findIndex((text) => pattern.test(text))
}

describe('tenant erasure keeps UOM lifecycle child-first and tenant-scoped (T009)', () => {
  let a: UomTenantFixture
  let b: UomTenantFixture
  let fx: Record<string, PopulatedTenant>

  beforeAll(async () => {
    pg = await createMigratedPglite()
    a = await createUomTenant(pg, 'uom-delete-a')
    b = await createUomTenant(pg, 'uom-delete-b')
    fx = {
      a: await populateTenant(pg, a),
      b: await populateTenant(pg, b),
    }
  })

  afterAll(async () => {
    if (pg) await pg.close()
  })

  it('refuses an unauthorised base removal at commit while the item remains', async () => {
    await expect(pg.transaction(async (tx) => {
      await tx.query('DELETE FROM item_units WHERE tenant_id = $1 AND item_id = $2', [
        a.tenantId, fx.a.guardItemId,
      ])
    })).rejects.toMatchObject({ code: '23514', message: expect.stringContaining('UOM_BASE_INTEGRITY') })
    expect(Number((await pg.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM item_units WHERE tenant_id = $1 AND item_id = $2',
      [a.tenantId, fx.a.guardItemId],
    )).rows[0].count)).toBe(1)
  })

  it('erases the selected tenant child-first through commit and leaves the survivor untouched', async () => {
    const beforeA: Record<string, Record<string, unknown>[]> = {}
    const beforeB: Record<string, Record<string, unknown>[]> = {}
    for (const table of TENANT_TABLES) {
      beforeA[table] = await tableRows(pg, table, a.tenantId)
      beforeB[table] = await tableRows(pg, table, b.tenantId)
      expect(beforeA[table].length).toBeGreaterThan(0)
      expect(beforeB[table].length).toBeGreaterThan(0)
    }
    const usageB = (await pg.query('SELECT * FROM tenant_usage WHERE tenant_id = $1', [b.tenantId])).rows

    statements.length = 0
    await cascadeDeleteTenant(a.tenantId)

    // Tenant context is set inside the transaction before the first delete.
    const contextAt = statements.findIndex((text) => /set_config\('app\.tenant_id'/.test(text))
    const firstDeleteAt = statements.findIndex((text) => /^\s*delete\s+from\s+/i.test(text))
    expect(contextAt).toBeGreaterThanOrEqual(0)
    expect(contextAt).toBeLessThan(firstDeleteAt)

    // Phase A §7 order: dependents first and children before parents.
    expect(firstDelete('stock_movements')).toBeGreaterThanOrEqual(0)
    expect(firstDelete('stock_movements')).toBeLessThan(firstDelete('sale_items'))
    expect(firstDelete('stock_movements')).toBeLessThan(firstDelete('purchase_items'))
    expect(firstDelete('stock_movements')).toBeLessThan(firstDelete('purchase_receipt_items'))
    expect(firstDelete('serial_number_movements')).toBeLessThan(firstDelete('item_serial_numbers'))
    expect(firstDelete('item_cost_history')).toBeLessThan(firstDelete('purchase_items'))
    expect(firstDelete('item_cost_history')).toBeLessThan(firstDelete('purchase_receipt_items'))
    expect(firstDelete('purchase_items')).toBeLessThan(firstDelete('purchases'))
    expect(firstDelete('purchases')).toBeLessThan(firstDelete('purchase_receipt_items'))
    expect(firstDelete('purchase_receipt_items')).toBeLessThan(firstDelete('purchase_receipts'))
    expect(firstDelete('purchase_receipts')).toBeLessThan(firstDelete('purchase_order_items'))
    expect(firstDelete('purchase_order_items')).toBeLessThan(firstDelete('purchase_orders'))
    expect(firstDelete('purchase_orders')).toBeLessThan(firstDelete('suppliers'))
    expect(firstDelete('restaurant_bill_part_lines')).toBeLessThan(firstDelete('restaurant_bill_parts'))
    expect(firstDelete('restaurant_bill_parts')).toBeLessThan(firstDelete('restaurant_orders'))
    expect(firstDelete('restaurant_order_items')).toBeLessThan(firstDelete('restaurant_orders'))
    expect(firstDelete('restaurant_orders')).toBeLessThan(firstDelete('sales'))
    expect(firstDelete('sale_items')).toBeLessThan(firstDelete('sales'))
    expect(firstDelete('sales')).toBeLessThan(firstDelete('sales_order_items'))
    expect(firstDelete('sales_order_items')).toBeLessThan(firstDelete('sales_orders'))
    expect(firstDelete('item_units')).toBeLessThan(firstDelete('units_of_measure'))
    expect(firstDelete('units_of_measure')).toBeLessThan(firstDelete('items'))
    expect(firstDelete('items')).toBeLessThan(firstDelete('users'))
    expect(firstDelete('users')).toBeLessThan(firstDelete('warehouses'))
    expect(statements.length).toBeGreaterThan(0)
    const lastDelete = [...statements].reverse().find((text) => /^\s*delete\s+from\s+/i.test(text)) ?? ''
    expect(lastDelete).toMatch(/delete\s+from\s+"?tenants"?/i)

    // Every erased-tenant row is gone across the whole UOM lifecycle.
    for (const table of TENANT_TABLES) {
      expect(await tableRows(pg, table, a.tenantId)).toEqual([])
    }
    expect((await pg.query('SELECT 1 FROM tenants WHERE id = $1', [a.tenantId])).rows).toHaveLength(0)
    expect((await pg.query('SELECT 1 FROM tenant_usage WHERE tenant_id = $1', [a.tenantId])).rows).toHaveLength(0)

    // Surviving tenant state is byte-for-byte unchanged.
    for (const table of TENANT_TABLES) {
      expect(await tableRows(pg, table, b.tenantId)).toEqual(beforeB[table])
    }
    expect((await pg.query('SELECT * FROM tenant_usage WHERE tenant_id = $1', [b.tenantId])).rows).toEqual(usageB)

    // Forced RLS still scopes both tables for the application role before and after erasure.
    await pg.exec('SET ROLE app_user')
    try {
      await pg.query("SELECT set_config('app.tenant_id', $1, false), set_config('app.branch_ids', '*', false)", [a.tenantId])
      expect((await pg.query<{ count: number }>('SELECT count(*)::int AS count FROM units_of_measure')).rows[0].count).toBe(0)
      expect((await pg.query<{ count: number }>('SELECT count(*)::int AS count FROM item_units')).rows[0].count).toBe(0)
      await pg.query("SELECT set_config('app.tenant_id', $1, false)", [b.tenantId])
      expect(Number((await pg.query<{ count: number }>('SELECT count(*)::int AS count FROM units_of_measure')).rows[0].count)).toBeGreaterThan(0)
      expect(Number((await pg.query<{ count: number }>('SELECT count(*)::int AS count FROM item_units')).rows[0].count)).toBeGreaterThan(0)
      await pg.query("SELECT set_config('app.tenant_id', '', false), set_config('app.branch_ids', '', false)")
      expect((await pg.query('SELECT id FROM units_of_measure')).rows).toEqual([])
      expect((await pg.query('SELECT id FROM item_units')).rows).toEqual([])
    } finally {
      await pg.exec('RESET ROLE')
      await pg.query("SELECT set_config('app.tenant_id', '', false), set_config('app.branch_ids', '', false)")
    }

    // Deferred base protection and every UOM guard still hold for the survivor.
    await expect(pg.transaction(async (tx) => {
      await tx.query('DELETE FROM item_units WHERE tenant_id = $1 AND item_id = $2', [
        b.tenantId, fx.b.guardItemId,
      ])
    })).rejects.toMatchObject({ code: '23514', message: expect.stringContaining('UOM_BASE_INTEGRITY') })
    expect(Number((await pg.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM item_units WHERE tenant_id = $1 AND item_id = $2',
      [b.tenantId, fx.b.guardItemId],
    )).rows[0].count)).toBe(1)

    const guards = await pg.query<{ relname: string; tgname: string; tgenabled: string }>(
      `SELECT c.relname, t.tgname, t.tgenabled
       FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
       WHERE NOT t.tgisinternal AND t.tgname LIKE 'uom_%'`,
    )
    expect(guards.rows.length).toBeGreaterThanOrEqual(20)
    expect(guards.rows.every((row) => row.tgenabled === 'O')).toBe(true)
    expect(guards.rows.map((row) => row.tgname)).toEqual(expect.arrayContaining([
      'uom_item_units_guard_trg', 'uom_units_of_measure_guard_trg',
      'uom_item_units_base_check_trg', 'uom_items_base_check_trg',
      'uom_items_create_base_trg', 'uom_sale_items_immutable_trg',
      'uom_purchase_items_immutable_trg', 'uom_purchase_receipt_items_immutable_trg',
    ]))
    const rls = await pg.query<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>(
      `SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class
       WHERE relname IN ('units_of_measure', 'item_units') ORDER BY relname`,
    )
    expect(rls.rows).toEqual([
      { relname: 'item_units', relrowsecurity: true, relforcerowsecurity: true },
      { relname: 'units_of_measure', relrowsecurity: true, relforcerowsecurity: true },
    ])
  })
})
