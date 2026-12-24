import { CustomerError, customerRefusal } from '@/lib/customers/policy'
import { guardReservedInvoice } from '@/lib/customers/credit-limit'
import { NextRequest, NextResponse } from 'next/server'
import { withTenantTransaction } from '@/lib/db'
import { salesOrders, salesOrderItems, sales, saleItems, warehouseStock, stockMovements, customers, warehouses } from '@/lib/db/schema'
import { nextCounterNumber } from '@/lib/db/document-number'
import { invoiceMarksFor } from '@/lib/commissions/ownership'
import type { TenantDb } from '@/lib/db/tenant-context'
import { eq, and, inArray, sql } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { requirePermission } from '@/lib/auth/roles'
import { addMoney, compareMoney, compareMoneyExact, mulDivMoney, mulMoney, roundMoney, subMoney, sumMoney, toDbAmount } from '@/lib/money'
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
import { branchIdOf, resolveBranch } from '@/lib/branches/operations'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import { HierarchyConflictError } from '@/lib/branches/errors'
import { salesInsert, stockMovementInsert } from '@/lib/branches/inserts'
import {
  assertWholeFulfilment,
  fulfilmentSnapshotColumns,
  groupFulfilmentStockDemand,
  planSalesOrderFulfilment,
  type FulfilmentPlan,
} from '@/lib/uom/fulfilment'
import { uomErrorResponse } from '@/lib/uom/http'
import { uomError } from '@/lib/uom/errors'
import { lockItems } from '@/lib/uom/purchase'
import type { UomQueryable } from '@/lib/uom/resolve'
import { formatBaseQuantity, parseBaseQuantityText } from '@/lib/uom/quantity'
import { loadSaleStockReservations } from '@/lib/sales/stock-reservations'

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

  result = await withTenantTransaction(preSession, async (tx, client) => {
    // Permission check
    const permError = requirePermission(preSession, 'createSales')
    if (permError) return { error: permError }

    // The currency of the tenant decides the number of decimals of every amount below.
    const currency = await getTenantCurrency(tx, preSession.user.tenantId)

    // Station 1.9b (review round 3, finding 2): the branch of the order is
    // checked BEFORE the row is locked, before its status or its lines reach
    // an answer and before the INV counter is reserved. `sales_orders` is a
    // child table without a branch policy, so a scoped person would otherwise
    // lock a row of another branch, read its status and its remaining
    // quantities into a 400 and burn a number of the tenant counter.
    const [orderBranch] = await tx
      .select({ id: salesOrders.id, warehouseId: salesOrders.warehouseId })
      .from(salesOrders)
      .where(and(
        eq(salesOrders.id, id),
        eq(salesOrders.tenantId, preSession.user.tenantId),
      ))

    if (!orderBranch) {
      return { error: NextResponse.json({ error: 'Sales order not found' }, { status: 404 }) }
    }

    const [orderWarehouse] = await tx
      .select({ branchId: warehouses.branchId })
      .from(warehouses)
      .where(and(
        eq(warehouses.id, orderBranch.warehouseId),
        eq(warehouses.tenantId, preSession.user.tenantId),
      ))

    // Fail closed: an order whose stock location cannot be resolved belongs to
    // no branch of the person.
    requireBranchAccess(scopeOf(preSession), orderWarehouse?.branchId ?? null)

    // Get sales order with lock to prevent double invoicing (RLS filters by tenant)
    const [order] = await tx
      .select()
      .from(salesOrders)
      .where(and(
        eq(salesOrders.id, id),
        eq(salesOrders.tenantId, preSession.user.tenantId),
      ))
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

    // Station 1.8: the branch of this operation.
    //
    // The sales order names its stock location, so the branch of the invoice
    // is the branch of that stock location (the invoice moves the goods of
    // that same stock location). The resolver locks the stock location FOR
    // SHARE and validates its branch, so the stamp cannot change between the
    // decision and the write.
    const saleBranch = await resolveBranch(
      tx,
      preSession.user.tenantId,
      { kind: 'warehouse', warehouseId: order.warehouseId }
    )
    const saleBranchId = branchIdOf(saleBranch)

    // Station 1.9b (review round 3, finding 2): the resolver locks the stock
    // location, so the branch it answers is the branch of the write. The
    // check runs here, before the lines of the order are read and before the
    // counter is reserved.
    requireBranchAccess(scopeOf(preSession), saleBranchId)

    // The movements of the invoice carry the branch of their OWN stock
    // location. It has to be the branch of the sale: a stock location on
    // another branch is refused as a site conflict.
    const movementBranchId = branchIdOf(saleBranch)
    if (movementBranchId !== saleBranchId) {
      throw new HierarchyConflictError(
        'BRANCH_MISMATCH',
        'The stock location of this sales order is on another branch than the invoice.'
      )
    }

    // Get SO items
    const orderItems = await tx
      .select()
      .from(salesOrderItems)
      .where(and(
        eq(salesOrderItems.salesOrderId, id),
        eq(salesOrderItems.tenantId, preSession.user.tenantId),
      ))
      .orderBy(salesOrderItems.id)

    if (orderItems.length === 0) {
      return { error: NextResponse.json({ error: 'Sales order has no items' }, { status: 400 }) }
    }

    // Station 6.1 (T074/T076): the fulfilment plan is built from the locked,
    // scoped lines before anything is written, so a refused request leaves no
    // write behind — not even an INV number. Repeated entries are aggregated
    // per source line first, every positive key must name a line of this
    // exact order, and each take is checked against the remaining commercial
    // and base allowance of its own line.
    let fulfilmentPlan: FulfilmentPlan
    try {
      fulfilmentPlan = planSalesOrderFulfilment(orderItems, fulfilledQuantities)
    } catch (error) {
      const uomRefusal = uomErrorResponse(error)
      if (uomRefusal) return { error: uomRefusal }
      throw error
    }

    // Calculate invoice items and totals
    const lineSubtotals: string[] = []
    const itemDiscounts: string[] = []
    const itemTaxes: string[] = []

    const plannedByOrderLineId = new Map(fulfilmentPlan.lines.map(planned => [planned.line.id, planned]))
    const invoiceItems = orderItems.flatMap(item => {
      const planned = plannedByOrderLineId.get(item.id)
      if (!planned) return []
      const orderedQty = parseFloat(item.quantity)
      const fulfillQty = planned.takeQuantity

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

      return [{
        tenantId: preSession.user.tenantId,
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
        pricingBaseAmount: item.pricingBaseAmount,
        soItemId: item.id,
        fulfillQty,
        // Station 6.1 (T076): the physical take, the new cumulative counters
        // and the accepted snapshot columns of the source line.
        takeBaseMills: planned.takeBaseMills,
        newFulfilledQuantity: planned.newFulfilledQuantity,
        newFulfilledBaseQuantity: planned.newFulfilledBaseQuantity,
        snapshot: fulfilmentSnapshotColumns(item),
      }]
    })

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
    const taxResult = await recalculateDocumentTax(tx, preSession.user.tenantId, lineItems, { type: 'sales' })
    let invoiceTaxBreakdown: ReturnType<typeof toTaxBreakdownJson> | null = null

    if (taxResult.taxBreakdown && taxResult.taxBreakdown.length > 0) {
      // Template configured — override with computed values
      subtotalStr = moneyText(taxResult.subtotal, currency)
      totalTaxStr = moneyText(taxResult.totalTax, currency)
      totalStr = addMoney(subMoney(subtotalStr, totalDiscountStr, currency), totalTaxStr, currency)
      invoiceTaxBreakdown = toTaxBreakdownJson(taxResult.taxBreakdown)
    }

    // Lock order (station 1.10, F4/F6/F7): document -> customer ->
    // nextCounterNumber -> the insert of the sale -> the usage row. The row of
    // the customer is locked before the counter, so this invoice and a
    // concurrent POS sale of the same customer cannot deadlock.
    // Serialize debt writers without blocking independent ownership FK checks.
    if (order.customerId) {
      const [buyer] = await tx.select({ limit: customers.creditLimit }).from(customers)
        .where(and(eq(customers.id, order.customerId), eq(customers.tenantId, preSession.user.tenantId)))
        .for('no key update')
      if (!buyer) throw new CustomerError('CUSTOMER_REFERENCE_NOT_FOUND')
    }
    const plannedAllFulfilled = orderItems.every(item => {
      const planned = plannedByOrderLineId.get(item.id)
      const nextFulfilledText = planned ? planned.newFulfilledQuantity : (item.fulfilledQuantity || '0')
      return parseBaseQuantityText(nextFulfilledText, { allowNegative: false }).mills >=
        parseBaseQuantityText(item.quantity, { allowNegative: false }).mills
    })
    const rawExistingHeld = order.creditHeld || '0'
    const hasHeld = compareMoneyExact(rawExistingHeld, '0') > 0
    const existingHeld = roundMoney(rawExistingHeld, currency)
    const nextHold = plannedAllFulfilled || !hasHeld
      ? roundMoney('0', currency)
      : compareMoney(existingHeld, totalStr, currency) > 0
        ? subMoney(existingHeld, totalStr, currency)
        : roundMoney('0', currency)
    const nextCreditCurrency = compareMoney(nextHold, '0', currency) > 0
      ? (order.creditCurrency ?? currency)
      : null
    await guardReservedInvoice(tx, {
      tenantId: preSession.user.tenantId, customerId: order.customerId, total: totalStr, paid: '0', currency,
      supplied: parsed.data.customerId, clientTotal: parsed.data.total,
      release: rawExistingHeld, nextHold, sourceCurrency: order.creditCurrency,
    })

    const invoiceNo = await nextCounterNumber(tx, preSession.user.tenantId, 'INV')

    // Station 6.1 (T076): the inventory set is prelocked in the canonical
    // order after the counter and before the first tracked insert — items
    // (11a), the vocabulary and mappings of the items (11b), then the
    // warehouse stock rows (11c) — so the sale, its lines and its movements
    // never precede the locks they depend on.
    const stockDemand = groupFulfilmentStockDemand(fulfilmentPlan)
    // Every fulfilled catalogue line of the plan is locked — the non-stock
    // lines too, because their line COGS reads the valuation of the item —
    // while the stock demand of the plan drives the stock locks and writes.
    const fulfilmentItemIds = [...new Set(fulfilmentPlan.lines
      .map(planned => planned.line.itemId)
      .filter((itemId): itemId is string => itemId != null)
      .map(itemId => itemId.toLowerCase()))]
    const itemCatalogue: Awaited<ReturnType<typeof lockItems>> = fulfilmentItemIds.length > 0
      ? await lockItems(tx, client as unknown as UomQueryable, preSession.user.tenantId, fulfilmentItemIds, order.warehouseId)
      : new Map()
    const stockRows: Array<typeof warehouseStock.$inferSelect> = fulfilmentItemIds.length > 0
      ? await tx
        .select()
        .from(warehouseStock)
        .where(and(
          eq(warehouseStock.tenantId, preSession.user.tenantId),
          eq(warehouseStock.warehouseId, order.warehouseId),
          inArray(warehouseStock.itemId, fulfilmentItemIds),
        ))
        .for('update')
      : []
    const stockByItem = new Map(stockRows.map(row => [row.itemId, row]))

    // Station 6.1 (T076): whole-quantity and serial-tracked stock accepts
    // only integral physical takes. The rule comes from the LOCKED item, so
    // the check runs after the inventory prelock and throws — the rollback of
    // the transaction returns every write it already made, including the
    // reserved INV number — never a committed fractional take.
    for (const planned of fulfilmentPlan.lines) {
      const itemId = planned.line.itemId
      if (!itemId) continue
      const itemRecord = itemCatalogue.get(itemId.toLowerCase())
      if (!itemRecord?.requiresWholeQuantity && !itemRecord?.trackSerialNumbers) continue
      assertWholeFulfilment(planned)
    }

    // Station 6.1 (T076): the sufficiency of the grouped demand counts the
    // stock of the location ONCE per item, exact: current less the persistent
    // reservation less the dynamic commitments of unrelated documents (the
    // shared reader of T075, under the same locks), plus ONLY the fulfilled
    // share when the persistent reservation actually backs it — the share
    // this order reserved at confirmation, credited once. A stock count that
    // consumed the free balance refuses with the mapped INSUFFICIENT_STOCK
    // thrown inside the transaction, so the rollback returns every write,
    // including the reserved INV number. A valid historic order whose
    // reservation never entered reserved_stock is fulfilled from the free
    // balance alone and receives no unbacked credit.
    const reservations = fulfilmentItemIds.length > 0
      ? await loadSaleStockReservations(tx, {
        tenantId: preSession.user.tenantId,
        warehouseId: order.warehouseId,
      })
      : null
    // The dynamic commitments are keyed by the identifiers the shared reader
    // read them with; the grouped demand below is keyed by the lowercase
    // identifier, so the availability check reads a lowercase-normalized view.
    const dynamicMillsByItem = new Map<string, bigint>()
    if (reservations) {
      for (const [key, mills] of reservations.snapshotMills) {
        const itemKey = key.toLowerCase()
        dynamicMillsByItem.set(itemKey, (dynamicMillsByItem.get(itemKey) ?? BigInt(0)) + mills)
      }
    }
    const backedRelease = new Map<string, bigint>()
    for (const [itemId, demand] of stockDemand) {
      const itemRecord = itemCatalogue.get(itemId)
      if (!itemRecord?.trackStock) continue
      const stockRow = stockByItem.get(itemId)
      const currentMills = stockRow ? parseBaseQuantityText(stockRow.currentStock).mills : BigInt(0)
      const persistentReservedMills = stockRow ? parseBaseQuantityText(stockRow.reservedStock).mills : BigInt(0)
      const dynamicMills = dynamicMillsByItem.get(itemId.toLowerCase()) ?? BigInt(0)
      const freeMills = currentMills - persistentReservedMills - dynamicMills
      const ownBacked = persistentReservedMills >= demand.demandMills
      const availableMills = ownBacked ? freeMills + demand.demandMills : freeMills
      if (availableMills < demand.demandMills) {
        throw uomError('INSUFFICIENT_STOCK', `${demand.label} (need: ${formatBaseQuantity(demand.demandMills)}, available: ${formatBaseQuantity(availableMills > BigInt(0) ? availableMills : BigInt(0))})`)
      }
      if (ownBacked) backedRelease.set(itemId, demand.demandMills)
    }

    // Create sales invoice (sale record) with salesOrderId
    // Station 1.9, K6: the invoice lands in the branch of its own stock
    // location, and that branch was checked against the scope of the person
    // right after the resolver answered it, before anything was read or
    // reserved.
    const [newSale] = await tx.insert(sales).values(salesInsert({
      tenantId: preSession.user.tenantId,
      invoiceNo,
      salesOrderId: id,
      customerId: order.customerId,
      vehicleId: order.vehicleId,
      warehouseId: order.warehouseId,
      customerName: order.customerName,
      vehiclePlate: order.vehiclePlate,
      vehicleDescription: order.vehicleDescription,
      // Station 1.8: the branch of the operation.
      branchId: saleBranchId,
      subtotal: toDbAmount(subtotalStr, currency, { integerDigits: 11 }),
      discountAmount: toDbAmount(totalDiscountStr, currency, { integerDigits: 11 }),
      taxAmount: toDbAmount(totalTaxStr, currency, { integerDigits: 11 }),
      taxBreakdown: invoiceTaxBreakdown,
      total: toDbAmount(totalStr, currency, { integerDigits: 11 }),
      paidAmount: '0',
      status: 'pending',
      costCenterId: costCenterId || null,
      notes: notes || `Created from SO ${order.orderNo}`,
      createdBy: preSession.user.id,
      // Station 4.5 (section 1.8): the marks of the invoice.
      ...(await invoiceMarksFor(tx as unknown as TenantDb, {
        tenantId: preSession.user.tenantId,
        writer: 'sales_order_invoice',
        owner: 'legacy',
      })),
    })).returning()

    // Create sale items. Station 6.1 (T076): every line carries the exact
    // `sales_order_item_id` lineage, the proportional base quantity of the
    // accepted snapshot of its order line (or no snapshot at all for a valid
    // legacy line), and the immutable line COGS of its locked base demand at
    // the valuation the items carry at issue.
    const saleItemsData = invoiceItems.map(item => {
      const itemRecord = item.itemId ? itemCatalogue.get(item.itemId.toLowerCase()) : undefined
      const lineCogs = itemRecord
        ? mulMoney(itemRecord.costPrice, formatBaseQuantity(item.takeBaseMills), currency)
        : null
      return {
        tenantId: preSession.user.tenantId,
        saleId: newSale.id,
        itemId: item.itemId,
        itemName: item.itemName,
        quantity: item.quantity,
        salesOrderItemId: item.soItemId,
        ...(item.snapshot ? {
          itemUnitId: item.snapshot.itemUnitId,
          unitCode: item.snapshot.unitCode,
          baseUnitCode: item.snapshot.baseUnitCode,
          conversionFactor: item.snapshot.conversionFactor,
          quantityIncrement: item.snapshot.quantityIncrement,
          unitVersion: item.snapshot.unitVersion,
          baseQuantity: formatBaseQuantity(item.takeBaseMills),
        } : {}),
        unitPrice: item.unitPrice,
        discount: item.discount,
        discountType: item.discountType,
        tax: item.tax,
        taxAmount: item.taxAmount,
        taxRate: item.taxRate,
        total: item.total,
        // The accepted basis of a derived rate travels with the line (§1.5),
        // so a return of the line knows the rate it reverses.
        ...(item.pricingBaseAmount != null ? { pricingBaseAmount: item.pricingBaseAmount } : {}),
        lineCogs: lineCogs === null ? null : toDbAmount(lineCogs, currency, { integerDigits: 13 }),
      }
    })
    await tx.insert(saleItems).values(saleItemsData)

    // Deduct the exact grouped physical demand once per item and release only
    // the BACKED fulfilled share of this order's own reservation — exact, no
    // silent clamp: the reservations of unrelated orders and the unfulfilled
    // remainder of this order stay untouched, and an unbacked historic order
    // releases nothing it never reserved. The rows are locked and the
    // eligibility was validated above under the same locks, so the exact
    // subtraction can never go below zero.
    for (const [itemId, demand] of stockDemand) {
      const itemRecord = itemCatalogue.get(itemId)
      if (!itemRecord?.trackStock) continue
      const stockRow = stockByItem.get(itemId)
      if (!stockRow) continue
      const currentMills = parseBaseQuantityText(stockRow.currentStock).mills
      const releaseMills = backedRelease.get(itemId) ?? BigInt(0)
      await tx.update(warehouseStock)
        .set({
          currentStock: formatBaseQuantity(currentMills - demand.demandMills),
          ...(releaseMills > BigInt(0) ? {
            reservedStock: sql`${warehouseStock.reservedStock} - ${formatBaseQuantity(releaseMills)}::numeric`,
          } : {}),
          updatedAt: new Date(),
        })
        .where(and(
          eq(warehouseStock.id, stockRow.id),
          eq(warehouseStock.tenantId, preSession.user.tenantId),
        ))
    }

    // One movement per fulfilled line, at its exact physical base quantity.
    for (const item of invoiceItems) {
      if (!item.itemId || item.takeBaseMills <= BigInt(0)) continue
      const itemRecord = itemCatalogue.get(item.itemId.toLowerCase())
      if (!itemRecord?.trackStock) continue

      await tx.insert(stockMovements).values(stockMovementInsert({
        tenantId: preSession.user.tenantId,
        warehouseId: order.warehouseId,
        // Station 1.8: the movement carries the branch of its own stock
        // location, which is the branch of this invoice.
        branchId: movementBranchId,
        itemId: item.itemId,
        type: 'out',
        quantity: formatBaseQuantity(item.takeBaseMills),
        notes: `Sales Invoice ${invoiceNo} (from SO ${order.orderNo})`,
        referenceType: 'sale',
        referenceId: newSale.id,
        createdBy: preSession.user.id,
      }))
    }

    // Advance the commercial and the physical fulfilment counters of every
    // source line together (T076).
    for (const item of invoiceItems) {
      await tx.update(salesOrderItems)
        .set({
          fulfilledQuantity: item.newFulfilledQuantity,
          ...(item.newFulfilledBaseQuantity !== null ? { fulfilledBaseQuantity: item.newFulfilledBaseQuantity } : {}),
        })
        .where(and(
          eq(salesOrderItems.id, item.soItemId),
          eq(salesOrderItems.tenantId, preSession.user.tenantId),
        ))
    }

    // Determine new SO status
    // Re-read items to check fulfillment
    const updatedItems = await tx
      .select()
      .from(salesOrderItems)
      .where(and(
        eq(salesOrderItems.salesOrderId, id),
        eq(salesOrderItems.tenantId, preSession.user.tenantId),
      ))

    const allFulfilled = updatedItems.every(item =>
      parseBaseQuantityText(item.fulfilledQuantity || '0', { allowNegative: false }).mills >=
      parseBaseQuantityText(item.quantity, { allowNegative: false }).mills
    )

    const newStatus = allFulfilled ? 'fulfilled' : 'partially_fulfilled'

    await tx.update(salesOrders)
      .set({
        status: newStatus,
        ...(allFulfilled
          ? { creditHeld: '0', creditCurrency: null }
          : hasHeld
            ? {
                creditHeld: compareMoney(nextHold, '0', currency) > 0
                  ? toDbAmount(nextHold, currency, { integerDigits: 11 })
                  : '0',
                creditCurrency: nextCreditCurrency,
              }
            : {}),
        updatedAt: new Date(),
      })
      .where(and(
        eq(salesOrders.id, id),
        eq(salesOrders.tenantId, preSession.user.tenantId),
      ))

    // The publishes of this handler fire only after the transaction commits
    // (see below): a rollback must never leave the clients hearing about an
    // invoice it took back. The payloads travel on the result.
    return {
      data: {
        sale: newSale,
        message: `Invoice ${newSale.invoiceNo} created successfully`,
      }
    }
  })

  } catch (error) {
    // Station 1.8: a rule conflict of the resolver is a 409 with a stable
    // reason, and an access refusal of the resolver is a 403.
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const hierarchyResponse = hierarchyErrorResponse(error)
    if (hierarchyResponse) return hierarchyResponse

    const customerError = customerRefusal(request, error)
    if (customerError) return customerError

    // Station 6.1 (T074): a stable UOM refusal of the fulfilment plan or of
    // the physical conversion is thrown INSIDE the transaction and reaches
    // this catch only after the rollback, so the refusal is atomic — no
    // partial write and no burnt counter number leaves the transaction.
    const uomRefusal = uomErrorResponse(error)
    if (uomRefusal) return uomRefusal

    logError('api/sales-orders/[id]/create-invoice', error)
    return NextResponse.json({ error: 'Failed to create invoice' }, { status: 500 })
  }

  if (!result) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if ('error' in result) {
    return result.error
  }
  // Broadcast changes. The publishes run only after the transaction above
  // committed cleanly: the branch of the events is the branch the invoice
  // itself was stamped with.
  logAndBroadcast(result.data.sale.tenantId, 'sale', 'created', result.data.sale.id, { branchIds: [result.data.sale.branchId] })
  logAndBroadcast(result.data.sale.tenantId, 'sales-order', 'updated', id)
  logAndBroadcast(result.data.sale.tenantId, 'warehouse-stock', 'updated', 'bulk', { branchIds: [result.data.sale.branchId] })
  return NextResponse.json(result.data, { headers: { 'Cache-Control': 'private, no-store' } })
}
