import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenantTransaction, TenantDb } from '@/lib/db'
import { workOrderParts, workOrders, items, heldSales, insuranceEstimates, insuranceEstimateItems, warehouseStock, stockTransfers, stockTransferItems, warehouses } from '@/lib/db/schema'
import { eq, and, inArray, sql } from 'drizzle-orm'
import { requirePermission } from '@/lib/auth/roles'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { MoneyRangeError, MoneyScaleError, addMoney, mulMoney, parseMoneyInput, subMoney, sumMoney, toDbAmount } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { moneyText, toAmountText } from '@/lib/utils/money-values'
import { calculateItemTaxForCurrency, aggregateTaxBreakdownForCurrency, type TaxBreakdownItem } from '@/lib/utils/tax-template'
import { toTaxBreakdownJson } from '@/lib/utils/tax-template'
import { resolveTaxTemplatesForItems, getDefaultTaxTemplate, getEffectiveTaxTemplate } from '@/lib/utils/tax-template-resolver'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { addWorkOrderPartSchema, updateWorkOrderPartSchema } from '@/lib/validation/schemas/work-orders'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { assertRowFoundInScope, branchFilter, scopeOf, warehouseBranchFilter, type BranchScope } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
// Helper function to get available stock for a specific warehouse
async function getAvailableStock(db: TenantDb, itemId: string, tenantId: string, warehouseId: string | null, excludeWorkOrderId: string | undefined, scope: BranchScope) {
  const item = await db.query.items.findFirst({
    where: eq(items.id, itemId),
  })

  if (!item) return 0

  let totalReserved = 0

  // 1. Reserved from non-invoiced/non-cancelled work orders in the SAME warehouse (excluding current work order if updating)
  const workOrderReservedWhere = warehouseId
    ? and(
        eq(workOrderParts.itemId, itemId),
        sql`${workOrders.status} IN ('draft', 'confirmed', 'in_progress', 'completed')`,
        eq(workOrders.warehouseId, warehouseId),
        excludeWorkOrderId ? sql`${workOrders.id} != ${excludeWorkOrderId}` : sql`1=1`
      )
    : and(
        eq(workOrderParts.itemId, itemId),
        sql`${workOrders.status} IN ('draft', 'confirmed', 'in_progress', 'completed')`,
        excludeWorkOrderId ? sql`${workOrders.id} != ${excludeWorkOrderId}` : sql`1=1`,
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
    .where(workOrderReservedWhere)
  totalReserved += parseFloat(reservedFromWorkOrders[0]?.reservedQty || '0')

  // 2. Reserved from non-expired held sales in the SAME warehouse (JSONB cart items)
  // Station 1.9b, B5: the warehouses of the branches of the person, read as a
  // subquery. A correlated reference to the outer table cannot be used here:
  // the relational API of drizzle aliases that table, and PostgreSQL refuses a
  // reference to the name it was given (42P01). A company-wide person gets no
  // predicate at all, so the query keeps its shape and a row without a stock
  // location stays visible.
  const scopedWarehouseIds = warehouseBranchFilter(scope, warehouses.branchId)
  const heldSalesBranch = scopedWarehouseIds
    ? inArray(heldSales.warehouseId, db.select({ id: warehouses.id }).from(warehouses).where(scopedWarehouseIds))
    : undefined
  const estimatesBranch = scopedWarehouseIds
    ? inArray(insuranceEstimates.warehouseId, db.select({ id: warehouses.id }).from(warehouses).where(scopedWarehouseIds))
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
    where: heldSalesWhere,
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

  // 3. Reserved from estimates with holdStock enabled in the SAME warehouse
  const estimatesReservedWhere = warehouseId
    ? and(
        eq(insuranceEstimateItems.itemId, itemId),
        eq(insuranceEstimates.holdStock, true),
        eq(insuranceEstimates.warehouseId, warehouseId),
        sql`${insuranceEstimates.status} NOT IN ('cancelled', 'work_order_created')`,
        sql`${insuranceEstimateItems.itemId} IS NOT NULL`
      )
    : and(
        eq(insuranceEstimateItems.itemId, itemId),
        eq(insuranceEstimates.holdStock, true),
        sql`${insuranceEstimates.status} NOT IN ('cancelled', 'work_order_created')`,
        sql`${insuranceEstimateItems.itemId} IS NOT NULL`,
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
    .where(estimatesReservedWhere)
  totalReserved += parseFloat(reservedFromEstimates[0]?.reservedQty || '0')

  // 4. Reserved from outbound stock transfers (approved/in_transit) from this warehouse
  if (warehouseId) {
    const reservedFromTransfers = await db
      .select({
        reservedQty: sql<string>`COALESCE(SUM(CAST(${stockTransferItems.quantity} AS DECIMAL)), 0)`,
      })
      .from(stockTransferItems)
      .innerJoin(stockTransfers, eq(stockTransferItems.transferId, stockTransfers.id))
      .where(
        and(
          eq(stockTransferItems.itemId, itemId),
          eq(stockTransfers.fromWarehouseId, warehouseId),
          sql`${stockTransfers.status} IN ('approved', 'in_transit')`
        )
      )
    totalReserved += parseFloat(reservedFromTransfers[0]?.reservedQty || '0')
  }

  // Get stock from specific warehouse (or aggregated if no warehouse specified)
  // Use FOR UPDATE lock when inside a transaction to prevent concurrent over-reservation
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
          eq(warehouseStock.itemId, itemId)
        )
      )
      .for('update')
    current = parseFloat(stockData?.totalStock || '0')
  } else {
    // Station 1.9b, B5: without a stock location the stock is read across the
    // company, so a scoped person reads only the warehouses of their own
    // branches. The rows are locked one by one: PostgreSQL refuses FOR UPDATE
    // on an aggregate, so the sum is computed here.
    const stockRows = await db
      .select({ currentStock: warehouseStock.currentStock })
      .from(warehouseStock)
      .innerJoin(warehouses, eq(warehouseStock.warehouseId, warehouses.id))
      .where(
        and(
          eq(warehouseStock.itemId, itemId),
          warehouseBranchFilter(scope, warehouses.branchId)
        )
      )
      .for('update', { of: warehouseStock })
    current = stockRows.reduce((sum, row) => sum + parseFloat(row.currentStock || '0'), 0)
  }

  return Math.max(0, current - totalReserved)
}

// Helper function to recalculate work order totals (optimized - single query)
async function recalculateWorkOrderTotals(db: TenantDb, workOrderId: string, tenantId: string, scope: BranchScope) {
  // The currency of the tenant decides the number of decimals of every amount below.
  const currency = await getTenantCurrency(db, tenantId)

  // Get line-level data for per-item tax calculation
  const parts = await db.query.workOrderParts.findMany({
    where: eq(workOrderParts.workOrderId, workOrderId),
    columns: { itemId: true, total: true },
  })

  const [servicesResult] = await db
    .select({
      servicesTotal: sql<string>`COALESCE(SUM(CAST(amount AS DECIMAL)), 0)`,
    })
    .from(sql`work_order_services`)
    .where(sql`work_order_id = ${workOrderId} AND tenant_id = ${tenantId}`)

  // The subtotal is money: the lines are summed exactly at the currency's decimals.
  const servicesTotal = moneyText(servicesResult?.servicesTotal || '0', currency)
  const partsTotal = sumMoney(parts.map(p => moneyText(p.total, currency)), currency)
  const subtotal = addMoney(servicesTotal, partsTotal, currency)

  // Per-item tax calculation using tax templates
  const defaultTemplate = await getDefaultTaxTemplate(db, tenantId)
  const partItemIds = parts.map(p => p.itemId).filter(Boolean)
  const itemTemplateMap = partItemIds.length > 0
    ? await resolveTaxTemplatesForItems(db, partItemIds)
    : new Map()

  const allBreakdowns: TaxBreakdownItem[][] = []
  const taxAmounts: string[] = []

  // Tax on parts (per-item template)
  for (const part of parts) {
    const lineTotal = moneyText(part.total, currency)
    if (Number(lineTotal) <= 0) continue
    const template = getEffectiveTaxTemplate(itemTemplateMap, part.itemId, defaultTemplate)
    const taxResult = calculateItemTaxForCurrency(lineTotal, currency, template)
    taxAmounts.push(moneyText(taxResult.totalTax, currency))
    if (taxResult.breakdown.length > 0) allBreakdowns.push(taxResult.breakdown)
  }

  // Tax on services (default template only — services have no itemId)
  if (Number(servicesTotal) > 0) {
    const taxResult = calculateItemTaxForCurrency(servicesTotal, currency, defaultTemplate)
    taxAmounts.push(moneyText(taxResult.totalTax, currency))
    if (taxResult.breakdown.length > 0) allBreakdowns.push(taxResult.breakdown)
  }

  const totalTax = sumMoney(taxAmounts, currency)
  const taxBreakdown = allBreakdowns.length > 0 ? aggregateTaxBreakdownForCurrency(allBreakdowns, currency) : null

  // Determine total: inclusive tax is already in subtotal, only add exclusive
  const exclusiveTax = sumMoney(
    (taxBreakdown || []).filter(b => !b.includedInPrice).map(b => moneyText(b.amount, currency)),
    currency,
  )
  const total = addMoney(subtotal, exclusiveTax, currency)

  // Station 1.9, K6: the work order is a row of a branch, so the branch it
  // carries has to be inside the scope of the person before it is written.
  const [workOrder] = await db
    .select({ id: workOrders.id, branchId: workOrders.branchId })
    .from(workOrders)
    .where(and(
      eq(workOrders.id, workOrderId),
      eq(workOrders.tenantId, tenantId),
    ))
    .limit(1)

  assertRowFoundInScope(scope, workOrder ?? null)

  await db.update(workOrders)
    .set({
      subtotal: toDbAmount(subtotal, currency, { integerDigits: 11 }),
      taxAmount: toDbAmount(totalTax, currency, { integerDigits: 11 }),
      // The tax breakdown is stored as decimal text, so a reader gets the same amount
      // back whatever wrote it.
      taxBreakdown: toTaxBreakdownJson(taxBreakdown),
      total: toDbAmount(total, currency, { integerDigits: 11 }),
      updatedAt: new Date(),
    })
    .where(eq(workOrders.id, workOrderId))
}

// POST add part to work order
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id: workOrderId } = paramsParsed.data

  const parsed = await validateBody(request, addWorkOrderPartSchema)
  if (!parsed.success) return parsed.response
  const { itemId, quantity: parsedQuantity, unitPrice } = parsed.data

  // Use transaction for stock locking
  const result = await withAuthTenantTransaction(async (session, db) => {
    // W8: Check permission
    const permError = requirePermission(session, 'manageWorkOrders')
    if (permError) return { error: permError }

    const quotaError = await requireQuota(session.user.tenantId, 'standard')
    if (quotaError) return { error: quotaError }

    // The currency of the tenant decides the number of decimals of every amount below.
    const currency = await getTenantCurrency(db, session.user.tenantId)

    // The currency is known now, so the unit price is checked against it.
    if (unitPrice !== undefined) {
      const parsed = parseMoneyInput(toAmountText(unitPrice), currency)
      if (!parsed.ok) {
        return { error: NextResponse.json(
          { error: `Unit price is not valid for ${currency}: ${parsed.reason}` },
          { status: 400 },
        ) }
      }
    }

    // Lock work order with FOR UPDATE to prevent concurrent part additions from producing incorrect totals
    const [workOrder] = await db
      .select()
      .from(workOrders)
      .where(eq(workOrders.id, workOrderId))
      .for('update')

    // Station 1.9b, B27: fail when RLS hides the work order.
    assertRowFoundInScope(scopeOf(session), workOrder)

    // Check if work order can be modified (checked after lock)
    if (['invoiced', 'cancelled'].includes(workOrder.status)) {
      return { error: NextResponse.json({ error: 'Cannot modify invoiced or cancelled work orders' }, { status: 400 }) }
    }

    // Get item details
    const item = await db.query.items.findFirst({
      where: eq(items.id, itemId),
    })

    if (!item) {
      return { error: NextResponse.json({ error: 'Item not found' }, { status: 404 }) }
    }

    // Check stock if tracked
    if (item.trackStock && workOrder.warehouseId) {
      const availableStock = await getAvailableStock(db, itemId, session.user.tenantId, workOrder.warehouseId, workOrderId, scopeOf(session))
      if (parsedQuantity > availableStock) {
        return { error: NextResponse.json({
          error: `Insufficient stock. Available: ${availableStock.toFixed(0)}`
        }, { status: 400 }) }
      }
    }

    // The price of the part is money: the one of the request or the selling price of the
    // item, read at the currency's decimals.
    const price = unitPrice !== undefined
      ? moneyText(unitPrice, currency)
      : moneyText(item.sellingPrice, currency)

    // Check for existing part with SAME itemId AND SAME price (combine quantities)
    const existingParts = await db
      .select()
      .from(workOrderParts)
      .where(
        and(
          eq(workOrderParts.workOrderId, workOrderId),
          eq(workOrderParts.itemId, itemId)
        )
      )

    // Find a part with matching price
    const matchingPart = existingParts.find(p =>
      Math.abs(Number(moneyText(p.unitPrice, currency)) - Number(price)) < 0.001
    )

    let resultPart
    if (matchingPart) {
      // Combine quantities (preserve existing discount)
      const newQty = parseFloat(matchingPart.quantity) + parsedQuantity
      const existingDiscount = moneyText(matchingPart.discount || '0', currency)
      // The total of the line is money: the price times the quantity minus the discount.
      const newTotal = subMoney(mulMoney(price, newQty, currency), existingDiscount, currency)

      const [updated] = await db.update(workOrderParts)
        .set({
          quantity: String(newQty),
          total: toDbAmount(newTotal, currency, { integerDigits: 11 }),
        })
        .where(eq(workOrderParts.id, matchingPart.id))
        .returning()

      resultPart = { ...updated, combined: true }
    } else {
      // Create new line
      const total = mulMoney(price, parsedQuantity, currency)
      const [part] = await db.insert(workOrderParts).values({
        tenantId: session.user.tenantId,
        workOrderId,
        itemId,
        quantity: String(parsedQuantity),
        unitPrice: toDbAmount(price, currency, { integerDigits: 11 }),
        total: toDbAmount(total, currency, { integerDigits: 11 }),
        coreCharge: item.coreCharge != null
          ? toDbAmount(item.coreCharge, currency, { integerDigits: 11 })
          : null,
      }).returning()

      resultPart = part
    }

    // Recalculate work order totals
    await recalculateWorkOrderTotals(db, workOrderId, session.user.tenantId, scopeOf(session))

    // Get the updated work order's updatedAt
    const [updatedWorkOrder] = await db
      .select({ updatedAt: workOrders.updatedAt })
      .from(workOrders)
      .where(eq(workOrders.id, workOrderId))

    // The branch of the warehouse the stock of this work order belongs to.
    const [stockWarehouse] = workOrder.warehouseId
      ? await db
          .select({ branchId: warehouses.branchId })
          .from(warehouses)
          .where(eq(warehouses.id, workOrder.warehouseId))
          .limit(1)
      : []
    // Broadcast work order update + stock change
    logAndBroadcast(session.user.tenantId, 'work-order', 'updated', workOrderId, { userId: session.user.id, branchIds: [workOrder.branchId] })
    // A work order without a warehouse has no branch-bound stock to announce.
    if (stockWarehouse?.branchId) {
      logAndBroadcast(session.user.tenantId, 'warehouse-stock', 'updated', '', { userId: session.user.id, branchIds: [stockWarehouse.branchId] })
    }

    return { data: { ...resultPart, workOrderUpdatedAt: updatedWorkOrder?.updatedAt } }
  }).catch((error) => {
    // Station 1.9: a branch outside the scope of the person is a 403, not a
    // server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return { error: refusal }

    // A money value that does not fit the money column is a bad request, not a server fault.
    if (error instanceof MoneyScaleError || error instanceof MoneyRangeError) {
      return { error: NextResponse.json({ error: error.message }, { status: 400 }) }
    }
    throw error
  })

  if (!result) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if ('error' in result) {
    return result.error
  }
  return NextResponse.json(result.data)
}

// PUT update part in work order
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id: workOrderId } = paramsParsed.data

  const parsed = await validateBody(request, updateWorkOrderPartSchema)
  if (!parsed.success) return parsed.response
  const { partId, quantity: parsedQuantity, unitPrice: parsedUnitPrice, expectedUpdatedAt } = parsed.data

  // Use transaction to ensure part update + total recalculation are atomic
  const result = await withAuthTenantTransaction(async (session, db) => {
    // W8: Check permission
    const permError = requirePermission(session, 'manageWorkOrders')
    if (permError) return { error: permError }

    // The currency of the tenant decides the number of decimals of every amount below.
    const currency = await getTenantCurrency(db, session.user.tenantId)

    // The currency is known now, so the unit price is checked against it.
    if (parsedUnitPrice !== undefined) {
      const parsed = parseMoneyInput(toAmountText(parsedUnitPrice), currency)
      if (!parsed.ok) {
        return { error: NextResponse.json(
          { error: `Unit price is not valid for ${currency}: ${parsed.reason}` },
          { status: 400 },
        ) }
      }
    }

    // Lock work order with FOR UPDATE to prevent concurrent modifications from producing incorrect totals
    const [workOrder] = await db
      .select()
      .from(workOrders)
      .where(eq(workOrders.id, workOrderId))
      .for('update')

    // Station 1.9b, B27: fail when RLS hides the work order.
    assertRowFoundInScope(scopeOf(session), workOrder)

    // Optimistic locking (checked after lock)
    if (expectedUpdatedAt) {
      const clientUpdatedAt = new Date(expectedUpdatedAt).getTime()
      const serverUpdatedAt = workOrder.updatedAt ? new Date(workOrder.updatedAt).getTime() : 0
      if (serverUpdatedAt > clientUpdatedAt) {
        return { error: NextResponse.json({
          error: 'This work order was modified by another user. Please refresh and try again.',
          code: 'CONFLICT'
        }, { status: 409 }) }
      }
    }

    // Check if work order can be modified (checked after lock)
    if (['invoiced', 'cancelled'].includes(workOrder.status)) {
      return { error: NextResponse.json({ error: 'Cannot modify invoiced or cancelled work orders' }, { status: 400 }) }
    }

    // Get the current part
    const currentPart = await db.query.workOrderParts.findFirst({
      where: and(
        eq(workOrderParts.id, partId),
        eq(workOrderParts.workOrderId, workOrderId)
      ),
    })

    if (!currentPart) {
      return { error: NextResponse.json({ error: 'Part not found' }, { status: 404 }) }
    }

    // Check stock for increased quantity
    const currentQty = parseFloat(currentPart.quantity)
    if (parsedQuantity > currentQty && currentPart.itemId) {
      const additionalNeeded = parsedQuantity - currentQty
      const availableStock = await getAvailableStock(db, currentPart.itemId, session.user.tenantId, workOrder.warehouseId, workOrderId, scopeOf(session))
      if (additionalNeeded > availableStock) {
        return { error: NextResponse.json({
          error: `Insufficient stock. Available: ${availableStock.toFixed(0)}`
        }, { status: 400 }) }
      }
    }

    const existingDiscount = moneyText(currentPart.discount || '0', currency)
    // The total of the line is money: the price times the quantity minus the discount.
    const total = subMoney(mulMoney(parsedUnitPrice, parsedQuantity, currency), existingDiscount, currency)

    const [updated] = await db.update(workOrderParts)
      .set({
        quantity: String(parsedQuantity),
        unitPrice: toDbAmount(parsedUnitPrice, currency, { integerDigits: 11 }),
        total: toDbAmount(total, currency, { integerDigits: 11 }),
      })
      .where(and(
        eq(workOrderParts.id, partId),
        eq(workOrderParts.workOrderId, workOrderId),
      ))
      .returning()

    if (!updated) {
      return { error: NextResponse.json({ error: 'Part not found' }, { status: 404 }) }
    }

    // Recalculate work order totals (inside transaction with work order locked)
    await recalculateWorkOrderTotals(db, workOrderId, session.user.tenantId, scopeOf(session))

    // Get the updated work order's updatedAt
    const [updatedWorkOrder] = await db
      .select({ updatedAt: workOrders.updatedAt })
      .from(workOrders)
      .where(eq(workOrders.id, workOrderId))

    // The branch of the warehouse the stock of this work order belongs to.
    const [stockWarehouse] = workOrder.warehouseId
      ? await db
          .select({ branchId: warehouses.branchId })
          .from(warehouses)
          .where(eq(warehouses.id, workOrder.warehouseId))
          .limit(1)
      : []
    // Broadcast work order update + stock change
    logAndBroadcast(session.user.tenantId, 'work-order', 'updated', workOrderId, { userId: session.user.id, branchIds: [workOrder.branchId] })
    // A work order without a warehouse has no branch-bound stock to announce.
    if (stockWarehouse?.branchId) {
      logAndBroadcast(session.user.tenantId, 'warehouse-stock', 'updated', '', { userId: session.user.id, branchIds: [stockWarehouse.branchId] })
    }

    return { data: { ...updated, workOrderUpdatedAt: updatedWorkOrder?.updatedAt } }
  }).catch((error) => {
    // Station 1.9: a branch outside the scope of the person is a 403, not a
    // server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return { error: refusal }

    // A money value that does not fit the money column is a bad request, not a server fault.
    if (error instanceof MoneyScaleError || error instanceof MoneyRangeError) {
      return { error: NextResponse.json({ error: error.message }, { status: 400 }) }
    }
    throw error
  })

  if (!result) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if ('error' in result) {
    return result.error
  }
  return NextResponse.json(result.data)
}

// DELETE remove part from work order
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id: workOrderId } = paramsParsed.data
  const { searchParams } = new URL(request.url)
  const partId = searchParams.get('partId')

  if (!partId) {
    return NextResponse.json({ error: 'Part ID is required' }, { status: 400 })
  }

  // Use transaction to ensure part deletion + total recalculation are atomic
  const result = await withAuthTenantTransaction(async (session, db) => {
    // W8: Check permission
    const permError = requirePermission(session, 'manageWorkOrders')
    if (permError) return { error: permError }

    // Lock work order with FOR UPDATE to prevent concurrent modifications from producing incorrect totals
    const [workOrder] = await db
      .select()
      .from(workOrders)
      .where(eq(workOrders.id, workOrderId))
      .for('update')

    // Station 1.9b, B27: fail when RLS hides the work order.
    assertRowFoundInScope(scopeOf(session), workOrder)

    // Check if work order can be modified (checked after lock)
    if (['invoiced', 'cancelled'].includes(workOrder.status)) {
      return { error: NextResponse.json({ error: 'Cannot modify invoiced or cancelled work orders' }, { status: 400 }) }
    }

    const [deleted] = await db.delete(workOrderParts)
      .where(and(
        eq(workOrderParts.id, partId),
        eq(workOrderParts.workOrderId, workOrderId),
      ))
      .returning()

    if (!deleted) {
      return { error: NextResponse.json({ error: 'Part not found' }, { status: 404 }) }
    }

    // Recalculate work order totals (inside transaction with work order locked)
    await recalculateWorkOrderTotals(db, workOrderId, session.user.tenantId, scopeOf(session))

    // Get the updated work order's updatedAt
    const [updatedWorkOrder] = await db
      .select({ updatedAt: workOrders.updatedAt })
      .from(workOrders)
      .where(eq(workOrders.id, workOrderId))

    // The branch of the warehouse the stock of this work order belongs to.
    const [stockWarehouse] = workOrder.warehouseId
      ? await db
          .select({ branchId: warehouses.branchId })
          .from(warehouses)
          .where(eq(warehouses.id, workOrder.warehouseId))
          .limit(1)
      : []
    // Broadcast work order update + stock change
    logAndBroadcast(session.user.tenantId, 'work-order', 'updated', workOrderId, { userId: session.user.id, branchIds: [workOrder.branchId] })
    // A work order without a warehouse has no branch-bound stock to announce.
    if (stockWarehouse?.branchId) {
      logAndBroadcast(session.user.tenantId, 'warehouse-stock', 'updated', '', { userId: session.user.id, branchIds: [stockWarehouse.branchId] })
    }

    return { data: { success: true, workOrderUpdatedAt: updatedWorkOrder?.updatedAt } }
  }).catch((error) => {
    // Station 1.9: a branch outside the scope of the person is a 403, not a
    // server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return { error: refusal }

    // A money value that does not fit the money column is a bad request, not a server fault.
    if (error instanceof MoneyScaleError || error instanceof MoneyRangeError) {
      return { error: NextResponse.json({ error: error.message }, { status: 400 }) }
    }
    throw error
  })

  if (!result) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if ('error' in result) {
    return result.error
  }
  return NextResponse.json(result.data)
}
