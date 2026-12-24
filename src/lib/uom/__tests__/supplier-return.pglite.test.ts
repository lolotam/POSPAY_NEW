/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { purchasing, req, result, v1, ctx } from '../test-support/purchasing'
import { asAppUser, seedReferenceFixture, setStock } from '../test-support/fixtures'
import { POST as purchase } from '@/app/api/purchases/route'
import { GET as read, PUT as submit } from '@/app/api/purchases/[id]/route'
import { POST as returnPurchase } from '@/app/api/purchases/[id]/return/route'
import { POST as returnPreview } from '@/app/api/purchases/[id]/return-preview/route'
import { POST as receive } from '@/app/api/purchase-orders/[id]/receive/route'
import { POST as invoice } from '@/app/api/purchase-orders/[id]/create-invoice/route'

type PurchasingFixture = Parameters<Parameters<typeof purchasing>[0]>[0]
type SqlFn = PurchasingFixture['sql']
type QueryEntry = PurchasingFixture['queries'][number]

interface PurchaseLineRow {
  id: string
  itemId: string | null
  purchaseReceiptItemId: string | null
  quantity: string
  baseQuantity: string | null
  conversionFactor: string | null
  total: string
}

interface ReturnPreviewLine {
  originalPurchaseItemId: string
  purchaseReceiptItemId: string | null
  conversionFactor: string
  baseQuantity: string
  supplierCredit: string
  remainingBaseQuantityAfter: string
}

interface ReturnPreviewBody {
  currency: string
  purchaseId: string
  lines: ReturnPreviewLine[]
  totals: {
    requestedBaseQuantity: string
    supplierCredit: string
  }
}

async function createDirectPurchase(
  f: PurchasingFixture,
  item: object,
  itemSerials: Record<string, string> = {},
) {
  const created = await result(purchase(v1({ ...f.doc, items: [item] })))
  await result(submit(req({ status: 'pending', itemSerials }), ctx(created.id)))
  const view = await result(read(req(), ctx(created.id)))
  return {
    id: String(created.id),
    view,
    line: view.items[0] as PurchaseLineRow,
  }
}

async function captureState(sql: SqlFn, itemId: string, supplierId: string) {
  const purchasesRows = await sql(
    `select id, status, is_return, return_against, return_reason, subtotal, tax_amount, total, paid_amount
     from purchases where tenant_id=$1 order by id`,
  )
  const purchaseItemsRows = await sql(
    `select id, purchase_id, quantity, base_quantity, stock_posted, original_purchase_item_id,
            total, tax_amount, allocated_components
     from purchase_items where tenant_id=$1 order by id`,
  )
  const stock = await sql(
    'select id, current_stock, reserved_stock from warehouse_stock where tenant_id=$1 and item_id=$2 order by id',
    itemId,
  )
  const allStock = await sql(
    'select id, item_id, warehouse_id, current_stock, reserved_stock from warehouse_stock where tenant_id=$1 order by id',
  )
  const stockMovementsRows = await sql(
    `select id, item_id, warehouse_id, type, quantity, reference_type, reference_id,
            purchase_item_id, purchase_receipt_item_id
     from stock_movements where tenant_id=$1 order by id`,
  )
  const serials = await sql(
    'select id, status, warehouse_id from item_serial_numbers where tenant_id=$1 order by id',
  )
  const serialMoves = await sql(
    `select id, serial_number_id, from_status, to_status, reference_type, reference_id,
            purchase_item_id, purchase_receipt_item_id
     from serial_number_movements where tenant_id=$1 order by id`,
  )
  const supplier = await sql(
    'select id, balance from suppliers where tenant_id=$1 and id=$2',
    supplierId,
  )
  const allSuppliers = await sql(
    'select id, balance from suppliers where tenant_id=$1 order by id',
  )
  const supplierAudit = await sql(
    `select id, supplier_id, type, amount, previous_balance, new_balance, reference_type, reference_id
     from supplier_balance_audit where tenant_id=$1 order by id`,
  )
  const glEntries = await sql(
    `select id, account_id, debit, credit, voucher_type, voucher_id, party_type, party_id
     from gl_entries where tenant_id=$1 order by id`,
  )
  const documentCounters = await sql(
    'select series, last_value::text as last_value from document_counters where tenant_id=$1 order by series',
  )
  return {
    purchases: purchasesRows,
    purchaseItems: purchaseItemsRows,
    stock,
    allStock,
    stockMovements: stockMovementsRows,
    serials,
    serialMoves,
    supplier,
    allSuppliers,
    supplierAudit,
    glEntries,
    documentCounters,
  }
}

function toMinor(amount: unknown, decimals = 3): number {
  const text = String(amount ?? '0').trim()
  const negative = text.startsWith('-')
  const unsigned = negative ? text.slice(1) : text
  const [wholePart = '0', fracPart = ''] = unsigned.split('.')
  const scale = Math.pow(10, decimals)
  const value = Number(wholePart) * scale + Number(fracPart.padEnd(decimals, '0').slice(0, decimals))
  return negative ? -value : value
}

function toFils(amount: unknown): number {
  return toMinor(amount, 3)
}

async function assertPostedBalancedGl(sql: SqlFn, voucherId: string, decimals = 3) {
  const glRows = await sql(
    `select account_id, debit, credit, voucher_type, voucher_id, party_type, party_id
     from gl_entries where tenant_id=$1 and voucher_id=$2 order by id`,
    voucherId,
  )
  expect(glRows.length).toBeGreaterThan(0)
  let totalDebit = 0
  let totalCredit = 0
  for (const row of glRows) {
    const debit = toMinor(row.debit, decimals)
    const credit = toMinor(row.credit, decimals)
    expect(debit).toBeGreaterThanOrEqual(0)
    expect(credit).toBeGreaterThanOrEqual(0)
    totalDebit += debit
    totalCredit += credit
  }
  expect(totalDebit).toBeGreaterThan(0)
  expect(totalDebit).toBe(totalCredit)
  return glRows
}

async function assertBalancedGlIfPosted(sql: SqlFn, voucherId: string) {
  const glRows = await sql(
    'select account_id, debit, credit from gl_entries where tenant_id=$1 and voucher_id=$2',
    voucherId,
  )
  if (glRows.length === 0) return
  const totalDebit = glRows.reduce((sum, row) => sum + toFils(row.debit), 0)
  const totalCredit = glRows.reduce((sum, row) => sum + toFils(row.credit), 0)
  expect(totalDebit).toBeGreaterThan(0)
  expect(totalDebit).toBe(totalCredit)
}

interface LockOrderOptions {
  receiptBacked?: boolean
  serialized?: boolean
  differentUnit?: boolean
  deductsStock?: boolean
  glEnabled?: boolean
}

function assertLockOrder(
  queries: QueryEntry[],
  options: LockOrderOptions = {},
) {
  const findLock = (pattern: RegExp, mode: 'for update' | 'for key share' = 'for update') =>
    queries.findIndex(q => pattern.test(q.sql) && q.sql.includes(mode))
  const findAny = (pattern: RegExp) => queries.findIndex(q => pattern.test(q.sql))

  const purchaseLock = findLock(/\bfrom purchases\b/)
  const purchaseItemLock = findLock(/\bfrom purchase_items\b/)
  const userLock = findLock(/\bfrom users\b/, 'for key share')
  const supplierLock = findLock(/\bfrom suppliers\b/)
  const advisoryLock = findAny(/\bpg_advisory_xact_lock\b/)
  const counterInsert = findAny(/\binsert into document_counters\b/)
  const itemLock = findLock(/\bfrom items\b/)
  const unitLock = findLock(/\bfrom units_of_measure\b/, 'for key share')
  const itemUnitLock = findLock(/\bfrom item_units\b/, 'for key share')
  const stockLock = findLock(/\bfrom warehouse_stock\b/)
  const insertPurchase = findAny(/\binsert into purchases\b/)

  if (options.receiptBacked) {
    const poLock = findLock(/\bfrom purchase_orders\b/)
    const poItemLock = findLock(/\bfrom purchase_order_items\b/)
    const receiptLock = findLock(/\bfrom purchase_receipts\b/)
    const receiptItemLock = findLock(/\bfrom purchase_receipt_items\b/)
    expect(poLock).toBeGreaterThanOrEqual(0)
    expect(poItemLock).toBeGreaterThan(poLock)
    expect(receiptLock).toBeGreaterThan(poItemLock)
    expect(receiptItemLock).toBeGreaterThan(receiptLock)
    expect(purchaseLock).toBeGreaterThan(receiptItemLock)
  } else {
    expect(purchaseLock).toBeGreaterThanOrEqual(0)
  }

  expect(purchaseItemLock).toBeGreaterThan(purchaseLock)
  expect(userLock).toBeGreaterThan(purchaseItemLock)
  expect(supplierLock).toBeGreaterThan(userLock)
  expect(advisoryLock).toBeGreaterThan(supplierLock)
  expect(counterInsert).toBeGreaterThan(advisoryLock)
  expect(itemLock).toBeGreaterThan(counterInsert)
  // Every v1 return locks units_of_measure and item_units FOR KEY SHARE in slot 11b.
  expect(unitLock).toBeGreaterThan(itemLock)
  expect(itemUnitLock).toBeGreaterThan(unitLock)

  const deductsStock = options.deductsStock !== false
  if (deductsStock) {
    expect(stockLock).toBeGreaterThan(itemUnitLock)
    if (options.serialized) {
      const serialLock = findLock(/\bfrom item_serial_numbers\b/)
      expect(serialLock).toBeGreaterThan(stockLock)
      expect(insertPurchase).toBeGreaterThan(serialLock)
    } else {
      expect(insertPurchase).toBeGreaterThan(stockLock)
    }
  } else {
    expect(stockLock).toBe(-1)
    expect(insertPurchase).toBeGreaterThan(itemUnitLock)
  }

  const insertGl = findAny(/\binsert into gl_entries\b/)
  if (options.glEnabled) {
    expect(insertGl).toBeGreaterThan(insertPurchase)
  } else if (insertGl >= 0) {
    expect(insertGl).toBeGreaterThan(insertPurchase)
  }
}

async function runV1ReturnChecked<T = Record<string, unknown>>(
  queries: QueryEntry[],
  call: () => Promise<Response | undefined>,
  options: LockOrderOptions = {},
): Promise<T> {
  queries.length = 0
  const body = await result(call(), 201) as T
  assertLockOrder(queries, options)
  return body
}

async function seedGlAccounting(
  pg: PurchasingFixture['pg'],
  tenantId: string,
  currency = 'KWD',
) {
  const fiscalYearId = randomUUID()
  const stockAccountId = randomUUID()
  const payableAccountId = randomUUID()
  const cashAccountId = randomUUID()
  const taxAccountId = randomUUID()

  await pg.query(
    `INSERT INTO fiscal_years (id, tenant_id, name, start_date, end_date, is_closed)
     VALUES ($1, $2, '2020-2035', '2020-01-01', '2035-12-31', false)`,
    [fiscalYearId, tenantId],
  )
  await pg.query(
    `INSERT INTO chart_of_accounts
       (id, tenant_id, name, account_number, root_type, account_type, currency, is_active, is_group)
     VALUES
       ($1, $5, 'Inventory', '1300', 'asset', 'stock', $6, true, false),
       ($2, $5, 'Accounts Payable', '2100', 'liability', 'payable', $6, true, false),
       ($3, $5, 'Cash', '1200', 'asset', 'cash', $6, true, false),
       ($4, $5, 'Input Tax', '1400', 'asset', 'tax', $6, true, false)`,
    [stockAccountId, payableAccountId, cashAccountId, taxAccountId, tenantId, currency],
  )
  await pg.query(
    `INSERT INTO accounting_settings (
       tenant_id, default_stock_account_id, default_payable_account_id, default_cash_account_id,
       default_tax_account_id, current_fiscal_year_id, auto_post_sales, auto_post_purchases
     ) VALUES ($1, $2, $3, $4, $5, $6, true, true)`,
    [tenantId, stockAccountId, payableAccountId, cashAccountId, taxAccountId, fiscalYearId],
  )
  return { fiscalYearId, stockAccountId, payableAccountId, cashAccountId, taxAccountId }
}

async function seedDirectPurchaseWithEvidence(
  pg: PurchasingFixture['pg'],
  params: {
    tenantId: string
    branchId: string
    supplierId: string
    warehouseId: string
    itemId: string
    itemName: string
    itemUnitId: string
    unitCode: string
    baseUnitCode: string
    conversionFactor: string
    quantityIncrement: string
    unitVersion: number
    quantity: string
    baseQuantity: string
    unitPrice: string
    subtotal: string
    taxAmount: string
    total: string
    taxRate: string
    taxBreakdown: object[] | null
    allocatedComponents: object
  },
) {
  const purchaseNo = 'GLP-' + randomUUID().slice(0, 8)
  const purRes = await pg.query<{ id: string }>(
    `INSERT INTO purchases (
       tenant_id, purchase_no, supplier_id, warehouse_id, branch_id,
       subtotal, tax_amount, tax_breakdown, total, paid_amount, status, is_return
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, '0.000', 'pending', false)
     RETURNING id`,
    [
      params.tenantId,
      purchaseNo,
      params.supplierId,
      params.warehouseId,
      params.branchId,
      params.subtotal,
      params.taxAmount,
      params.taxBreakdown ? JSON.stringify(params.taxBreakdown) : null,
      params.total,
    ],
  )
  const purchaseId = purRes.rows[0].id
  const lineRes = await pg.query<{ id: string }>(
    `INSERT INTO purchase_items (
       tenant_id, purchase_id, item_id, item_name, quantity, unit_price, total,
       tax, tax_rate, tax_amount, tax_breakdown, allocated_components,
       stock_posted, item_unit_id, unit_code, base_unit_code, conversion_factor,
       quantity_increment, unit_version, base_quantity
     ) VALUES (
       $1, $2, $3, $4, $5, $6, $7,
       $8, $9, $8, $10::jsonb, $11::jsonb,
       true, $12, $13, $14, $15, $16, $17, $18
     ) RETURNING id`,
    [
      params.tenantId,
      purchaseId,
      params.itemId,
      params.itemName,
      params.quantity,
      params.unitPrice,
      params.total,
      params.taxAmount,
      params.taxRate,
      params.taxBreakdown ? JSON.stringify(params.taxBreakdown) : null,
      JSON.stringify(params.allocatedComponents),
      params.itemUnitId,
      params.unitCode,
      params.baseUnitCode,
      params.conversionFactor,
      params.quantityIncrement,
      params.unitVersion,
      params.baseQuantity,
    ],
  )
  const purchaseItemId = lineRes.rows[0].id
  await pg.query(
    `INSERT INTO stock_movements (
       tenant_id, warehouse_id, branch_id, item_id, type, quantity,
       reference_type, reference_id, purchase_item_id
     ) VALUES ($1, $2, $3, $4, 'in', $5, 'purchase', $6, $7)`,
    [
      params.tenantId,
      params.warehouseId,
      params.branchId,
      params.itemId,
      params.baseQuantity,
      purchaseId,
      purchaseItemId,
    ],
  )
  await setStock(pg, params.tenantId, params.warehouseId, params.itemId, params.baseQuantity)
  await pg.query(
    'UPDATE suppliers SET balance = balance + $3::numeric WHERE tenant_id = $1 AND id = $2',
    [params.tenantId, params.supplierId, params.total],
  )
  return { purchaseId, purchaseItemId, purchaseNo }
}

async function seedAmbiguousPurchase(
  pg: PurchasingFixture['pg'],
  params: {
    tenantId: string
    branchId: string
    supplierId: string
    warehouseId: string
    itemId: string
    itemUnitId: string
    purchaseOrderItemId?: string | null
    purchaseReceiptItemId?: string | null
    stockPosted: boolean | null
    total?: string
  },
) {
  const total = params.total ?? '6.000'
  const purchaseNo = 'AMB-' + randomUUID().slice(0, 8)
  const purRes = await pg.query<{ id: string }>(
    `INSERT INTO purchases (
       tenant_id, purchase_no, supplier_id, warehouse_id, branch_id,
       subtotal, tax_amount, total, paid_amount, status, is_return
     ) VALUES ($1, $2, $3, $4, $5, $6, '0.000', $6, '0.000', 'pending', false)
     RETURNING id`,
    [params.tenantId, purchaseNo, params.supplierId, params.warehouseId, params.branchId, total],
  )
  const purchaseId = purRes.rows[0].id
  const lineRes = await pg.query<{ id: string }>(
    `INSERT INTO purchase_items (
       tenant_id, purchase_id, item_id, item_name, quantity, unit_price, total,
       tax, tax_rate, tax_amount, purchase_order_item_id, purchase_receipt_item_id, stock_posted,
       item_unit_id, unit_code, base_unit_code, conversion_factor,
       quantity_increment, unit_version, base_quantity
     ) VALUES (
       $1, $2, $3, 'Fixture W', '1.000', $4, $4,
       '0.000', '0.00', '0.000', $5, $6, $7,
       $8, 'carton', 'pcs', '24.000000000', '1.0000', 1, '24.000'
     ) RETURNING id`,
    [
      params.tenantId,
      purchaseId,
      params.itemId,
      total,
      params.purchaseOrderItemId ?? null,
      params.purchaseReceiptItemId ?? null,
      params.stockPosted,
      params.itemUnitId,
    ],
  )
  return { purchaseId, purchaseItemId: lineRes.rows[0].id }
}

test('US4 FR-029 AC-1 FR-029 AC-4 FR-056 FR-058 original carton return succeeds after factor change and deactivation with preview parity, and rejects 49 against 48', () =>
  purchasing(async (f) => {
    const { w, doc, line, queries, sql } = f
    const purchased = await createDirectPurchase(f, { ...line, quantity: '2' })
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '48.000' }])
    expect(await sql('select balance from suppliers where tenant_id=$1 and id=$2', doc.supplierId))
      .toEqual([{ balance: '12.000' }])

    // FR-029 AC-4: Explicit 49 pcs against 48 pcs original purchase -> 400 UOM_SUPPLIER_RETURN_OVER_QUANTITY
    const before49 = await captureState(sql, w.itemId, doc.supplierId)
    await result(
      returnPurchase(
        v1({
          items: [{
            originalPurchaseItemId: purchased.line.id,
            itemUnitId: w.baseMappingId,
            unitVersion: 1,
            quantity: '49',
          }],
        }),
        ctx(purchased.id),
      ),
      400,
      'UOM_SUPPLIER_RETURN_OVER_QUANTITY',
    )
    expect(await captureState(sql, w.itemId, doc.supplierId)).toEqual(before49)

    // Deactivation must clear default flags under item_units_default_*_rule.
    await sql(
      `update item_units
       set conversion_factor = 20, version = 2, is_active = false,
           is_default_purchase = false, is_default_sale = false
       where tenant_id = $1 and id = $2`,
      w.cartonMappingId,
    )

    const returnItem = {
      originalPurchaseItemId: purchased.line.id,
      itemUnitId: w.cartonMappingId,
      unitVersion: 1,
      quantity: '1',
    }
    const preview = await result(
      returnPreview(v1({ items: [returnItem] }), ctx(purchased.id)),
      200,
    ) as ReturnPreviewBody
    const previewLine = preview.lines[0]
    expect(previewLine).toMatchObject({
      originalPurchaseItemId: purchased.line.id,
      baseQuantity: '24.000',
      conversionFactor: '24.000000000',
      supplierCredit: '6.000',
      remainingBaseQuantityAfter: '24.000',
    })

    const ret = await runV1ReturnChecked<{ id: string }>(
      queries,
      () => returnPurchase(v1({ returnReason: 'defective', items: [returnItem] }), ctx(purchased.id)),
    )

    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '24.000' }])
    expect(await sql('select balance from suppliers where tenant_id=$1 and id=$2', doc.supplierId))
      .toEqual([{ balance: '6.000' }])

    const returnLines = await sql(
      `select id, quantity, base_quantity, conversion_factor, total,
              original_purchase_item_id, purchase_receipt_item_id, stock_posted
       from purchase_items where tenant_id=$1 and purchase_id=$2`,
      ret.id,
    )
    expect(returnLines).toHaveLength(1)
    const returnLineId = String(returnLines[0].id)
    expect(returnLines[0]).toMatchObject({
      quantity: '-1.000',
      base_quantity: '-' + previewLine.baseQuantity,
      conversion_factor: previewLine.conversionFactor,
      total: '-' + previewLine.supplierCredit,
      original_purchase_item_id: previewLine.originalPurchaseItemId,
      purchase_receipt_item_id: previewLine.purchaseReceiptItemId,
      stock_posted: true,
    })

    expect(await sql(
      `select type, quantity, reference_type, reference_id, purchase_item_id
       from stock_movements where tenant_id=$1 and reference_id=$2`,
      ret.id,
    )).toEqual([{
      type: 'out',
      quantity: '24.000',
      reference_type: 'purchase',
      reference_id: ret.id,
      purchase_item_id: returnLineId,
    }])
  }), 240000)

test('US4 FR-052 FR-053 FR-055 different-unit 3pc and 6pc returns match preview, reconcile 10.000 KWD residual, and reject stale previews', () =>
  purchasing(async (f) => {
    const { pg, a, w, doc, line, queries, sql } = f

    // Part A: 1 carton (24 pcs, 6.000 KWD) -> return 3 pcs (0.750) then 6 pcs (1.500)
    const sixKwd = await createDirectPurchase(f, { ...line, quantity: '1', unitPrice: '6' })

    const req3 = {
      originalPurchaseItemId: sixKwd.line.id,
      itemUnitId: w.baseMappingId,
      unitVersion: 1,
      quantity: '3',
    }
    const prev3 = await result(returnPreview(v1({ items: [req3] }), ctx(sixKwd.id)), 200) as ReturnPreviewBody
    expect(prev3.lines[0]).toMatchObject({ baseQuantity: '3.000', supplierCredit: '0.750' })
    const ret3 = await runV1ReturnChecked<{ id: string }>(
      queries,
      () => returnPurchase(v1({ returnReason: 'excess_quantity', items: [req3] }), ctx(sixKwd.id)),
      { differentUnit: true },
    )
    const [ret3Line] = await sql(
      'select base_quantity, original_purchase_item_id, total, stock_posted from purchase_items where tenant_id=$1 and purchase_id=$2',
      ret3.id,
    )
    expect(ret3Line).toMatchObject({
      base_quantity: '-' + prev3.lines[0].baseQuantity,
      original_purchase_item_id: prev3.lines[0].originalPurchaseItemId,
      total: '-' + prev3.lines[0].supplierCredit,
      stock_posted: true,
    })
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '21.000' }])
    expect(await sql('select balance from suppliers where tenant_id=$1 and id=$2', doc.supplierId))
      .toEqual([{ balance: '5.250' }])
    await assertBalancedGlIfPosted(sql, ret3.id)

    const req6 = {
      originalPurchaseItemId: sixKwd.line.id,
      itemUnitId: w.baseMappingId,
      unitVersion: 1,
      quantity: '6',
    }
    const prev6 = await result(returnPreview(v1({ items: [req6] }), ctx(sixKwd.id)), 200) as ReturnPreviewBody
    expect(prev6.lines[0]).toMatchObject({ baseQuantity: '6.000', supplierCredit: '1.500' })
    const ret6 = await runV1ReturnChecked<{ id: string }>(
      queries,
      () => returnPurchase(v1({ returnReason: 'excess_quantity', items: [req6] }), ctx(sixKwd.id)),
      { differentUnit: true },
    )
    const [ret6Line] = await sql(
      'select base_quantity, original_purchase_item_id, total, stock_posted from purchase_items where tenant_id=$1 and purchase_id=$2',
      ret6.id,
    )
    expect(ret6Line).toMatchObject({
      base_quantity: '-' + prev6.lines[0].baseQuantity,
      original_purchase_item_id: prev6.lines[0].originalPurchaseItemId,
      total: '-' + prev6.lines[0].supplierCredit,
      stock_posted: true,
    })
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '15.000' }])
    expect(await sql('select balance from suppliers where tenant_id=$1 and id=$2', doc.supplierId))
      .toEqual([{ balance: '3.750' }])
    await assertBalancedGlIfPosted(sql, ret6.id)

    // Part B: Independent 10.000 KWD carton (24 pcs) residual reconciliation -> 0.417 + 9.583 = 10.000
    const wd = await seedReferenceFixture(pg, a, 'WD')
    await setStock(pg, a.tenantId, a.warehouseId, wd.itemId, '0')
    const tenKwd = await createDirectPurchase(f, {
      itemId: wd.itemId,
      itemName: 'WD',
      itemUnitId: wd.cartonMappingId,
      unitVersion: 1,
      quantity: '1',
      unitPrice: '10',
    })
    const wdBalBefore = toFils(
      (await sql('select balance from suppliers where tenant_id=$1 and id=$2', doc.supplierId))[0].balance,
    )

    const prev1 = await result(
      returnPreview(
        v1({
          items: [{
            originalPurchaseItemId: tenKwd.line.id,
            itemUnitId: wd.baseMappingId,
            unitVersion: 1,
            quantity: '1',
          }],
        }),
        ctx(tenKwd.id),
      ),
      200,
    ) as ReturnPreviewBody
    expect(prev1.lines[0].supplierCredit).toBe('0.417')
    const ret1 = await runV1ReturnChecked<{ total: string }>(
      queries,
      () => returnPurchase(
        v1({
          total: '0.417',
          items: [{
            originalPurchaseItemId: tenKwd.line.id,
            itemUnitId: wd.baseMappingId,
            unitVersion: 1,
            quantity: '1',
          }],
        }),
        ctx(tenKwd.id),
      ),
      { differentUnit: true },
    )
    expect(ret1.total).toBe('-0.417')

    const prev23 = await result(
      returnPreview(
        v1({
          items: [{
            originalPurchaseItemId: tenKwd.line.id,
            itemUnitId: wd.baseMappingId,
            unitVersion: 1,
            quantity: '23',
          }],
        }),
        ctx(tenKwd.id),
      ),
      200,
    ) as ReturnPreviewBody
    expect(prev23.lines[0].supplierCredit).toBe('9.583')
    const ret23 = await runV1ReturnChecked<{ total: string }>(
      queries,
      () => returnPurchase(
        v1({
          total: '9.583',
          items: [{
            originalPurchaseItemId: tenKwd.line.id,
            itemUnitId: wd.baseMappingId,
            unitVersion: 1,
            quantity: '23',
          }],
        }),
        ctx(tenKwd.id),
      ),
      { differentUnit: true },
    )
    expect(ret23.total).toBe('-9.583')
    expect(toFils(ret1.total) + toFils(ret23.total)).toBe(-10000)
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', wd.itemId))
      .toEqual([{ current_stock: '0.000' }])
    const wdBalAfter = toFils(
      (await sql('select balance from suppliers where tenant_id=$1 and id=$2', doc.supplierId))[0].balance,
    )
    expect(wdBalBefore - wdBalAfter).toBe(10000)

    // Part C: Stale preview refusal on fresh 24-pc carton
    const fresh = await createDirectPurchase(f, { ...line, quantity: '1', unitPrice: '6' })
    const staleItem = {
      originalPurchaseItemId: fresh.line.id,
      itemUnitId: w.baseMappingId,
      unitVersion: 1,
      quantity: '15',
    }
    const stalePrev = await result(
      returnPreview(v1({ items: [staleItem] }), ctx(fresh.id)),
      200,
    ) as ReturnPreviewBody
    expect(stalePrev.totals.supplierCredit).toBe('3.750')

    // Competing 10-pc return consumes allowance before stale 15-pc return is submitted.
    await runV1ReturnChecked(
      queries,
      () => returnPurchase(
        v1({
          items: [{
            originalPurchaseItemId: fresh.line.id,
            itemUnitId: w.baseMappingId,
            unitVersion: 1,
            quantity: '10',
          }],
        }),
        ctx(fresh.id),
      ),
      { differentUnit: true },
    )
    const beforeStale = await captureState(sql, w.itemId, doc.supplierId)
    await result(
      returnPurchase(
        v1({ total: stalePrev.totals.supplierCredit, items: [staleItem] }),
        ctx(fresh.id),
      ),
      400,
      'UOM_SUPPLIER_RETURN_OVER_QUANTITY',
    )
    expect(await captureState(sql, w.itemId, doc.supplierId)).toEqual(beforeStale)

    // Stale wrong total on valid remaining quantity (14 pcs -> 3.500 KWD, send 3.750)
    await result(
      returnPurchase(
        v1({
          total: '3.750',
          items: [{
            originalPurchaseItemId: fresh.line.id,
            itemUnitId: w.baseMappingId,
            unitVersion: 1,
            quantity: '14',
          }],
        }),
        ctx(fresh.id),
      ),
      400,
      'UOM_TOTAL_MISMATCH',
    )
    expect(await captureState(sql, w.itemId, doc.supplierId)).toEqual(beforeStale)
  }), 240000)

test('US4 T098 plan §5.1 receipt-backed non-posting invoice, never-posted source, and ambiguous origins', () =>
  purchasing(async (f) => {
    const { pg, a, w, doc, line, po, queries, sql } = f

    // Case A: Receipt-backed (receive updateStock: true, invoice updateStock: false)
    const o1 = await po({ ...line, quantity: '1', unitPrice: '6' })
    const { receivedItems: [rcpt1] } = await result(o1.accept({ ...o1.entry, receivedQuantity: '1' }))
    const billed1 = await result(
      invoice(
        v1({ updateStock: false, items: [{ purchaseReceiptItemId: rcpt1.id, baseQuantity: '24' }] }, randomUUID()),
        ctx(o1.id),
      ),
    )
    const view1 = await result(read(req(), ctx(billed1.purchase.id)))
    const origLine1 = view1.items[0] as PurchaseLineRow
    expect(origLine1.purchaseReceiptItemId).toBe(rcpt1.id)
    expect(await sql('select stock_posted from purchase_items where tenant_id=$1 and id=$2', origLine1.id))
      .toEqual([{ stock_posted: false }])
    expect(await sql('select stock_posted from purchase_receipt_items where tenant_id=$1 and id=$2', rcpt1.id))
      .toEqual([{ stock_posted: true }])

    const retItem1 = {
      originalPurchaseItemId: origLine1.id,
      itemUnitId: w.baseMappingId,
      unitVersion: 1,
      quantity: '3',
    }
    const prev1 = await result(returnPreview(v1({ items: [retItem1] }), ctx(billed1.purchase.id)), 200) as ReturnPreviewBody
    expect(prev1.lines[0]).toMatchObject({
      purchaseReceiptItemId: rcpt1.id,
      baseQuantity: '3.000',
      supplierCredit: '0.750',
      remainingBaseQuantityAfter: '21.000',
    })

    const ret1 = await runV1ReturnChecked<{ id: string }>(
      queries,
      () => returnPurchase(v1({ returnReason: 'damaged', items: [retItem1] }), ctx(billed1.purchase.id)),
      { receiptBacked: true, differentUnit: true },
    )

    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '21.000' }])
    expect(await sql('select balance from suppliers where tenant_id=$1 and id=$2', doc.supplierId))
      .toEqual([{ balance: '5.250' }])
    const [ret1Line] = await sql(
      `select id, base_quantity, total, original_purchase_item_id, purchase_receipt_item_id, stock_posted
       from purchase_items where tenant_id=$1 and purchase_id=$2`,
      ret1.id,
    )
    expect(ret1Line).toMatchObject({
      base_quantity: '-3.000',
      total: '-0.750',
      original_purchase_item_id: origLine1.id,
      purchase_receipt_item_id: rcpt1.id,
      stock_posted: true,
    })
    expect(await sql(
      `select type, quantity, purchase_item_id, purchase_receipt_item_id
       from stock_movements where tenant_id=$1 and reference_id=$2`,
      ret1.id,
    )).toEqual([{
      type: 'out',
      quantity: '3.000',
      purchase_item_id: ret1Line.id,
      purchase_receipt_item_id: rcpt1.id,
    }])

    // Case B: Never-posted source (receive updateStock: false, invoice updateStock: false)
    const wNever = await seedReferenceFixture(pg, a, 'WD')
    await setStock(pg, a.tenantId, a.warehouseId, wNever.itemId, '0')
    const o2 = await po({
      itemId: wNever.itemId,
      itemName: 'WD',
      itemUnitId: wNever.cartonMappingId,
      unitVersion: 1,
      quantity: '1',
      unitPrice: '6',
    })
    const { receivedItems: [rcpt2] } = await result(
      receive(
        v1({
          updateStock: false,
          items: [{
            itemId: o2.entry.itemId,
            itemUnitId: wNever.cartonMappingId,
            unitVersion: 1,
            receivedQuantity: '1',
          }],
        }),
        ctx(o2.id),
      ),
    )
    const billed2 = await result(
      invoice(
        v1({ updateStock: false, items: [{ purchaseReceiptItemId: rcpt2.id, baseQuantity: '24' }] }, randomUUID()),
        ctx(o2.id),
      ),
    )
    const view2 = await result(read(req(), ctx(billed2.purchase.id)))
    const origLine2 = view2.items[0] as PurchaseLineRow
    const balBeforeNeverPosted = toFils(
      (await sql('select balance from suppliers where tenant_id=$1 and id=$2', doc.supplierId))[0].balance,
    )
    const ret2 = await runV1ReturnChecked<{ id: string }>(
      queries,
      () => returnPurchase(
        v1({
          returnReason: 'other',
          items: [{
            originalPurchaseItemId: origLine2.id,
            itemUnitId: wNever.baseMappingId,
            unitVersion: 1,
            quantity: '3',
          }],
        }),
        ctx(billed2.purchase.id),
      ),
      { receiptBacked: true, deductsStock: false, differentUnit: true },
    )

    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', wNever.itemId))
      .toEqual([{ current_stock: '0.000' }])
    expect(await sql('select id from stock_movements where tenant_id=$1 and reference_id=$2', ret2.id))
      .toEqual([])
    const [ret2Line] = await sql(
      'select stock_posted, purchase_receipt_item_id, total from purchase_items where tenant_id=$1 and purchase_id=$2',
      ret2.id,
    )
    expect(ret2Line).toMatchObject({
      stock_posted: false,
      purchase_receipt_item_id: rcpt2.id,
      total: '-0.750',
    })
    const balAfterNeverPosted = toFils(
      (await sql('select balance from suppliers where tenant_id=$1 and id=$2', doc.supplierId))[0].balance,
    )
    expect(balBeforeNeverPosted - balAfterNeverPosted).toBe(750)

    // Case C(a): Ambiguous origin — stock_posted IS NULL with no receipt posting
    const ambNull = await seedAmbiguousPurchase(pg, {
      tenantId: a.tenantId,
      branchId: a.branchId,
      supplierId: a.supplierId,
      warehouseId: a.warehouseId,
      itemId: w.itemId,
      itemUnitId: w.cartonMappingId!,
      stockPosted: null,
    })
    const beforeAmbA = await captureState(sql, w.itemId, doc.supplierId)
    await result(
      returnPurchase(
        v1({
          items: [{
            originalPurchaseItemId: ambNull.purchaseItemId,
            itemUnitId: w.baseMappingId,
            unitVersion: 1,
            quantity: '3',
          }],
        }),
        ctx(ambNull.purchaseId),
      ),
      400,
      'UOM_SNAPSHOT_INVALID',
    )
    expect(await captureState(sql, w.itemId, doc.supplierId)).toEqual(beforeAmbA)

    // Case C(b): Ambiguous origin — double-posted conflict (purchase_items.stock_posted = true AND receipt.stock_posted = true)
    // Insert a valid 'in' stock_movements row alongside the receipt's 'in' movement so double-posted is the ONLY invalid condition.
    const ambDouble = await seedAmbiguousPurchase(pg, {
      tenantId: a.tenantId,
      branchId: a.branchId,
      supplierId: a.supplierId,
      warehouseId: a.warehouseId,
      itemId: w.itemId,
      itemUnitId: w.cartonMappingId!,
      purchaseOrderItemId: o1.entry.itemId,
      purchaseReceiptItemId: rcpt1.id,
      stockPosted: true,
    })
    await pg.query(
      `INSERT INTO stock_movements (
         tenant_id, warehouse_id, branch_id, item_id, type, quantity,
         reference_type, reference_id, purchase_item_id
       ) VALUES ($1, $2, $3, $4, 'in', '24.000', 'purchase', $5, $6)`,
      [a.tenantId, a.warehouseId, a.branchId, w.itemId, ambDouble.purchaseId, ambDouble.purchaseItemId],
    )
    const beforeAmbB = await captureState(sql, w.itemId, doc.supplierId)
    await result(
      returnPurchase(
        v1({
          items: [{
            originalPurchaseItemId: ambDouble.purchaseItemId,
            itemUnitId: w.baseMappingId,
            unitVersion: 1,
            quantity: '3',
          }],
        }),
        ctx(ambDouble.purchaseId),
      ),
      400,
      'UOM_SNAPSHOT_INVALID',
    )
    expect(await captureState(sql, w.itemId, doc.supplierId)).toEqual(beforeAmbB)

    // Case C(c): Ambiguous origin — missing stock_movements evidence on a stock_posted = true tracked purchase line
    const ambMissingMove = await createDirectPurchase(f, { ...line, quantity: '1', unitPrice: '6' })
    await pg.query(
      'DELETE FROM stock_movements WHERE tenant_id = $1 AND reference_id = $2',
      [a.tenantId, ambMissingMove.id],
    )
    const beforeAmbC = await captureState(sql, w.itemId, doc.supplierId)
    await result(
      returnPurchase(
        v1({
          items: [{
            originalPurchaseItemId: ambMissingMove.line.id,
            itemUnitId: w.baseMappingId,
            unitVersion: 1,
            quantity: '3',
          }],
        }),
        ctx(ambMissingMove.id),
      ),
      400,
      'UOM_SNAPSHOT_INVALID',
    )
    expect(await captureState(sql, w.itemId, doc.supplierId)).toEqual(beforeAmbC)

    // Case C(d): Ambiguous origin — stock_posted = null on a linked receipt while purchase line is true
    // Insert directly with stock_posted = NULL so uom_purchase_receipt_items_immutable_trg (BEFORE UPDATE) is not triggered.
    const nullRcptPoRes = await pg.query<{ id: string }>(
      `INSERT INTO purchase_orders (
         tenant_id, order_no, supplier_id, warehouse_id, branch_id,
         subtotal, tax_amount, total, status
       ) VALUES ($1, $2, $3, $4, $5, '6.000', '0.000', '6.000', 'confirmed')
       RETURNING id`,
      [a.tenantId, 'PON-' + randomUUID().slice(0, 8), a.supplierId, a.warehouseId, a.branchId],
    )
    const nullRcptPoId = nullRcptPoRes.rows[0].id
    const nullRcptPoItemRes = await pg.query<{ id: string }>(
      `INSERT INTO purchase_order_items (
         tenant_id, purchase_order_id, item_id, item_name, quantity, unit_price, total,
         item_unit_id, unit_code, base_unit_code, conversion_factor,
         quantity_increment, unit_version, base_quantity
       ) VALUES (
         $1, $2, $3, 'Fixture W', '1.000', '6.000', '6.000',
         $4, 'carton', 'pcs', '24.000000000', '1.0000', 1, '24.000'
       ) RETURNING id`,
      [a.tenantId, nullRcptPoId, w.itemId, w.cartonMappingId],
    )
    const nullRcptPoItemId = nullRcptPoItemRes.rows[0].id
    const nullRcptRes = await pg.query<{ id: string }>(
      `INSERT INTO purchase_receipts (
         tenant_id, receipt_no, purchase_order_id, warehouse_id, supplier_id,
         receipt_date, status
       ) VALUES ($1, $2, $3, $4, $5, CURRENT_DATE, 'completed')
       RETURNING id`,
      [a.tenantId, 'GRN-' + randomUUID().slice(0, 8), nullRcptPoId, a.warehouseId, a.supplierId],
    )
    const nullRcptId = nullRcptRes.rows[0].id
    const nullRcptItemRes = await pg.query<{ id: string }>(
      `INSERT INTO purchase_receipt_items (
         tenant_id, receipt_id, purchase_order_item_id, item_id, item_name,
         quantity_received, quantity_accepted, quantity_rejected,
         base_quantity_received, base_quantity_accepted, base_quantity_rejected,
         unit_price, received_value, accepted_value, stock_posted,
         item_unit_id, unit_code, base_unit_code, conversion_factor,
         quantity_increment, unit_version
       ) VALUES (
         $1, $2, $3, $4, 'Fixture W',
         '1.000', '1.000', '0.000',
         '24.000', '24.000', '0.000',
         '6.000', '6.000', '6.000', NULL,
         $5, 'carton', 'pcs', '24.000000000', '1.0000', 1
       ) RETURNING id`,
      [a.tenantId, nullRcptId, nullRcptPoItemId, w.itemId, w.cartonMappingId],
    )
    const rcptNullId = nullRcptItemRes.rows[0].id
    const ambNullRcpt = await seedAmbiguousPurchase(pg, {
      tenantId: a.tenantId,
      branchId: a.branchId,
      supplierId: a.supplierId,
      warehouseId: a.warehouseId,
      itemId: w.itemId,
      itemUnitId: w.cartonMappingId!,
      purchaseOrderItemId: nullRcptPoItemId,
      purchaseReceiptItemId: rcptNullId,
      stockPosted: true,
    })
    await pg.query(
      `INSERT INTO stock_movements (
         tenant_id, warehouse_id, branch_id, item_id, type, quantity,
         reference_type, reference_id, purchase_item_id
       ) VALUES ($1, $2, $3, $4, 'in', '24.000', 'purchase', $5, $6)`,
      [a.tenantId, a.warehouseId, a.branchId, w.itemId, ambNullRcpt.purchaseId, ambNullRcpt.purchaseItemId],
    )
    const beforeAmbD = await captureState(sql, w.itemId, doc.supplierId)
    await result(
      returnPurchase(
        v1({
          items: [{
            originalPurchaseItemId: ambNullRcpt.purchaseItemId,
            itemUnitId: w.baseMappingId,
            unitVersion: 1,
            quantity: '3',
          }],
        }),
        ctx(ambNullRcpt.purchaseId),
      ),
      400,
      'UOM_SNAPSHOT_INVALID',
    )
    expect(await captureState(sql, w.itemId, doc.supplierId)).toEqual(beforeAmbD)
  }), 240000)

test('US4 T098 refusal matrix enforces atomic rollback, permissions, content type, and deterministic lock order', () =>
  purchasing(async (f) => {
    const { pg, a, b, w, foreign, doc, line, login, queries, sql } = f

    const p1 = await createDirectPurchase(f, { ...line, quantity: '1', unitPrice: '6' })
    const p2 = await createDirectPurchase(f, { ...line, quantity: '1', unitPrice: '6' })
    const w12 = await seedReferenceFixture(pg, a, 'W12')

    // Foreign-tenant purchase in tenant b
    login(b)
    const fb = await result(
      purchase(
        v1({
          supplierId: b.supplierId,
          warehouseId: b.warehouseId,
          items: [{
            itemId: foreign.itemId,
            itemName: 'W12',
            itemUnitId: foreign.cartonMappingId,
            unitVersion: 1,
            quantity: '1',
            unitPrice: '6',
          }],
        }),
      ),
    )
    await result(submit(req({ status: 'pending' }), ctx(fb.id)))
    const fbView = await result(read(req(), ctx(fb.id)))
    const fbLine = fbView.items[0] as PurchaseLineRow
    login(a)

    // Inactive alternative mapping for W
    const [packUnit] = await sql(
      `insert into units_of_measure(tenant_id, code, name_en, name_ar)
       values ($1, 'packoff', 'Pack Off', 'عبوة معطلة') returning id`,
    )
    const [inactiveAlt] = await sql(
      `insert into item_units(
         tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
         is_base, allow_purchase, allow_sale, allow_consumption,
         is_default_purchase, is_default_sale, is_active, version
       ) values ($1, $2, $3, 6, 1.0000, false, true, true, false, false, false, false, 1)
       returning id`,
      w.itemId,
      packUnit.id,
    )

    // Unconfigured vocabulary unit 'litre' (no item_units mapping for W)
    const [litreUnit] = await sql(
      `insert into units_of_measure(tenant_id, code, name_en, name_ar)
       values ($1, 'litre', 'Litre', 'لتر') returning id`,
    )

    const baseSnapshot = await captureState(sql, w.itemId, doc.supplierId)
    const refuse = async (
      purchaseId: string,
      body: object,
      status: number,
      code: string,
    ) => {
      await result(returnPurchase(v1(body), ctx(purchaseId)), status, code)
      expect(await captureState(sql, w.itemId, doc.supplierId)).toEqual(baseSnapshot)
    }

    // 1. Missing originalPurchaseItemId
    await refuse(
      p1.id,
      { items: [{ itemUnitId: w.baseMappingId, unitVersion: 1, quantity: '1' }] },
      400,
      'UOM_ORIGINAL_LINE_REQUIRED',
    )

    // 2. Accessible line from another purchase in same tenant
    await refuse(
      p1.id,
      { items: [{ originalPurchaseItemId: p2.line.id, itemUnitId: w.baseMappingId, unitVersion: 1, quantity: '1' }] },
      400,
      'UOM_RETURN_LINE_MISMATCH',
    )

    // 3. Foreign-tenant purchase [id] and foreign-tenant originalPurchaseItemId — leak zero tenant B data
    const foreignSecrets = [
      b.tenantId,
      b.supplierId,
      b.warehouseId,
      foreign.itemId,
      String(fb.id),
      fbLine.id,
      String(foreign.cartonMappingId),
      foreign.baseMappingId,
      String(fbView.purchaseNo ?? ''),
      'Supplier',
      'Fixture W12',
      'W12',
      '6.000',
    ].filter((s) => s.length > 0)
    const assertNoForeignLeak = (body: unknown) => {
      const serialized = JSON.stringify(body)
      for (const secret of foreignSecrets) {
        expect(serialized).not.toContain(secret)
      }
    }
    const foreignPurchaseBody = await result(
      returnPurchase(
        v1({ items: [{ originalPurchaseItemId: fbLine.id, itemUnitId: foreign.baseMappingId, unitVersion: 1, quantity: '1' }] }),
        ctx(String(fb.id)),
      ),
      400,
      'UOM_REFERENCE_INVALID',
    )
    assertNoForeignLeak(foreignPurchaseBody)
    expect(await captureState(sql, w.itemId, doc.supplierId)).toEqual(baseSnapshot)

    const foreignLineBody = await result(
      returnPurchase(
        v1({ items: [{ originalPurchaseItemId: fbLine.id, itemUnitId: w.baseMappingId, unitVersion: 1, quantity: '1' }] }),
        ctx(p1.id),
      ),
      400,
      'UOM_REFERENCE_INVALID',
    )
    assertNoForeignLeak(foreignLineBody)
    expect(await captureState(sql, w.itemId, doc.supplierId)).toEqual(baseSnapshot)

    // 4. Repeated entries against same line summing > remaining (15 + 10 > 24)
    await refuse(
      p1.id,
      {
        items: [
          { originalPurchaseItemId: p1.line.id, itemUnitId: w.baseMappingId, unitVersion: 1, quantity: '15' },
          { originalPurchaseItemId: p1.line.id, itemUnitId: w.baseMappingId, unitVersion: 1, quantity: '10' },
        ],
      },
      400,
      'UOM_SUPPLIER_RETURN_OVER_QUANTITY',
    )

    // 5. Inactive alternative mapping
    await refuse(
      p1.id,
      { items: [{ originalPurchaseItemId: p1.line.id, itemUnitId: inactiveAlt.id, unitVersion: 1, quantity: '1' }] },
      400,
      'UOM_UNIT_INACTIVE',
    )

    // 6. Unconfigured unit ('litre') passed by unitId and by unitCode in BOTH return and return-preview
    await refuse(
      p1.id,
      { items: [{ originalPurchaseItemId: p1.line.id, unitId: litreUnit.id, quantity: '1' }] },
      400,
      'UOM_INCOMPATIBLE_UNIT',
    )
    await refuse(
      p1.id,
      { items: [{ originalPurchaseItemId: p1.line.id, unitCode: 'litre', quantity: '1' }] },
      400,
      'UOM_INCOMPATIBLE_UNIT',
    )
    await result(
      returnPreview(
        v1({ items: [{ originalPurchaseItemId: p1.line.id, unitId: litreUnit.id, quantity: '1' }] }),
        ctx(p1.id),
      ),
      400,
      'UOM_INCOMPATIBLE_UNIT',
    )
    expect(await captureState(sql, w.itemId, doc.supplierId)).toEqual(baseSnapshot)
    await result(
      returnPreview(
        v1({ items: [{ originalPurchaseItemId: p1.line.id, unitCode: 'litre', quantity: '1' }] }),
        ctx(p1.id),
      ),
      400,
      'UOM_INCOMPATIBLE_UNIT',
    )
    expect(await captureState(sql, w.itemId, doc.supplierId)).toEqual(baseSnapshot)

    // 6b. Server-owned lineage keys on v1 payload -> 400 UOM_SNAPSHOT_INVALID
    await refuse(
      p1.id,
      {
        items: [{
          originalPurchaseItemId: p1.line.id,
          itemUnitId: w.baseMappingId,
          unitVersion: 1,
          quantity: '1',
          purchaseReceiptItemId: randomUUID(),
        }],
      },
      400,
      'UOM_SNAPSHOT_INVALID',
    )
    await refuse(
      p1.id,
      {
        items: [{
          originalPurchaseItemId: p1.line.id,
          itemUnitId: w.baseMappingId,
          unitVersion: 1,
          quantity: '1',
          purchaseOrderItemId: randomUUID(),
        }],
      },
      400,
      'UOM_SNAPSHOT_INVALID',
    )

    // 7. Another item's itemUnitId
    await refuse(
      p1.id,
      { items: [{ originalPurchaseItemId: p1.line.id, itemUnitId: w12.cartonMappingId, unitVersion: 1, quantity: '1' }] },
      400,
      'UOM_ITEM_MISMATCH',
    )

    // 8. Wrong client total
    await refuse(
      p1.id,
      {
        total: '0.751',
        items: [{ originalPurchaseItemId: p1.line.id, itemUnitId: w.baseMappingId, unitVersion: 1, quantity: '3' }],
      },
      400,
      'UOM_TOTAL_MISMATCH',
    )

    // 9. Non-JSON Content-Type -> 415
    const plainRes = await returnPurchase(
      new NextRequest('http://localhost/api', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: '{}',
      }),
      ctx(p1.id),
    )
    expect(plainRes!.status).toBe(415)
    expect(await captureState(sql, w.itemId, doc.supplierId)).toEqual(baseSnapshot)

    // 10. Consumed physical stock -> 400 INSUFFICIENT_STOCK
    await setStock(pg, a.tenantId, a.warehouseId, w.itemId, '2.000')
    const consumedSnap = await captureState(sql, w.itemId, doc.supplierId)
    await result(
      returnPurchase(
        v1({ items: [{ originalPurchaseItemId: p1.line.id, itemUnitId: w.baseMappingId, unitVersion: 1, quantity: '3' }] }),
        ctx(p1.id),
      ),
      400,
      'INSUFFICIENT_STOCK',
    )
    expect(await captureState(sql, w.itemId, doc.supplierId)).toEqual(consumedSnap)

    // 11. Unpermitted actor (cashier) -> 403 UOM_PERMISSION_DENIED
    await sql("update users set role='cashier' where tenant_id=$1 and id=$2", a.userId)
    login(a, 'cashier')
    await result(
      returnPurchase(
        v1({ items: [{ originalPurchaseItemId: p1.line.id, itemUnitId: w.baseMappingId, unitVersion: 1, quantity: '1' }] }),
        ctx(p1.id),
      ),
      403,
      'UOM_PERMISSION_DENIED',
    )
    expect(await captureState(sql, w.itemId, doc.supplierId)).toEqual(consumedSnap)

    // 12. Restore owner & stock, verify deterministic lock order on a valid different-unit direct return
    // and accept uppercase / whitespace-padded UUIDs on v1 originalPurchaseItemId & itemUnitId
    await sql("update users set role='owner' where tenant_id=$1 and id=$2", a.userId)
    login(a, 'owner')
    await setStock(pg, a.tenantId, a.warehouseId, w.itemId, '48.000')
    await runV1ReturnChecked(
      queries,
      () => returnPurchase(
        v1({
          items: [{
            originalPurchaseItemId: '  ' + p1.line.id.toUpperCase() + '  ',
            itemUnitId: '  ' + w.baseMappingId.toUpperCase() + '  ',
            unitVersion: 1,
            quantity: '3',
          }],
        }),
        ctx(p1.id),
      ),
      { differentUnit: true },
    )

    // 13. Commercial quantity '0.0005' (factor 24, quantity_increment '0.0001') -> 400 UOM_QTY_NOT_REPRESENTABLE in preview & return
    const fItem = await seedReferenceFixture(pg, a, 'F')
    await setStock(pg, a.tenantId, a.warehouseId, fItem.itemId, '0')
    const [box24Unit] = await sql(
      `insert into units_of_measure(tenant_id, code, name_en, name_ar)
       values ($1, 'fbox24', 'Fine Box 24', 'صندوق 24') returning id`,
    )
    const [fFineMapping] = await sql(
      `insert into item_units(
         tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
         is_base, allow_purchase, allow_sale, allow_consumption,
         is_default_purchase, is_default_sale, is_active, version
       ) values ($1, $2, $3, 24, 0.0001, false, true, true, false, false, false, true, 1)
       returning id`,
      fItem.itemId,
      box24Unit.id,
    )
    const fPurchased = await createDirectPurchase(f, {
      itemId: fItem.itemId,
      itemName: 'F',
      itemUnitId: String(fFineMapping.id),
      unitVersion: 1,
      quantity: '1',
      unitPrice: '6',
    })
    const beforeUnrep = await captureState(sql, fItem.itemId, doc.supplierId)
    await result(
      returnPreview(
        v1({
          items: [{
            originalPurchaseItemId: fPurchased.line.id,
            itemUnitId: String(fFineMapping.id),
            unitVersion: 1,
            quantity: '0.0005',
          }],
        }),
        ctx(fPurchased.id),
      ),
      400,
      'UOM_QTY_NOT_REPRESENTABLE',
    )
    expect(await captureState(sql, fItem.itemId, doc.supplierId)).toEqual(beforeUnrep)
    await result(
      returnPurchase(
        v1({
          items: [{
            originalPurchaseItemId: fPurchased.line.id,
            itemUnitId: String(fFineMapping.id),
            unitVersion: 1,
            quantity: '0.0005',
          }],
        }),
        ctx(fPurchased.id),
      ),
      400,
      'UOM_QTY_NOT_REPRESENTABLE',
    )
    expect(await captureState(sql, fItem.itemId, doc.supplierId)).toEqual(beforeUnrep)
  }), 240000)

test('US4 T098 serialized S carton returns only original physical serials after factor change for direct and receipt-backed sources', () =>
  purchasing(async (f) => {
    const { pg, a, b, doc, line, po, queries, sql } = f
    const s = await seedReferenceFixture(pg, a, 'S')
    const sForeign = await seedReferenceFixture(pg, b, 'S')
    await setStock(pg, a.tenantId, a.warehouseId, s.itemId, '0')

    // s.serialIds are already unrelated 'available' serials of S in warehouse W1 with no purchase movement.
    const unrelatedSerialId = s.serialIds[0]
    const foreignSerialId = sForeign.serialIds[0]

    const direct = await createDirectPurchase(
      f,
      {
        ...line,
        itemId: s.itemId,
        itemName: 'S',
        itemUnitId: s.cartonMappingId,
        unitVersion: 1,
        quantity: '1',
        unitPrice: '12',
      },
      { [s.itemId]: 'R01-R12' },
    )
    const origRows = await sql(
      `select id, serial_number from item_serial_numbers
       where tenant_id=$1 and item_id=$2 and serial_number like 'R%'
       order by serial_number`,
      s.itemId,
    )
    expect(origRows).toHaveLength(12)
    const origIds = origRows.map(r => String(r.id))

    // Add a factor-1 mapping with 0.5000 increment to test UOM_QTY_NOT_DIVISIBLE independently of increment check.
    const [halfUnit] = await sql(
      `insert into units_of_measure(tenant_id, code, name_en, name_ar)
       values ($1, 'halfpc', 'Half Piece', 'نصف قطعة') returning id`,
    )
    const [fracMapping] = await sql(
      `insert into item_units(
         tenant_id, item_id, unit_id, conversion_factor, quantity_increment,
         is_base, allow_purchase, allow_sale, allow_consumption,
         is_default_purchase, is_default_sale, is_active, version
       ) values ($1, $2, $3, 1, 0.5000, false, true, true, false, false, false, true, 1)
       returning id`,
      s.itemId,
      halfUnit.id,
    )

    // Change S carton factor 12 -> 10 (version 2) after purchase
    await sql(
      'update item_units set conversion_factor=10, version=2 where tenant_id=$1 and id=$2',
      s.cartonMappingId,
    )

    const beforeDirectRefusals = await captureState(sql, s.itemId, doc.supplierId)
    const refuseSerial = async (item: object, code: string) => {
      const body = await result(
        returnPurchase(v1({ items: [{ originalPurchaseItemId: direct.line.id, ...item }] }), ctx(direct.id)),
        400,
        code,
      )
      expect(await captureState(sql, s.itemId, doc.supplierId)).toEqual(beforeDirectRefusals)
      return body
    }

    // Wrong serial count (2 for 3 pcs)
    await refuseSerial(
      { itemUnitId: s.baseMappingId, unitVersion: 1, quantity: '3', serialIds: origIds.slice(0, 2) },
      'UOM_SERIAL_COUNT_MISMATCH',
    )
    // Unrelated available serial of same item in same warehouse
    await refuseSerial(
      { itemUnitId: s.baseMappingId, unitVersion: 1, quantity: '3', serialIds: [origIds[0], origIds[1], unrelatedSerialId] },
      'UOM_SERIAL_INVALID',
    )
    // Foreign-tenant serial — must leak zero tenant B identifiers
    const foreignSerialBody = await refuseSerial(
      { itemUnitId: s.baseMappingId, unitVersion: 1, quantity: '3', serialIds: [origIds[0], origIds[1], foreignSerialId] },
      'UOM_SERIAL_INVALID',
    )
    const serializedForeignSerial = JSON.stringify(foreignSerialBody)
    for (const secret of [
      foreignSerialId,
      b.tenantId,
      b.slug,
      b.supplierId,
      b.warehouseId,
      b.userId,
      sForeign.itemId,
      sForeign.baseMappingId,
      String(sForeign.cartonMappingId ?? ''),
    ].filter(val => val.length > 0)) {
      expect(serializedForeignSerial).not.toContain(secret)
    }
    // Duplicate serial
    await refuseSerial(
      { itemUnitId: s.baseMappingId, unitVersion: 1, quantity: '3', serialIds: [origIds[0], origIds[0], origIds[1]] },
      'UOM_SERIAL_INVALID',
    )
    // Fractional return on serialized S (even though requires_whole_quantity = false)
    await refuseSerial(
      { itemUnitId: String(fracMapping.id), unitVersion: 1, quantity: '0.5', serialIds: [] },
      'UOM_QTY_NOT_DIVISIBLE',
    )

    // Return exact 3 original serials (with uppercase/whitespace-padded UUIDs) -> 201, verify lock order including item_serial_numbers FOR UPDATE
    const returnedThree = origIds.slice(0, 3)
    const directRet = await runV1ReturnChecked<{ id: string }>(
      queries,
      () => returnPurchase(
        v1({
          returnReason: 'defective',
          items: [{
            originalPurchaseItemId: direct.line.id,
            itemUnitId: s.baseMappingId,
            unitVersion: 1,
            quantity: '3',
            serialIds: returnedThree.map(id => '  ' + id.toUpperCase() + '  '),
          }],
        }),
        ctx(direct.id),
      ),
      { differentUnit: true, serialized: true },
    )

    const [directRetLine] = await sql(
      'select id, base_quantity, total from purchase_items where tenant_id=$1 and purchase_id=$2',
      directRet.id,
    )
    expect(directRetLine).toMatchObject({ base_quantity: '-3.000', total: '-3.000' })
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', s.itemId))
      .toEqual([{ current_stock: '9.000' }])
    expect(await sql('select balance from suppliers where tenant_id=$1 and id=$2', doc.supplierId))
      .toEqual([{ balance: '9.000' }])

    const afterStatus = await sql(
      `select status, count(*)::int as c from item_serial_numbers
       where tenant_id=$1 and item_id=$2 and serial_number like 'R%'
       group by status order by status`,
      s.itemId,
    )
    expect(afterStatus).toEqual([
      { status: 'available', c: 9 },
      { status: 'returned', c: 3 },
    ])
    const directReturnedRows = await sql(
      `select id, status from item_serial_numbers
       where tenant_id=$1 and item_id=$2 and serial_number like 'R%'
       order by id`,
      s.itemId,
    )
    const directReturnedSet = new Set(returnedThree)
    expect(directReturnedRows.filter(r => r.status === 'returned').map(r => String(r.id)))
      .toEqual([...returnedThree].sort())
    expect(directReturnedRows.filter(r => r.status === 'available').map(r => String(r.id)))
      .toEqual(origIds.filter(id => !directReturnedSet.has(id)).sort())

    const directSerialMoves = await sql(
      `select serial_number_id, from_status, to_status, reference_type, reference_id, purchase_item_id
       from serial_number_movements where tenant_id=$1 and reference_id=$2 order by serial_number_id`,
      directRet.id,
    )
    expect(directSerialMoves).toHaveLength(3)
    expect(directSerialMoves.map(m => String(m.serial_number_id)).sort())
      .toEqual([...returnedThree].sort())
    for (const move of directSerialMoves) {
      expect(move).toMatchObject({
        from_status: 'available',
        to_status: 'returned',
        reference_type: 'purchase',
        reference_id: directRet.id,
        purchase_item_id: directRetLine.id,
      })
    }

    // Reject returning any previously returned serial
    const beforeReReturn = await captureState(sql, s.itemId, doc.supplierId)
    await result(
      returnPurchase(
        v1({
          items: [{
            originalPurchaseItemId: direct.line.id,
            itemUnitId: s.baseMappingId,
            unitVersion: 1,
            quantity: '3',
            serialIds: [origIds[0], origIds[3], origIds[4]],
          }],
        }),
        ctx(direct.id),
      ),
      400,
      'UOM_SERIAL_INVALID',
    )
    expect(await captureState(sql, s.itemId, doc.supplierId)).toEqual(beforeReReturn)

    // Receipt-backed serialized return: restore 12-device carton factor (version 3), PO receive(updateStock: true) with 12 serials, invoice(updateStock: false)
    await sql(
      'update item_units set conversion_factor=12, version=3 where tenant_id=$1 and id=$2',
      s.cartonMappingId,
    )
    const pSerialNumbers = Array.from({ length: 12 }, (_, idx) => 'P' + String(idx + 1).padStart(2, '0'))
    const so = await po({
      ...line,
      itemId: s.itemId,
      itemName: 'S',
      itemUnitId: s.cartonMappingId,
      unitVersion: 3,
      quantity: '1',
      unitPrice: '12',
    })
    const { receivedItems: [rcptS] } = await result(
      so.accept({
        ...so.entry,
        itemUnitId: s.cartonMappingId,
        unitVersion: 3,
        receivedQuantity: '1',
        serialNumbers: pSerialNumbers,
      }),
    )
    const billedS = await result(
      invoice(
        v1({ updateStock: false, items: [{ purchaseReceiptItemId: rcptS.id, baseQuantity: '12' }] }, randomUUID()),
        ctx(so.id),
      ),
    )
    const billedSView = await result(read(req(), ctx(billedS.purchase.id)))
    const billedSLine = billedSView.items[0] as PurchaseLineRow
    expect(await sql(
      `select reference_type, purchase_receipt_item_id from serial_number_movements
       where tenant_id=$1 and purchase_receipt_item_id=$2`,
      rcptS.id,
    )).toHaveLength(12)

    const pRows = await sql(
      `select id, serial_number from item_serial_numbers
       where tenant_id=$1 and item_id=$2 and serial_number like 'P%'
       order by serial_number`,
      s.itemId,
    )
    const pIds = pRows.map(r => String(r.id))
    expect(pIds).toHaveLength(12)

    // Reject unrelated serial on receipt-backed return
    const beforeRcptRefusal = await captureState(sql, s.itemId, doc.supplierId)
    await result(
      returnPurchase(
        v1({
          items: [{
            originalPurchaseItemId: billedSLine.id,
            itemUnitId: s.baseMappingId,
            unitVersion: 1,
            quantity: '3',
            serialIds: [pIds[0], pIds[1], unrelatedSerialId],
          }],
        }),
        ctx(billedS.purchase.id),
      ),
      400,
      'UOM_SERIAL_INVALID',
    )
    expect(await captureState(sql, s.itemId, doc.supplierId)).toEqual(beforeRcptRefusal)

    // Cross-purchase direct serial in the same warehouse must be rejected on receipt-backed return
    await createDirectPurchase(
      f,
      {
        ...line,
        itemId: s.itemId,
        itemName: 'S',
        itemUnitId: s.cartonMappingId,
        unitVersion: 3,
        quantity: '1',
        unitPrice: '12',
      },
      { [s.itemId]: 'D01-D12' },
    )
    const [crossDirectSerial] = await sql(
      `select id from item_serial_numbers
       where tenant_id=$1 and item_id=$2 and serial_number='D01'`,
      s.itemId,
    )
    const beforeCrossRefusal = await captureState(sql, s.itemId, doc.supplierId)
    await result(
      returnPurchase(
        v1({
          items: [{
            originalPurchaseItemId: billedSLine.id,
            itemUnitId: s.baseMappingId,
            unitVersion: 1,
            quantity: '3',
            serialIds: [pIds[0], pIds[1], String(crossDirectSerial.id)],
          }],
        }),
        ctx(billedS.purchase.id),
      ),
      400,
      'UOM_SERIAL_INVALID',
    )
    expect(await captureState(sql, s.itemId, doc.supplierId)).toEqual(beforeCrossRefusal)

    // Return 3 receipt serials -> 201, verify serial_number_movements carries both purchase_item_id and purchase_receipt_item_id
    const rcptRet = await runV1ReturnChecked<{ id: string }>(
      queries,
      () => returnPurchase(
        v1({
          returnReason: 'defective',
          items: [{
            originalPurchaseItemId: billedSLine.id,
            itemUnitId: s.baseMappingId,
            unitVersion: 1,
            quantity: '3',
            serialIds: pIds.slice(0, 3),
          }],
        }),
        ctx(billedS.purchase.id),
      ),
      { receiptBacked: true, differentUnit: true, serialized: true },
    )

    const [rcptRetLine] = await sql(
      'select id from purchase_items where tenant_id=$1 and purchase_id=$2',
      rcptRet.id,
    )
    const rcptSerialMoves = await sql(
      `select serial_number_id, from_status, to_status, reference_type, reference_id, purchase_item_id, purchase_receipt_item_id
       from serial_number_movements where tenant_id=$1 and reference_id=$2 order by serial_number_id`,
      rcptRet.id,
    )
    expect(rcptSerialMoves).toHaveLength(3)
    expect(rcptSerialMoves.map(m => String(m.serial_number_id)).sort())
      .toEqual([...pIds.slice(0, 3)].sort())
    for (const move of rcptSerialMoves) {
      expect(move).toMatchObject({
        from_status: 'available',
        to_status: 'returned',
        reference_type: 'purchase',
        reference_id: rcptRet.id,
        purchase_item_id: rcptRetLine.id,
        purchase_receipt_item_id: rcptS.id,
      })
    }

    const pAfterStatus = await sql(
      `select status, count(*)::int as c from item_serial_numbers
       where tenant_id=$1 and item_id=$2 and serial_number like 'P%'
       group by status order by status`,
      s.itemId,
    )
    expect(pAfterStatus).toEqual([
      { status: 'available', c: 9 },
      { status: 'returned', c: 3 },
    ])
    const pReturnedRows = await sql(
      `select id, status from item_serial_numbers
       where tenant_id=$1 and item_id=$2 and serial_number like 'P%'
       order by id`,
      s.itemId,
    )
    const pReturnedSet = new Set(pIds.slice(0, 3))
    expect(pReturnedRows.filter(r => r.status === 'returned').map(r => String(r.id)))
      .toEqual([...pIds.slice(0, 3)].sort())
    expect(pReturnedRows.filter(r => r.status === 'available').map(r => String(r.id)))
      .toEqual(pIds.filter(id => !pReturnedSet.has(id)).sort())

    // Cross-tenant isolation check via app_user on tenant b
    await asAppUser(pg, b.tenantId, async () => {
      expect((await pg.query('select id from purchases where tenant_id=$1 and is_return=true', [a.tenantId])).rows)
        .toEqual([])
    })
  }), 240000)

test('US4 T098 mixed v1 and legacy sequential returns preserve exact allowance and supplier balance in both orders', () =>
  purchasing(async (f) => {
    const { pg, a, w, doc, line, queries, sql } = f

    // Order A: Direct purchase of 2 cartons (48 pcs, 12.000 KWD) -> v1 return 1 pc (0.250 KWD) -> legacy return 1 carton (6.000 KWD)
    const orderA = await createDirectPurchase(f, { ...line, quantity: '2', unitPrice: '6' })
    await runV1ReturnChecked(
      queries,
      () => returnPurchase(
        v1({
          returnReason: 'defective',
          items: [{
            originalPurchaseItemId: orderA.line.id,
            itemUnitId: w.baseMappingId,
            unitVersion: 1,
            quantity: '1',
          }],
        }),
        ctx(orderA.id),
      ),
      { differentUnit: true },
    )
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '47.000' }])
    expect(await sql('select balance from suppliers where tenant_id=$1 and id=$2', doc.supplierId))
      .toEqual([{ balance: '11.750' }])

    const legacyRetA = await result(
      returnPurchase(
        req({
          items: [{ purchaseItemId: orderA.line.id, returnQuantity: 1 }],
          returnReason: 'defective',
        }),
        ctx(orderA.id),
      ),
      201,
    ) as { total: string }
    expect(legacyRetA.total).toBe('-6.000')
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '23.000' }])
    expect(await sql('select balance from suppliers where tenant_id=$1 and id=$2', doc.supplierId))
      .toEqual([{ balance: '5.750' }])

    // Order B: Two separate direct purchases of 24 pcs each (base unit) so stock from #2 never masks over-return on #1
    const wb = await seedReferenceFixture(pg, a, 'WD')
    await setStock(pg, a.tenantId, a.warehouseId, wb.itemId, '0')
    const orderB1 = await createDirectPurchase(f, {
      itemId: wb.itemId,
      itemName: 'WD',
      itemUnitId: wb.baseMappingId,
      unitVersion: 1,
      quantity: '24',
      unitPrice: '0.250',
    })
    await createDirectPurchase(f, {
      itemId: wb.itemId,
      itemName: 'WD',
      itemUnitId: wb.baseMappingId,
      unitVersion: 1,
      quantity: '24',
      unitPrice: '0.250',
    })
    await runV1ReturnChecked(
      queries,
      () => returnPurchase(
        v1({
          returnReason: 'excess_quantity',
          items: [{
            originalPurchaseItemId: orderB1.line.id,
            itemUnitId: wb.cartonMappingId,
            unitVersion: 1,
            quantity: '1',
          }],
        }),
        ctx(orderB1.id),
      ),
      { differentUnit: true },
    )
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', wb.itemId))
      .toEqual([{ current_stock: '24.000' }])
    const beforeLegacyOver = await captureState(sql, wb.itemId, doc.supplierId)
    await result(
      returnPurchase(
        req({
          items: [{ purchaseItemId: orderB1.line.id, returnQuantity: 1 }],
          returnReason: 'defective',
        }),
        ctx(orderB1.id),
      ),
      400,
    )
    expect(await captureState(sql, wb.itemId, doc.supplierId)).toEqual(beforeLegacyOver)
  }), 240000)

test('US4 T098 historical stock and serial tracking remain authoritative after item flags are disabled', () =>
  purchasing(async (f) => {
    const { pg, a, w, doc, line, queries, sql } = f

    // Flip items.track_stock = false after direct purchase of 24 pcs -> return 3 pcs still deducts stock to 21.000
    const trackedPurchase = await createDirectPurchase(f, { ...line, quantity: '1', unitPrice: '6' })
    await sql('update items set track_stock = false where tenant_id = $1 and id = $2', w.itemId)
    const stockRet = await runV1ReturnChecked<{ id: string }>(
      queries,
      () => returnPurchase(
        v1({
          returnReason: 'defective',
          items: [{
            originalPurchaseItemId: trackedPurchase.line.id,
            itemUnitId: w.baseMappingId,
            unitVersion: 1,
            quantity: '3',
          }],
        }),
        ctx(trackedPurchase.id),
      ),
      { differentUnit: true },
    )
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '21.000' }])
    expect(await sql('select stock_posted from purchase_items where tenant_id=$1 and purchase_id=$2', stockRet.id))
      .toEqual([{ stock_posted: true }])

    // Flip items.track_serial_numbers = false after serialized S direct purchase
    const s = await seedReferenceFixture(pg, a, 'S')
    await setStock(pg, a.tenantId, a.warehouseId, s.itemId, '0')
    const serialPurchase = await createDirectPurchase(
      f,
      {
        ...line,
        itemId: s.itemId,
        itemName: 'S',
        itemUnitId: s.cartonMappingId,
        unitVersion: 1,
        quantity: '1',
        unitPrice: '12',
      },
      { [s.itemId]: 'F01-F12' },
    )
    const fRows = await sql(
      `select id from item_serial_numbers
       where tenant_id=$1 and item_id=$2 and serial_number like 'F%'
       order by serial_number`,
      s.itemId,
    )
    const fIds = fRows.map(r => String(r.id))
    expect(fIds).toHaveLength(12)

    await sql('update items set track_serial_numbers = false where tenant_id = $1 and id = $2', s.itemId)
    const beforeMissingSerials = await captureState(sql, s.itemId, doc.supplierId)
    await result(
      returnPurchase(
        v1({
          items: [{
            originalPurchaseItemId: serialPurchase.line.id,
            itemUnitId: s.baseMappingId,
            unitVersion: 1,
            quantity: '3',
          }],
        }),
        ctx(serialPurchase.id),
      ),
      400,
      'UOM_SERIAL_COUNT_MISMATCH',
    )
    expect(await captureState(sql, s.itemId, doc.supplierId)).toEqual(beforeMissingSerials)

    const chosenThree = fIds.slice(0, 3)
    const serialRet = await runV1ReturnChecked<{ id: string }>(
      queries,
      () => returnPurchase(
        v1({
          returnReason: 'defective',
          items: [{
            originalPurchaseItemId: serialPurchase.line.id,
            itemUnitId: s.baseMappingId,
            unitVersion: 1,
            quantity: '3',
            serialIds: chosenThree,
          }],
        }),
        ctx(serialPurchase.id),
      ),
      { differentUnit: true, serialized: true },
    )
    const fStatusRows = await sql(
      `select id, status from item_serial_numbers
       where tenant_id=$1 and item_id=$2 and serial_number like 'F%'
       order by id`,
      s.itemId,
    )
    const chosenSet = new Set(chosenThree)
    expect(fStatusRows.filter(r => r.status === 'returned').map(r => String(r.id)))
      .toEqual([...chosenThree].sort())
    expect(fStatusRows.filter(r => r.status === 'available').map(r => String(r.id)))
      .toEqual(fIds.filter(id => !chosenSet.has(id)).sort())
    expect(await sql(
      `select serial_number_id from serial_number_movements
       where tenant_id=$1 and reference_id=$2 order by serial_number_id`,
      serialRet.id,
    )).toEqual([...chosenThree].sort().map(id => ({ serial_number_id: id })))
  }), 240000)

test('US4 T098 GL auto-posting covers KWD discounted/taxed returns, 0.002 KWD inclusive 2-component rounding edge, and SAR 2dp precision', () =>
  purchasing(async (f) => {
    const { pg, a, w, doc, queries, sql } = f
    const gl = await seedGlAccounting(pg, a.tenantId, 'KWD')

    // (a) KWD discounted + taxed return (24 pcs, subtotal 10.000, line discount 1.000, doc discount 0.500, exclusive tax 0.850, total 9.350)
    const taxBreakdownA = [{
      taxComponentId: 'vat-10',
      taxName: 'Input VAT 10%',
      rate: 10,
      accountId: gl.taxAccountId,
      includedInPrice: false,
      amount: 0.85,
    }]
    const allocatedA = {
      currency: 'KWD',
      subtotal: '10.000',
      discounts: { line: '1.000', document: '0.500' },
      taxComponents: [{
        id: 'vat-10',
        name: 'Input VAT 10%',
        rate: '10.000',
        accountId: gl.taxAccountId,
        inclusive: false,
        amount: '0.850',
      }],
      netSubtotal: '8.500',
      total: '9.350',
      eligibleCost: '8.500',
    }
    const discounted = await seedDirectPurchaseWithEvidence(pg, {
      tenantId: a.tenantId,
      branchId: a.branchId,
      supplierId: a.supplierId,
      warehouseId: a.warehouseId,
      itemId: w.itemId,
      itemName: 'Fixture W',
      itemUnitId: w.cartonMappingId!,
      unitCode: 'carton',
      baseUnitCode: 'pcs',
      conversionFactor: '24.000000000',
      quantityIncrement: '1.0000',
      unitVersion: 1,
      quantity: '1.000',
      baseQuantity: '24.000',
      unitPrice: '10.000',
      subtotal: '10.000',
      taxAmount: '0.850',
      total: '9.350',
      taxRate: '10.00',
      taxBreakdown: taxBreakdownA,
      allocatedComponents: allocatedA,
    })

    const retA = await runV1ReturnChecked<{ id: string; status: string; returnReason: string; taxBreakdown: unknown; total: string }>(
      queries,
      () => returnPurchase(
        v1({
          returnReason: 'damaged',
          items: [{
            originalPurchaseItemId: discounted.purchaseItemId,
            itemUnitId: w.baseMappingId,
            unitVersion: 1,
            quantity: '6',
          }],
        }),
        ctx(discounted.purchaseId),
      ),
      { differentUnit: true, glEnabled: true },
    )
    expect(retA.status).toBe('pending')
    expect(retA.returnReason).toBe('damaged')
    expect(retA.total).toBe('-2.338')
    expect(retA.taxBreakdown).toEqual(expect.arrayContaining([
      expect.objectContaining({ accountId: gl.taxAccountId }),
    ]))
    const [retALine] = await sql(
      'select allocated_components, tax_breakdown, total from purchase_items where tenant_id=$1 and purchase_id=$2',
      retA.id,
    )
    expect(retALine.allocated_components).toMatchObject({
      currency: 'KWD',
      subtotal: '2.500',
      discounts: { line: '0.250', document: '0.125' },
      netSubtotal: '2.125',
      eligibleCost: '2.125',
      total: '2.338',
      taxComponents: [{
        id: 'vat-10',
        name: 'Input VAT 10%',
        rate: '10.000',
        accountId: gl.taxAccountId,
        inclusive: false,
        amount: '0.213',
      }],
    })
    expect(retALine.tax_breakdown).not.toBeNull()
    const glA = await assertPostedBalancedGl(sql, retA.id, 3)
    const sumSide = (rows: Record<string, unknown>[], accountId: string, side: 'debit' | 'credit', decimals = 3) =>
      rows.filter(r => r.account_id === accountId).reduce((acc, r) => acc + toMinor(r[side], decimals), 0)
    expect(sumSide(glA, gl.stockAccountId, 'credit', 3)).toBe(2125)
    expect(sumSide(glA, gl.taxAccountId, 'credit', 3)).toBe(213)
    expect(sumSide(glA, gl.payableAccountId, 'debit', 3)).toBe(2338)

    // (b) KWD inclusive-tax 2-component rounding edge: 2 pcs, total 0.002, two 0.001 inclusive components, netSubtotal 0.000
    const wInc = await seedReferenceFixture(pg, a, 'WD')
    const taxBreakdownB = [
      { taxComponentId: 'tax-a', taxName: 'Tax A', rate: 0, accountId: gl.taxAccountId, includedInPrice: true, amount: 0.001 },
      { taxComponentId: 'tax-b', taxName: 'Tax B', rate: 0, accountId: gl.taxAccountId, includedInPrice: true, amount: 0.001 },
    ]
    const allocatedB = {
      currency: 'KWD',
      subtotal: '0.002',
      discounts: { line: '0.000', document: '0.000' },
      taxComponents: [
        { id: 'tax-a', name: 'Tax A', rate: '0.000', accountId: gl.taxAccountId, inclusive: true, amount: '0.001' },
        { id: 'tax-b', name: 'Tax B', rate: '0.000', accountId: gl.taxAccountId, inclusive: true, amount: '0.001' },
      ],
      netSubtotal: '0.000',
      total: '0.002',
      eligibleCost: '0.000',
    }
    const incPurchase = await seedDirectPurchaseWithEvidence(pg, {
      tenantId: a.tenantId,
      branchId: a.branchId,
      supplierId: a.supplierId,
      warehouseId: a.warehouseId,
      itemId: wInc.itemId,
      itemName: 'Fixture WD',
      itemUnitId: wInc.baseMappingId,
      unitCode: 'pcs',
      baseUnitCode: 'pcs',
      conversionFactor: '1.000000000',
      quantityIncrement: '1.0000',
      unitVersion: 1,
      quantity: '2.000',
      baseQuantity: '2.000',
      unitPrice: '0.001',
      subtotal: '0.002',
      taxAmount: '0.002',
      total: '0.002',
      taxRate: '0.00',
      taxBreakdown: taxBreakdownB,
      allocatedComponents: allocatedB,
    })

    const retB1 = await runV1ReturnChecked<{ id: string; total: string }>(
      queries,
      () => returnPurchase(
        v1({
          returnReason: 'defective',
          items: [{
            originalPurchaseItemId: incPurchase.purchaseItemId,
            itemUnitId: wInc.baseMappingId,
            unitVersion: 1,
            quantity: '1',
          }],
        }),
        ctx(incPurchase.purchaseId),
      ),
      { glEnabled: true },
    )
    const [retB1Line] = await sql(
      'select allocated_components from purchase_items where tenant_id=$1 and purchase_id=$2',
      retB1.id,
    )
    expect(retB1Line.allocated_components).toMatchObject({
      currency: 'KWD',
      subtotal: '0.001',
      discounts: { line: '0.000', document: '0.000' },
      netSubtotal: '0.000',
      eligibleCost: '0.000',
      total: '0.002',
      taxComponents: [
        { id: 'tax-a', name: 'Tax A', rate: '0.000', accountId: gl.taxAccountId, inclusive: true, amount: '0.001' },
        { id: 'tax-b', name: 'Tax B', rate: '0.000', accountId: gl.taxAccountId, inclusive: true, amount: '0.001' },
      ],
    })
    const glB1 = await assertPostedBalancedGl(sql, retB1.id, 3)
    expect(sumSide(glB1, gl.stockAccountId, 'credit', 3)).toBe(0)
    expect(sumSide(glB1, gl.taxAccountId, 'credit', 3)).toBe(2)
    expect(sumSide(glB1, gl.payableAccountId, 'debit', 3)).toBe(2)

    const balBeforeB2 = toFils(
      (await sql('select balance from suppliers where tenant_id=$1 and id=$2', doc.supplierId))[0].balance,
    )
    const glCountBeforeB2 = Number(
      (await sql('select count(*)::int as c from gl_entries where tenant_id=$1'))[0].c,
    )
    const retB2 = await runV1ReturnChecked<{ id: string; total: string }>(
      queries,
      () => returnPurchase(
        v1({
          returnReason: 'defective',
          items: [{
            originalPurchaseItemId: incPurchase.purchaseItemId,
            itemUnitId: wInc.baseMappingId,
            unitVersion: 1,
            quantity: '1',
          }],
        }),
        ctx(incPurchase.purchaseId),
      ),
    )
    expect(retB2.total).toBe('0.000')
    const [retB2Line] = await sql(
      'select allocated_components from purchase_items where tenant_id=$1 and purchase_id=$2',
      retB2.id,
    )
    expect(retB2Line.allocated_components).toMatchObject({
      currency: 'KWD',
      subtotal: '0.001',
      discounts: { line: '0.000', document: '0.000' },
      netSubtotal: '0.000',
      eligibleCost: '0.000',
      total: '0.000',
      taxComponents: [
        { id: 'tax-a', name: 'Tax A', rate: '0.000', accountId: gl.taxAccountId, inclusive: true, amount: '0.000' },
        { id: 'tax-b', name: 'Tax B', rate: '0.000', accountId: gl.taxAccountId, inclusive: true, amount: '0.000' },
      ],
    })
    const glCountAfterB2 = Number(
      (await sql('select count(*)::int as c from gl_entries where tenant_id=$1'))[0].c,
    )
    expect(glCountAfterB2).toBe(glCountBeforeB2)
    expect(await sql('select id from gl_entries where tenant_id=$1 and voucher_id=$2', retB2.id))
      .toEqual([])
    const balAfterB2 = toFils(
      (await sql('select balance from suppliers where tenant_id=$1 and id=$2', doc.supplierId))[0].balance,
    )
    expect(balBeforeB2 - balAfterB2).toBe(0)

    // (c) SAR tenant (2dp precision, auto_post_purchases = true)
    await pg.query("UPDATE tenants SET currency = 'SAR' WHERE id = $1", [a.tenantId])
    await pg.query("UPDATE chart_of_accounts SET currency = 'SAR' WHERE tenant_id = $1", [a.tenantId])
    const wSar = await seedReferenceFixture(pg, a, 'W12')
    const taxBreakdownSar = [{
      taxComponentId: 'vat-15',
      taxName: 'VAT 15%',
      rate: 15,
      accountId: gl.taxAccountId,
      includedInPrice: false,
      amount: 1.5,
    }]
    const allocatedSar = {
      currency: 'SAR',
      subtotal: '10.000',
      discounts: { line: '0.000', document: '0.000' },
      taxComponents: [{
        id: 'vat-15',
        name: 'VAT 15%',
        rate: '15.000',
        accountId: gl.taxAccountId,
        inclusive: false,
        amount: '1.500',
      }],
      netSubtotal: '10.000',
      total: '11.500',
      eligibleCost: '10.000',
    }
    const sarPurchase = await seedDirectPurchaseWithEvidence(pg, {
      tenantId: a.tenantId,
      branchId: a.branchId,
      supplierId: a.supplierId,
      warehouseId: a.warehouseId,
      itemId: wSar.itemId,
      itemName: 'Fixture W12',
      itemUnitId: wSar.cartonMappingId!,
      unitCode: 'carton',
      baseUnitCode: 'pcs',
      conversionFactor: '12.000000000',
      quantityIncrement: '1.0000',
      unitVersion: 1,
      quantity: '1.000',
      baseQuantity: '12.000',
      unitPrice: '10.000',
      subtotal: '10.000',
      taxAmount: '1.500',
      total: '11.500',
      taxRate: '15.00',
      taxBreakdown: taxBreakdownSar,
      allocatedComponents: allocatedSar,
    })

    const retSar = await runV1ReturnChecked<{ id: string; total: string }>(
      queries,
      () => returnPurchase(
        v1({
          returnReason: 'excess_quantity',
          items: [{
            originalPurchaseItemId: sarPurchase.purchaseItemId,
            itemUnitId: wSar.baseMappingId,
            unitVersion: 1,
            quantity: '3',
          }],
        }),
        ctx(sarPurchase.purchaseId),
      ),
      { differentUnit: true, glEnabled: true },
    )
    expect(retSar.total).toMatch(/^-?\d+\.\d{2}0$/)
    expect(toMinor(retSar.total, 2)).toBe(-288)
    const [retSarLine] = await sql(
      'select allocated_components, total from purchase_items where tenant_id=$1 and purchase_id=$2',
      retSar.id,
    )
    expect(retSarLine.allocated_components).toMatchObject({
      currency: 'SAR',
      subtotal: '2.500',
      discounts: { line: '0.000', document: '0.000' },
      netSubtotal: '2.500',
      eligibleCost: '2.500',
      total: '2.880',
      taxComponents: [{
        id: 'vat-15',
        name: 'VAT 15%',
        rate: '15.000',
        accountId: gl.taxAccountId,
        inclusive: false,
        amount: '0.380',
      }],
    })
    expect(String(retSarLine.total)).toMatch(/^-?\d+\.\d{2}0$/)
    const glSar = await assertPostedBalancedGl(sql, retSar.id, 2)
    for (const row of glSar) {
      expect(String(row.debit)).toMatch(/^\d+\.\d{2}0$/)
      expect(String(row.credit)).toMatch(/^\d+\.\d{2}0$/)
    }
    expect(sumSide(glSar, gl.stockAccountId, 'credit', 2)).toBe(250)
    expect(sumSide(glSar, gl.taxAccountId, 'credit', 2)).toBe(38)
    expect(sumSide(glSar, gl.payableAccountId, 'debit', 2)).toBe(288)
  }), 240000)

test('US4 T098 legacy PO create-invoice acquires user and supplier locks before PI counter lock', () =>
  purchasing(async (f) => {
    const { pg, a, w, doc, queries, sql } = f
    await seedGlAccounting(pg, a.tenantId, 'KWD')

    const poOrderNo = 'POL-' + randomUUID().slice(0, 8)
    const [poRow] = await sql(
      `insert into purchase_orders (
         tenant_id, branch_id, order_no, supplier_id, warehouse_id,
         subtotal, tax_amount, total, status
       ) values ($1, $2, $3, $4, $5, '12.000', '0.000', '12.000', 'confirmed')
       returning id`,
      a.branchId,
      poOrderNo,
      doc.supplierId,
      doc.warehouseId,
    )
    const poId = String(poRow.id)
    const [poItem] = await sql(
      `insert into purchase_order_items (
         tenant_id, purchase_order_id, item_id, item_name, quantity, unit_price, total,
         item_unit_id, ordered_components, base_quantity
       ) values ($1, $2, $3, 'Legacy W', '2.000', '6.000', '12.000', NULL, NULL, NULL)
       returning id`,
      poId,
      w.itemId,
    )
    const poItemId = String(poItem.id)

    queries.length = 0
    await result(
      invoice(
        req({
          updateStock: true,
          receivedQuantities: { [poItemId]: '1' },
        }),
        ctx(poId),
      ),
      200,
    )

    const findLock = (pattern: RegExp, mode: 'for update' | 'for key share' = 'for update') =>
      queries.findIndex(q => pattern.test(q.sql) && q.sql.includes(mode))
    const findAny = (pattern: RegExp, argIncludes?: string) =>
      queries.findIndex(q =>
        pattern.test(q.sql) && (argIncludes === undefined || JSON.stringify(q.args).includes(argIncludes)))

    const userLock = findLock(/\bfrom users\b/, 'for key share')
    const supplierLock = findLock(/\bfrom suppliers\b/)
    const advisoryLock = findAny(/\bpg_advisory_xact_lock\b/, 'purchase_invoice_')
    const counterInsert = findAny(/\binsert into document_counters\b/, 'PI-')
    const itemLock = findLock(/\bfrom items\b/)
    const stockLock = findLock(/\bfrom warehouse_stock\b/)
    const insertPurchase = findAny(/\binsert into purchases\b/)
    const insertGl = findAny(/\binsert into gl_entries\b/)

    expect(userLock).toBeGreaterThanOrEqual(0)
    expect(supplierLock).toBeGreaterThan(userLock)
    expect(advisoryLock).toBeGreaterThan(supplierLock)
    expect(counterInsert).toBeGreaterThan(advisoryLock)
    expect(itemLock).toBeGreaterThan(counterInsert)
    expect(stockLock).toBeGreaterThan(itemLock)
    expect(insertPurchase).toBeGreaterThan(stockLock)
    expect(insertGl).toBeGreaterThan(insertPurchase)
  }), 240000)

test('US4 T098 mixed legacy to v1 sequential returns preserve exact 2-component 0.001 KWD tax allocation on 4 pcs', () =>
  purchasing(async (f) => {
    const { pg, a, w, doc, queries, sql } = f
    const taxBreakdown = [
      { taxComponentId: 'tax-a', taxName: 'Tax A', rate: 25, accountId: null, includedInPrice: false, amount: 0.001 },
      { taxComponentId: 'tax-b', taxName: 'Tax B', rate: 25, accountId: null, includedInPrice: false, amount: 0.001 },
    ]
    const allocatedComponents = {
      currency: 'KWD',
      subtotal: '0.004',
      discounts: { line: '0.000', document: '0.000' },
      taxComponents: [
        { id: 'tax-a', name: 'Tax A', rate: '25.000', accountId: null, inclusive: false, amount: '0.001' },
        { id: 'tax-b', name: 'Tax B', rate: '25.000', accountId: null, inclusive: false, amount: '0.001' },
      ],
      netSubtotal: '0.004',
      total: '0.006',
      eligibleCost: '0.004',
    }
    const seeded = await seedDirectPurchaseWithEvidence(pg, {
      tenantId: a.tenantId,
      branchId: a.branchId,
      supplierId: a.supplierId,
      warehouseId: a.warehouseId,
      itemId: w.itemId,
      itemName: 'Fixture W',
      itemUnitId: w.baseMappingId,
      unitCode: 'pcs',
      baseUnitCode: 'pcs',
      conversionFactor: '1.000000000',
      quantityIncrement: '1.0000',
      unitVersion: 1,
      quantity: '4.000',
      baseQuantity: '4.000',
      unitPrice: '0.001',
      subtotal: '0.004',
      taxAmount: '0.002',
      total: '0.006',
      taxRate: '50.00',
      taxBreakdown,
      allocatedComponents,
    })

    const returnIds: string[] = []
    for (let step = 0; step < 3; step += 1) {
      const legacyRet = await result(
        returnPurchase(
          req({
            items: [{ purchaseItemId: seeded.purchaseItemId, returnQuantity: 1 }],
            returnReason: 'defective',
          }),
          ctx(seeded.purchaseId),
        ),
        201,
      ) as { id: string }
      returnIds.push(legacyRet.id)
    }

    const v1Ret = await runV1ReturnChecked<{ id: string }>(
      queries,
      () => returnPurchase(
        v1({
          returnReason: 'defective',
          items: [{
            originalPurchaseItemId: seeded.purchaseItemId,
            itemUnitId: w.baseMappingId,
            unitVersion: 1,
            quantity: '1',
          }],
        }),
        ctx(seeded.purchaseId),
      ),
    )
    returnIds.push(v1Ret.id)

    const expectedPerReturn = [
      { total: '-0.001', taxAmount: '0.000', compTotal: '0.001', taxA: '0.000', taxB: '0.000', taxAJson: '0', taxBJson: '0' },
      { total: '-0.003', taxAmount: '-0.002', compTotal: '0.003', taxA: '0.001', taxB: '0.001', taxAJson: '0.001', taxBJson: '0.001' },
      { total: '-0.001', taxAmount: '0.000', compTotal: '0.001', taxA: '0.000', taxB: '0.000', taxAJson: '0', taxBJson: '0' },
      { total: '-0.001', taxAmount: '0.000', compTotal: '0.001', taxA: '0.000', taxB: '0.000', taxAJson: '0', taxBJson: '0' },
    ]
    const allReturnLines = await sql(
      `select purchase_id, total, tax_amount, tax_breakdown, allocated_components
       from purchase_items
       where tenant_id=$1 and purchase_id = any($2::uuid[])
       order by array_position($2::uuid[], purchase_id), id`,
      returnIds,
    )
    expect(allReturnLines).toHaveLength(4)
    expect(allReturnLines.map(r => String(r.purchase_id))).toEqual(returnIds)

    let totalMinor = 0
    let taxMinor = 0
    const taxByComponent = new Map<string, number>()
    for (let idx = 0; idx < allReturnLines.length; idx += 1) {
      const lineRow = allReturnLines[idx]
      const expected = expectedPerReturn[idx]
      expect(lineRow.total).toBe(expected.total)
      expect(lineRow.tax_amount).toBe(expected.taxAmount)
      expect(lineRow.allocated_components).toMatchObject({
        currency: 'KWD',
        subtotal: '0.001',
        discounts: { line: '0.000', document: '0.000' },
        netSubtotal: '0.001',
        eligibleCost: '0.001',
        total: expected.compTotal,
        taxComponents: [
          { id: 'tax-a', name: 'Tax A', rate: '25.000', accountId: null, inclusive: false, amount: expected.taxA },
          { id: 'tax-b', name: 'Tax B', rate: '25.000', accountId: null, inclusive: false, amount: expected.taxB },
        ],
      })
      expect(lineRow.tax_breakdown).toEqual([
        { taxComponentId: 'tax-a', taxName: 'Tax A', rate: 25, accountId: null, includedInPrice: false, amount: expected.taxAJson },
        { taxComponentId: 'tax-b', taxName: 'Tax B', rate: 25, accountId: null, includedInPrice: false, amount: expected.taxBJson },
      ])

      totalMinor += toFils(lineRow.total)
      taxMinor += toFils(lineRow.tax_amount)
      const breakdown = (lineRow.tax_breakdown as Array<{ taxComponentId?: string; amount: number | string }> | null) ?? []
      for (const comp of breakdown) {
        const key = String(comp.taxComponentId ?? '')
        taxByComponent.set(key, (taxByComponent.get(key) ?? 0) + Math.abs(toFils(comp.amount)))
      }
    }
    expect(totalMinor).toBe(-6)
    expect(taxMinor).toBe(-2)
    expect(totalMinor - taxMinor).toBe(-4)
    expect(taxByComponent.get('tax-a')).toBe(1)
    expect(taxByComponent.get('tax-b')).toBe(1)
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '0.000' }])
    expect(await sql('select balance from suppliers where tenant_id=$1 and id=$2', doc.supplierId))
      .toEqual([{ balance: '0.000' }])
  }), 240000)

test('US4 T098 contradicting movement evidence is rejected in preview, post, and legacy structured returns', () =>
  purchasing(async (f) => {
    const { pg, a, w, doc, line, po, sql } = f

    // (a) Preview on a 24.000 stock_posted = true line whose 'in' stock_movements quantity is 23.000
    const pMismatch = await createDirectPurchase(f, { ...line, quantity: '1', unitPrice: '6' })
    await pg.query(
      `UPDATE stock_movements SET quantity = '23.000'
       WHERE tenant_id = $1 AND reference_type = 'purchase' AND reference_id = $2 AND purchase_item_id = $3`,
      [a.tenantId, pMismatch.id, pMismatch.line.id],
    )
    const beforePreviewMismatch = await captureState(sql, w.itemId, doc.supplierId)
    await result(
      returnPreview(
        v1({
          items: [{
            originalPurchaseItemId: pMismatch.line.id,
            itemUnitId: w.baseMappingId,
            unitVersion: 1,
            quantity: '3',
          }],
        }),
        ctx(pMismatch.id),
      ),
      400,
      'UOM_SNAPSHOT_INVALID',
    )
    expect(await captureState(sql, w.itemId, doc.supplierId)).toEqual(beforePreviewMismatch)

    // (b) Post on a receipt-backed line (purchase_items.stock_posted = false, receipt.stock_posted = true)
    // that ALSO has a contradicting 'in' movement (reference_type = 'purchase') on purchase_item_id
    const oRcpt = await po({ ...line, quantity: '1', unitPrice: '6' })
    const { receivedItems: [rcptLine] } = await result(oRcpt.accept({ ...oRcpt.entry, receivedQuantity: '1' }))
    const billed = await result(
      invoice(
        v1({ updateStock: false, items: [{ purchaseReceiptItemId: rcptLine.id, baseQuantity: '24' }] }, randomUUID()),
        ctx(oRcpt.id),
      ),
    )
    const billedView = await result(read(req(), ctx(billed.purchase.id)))
    const billedLine = billedView.items[0] as PurchaseLineRow
    await pg.query(
      `INSERT INTO stock_movements (
         tenant_id, warehouse_id, branch_id, item_id, type, quantity,
         reference_type, reference_id, purchase_item_id
       ) VALUES ($1, $2, $3, $4, 'in', '24.000', 'purchase', $5, $6)`,
      [a.tenantId, a.warehouseId, a.branchId, w.itemId, billed.purchase.id, billedLine.id],
    )
    const beforeContradictPost = await captureState(sql, w.itemId, doc.supplierId)
    await result(
      returnPurchase(
        v1({
          items: [{
            originalPurchaseItemId: billedLine.id,
            itemUnitId: w.baseMappingId,
            unitVersion: 1,
            quantity: '3',
          }],
        }),
        ctx(billed.purchase.id),
      ),
      400,
      'UOM_SNAPSHOT_INVALID',
    )
    expect(await captureState(sql, w.itemId, doc.supplierId)).toEqual(beforeContradictPost)

    // (c) Legacy return on a structured line with missing 'in' movement
    const pMissing = await createDirectPurchase(f, { ...line, quantity: '1', unitPrice: '6' })
    await pg.query(
      `DELETE FROM stock_movements WHERE tenant_id = $1 AND reference_type = 'purchase' AND reference_id = $2`,
      [a.tenantId, pMissing.id],
    )
    const beforeLegacyMissing = await captureState(sql, w.itemId, doc.supplierId)
    await result(
      returnPurchase(
        req({
          items: [{ purchaseItemId: pMissing.line.id, returnQuantity: 1 }],
          returnReason: 'defective',
        }),
        ctx(pMissing.id),
      ),
      400,
      'UOM_SNAPSHOT_INVALID',
    )
    expect(await captureState(sql, w.itemId, doc.supplierId)).toEqual(beforeLegacyMissing)
  }), 240000)

test('US4 T098 cancelling a v1 serialized supplier return restores stock, serials, supplier balance, GL, and allows re-return', () =>
  purchasing(async (f) => {
    const { pg, a, doc, line, queries, sql } = f
    await seedGlAccounting(pg, a.tenantId, 'KWD')
    const s = await seedReferenceFixture(pg, a, 'S')
    await setStock(pg, a.tenantId, a.warehouseId, s.itemId, '0')

    const direct = await createDirectPurchase(
      f,
      {
        ...line,
        itemId: s.itemId,
        itemName: 'S',
        itemUnitId: s.cartonMappingId,
        unitVersion: 1,
        quantity: '1',
        unitPrice: '12',
      },
      { [s.itemId]: 'C01-C12' },
    )
    await assertPostedBalancedGl(sql, direct.id, 3)
    const serialRows = await sql(
      `select id from item_serial_numbers
       where tenant_id=$1 and item_id=$2 and serial_number like 'C%'
       order by serial_number`,
      s.itemId,
    )
    const serialIds = serialRows.map(r => String(r.id))
    expect(serialIds).toHaveLength(12)
    const chosenThree = serialIds.slice(0, 3)

    const ret = await runV1ReturnChecked<{ id: string }>(
      queries,
      () => returnPurchase(
        v1({
          returnReason: 'defective',
          items: [{
            originalPurchaseItemId: direct.line.id,
            itemUnitId: s.baseMappingId,
            unitVersion: 1,
            quantity: '3',
            serialIds: chosenThree,
          }],
        }),
        ctx(direct.id),
      ),
      { differentUnit: true, serialized: true, glEnabled: true },
    )
    const [retLine] = await sql(
      'select id from purchase_items where tenant_id=$1 and purchase_id=$2',
      ret.id,
    )
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', s.itemId))
      .toEqual([{ current_stock: '9.000' }])
    expect(await sql('select balance from suppliers where tenant_id=$1 and id=$2', doc.supplierId))
      .toEqual([{ balance: '9.000' }])
    const returnedGl = await assertPostedBalancedGl(sql, ret.id, 3)
    const returnedBeforeCancel = await sql(
      `select id, status from item_serial_numbers
       where tenant_id=$1 and item_id=$2 and serial_number like 'C%' and status='returned'
       order by id`,
      s.itemId,
    )
    expect(returnedBeforeCancel.map(r => String(r.id))).toEqual([...chosenThree].sort())

    // Cancel the v1 serialized return
    const cancelled = await result(
      submit(req({ status: 'cancelled' }), ctx(ret.id)),
      200,
    ) as { status: string }
    expect(cancelled.status).toBe('cancelled')

    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', s.itemId))
      .toEqual([{ current_stock: '12.000' }])
    expect(await sql('select balance from suppliers where tenant_id=$1 and id=$2', doc.supplierId))
      .toEqual([{ balance: '12.000' }])

    const restoredSerials = await sql(
      `select id, status from item_serial_numbers
       where tenant_id=$1 and item_id=$2 and serial_number like 'C%'
       order by id`,
      s.itemId,
    )
    expect(restoredSerials).toHaveLength(12)
    expect(restoredSerials.every(r => r.status === 'available')).toBe(true)

    const cancelSerialMoves = await sql(
      `select serial_number_id, from_status, to_status, reference_type, reference_id, purchase_item_id
       from serial_number_movements
       where tenant_id=$1 and reference_type='purchase_return_cancel' and reference_id=$2
       order by serial_number_id`,
      ret.id,
    )
    expect(cancelSerialMoves).toHaveLength(3)
    expect(cancelSerialMoves.map(m => String(m.serial_number_id)).sort()).toEqual([...chosenThree].sort())
    for (const move of cancelSerialMoves) {
      expect(move).toMatchObject({
        from_status: 'returned',
        to_status: 'available',
        reference_type: 'purchase_return_cancel',
        reference_id: ret.id,
        purchase_item_id: retLine.id,
      })
    }

    expect(await sql(
      `select type, quantity, reference_type, reference_id, purchase_item_id
       from stock_movements
       where tenant_id=$1 and reference_type='purchase_return_cancel' and reference_id=$2`,
      ret.id,
    )).toEqual([{
      type: 'in',
      quantity: '3.000',
      reference_type: 'purchase_return_cancel',
      reference_id: ret.id,
      purchase_item_id: retLine.id,
    }])

    expect(await sql(
      `select type, amount, previous_balance, new_balance, reference_type, reference_id
       from supplier_balance_audit
       where tenant_id=$1 and reference_type='purchase' and reference_id=$2 and type='cancel'`,
      ret.id,
    )).toEqual([{
      type: 'cancel',
      amount: '3.000',
      previous_balance: '9.000',
      new_balance: '12.000',
      reference_type: 'purchase',
      reference_id: ret.id,
    }])

    const allReturnGl = await sql(
      `select account_id, debit, credit, remarks
       from gl_entries where tenant_id=$1 and voucher_id=$2 order by id`,
      ret.id,
    )
    const reversalGl = allReturnGl.filter(r => String(r.remarks ?? '').startsWith('Reversal:'))
    expect(reversalGl).toHaveLength(returnedGl.length)
    let revDebit = 0
    let revCredit = 0
    for (const row of reversalGl) {
      revDebit += toFils(row.debit)
      revCredit += toFils(row.credit)
    }
    expect(revDebit).toBeGreaterThan(0)
    expect(revDebit).toBe(revCredit)
    const netByAccount = new Map<string, number>()
    for (const row of allReturnGl) {
      const acc = String(row.account_id)
      netByAccount.set(acc, (netByAccount.get(acc) ?? 0) + toFils(row.debit) - toFils(row.credit))
    }
    for (const net of netByAccount.values()) {
      expect(net).toBe(0)
    }

    // Cancelling again returns 400
    await result(submit(req({ status: 'cancelled' }), ctx(ret.id)), 400)

    // Re-returning the exact 3 serials against the original purchase now succeeds
    const reRet = await runV1ReturnChecked<{ id: string }>(
      queries,
      () => returnPurchase(
        v1({
          returnReason: 'defective',
          items: [{
            originalPurchaseItemId: direct.line.id,
            itemUnitId: s.baseMappingId,
            unitVersion: 1,
            quantity: '3',
            serialIds: chosenThree,
          }],
        }),
        ctx(direct.id),
      ),
      { differentUnit: true, serialized: true, glEnabled: true },
    )
    expect(reRet.id).not.toBe(ret.id)
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', s.itemId))
      .toEqual([{ current_stock: '9.000' }])
    expect(await sql('select balance from suppliers where tenant_id=$1 and id=$2', doc.supplierId))
      .toEqual([{ balance: '9.000' }])
    const reReturnedSerials = await sql(
      `select id, status from item_serial_numbers
       where tenant_id=$1 and item_id=$2 and serial_number like 'C%' and status='returned'
       order by id`,
      s.itemId,
    )
    expect(reReturnedSerials.map(r => String(r.id))).toEqual([...chosenThree].sort())
  }), 240000)

test('US4 T098 legacy return clamps GREATEST(0, ...) movement to deducted stock, links purchase_item_id, and rejects unlinked cancel', () =>
  purchasing(async (f) => {
    const { pg, a, w, doc, sql } = f

    const [legacyPurchase] = await sql(
      `insert into purchases (
         tenant_id, purchase_no, supplier_id, warehouse_id, branch_id,
         subtotal, tax_amount, total, paid_amount, status, is_return
       ) values ($1, $2, $3, $4, $5, '10.000', '0.000', '10.000', '0.000', 'pending', false)
       returning id`,
      'LEG-' + randomUUID().slice(0, 8),
      doc.supplierId,
      doc.warehouseId,
      a.branchId,
    )
    const legacyPurchaseId = String(legacyPurchase.id)
    const [legacyItem] = await sql(
      `insert into purchase_items (
         tenant_id, purchase_id, item_id, item_name, quantity, unit_price, total,
         tax, tax_rate, tax_amount, stock_posted,
         item_unit_id, unit_code, base_unit_code, conversion_factor,
         quantity_increment, unit_version, base_quantity
       ) values (
         $1, $2, $3, 'Legacy W', '5.000', '2.000', '10.000',
         '0.000', '0.00', '0.000', NULL,
         NULL, NULL, NULL, NULL, NULL, NULL, NULL
       ) returning id`,
      legacyPurchaseId,
      w.itemId,
    )
    const legacyItemId = String(legacyItem.id)
    await setStock(pg, a.tenantId, a.warehouseId, w.itemId, '2.000')

    const legacyRet = await result(
      returnPurchase(
        req({
          items: [{ purchaseItemId: legacyItemId, returnQuantity: 5 }],
          returnReason: 'defective',
        }),
        ctx(legacyPurchaseId),
      ),
      201,
    ) as { id: string }
    const [legacyRetLine] = await sql(
      'select id from purchase_items where tenant_id=$1 and purchase_id=$2',
      legacyRet.id,
    )
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '0.000' }])
    const outMoves = await sql(
      `select type, quantity, purchase_item_id
       from stock_movements where tenant_id=$1 and reference_id=$2 and type='out'`,
      legacyRet.id,
    )
    expect(outMoves).toEqual([{
      type: 'out',
      quantity: '2.000',
      purchase_item_id: legacyRetLine.id,
    }])

    const cancelledLegacy = await result(
      submit(req({ status: 'cancelled' }), ctx(legacyRet.id)),
      200,
    ) as { status: string }
    expect(cancelledLegacy.status).toBe('cancelled')
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '2.000' }])

    // Historical legacy return carrying an unlinked 'out' movement (purchase_item_id IS NULL)
    const [histRet] = await sql(
      `insert into purchases (
         tenant_id, purchase_no, supplier_id, warehouse_id, branch_id,
         subtotal, tax_amount, total, paid_amount, status, is_return, return_against
       ) values ($1, $2, $3, $4, $5, '-10.000', '0.000', '-10.000', '0.000', 'pending', true, $6)
       returning id`,
      'LHR-' + randomUUID().slice(0, 8),
      doc.supplierId,
      doc.warehouseId,
      a.branchId,
      legacyPurchaseId,
    )
    const histRetId = String(histRet.id)
    await sql(
      `insert into purchase_items (
         tenant_id, purchase_id, item_id, item_name, quantity, unit_price, total,
         tax, tax_rate, tax_amount, stock_posted
       ) values (
         $1, $2, $3, 'Legacy W', '-5.000', '2.000', '-10.000',
         '0.000', '0.00', '0.000', NULL
       )`,
      histRetId,
      w.itemId,
    )
    await pg.query(
      `INSERT INTO stock_movements (
         tenant_id, warehouse_id, branch_id, item_id, type, quantity,
         reference_type, reference_id, purchase_item_id
       ) VALUES ($1, $2, $3, $4, 'out', '5.000', 'purchase', $5, NULL)`,
      [a.tenantId, a.warehouseId, a.branchId, w.itemId, histRetId],
    )
    await setStock(pg, a.tenantId, a.warehouseId, w.itemId, '0.000')
    const beforeUnlinkedCancel = await captureState(sql, w.itemId, doc.supplierId)
    await result(
      submit(req({ status: 'cancelled' }), ctx(histRetId)),
      400,
      'UOM_SNAPSHOT_INVALID',
    )
    expect(await captureState(sql, w.itemId, doc.supplierId)).toEqual(beforeUnlinkedCancel)
  }), 240000)

test('US4 T098 receipt-backed line with wrong reference_type or negative quantity on receipt movement is rejected in preview and post', () =>
  purchasing(async (f) => {
    const { pg, a, w, doc, line, po, sql } = f
    const oRcpt = await po({ ...line, quantity: '1', unitPrice: '6' })
    const { receivedItems: [rcptLine] } = await result(oRcpt.accept({ ...oRcpt.entry, receivedQuantity: '1' }))
    const billed = await result(
      invoice(
        v1({ updateStock: false, items: [{ purchaseReceiptItemId: rcptLine.id, baseQuantity: '24' }] }, randomUUID()),
        ctx(oRcpt.id),
      ),
    )
    const billedView = await result(read(req(), ctx(billed.purchase.id)))
    const billedLine = billedView.items[0] as PurchaseLineRow
    expect(await sql('select stock_posted from purchase_items where tenant_id=$1 and id=$2', billedLine.id))
      .toEqual([{ stock_posted: false }])
    expect(await sql('select stock_posted from purchase_receipt_items where tenant_id=$1 and id=$2', rcptLine.id))
      .toEqual([{ stock_posted: true }])

    await pg.query(
      `UPDATE stock_movements
       SET reference_type = 'purchase'
       WHERE tenant_id = $1 AND purchase_receipt_item_id = $2 AND type = 'in'`,
      [a.tenantId, rcptLine.id],
    )

    const beforeWrongRef = await captureState(sql, w.itemId, doc.supplierId)
    const reqItem = {
      originalPurchaseItemId: billedLine.id,
      itemUnitId: w.baseMappingId,
      unitVersion: 1,
      quantity: '3',
    }
    await result(
      returnPreview(v1({ items: [reqItem] }), ctx(billed.purchase.id)),
      400,
      'UOM_SNAPSHOT_INVALID',
    )
    expect(await captureState(sql, w.itemId, doc.supplierId)).toEqual(beforeWrongRef)

    await result(
      returnPurchase(v1({ items: [reqItem] }), ctx(billed.purchase.id)),
      400,
      'UOM_SNAPSHOT_INVALID',
    )
    expect(await captureState(sql, w.itemId, doc.supplierId)).toEqual(beforeWrongRef)

    await pg.query(
      `UPDATE stock_movements
       SET reference_type = 'purchase_order_receive', quantity = '-24.000'
       WHERE tenant_id = $1 AND purchase_receipt_item_id = $2 AND type = 'in'`,
      [a.tenantId, rcptLine.id],
    )

    const beforeNegQty = await captureState(sql, w.itemId, doc.supplierId)
    await result(
      returnPreview(v1({ items: [reqItem] }), ctx(billed.purchase.id)),
      400,
      'UOM_SNAPSHOT_INVALID',
    )
    expect(await captureState(sql, w.itemId, doc.supplierId)).toEqual(beforeNegQty)

    await result(
      returnPurchase(v1({ items: [reqItem] }), ctx(billed.purchase.id)),
      400,
      'UOM_SNAPSHOT_INVALID',
    )
    expect(await captureState(sql, w.itemId, doc.supplierId)).toEqual(beforeNegQty)
  }), 240000)

test('US4 T098 legacy return against an existing financial return is rejected with atomic rollback', () =>
  purchasing(async (f) => {
    const { a, w, doc, line, sql } = f
    const parent = await createDirectPurchase(f, { ...line, quantity: '1', unitPrice: '6' })

    const [finRet] = await sql(
      `insert into purchases (
         tenant_id, purchase_no, supplier_id, warehouse_id, branch_id,
         subtotal, tax_amount, total, paid_amount, status, is_return, return_against
       ) values ($1, $2, $3, $4, $5, '-5.000', '0.000', '-5.000', '0.000', 'pending', true, $6)
       returning id`,
      'FRE-' + randomUUID().slice(0, 8),
      doc.supplierId,
      doc.warehouseId,
      a.branchId,
      parent.id,
    )
    const finRetId = String(finRet.id)
    const [finRetItem] = await sql(
      `insert into purchase_items (
         tenant_id, purchase_id, item_id, item_name, quantity, unit_price, total,
         tax, tax_rate, tax_amount, stock_posted
       ) values (
         $1, $2, $3, 'Fixture W', '-1.000', '5.000', '-5.000',
         '0.000', '0.00', '0.000', false
       ) returning id`,
      finRetId,
      w.itemId,
    )
    const finRetItemId = String(finRetItem.id)

    const beforeFinRet = await captureState(sql, w.itemId, doc.supplierId)
    const body = await result(
      returnPurchase(
        req({
          items: [{ purchaseItemId: finRetItemId, returnQuantity: 1 }],
          returnReason: 'other',
        }),
        ctx(finRetId),
      ),
      400,
    )
    expect(body.error).toBe('Cannot return items from a purchase return')
    expect(await captureState(sql, w.itemId, doc.supplierId)).toEqual(beforeFinRet)
  }), 240000)

test('US4 T098 cancelling a partially-settled supplier return restores exact 6.000 under both paid_amount sign conventions', () =>
  purchasing(async (f) => {
    const { a, w, doc, line, sql } = f
    const parent = await createDirectPurchase(f, { ...line, quantity: '4', unitPrice: '6' })

    const runCase = async (paidAmount: string, label: string) => {
      const [retRow] = await sql(
        `insert into purchases (
           tenant_id, purchase_no, supplier_id, warehouse_id, branch_id,
           subtotal, tax_amount, total, paid_amount, status, is_return, return_against
         ) values ($1, $2, $3, $4, $5, '-10.000', '0.000', '-10.000', $6, 'pending', true, $7)
         returning id`,
        label + '-' + randomUUID().slice(0, 8),
        doc.supplierId,
        doc.warehouseId,
        a.branchId,
        paidAmount,
        parent.id,
      )
      const retId = String(retRow.id)
      await sql(
        `insert into purchase_items (
           tenant_id, purchase_id, item_id, item_name, quantity, unit_price, total,
           tax, tax_rate, tax_amount, stock_posted
         ) values (
           $1, $2, $3, 'Fixture W', '-1.000', '10.000', '-10.000',
           '0.000', '0.00', '0.000', false
         )`,
        retId,
        w.itemId,
      )

      const balBefore = String(
        (await sql('select balance from suppliers where tenant_id=$1 and id=$2', doc.supplierId))[0].balance,
      )
      const cancelled = await result(
        submit(req({ status: 'cancelled' }), ctx(retId)),
        200,
      ) as { status: string }
      expect(cancelled.status).toBe('cancelled')

      const balAfter = String(
        (await sql('select balance from suppliers where tenant_id=$1 and id=$2', doc.supplierId))[0].balance,
      )
      expect(toFils(balAfter) - toFils(balBefore)).toBe(6000)

      expect(await sql(
        `select type, amount, previous_balance, new_balance, reference_type, reference_id
         from supplier_balance_audit
         where tenant_id=$1 and reference_type='purchase' and reference_id=$2 and type='cancel'`,
        retId,
      )).toEqual([{
        type: 'cancel',
        amount: '6.000',
        previous_balance: balBefore,
        new_balance: balAfter,
        reference_type: 'purchase',
        reference_id: retId,
      }])
    }

    await runCase('-4.000', 'R7N')
    await runCase('4.000', 'R7P')
  }), 240000)

test('US4 T098 mixed Flat tax + template tax SAR GL account balances and legacy-only negative stock return', () =>
  purchasing(async (f) => {
    const { pg, a, w, doc, queries, sql } = f

    // (a) Mixed Flat tax (0.100 SAR, tax_breakdown = NULL) + template tax (0.200 SAR, accountId = taxAcct2)
    await pg.query("UPDATE tenants SET currency = 'SAR' WHERE id = $1", [a.tenantId])
    const gl = await seedGlAccounting(pg, a.tenantId, 'SAR')
    const defaultTaxAcct = gl.taxAccountId
    const taxAcct2 = randomUUID()
    await pg.query(
      `INSERT INTO chart_of_accounts
         (id, tenant_id, name, account_number, root_type, account_type, currency, is_active, is_group)
       VALUES ($1, $2, 'Input Tax VAT', '1410', 'asset', 'tax', 'SAR', true, false)`,
      [taxAcct2, a.tenantId],
    )

    const w2 = await seedReferenceFixture(pg, a, 'WD')
    const line2TaxBreakdown = [{
      taxName: 'VAT',
      rate: 10,
      amount: '0.200',
      accountId: taxAcct2,
      includedInPrice: false,
    }]
    const line2Allocated = {
      currency: 'SAR',
      subtotal: '2.000',
      discounts: { line: '0.000', document: '0.000' },
      taxComponents: [{
        id: 'VAT',
        name: 'VAT',
        rate: '10.000',
        accountId: taxAcct2,
        inclusive: false,
        amount: '0.200',
      }],
      netSubtotal: '2.000',
      total: '2.200',
      eligibleCost: '2.000',
    }

    const mixedNo = 'MXT-' + randomUUID().slice(0, 8)
    const mixedPurRes = await pg.query<{ id: string }>(
      `INSERT INTO purchases (
         tenant_id, purchase_no, supplier_id, warehouse_id, branch_id,
         subtotal, tax_amount, tax_breakdown, total, paid_amount, status, is_return
       ) VALUES ($1, $2, $3, $4, $5, '3.000', '0.300', $6::jsonb, '3.300', '0.000', 'pending', false)
       RETURNING id`,
      [
        a.tenantId,
        mixedNo,
        doc.supplierId,
        doc.warehouseId,
        a.branchId,
        JSON.stringify(line2TaxBreakdown),
      ],
    )
    const mixedPurchaseId = mixedPurRes.rows[0].id

    const line1Res = await pg.query<{ id: string }>(
      `INSERT INTO purchase_items (
         tenant_id, purchase_id, item_id, item_name, quantity, unit_price, total,
         tax, tax_rate, tax_amount, tax_breakdown, allocated_components,
         stock_posted, item_unit_id, unit_code, base_unit_code, conversion_factor,
         quantity_increment, unit_version, base_quantity
       ) VALUES (
         $1, $2, $3, 'Fixture W', '1.000', '1.000', '1.100',
         '0.100', '0.00', '0.100', NULL, NULL,
         true, $4, 'pcs', 'pcs', '1.000000000', '1.0000', 1, '1.000'
       ) RETURNING id`,
      [a.tenantId, mixedPurchaseId, w.itemId, w.baseMappingId],
    )
    const line1Id = line1Res.rows[0].id

    const line2Res = await pg.query<{ id: string }>(
      `INSERT INTO purchase_items (
         tenant_id, purchase_id, item_id, item_name, quantity, unit_price, total,
         tax, tax_rate, tax_amount, tax_breakdown, allocated_components,
         stock_posted, item_unit_id, unit_code, base_unit_code, conversion_factor,
         quantity_increment, unit_version, base_quantity
       ) VALUES (
         $1, $2, $3, 'Fixture WD', '1.000', '2.000', '2.200',
         '0.000', '10.00', '0.200', $4::jsonb, $5::jsonb,
         true, $6, 'pcs', 'pcs', '1.000000000', '1.0000', 1, '1.000'
       ) RETURNING id`,
      [
        a.tenantId,
        mixedPurchaseId,
        w2.itemId,
        JSON.stringify(line2TaxBreakdown),
        JSON.stringify(line2Allocated),
        w2.baseMappingId,
      ],
    )
    const line2Id = line2Res.rows[0].id

    await pg.query(
      `INSERT INTO stock_movements (
         tenant_id, warehouse_id, branch_id, item_id, type, quantity,
         reference_type, reference_id, purchase_item_id
       ) VALUES
         ($1, $2, $3, $4, 'in', '1.000', 'purchase', $5, $6),
         ($1, $2, $3, $7, 'in', '1.000', 'purchase', $5, $8)`,
      [a.tenantId, doc.warehouseId, a.branchId, w.itemId, mixedPurchaseId, line1Id, w2.itemId, line2Id],
    )
    await setStock(pg, a.tenantId, doc.warehouseId, w.itemId, '1.000')
    await setStock(pg, a.tenantId, doc.warehouseId, w2.itemId, '1.000')
    await pg.query(
      'UPDATE suppliers SET balance = balance + 3.300 WHERE tenant_id = $1 AND id = $2',
      [a.tenantId, doc.supplierId],
    )

    const ret = await runV1ReturnChecked<{ id: string }>(
      queries,
      () => returnPurchase(
        v1({
          returnReason: 'defective',
          items: [
            {
              originalPurchaseItemId: line1Id,
              itemUnitId: w.baseMappingId,
              unitVersion: 1,
              quantity: '1',
            },
            {
              originalPurchaseItemId: line2Id,
              itemUnitId: w2.baseMappingId,
              unitVersion: 1,
              quantity: '1',
            },
          ],
        }),
        ctx(mixedPurchaseId),
      ),
      { glEnabled: true },
    )

    const glRows = await assertPostedBalancedGl(sql, ret.id, 2)
    expect(glRows).toHaveLength(4)
    const sumSide = (accountId: string, side: 'debit' | 'credit') =>
      glRows.filter(r => r.account_id === accountId).reduce((acc, r) => acc + toMinor(r[side], 2), 0)
    expect(sumSide(defaultTaxAcct, 'credit')).toBe(10)
    expect(sumSide(defaultTaxAcct, 'debit')).toBe(0)
    expect(sumSide(taxAcct2, 'credit')).toBe(20)
    expect(sumSide(taxAcct2, 'debit')).toBe(0)
    expect(sumSide(gl.stockAccountId, 'credit')).toBe(300)
    expect(sumSide(gl.stockAccountId, 'debit')).toBe(0)
    expect(sumSide(gl.payableAccountId, 'debit')).toBe(330)
    expect(sumSide(gl.payableAccountId, 'credit')).toBe(0)
    expect(glRows.find(r => r.account_id === defaultTaxAcct))
      .toMatchObject({ debit: '0.000', credit: '0.100' })
    expect(glRows.find(r => r.account_id === taxAcct2))
      .toMatchObject({ debit: '0.000', credit: '0.200' })
    expect(glRows.find(r => r.account_id === gl.stockAccountId))
      .toMatchObject({ debit: '0.000', credit: '3.000' })
    expect(glRows.find(r => r.account_id === gl.payableAccountId))
      .toMatchObject({ debit: '3.300', credit: '0.000' })

    // (b) Legacy-only non-structured return on an item with negative warehouse_stock = '-1.000'
    const wLeg = await seedReferenceFixture(pg, a, 'W12')
    const [legacyPur] = await sql(
      `insert into purchases (
         tenant_id, purchase_no, supplier_id, warehouse_id, branch_id,
         subtotal, tax_amount, total, paid_amount, status, is_return
       ) values ($1, $2, $3, $4, $5, '4.000', '0.000', '4.000', '0.000', 'pending', false)
       returning id`,
      'LGN-' + randomUUID().slice(0, 8),
      doc.supplierId,
      doc.warehouseId,
      a.branchId,
    )
    const legacyPurchaseId = String(legacyPur.id)
    const [legacyItem] = await sql(
      `insert into purchase_items (
         tenant_id, purchase_id, item_id, item_name, quantity, unit_price, total,
         tax, tax_rate, tax_amount, stock_posted,
         item_unit_id, unit_code, base_unit_code, conversion_factor,
         quantity_increment, unit_version, base_quantity
       ) values (
         $1, $2, $3, 'Legacy W12', '2.000', '2.000', '4.000',
         '0.000', '0.00', '0.000', NULL,
         NULL, NULL, NULL, NULL, NULL, NULL, NULL
       ) returning id`,
      legacyPurchaseId,
      wLeg.itemId,
    )
    const legacyItemId = String(legacyItem.id)
    await setStock(pg, a.tenantId, doc.warehouseId, wLeg.itemId, '-1.000')
    await pg.query(
      'UPDATE suppliers SET balance = balance + 4.000 WHERE tenant_id = $1 AND id = $2',
      [a.tenantId, doc.supplierId],
    )

    const legacyRet = await result(
      returnPurchase(
        req({
          items: [{ purchaseItemId: legacyItemId, returnQuantity: 2 }],
          returnReason: 'defective',
        }),
        ctx(legacyPurchaseId),
      ),
      201,
    ) as { id: string }
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', wLeg.itemId))
      .toEqual([{ current_stock: '-1.000' }])
    expect(await sql(
      `select id from stock_movements where tenant_id=$1 and reference_id=$2 and type='out'`,
      legacyRet.id,
    )).toEqual([])

    // (c) Mixed legacy return: 1 structured line (taxAcct2 0.100 SAR template tax) + 1 non-structured legacy line (0.200 SAR flat tax, tax_breakdown = NULL)
    const mixedLegacyTaxBreakdown = [{
      taxName: 'VAT',
      rate: 10,
      amount: '0.100',
      accountId: taxAcct2,
      includedInPrice: false,
    }]
    const mixedLegacyNo = 'MXL-' + randomUUID().slice(0, 8)
    const mixedLegacyPurRes = await pg.query<{ id: string }>(
      `INSERT INTO purchases (
         tenant_id, purchase_no, supplier_id, warehouse_id, branch_id,
         subtotal, tax_amount, tax_breakdown, total, paid_amount, status, is_return
       ) VALUES ($1, $2, $3, $4, $5, '3.000', '0.300', $6::jsonb, '3.300', '0.000', 'pending', false)
       RETURNING id`,
      [
        a.tenantId,
        mixedLegacyNo,
        doc.supplierId,
        doc.warehouseId,
        a.branchId,
        JSON.stringify(mixedLegacyTaxBreakdown),
      ],
    )
    const mixedLegacyPurchaseId = mixedLegacyPurRes.rows[0].id

    const structLineRes = await pg.query<{ id: string }>(
      `INSERT INTO purchase_items (
         tenant_id, purchase_id, item_id, item_name, quantity, unit_price, total,
         tax, tax_rate, tax_amount, tax_breakdown, allocated_components,
         stock_posted, item_unit_id, unit_code, base_unit_code, conversion_factor,
         quantity_increment, unit_version, base_quantity
       ) VALUES (
         $1, $2, $3, 'Fixture W', '1.000', '1.000', '1.100',
         '0.000', '10.00', '0.100', $4::jsonb, NULL,
         true, $5, 'pcs', 'pcs', '1.000000000', '1.0000', 1, '1.000'
       ) RETURNING id`,
      [
        a.tenantId,
        mixedLegacyPurchaseId,
        w.itemId,
        JSON.stringify(mixedLegacyTaxBreakdown),
        w.baseMappingId,
      ],
    )
    const structLineId = structLineRes.rows[0].id

    const legacyFlatLineRes = await pg.query<{ id: string }>(
      `INSERT INTO purchase_items (
         tenant_id, purchase_id, item_id, item_name, quantity, unit_price, total,
         tax, tax_rate, tax_amount, tax_breakdown, allocated_components,
         stock_posted, item_unit_id, unit_code, base_unit_code, conversion_factor,
         quantity_increment, unit_version, base_quantity
       ) VALUES (
         $1, $2, $3, 'Legacy Flat W', '1.000', '2.000', '2.200',
         '0.200', '0.00', '0.200', NULL, NULL,
         NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL
       ) RETURNING id`,
      [a.tenantId, mixedLegacyPurchaseId, w.itemId],
    )
    const legacyFlatLineId = legacyFlatLineRes.rows[0].id

    await pg.query(
      `INSERT INTO stock_movements (
         tenant_id, warehouse_id, branch_id, item_id, type, quantity,
         reference_type, reference_id, purchase_item_id
       ) VALUES ($1, $2, $3, $4, 'in', '1.000', 'purchase', $5, $6)`,
      [a.tenantId, doc.warehouseId, a.branchId, w.itemId, mixedLegacyPurchaseId, structLineId],
    )
    await setStock(pg, a.tenantId, doc.warehouseId, w.itemId, '5.000')
    await pg.query(
      'UPDATE suppliers SET balance = balance + 3.300 WHERE tenant_id = $1 AND id = $2',
      [a.tenantId, doc.supplierId],
    )

    const mixedLegacyRet = await result(
      returnPurchase(
        req({
          items: [
            { purchaseItemId: structLineId, returnQuantity: 1 },
            { purchaseItemId: legacyFlatLineId, returnQuantity: 1 },
          ],
          returnReason: 'defective',
        }),
        ctx(mixedLegacyPurchaseId),
      ),
      201,
    ) as { id: string }

    const mixedLegacyGlRows = await assertPostedBalancedGl(sql, mixedLegacyRet.id, 2)
    expect(mixedLegacyGlRows).toHaveLength(4)
    const sumMixedLegacySide = (accountId: string, side: 'debit' | 'credit') =>
      mixedLegacyGlRows
        .filter(r => r.account_id === accountId)
        .reduce((acc, r) => acc + toMinor(r[side], 2), 0)
    expect(sumMixedLegacySide(defaultTaxAcct, 'credit')).toBe(20)
    expect(sumMixedLegacySide(defaultTaxAcct, 'debit')).toBe(0)
    expect(sumMixedLegacySide(taxAcct2, 'credit')).toBe(10)
    expect(sumMixedLegacySide(taxAcct2, 'debit')).toBe(0)
    expect(sumMixedLegacySide(gl.stockAccountId, 'credit')).toBe(300)
    expect(sumMixedLegacySide(gl.stockAccountId, 'debit')).toBe(0)
    expect(sumMixedLegacySide(gl.payableAccountId, 'debit')).toBe(330)
    expect(sumMixedLegacySide(gl.payableAccountId, 'credit')).toBe(0)
    expect(mixedLegacyGlRows.find(r => r.account_id === defaultTaxAcct))
      .toMatchObject({ debit: '0.000', credit: '0.200' })
    expect(mixedLegacyGlRows.find(r => r.account_id === taxAcct2))
      .toMatchObject({ debit: '0.000', credit: '0.100' })
    expect(mixedLegacyGlRows.find(r => r.account_id === gl.stockAccountId))
      .toMatchObject({ debit: '0.000', credit: '3.000' })
    expect(mixedLegacyGlRows.find(r => r.account_id === gl.payableAccountId))
      .toMatchObject({ debit: '3.300', credit: '0.000' })

    // (d) Legacy invoice cancellation with duplicate itemId (0.400 stock, lines 0.100 and 0.300)
    const dupNo = 'DUP-' + randomUUID().slice(0, 8)
    const dupPurRes = await pg.query<{ id: string }>(
      `INSERT INTO purchases (
         tenant_id, purchase_no, supplier_id, warehouse_id, branch_id,
         subtotal, tax_amount, total, paid_amount, status, is_return
       ) VALUES ($1, $2, $3, $4, $5, '4.000', '0.000', '4.000', '0.000', 'pending', false)
       RETURNING id`,
      [a.tenantId, dupNo, doc.supplierId, doc.warehouseId, a.branchId],
    )
    const dupPurchaseId = dupPurRes.rows[0].id

    await pg.query(
      `INSERT INTO purchase_items (
         tenant_id, purchase_id, item_id, item_name, quantity, unit_price, total,
         tax, tax_rate, tax_amount, stock_posted,
         item_unit_id, unit_code, base_unit_code, conversion_factor,
         quantity_increment, unit_version, base_quantity
       ) VALUES
         ($1, $2, $3, 'Dup Legacy W', '0.100', '10.000', '1.000', '0.000', '0.00', '0.000', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
         ($1, $2, $3, 'Dup Legacy W', '0.300', '10.000', '3.000', '0.000', '0.00', '0.000', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL)`,
      [a.tenantId, dupPurchaseId, w.itemId],
    )
    await pg.query(
      `INSERT INTO stock_movements (
         tenant_id, warehouse_id, branch_id, item_id, type, quantity,
         reference_type, reference_id
       ) VALUES ($1, $2, $3, $4, 'in', '0.400', 'purchase', $5)`,
      [a.tenantId, doc.warehouseId, a.branchId, w.itemId, dupPurchaseId],
    )
    await setStock(pg, a.tenantId, doc.warehouseId, w.itemId, '0.400')
    await pg.query(
      `UPDATE items SET cost_price = '10.000' WHERE tenant_id = $1 AND id = $2`,
      [a.tenantId, w.itemId],
    )
    await pg.query(
      'UPDATE suppliers SET balance = balance + 4.000 WHERE tenant_id = $1 AND id = $2',
      [a.tenantId, doc.supplierId],
    )

    const dupCancelled = await result(
      submit(req({ status: 'cancelled' }), ctx(dupPurchaseId)),
      200,
    ) as { status: string }
    expect(dupCancelled.status).toBe('cancelled')
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '0.000' }])
    expect(await sql('select cost_price from items where tenant_id=$1 and id=$2', w.itemId))
      .toEqual([{ cost_price: '0.000' }])
  }), 240000)
