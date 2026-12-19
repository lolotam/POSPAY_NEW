import type { UomQueryable } from './resolve'
import { parseConversionFactor } from './decimal'

export interface UomReconciliationBaseline {
  tenantId: string
  /** False when the baseline was captured before migration 0183 created item_units. */
  mappingsCaptured: boolean
  items: Array<{ id: string; unit: string | null; costPrice: string; sellingPrice: string }>
  mappings: Array<{ id: string; itemId: string; unitId: string; factor: string; increment: string; isBase: boolean; isActive: boolean; version: number }>
  stock: Array<{ itemId: string; warehouseId: string; current: string; reserved: string; minimum: string }>
  movements: Array<{ id: string; itemId: string; type: string; quantity: string }>
  salesTotals: Array<{ id: string; total: string }>
  purchases: Array<{ id: string; total: string }>
  supplierObligations: Array<{ id: string; balance: string }>
  customerBalances: Array<{ id: string; balance: string }>
  ingredientCount: number
  storageBytes: string
  recountedBytes: string | null
  uomRows: string
}

export interface UomReconciliationFinding {
  kind: string
  id: string
  detail: string
}

export interface UnresolvedConsumptionRecord {
  table: 'recipe_ingredients' | 'waste_log'
  id: string
  tenantId: string
  itemId: string
  unit: string
}

export interface UomReconciliationReport {
  tenantId: string
  itemCount: number
  itemsWithSingleActiveBase: number
  missingBaseMappings: number
  duplicateBaseMappings: number
  invalidBaseFactors: number
  blankLegacyLabels: number
  unresolvedConsumption: UnresolvedConsumptionRecord[]
  ambiguousIdentifiers: Array<{ value: string; sources: string[] }>
  inconsistentSourceLinks: Array<{ reason: string; count: number; ids: string[] }>
  currentStock: Array<{ itemId: string; warehouseId: string; current: string; reserved: string; minimum: string }>
  historicalMovements: Array<{ id: string; itemId: string; quantity: string }>
  mappingCount: number
  storage: {
    recordedBytes: string
    recalculatedBytes: string
    differs: boolean
    newTableRows: number
    expectedNewTableBytes: string
    recordedDeltaBytes: string | null
    driftCorrectionBytes: string | null
    expectedDeltaBytes: string | null
  }
  totalStock: string
  totalSales: string
  totalPurchases: string
  totalSupplierBalances: string
  totalCustomerBalances: string
  differences: UomReconciliationFinding[]
}

function sumDecimal(values: readonly string[]): string {
  let total = BigInt(0)
  for (const value of values) {
    const cleaned = value.trim()
    const [whole, fraction = ''] = cleaned.split('.')
    const sign = whole.startsWith('-') ? BigInt(-1) : BigInt(1)
    const magnitude = (whole.startsWith('-') ? whole.slice(1) : whole) + fraction.padEnd(3, '0').slice(0, 3)
    total += sign * BigInt(magnitude)
  }
  const negative = total < BigInt(0)
  const text = (negative ? -total : total).toString().padStart(4, '0')
  return (negative ? '-' : '') + text.slice(0, -3) + '.' + text.slice(-3)
}

function isFactorOne(text: string): boolean {
  try {
    return parseConversionFactor(text).scaled9 === BigInt(1000000000)
  } catch {
    return false
  }
}

interface MappingBaselineRow {
  id: string
  item_id: string
  unit_id: string
  conversion_factor: string
  quantity_increment: string
  is_base: boolean
  is_active: boolean
  version: number
}

/** Read-only, tenant-scoped snapshot of the tables that a unit backfill must leave intact. */
export async function collectReconciliationBaseline(
  client: UomQueryable,
  tenantId: string,
): Promise<UomReconciliationBaseline> {
  const items = await client.query<{ id: string; unit: string | null; cost_price: string; selling_price: string }>(
    `SELECT id, unit, cost_price::text AS cost_price, selling_price::text AS selling_price
     FROM items WHERE tenant_id = $1 ORDER BY id`,
    [tenantId],
  )
  const mappingTable = await client.query<{ name: string | null }>(
    "SELECT to_regclass('public.item_units')::text AS name",
  )
  const mappingsCaptured = mappingTable.rows[0]?.name != null
  const mappings = mappingsCaptured
    ? await client.query<MappingBaselineRow>(
      `SELECT id, item_id, unit_id, conversion_factor::text AS conversion_factor,
              quantity_increment::text AS quantity_increment, is_base, is_active, version
       FROM item_units WHERE tenant_id = $1 ORDER BY id`,
      [tenantId],
    )
    : { rows: [] as MappingBaselineRow[] }
  const stock = await client.query<{ item_id: string; warehouse_id: string; current_stock: string; reserved_stock: string; min_stock: string }>(
    `SELECT item_id, warehouse_id, current_stock::text AS current_stock,
            reserved_stock::text AS reserved_stock, min_stock::text AS min_stock
     FROM warehouse_stock WHERE tenant_id = $1 ORDER BY item_id, warehouse_id`,
    [tenantId],
  )
  const movements = await client.query<{ id: string; item_id: string; type: string; quantity: string }>(
    `SELECT id, item_id, type::text AS type, quantity::text AS quantity
     FROM stock_movements WHERE tenant_id = $1 ORDER BY id`,
    [tenantId],
  )
  const sales = await client.query<{ id: string; total: string }>(
    `SELECT id, total::text AS total FROM sales WHERE tenant_id = $1 ORDER BY id`,
    [tenantId],
  )
  const purchases = await client.query<{ id: string; total: string }>(
    `SELECT id, total::text AS total FROM purchases WHERE tenant_id = $1 ORDER BY id`,
    [tenantId],
  )
  const suppliers = await client.query<{ id: string; balance: string }>(
    `SELECT id, balance::text AS balance FROM suppliers WHERE tenant_id = $1 ORDER BY id`,
    [tenantId],
  )
  const customers = await client.query<{ id: string; balance: string }>(
    `SELECT id, balance::text AS balance FROM customers WHERE tenant_id = $1 ORDER BY id`,
    [tenantId],
  )
  const ingredients = await client.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM recipe_ingredients WHERE tenant_id = $1`,
    [tenantId],
  )
  const usage = await client.query<{ recorded: string; recounted: string | null; units: string }>(
    `SELECT COALESCE((SELECT storage_bytes FROM tenant_usage WHERE tenant_id = $1), 0)::text AS recorded,
            CASE WHEN has_function_privilege('public.calculate_tenant_storage_bytes(uuid)', 'EXECUTE')
                 THEN calculate_tenant_storage_bytes($1)::text END AS recounted,
            ${mappingsCaptured ? '(SELECT count(*) FROM units_of_measure WHERE tenant_id = $1)' : '0'}::text AS units`,
    [tenantId],
  )
  return {
    tenantId,
    mappingsCaptured,
    items: items.rows.map((row) => ({ id: row.id, unit: row.unit, costPrice: row.cost_price, sellingPrice: row.selling_price })),
    mappings: mappings.rows.map((row) => ({
      id: row.id, itemId: row.item_id, unitId: row.unit_id, factor: row.conversion_factor,
      increment: row.quantity_increment, isBase: row.is_base, isActive: row.is_active, version: Number(row.version),
    })),
    stock: stock.rows.map((row) => ({
      itemId: row.item_id, warehouseId: row.warehouse_id, current: row.current_stock,
      reserved: row.reserved_stock, minimum: row.min_stock,
    })),
    movements: movements.rows.map((row) => ({ id: row.id, itemId: row.item_id, type: row.type, quantity: row.quantity })),
    salesTotals: sales.rows.map((row) => ({ id: row.id, total: row.total })),
    purchases: purchases.rows.map((row) => ({ id: row.id, total: row.total })),
    supplierObligations: suppliers.rows.map((row) => ({ id: row.id, balance: row.balance })),
    customerBalances: customers.rows.map((row) => ({ id: row.id, balance: row.balance })),
    ingredientCount: Number(ingredients.rows[0]?.count ?? '0'),
    storageBytes: usage.rows[0].recorded,
    recountedBytes: usage.rows[0].recounted,
    uomRows: String(BigInt(usage.rows[0].units) + BigInt(mappings.rows.length)),
  }
}

export async function reconcileUnitsOfMeasure(
  client: UomQueryable,
  tenantId: string,
  baseline?: UomReconciliationBaseline,
): Promise<UomReconciliationReport> {
  const items = await client.query<{ id: string; unit: string | null; cost_price: string; selling_price: string }>(
    `SELECT id, unit, cost_price::text AS cost_price, selling_price::text AS selling_price
     FROM items WHERE tenant_id = $1 ORDER BY id`,
    [tenantId],
  )
  const mappings = await client.query<{ id: string; item_id: string; unit_id: string; conversion_factor: string; quantity_increment: string; is_base: boolean; is_active: boolean; version: number; unit_active: boolean }>(
    `SELECT m.id, m.item_id, m.unit_id, m.conversion_factor::text AS conversion_factor,
            m.quantity_increment::text AS quantity_increment, m.is_base, m.is_active, m.version,
            u.is_active AS unit_active
     FROM item_units m
     JOIN units_of_measure u ON u.tenant_id = m.tenant_id AND u.id = m.unit_id
     WHERE m.tenant_id = $1 ORDER BY m.id`,
    [tenantId],
  )
  const itemCount = items.rows.length
  let missing = 0
  let duplicates = 0
  let invalidFactors = 0
  let withSingle = 0
  for (const item of items.rows) {
    const activeBases = mappings.rows.filter((mapping) =>
      mapping.item_id === item.id && mapping.is_base && mapping.is_active && mapping.unit_active)
    if (activeBases.length === 0) missing += 1
    else if (activeBases.length > 1) duplicates += 1
    else if (!isFactorOne(activeBases[0].conversion_factor)) invalidFactors += 1
    else withSingle += 1
  }
  const unresolved = await client.query<{ source: 'recipe_ingredients' | 'waste_log'; id: string; tenant_id: string; item_id: string; unit: string }>(
    `SELECT 'recipe_ingredients'::text AS source, id, tenant_id, ingredient_item_id AS item_id, unit
     FROM recipe_ingredients WHERE tenant_id = $1 AND item_unit_id IS NULL
     UNION ALL
     SELECT 'waste_log'::text AS source, id, tenant_id, item_id, unit
     FROM waste_log WHERE tenant_id = $1 AND item_unit_id IS NULL
     ORDER BY source, id`,
    [tenantId],
  )
  const ambiguous = await client.query<{ value: string; sources: string[] }>(
    `WITH base_mapping AS (
       SELECT DISTINCT ON (m.tenant_id, m.item_id) m.tenant_id, m.item_id, m.id AS mapping_id
       FROM item_units m
       WHERE m.tenant_id = $1 AND m.is_base AND m.is_active
       ORDER BY m.tenant_id, m.item_id, m.id
     ),
     identifiers AS (
       SELECT btrim(i.barcode) AS value, 'items.barcode'::text AS source,
              i.id AS item_id, COALESCE(bm.mapping_id, i.id) AS effective_mapping_id
       FROM items i
       LEFT JOIN base_mapping bm ON bm.tenant_id = i.tenant_id AND bm.item_id = i.id
       WHERE i.tenant_id = $1 AND i.barcode IS NOT NULL AND btrim(i.barcode) <> ''
       UNION ALL
       SELECT btrim(i.plu_code), 'items.plu_code', i.id, COALESCE(bm.mapping_id, i.id)
       FROM items i
       LEFT JOIN base_mapping bm ON bm.tenant_id = i.tenant_id AND bm.item_id = i.id
       WHERE i.tenant_id = $1 AND i.plu_code IS NOT NULL AND btrim(i.plu_code) <> ''
       UNION ALL
       SELECT btrim(m.barcode), 'item_units.barcode', m.item_id, m.id
       FROM item_units m
       WHERE m.tenant_id = $1 AND m.barcode IS NOT NULL AND btrim(m.barcode) <> ''
     )
     SELECT value, array_agg(DISTINCT source ORDER BY source) AS sources
     FROM identifiers
     GROUP BY value
     HAVING count(DISTINCT item_id::text || ':' || effective_mapping_id::text) > 1
     ORDER BY value`,
    [tenantId],
  )
  const links = await client.query<{ reason: string; count: string; ids: string }>(
    `WITH violations AS (
       SELECT ri.id, 'receipt_tenant_mismatch'::text AS reason
       FROM purchase_receipt_items ri
       LEFT JOIN purchase_receipts pr ON pr.id = ri.receipt_id
       WHERE ri.tenant_id = $1 AND (pr.id IS NULL OR pr.tenant_id IS DISTINCT FROM ri.tenant_id)
       UNION ALL
       SELECT ri.id, 'missing_or_foreign_purchase_order_item'
       FROM purchase_receipt_items ri
       LEFT JOIN purchase_order_items poi ON poi.id = ri.purchase_order_item_id AND poi.tenant_id = ri.tenant_id
       WHERE ri.tenant_id = $1 AND ri.purchase_order_item_id IS NOT NULL AND poi.id IS NULL
       UNION ALL
       SELECT ri.id, 'receipt_purchase_order_mismatch'
       FROM purchase_receipt_items ri
       JOIN purchase_order_items poi ON poi.id = ri.purchase_order_item_id AND poi.tenant_id = ri.tenant_id
       JOIN purchase_receipts pr ON pr.id = ri.receipt_id AND pr.tenant_id = ri.tenant_id
       WHERE ri.tenant_id = $1 AND ri.purchase_order_item_id IS NOT NULL
         AND pr.purchase_order_id IS DISTINCT FROM poi.purchase_order_id
       UNION ALL
       SELECT ri.id, 'purchase_order_tenant_mismatch'
       FROM purchase_receipt_items ri
       JOIN purchase_order_items poi ON poi.id = ri.purchase_order_item_id AND poi.tenant_id = ri.tenant_id
       LEFT JOIN purchase_orders po ON po.id = poi.purchase_order_id AND po.tenant_id = poi.tenant_id
       WHERE ri.tenant_id = $1 AND ri.purchase_order_item_id IS NOT NULL AND po.id IS NULL
       UNION ALL
       SELECT ri.id, 'item_mismatch'
       FROM purchase_receipt_items ri
       JOIN purchase_order_items poi ON poi.id = ri.purchase_order_item_id AND poi.tenant_id = ri.tenant_id
       WHERE ri.tenant_id = $1 AND ri.purchase_order_item_id IS NOT NULL
         AND ri.item_id IS DISTINCT FROM poi.item_id
       UNION ALL
       SELECT ri.id, 'item_tenant_mismatch'
       FROM purchase_receipt_items ri
       LEFT JOIN items i ON i.id = ri.item_id AND i.tenant_id = ri.tenant_id
       WHERE ri.tenant_id = $1 AND ri.item_id IS NOT NULL AND i.id IS NULL
     )
     SELECT reason, count(*)::text AS count, string_agg(id::text, ',' ORDER BY id) AS ids
     FROM violations GROUP BY reason ORDER BY reason`,
    [tenantId],
  )
  const stock = await client.query<{ item_id: string; warehouse_id: string; current_stock: string; reserved_stock: string; min_stock: string }>(
    `SELECT item_id, warehouse_id, current_stock::text AS current_stock,
            reserved_stock::text AS reserved_stock, min_stock::text AS min_stock
     FROM warehouse_stock WHERE tenant_id = $1 ORDER BY item_id, warehouse_id`,
    [tenantId],
  )
  const movements = await client.query<{ id: string; item_id: string; type: string; quantity: string }>(
    `SELECT id, item_id, type::text AS type, quantity::text AS quantity
     FROM stock_movements WHERE tenant_id = $1 ORDER BY id`,
    [tenantId],
  )
  const sales = await client.query<{ id: string; total: string }>(
    `SELECT id, total::text AS total FROM sales WHERE tenant_id = $1 ORDER BY id`,
    [tenantId],
  )
  const purchases = await client.query<{ id: string; total: string }>(
    `SELECT id, total::text AS total FROM purchases WHERE tenant_id = $1 ORDER BY id`,
    [tenantId],
  )
  const suppliers = await client.query<{ id: string; balance: string }>(
    `SELECT id, balance::text AS balance FROM suppliers WHERE tenant_id = $1 ORDER BY id`,
    [tenantId],
  )
  const customers = await client.query<{ id: string; balance: string }>(
    `SELECT id, balance::text AS balance FROM customers WHERE tenant_id = $1 ORDER BY id`,
    [tenantId],
  )
  const storage = await client.query<{ recorded: string; recalculated: string; new_rows: string }>(
    `SELECT COALESCE((SELECT storage_bytes::text FROM tenant_usage WHERE tenant_id = $1), '0') AS recorded,
            calculate_tenant_storage_bytes($1)::text AS recalculated,
            ((SELECT count(*) FROM units_of_measure WHERE tenant_id = $1) +
             (SELECT count(*) FROM item_units WHERE tenant_id = $1))::text AS new_rows`,
    [tenantId],
  )

  const differences: UomReconciliationFinding[] = []
  const currentStock = stock.rows.map((row) => ({
    itemId: row.item_id, warehouseId: row.warehouse_id, current: row.current_stock,
    reserved: row.reserved_stock, minimum: row.min_stock,
  }))
  const currentMovements = movements.rows.map((row) => ({ id: row.id, itemId: row.item_id, quantity: row.quantity }))
  if (baseline) {
    const baselineItem = new Map(baseline.items.map((item) => [item.id, item]))
    for (const item of items.rows) {
      const before = baselineItem.get(item.id)
      if (!before) differences.push({ kind: 'item_added', id: item.id, detail: 'new item identity' })
      else {
        if ((before.unit ?? '') !== (item.unit ?? '') && (before.unit ?? '').trim() !== '') {
          differences.push({ kind: 'label_changed', id: item.id, detail: (before.unit ?? '') + ' -> ' + (item.unit ?? '') })
        }
        if (before.costPrice !== item.cost_price || before.sellingPrice !== item.selling_price) {
          differences.push({ kind: 'price_changed', id: item.id, detail: before.costPrice + '/' + before.sellingPrice + ' -> ' + item.cost_price + '/' + item.selling_price })
        }
      }
    }
    for (const row of baseline.items) {
      if (!items.rows.some((item) => item.id === row.id)) {
        differences.push({ kind: 'item_removed', id: row.id, detail: 'missing item identity' })
      }
    }
    const keyOfStock = (row: { itemId: string; warehouseId: string }) => row.itemId + ':' + row.warehouseId
    const beforeStock = new Map(baseline.stock.map((row) => [keyOfStock(row), row]))
    for (const row of currentStock) {
      const before = beforeStock.get(keyOfStock(row))
      if (!before) differences.push({ kind: 'stock_row_added', id: keyOfStock(row), detail: row.current })
      else if (before.current !== row.current || before.reserved !== row.reserved || before.minimum !== row.minimum) {
        differences.push({ kind: 'stock_changed', id: keyOfStock(row), detail: before.current + '/' + before.reserved + '/' + before.minimum + ' -> ' + row.current + '/' + row.reserved + '/' + row.minimum })
      }
    }
    for (const row of baseline.stock) if (!currentStock.some((current) => keyOfStock(current) === keyOfStock(row))) {
      differences.push({ kind: 'stock_row_removed', id: keyOfStock(row), detail: row.current })
    }
    const beforeMovements = new Map(baseline.movements.map((row) => [row.id, row]))
    for (const row of movements.rows) {
      const before = beforeMovements.get(row.id)
      if (!before) differences.push({ kind: 'movement_added', id: row.id, detail: row.quantity })
      else if (before.quantity !== row.quantity || before.itemId !== row.item_id || before.type !== row.type) {
        differences.push({
          kind: 'movement_changed',
          id: row.id,
          detail: before.itemId + '/' + before.type + '/' + before.quantity + ' -> ' + row.item_id + '/' + row.type + '/' + row.quantity,
        })
      }
    }
    if (baseline.movements.length !== movements.rows.length) {
      differences.push({ kind: 'movement_count_changed', id: tenantId, detail: baseline.movements.length + ' -> ' + movements.rows.length })
    }
    const compareTotals = (
      beforeRows: Array<{ id: string; total: string }>,
      currentRows: Array<{ id: string; total: string }>,
      prefix: string,
    ) => {
      const beforeById = new Map(beforeRows.map((row) => [row.id, row.total]))
      for (const row of currentRows) {
        if (!beforeById.has(row.id)) differences.push({ kind: prefix + '_added', id: row.id, detail: row.total })
        else if (beforeById.get(row.id) !== row.total) {
          differences.push({ kind: prefix + '_total_changed', id: row.id, detail: String(beforeById.get(row.id)) + ' -> ' + row.total })
        }
      }
      for (const row of beforeRows) if (!currentRows.some((current) => current.id === row.id)) {
        differences.push({ kind: prefix + '_removed', id: row.id, detail: row.total })
      }
    }
    compareTotals(baseline.salesTotals, sales.rows, 'sale')
    compareTotals(baseline.purchases, purchases.rows, 'purchase')
    const compareBalances = (
      label: string,
      beforeRows: Array<{ id: string; balance: string }>,
      currentRows: Array<{ id: string; balance: string }>,
    ) => {
      const beforeById = new Map(beforeRows.map((row) => [row.id, row.balance]))
      for (const row of currentRows) {
        if (!beforeById.has(row.id)) differences.push({ kind: label + '_added', id: row.id, detail: row.balance })
        else if (beforeById.get(row.id) !== row.balance) {
          differences.push({ kind: label + '_changed', id: row.id, detail: String(beforeById.get(row.id)) + ' -> ' + row.balance })
        }
      }
      for (const row of beforeRows) if (!currentRows.some((current) => current.id === row.id)) {
        differences.push({ kind: label + '_removed', id: row.id, detail: row.balance })
      }
    }
    compareBalances('supplier_balance', baseline.supplierObligations, suppliers.rows)
    compareBalances('customer_balance', baseline.customerBalances, customers.rows)
    for (const row of baseline.mappings) {
      const current = mappings.rows.find((mapping) => mapping.id === row.id)
      if (!current) differences.push({ kind: 'mapping_removed', id: row.id, detail: row.factor })
      else if (current.conversion_factor !== row.factor || current.quantity_increment !== row.increment || current.version !== row.version) {
        differences.push({ kind: 'mapping_changed', id: row.id, detail: row.factor + ' -> ' + current.conversion_factor })
      }
    }
    // A baseline captured before migration 0183 has no item_units rows; the first
    // backfill creates the base mappings, so those additions are expected.
    if (baseline.mappingsCaptured) {
      for (const row of mappings.rows) if (!baseline.mappings.some((mapping) => mapping.id === row.id)) {
        differences.push({ kind: 'mapping_added', id: row.id, detail: row.conversion_factor })
      }
    }
  }
  const storageRow = storage.rows[0]
  const recorded = storageRow?.recorded ?? '0'
  const recalculated = storageRow?.recalculated ?? '0'
  const newRows = BigInt(storageRow?.new_rows ?? '0')
  const recordedDelta = baseline ? BigInt(recorded) - BigInt(baseline.storageBytes) : null
  let correction: bigint | null = null
  let expectedDelta: bigint | null = null
  if (baseline && recordedDelta !== null) {
    if (baseline.recountedBytes == null || baseline.uomRows == null) {
      differences.push({ kind: 'storage_baseline_incomplete', id: tenantId, detail: 'Recapture with storage recount privileges' })
    } else {
      correction = BigInt(baseline.recountedBytes) - BigInt(baseline.storageBytes)
      expectedDelta = (newRows - BigInt(baseline.uomRows)) * BigInt(300)
      if (recordedDelta - correction !== expectedDelta) {
        differences.push({ kind: 'storage_delta_mismatch', id: tenantId,
          detail: `Expected ${expectedDelta} bytes after drift correction, measured ${recordedDelta - correction}` })
      }
    }
  }
  return {
    tenantId,
    itemCount,
    itemsWithSingleActiveBase: withSingle,
    missingBaseMappings: missing,
    duplicateBaseMappings: duplicates,
    invalidBaseFactors: invalidFactors,
    blankLegacyLabels: items.rows.filter((item) => item.unit === null || item.unit.trim() === '').length,
    unresolvedConsumption: unresolved.rows.map((row) => ({
      table: row.source, id: row.id, tenantId: row.tenant_id, itemId: row.item_id, unit: row.unit,
    })),
    ambiguousIdentifiers: ambiguous.rows,
    inconsistentSourceLinks: links.rows.map((row) => ({ reason: row.reason, count: Number(row.count), ids: row.ids.split(',') })),
    currentStock,
    historicalMovements: currentMovements,
    mappingCount: mappings.rows.length,
    storage: {
      recordedBytes: recorded,
      recalculatedBytes: recalculated,
      differs: recorded !== recalculated,
      newTableRows: Number(newRows),
      expectedNewTableBytes: String(newRows * BigInt(300)),
      recordedDeltaBytes: recordedDelta?.toString() ?? null,
      driftCorrectionBytes: correction?.toString() ?? null,
      expectedDeltaBytes: expectedDelta?.toString() ?? null,
    },
    totalStock: sumDecimal(currentStock.map((row) => row.current)),
    totalSales: sumDecimal(sales.rows.map((row) => row.total)),
    totalPurchases: sumDecimal(purchases.rows.map((row) => row.total)),
    totalSupplierBalances: sumDecimal(suppliers.rows.map((row) => row.balance)),
    totalCustomerBalances: sumDecimal(customers.rows.map((row) => row.balance)),
    differences,
  }
}
