import { parents, purchaseBody, uomErrorResponse, purchaseTransaction } from '@/lib/uom/purchase'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { guard, processOrder } from '@/lib/uom/purchase-invoice'
import { NextRequest, NextResponse } from 'next/server'
import { nextDailyCounterNumber } from '@/lib/db/document-number'
import { requirePermission } from '@/lib/auth/roles'
import { purchaseOrders, purchaseOrderItems, purchases, purchaseItems, suppliers, warehouseStock, stockMovements, items as itemsTable } from '@/lib/db/schema'
import { eq, and, sql, inArray, asc } from 'drizzle-orm'
import { addMoney, compareMoney, mulDivMoney, mulMoney, toDbAmount } from '@/lib/money'
import { moneyNumber, moneyText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { toTaxBreakdownJson } from '@/lib/utils/tax-template'
import { recalculateDocumentTax } from '@/lib/utils/tax-recalculate'
import { requireQuota } from '@/lib/db/storage-quota'
import { authWithCompany } from '@/lib/auth'
import { postPurchaseToGL } from '@/lib/accounting/auto-post'
import { glRefusal, logGLRefusal } from '@/lib/accounting/gl-refusal'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { createPurchaseInvoiceSchema } from '@/lib/validation/schemas/purchases'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { branchOfWarehouse, assertStampsAgree } from '@/lib/branches/writers'
import { purchaseInsert, stockMovementInsert } from '@/lib/branches/inserts'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { assertRowFoundInScope, requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import { findServiceItems, serviceItemResponse } from '@/lib/items/item-kind'
import { catalogueItemNames, catalogueNameOf, unknownItemIds } from '@/lib/purchases/line-names'

// POST create invoice from purchase order
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  // The company of the request, for the log of a refused posting (R36): the
  // refusal is logged outside the transaction, where the session is gone.
  let requestTenantId: string | undefined
  try {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

  const parsed = await validateBody(request, createPurchaseInvoiceSchema, purchaseBody)
  if (!parsed.success) return parsed.response
  const { supplierInvoiceNo, supplierBillDate, paymentTerm, notes, costCenterId, updateStock, receivedQuantities } = parsed.data

  const preSession = await authWithCompany()
  if (!preSession) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  requestTenantId = preSession.user.tenantId

  const quotaError = await requireQuota(preSession.user.tenantId, 'essential')
  if (quotaError) return quotaError

  const result = await purchaseTransaction(async (session, tx, client, afterCommit) => {
    const permError = requirePermission(session, 'managePurchases')
    if (permError) return { error: permError }

    const command = await guard(tx, client, session, id, request, parsed.data)
    // Get purchase order with lock to prevent double invoicing (explicit
    // tenant predicate, WSR-012)
    const [order] = await tx
      .select()
      .from(purchaseOrders)
      .where(and(
        eq(purchaseOrders.id, id),
        eq(purchaseOrders.tenantId, session.user.tenantId)
      ))
      .for('update')

    // Station 1.9b, B27: fail when RLS hides the purchase order.
    assertRowFoundInScope(scopeOf(session), order)
    const handled = await processOrder(tx, client, session, order, parsed.data, command)
    if (handled) return handled

    // Station 1.8: this invoice belongs to the order it comes from. The
    // invoice and its movements use the stock location of the order, and that
    // stock location has to sit on the branch the order was stamped with.
    let invoiceBranchId: string | null = order.branchId
    try {
      const warehouseBranchId = await branchOfWarehouse(
        tx,
        session.user.tenantId,
        order.warehouseId
      )
      assertStampsAgree(
        order.branchId,
        warehouseBranchId,
        'The stock location of this order is on another branch than the order itself.'
      )
      invoiceBranchId = order.branchId
    } catch (error) {
      const conflict = hierarchyErrorResponse(error)
      if (conflict) return { error: conflict }
      throw error
    }

    // Allow invoice creation from confirmed, partially_received, or fully_received statuses
    const allowedForInvoice = ['confirmed', 'partially_received', 'fully_received']
    if (!allowedForInvoice.includes(order.status)) {
      return { error: NextResponse.json({
        error: `Only confirmed or received orders can be converted to invoices. Current status: ${order.status}`
      }, { status: 400 }) }
    }

    // Issue #43: Check if non-cancelled invoice already exists for this PO
    const [existingInvoice] = await tx
      .select({ id: purchases.id, purchaseNo: purchases.purchaseNo, status: purchases.status })
      .from(purchases)
      .where(and(
        eq(purchases.tenantId, session.user.tenantId), eq(purchases.branchId, order.branchId),
        eq(purchases.purchaseOrderId, id),
        sql`${purchases.status} != 'cancelled'`
      ))

    if (existingInvoice) {
      return { error: NextResponse.json({
        error: `Invoice ${existingInvoice.purchaseNo} already exists for this purchase order`,
        existingInvoiceId: existingInvoice.id
      }, { status: 400 }) }
    }

    // Check if stock was already updated during receiving (prevent double stock update)
    if (updateStock) {
      const [existingStockMovement] = await tx
        .select({ id: stockMovements.id })
        .from(stockMovements)
        .where(and(
          eq(stockMovements.tenantId, session.user.tenantId), eq(stockMovements.branchId, order.branchId),
          eq(stockMovements.referenceType, 'purchase_order_receive'),
          eq(stockMovements.referenceId, id)
        ))
        .limit(1)

      if (existingStockMovement) {
        return { error: NextResponse.json({
          error: 'Stock was already updated during receiving. Cannot update stock again during invoice creation.',
          code: 'STOCK_ALREADY_UPDATED'
        }, { status: 400 }) }
      }
    }

    // Get PO items
    const orderItems = await tx
      .select()
      .from(purchaseOrderItems)
      .where(and(eq(purchaseOrderItems.tenantId, session.user.tenantId), eq(purchaseOrderItems.purchaseOrderId, id)))

    if (orderItems.length === 0) {
      return { error: NextResponse.json({ error: 'Purchase order has no items' }, { status: 400 }) }
    }

    // Salon 4.2: services carry no stock.
    const linkedItemIds = orderItems.map(item => item.itemId).filter((value): value is string => Boolean(value))
    const serviceItems = await findServiceItems(tx, session.user.tenantId, linkedItemIds)
    if (serviceItems.length > 0) {
      return { error: NextResponse.json(serviceItemResponse(
        `Cannot invoice a service into a stock location: ${serviceItems.map(item => item.name).join(', ')}.`
      ), { status: 400 }) }
    }

    // R33: a linked invoice line carries the catalogue name, not the name the order line stored.
    const itemNames = await catalogueItemNames(tx, session.user.tenantId, linkedItemIds)

    // Issue #37: Validate received quantities before processing
    if (receivedQuantities) {
      for (const item of orderItems) {
        const receivedQty = receivedQuantities[item.id] !== undefined
          ? parseFloat(receivedQuantities[item.id])
          : 0
        if (receivedQty < 0) {
          return { error: NextResponse.json({ error: `Received quantity cannot be negative for ${item.itemName}` }, { status: 400 }) }
        }
        const orderedQty = parseFloat(item.quantity)
        const previouslyReceived = parseFloat(item.receivedQuantity || '0')
        const maxReceivable = orderedQty - previouslyReceived
        if (receivedQty > maxReceivable) {
          return { error: NextResponse.json({ error: `Received quantity (${receivedQty}) exceeds remaining receivable quantity (${maxReceivable}) for ${item.itemName}` }, { status: 400 }) }
        }
      }
    }

    // The currency of the tenant decides the decimals of every amount below.
    const currency = await getTenantCurrency(tx, session.user.tenantId)

    // Calculate totals, optionally using received quantities
    let subtotal = '0'
    let taxAmount = '0'
    const invoiceItems = orderItems.map(item => {
      // A received quantity is a quantity, not money.
      const receivedQty = receivedQuantities?.[item.id] !== undefined
        ? parseFloat(receivedQuantities[item.id])
        : parseFloat(item.receivedQuantity || '0')

      const unitPrice = item.unitPrice
      const orderedQty = parseFloat(item.quantity)
      // The tax of the received part is a share of the flat tax of the line, rounded once.
      const itemTax = orderedQty > 0
        ? mulDivMoney(item.tax, receivedQty, orderedQty, currency)
        : '0'
      const lineSubtotal = mulMoney(unitPrice, receivedQty, currency)
      const itemTotal = addMoney(lineSubtotal, itemTax, currency)

      subtotal = addMoney(subtotal, lineSubtotal, currency)
      taxAmount = addMoney(taxAmount, itemTax, currency)

      return {
        tenantId: session.user.tenantId,
        itemId: item.itemId,
        itemName: item.itemId ? catalogueNameOf(itemNames, item.itemId) ?? item.itemName : item.itemName,
        quantity: receivedQty.toString(), // A quantity is not money
        unitPrice: toDbAmount(unitPrice, currency, { integerDigits: 11 }),
        tax: toDbAmount(itemTax, currency, { integerDigits: 11 }),
        total: toDbAmount(itemTotal, currency, { integerDigits: 11 }),
        purchaseOrderItemId: item.id,
      }
    }).filter(item => parseFloat(item.quantity) > 0)

    // An invoiced line whose item is not an item of the tenant is refused
    // before any write. Lines that receive nothing are not invoiced, so they
    // do not block the rest.
    const invoicedItemIds = invoiceItems
      .map((item) => item.itemId)
      .filter((value): value is string => Boolean(value))
    if (unknownItemIds(invoicedItemIds, itemNames).length > 0) {
      return { error: NextResponse.json({ error: 'Item not found' }, { status: 400 }) }
    }

    if (invoiceItems.length === 0) {
      return { error: NextResponse.json({ error: 'No items to receive (all quantities are 0)' }, { status: 400 }) }
    }

    let total = addMoney(subtotal, taxAmount, currency)

    // Dual mode: try template-based tax recalculation
    const lineItems = invoiceItems.map(item => ({
      itemId: item.itemId,
      lineTotal: mulMoney(item.unitPrice, item.quantity, currency),
    }))
    const taxResult = await recalculateDocumentTax(tx, session.user.tenantId, lineItems, { type: 'purchase' })
    let invoiceTaxBreakdown: typeof taxResult.taxBreakdown | null = null

    if (taxResult.taxBreakdown && taxResult.taxBreakdown.length > 0) {
      // Template configured — override with computed values
      subtotal = moneyText(taxResult.subtotal, currency)
      taxAmount = moneyText(taxResult.totalTax, currency)
      total = moneyText(taxResult.total, currency)
      invoiceTaxBreakdown = taxResult.taxBreakdown
    }

    // Lock the actor and supplier parents before the daily counter, matching
    // POST /api/purchases/[id]/return and processOrder (no 40P01 deadlock).
    await parents(tx, session.user.tenantId, session.user.id, order.supplierId)

    // Generate purchase number from daily counter, right before the insert
    const purchaseNo = await nextDailyCounterNumber(tx, session.user.tenantId, 'PI', new Date())

    // Phase 1 - lock the catalogue items and their warehouse stock rows
    // (LOCK_ORDER 11a items, 11c warehouse_stock) before any INSERT fires
    // track_storage / tenant_usage (12).
    const stockWarehouseId = updateStock ? order.warehouseId : null
    const stockItemIds = stockWarehouseId
      ? Array.from(new Set(
          invoiceItems
            .map((item) => item.itemId)
            .filter((value): value is string => Boolean(value)),
        )).sort()
      : []
    const stockByItem = new Map<string, typeof warehouseStock.$inferSelect>()
    if (stockWarehouseId && stockItemIds.length > 0) {
      await tx
        .select({ id: itemsTable.id })
        .from(itemsTable)
        .where(and(eq(itemsTable.tenantId, session.user.tenantId), inArray(itemsTable.id, stockItemIds)))
        .orderBy(asc(itemsTable.id))
        .for('update')
      const lockedStocks = await tx
        .select()
        .from(warehouseStock)
        .where(and(
          eq(warehouseStock.tenantId, session.user.tenantId),
          eq(warehouseStock.warehouseId, stockWarehouseId),
          inArray(warehouseStock.itemId, stockItemIds),
        ))
        .orderBy(asc(warehouseStock.itemId))
        .for('update')
      for (const row of lockedStocks) stockByItem.set(row.itemId, row)
    }

    // Create purchase invoice
    // Station 1.9, K6: the invoice lands in the branch of the order it comes
    // from, so that branch has to be inside the scope of the person. The
    // movements of the invoice carry the same branch.
    requireBranchAccess(scopeOf(session), invoiceBranchId)

    const [newPurchase] = await tx.insert(purchases).values(purchaseInsert({
      tenantId: session.user.tenantId,
      purchaseNo,
      purchaseOrderId: id,
      supplierId: order.supplierId,
      warehouseId: order.warehouseId,
      // Station 1.8: the invoice inherits the branch of the order it comes
      // from.
      branchId: invoiceBranchId,
      supplierInvoiceNo: supplierInvoiceNo || null,
      supplierBillDate: supplierBillDate || null,
      paymentTerm: paymentTerm || 'credit',
      subtotal: toDbAmount(subtotal, currency, { integerDigits: 11 }),
      taxAmount: toDbAmount(taxAmount, currency, { integerDigits: 11 }),
      taxBreakdown: toTaxBreakdownJson(invoiceTaxBreakdown),
      total: toDbAmount(total, currency, { integerDigits: 11 }),
      paidAmount: toDbAmount(0, currency, { integerDigits: 11 }),
      status: 'pending',
      costCenterId: costCenterId || null,
      notes: notes || null,
      createdBy: session.user.id,
    })).returning()

    // Add invoice items
    const purchaseItemsData = invoiceItems.map(item => ({
      ...item,
      purchaseId: newPurchase.id,
    }))
    await tx.insert(purchaseItems).values(purchaseItemsData)

    // Update supplier balance
    if (compareMoney(total, '0', currency) > 0) {
      await tx.update(suppliers)
        .set({ balance: sql`${suppliers.balance} + ${total}` })
        .where(and(eq(suppliers.tenantId, session.user.tenantId), eq(suppliers.id, order.supplierId)))
    }

    // Update stock if requested (stock rows are already locked above)
    if (stockWarehouseId) {
      for (const item of invoiceItems) {
        if (item.itemId) {
          const qty = parseFloat(item.quantity)

          const existingStock = stockByItem.get(item.itemId)
          if (existingStock) {
            const [updatedStock] = await tx.update(warehouseStock)
              .set({
                currentStock: sql`${warehouseStock.currentStock} + ${qty}`,
                updatedAt: new Date(),
              })
              .where(and(eq(warehouseStock.tenantId, session.user.tenantId), eq(warehouseStock.id, existingStock.id)))
              .returning()
            if (updatedStock) stockByItem.set(item.itemId, updatedStock)
          } else {
            const [insertedStock] = await tx.insert(warehouseStock).values({
              tenantId: session.user.tenantId,
              warehouseId: stockWarehouseId,
              itemId: item.itemId,
              currentStock: qty.toString(),
            }).returning()
            if (insertedStock) stockByItem.set(item.itemId, insertedStock)
          }

          await tx.insert(stockMovements).values(stockMovementInsert({
            tenantId: session.user.tenantId,
            warehouseId: stockWarehouseId,
            itemId: item.itemId,
            type: 'in',
            quantity: qty.toString(),
            // Station 1.8: the movement carries the branch of its own stock
            // location.
            branchId: invoiceBranchId,
            notes: `Purchase Invoice ${purchaseNo} (from PO ${order.orderNo})`,
            referenceType: 'purchase',
            referenceId: newPurchase.id,
            createdBy: session.user.id,
          }))
        }
      }
    }

    // Issue #38: Update received quantities cumulatively on PO items
    for (const item of orderItems) {
      const receivedQty = receivedQuantities?.[item.id] !== undefined
        ? parseFloat(receivedQuantities[item.id])
        : 0

      if (receivedQty <= 0) continue

      const previouslyReceived = parseFloat(item.receivedQuantity || '0')
      const newCumulative = previouslyReceived + receivedQty

      await tx.update(purchaseOrderItems)
        .set({ receivedQuantity: newCumulative.toString() })
        .where(and(eq(purchaseOrderItems.tenantId, session.user.tenantId), eq(purchaseOrderItems.id, item.id)))
    }

    // Update PO status
    await tx.update(purchaseOrders)
      .set({ status: 'invoice_created', updatedAt: new Date() })
      .where(and(eq(purchaseOrders.tenantId, session.user.tenantId), eq(purchaseOrders.id, id)))

    // Post purchase GL entries (Dr Stock/Inventory, Dr Tax, Cr Accounts Payable).
    // Strictly last, after every stock and PO write (LOCK_ORDER 13).
    await postPurchaseToGL(tx, session.user.tenantId, {
      purchaseId: newPurchase.id,
      invoiceNumber: purchaseNo,
      purchaseDate: new Date().toISOString().split('T')[0],
      subtotal: moneyNumber(subtotal, currency),
      tax: moneyNumber(taxAmount, currency),
      taxBreakdown: invoiceTaxBreakdown || undefined,
      discount: 0,
      total: moneyNumber(total, currency),
      amountPaid: 0,
      supplierId: order.supplierId || null,
      costCenterId: costCenterId || null,
    })

    // Broadcast changes
    afterCommit(() => logAndBroadcast(session.user.tenantId, 'purchase', 'created', newPurchase.id, { branchIds: [newPurchase.branchId] }))
    afterCommit(() => logAndBroadcast(session.user.tenantId, 'purchase-order', 'updated', id, { branchIds: [order.branchId] }))
    afterCommit(() => logAndBroadcast(session.user.tenantId, 'supplier', 'updated', order.supplierId))
    if (updateStock) {
      afterCommit(() => logAndBroadcast(session.user.tenantId, 'warehouse-stock', 'updated', 'bulk', { branchIds: [order.branchId] }))
    }

    return {
      data: {
        purchase: newPurchase,
        message: `Invoice ${newPurchase.purchaseNo} created successfully`,
      }
    }
  })

  if (!result) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if ('error' in result) {
    return result.error
  }
  if ('notify' in result) result.notify?.()
  return NextResponse.json(result.data)
  } catch (error) {
    const uom = uomErrorResponse(error)
    if (uom) return uom
    // Station R36: the ledger refused the posting of the money (a KNET amount
    // needs a bank account of the company, and a mode of payment that points
    // at an account that cannot carry the voucher is refused). The refusal
    // leaves the transaction, the transaction rolls back and nothing of the
    // invoice is kept: the answer is built here, outside the transaction.
    const glRefusalAnswer = glRefusal(error)
    if (glRefusalAnswer) {
      logGLRefusal('api/purchase-orders/[id]/create-invoice', error, requestTenantId)
      return NextResponse.json(glRefusalAnswer.body, { status: glRefusalAnswer.status })
    }

    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    throw error
  }
}
