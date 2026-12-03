import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenantTransaction } from '@/lib/db'
import { salesOrders, salesOrderItems, sales, saleItems, items as itemsTable, warehouseStock, stockMovements } from '@/lib/db/schema'
import { eq, and, sql } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { requirePermission } from '@/lib/auth/roles'
import { addMoney, mulDivMoney, mulMoney, roundMoney, subMoney, sumMoney, toDbAmount } from '@/lib/money'
import { moneyText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { toTaxBreakdownJson } from '@/lib/utils/tax-template'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { recalculateDocumentTax } from '@/lib/utils/tax-recalculate'
import { authWithCompany } from '@/lib/auth'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { createSalesInvoiceSchema } from '@/lib/validation/schemas/sales'
import { idParamSchema } from '@/lib/validation/schemas/common'

// POST create sales invoice from sales order
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

  const parsed = await validateBody(request, createSalesInvoiceSchema)
  if (!parsed.success) return parsed.response

  const { fulfilledQuantities, notes, costCenterId } = parsed.data

  let result
  try {

  const preSession = await authWithCompany()
  if (!preSession) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const quotaError = await requireQuota(preSession.user.tenantId, 'essential')
  if (quotaError) return quotaError

  result = await withAuthTenantTransaction(async (session, tx) => {
    // Permission check
    const permError = requirePermission(session, 'createSales')
    if (permError) return { error: permError }

    // The currency of the tenant decides the number of decimals of every amount below.
    const currency = await getTenantCurrency(tx, session.user.tenantId)
    // Get sales order with lock to prevent double invoicing (RLS filters by tenant)
    const [order] = await tx
      .select()
      .from(salesOrders)
      .where(eq(salesOrders.id, id))
      .for('update')

    if (!order) {
      return { error: NextResponse.json({ error: 'Sales order not found' }, { status: 404 }) }
    }

    // Allow invoice creation from confirmed or partially_fulfilled statuses
    const allowedForInvoice = ['confirmed', 'partially_fulfilled']
    if (!allowedForInvoice.includes(order.status)) {
      return { error: NextResponse.json({
        error: `Only confirmed or partially fulfilled orders can be converted to invoices. Current status: ${order.status}`
      }, { status: 400 }) }
    }

    // Get SO items
    const orderItems = await tx
      .select()
      .from(salesOrderItems)
      .where(eq(salesOrderItems.salesOrderId, id))

    if (orderItems.length === 0) {
      return { error: NextResponse.json({ error: 'Sales order has no items' }, { status: 400 }) }
    }

    // Validate fulfilled quantities
    if (fulfilledQuantities) {
      for (const item of orderItems) {
        const fulfillQty = fulfilledQuantities[item.id] !== undefined
          ? parseFloat(String(fulfilledQuantities[item.id]))
          : 0
        if (fulfillQty < 0) {
          return { error: NextResponse.json({ error: `Fulfilled quantity cannot be negative for ${item.itemName}` }, { status: 400 }) }
        }
        const orderedQty = parseFloat(item.quantity)
        const previouslyFulfilled = parseFloat(item.fulfilledQuantity || '0')
        const maxFulfillable = orderedQty - previouslyFulfilled
        if (fulfillQty > maxFulfillable) {
          return { error: NextResponse.json({ error: `Fulfilled quantity (${fulfillQty}) exceeds remaining fulfillable quantity (${maxFulfillable}) for ${item.itemName}` }, { status: 400 }) }
        }
      }
    }

    // Calculate invoice items and totals
    const lineSubtotals: string[] = []
    const itemDiscounts: string[] = []
    const itemTaxes: string[] = []

    const invoiceItems = orderItems.map(item => {
      const orderedQty = parseFloat(item.quantity)
      const previouslyFulfilled = parseFloat(item.fulfilledQuantity || '0')
      const remaining = orderedQty - previouslyFulfilled

      // Use provided quantity or default to remaining
      const fulfillQty = fulfilledQuantities?.[item.id] !== undefined
        ? parseFloat(String(fulfilledQuantities[item.id]))
        : remaining

      const itemDiscountStr = orderedQty > 0
        ? mulDivMoney(item.discount, String(fulfillQty), String(orderedQty), currency)
        : roundMoney('0', currency)
      const itemTaxAmountStr = orderedQty > 0
        ? mulDivMoney(item.taxAmount, String(fulfillQty), String(orderedQty), currency)
        : roundMoney('0', currency)
      const itemLegacyTaxStr = orderedQty > 0
        ? mulDivMoney(item.tax, String(fulfillQty), String(orderedQty), currency)
        : roundMoney('0', currency)
      const lineSubtotalStr = mulMoney(item.unitPrice, fulfillQty, currency)
      const itemTotalStr = addMoney(subMoney(lineSubtotalStr, itemDiscountStr, currency), itemTaxAmountStr, currency)

      if (fulfillQty > 0) {
        lineSubtotals.push(lineSubtotalStr)
        itemDiscounts.push(itemDiscountStr)
        itemTaxes.push(itemTaxAmountStr)
      }

      return {
        tenantId: session.user.tenantId,
        itemId: item.itemId,
        itemName: item.itemName,
        quantity: fulfillQty.toString(),
        unitPrice: toDbAmount(item.unitPrice, currency, { integerDigits: 11 }),
        discount: toDbAmount(itemDiscountStr, currency, { integerDigits: 11 }),
        discountType: item.discountType,
        tax: toDbAmount(itemLegacyTaxStr, currency, { integerDigits: 11 }),
        taxAmount: toDbAmount(itemTaxAmountStr, currency, { integerDigits: 13 }),
        taxRate: item.taxRate,
        total: toDbAmount(itemTotalStr, currency, { integerDigits: 11 }),
        soItemId: item.id,
        fulfillQty,
      }
    }).filter(item => item.fulfillQty > 0)

    if (invoiceItems.length === 0) {
      return { error: NextResponse.json({ error: 'No items to fulfill (all quantities are 0)' }, { status: 400 }) }
    }

    let subtotalStr = sumMoney(lineSubtotals, currency)
    const totalDiscountStr = sumMoney(itemDiscounts, currency)
    let totalTaxStr = sumMoney(itemTaxes, currency)
    let totalStr = addMoney(subMoney(subtotalStr, totalDiscountStr, currency), totalTaxStr, currency)

    // Dual mode: try template-based tax recalculation
    const lineItems = invoiceItems.map(item => ({
      itemId: item.itemId,
      lineTotal: mulMoney(item.unitPrice, item.quantity, currency),
    }))
    const taxResult = await recalculateDocumentTax(tx, session.user.tenantId, lineItems, { type: 'sales' })
    let invoiceTaxBreakdown: ReturnType<typeof toTaxBreakdownJson> | null = null

    if (taxResult.taxBreakdown && taxResult.taxBreakdown.length > 0) {
      // Template configured — override with computed values
      subtotalStr = moneyText(taxResult.subtotal, currency)
      totalTaxStr = moneyText(taxResult.totalTax, currency)
      totalStr = addMoney(subMoney(subtotalStr, totalDiscountStr, currency), totalTaxStr, currency)
      invoiceTaxBreakdown = toTaxBreakdownJson(taxResult.taxBreakdown)
    }

    // Generate invoice number (INV-NNNNNN format)
    // Use advisory lock to prevent duplicate invoice numbers under concurrency
    const prefix = 'INV'
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('sales_invoice_' || ${session.user.tenantId}))`)
    const [maxResult] = await tx
      .select({ maxNo: sql<string>`MAX(${sales.invoiceNo})` })
      .from(sales)
      .where(and(eq(sales.tenantId, session.user.tenantId), sql`${sales.invoiceNo} LIKE ${prefix + '-%'}`))

    const lastNo = maxResult?.maxNo
    const nextNumber = lastNo ? parseInt(lastNo.replace(/\D/g, '')) + 1 : 1
    const invoiceNo = `${prefix}-${String(nextNumber).padStart(6, '0')}`

    // Create sales invoice (sale record) with salesOrderId
    const [newSale] = await tx.insert(sales).values({
      tenantId: session.user.tenantId,
      invoiceNo,
      salesOrderId: id,
      customerId: order.customerId,
      vehicleId: order.vehicleId,
      warehouseId: order.warehouseId,
      customerName: order.customerName,
      vehiclePlate: order.vehiclePlate,
      vehicleDescription: order.vehicleDescription,
      subtotal: toDbAmount(subtotalStr, currency, { integerDigits: 11 }),
      discountAmount: toDbAmount(totalDiscountStr, currency, { integerDigits: 11 }),
      taxAmount: toDbAmount(totalTaxStr, currency, { integerDigits: 11 }),
      taxBreakdown: invoiceTaxBreakdown,
      total: toDbAmount(totalStr, currency, { integerDigits: 11 }),
      paidAmount: '0',
      status: 'pending',
      costCenterId: costCenterId || null,
      notes: notes || `Created from SO ${order.orderNo}`,
      createdBy: session.user.id,
    }).returning()

    // Create sale items
    const saleItemsData = invoiceItems.map(item => ({
      tenantId: session.user.tenantId,
      saleId: newSale.id,
      itemId: item.itemId,
      itemName: item.itemName,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      discount: item.discount,
      discountType: item.discountType,
      tax: item.tax,
      taxAmount: item.taxAmount,
      taxRate: item.taxRate,
      total: item.total,
    }))
    await tx.insert(saleItems).values(saleItemsData)

    // Deduct stock and update reserved stock
    for (const item of invoiceItems) {
      if (!item.itemId) continue

      // Check if item tracks stock
      const [itemRecord] = await tx
        .select({ trackStock: itemsTable.trackStock })
        .from(itemsTable)
        .where(eq(itemsTable.id, item.itemId))

      if (!itemRecord?.trackStock) continue

      const qty = item.fulfillQty

      // Lock warehouse stock row
      const [stock] = await tx
        .select()
        .from(warehouseStock)
        .where(and(
          eq(warehouseStock.warehouseId, order.warehouseId),
          eq(warehouseStock.itemId, item.itemId)
        ))
        .for('update')

      if (stock) {
        // Validate sufficient stock before deducting
        const currentStock = parseFloat(stock.currentStock)
        if (currentStock < qty) {
          throw new Error(`INSUFFICIENT_STOCK:${item.itemName} (need: ${qty}, available: ${currentStock})`)
        }

        // Deduct currentStock and release reservedStock
        await tx.update(warehouseStock)
          .set({
            currentStock: sql`${warehouseStock.currentStock} - ${qty}`,
            reservedStock: sql`GREATEST(${warehouseStock.reservedStock} - ${qty}, 0)`,
            updatedAt: new Date(),
          })
          .where(eq(warehouseStock.id, stock.id))

        // Create stock movement
        await tx.insert(stockMovements).values({
          tenantId: session.user.tenantId,
          warehouseId: order.warehouseId,
          itemId: item.itemId,
          type: 'out',
          quantity: qty.toString(),
          notes: `Sales Invoice ${invoiceNo} (from SO ${order.orderNo})`,
          referenceType: 'sale',
          referenceId: newSale.id,
          createdBy: session.user.id,
        })
      }
    }

    // Update fulfilled quantities cumulatively on SO items
    for (const item of invoiceItems) {
      const previouslyFulfilled = parseFloat(
        orderItems.find(oi => oi.id === item.soItemId)?.fulfilledQuantity || '0'
      )
      const newCumulative = previouslyFulfilled + item.fulfillQty

      await tx.update(salesOrderItems)
        .set({ fulfilledQuantity: newCumulative.toString() })
        .where(eq(salesOrderItems.id, item.soItemId))
    }

    // Determine new SO status
    // Re-read items to check fulfillment
    const updatedItems = await tx
      .select()
      .from(salesOrderItems)
      .where(eq(salesOrderItems.salesOrderId, id))

    const allFulfilled = updatedItems.every(item =>
      parseFloat(item.fulfilledQuantity || '0') >= parseFloat(item.quantity)
    )

    const newStatus = allFulfilled ? 'fulfilled' : 'partially_fulfilled'

    await tx.update(salesOrders)
      .set({ status: newStatus, updatedAt: new Date() })
      .where(eq(salesOrders.id, id))

    // Broadcast changes
    logAndBroadcast(session.user.tenantId, 'sale', 'created', newSale.id)
    logAndBroadcast(session.user.tenantId, 'sales-order', 'updated', id)
    logAndBroadcast(session.user.tenantId, 'warehouse-stock', 'updated', 'bulk')

    return {
      data: {
        sale: newSale,
        message: `Invoice ${newSale.invoiceNo} created successfully`,
      }
    }
  })

  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    if (message.startsWith('INSUFFICIENT_STOCK:')) {
      const detail = message.replace('INSUFFICIENT_STOCK:', '')
      return NextResponse.json({ error: `Insufficient stock: ${detail}` }, { status: 400 })
    }
    logError('api/sales-orders/[id]/create-invoice', error)
    return NextResponse.json({ error: 'Failed to create invoice' }, { status: 500 })
  }

  if (!result) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if ('error' in result) {
    return result.error
  }
  return NextResponse.json(result.data)
}
