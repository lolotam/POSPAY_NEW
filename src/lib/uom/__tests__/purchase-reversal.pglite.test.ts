/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { ctx, purchasing, req, result, v1 } from '../test-support/purchasing'
import { seedReferenceFixture, setStock } from '../test-support/fixtures'
import { POST as purchase } from '@/app/api/purchases/route'
import { GET as read, PUT as updatePurchase, DELETE as removePurchase } from '@/app/api/purchases/[id]/route'
import { POST as addPayment } from '@/app/api/purchases/[id]/payments/route'
import { POST as returnPurchase } from '@/app/api/purchases/[id]/return/route'
import { DELETE as cancelReceipt } from '@/app/api/purchase-receipts/[id]/route'
import { POST as receive } from '@/app/api/purchase-orders/[id]/receive/route'
import { POST as createInvoice } from '@/app/api/purchase-orders/[id]/create-invoice/route'

type PurchasingFixture = Parameters<Parameters<typeof purchasing>[0]>[0]
type SqlFn = PurchasingFixture['sql']

interface PurchaseLineView {
  id: string
  itemId: string | null
  purchaseReceiptItemId: string | null
  quantity: string
  baseQuantity: string | null
  conversionFactor: string | null
  total: string
}

async function createDirectPurchase(
  f: PurchasingFixture,
  item: object,
  itemSerials: Record<string, string> = {},
) {
  const created = await result(purchase(v1({ ...f.doc, items: [item] })))
  await result(updatePurchase(req({ status: 'pending', itemSerials }), ctx(created.id)))
  const view = await result(read(req(), ctx(created.id)))
  return {
    id: String(created.id),
    view,
    line: view.items[0] as PurchaseLineView,
  }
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
  const receivableAccountId = randomUUID()

  await pg.query(
    `INSERT INTO fiscal_years (id, tenant_id, name, start_date, end_date, is_closed)
     VALUES ($1, $2, '2020-2035', '2020-01-01', '2035-12-31', false)`,
    [fiscalYearId, tenantId],
  )
  await pg.query(
    `INSERT INTO chart_of_accounts
       (id, tenant_id, name, account_number, root_type, account_type, currency, is_active, is_group)
     VALUES
       ($1, $6, 'Inventory', '1300', 'asset', 'stock', $7, true, false),
       ($2, $6, 'Accounts Payable', '2100', 'liability', 'payable', $7, true, false),
       ($3, $6, 'Cash', '1200', 'asset', 'cash', $7, true, false),
       ($4, $6, 'Input Tax', '1400', 'asset', 'tax', $7, true, false),
       ($5, $6, 'Accounts Receivable', '1100', 'asset', 'receivable', $7, true, false)`,
    [stockAccountId, payableAccountId, cashAccountId, taxAccountId, receivableAccountId, tenantId, currency],
  )
  await pg.query(
    `INSERT INTO accounting_settings (
       tenant_id, default_stock_account_id, default_payable_account_id, default_cash_account_id,
       default_tax_account_id, default_receivable_account_id, current_fiscal_year_id,
       auto_post_sales, auto_post_purchases
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, true, true)`,
    [tenantId, stockAccountId, payableAccountId, cashAccountId, taxAccountId, receivableAccountId, fiscalYearId],
  )
  return { fiscalYearId, stockAccountId, payableAccountId, cashAccountId, taxAccountId, receivableAccountId }
}

async function captureState(sql: SqlFn) {
  return {
    purchases: await sql(
      `select id, status, is_return, return_against, return_reason, cancellation_reason,
              cancelled_at, po_command_id, po_command_hash, subtotal, tax_amount, total,
              paid_amount, purchase_order_id
       from purchases where tenant_id=$1 order by id`,
    ),
    purchaseItems: await sql(
      `select id, purchase_id, quantity, base_quantity, stock_posted, original_purchase_item_id,
              purchase_order_item_id, purchase_receipt_item_id, total, tax_amount, allocated_components
       from purchase_items where tenant_id=$1 order by id`,
    ),
    purchaseOrders: await sql(
      'select id, status from purchase_orders where tenant_id=$1 order by id',
    ),
    purchaseOrderItems: await sql(
      `select id, purchase_order_id, received_quantity, received_base_quantity
       from purchase_order_items where tenant_id=$1 order by id`,
    ),
    purchaseReceipts: await sql(
      'select id, status, cancellation_reason, cancelled_at from purchase_receipts where tenant_id=$1 order by id',
    ),
    purchaseReceiptItems: await sql(
      `select id, receipt_id, stock_posted, base_quantity_received, base_quantity_accepted, base_quantity_rejected
       from purchase_receipt_items where tenant_id=$1 order by id`,
    ),
    purchasePayments: await sql(
      'select id, purchase_id, amount, payment_method from purchase_payments where tenant_id=$1 order by id',
    ),
    warehouseStock: await sql(
      'select id, item_id, warehouse_id, current_stock, reserved_stock from warehouse_stock where tenant_id=$1 order by id',
    ),
    stockMovements: await sql(
      `select id, item_id, warehouse_id, type, quantity, reference_type, reference_id,
              purchase_item_id, purchase_receipt_item_id
       from stock_movements where tenant_id=$1 order by id`,
    ),
    serials: await sql(
      'select id, item_id, serial_number, status, warehouse_id from item_serial_numbers where tenant_id=$1 order by id',
    ),
    serialMoves: await sql(
      `select id, serial_number_id, from_status, to_status, from_warehouse_id, to_warehouse_id,
              reference_type, reference_id, purchase_item_id, purchase_receipt_item_id
       from serial_number_movements where tenant_id=$1 order by id`,
    ),
    items: await sql(
      'select id, cost_price, selling_price from items where tenant_id=$1 order by id',
    ),
    itemCostHistory: await sql(
      `select id, item_id, supplier_id, source, quantity, purchase_price, commercial_value,
              stock_before, stock_after, reference_id, purchase_item_id, purchase_receipt_item_id
       from item_cost_history where tenant_id=$1 order by id`,
    ),
    itemSupplierCosts: await sql(
      `select id, item_id, supplier_id, last_cost_price, last_purchase_id, total_purchased_qty
       from item_supplier_costs where tenant_id=$1 order by id`,
    ),
    suppliers: await sql(
      'select id, balance from suppliers where tenant_id=$1 order by id',
    ),
    supplierBalanceAudit: await sql(
      `select id, supplier_id, type, amount, previous_balance, new_balance, reference_type, reference_id
       from supplier_balance_audit where tenant_id=$1 order by id`,
    ),
    glEntries: await sql(
      'select id, account_id, debit, credit, voucher_type, voucher_id from gl_entries where tenant_id=$1 order by id',
    ),
  }
}

function serialRange(prefix: string, count: number): string[] {
  return Array.from({ length: count }, (_, idx) => prefix + String(idx + 1).padStart(2, '0'))
}

test('US4 FR-029 AC-3 FR-056 T099 direct carton reversal restores all 48 pieces and original 10.000 KWD after factor and price changes and stays idempotent on retry', () =>
  purchasing(async (f) => {
    const { w, doc, line, sql } = f
    const purchased = await createDirectPurchase(f, { ...line, quantity: '2', unitPrice: '5' })

    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '48.000' }])
    expect(await sql('select balance from suppliers where tenant_id=$1 and id=$2', doc.supplierId))
      .toEqual([{ balance: '10.000' }])
    expect(await sql(
      'select total_purchased_qty from item_supplier_costs where tenant_id=$1 and item_id=$2 and supplier_id=$3',
      w.itemId,
      doc.supplierId,
    )).toEqual([{ total_purchased_qty: '48.000' }])

    // Change live carton factor 24 -> 20 (version 2) and live selling prices after posting
    await sql(
      'update item_units set conversion_factor=20, selling_price=9.500, version=2 where tenant_id=$1 and id=$2',
      w.cartonMappingId,
    )
    await sql(
      'update items set selling_price=1.250 where tenant_id=$1 and id=$2',
      w.itemId,
    )

    const cancelled = await result(
      updatePurchase(req({ status: 'cancelled', cancellationReason: 'factor-price-changed' }), ctx(purchased.id)),
      200,
    )
    expect(cancelled.status).toBe('cancelled')

    expect(await sql('select status from purchases where tenant_id=$1 and id=$2', purchased.id))
      .toEqual([{ status: 'cancelled' }])
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '0.000' }])

    // Historical line preserved with original factor/qty/total
    expect(await sql(
      `select id, conversion_factor, base_quantity, total, stock_posted
       from purchase_items where tenant_id=$1 and purchase_id=$2`,
      purchased.id,
    )).toEqual([{
      id: purchased.line.id,
      conversion_factor: '24.000000000',
      base_quantity: '48.000',
      total: '10.000',
      stock_posted: true,
    }])

    // Original 'in' movement preserved and paired with reversal 'out' movement linked to purchase_item_id
    expect(await sql(
      `select type, quantity, reference_type, reference_id, purchase_item_id
       from stock_movements where tenant_id=$1 and reference_id=$2 order by type`,
      purchased.id,
    )).toEqual([
      {
        type: 'in',
        quantity: '48.000',
        reference_type: 'purchase',
        reference_id: purchased.id,
        purchase_item_id: purchased.line.id,
      },
      {
        type: 'out',
        quantity: '48.000',
        reference_type: 'purchase',
        reference_id: purchased.id,
        purchase_item_id: purchased.line.id,
      },
    ])

    // Original cost history preserved and reversal row added with original 10.000 KWD commercial value
    const costHistoryRows = await sql(
      `select source, quantity, commercial_value, purchase_item_id
       from item_cost_history where tenant_id=$1 and reference_id=$2 order by source`,
      purchased.id,
    )
    expect(costHistoryRows).toEqual([
      {
        source: 'purchase',
        quantity: '48.000',
        commercial_value: '10.000',
        purchase_item_id: purchased.line.id,
      },
      {
        source: 'purchase_cancellation',
        quantity: '48.000',
        commercial_value: '10.000',
        purchase_item_id: purchased.line.id,
      },
    ])

    // Supplier balance and audit trail reversed by original 10.000 KWD
    expect(await sql('select balance from suppliers where tenant_id=$1 and id=$2', doc.supplierId))
      .toEqual([{ balance: '0.000' }])
    expect(await sql(
      `select type, amount, previous_balance, new_balance, reference_type, reference_id
       from supplier_balance_audit where tenant_id=$1 and reference_id=$2 and type='cancel'`,
      purchased.id,
    )).toEqual([{
      type: 'cancel',
      amount: '-10.000',
      previous_balance: '10.000',
      new_balance: '0.000',
      reference_type: 'purchase',
      reference_id: purchased.id,
    }])

    expect(await sql(
      'select total_purchased_qty from item_supplier_costs where tenant_id=$1 and item_id=$2 and supplier_id=$3',
      w.itemId,
      doc.supplierId,
    )).toEqual([{ total_purchased_qty: '0.000' }])

    // Retry cancel must fail with 400 and leave full DB state identical
    const afterFirstCancel = await captureState(sql)
    await result(
      updatePurchase(req({ status: 'cancelled', cancellationReason: 'retry' }), ctx(purchased.id)),
      400,
    )
    expect(await captureState(sql)).toEqual(afterFirstCancel)
  }), 240000)

test('US4 FR-028 AC-6 FR-028 AC-7 FR-029 T099 unposted receipt cancel keeps stock at 15 and receipt-backed invoice cancel leaves 24 before receipt cancel zeroes stock', () =>
  purchasing(async (f) => {
    const { pg, a, w, doc, line, po, sql } = f

    // Part A: Unposted receipt (updateStock: false -> stock_posted = false) keeps seeded stock at 15.000
    await setStock(pg, a.tenantId, a.warehouseId, w.itemId, '15.000')
    const poA = await po({ ...line, quantity: '1', unitPrice: '10' })
    const unpostedReceipt = await result(
      receive(v1({ updateStock: false, items: [{ ...poA.entry, receivedQuantity: '1' }] }), ctx(poA.id)),
      200,
    )
    expect(await sql(
      'select stock_posted from purchase_receipt_items where tenant_id=$1 and receipt_id=$2',
      unpostedReceipt.receiptId,
    )).toEqual([{ stock_posted: false }])
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '15.000' }])

    await result(cancelReceipt(req({ cancellationReason: 'unposted-cancel' }), ctx(unpostedReceipt.receiptId)), 200)
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '15.000' }])
    expect(await sql(
      "select id from stock_movements where tenant_id=$1 and reference_type='purchase_receipt_cancel' and reference_id=$2",
      unpostedReceipt.receiptId,
    )).toEqual([])
    expect(await sql('select id from item_cost_history where tenant_id=$1')).toEqual([])
    expect(await sql(
      'select received_base_quantity from purchase_order_items where tenant_id=$1 and purchase_order_id=$2',
      poA.id,
    )).toEqual([{ received_base_quantity: '0.000' }])
    expect((await poA.reload()).status).toBe('confirmed')

    const afterUnpostedCancel = await captureState(sql)
    await result(cancelReceipt(req({ cancellationReason: 'unposted-retry' }), ctx(unpostedReceipt.receiptId)), 400)
    expect(await captureState(sql)).toEqual(afterUnpostedCancel)

    // Part B: Posted receipt + non-posting invoice cancel leaves 24 pcs, then receipt cancel reaches 0
    await setStock(pg, a.tenantId, a.warehouseId, w.itemId, '0.000')
    const poB = await po({ ...line, quantity: '1', unitPrice: '10' })
    const { receiptId, receivedItems: [rcptLine] } = await result(poB.accept({ ...poB.entry, receivedQuantity: '1' }))
    expect(await sql('select stock_posted from purchase_receipt_items where tenant_id=$1 and id=$2', rcptLine.id))
      .toEqual([{ stock_posted: true }])
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '24.000' }])

    const key1 = randomUUID()
    const claim = [{ purchaseReceiptItemId: rcptLine.id, baseQuantity: '24' }]
    const billed = await result(poB.bill(claim, key1))
    expect(await sql('select stock_posted from purchase_items where tenant_id=$1 and purchase_id=$2', billed.purchase.id))
      .toEqual([{ stock_posted: false }])

    // Receipt cancel refused while invoice is active
    const beforeBlockedReceiptCancel = await captureState(sql)
    const blockedRes = await result(
      cancelReceipt(req({ cancellationReason: 'active-invoice' }), ctx(receiptId)),
      400,
    )
    expect(blockedRes.error).toBe('Cannot cancel a receipt that has an active purchase invoice. Cancel the invoice first.')
    expect(await captureState(sql)).toEqual(beforeBlockedReceiptCancel)

    // Cancel non-posting invoice -> stock stays 24.000, no 'out' stock movement, supplier balance 0.000
    await result(
      updatePurchase(req({ status: 'cancelled', cancellationReason: 'cancel-non-posting-invoice' }), ctx(billed.purchase.id)),
      200,
    )
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '24.000' }])
    expect(await sql(
      "select id from stock_movements where tenant_id=$1 and reference_type='purchase' and reference_id=$2 and type='out'",
      billed.purchase.id,
    )).toEqual([])
    expect(await sql('select balance from suppliers where tenant_id=$1 and id=$2', doc.supplierId))
      .toEqual([{ balance: '0.000' }])
    expect(await sql('select po_command_id from purchases where tenant_id=$1 and id=$2', billed.purchase.id))
      .toEqual([{ po_command_id: key1 }])
    expect(await sql('select id from purchase_items where tenant_id=$1 and purchase_id=$2', billed.purchase.id))
      .toHaveLength(1)

    const poAfterInvCancel = await poB.reload()
    expect(poAfterInvCancel.status).toBe('fully_received')
    expect(poAfterInvCancel.items[0]).toMatchObject({
      billableBaseQuantity: '24.000',
      billableValue: '10.000',
    })

    // Idempotency replay of key1 returns original invoice; changed payload rejected with UOM_SNAPSHOT_INVALID
    expect(await result(poB.bill(claim, key1))).toEqual(billed)
    await result(poB.bill([{ purchaseReceiptItemId: rcptLine.id, baseQuantity: '12' }], key1), 400, 'UOM_SNAPSHOT_INVALID')

    // Retry invoice cancel fails with zero state diff
    const afterInvCancel = await captureState(sql)
    await result(
      updatePurchase(req({ status: 'cancelled', cancellationReason: 'retry-inv' }), ctx(billed.purchase.id)),
      400,
    )
    expect(await captureState(sql)).toEqual(afterInvCancel)

    // Now cancel eligible posted receipt once -> stock 24.000 -> 0.000
    await result(cancelReceipt(req({ cancellationReason: 'eligible-receipt-cancel' }), ctx(receiptId)), 200)
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '0.000' }])
    expect(await sql(
      `select type, quantity, reference_type, reference_id, purchase_receipt_item_id
       from stock_movements where tenant_id=$1 and reference_type='purchase_receipt_cancel' and reference_id=$2`,
      receiptId,
    )).toEqual([{
      type: 'out',
      quantity: '24.000',
      reference_type: 'purchase_receipt_cancel',
      reference_id: receiptId,
      purchase_receipt_item_id: rcptLine.id,
    }])
    expect(await sql(
      `select source, quantity, commercial_value, purchase_receipt_item_id
       from item_cost_history where tenant_id=$1 and reference_id=$2 and source='purchase_cancellation'`,
      receiptId,
    )).toEqual([{
      source: 'purchase_cancellation',
      quantity: '24.000',
      commercial_value: '10.000',
      purchase_receipt_item_id: rcptLine.id,
    }])
    expect((await poB.reload()).status).toBe('confirmed')
    expect(await sql(
      'select received_base_quantity from purchase_order_items where tenant_id=$1 and purchase_order_id=$2',
      poB.id,
    )).toEqual([{ received_base_quantity: '0.000' }])

    const afterReceiptCancel = await captureState(sql)
    await result(cancelReceipt(req({ cancellationReason: 'receipt-retry' }), ctx(receiptId)), 400)
    expect(await captureState(sql)).toEqual(afterReceiptCancel)
  }), 240000)

test('US4 FR-028 AC-4 FR-028 AC-6 FR-028 AC-7 T050 T099 multi-receipt partial billing compensation, poCommandId preservation, fresh-key rebilling, and linked-draft cancel', () =>
  purchasing(async (f) => {
    const { doc, line, w, po, sql } = f
    const o = await po({ ...line, quantity: '10', unitPrice: '6' })

    const { receivedItems: [rcpt1] } = await result(o.accept({ ...o.entry, receivedQuantity: '4' }))
    const keyA = randomUUID()
    const inv1 = await result(o.bill([{ purchaseReceiptItemId: rcpt1.id, baseQuantity: '96' }], keyA))
    expect(inv1.purchase.total).toBe('24.000')

    const { receivedItems: [rcpt2] } = await result(o.accept({ ...o.entry, receivedQuantity: '6' }))
    const keyB = randomUUID()
    const claim2 = [{ purchaseReceiptItemId: rcpt2.id, baseQuantity: '144' }]
    const inv2 = await result(o.bill(claim2, keyB))
    expect(inv2.purchase.total).toBe('36.000')

    expect((await o.reload()).status).toBe('invoice_created')
    expect(await sql('select balance from suppliers where tenant_id=$1 and id=$2', doc.supplierId))
      .toEqual([{ balance: '60.000' }])
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '240.000' }])
    expect(await sql(
      'select total_purchased_qty from item_supplier_costs where tenant_id=$1 and item_id=$2 and supplier_id=$3',
      w.itemId,
      doc.supplierId,
    )).toEqual([{ total_purchased_qty: '240.000' }])

    // Real cancellation of inv2 compensates balance and releases 144 pcs while keeping stock at 240.000
    await result(
      updatePurchase(req({ status: 'cancelled', cancellationReason: 'partial-bill-cancel' }), ctx(inv2.purchase.id)),
      200,
    )
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '240.000' }])
    expect(await sql('select balance from suppliers where tenant_id=$1 and id=$2', doc.supplierId))
      .toEqual([{ balance: '24.000' }])
    expect(await sql(
      'select total_purchased_qty from item_supplier_costs where tenant_id=$1 and item_id=$2 and supplier_id=$3',
      w.itemId,
      doc.supplierId,
    )).toEqual([{ total_purchased_qty: '96.000' }])
    expect(await sql(
      `select type, amount, previous_balance, new_balance, reference_id
       from supplier_balance_audit where tenant_id=$1 and reference_id=$2 and type='cancel'`,
      inv2.purchase.id,
    )).toEqual([{
      type: 'cancel',
      amount: '-36.000',
      previous_balance: '60.000',
      new_balance: '24.000',
      reference_id: inv2.purchase.id,
    }])

    const afterInv2Cancel = await o.reload()
    expect(afterInv2Cancel.status).toBe('fully_received')
    expect(afterInv2Cancel.items[0]).toMatchObject({
      billableBaseQuantity: '144.000',
      billableValue: '36.000',
    })
    expect(await sql('select po_command_id from purchases where tenant_id=$1 and id=$2', inv2.purchase.id))
      .toEqual([{ po_command_id: keyB }])

    // Replay keyB returns original inv2; changed payload rejected with UOM_SNAPSHOT_INVALID
    expect(await result(o.bill(claim2, keyB))).toEqual(inv2)
    await result(o.bill([{ purchaseReceiptItemId: rcpt2.id, baseQuantity: '24' }], keyB), 400, 'UOM_SNAPSHOT_INVALID')

    // Fresh keyC rebills 144 pcs as a new invoice
    const keyC = randomUUID()
    const inv3 = await result(o.bill(claim2, keyC))
    expect(inv3.purchase.id).not.toBe(inv2.purchase.id)
    expect(await sql('select balance from suppliers where tenant_id=$1 and id=$2', doc.supplierId))
      .toEqual([{ balance: '60.000' }])
    expect(await sql(
      'select total_purchased_qty from item_supplier_costs where tenant_id=$1 and item_id=$2 and supplier_id=$3',
      w.itemId,
      doc.supplierId,
    )).toEqual([{ total_purchased_qty: '240.000' }])
    expect((await o.reload()).status).toBe('invoice_created')
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '240.000' }])

    // PO-linked draft cancellation with keyD releases reservation without touching stock or supplier balance
    const poDraftOrder = await po({ ...line, quantity: '1', unitPrice: '6' })
    const { receivedItems: [rcptDraft] } = await result(poDraftOrder.accept({ ...poDraftOrder.entry, receivedQuantity: '1' }))
    const keyD = randomUUID()
    const draft = await result(purchase(v1({
      ...doc,
      purchaseOrderId: poDraftOrder.id,
      items: [{ purchaseReceiptItemId: rcptDraft.id, baseQuantity: '24' }],
    }, keyD)))
    expect(draft.status).toBe('draft')
    expect((await poDraftOrder.reload()).items[0]).toMatchObject({ billableBaseQuantity: '0.000' })

    const balanceBeforeDraftCancel = await sql('select balance from suppliers where tenant_id=$1 and id=$2', doc.supplierId)
    const stockBeforeDraftCancel = await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId)

    await result(
      updatePurchase(req({ status: 'cancelled', cancellationReason: 'cancel-linked-draft' }), ctx(draft.id)),
      200,
    )
    expect((await poDraftOrder.reload()).items[0]).toMatchObject({ billableBaseQuantity: '24.000' })
    expect(await sql('select po_command_id from purchases where tenant_id=$1 and id=$2', draft.id))
      .toEqual([{ po_command_id: keyD }])
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual(stockBeforeDraftCancel)
    expect(await sql('select balance from suppliers where tenant_id=$1 and id=$2', doc.supplierId))
      .toEqual(balanceBeforeDraftCancel)
    expect(await sql(
      "select id from supplier_balance_audit where tenant_id=$1 and reference_id=$2 and type='cancel'",
      draft.id,
    )).toEqual([])
  }), 240000)

test('US4 FR-062 T099 serialized S carton reverses all 12 serials after factor change for direct and receipt sources and rejects sold, wrong-warehouse, and returned serials', () =>
  purchasing(async (f) => {
    const { pg, a, line, po, sql } = f
    const s = await seedReferenceFixture(pg, a, 'S')
    await setStock(pg, a.tenantId, a.warehouseId, s.itemId, '0')

    // Part A: Direct purchase of 1 carton S (12 serials S01..S12), factor change 12 -> 10, cancel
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
      { [s.itemId]: 'S01-S12' },
    )
    const directSerialRows = await sql(
      `select id, serial_number from item_serial_numbers
       where tenant_id=$1 and item_id=$2 and serial_number like 'S%' and serial_number not like 'S-%'
       order by serial_number`,
      s.itemId,
    )
    expect(directSerialRows).toHaveLength(12)
    const directSerialIds = directSerialRows.map(r => String(r.id)).sort()

    await sql(
      'update item_units set conversion_factor=10, version=2 where tenant_id=$1 and id=$2',
      s.cartonMappingId,
    )
    await result(
      updatePurchase(req({ status: 'cancelled', cancellationReason: 'serial-direct-cancel' }), ctx(direct.id)),
      200,
    )
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', s.itemId))
      .toEqual([{ current_stock: '0.000' }])
    expect(await sql(
      `select id, status from item_serial_numbers
       where tenant_id=$1 and item_id=$2 and id = any($3::uuid[])
       order by id`,
      s.itemId,
      directSerialIds,
    )).toEqual(directSerialIds.map(id => ({ id, status: 'returned' })))
    const directCancelSerialMoves = await sql(
      `select serial_number_id, from_status, to_status, reference_type, reference_id, purchase_item_id
       from serial_number_movements
       where tenant_id=$1 and reference_type='purchase_cancellation' and reference_id=$2
       order by serial_number_id`,
      direct.id,
    )
    expect(directCancelSerialMoves).toHaveLength(12)
    expect(directCancelSerialMoves.map(m => String(m.serial_number_id)).sort()).toEqual(directSerialIds)
    for (const move of directCancelSerialMoves) {
      expect(move).toMatchObject({
        from_status: 'available',
        to_status: 'returned',
        reference_type: 'purchase_cancellation',
        reference_id: direct.id,
        purchase_item_id: direct.line.id,
      })
    }
    const seededSerialIds = [...s.serialIds].sort()
    expect(await sql(
      `select id, status from item_serial_numbers
       where tenant_id=$1 and item_id=$2 and id = any($3::uuid[])
       order by id`,
      s.itemId,
      seededSerialIds,
    )).toEqual(seededSerialIds.map(id => ({ id, status: 'available' })))
    expect(await sql(
      `select id from serial_number_movements
       where tenant_id=$1 and reference_type='purchase_cancellation' and serial_number_id = any($2::uuid[])`,
      seededSerialIds,
    )).toEqual([])

    const afterDirectSerialCancel = await captureState(sql)
    await result(
      updatePurchase(req({ status: 'cancelled', cancellationReason: 'serial-direct-retry' }), ctx(direct.id)),
      400,
    )
    expect(await captureState(sql)).toEqual(afterDirectSerialCancel)

    // Part B: Receipt-backed S carton (restore factor 12 @ version 3), then change factor 12 -> 8 @ version 4
    const [secondWarehouse] = await sql(
      `insert into warehouses (tenant_id, branch_id, code, name, is_default)
       values ($1, $2, 'W2', 'Warehouse 2', false) returning id`,
      a.branchId,
    )
    const secondWarehouseId = String(secondWarehouse.id)
    await sql(
      'update item_units set conversion_factor=12, version=3 where tenant_id=$1 and id=$2',
      s.cartonMappingId,
    )
    const poS = await po({
      ...line,
      itemId: s.itemId,
      itemName: 'S',
      itemUnitId: s.cartonMappingId,
      unitVersion: 3,
      quantity: '1',
      unitPrice: '12',
    })
    const receiptSerialNumbers = serialRange('Q', 12)
    const { receiptId, receivedItems: [rcptS] } = await result(
      receive(
        v1({
          updateStock: true,
          items: [{
            itemId: poS.entry.itemId,
            itemUnitId: s.cartonMappingId,
            unitVersion: 3,
            receivedQuantity: '1',
            serialNumbers: receiptSerialNumbers,
          }],
        }),
        ctx(poS.id),
      ),
      200,
    )
    const rcptSerialRows = await sql(
      `select id, serial_number from item_serial_numbers
       where tenant_id=$1 and item_id=$2 and serial_number like 'Q%'
       order by serial_number`,
      s.itemId,
    )
    expect(rcptSerialRows).toHaveLength(12)
    const rcptSerialIds = rcptSerialRows.map(r => String(r.id)).sort()
    const targetSerialId = rcptSerialIds[0]

    // Change S carton factor 12 -> 8 (version 4) after receiving
    await sql(
      'update item_units set conversion_factor=8, version=4 where tenant_id=$1 and id=$2',
      s.cartonMappingId,
    )

    // Refuse 1: serial status = 'sold'
    await sql("update item_serial_numbers set status='sold' where tenant_id=$1 and id=$2", targetSerialId)
    const beforeSoldRefusal = await captureState(sql)
    await result(cancelReceipt(req({ cancellationReason: 'sold-serial' }), ctx(receiptId)), 400, 'UOM_SERIAL_INVALID')
    expect(await captureState(sql)).toEqual(beforeSoldRefusal)

    // Refuse 2: serial moved to another warehouse
    await sql(
      "update item_serial_numbers set status='available', warehouse_id=$3 where tenant_id=$1 and id=$2",
      targetSerialId,
      secondWarehouseId,
    )
    const beforeWarehouseRefusal = await captureState(sql)
    await result(cancelReceipt(req({ cancellationReason: 'wrong-warehouse' }), ctx(receiptId)), 400, 'UOM_SERIAL_INVALID')
    expect(await captureState(sql)).toEqual(beforeWarehouseRefusal)

    // Refuse 3: serial already returned
    await sql(
      "update item_serial_numbers set status='returned', warehouse_id=$3 where tenant_id=$1 and id=$2",
      targetSerialId,
      a.warehouseId,
    )
    const beforeReturnedRefusal = await captureState(sql)
    await result(cancelReceipt(req({ cancellationReason: 'returned-serial' }), ctx(receiptId)), 400, 'UOM_SERIAL_INVALID')
    expect(await captureState(sql)).toEqual(beforeReturnedRefusal)

    // Restore serial to available in original warehouse and cancel receipt cleanly
    await sql(
      "update item_serial_numbers set status='available', warehouse_id=$3 where tenant_id=$1 and id=$2",
      targetSerialId,
      a.warehouseId,
    )
    await result(cancelReceipt(req({ cancellationReason: 'serial-receipt-cancel' }), ctx(receiptId)), 200)

    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', s.itemId))
      .toEqual([{ current_stock: '0.000' }])
    expect(await sql(
      `select id, status from item_serial_numbers
       where tenant_id=$1 and item_id=$2 and id = any($3::uuid[])
       order by id`,
      s.itemId,
      rcptSerialIds,
    )).toEqual(rcptSerialIds.map(id => ({ id, status: 'returned' })))
    const rcptCancelSerialMoves = await sql(
      `select serial_number_id, from_status, to_status, reference_type, reference_id, purchase_receipt_item_id
       from serial_number_movements
       where tenant_id=$1 and reference_type='purchase_receipt_cancel' and reference_id=$2
       order by serial_number_id`,
      receiptId,
    )
    expect(rcptCancelSerialMoves).toHaveLength(12)
    expect(rcptCancelSerialMoves.map(m => String(m.serial_number_id)).sort()).toEqual(rcptSerialIds)
    for (const move of rcptCancelSerialMoves) {
      expect(move).toMatchObject({
        from_status: 'available',
        to_status: 'returned',
        reference_type: 'purchase_receipt_cancel',
        reference_id: receiptId,
        purchase_receipt_item_id: rcptS.id,
      })
    }
    expect(await sql(
      `select id from serial_number_movements
       where tenant_id=$1 and reference_type='purchase_receipt_cancel' and serial_number_id = any($2::uuid[])`,
      directSerialIds,
    )).toEqual([])
    expect((await poS.reload()).status).toBe('confirmed')
    expect(await sql(
      'select received_base_quantity from purchase_order_items where tenant_id=$1 and purchase_order_id=$2',
      poS.id,
    )).toEqual([{ received_base_quantity: '0.000' }])
  }), 240000)

test('US4 FR-029 T099 T106 blocks double reversal while supplier returns are active, allows full reversal after return cancel, and fails closed on tampered stock movements', () =>
  purchasing(async (f) => {
    const { pg, a, w, line, po, sql } = f

    // Part A: Direct serialized S purchase -> return 3 serials -> block original cancel -> cancel return -> cancel original
    const s = await seedReferenceFixture(pg, a, 'S')
    await setStock(pg, a.tenantId, a.warehouseId, s.itemId, '0')
    const directS = await createDirectPurchase(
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
      { [s.itemId]: 'T01-T12' },
    )
    const tSerialRows = await sql(
      `select id from item_serial_numbers
       where tenant_id=$1 and item_id=$2 and serial_number like 'T%'
       order by serial_number`,
      s.itemId,
    )
    const tSerialIds = tSerialRows.map(r => String(r.id))
    expect(tSerialIds).toHaveLength(12)

    const directRet = await result(
      returnPurchase(
        v1({
          returnReason: 'other',
          reason: 'partial-return',
          items: [{
            originalPurchaseItemId: directS.line.id,
            itemUnitId: s.baseMappingId,
            unitVersion: 1,
            quantity: '3',
            serialIds: tSerialIds.slice(0, 3),
          }],
        }),
        ctx(directS.id),
      ),
      201,
    ) as { id: string }
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', s.itemId))
      .toEqual([{ current_stock: '9.000' }])

    const beforeBlockedDirectCancel = await captureState(sql)
    const blockedDirectRes = await result(
      updatePurchase(req({ status: 'cancelled', cancellationReason: 'has-return' }), ctx(directS.id)),
      400,
    )
    expect(blockedDirectRes.error).toBe('Cannot cancel a purchase that has active supplier returns. Cancel the returns first.')
    expect(await captureState(sql)).toEqual(beforeBlockedDirectCancel)

    await result(
      updatePurchase(req({ status: 'cancelled', cancellationReason: 'undo-return' }), ctx(directRet.id)),
      200,
    )
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', s.itemId))
      .toEqual([{ current_stock: '12.000' }])
    expect(await sql(
      `select status, count(*)::int as c from item_serial_numbers
       where tenant_id=$1 and item_id=$2 and id = any($3::uuid[])
       group by status`,
      s.itemId,
      tSerialIds,
    )).toEqual([{ status: 'available', c: 12 }])

    await result(
      updatePurchase(req({ status: 'cancelled', cancellationReason: 'now-cancel-original' }), ctx(directS.id)),
      200,
    )
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', s.itemId))
      .toEqual([{ current_stock: '0.000' }])
    expect(await sql(
      `select status, count(*)::int as c from item_serial_numbers
       where tenant_id=$1 and item_id=$2 and id = any($3::uuid[])
       group by status`,
      s.itemId,
      tSerialIds,
    )).toEqual([{ status: 'returned', c: 12 }])

    // Part B: Receipt-backed PO (W, 24 pcs posted, receipt R) -> non-posting invoice P -> return 3 pcs
    await setStock(pg, a.tenantId, a.warehouseId, w.itemId, '0.000')
    const poB = await po({ ...line, quantity: '1', unitPrice: '6' })
    const { receiptId: receiptBId, receivedItems: [rcptB] } = await result(poB.accept({ ...poB.entry, receivedQuantity: '1' }))
    const billedB = await result(poB.bill([{ purchaseReceiptItemId: rcptB.id, baseQuantity: '24' }]))
    const billedBView = await result(read(req(), ctx(billedB.purchase.id)))
    const billedBLineId = String((billedBView.items[0] as PurchaseLineView).id)

    const rcptRet = await result(
      returnPurchase(
        v1({
          returnReason: 'other',
          reason: 'partial-rcpt-return',
          items: [{
            originalPurchaseItemId: billedBLineId,
            itemUnitId: w.baseMappingId,
            unitVersion: 1,
            quantity: '3',
          }],
        }),
        ctx(billedB.purchase.id),
      ),
      201,
    ) as { id: string }
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '21.000' }])

    // Block cancelling P while return is active
    const beforeBlockP = await captureState(sql)
    const blockP = await result(
      updatePurchase(req({ status: 'cancelled', cancellationReason: 'block-p' }), ctx(billedB.purchase.id)),
      400,
    )
    expect(blockP.error).toBe('Cannot cancel a purchase that has active supplier returns. Cancel the returns first.')
    expect(await captureState(sql)).toEqual(beforeBlockP)

    // Block cancelling R while return (and P) is active
    const beforeBlockR1 = await captureState(sql)
    await result(cancelReceipt(req({ cancellationReason: 'block-r' }), ctx(receiptBId)), 400)
    expect(await captureState(sql)).toEqual(beforeBlockR1)

    // Cancel return -> stock 21 -> 24
    await result(
      updatePurchase(req({ status: 'cancelled', cancellationReason: 'undo-rcpt-return' }), ctx(rcptRet.id)),
      200,
    )
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '24.000' }])

    // Still block cancelling R while P is active
    const beforeBlockR2 = await captureState(sql)
    const blockR2 = await result(cancelReceipt(req({ cancellationReason: 'block-r-invoice' }), ctx(receiptBId)), 400)
    expect(blockR2.error).toBe('Cannot cancel a receipt that has an active purchase invoice. Cancel the invoice first.')
    expect(await captureState(sql)).toEqual(beforeBlockR2)

    // Cancel P -> stock stays 24.000; then cancel R -> stock 0.000
    await result(
      updatePurchase(req({ status: 'cancelled', cancellationReason: 'cancel-p' }), ctx(billedB.purchase.id)),
      200,
    )
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '24.000' }])
    await result(cancelReceipt(req({ cancellationReason: 'cancel-r' }), ctx(receiptBId)), 200)
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '0.000' }])

    // Part C: Tampered/contradictory stock_movements evidence fails closed (400 UOM_SNAPSHOT_INVALID + full rollback)
    // C1: Direct purchase (stock_posted = true) missing its 'in' stock_movements row
    const tamperMissing = await createDirectPurchase(f, { ...line, quantity: '1', unitPrice: '6' })
    await pg.query(
      "delete from stock_movements where tenant_id=$1 and reference_type='purchase' and reference_id=$2 and type='in'",
      [a.tenantId, tamperMissing.id],
    )
    const beforeC1 = await captureState(sql)
    await result(
      updatePurchase(req({ status: 'cancelled', cancellationReason: 'tamper-missing-in' }), ctx(tamperMissing.id)),
      400,
      'UOM_SNAPSHOT_INVALID',
    )
    expect(await captureState(sql)).toEqual(beforeC1)

    // C2: Direct purchase (stock_posted = true) with extra prior 'out' movement on reference_type='purchase'
    const tamperExtraOut = await createDirectPurchase(f, { ...line, quantity: '1', unitPrice: '6' })
    await pg.query(
      `insert into stock_movements (
         tenant_id, warehouse_id, branch_id, item_id, type, quantity,
         reference_type, reference_id, purchase_item_id
       ) values ($1, $2, $3, $4, 'out', '1.000', 'purchase', $5, $6)`,
      [a.tenantId, a.warehouseId, a.branchId, w.itemId, tamperExtraOut.id, tamperExtraOut.line.id],
    )
    const beforeC2 = await captureState(sql)
    await result(
      updatePurchase(req({ status: 'cancelled', cancellationReason: 'tamper-extra-out' }), ctx(tamperExtraOut.id)),
      400,
      'UOM_SNAPSHOT_INVALID',
    )
    expect(await captureState(sql)).toEqual(beforeC2)

    // C3: Posted receipt (stock_posted = true) with stray prior 'out' purchase_receipt_cancel movement
    const poC3 = await po({ ...line, quantity: '1', unitPrice: '6' })
    const { receiptId: rcptC3Id, receivedItems: [rcptC3] } = await result(poC3.accept({ ...poC3.entry, receivedQuantity: '1' }))
    await pg.query(
      `insert into stock_movements (
         tenant_id, warehouse_id, branch_id, item_id, type, quantity,
         reference_type, reference_id, purchase_receipt_item_id
       ) values ($1, $2, $3, $4, 'out', '24.000', 'purchase_receipt_cancel', $5, $6)`,
      [a.tenantId, a.warehouseId, a.branchId, w.itemId, rcptC3Id, rcptC3.id],
    )
    const beforeC3 = await captureState(sql)
    await result(cancelReceipt(req({ cancellationReason: 'tamper-prior-cancel' }), ctx(rcptC3Id)), 400, 'UOM_SNAPSHOT_INVALID')
    expect(await captureState(sql)).toEqual(beforeC3)

    // C4: Unposted receipt (stock_posted = false) with stray 'in' purchase_order_receive movement
    const poC4 = await po({ ...line, quantity: '1', unitPrice: '6' })
    const unpostedC4 = await result(
      receive(v1({ updateStock: false, items: [{ ...poC4.entry, receivedQuantity: '1' }] }), ctx(poC4.id)),
      200,
    )
    const rcptC4ItemId = String(unpostedC4.receivedItems[0].id)
    await pg.query(
      `insert into stock_movements (
         tenant_id, warehouse_id, branch_id, item_id, type, quantity,
         reference_type, reference_id, purchase_receipt_item_id
       ) values ($1, $2, $3, $4, 'in', '24.000', 'purchase_order_receive', $5, $6)`,
      [a.tenantId, a.warehouseId, a.branchId, w.itemId, poC4.id, rcptC4ItemId],
    )
    const beforeC4 = await captureState(sql)
    await result(cancelReceipt(req({ cancellationReason: 'tamper-unposted-in' }), ctx(unpostedC4.receiptId)), 400, 'UOM_SNAPSHOT_INVALID')
    expect(await captureState(sql)).toEqual(beforeC4)

    // C5: Posted receipt with stray uncancelled supplier-return 'out' movement linked to purchase_receipt_item_id
    const poC5 = await po({ ...line, quantity: '1', unitPrice: '6' })
    const { receiptId: rcptC5Id, receivedItems: [rcptC5] } = await result(poC5.accept({ ...poC5.entry, receivedQuantity: '1' }))
    await pg.query(
      `insert into stock_movements (
         tenant_id, warehouse_id, branch_id, item_id, type, quantity,
         reference_type, reference_id, purchase_receipt_item_id
       ) values ($1, $2, $3, $4, 'out', '3.000', 'purchase', $5, $6)`,
      [a.tenantId, a.warehouseId, a.branchId, w.itemId, randomUUID(), rcptC5.id],
    )
    const beforeC5 = await captureState(sql)
    await result(cancelReceipt(req({ cancellationReason: 'tamper-return-out' }), ctx(rcptC5Id)), 400, 'UOM_SNAPSHOT_INVALID')
    expect(await captureState(sql)).toEqual(beforeC5)
  }), 240000)

test('US4 FR-029 AC-6 T099 DELETE /api/purchases/[id] deletes only clean standalone drafts and protects submitted, posted, paid, source-linked, return, and cancelled records', () =>
  purchasing(async (f) => {
    const { pg, a, w, doc, line, po, sql } = f
    await seedGlAccounting(pg, a.tenantId)

    // 1. Clean standalone draft -> DELETE 200 and rows removed
    const cleanDraft = await result(purchase(v1({ ...doc, items: [{ ...line, quantity: '1', unitPrice: '6' }] })))
    expect(cleanDraft.status).toBe('draft')
    const deleteClean = await result(removePurchase(req(), ctx(cleanDraft.id)), 200)
    expect(deleteClean).toEqual({ success: true })
    expect(await sql('select id from purchases where tenant_id=$1 and id=$2', cleanDraft.id)).toEqual([])
    expect(await sql('select id from purchase_items where tenant_id=$1 and purchase_id=$2', cleanDraft.id)).toEqual([])

    // 2. Pending direct purchase -> DELETE 400, rows/stock/cost history intact
    const pendingDirect = await createDirectPurchase(f, { ...line, quantity: '1', unitPrice: '6' })
    const beforePendingDelete = await captureState(sql)
    await result(removePurchase(req(), ctx(pendingDirect.id)), 400)
    expect(await captureState(sql)).toEqual(beforePendingDelete)

    // 3a. Posted-evidence draft inserted directly with stock_posted = true -> DELETE 400
    const postedDraftRes = await pg.query<{ id: string }>(
      `insert into purchases (
         tenant_id, purchase_no, supplier_id, warehouse_id, branch_id,
         subtotal, tax_amount, total, paid_amount, status, is_return
       ) values ($1, $2, $3, $4, $5, '6.000', '0.000', '6.000', '0.000', 'draft', false)
       returning id`,
      [a.tenantId, 'DRP-' + randomUUID().slice(0, 8), a.supplierId, a.warehouseId, a.branchId],
    )
    const postedDraftId = postedDraftRes.rows[0].id
    await pg.query(
      `insert into purchase_items (
         tenant_id, purchase_id, item_id, item_name, quantity, unit_price, total,
         tax, tax_rate, tax_amount, stock_posted
       ) values ($1, $2, $3, 'Fixture W', '1.000', '6.000', '6.000', '0.000', '0.00', '0.000', true)`,
      [a.tenantId, postedDraftId, w.itemId],
    )
    const beforePostedDraftDelete = await captureState(sql)
    await result(removePurchase(req(), ctx(postedDraftId)), 400)
    expect(await captureState(sql)).toEqual(beforePostedDraftDelete)

    // 3b. Draft with stock_posted = false plus a linked stock_movements row -> DELETE 400
    const moveDraftRes = await pg.query<{ id: string }>(
      `insert into purchases (
         tenant_id, purchase_no, supplier_id, warehouse_id, branch_id,
         subtotal, tax_amount, total, paid_amount, status, is_return
       ) values ($1, $2, $3, $4, $5, '6.000', '0.000', '6.000', '0.000', 'draft', false)
       returning id`,
      [a.tenantId, 'DRM-' + randomUUID().slice(0, 8), a.supplierId, a.warehouseId, a.branchId],
    )
    const moveDraftId = moveDraftRes.rows[0].id
    const moveDraftLineRes = await pg.query<{ id: string }>(
      `insert into purchase_items (
         tenant_id, purchase_id, item_id, item_name, quantity, unit_price, total,
         tax, tax_rate, tax_amount, stock_posted
       ) values ($1, $2, $3, 'Fixture W', '1.000', '6.000', '6.000', '0.000', '0.00', '0.000', false)
       returning id`,
      [a.tenantId, moveDraftId, w.itemId],
    )
    await pg.query(
      `insert into stock_movements (
         tenant_id, warehouse_id, branch_id, item_id, type, quantity,
         reference_type, reference_id, purchase_item_id
       ) values ($1, $2, $3, $4, 'in', '24.000', 'purchase', $5, $6)`,
      [a.tenantId, a.warehouseId, a.branchId, w.itemId, moveDraftId, moveDraftLineRes.rows[0].id],
    )
    const beforeMoveDraftDelete = await captureState(sql)
    await result(removePurchase(req(), ctx(moveDraftId)), 400)
    expect(await captureState(sql)).toEqual(beforeMoveDraftDelete)

    // 4a. Pending direct purchase with payment recorded via POST /api/purchases/[id]/payments -> DELETE 400
    const paidPurchase = await createDirectPurchase(f, { ...line, quantity: '1', unitPrice: '6' })
    await result(addPayment(req({ amount: '1.000', paymentMethod: 'cash' }), ctx(paidPurchase.id)), 200)
    const beforePaidDelete = await captureState(sql)
    await result(removePurchase(req(), ctx(paidPurchase.id)), 400)
    expect(await captureState(sql)).toEqual(beforePaidDelete)

    // 4b. Draft with paid_amount = '1.000' -> DELETE 400
    const paidDraftRes = await pg.query<{ id: string }>(
      `insert into purchases (
         tenant_id, purchase_no, supplier_id, warehouse_id, branch_id,
         subtotal, tax_amount, total, paid_amount, status, is_return
       ) values ($1, $2, $3, $4, $5, '6.000', '0.000', '6.000', '1.000', 'draft', false)
       returning id`,
      [a.tenantId, 'DRPD-' + randomUUID().slice(0, 8), a.supplierId, a.warehouseId, a.branchId],
    )
    const paidDraftId = paidDraftRes.rows[0].id
    await pg.query(
      `insert into purchase_items (
         tenant_id, purchase_id, item_id, item_name, quantity, unit_price, total,
         tax, tax_rate, tax_amount, stock_posted
       ) values ($1, $2, $3, 'Fixture W', '1.000', '6.000', '6.000', '0.000', '0.00', '0.000', false)`,
      [a.tenantId, paidDraftId, w.itemId],
    )
    const beforePaidDraftDelete = await captureState(sql)
    await result(removePurchase(req(), ctx(paidDraftId)), 400)
    expect(await captureState(sql)).toEqual(beforePaidDraftDelete)

    // 4c. Draft with paid_amount = '0.000' plus a linked purchase_payments row -> DELETE 400
    const paymentRowDraftRes = await pg.query<{ id: string }>(
      `insert into purchases (
         tenant_id, purchase_no, supplier_id, warehouse_id, branch_id,
         subtotal, tax_amount, total, paid_amount, status, is_return
       ) values ($1, $2, $3, $4, $5, '6.000', '0.000', '6.000', '0.000', 'draft', false)
       returning id`,
      [a.tenantId, 'DRPY-' + randomUUID().slice(0, 8), a.supplierId, a.warehouseId, a.branchId],
    )
    const paymentRowDraftId = paymentRowDraftRes.rows[0].id
    await pg.query(
      `insert into purchase_items (
         tenant_id, purchase_id, item_id, item_name, quantity, unit_price, total,
         tax, tax_rate, tax_amount, stock_posted
       ) values ($1, $2, $3, 'Fixture W', '1.000', '6.000', '6.000', '0.000', '0.00', '0.000', false)`,
      [a.tenantId, paymentRowDraftId, w.itemId],
    )
    await pg.query(
      `insert into purchase_payments (tenant_id, purchase_id, amount, payment_method)
       values ($1, $2, '1.000', 'cash')`,
      [a.tenantId, paymentRowDraftId],
    )
    const beforePaymentRowDraftDelete = await captureState(sql)
    await result(removePurchase(req(), ctx(paymentRowDraftId)), 400)
    expect(await captureState(sql)).toEqual(beforePaymentRowDraftDelete)

    // 5a. PO-linked draft with poCommandId -> DELETE 400
    const poLinkedDraft = await po({ ...line, quantity: '1', unitPrice: '6' })
    const { receivedItems: [rcptDraft] } = await result(poLinkedDraft.accept({ ...poLinkedDraft.entry, receivedQuantity: '1' }))
    const draftKey = randomUUID()
    const linkedDraft = await result(purchase(v1({
      ...doc,
      purchaseOrderId: poLinkedDraft.id,
      items: [{ purchaseReceiptItemId: rcptDraft.id, baseQuantity: '24' }],
    }, draftKey)))
    const beforeLinkedDraftDelete = await captureState(sql)
    await result(removePurchase(req(), ctx(linkedDraft.id)), 400)
    expect(await captureState(sql)).toEqual(beforeLinkedDraftDelete)

    // 5b. PO-linked pending invoice with poCommandId -> DELETE 400
    const poLinkedInv = await po({ ...line, quantity: '1', unitPrice: '6' })
    const { receivedItems: [rcptInv] } = await result(poLinkedInv.accept({ ...poLinkedInv.entry, receivedQuantity: '1' }))
    const invKey = randomUUID()
    const linkedInv = await result(poLinkedInv.bill([{ purchaseReceiptItemId: rcptInv.id, baseQuantity: '24' }], invKey))
    const beforeLinkedInvDelete = await captureState(sql)
    await result(removePurchase(req(), ctx(linkedInv.purchase.id)), 400)
    expect(await captureState(sql)).toEqual(beforeLinkedInvDelete)

    // 5c. Supplier return (is_return = true) -> DELETE 400
    const supplierRet = await result(
      returnPurchase(
        v1({
          returnReason: 'other',
          reason: 'delete-guard',
          items: [{
            originalPurchaseItemId: pendingDirect.line.id,
            itemUnitId: w.baseMappingId,
            unitVersion: 1,
            quantity: '3',
          }],
        }),
        ctx(pendingDirect.id),
      ),
      201,
    ) as { id: string }
    const beforeReturnDelete = await captureState(sql)
    await result(removePurchase(req(), ctx(supplierRet.id)), 400)
    expect(await captureState(sql)).toEqual(beforeReturnDelete)

    // 6. Already cancelled PO-linked invoice: cancel once -> 200, retry PUT -> 400 (no double release), DELETE -> 400 (record survives)
    await result(
      updatePurchase(req({ status: 'cancelled', cancellationReason: 'cancel-for-delete-guard' }), ctx(linkedInv.purchase.id)),
      200,
    )
    const afterLinkedCancel = await captureState(sql)
    await result(
      updatePurchase(req({ status: 'cancelled', cancellationReason: 'retry-after-cancel' }), ctx(linkedInv.purchase.id)),
      400,
    )
    expect(await captureState(sql)).toEqual(afterLinkedCancel)

    await result(removePurchase(req(), ctx(linkedInv.purchase.id)), 400)
    expect(await captureState(sql)).toEqual(afterLinkedCancel)
    expect(await sql(
      'select id, status, po_command_id, cancellation_reason from purchases where tenant_id=$1 and id=$2',
      linkedInv.purchase.id,
    )).toEqual([{
      id: linkedInv.purchase.id,
      status: 'cancelled',
      po_command_id: invKey,
      cancellation_reason: 'cancel-for-delete-guard',
    }])
    expect(await sql('select id from purchase_items where tenant_id=$1 and purchase_id=$2', linkedInv.purchase.id))
      .toHaveLength(1)
    expect(await sql(
      "select id from supplier_balance_audit where tenant_id=$1 and reference_id=$2 and type='cancel'",
      linkedInv.purchase.id,
    )).toHaveLength(1)
  }), 240000)

test('US4 FR-029 T099 T106 regressions: invoice-only return cancel receipt parity, uppercase UUID, legacy receipt guards, unlinked movement, and serial movement integrity', () =>
  purchasing(async (f) => {
    const { pg, a, w, line, po, sql } = f

    // (a) sol #1 + sol #6: invoice-only stock posting (receipt unposted -> invoice updateStock: true).
    // Seed the return row directly (matching return/route.ts:1225 when stockOrigin === 'purchase':
    // non-null purchase_receipt_item_id on purchase_items, NULL on stock_movements) because calling
    // returnPurchase against invA hits pre-existing returns.ts:3280 refusal when the unposted
    // receipt line carries invA's 'in' movement. Then verify return cancel keeps
    // purchase_receipt_item_id NULL, restores stock & supplier balance, invoice cancel zeroes both,
    // and unposted receipt cancel accepts UPPERCASE UUID.
    const poA = await po({ ...line, quantity: '1', unitPrice: '6' })
    const unpostedA = await result(
      receive(v1({ updateStock: false, items: [{ ...poA.entry, receivedQuantity: '1' }] }), ctx(poA.id)),
      200,
    )
    const receiptAId = String(unpostedA.receiptId)
    const rcptAItemId = String(unpostedA.receivedItems[0].id)
    expect(await sql(
      'select stock_posted from purchase_receipt_items where tenant_id=$1 and id=$2',
      rcptAItemId,
    )).toEqual([{ stock_posted: false }])
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '0.000' }])

    const keyA = randomUUID()
    const invA = await result(
      createInvoice(
        v1({
          updateStock: true,
          items: [{ purchaseReceiptItemId: rcptAItemId, baseQuantity: '24' }],
        }, keyA),
        ctx(poA.id),
      ),
      200,
    )
    expect(await sql('select stock_posted from purchase_items where tenant_id=$1 and purchase_id=$2', invA.purchase.id))
      .toEqual([{ stock_posted: true }])
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '24.000' }])

    const invAView = await result(read(req(), ctx(invA.purchase.id)))
    const invALineId = String((invAView.items[0] as PurchaseLineView).id)
    const retARes = await pg.query<{ id: string }>(
      `insert into purchases (
         tenant_id, purchase_no, supplier_id, warehouse_id, branch_id,
         subtotal, tax_amount, total, paid_amount, status,
         is_return, return_against, return_reason, notes, created_by
       ) values ($1, $2, $3, $4, $5, '-0.750', '0.000', '-0.750', '0.000', 'pending', true, $6, 'other', 'invoice-only return', $7)
       returning id`,
      [a.tenantId, 'PR-T7A-' + randomUUID().slice(0, 8), a.supplierId, a.warehouseId, a.branchId, invA.purchase.id, a.userId],
    )
    const retAId = retARes.rows[0].id
    const retALineRes = await pg.query<{ id: string }>(
      `insert into purchase_items (
         tenant_id, purchase_id, item_id, item_name,
         item_unit_id, unit_code, unit_version, conversion_factor, quantity_increment, base_unit_code,
         quantity, base_quantity, unit_price, total, tax, tax_rate, tax_amount,
         stock_posted, original_purchase_item_id, purchase_order_item_id, purchase_receipt_item_id
       ) values (
         $1, $2, $3, 'Fixture W',
         $4, 'pcs', 1, '1.000000000', '1.0000', 'pcs',
         '-3.000', '-3.000', '0.250', '-0.750', '0.000', '0.00', '0.000',
         true, $5, $6, $7
       ) returning id`,
      [a.tenantId, retAId, w.itemId, w.baseMappingId, invALineId, poA.entry.itemId, rcptAItemId],
    )
    const retALineId = retALineRes.rows[0].id
    await pg.query(
      `insert into stock_movements (
         tenant_id, warehouse_id, branch_id, item_id, type, quantity,
         reference_type, reference_id, purchase_item_id, purchase_receipt_item_id,
         notes, created_by
       ) values ($1, $2, $3, $4, 'out', '3.000', 'purchase', $5, $6, null, 'invoice-only return', $7)`,
      [a.tenantId, a.warehouseId, a.branchId, w.itemId, retAId, retALineId, a.userId],
    )
    await pg.query(
      `update warehouse_stock set current_stock = '21.000'
       where tenant_id = $1 and warehouse_id = $2 and item_id = $3`,
      [a.tenantId, a.warehouseId, w.itemId],
    )
    await pg.query(
      `update suppliers set balance = '5.250'
       where tenant_id = $1 and id = $2`,
      [a.tenantId, a.supplierId],
    )
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '21.000' }])
    expect(await sql(
      `select type, quantity, purchase_receipt_item_id
       from stock_movements
       where tenant_id=$1 and reference_type='purchase' and reference_id=$2`,
      retAId,
    )).toEqual([{
      type: 'out',
      quantity: '3.000',
      purchase_receipt_item_id: null,
    }])

    await result(
      updatePurchase(req({ status: 'cancelled', cancellationReason: 'undo-invoice-only-return' }), ctx(retAId)),
      200,
    )
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '24.000' }])
    expect(await sql('select balance from suppliers where tenant_id=$1 and id=$2', a.supplierId))
      .toEqual([{ balance: '6.000' }])
    expect(await sql(
      `select type, quantity, purchase_receipt_item_id
       from stock_movements
       where tenant_id=$1 and reference_type='purchase_return_cancel' and reference_id=$2`,
      retAId,
    )).toEqual([{
      type: 'in',
      quantity: '3.000',
      purchase_receipt_item_id: null,
    }])

    await result(
      updatePurchase(req({ status: 'cancelled', cancellationReason: 'cancel-invoice-only' }), ctx(invA.purchase.id)),
      200,
    )
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '0.000' }])
    expect(await sql('select balance from suppliers where tenant_id=$1 and id=$2', a.supplierId))
      .toEqual([{ balance: '0.000' }])

    await result(
      cancelReceipt(req({ cancellationReason: 'uppercase-uuid-cancel' }), ctx(receiptAId.toUpperCase())),
      200,
    )
    expect((await poA.reload()).status).toBe('confirmed')
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '0.000' }])

    // (b) sol #2: pure legacy confirmed PO receipt guards
    const legacyPoRes = await pg.query<{ id: string }>(
      `insert into purchase_orders (
         tenant_id, order_no, supplier_id, warehouse_id, branch_id,
         subtotal, tax_amount, total, status
       ) values ($1, $2, $3, $4, $5, '20.000', '0.000', '20.000', 'confirmed')
       returning id`,
      [a.tenantId, 'LPO-' + randomUUID().slice(0, 8), a.supplierId, a.warehouseId, a.branchId],
    )
    const legacyPoId = legacyPoRes.rows[0].id
    const legacyLineRes = await pg.query<{ id: string }>(
      `insert into purchase_order_items (
         tenant_id, purchase_order_id, item_id, item_name,
         quantity, received_quantity, received_base_quantity,
         unit_price, total
       ) values ($1, $2, $3, 'Fixture W', '2.000', '0.000', '0.000', '10.000', '20.000')
       returning id`,
      [a.tenantId, legacyPoId, w.itemId],
    )
    const legacyLineId = legacyLineRes.rows[0].id

    await setStock(pg, a.tenantId, a.warehouseId, w.itemId, '15.000')
    const legacyUnposted = await result(
      receive(req({ updateStock: false, items: [{ itemId: legacyLineId, receivedQuantity: 1 }] }), ctx(legacyPoId)),
      200,
    )
    await result(cancelReceipt(req({ cancellationReason: 'legacy-unposted-cancel' }), ctx(legacyUnposted.receiptId)), 200)
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '15.000' }])
    expect(await sql(
      "select id from stock_movements where tenant_id=$1 and reference_type='purchase_receipt_cancel' and reference_id=$2",
      legacyUnposted.receiptId,
    )).toEqual([])

    const legacyPosted = await result(
      receive(req({ updateStock: true, items: [{ itemId: legacyLineId, receivedQuantity: 1 }] }), ctx(legacyPoId)),
      200,
    )
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '16.000' }])
    await pg.query(
      `insert into purchases (
         tenant_id, purchase_no, purchase_order_id, supplier_id, warehouse_id, branch_id,
         subtotal, tax_amount, total, paid_amount, status, is_return
       ) values ($1, $2, $3, $4, $5, $6, '10.000', '0.000', '10.000', '0.000', 'pending', false)`,
      [a.tenantId, 'LPI-' + randomUUID().slice(0, 8), legacyPoId, a.supplierId, a.warehouseId, a.branchId],
    )
    const beforeLegacyInvoiceBlock = await captureState(sql)
    await result(cancelReceipt(req({ cancellationReason: 'legacy-active-invoice' }), ctx(legacyPosted.receiptId)), 400)
    expect(await captureState(sql)).toEqual(beforeLegacyInvoiceBlock)

    // Second pure legacy confirmed PO: mixed updateStock true + false (no active invoice) -> both rejected with UOM_SNAPSHOT_INVALID
    const legacyPo2Res = await pg.query<{ id: string }>(
      `insert into purchase_orders (
         tenant_id, order_no, supplier_id, warehouse_id, branch_id,
         subtotal, tax_amount, total, status
       ) values ($1, $2, $3, $4, $5, '20.000', '0.000', '20.000', 'confirmed')
       returning id`,
      [a.tenantId, 'LPO2-' + randomUUID().slice(0, 8), a.supplierId, a.warehouseId, a.branchId],
    )
    const legacyPo2Id = legacyPo2Res.rows[0].id
    const legacyLine2Res = await pg.query<{ id: string }>(
      `insert into purchase_order_items (
         tenant_id, purchase_order_id, item_id, item_name,
         quantity, received_quantity, received_base_quantity,
         unit_price, total
       ) values ($1, $2, $3, 'Fixture W', '2.000', '0.000', '0.000', '10.000', '20.000')
       returning id`,
      [a.tenantId, legacyPo2Id, w.itemId],
    )
    const legacyLine2Id = legacyLine2Res.rows[0].id
    const legacyMixedPosted = await result(
      receive(req({ updateStock: true, items: [{ itemId: legacyLine2Id, receivedQuantity: 1 }] }), ctx(legacyPo2Id)),
      200,
    )
    const legacyMixedUnposted = await result(
      receive(req({ updateStock: false, items: [{ itemId: legacyLine2Id, receivedQuantity: 1 }] }), ctx(legacyPo2Id)),
      200,
    )
    const beforeLegacyMixed = await captureState(sql)
    await result(
      cancelReceipt(req({ cancellationReason: 'legacy-mixed-posted' }), ctx(legacyMixedPosted.receiptId)),
      400,
      'UOM_SNAPSHOT_INVALID',
    )
    expect(await captureState(sql)).toEqual(beforeLegacyMixed)
    await result(
      cancelReceipt(req({ cancellationReason: 'legacy-mixed-unposted' }), ctx(legacyMixedUnposted.receiptId)),
      400,
      'UOM_SNAPSHOT_INVALID',
    )
    expect(await captureState(sql)).toEqual(beforeLegacyMixed)

    // (c) sol #4 + sol #5: unlinked movement and serial movement integrity
    // c1: Structured posted receipt with stray unlinked purchase_order_receive movement (purchase_receipt_item_id IS NULL)
    const poC1 = await po({ ...line, quantity: '1', unitPrice: '6' })
    const { receiptId: rcptC1Id } = await result(poC1.accept({ ...poC1.entry, receivedQuantity: '1' }))
    await pg.query(
      `insert into stock_movements (
         tenant_id, warehouse_id, branch_id, item_id, type, quantity,
         reference_type, reference_id, purchase_receipt_item_id
       ) values ($1, $2, $3, $4, 'in', '1.000', 'purchase_order_receive', $5, null)`,
      [a.tenantId, a.warehouseId, a.branchId, w.itemId, poC1.id],
    )
    const beforeC1 = await captureState(sql)
    await result(cancelReceipt(req({ cancellationReason: 'unlinked-receive-move' }), ctx(rcptC1Id)), 400, 'UOM_SNAPSHOT_INVALID')
    expect(await captureState(sql)).toEqual(beforeC1)

    // c2: Direct serialized S purchase with duplicate serial_number_movements posting row
    const s = await seedReferenceFixture(pg, a, 'S')
    await setStock(pg, a.tenantId, a.warehouseId, s.itemId, '0')
    const directDup = await createDirectPurchase(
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
      { [s.itemId]: 'U01-U12' },
    )
    const uSerialRows = await sql(
      `select id from item_serial_numbers
       where tenant_id=$1 and item_id=$2 and serial_number like 'U%'
       order by serial_number`,
      s.itemId,
    )
    expect(uSerialRows).toHaveLength(12)
    await pg.query(
      `insert into serial_number_movements (
         tenant_id, serial_number_id, from_status, to_status, to_warehouse_id,
         reference_type, reference_id, purchase_item_id
       ) values ($1, $2, null, 'available', $3, 'purchase', $4, $5)`,
      [a.tenantId, String(uSerialRows[0].id), a.warehouseId, directDup.id, directDup.line.id],
    )
    const beforeC2 = await captureState(sql)
    await result(
      updatePurchase(req({ status: 'cancelled', cancellationReason: 'duplicate-serial-posting' }), ctx(directDup.id)),
      400,
      'UOM_SERIAL_INVALID',
    )
    expect(await captureState(sql)).toEqual(beforeC2)

    // c3: Fresh direct serialized S purchase with posting movement to_warehouse_id tampered to second warehouse
    const [wh2] = await sql(
      `insert into warehouses (tenant_id, branch_id, code, name, is_default)
       values ($1, $2, 'WH2', 'Second Warehouse', false) returning id`,
      a.branchId,
    )
    const wh2Id = String(wh2.id)
    const directWhMismatch = await createDirectPurchase(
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
      { [s.itemId]: 'V01-V12' },
    )
    const vSerialRows = await sql(
      `select id from item_serial_numbers
       where tenant_id=$1 and item_id=$2 and serial_number like 'V%'
       order by serial_number`,
      s.itemId,
    )
    expect(vSerialRows).toHaveLength(12)
    const vTargetSerialId = String(vSerialRows[0].id)
    await pg.query(
      `delete from serial_number_movements
       where tenant_id=$1 and reference_type='purchase' and reference_id=$2 and serial_number_id=$3`,
      [a.tenantId, directWhMismatch.id, vTargetSerialId],
    )
    await pg.query(
      `insert into serial_number_movements (
         tenant_id, serial_number_id, from_status, to_status, to_warehouse_id,
         reference_type, reference_id, purchase_item_id
       ) values ($1, $2, null, 'available', $3, 'purchase', $4, $5)`,
      [a.tenantId, vTargetSerialId, wh2Id, directWhMismatch.id, directWhMismatch.line.id],
    )
    const beforeC3 = await captureState(sql)
    await result(
      updatePurchase(req({ status: 'cancelled', cancellationReason: 'wrong-movement-warehouse' }), ctx(directWhMismatch.id)),
      400,
      'UOM_SERIAL_INVALID',
    )
    expect(await captureState(sql)).toEqual(beforeC3)

    // c4: Unposted receipt (updateStock: false) on fresh S PO with stray purchase_order_receive serial movement
    const poC4 = await po({
      ...line,
      itemId: s.itemId,
      itemName: 'S',
      itemUnitId: s.cartonMappingId,
      unitVersion: 1,
      quantity: '1',
      unitPrice: '12',
    })
    const unpostedSC4 = await result(
      receive(
        v1({
          updateStock: false,
          items: [{
            itemId: poC4.entry.itemId,
            itemUnitId: s.cartonMappingId,
            unitVersion: 1,
            receivedQuantity: '1',
          }],
        }),
        ctx(poC4.id),
      ),
      200,
    )
    const rcptSC4ItemId = String(unpostedSC4.receivedItems[0].id)
    await pg.query(
      `insert into serial_number_movements (
         tenant_id, serial_number_id, from_status, to_status, to_warehouse_id,
         reference_type, reference_id, purchase_receipt_item_id
       ) values ($1, $2, null, 'available', $3, 'purchase_order_receive', $4, $5)`,
      [a.tenantId, s.serialIds[0], a.warehouseId, poC4.id, rcptSC4ItemId],
    )
    const beforeC4 = await captureState(sql)
    await result(
      cancelReceipt(req({ cancellationReason: 'stray-unposted-serial-move' }), ctx(unpostedSC4.receiptId)),
      400,
      'UOM_SERIAL_INVALID',
    )
    expect(await captureState(sql)).toEqual(beforeC4)
  }), 240000)

test('PRRT_kwDOWEI51s7IpIVe serial reversal follows historical posting evidence across live trackSerialNumbers toggles', () =>
  purchasing(async (f) => {
    const { pg, a, w, line, po, sql } = f

    // Part A: false -> true (non-serialized purchase and receipt posted with 0 serials, then W toggled to track serials)
    const directW = await createDirectPurchase(f, { ...line, quantity: '1', unitPrice: '6' })
    const poW = await po({ ...line, quantity: '1', unitPrice: '6' })
    const { receiptId: receiptWId } = await result(poW.accept({ ...poW.entry, receivedQuantity: '1' }))
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '48.000' }])

    await pg.query(
      'update items set track_serial_numbers=true, requires_whole_quantity=true where tenant_id=$1 and id=$2',
      [a.tenantId, w.itemId],
    )

    await result(
      updatePurchase(req({ status: 'cancelled', cancellationReason: 'codex-p2-direct' }), ctx(directW.id)),
      200,
    )
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '24.000' }])
    expect(await sql(
      `select id from serial_number_movements
       where tenant_id=$1 and reference_type='purchase_cancellation' and reference_id=$2`,
      directW.id,
    )).toEqual([])

    await result(
      cancelReceipt(req({ cancellationReason: 'codex-p2-receipt' }), ctx(receiptWId)),
      200,
    )
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '0.000' }])
    expect((await poW.reload()).status).toBe('confirmed')
    expect(await sql(
      `select id from serial_number_movements
       where tenant_id=$1 and reference_type='purchase_receipt_cancel' and reference_id=$2`,
      receiptWId,
    )).toEqual([])

    // Part B: true -> false + partial evidence guard (serialized S purchase posted with 12 serials, then S toggled off)
    const s = await seedReferenceFixture(pg, a, 'S')
    await setStock(pg, a.tenantId, a.warehouseId, s.itemId, '0')
    const directS = await createDirectPurchase(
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
      { [s.itemId]: 'W01-W12' },
    )
    const wSerialRows = await sql(
      `select id, serial_number from item_serial_numbers
       where tenant_id=$1 and item_id=$2 and serial_number like 'W%'
       order by serial_number`,
      s.itemId,
    )
    const wSerialIds = wSerialRows.map(r => String(r.id))
    expect(wSerialIds).toHaveLength(12)
    const sortedWSerialIds = [...wSerialIds].sort()

    await pg.query(
      'update items set track_serial_numbers=false where tenant_id=$1 and id=$2',
      [a.tenantId, s.itemId],
    )

    const deletedMoveRes = await pg.query<{
      id: string
      tenant_id: string
      serial_number_id: string
      from_status: string | null
      to_status: string
      from_warehouse_id: string | null
      to_warehouse_id: string | null
      reference_type: string | null
      reference_id: string | null
      purchase_item_id: string | null
      purchase_receipt_item_id: string | null
      changed_by: string | null
      notes: string | null
    }>(
      `delete from serial_number_movements
       where tenant_id=$1 and reference_type='purchase' and reference_id=$2
         and purchase_item_id=$3 and serial_number_id=$4
       returning id, tenant_id, serial_number_id, from_status, to_status,
         from_warehouse_id, to_warehouse_id, reference_type, reference_id,
         purchase_item_id, purchase_receipt_item_id, changed_by, notes`,
      [a.tenantId, directS.id, directS.line.id, wSerialIds[0]],
    )
    expect(deletedMoveRes.rows).toHaveLength(1)
    const deletedMove = deletedMoveRes.rows[0]

    const beforePartialGuard = await captureState(sql)
    await result(
      updatePurchase(req({ status: 'cancelled', cancellationReason: 'codex-p2-partial-evidence' }), ctx(directS.id)),
      400,
      'UOM_SERIAL_INVALID',
    )
    expect(await captureState(sql)).toEqual(beforePartialGuard)

    await pg.query(
      `insert into serial_number_movements (
         id, tenant_id, serial_number_id, from_status, to_status,
         from_warehouse_id, to_warehouse_id, reference_type, reference_id,
         purchase_item_id, purchase_receipt_item_id, changed_by, notes
       ) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [
        deletedMove.id,
        deletedMove.tenant_id,
        deletedMove.serial_number_id,
        deletedMove.from_status,
        deletedMove.to_status,
        deletedMove.from_warehouse_id,
        deletedMove.to_warehouse_id,
        deletedMove.reference_type,
        deletedMove.reference_id,
        deletedMove.purchase_item_id,
        deletedMove.purchase_receipt_item_id,
        deletedMove.changed_by,
        deletedMove.notes,
      ],
    )

    await result(
      updatePurchase(req({ status: 'cancelled', cancellationReason: 'codex-p2-serial-toggle-off' }), ctx(directS.id)),
      200,
    )
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', s.itemId))
      .toEqual([{ current_stock: '0.000' }])
    expect(await sql(
      `select id, status from item_serial_numbers
       where tenant_id=$1 and item_id=$2 and id = any($3::uuid[])
       order by id`,
      s.itemId,
      sortedWSerialIds,
    )).toEqual(sortedWSerialIds.map(id => ({ id, status: 'returned' })))
    const cancelMoves = await sql(
      `select serial_number_id, from_status, to_status, reference_type, reference_id, purchase_item_id
       from serial_number_movements
       where tenant_id=$1 and reference_type='purchase_cancellation' and reference_id=$2
       order by serial_number_id`,
      directS.id,
    )
    expect(cancelMoves).toHaveLength(12)
    expect(cancelMoves.map(m => String(m.serial_number_id)).sort()).toEqual(sortedWSerialIds)
    for (const move of cancelMoves) {
      expect(move).toMatchObject({
        from_status: 'available',
        to_status: 'returned',
        reference_type: 'purchase_cancellation',
        reference_id: directS.id,
        purchase_item_id: directS.line.id,
      })
    }
    const seededSerialIds = [...s.serialIds].sort()
    expect(await sql(
      `select id, status from item_serial_numbers
       where tenant_id=$1 and item_id=$2 and id = any($3::uuid[])
       order by id`,
      s.itemId,
      seededSerialIds,
    )).toEqual(seededSerialIds.map(id => ({ id, status: 'available' })))
  }), 240000)
