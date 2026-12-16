import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenant, TenantDb } from '@/lib/db'
import { insuranceEstimates, insuranceEstimateItems, workOrders, workOrderParts, items, heldSales, warehouseStock, stockTransfers, stockTransferItems, warehouses } from '@/lib/db/schema'
import { eq, and, inArray, sql } from 'drizzle-orm'
import { requirePermission } from '@/lib/auth/roles'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { MoneyRangeError, MoneyScaleError, mulMoney, parseMoneyInput, toDbAmount } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { moneyText, toAmountText } from '@/lib/utils/money-values'
import { toTaxBreakdownJson } from '@/lib/utils/tax-template'
import { recalculateDocumentTax } from '@/lib/utils/tax-recalculate'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { addEstimateItemSchema, updateEstimateItemSchema } from '@/lib/validation/schemas/insurance'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { branchFilter, requireBranchAccess, scopeOf, warehouseBranchFilter, type BranchScope } from '@/lib/branches/scope'
import { assertReferencesAvailable, referenceErrorResponse, type TenantReference } from '@/lib/validation/tenant-references'
import { lockEstimateForUpdate, readEstimateLines } from '@/lib/insurance/estimate-writes'

// Helper function to get available stock for a specific warehouse
async function getAvailableStock(db: TenantDb, itemId: string, tenantId: string, warehouseId: string | null, excludeEstimateId: string | undefined, scope: BranchScope): Promise<number> {
  const item = await db.query.items.findFirst({
    where: and(eq(items.id, itemId), eq(items.tenantId, tenantId)),
  })

  if (!item) return 0

  let totalReserved = 0

  // 1. Reserved from draft work orders in the SAME warehouse
  const workOrderReservedWhere = warehouseId
    ? and(
        eq(workOrderParts.itemId, itemId),
        eq(workOrders.status, 'draft'),
        eq(workOrders.warehouseId, warehouseId)
      )
    : and(
        eq(workOrderParts.itemId, itemId),
        eq(workOrders.status, 'draft'),
        // Station 1.9b, B5: without a stock location the reservation is read
        // across the company, so a scoped person reads only the work orders
        // of their own branches.
        branchFilter(scope, workOrders.branchId)
      )

  const reservedFromWorkOrders = await db
    .select({
      reservedQty: sql<string>`COALESCE(SUM(CAST(${workOrderParts.quantity} AS DECIMAL)), 0)`,
    })
    .from(workOrderParts)
    .innerJoin(workOrders, eq(workOrderParts.workOrderId, workOrders.id))
    .where(and(eq(workOrderParts.tenantId, tenantId), eq(workOrders.tenantId, tenantId), workOrderReservedWhere))
  totalReserved += parseFloat(reservedFromWorkOrders[0]?.reservedQty || '0')

  // 2. Reserved from non-expired held sales in the SAME warehouse
  // Station 1.9b, B5: the warehouses of the branches of the person, read as a
  // subquery. A correlated reference to the outer table cannot be used here:
  // the relational API of drizzle aliases that table, and PostgreSQL refuses a
  // reference to the name it was given (42P01). A company-wide person gets no
  // predicate at all, so the query keeps its shape and a row without a stock
  // location stays visible.
  const scopedWarehouseIds = warehouseBranchFilter(scope, warehouses.branchId)
  const heldSalesBranch = scopedWarehouseIds
    ? inArray(heldSales.warehouseId, db.select({ id: warehouses.id }).from(warehouses).where(and(eq(warehouses.tenantId, tenantId), scopedWarehouseIds)))
    : undefined
  const estimatesBranch = scopedWarehouseIds
    ? inArray(insuranceEstimates.warehouseId, db.select({ id: warehouses.id }).from(warehouses).where(and(eq(warehouses.tenantId, tenantId), scopedWarehouseIds)))
    : undefined

  const heldSalesWhere = warehouseId
    ? and(
        eq(heldSales.warehouseId, warehouseId),
        sql`${heldSales.expiresAt} > NOW()`
      )
    : and(
        sql`${heldSales.expiresAt} > NOW()`,
        // A hold of a stock location of another branch, and a hold without a
        // stock location, are not part of the available stock of a scoped person.
        heldSalesBranch
      )

  const heldSalesData = await db.query.heldSales.findMany({
    where: and(eq(heldSales.tenantId, tenantId), heldSalesWhere),
  })
  for (const held of heldSalesData) {
    const cartItems = held.cartItems as Array<{ itemId: string; quantity: number }>
    if (Array.isArray(cartItems)) {
      for (const cartItem of cartItems) {
        if (cartItem.itemId === itemId) {
          totalReserved += cartItem.quantity || 0
        }
      }
    }
  }

  // 3. Reserved from estimates with holdStock enabled
  const estimatesReservedWhere = warehouseId
    ? and(
        eq(insuranceEstimateItems.itemId, itemId),
        eq(insuranceEstimates.holdStock, true),
        eq(insuranceEstimates.warehouseId, warehouseId),
        sql`${insuranceEstimates.status} NOT IN ('cancelled', 'work_order_created')`,
        sql`${insuranceEstimateItems.itemId} IS NOT NULL`,
        excludeEstimateId ? sql`${insuranceEstimates.id} != ${excludeEstimateId}` : sql`1=1`
      )
    : and(
        eq(insuranceEstimateItems.itemId, itemId),
        eq(insuranceEstimates.holdStock, true),
        sql`${insuranceEstimates.status} NOT IN ('cancelled', 'work_order_created')`,
        sql`${insuranceEstimateItems.itemId} IS NOT NULL`,
        excludeEstimateId ? sql`${insuranceEstimates.id} != ${excludeEstimateId}` : sql`1=1`,
        // An estimate of a stock location of another branch, and an estimate
        // without a stock location, are not part of the available stock of a
        // scoped person.
        estimatesBranch
      )

  const reservedFromEstimates = await db
    .select({
      reservedQty: sql<string>`COALESCE(SUM(CAST(${insuranceEstimateItems.quantity} AS DECIMAL)), 0)`,
    })
    .from(insuranceEstimateItems)
    .innerJoin(insuranceEstimates, eq(insuranceEstimateItems.estimateId, insuranceEstimates.id))
    .where(and(eq(insuranceEstimateItems.tenantId, tenantId), eq(insuranceEstimates.tenantId, tenantId), estimatesReservedWhere))
  totalReserved += parseFloat(reservedFromEstimates[0]?.reservedQty || '0')

  // 4. Reserved from outbound stock transfers
  if (warehouseId) {
    const reservedFromTransfers = await db
      .select({
        reservedQty: sql<string>`COALESCE(SUM(CAST(${stockTransferItems.quantity} AS DECIMAL)), 0)`,
      })
      .from(stockTransferItems)
      .innerJoin(stockTransfers, eq(stockTransferItems.transferId, stockTransfers.id))
      .where(
        and(
          eq(stockTransfers.tenantId, tenantId),
          eq(stockTransferItems.itemId, itemId),
          eq(stockTransfers.fromWarehouseId, warehouseId),
          sql`${stockTransfers.status} IN ('approved', 'in_transit')`
        )
      )
    totalReserved += parseFloat(reservedFromTransfers[0]?.reservedQty || '0')
  }

  // Get stock from specific warehouse
  let current = 0
  if (warehouseId) {
    const [stockData] = await db
      .select({
        totalStock: sql<string>`COALESCE(${warehouseStock.currentStock}, '0')`,
      })
      .from(warehouseStock)
      .where(
        and(
          eq(warehouseStock.warehouseId, warehouseId),
          eq(warehouseStock.tenantId, tenantId),
          eq(warehouseStock.itemId, itemId)
        )
      )
    current = parseFloat(stockData?.totalStock || '0')
  } else {
    // Station 1.9b, B5: without a stock location the stock is read across the
    // company, so a scoped person reads only the warehouses of their own
    // branches.
    const [stockData] = await db
      .select({
        totalStock: sql<string>`COALESCE(SUM(CAST(${warehouseStock.currentStock} AS DECIMAL)), 0)`,
      })
      .from(warehouseStock)
      .innerJoin(warehouses, eq(warehouseStock.warehouseId, warehouses.id))
      .where(
        and(
          eq(warehouseStock.tenantId, tenantId),
          eq(warehouseStock.itemId, itemId),
          warehouseBranchFilter(scope, warehouses.branchId)
        )
      )
    current = parseFloat(stockData?.totalStock || '0')
  }

  return Math.max(0, current - totalReserved)
}

// Helper function to recalculate estimate totals using tax template system
async function recalculateEstimateTotals(db: TenantDb, estimateId: string, tenantId: string) {
  // The currency of the tenant decides the number of decimals of every amount below.
  const currency = await getTenantCurrency(db, tenantId)

  // Fetch all items for this estimate (the tenant and the parent are in
  // the predicate of the read, so a line of another estimate is never part
  // of the totals)
  const allItems = await db.query.insuranceEstimateItems.findMany({
    where: and(
      eq(insuranceEstimateItems.estimateId, estimateId),
      eq(insuranceEstimateItems.tenantId, tenantId),
    ),
  })

  // Build line items for original amounts (all items)
  const originalLineItems = allItems.map(item => ({
    itemId: item.itemId,
    lineTotal: moneyText(item.originalAmount, currency),
  }))

  // Build line items for approved amounts (only approved/price_adjusted items)
  const approvedLineItems = allItems
    .filter(item => ['approved', 'price_adjusted'].includes(item.status))
    .map(item => ({
      itemId: item.itemId,
      lineTotal: moneyText(item.approvedAmount || item.originalAmount, currency),
    }))

  // Calculate tax using templates for both original and approved amounts
  const originalTax = await recalculateDocumentTax(db, tenantId, originalLineItems, { type: 'sales' })
  const approvedTax = await recalculateDocumentTax(db, tenantId, approvedLineItems, { type: 'sales' })

  await db.update(insuranceEstimates)
    .set({
      originalSubtotal: toDbAmount(originalTax.subtotal, currency, { integerDigits: 11 }),
      originalTaxAmount: toDbAmount(originalTax.totalTax, currency, { integerDigits: 11 }),
      originalTotal: toDbAmount(originalTax.total, currency, { integerDigits: 11 }),
      // The tax breakdown is stored as decimal text, so a reader gets the same amount
      // back whatever wrote it.
      taxBreakdown: toTaxBreakdownJson(originalTax.taxBreakdown),
      approvedSubtotal: toDbAmount(approvedTax.subtotal, currency, { integerDigits: 11 }),
      approvedTaxAmount: toDbAmount(approvedTax.totalTax, currency, { integerDigits: 11 }),
      approvedTotal: toDbAmount(approvedTax.total, currency, { integerDigits: 11 }),
      updatedAt: new Date(),
    })
    .where(and(eq(insuranceEstimates.id, estimateId), eq(insuranceEstimates.tenantId, tenantId)))
}

// POST add item to estimate
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id: estimateId } = paramsParsed.data

  const result = await withAuthTenant(async (session, db) => {
    const permError = requirePermission(session, 'manageInsuranceEstimates')
    if (permError) return { error: permError }

    // Spec 007, review round 1 (R1-05): the estimate is locked for
    // update at its first read, and its lines are read after that lock,
    // inside this transaction.
    const estimate = await lockEstimateForUpdate(db, estimateId, session.user.tenantId)

    if (!estimate) {
      return { error: NextResponse.json({ error: 'Estimate not found' }, { status: 404 }) }
    }

      // Station 1.9b: a scoped person may change only the estimates of the
      // stock locations of their own branches. An estimate without a stock
      // location belongs to no branch, so only a company-wide person may
      // change it.
      const [estimateWarehouse] = estimate.warehouseId
        ? await db.select({ branchId: warehouses.branchId })
            .from(warehouses)
            .where(and(
              eq(warehouses.id, estimate.warehouseId),
              eq(warehouses.tenantId, session.user.tenantId)
            ))
            .limit(1)
        : []
      requireBranchAccess(scopeOf(session), estimateWarehouse?.branchId ?? null)

    const parsed = await validateBody(request, addEstimateItemSchema)
    if (!parsed.success) return { error: parsed.response }
    const { itemType, serviceTypeId, description, hours, rate, itemId, partName, quantity, unitPrice, expectedUpdatedAt } = parsed.data as {
      itemType: string; serviceTypeId?: string; description?: string; hours?: string; rate?: string
      itemId?: string; partName?: string; quantity?: string; unitPrice?: string; expectedUpdatedAt?: string
    }

    // Pre-validate amounts
    // The money amount itself is computed once the currency of the tenant is known.
    let parsedHours: number | null = null
    let parsedRate: number | null = null
    let parsedQuantity: number | null = null
    let parsedUnitPrice: number | null = null
    if (itemType === 'service') {
      if (!hours || !rate) {
        return { error: NextResponse.json({ error: 'Hours and rate are required for services' }, { status: 400 }) }
      }
      parsedHours = parseFloat(hours)
      parsedRate = parseFloat(rate)
      if (isNaN(parsedHours) || parsedHours <= 0) {
        return { error: NextResponse.json({ error: 'Hours must be a positive number' }, { status: 400 }) }
      }
      if (isNaN(parsedRate) || parsedRate < 0) {
        return { error: NextResponse.json({ error: 'Rate must be a non-negative number' }, { status: 400 }) }
      }
    } else {
      if (!quantity || !unitPrice) {
        return { error: NextResponse.json({ error: 'Quantity and unit price are required for parts' }, { status: 400 }) }
      }
      parsedQuantity = parseFloat(quantity)
      parsedUnitPrice = parseFloat(unitPrice)
      if (isNaN(parsedQuantity) || parsedQuantity <= 0) {
        return { error: NextResponse.json({ error: 'Quantity must be a positive number' }, { status: 400 }) }
      }
      if (isNaN(parsedUnitPrice) || parsedUnitPrice < 0) {
        return { error: NextResponse.json({ error: 'Unit price must be a non-negative number' }, { status: 400 }) }
      }
    }

    const quotaError = await requireQuota(session.user.tenantId, 'standard', undefined, db)
    if (quotaError) return { error: quotaError }

    // The currency of the tenant decides the number of decimals of every amount below.
    const currency = await getTenantCurrency(db, session.user.tenantId)

    // The currency is known now, so the price of the line is checked against it.
    const priceInput = itemType === 'service' ? parsedRate : parsedUnitPrice
    if (priceInput !== null) {
      const parsed = parseMoneyInput(toAmountText(priceInput), currency)
      if (!parsed.ok) {
        return { error: NextResponse.json(
          { error: `Price is not valid for ${currency}: ${parsed.reason}` },
          { status: 400 },
        ) }
      }
    }

    // The amount of the line is money: the hours or the quantity times the price,
    // rounded once at the currency's decimals.
    const amount = itemType === 'service'
      ? mulMoney(parsedHours ?? 0, parsedRate ?? 0, currency)
      : mulMoney(parsedQuantity ?? 0, parsedUnitPrice ?? 0, currency)

    // The money the line is stored in, or the reason the amount does not fit the column.
    let amountStored: string
    let rateStored: string | null
    let unitPriceStored: string | null
    try {
      amountStored = toDbAmount(amount, currency, { integerDigits: 11 })
      rateStored = rate ? toDbAmount(parsedRate ?? 0, currency, { integerDigits: 11 }) : null
      unitPriceStored = unitPrice ? toDbAmount(parsedUnitPrice ?? 0, currency, { integerDigits: 11 }) : null
    } catch (error) {
      if (error instanceof MoneyScaleError || error instanceof MoneyRangeError) {
        return { error: NextResponse.json({ error: error.message }, { status: 400 }) }
      }
      throw error
    }

    if (!['draft', 'rejected', 'partially_approved'].includes(estimate.status)) {
      return { error: NextResponse.json({ error: 'Cannot modify estimate in current status' }, { status: 400 }) }
    }

    // Issue #56: Optimistic locking - check parent estimate hasn't been modified
    if (expectedUpdatedAt) {
      const clientTime = new Date(expectedUpdatedAt).getTime()
      const serverTime = estimate.updatedAt ? new Date(estimate.updatedAt).getTime() : 0
      if (serverTime > clientTime) {
        return { error: NextResponse.json({ error: 'This estimate was modified by another user. Please refresh and try again.', code: 'CONFLICT' }, { status: 409 }) }
      }
    }

    // Spec 007, T052: every relationship the new line establishes or consumes
    // is checked before the inventory is read and before the line is written.
    // The line is inserted into this estimate and its totals are recalculated,
    // so the estimate is locked for update at its first read.
    const existingLines = await readEstimateLines(db, estimateId, session.user.tenantId)
    const supplied: TenantReference[] = []
    for (const line of existingLines) {
      if (line.itemId) supplied.push({ kind: 'item', id: line.itemId })
    }
    if (serviceTypeId) supplied.push({ kind: 'serviceType', id: serviceTypeId })
    if (itemId) supplied.push({ kind: 'item', id: itemId })
    if (estimate.warehouseId) supplied.push({ kind: 'warehouse', id: estimate.warehouseId })
    await assertReferencesAvailable(db, session, supplied)

    const nextSortOrder = existingLines.reduce((max, line) => Math.max(max, line.sortOrder), 0) + 1

    // Check stock for parts
    let stockWarning: string | undefined
    if (itemType === 'part' && itemId) {
      const item = await db.query.items.findFirst({
        where: and(eq(items.id, itemId), eq(items.tenantId, session.user.tenantId)),
      })
      if (item && item.trackStock) {
        const parsedQty = parseFloat(quantity!)
        // Issue #53: Always exclude current estimate's reservations to avoid double-counting
        const availableStock = await getAvailableStock(db, itemId, session.user.tenantId, estimate.warehouseId, estimateId, scopeOf(session))
        if (parsedQty > availableStock) {
          if (estimate.holdStock) {
            return { error: NextResponse.json({
              error: `Insufficient stock for ${item.name}. Available: ${availableStock.toFixed(0)}`,
              code: 'INSUFFICIENT_STOCK'
            }, { status: 400 }) }
          }
          stockWarning = `${item.name}: need ${parsedQty}, available ${availableStock}`
        }
      }
    }

    const [newItem] = await db.insert(insuranceEstimateItems).values({
      tenantId: session.user.tenantId,
      estimateId,
      itemType: itemType as 'service' | 'part',
      serviceTypeId: serviceTypeId || null,
      description: description || null,
      hours: hours ? String(hours) : null,
      rate: rateStored,
      itemId: itemId || null,
      partName: partName || null,
      quantity: quantity ? String(quantity) : null,
      unitPrice: unitPriceStored,
      originalAmount: amountStored,
      status: 'pending',
      sortOrder: nextSortOrder,
    }).returning()

    await recalculateEstimateTotals(db, estimateId, session.user.tenantId)

    const [updatedEstimate] = await db
      .select({ updatedAt: insuranceEstimates.updatedAt })
      .from(insuranceEstimates)
      .where(and(eq(insuranceEstimates.id, estimateId), eq(insuranceEstimates.tenantId, session.user.tenantId)))

    // Broadcast only (no activity log - parent save logs all changes)
    logAndBroadcast(session.user.tenantId, 'estimate', 'updated', estimateId, { userId: session.user.id })

    const responseData = { ...newItem, estimateUpdatedAt: updatedEstimate?.updatedAt }
    if (stockWarning) {
      return { data: { ...responseData, stockWarning } }
    }
    return { data: responseData }
  })

  if (!result) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if ('error' in result) {
    return result.error
  }
  return NextResponse.json(result.data)
  } catch (error) {
    // Spec 007: an unavailable supplied reference is the generic 400 of the
    // contract, whatever else the transaction did.
    const referenceRefusal = referenceErrorResponse(request, error)
    if (referenceRefusal) return referenceRefusal
    // Station 1.9b: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    throw error
  }
}

// PUT update item in estimate
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id: estimateId } = paramsParsed.data

  const result = await withAuthTenant(async (session, db) => {
    const permError = requirePermission(session, 'manageInsuranceEstimates')
    if (permError) return { error: permError }

    // Spec 007, review round 1 (R1-05): the estimate is locked for
    // update at its first read, and its lines are read after that lock,
    // inside this transaction.
    const estimate = await lockEstimateForUpdate(db, estimateId, session.user.tenantId)

    if (!estimate) {
      return { error: NextResponse.json({ error: 'Estimate not found' }, { status: 404 }) }
    }

      // Station 1.9b: a scoped person may change only the estimates of the
      // stock locations of their own branches. An estimate without a stock
      // location belongs to no branch, so only a company-wide person may
      // change it.
      const [estimateWarehouse] = estimate.warehouseId
        ? await db.select({ branchId: warehouses.branchId })
            .from(warehouses)
            .where(and(
              eq(warehouses.id, estimate.warehouseId),
              eq(warehouses.tenantId, session.user.tenantId)
            ))
            .limit(1)
        : []
      requireBranchAccess(scopeOf(session), estimateWarehouse?.branchId ?? null)

    const parsed = await validateBody(request, updateEstimateItemSchema)
    if (!parsed.success) return { error: parsed.response }
    const { itemId: estimateItemId, description, hours, rate, partName, quantity, unitPrice, status, approvedAmount, rejectionReason, assessorNotes, expectedUpdatedAt } = parsed.data as {
      itemId: string; description?: string; hours?: string; rate?: string; partName?: string
      quantity?: string; unitPrice?: string; status?: string; approvedAmount?: string
      rejectionReason?: string; assessorNotes?: string; expectedUpdatedAt?: string
    }

    // Pre-validate numeric fields
    if (hours !== undefined && hours !== null && hours !== '') {
      const parsedHours = parseFloat(hours)
      if (isNaN(parsedHours) || parsedHours <= 0) {
        return { error: NextResponse.json({ error: 'Hours must be a positive number' }, { status: 400 }) }
      }
    }
    if (rate !== undefined && rate !== null && rate !== '') {
      const parsedRate = parseFloat(rate)
      if (isNaN(parsedRate) || parsedRate < 0) {
        return { error: NextResponse.json({ error: 'Rate must be a non-negative number' }, { status: 400 }) }
      }
    }
    if (quantity !== undefined && quantity !== null && quantity !== '') {
      const parsedQuantity = parseFloat(quantity)
      if (isNaN(parsedQuantity) || parsedQuantity <= 0) {
        return { error: NextResponse.json({ error: 'Quantity must be a positive number' }, { status: 400 }) }
      }
    }
    if (unitPrice !== undefined && unitPrice !== null && unitPrice !== '') {
      const parsedUnitPrice = parseFloat(unitPrice)
      if (isNaN(parsedUnitPrice) || parsedUnitPrice < 0) {
        return { error: NextResponse.json({ error: 'Unit price must be a non-negative number' }, { status: 400 }) }
      }
    }

    // The currency of the tenant decides the number of decimals of every amount below.
    const currency = await getTenantCurrency(db, session.user.tenantId)

    // The currency is known now, so the prices of the line are checked against it.
    for (const [label, value] of [['Rate', rate], ['Unit price', unitPrice], ['Approved amount', approvedAmount]] as const) {
      if (value === undefined || value === null || value === '') continue
      const parsed = parseMoneyInput(toAmountText(value), currency)
      if (!parsed.ok) {
        return { error: NextResponse.json(
          { error: `${label} is not valid for ${currency}: ${parsed.reason}` },
          { status: 400 },
        ) }
      }
    }

    // Issue #56: Optimistic locking - check parent estimate hasn't been modified
    if (expectedUpdatedAt) {
      const clientTime = new Date(expectedUpdatedAt).getTime()
      const serverTime = estimate.updatedAt ? new Date(estimate.updatedAt).getTime() : 0
      if (serverTime > clientTime) {
        return { error: NextResponse.json({ error: 'This estimate was modified by another user. Please refresh and try again.', code: 'CONFLICT' }, { status: 409 }) }
      }
    }

    // Spec 007, T052: the supplied identifier is a line of THIS estimate.
    // The line and the totals of its estimate are written by this request:
    // the estimate is locked first, then the line.
    await assertReferencesAvailable(db, session, [
      { kind: 'insuranceEstimate', id: estimateId, lock: 'update' },
      { kind: 'estimateLine', id: estimateItemId, estimateId, lock: 'update' },
    ])

    const currentItem = await db.query.insuranceEstimateItems.findFirst({
      where: and(
        eq(insuranceEstimateItems.id, estimateItemId),
        eq(insuranceEstimateItems.estimateId, estimateId),
        eq(insuranceEstimateItems.tenantId, session.user.tenantId),
      ),
    })

    if (!currentItem) {
      return { error: NextResponse.json({ error: 'Item not found' }, { status: 404 }) }
    }

    // Spec 007, T052: the relationships the edit consumes are checked before
    // the status of the converted work order is read and before the totals are
    // recalculated from the inventory of every line of the estimate.
    const estimateLines = await readEstimateLines(db, estimateId, session.user.tenantId)
    const consumed: TenantReference[] = []
    if (currentItem.convertedToWorkOrderId) {
      consumed.push({ kind: 'workOrder', id: currentItem.convertedToWorkOrderId })
    }
    for (const line of estimateLines) {
      if (line.itemId) consumed.push({ kind: 'item', id: line.itemId })
    }
    if (estimate.warehouseId) consumed.push({ kind: 'warehouse', id: estimate.warehouseId })
    await assertReferencesAvailable(db, session, consumed)

    // Prevent editing converted items
    if (currentItem.convertedToWorkOrderId) {
      const linkedWorkOrder = await db.query.workOrders.findFirst({
        where: and(eq(workOrders.id, currentItem.convertedToWorkOrderId), eq(workOrders.tenantId, session.user.tenantId)),
      })
      if (linkedWorkOrder && linkedWorkOrder.status !== 'cancelled') {
        return { error: NextResponse.json({
          error: 'Cannot edit item converted to active work order',
          code: 'CONVERTED_ITEM'
        }, { status: 400 }) }
      }
    }

    const updateData: Record<string, unknown> = {}

    // The money of the line, or the reason the amount does not fit the column.
    // The amount of the line is money: the hours or the quantity times the price,
    // rounded once at the currency's decimals.
    let rateStored: string | null = null
    let unitPriceStored: string | null = null
    let originalAmountStored: string | null = null
    let approvedAmountStored: string | null = null
    try {
      if (rate !== undefined) rateStored = rate ? toDbAmount(rate, currency, { integerDigits: 11 }) : null
      if (unitPrice !== undefined) unitPriceStored = unitPrice ? toDbAmount(unitPrice, currency, { integerDigits: 11 }) : null

      if (currentItem.itemType === 'service' && (hours !== undefined || rate !== undefined)) {
        const newHours = hours !== undefined ? parseFloat(hours) : parseFloat(currentItem.hours || '0')
        const newRate = rate !== undefined ? parseFloat(rate) : parseFloat(currentItem.rate || '0')
        originalAmountStored = toDbAmount(
          mulMoney(newHours, newRate, currency),
          currency,
          { integerDigits: 11 },
        )
      }
      if (currentItem.itemType === 'part' && (quantity !== undefined || unitPrice !== undefined)) {
        const newQuantity = quantity !== undefined ? parseFloat(quantity) : parseFloat(currentItem.quantity || '0')
        const newUnitPrice = unitPrice !== undefined ? parseFloat(unitPrice) : parseFloat(currentItem.unitPrice || '0')
        originalAmountStored = toDbAmount(
          mulMoney(newQuantity, newUnitPrice, currency),
          currency,
          { integerDigits: 11 },
        )
      }
      if (approvedAmount !== undefined) approvedAmountStored = approvedAmount ? toDbAmount(approvedAmount, currency, { integerDigits: 11 }) : null
    } catch (error) {
      if (error instanceof MoneyScaleError || error instanceof MoneyRangeError) {
        return { error: NextResponse.json({ error: error.message }, { status: 400 }) }
      }
      throw error
    }

    if (['draft', 'rejected', 'partially_approved'].includes(estimate.status)) {
      if (description !== undefined) updateData.description = description || null
      if (hours !== undefined) updateData.hours = hours ? String(hours) : null
      if (rate !== undefined) updateData.rate = rateStored
      if (partName !== undefined) updateData.partName = partName || null

      // Stock validation for quantity changes
      if (quantity !== undefined && currentItem.itemType === 'part' && currentItem.itemId && estimate.holdStock) {
        const partItem = await db.query.items.findFirst({
          where: and(eq(items.id, currentItem.itemId), eq(items.tenantId, session.user.tenantId)),
        })
        if (partItem && partItem.trackStock) {
          const newQty = parseFloat(quantity)
          const currentQty = parseFloat(currentItem.quantity || '0')
          // Issue #53: Exclude current estimate's reservations to avoid double-counting
        const availableStock = await getAvailableStock(db, currentItem.itemId, session.user.tenantId, estimate.warehouseId, estimateId, scopeOf(session))
          const adjustedAvailable = availableStock + currentQty
          if (newQty > adjustedAvailable) {
            return { error: NextResponse.json({
              error: `Insufficient stock. Available: ${adjustedAvailable.toFixed(0)}`,
              code: 'INSUFFICIENT_STOCK'
            }, { status: 400 }) }
          }
        }
      }

      if (quantity !== undefined) updateData.quantity = quantity ? String(quantity) : null
      if (unitPrice !== undefined) updateData.unitPrice = unitPriceStored

      // The recalculated amount of the line.
      if (originalAmountStored !== null) updateData.originalAmount = originalAmountStored
    }

    // Approval fields
    const canUpdateApprovalFields = estimate.status === 'under_review' ||
      (['approved', 'partially_approved', 'rejected'].includes(estimate.status) &&
        ['pending', 'requires_reinspection', 'price_adjusted'].includes(currentItem.status))

    if (canUpdateApprovalFields) {
      if (status !== undefined) {
        const validStatuses = ['pending', 'approved', 'price_adjusted', 'rejected', 'requires_reinspection']
        if (!validStatuses.includes(status)) {
          return { error: NextResponse.json({ error: 'Invalid item status' }, { status: 400 }) }
        }
        updateData.status = status
        if (['approved', 'price_adjusted'].includes(status) && approvedAmount === undefined && !currentItem.approvedAmount) {
          updateData.approvedAmount = currentItem.originalAmount
        }
      }
      if (approvedAmount !== undefined) updateData.approvedAmount = approvedAmountStored
      if (rejectionReason !== undefined) updateData.rejectionReason = rejectionReason || null
      if (assessorNotes !== undefined) updateData.assessorNotes = assessorNotes || null
    } else if (status !== undefined || approvedAmount !== undefined) {
      return { error: NextResponse.json({ error: 'Cannot update approval fields in current status' }, { status: 400 }) }
    }

    if (Object.keys(updateData).length === 0) {
      return { error: NextResponse.json({ error: 'No valid fields to update' }, { status: 400 }) }
    }

    const [updated] = await db.update(insuranceEstimateItems)
      .set(updateData)
      .where(and(
        eq(insuranceEstimateItems.id, estimateItemId),
        eq(insuranceEstimateItems.estimateId, estimateId),
        eq(insuranceEstimateItems.tenantId, session.user.tenantId),
      ))
      .returning()

    if (!updated) {
      return { error: NextResponse.json({ error: 'Item not found' }, { status: 404 }) }
    }

    await recalculateEstimateTotals(db, estimateId, session.user.tenantId)

    const [updatedEstimate] = await db
      .select({ updatedAt: insuranceEstimates.updatedAt })
      .from(insuranceEstimates)
      .where(and(eq(insuranceEstimates.id, estimateId), eq(insuranceEstimates.tenantId, session.user.tenantId)))

    // Broadcast only (no activity log - parent save logs all changes)
    logAndBroadcast(session.user.tenantId, 'estimate', 'updated', estimateId, { userId: session.user.id })

    return { data: { ...updated, estimateUpdatedAt: updatedEstimate?.updatedAt } }
  })

  if (!result) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if ('error' in result) {
    return result.error
  }
  return NextResponse.json(result.data)
  } catch (error) {
    // Spec 007: an unavailable supplied reference is the generic 400 of the
    // contract, whatever else the transaction did.
    const referenceRefusal = referenceErrorResponse(request, error)
    if (referenceRefusal) return referenceRefusal
    // Station 1.9b: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    throw error
  }
}

// DELETE remove item from estimate
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id: estimateId } = paramsParsed.data
  const result = await withAuthTenant(async (session, db) => {
    const permError = requirePermission(session, 'manageInsuranceEstimates')
    if (permError) return { error: permError }

    // Spec 007, review round 1 (R1-05): the estimate is locked for
    // update at its first read, and its lines are read after that lock,
    // inside this transaction.
    const estimate = await lockEstimateForUpdate(db, estimateId, session.user.tenantId)

    if (!estimate) {
      return { error: NextResponse.json({ error: 'Estimate not found' }, { status: 404 }) }
    }

      // Station 1.9b: a scoped person may change only the estimates of the
      // stock locations of their own branches. An estimate without a stock
      // location belongs to no branch, so only a company-wide person may
      // change it.
      const [estimateWarehouse] = estimate.warehouseId
        ? await db.select({ branchId: warehouses.branchId })
            .from(warehouses)
            .where(and(
              eq(warehouses.id, estimate.warehouseId),
              eq(warehouses.tenantId, session.user.tenantId)
            ))
            .limit(1)
        : []
      requireBranchAccess(scopeOf(session), estimateWarehouse?.branchId ?? null)

    const { searchParams } = new URL(request.url)
    const itemId = searchParams.get('itemId')

    if (!itemId) {
      return { error: NextResponse.json({ error: 'Item ID is required' }, { status: 400 }) }
    }

    if (!['draft', 'rejected', 'partially_approved'].includes(estimate.status)) {
      return { error: NextResponse.json({ error: 'Cannot modify estimate in current status' }, { status: 400 }) }
    }

    // Spec 007, T052: the supplied identifier is a line of THIS estimate.
    // The line is removed and the totals of its estimate are recalculated:
    // the estimate is locked first, then the line.
    await assertReferencesAvailable(db, session, [
      { kind: 'insuranceEstimate', id: estimateId, lock: 'update' },
      { kind: 'estimateLine', id: itemId, estimateId, lock: 'update' },
    ])

    const itemToDelete = await db.query.insuranceEstimateItems.findFirst({
      where: and(
        eq(insuranceEstimateItems.id, itemId),
        eq(insuranceEstimateItems.estimateId, estimateId),
        eq(insuranceEstimateItems.tenantId, session.user.tenantId),
      ),
    })

    if (!itemToDelete) {
      return { error: NextResponse.json({ error: 'Item not found' }, { status: 404 }) }
    }

    // Spec 007, T052: the relationships the removal consumes are checked before
    // the status of the converted work order is read and before the totals are
    // recalculated from the inventory of the lines that stay.
    const estimateLines = await readEstimateLines(db, estimateId, session.user.tenantId)
    const consumed: TenantReference[] = []
    if (itemToDelete.convertedToWorkOrderId) {
      consumed.push({ kind: 'workOrder', id: itemToDelete.convertedToWorkOrderId })
    }
    for (const line of estimateLines) {
      if (line.itemId) consumed.push({ kind: 'item', id: line.itemId })
    }
    if (estimate.warehouseId) consumed.push({ kind: 'warehouse', id: estimate.warehouseId })
    await assertReferencesAvailable(db, session, consumed)

    // Issue #57: Ensure at least 1 item remains after deletion
    const [{ count: itemCount }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(insuranceEstimateItems)
      .where(and(
        eq(insuranceEstimateItems.estimateId, estimateId),
        eq(insuranceEstimateItems.tenantId, session.user.tenantId),
      ))
    if (Number(itemCount) <= 1) {
      return { error: NextResponse.json({ error: 'Cannot delete the last item. Estimates must have at least one item.' }, { status: 400 }) }
    }

    if (itemToDelete.convertedToWorkOrderId) {
      const linkedWorkOrder = await db.query.workOrders.findFirst({
        where: and(eq(workOrders.id, itemToDelete.convertedToWorkOrderId), eq(workOrders.tenantId, session.user.tenantId)),
      })
      if (linkedWorkOrder && linkedWorkOrder.status !== 'cancelled') {
        return { error: NextResponse.json({
          error: 'Cannot delete item converted to active work order',
          code: 'CONVERTED_ITEM'
        }, { status: 400 }) }
      }
    }

    const [deleted] = await db.delete(insuranceEstimateItems)
      .where(and(
        eq(insuranceEstimateItems.id, itemId),
        eq(insuranceEstimateItems.estimateId, estimateId),
        eq(insuranceEstimateItems.tenantId, session.user.tenantId),
      ))
      .returning()

    if (!deleted) {
      return { error: NextResponse.json({ error: 'Item not found' }, { status: 404 }) }
    }

    await recalculateEstimateTotals(db, estimateId, session.user.tenantId)

    const [updatedEstimate] = await db
      .select({ updatedAt: insuranceEstimates.updatedAt })
      .from(insuranceEstimates)
      .where(and(eq(insuranceEstimates.id, estimateId), eq(insuranceEstimates.tenantId, session.user.tenantId)))

    // Broadcast only (no activity log - parent save logs all changes)
    logAndBroadcast(session.user.tenantId, 'estimate', 'updated', estimateId, { userId: session.user.id })

    return { data: { success: true, estimateUpdatedAt: updatedEstimate?.updatedAt } }
  })

  if (!result) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if ('error' in result) {
    return result.error
  }
  return NextResponse.json(result.data)
  } catch (error) {
    // Spec 007: an unavailable supplied reference is the generic 400 of the
    // contract, whatever else the transaction did.
    const referenceRefusal = referenceErrorResponse(request, error)
    if (referenceRefusal) return referenceRefusal
    // Station 1.9b: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    throw error
  }
}
