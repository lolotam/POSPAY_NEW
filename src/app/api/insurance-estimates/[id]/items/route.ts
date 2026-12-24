import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenant, TenantDb } from '@/lib/db'
import { insuranceEstimates, insuranceEstimateItems, workOrders, workOrderParts, items, heldSales, warehouseStock, warehouses } from '@/lib/db/schema'
import { eq, and, sql } from 'drizzle-orm'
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
import { loadSaleStockReservations } from '@/lib/sales/stock-reservations'
import { readHeldLineBaseMills } from '@/lib/uom/availability'
import { uomError } from '@/lib/uom/errors'
import { uomErrorResponse } from '@/lib/uom/http'
import { exactRatioOfDecimal, parseAggregateBaseQuantityMills, parseBaseQuantityText, parseQuantity, requireInventoryQuantity } from '@/lib/uom/quantity'

/** The available count of a refusal or warning message: the clamped available base units, rounded to whole units. */
function availableText(availableMills: bigint): string {
  const clamped = availableMills > BigInt(0) ? availableMills : BigInt(0)
  return (Number(clamped) / 1000).toFixed(0)
}

/**
 * The exact base mills of a user-entered quantity: valid, non-negative and
 * exactly representable at three decimals. Unlike the stored-snapshot parser,
 * its refusals are user errors (UOM_QTY_*), which uomErrorResponse maps to
 * HTTP 400 instead of a snapshot integrity failure.
 */
function parseUserQuantityMills(quantity: string): bigint {
  return requireInventoryQuantity(exactRatioOfDecimal(parseQuantity(quantity))).mills
}

/**
 * T071 §5.4: the available base mills of one tracked item at one stock
 * location, keyed by the canonical item identifier of the database. The
 * stock row is locked first; the active commitments are read after the lock
 * through the shared T068 reader, inside the same transaction, so the
 * decision pairs the locked row with a fresh reading of the reservations.
 * The persistent `reserved_stock` column (the approved outbound transfers
 * among others) is subtracted once, and the shared reader answers work
 * orders, holds and holding estimates only, so no commitment is deducted
 * twice.
 */
async function lockStockAndLoadAvailableMills(db: TenantDb, tenantId: string, warehouseId: string, itemId: string): Promise<bigint> {
  const [stockRow] = await db
    .select({
      currentStock: warehouseStock.currentStock,
      reservedStock: warehouseStock.reservedStock,
    })
    .from(warehouseStock)
    .where(
      and(
        eq(warehouseStock.warehouseId, warehouseId),
        eq(warehouseStock.tenantId, tenantId),
        eq(warehouseStock.itemId, itemId)
      )
    )
    .for('update')

  const { snapshotMills } = await loadSaleStockReservations(db, { tenantId, warehouseId })
  const currentMills = parseBaseQuantityText(stockRow?.currentStock ?? '0').mills
  const reservedMills = parseBaseQuantityText(stockRow?.reservedStock ?? '0', { allowNegative: false }).mills
  const committedMills = snapshotMills.get(itemId) ?? BigInt(0)
  return currentMills - reservedMills - committedMills
}

/**
 * T071 §5.4: the available base mills of one tracked item when the estimate
 * carries no stock location, aggregated across the stock locations the
 * person may see, in the same shape as the scoped aggregate of the estimate
 * detail read. The stock and its persistent reservation are summed once over
 * the warehouses of the branches of the person, and the commitments are the
 * active work orders, the alive holds and the holding estimates of the
 * branches of the person, including the lines of this estimate: the demand
 * is judged on top of them. A scoped person never reaches this aggregate —
 * an estimate without a stock location is refused to them before it — so a
 * company person reads the company, exactly like the detail read.
 */
async function loadScopedAvailableMills(db: TenantDb, tenantId: string, itemId: string, scope: BranchScope): Promise<bigint> {
  let committedMills = BigInt(0)
  const addCommittedMills = (mills: bigint): void => {
    committedMills += mills
  }

  // 1. The stock and its persistent reservation, over the warehouses of the
  // branches of the person, counted once. Every row is validated by itself
  // (the single-row storage bound) and the sums accumulate as unbounded
  // bigints, so a sum of many rows never fails the bound of one row.
  const stockRows = await db
    .select({
      currentStock: warehouseStock.currentStock,
      reservedStock: warehouseStock.reservedStock,
    })
    .from(warehouseStock)
    .innerJoin(warehouses, and(eq(warehouseStock.warehouseId, warehouses.id), eq(warehouses.tenantId, tenantId)))
    .where(
      and(
        eq(warehouseStock.tenantId, tenantId),
        eq(warehouseStock.itemId, itemId),
        warehouseBranchFilter(scope, warehouses.branchId)
      )
    )
  let currentMills = BigInt(0)
  let reservedMills = BigInt(0)
  for (const row of stockRows) {
    currentMills += parseBaseQuantityText(row.currentStock).mills
    reservedMills += parseBaseQuantityText(row.reservedStock, { allowNegative: false }).mills
  }

  // 2. The parts of the active work orders of the branches of the person.
  const reservedFromWorkOrders = await db
    .select({
      reservedQty: sql<string>`COALESCE(SUM(CAST(${workOrderParts.quantity} AS DECIMAL)), 0)`,
    })
    .from(workOrderParts)
    .innerJoin(workOrders, and(eq(workOrderParts.workOrderId, workOrders.id), eq(workOrders.tenantId, tenantId)))
    .where(
      and(
        eq(workOrderParts.tenantId, tenantId),
        eq(workOrderParts.itemId, itemId),
        sql`${workOrders.status} IN ('draft', 'confirmed', 'in_progress', 'completed')`,
        branchFilter(scope, workOrders.branchId)
      )
    )
  addCommittedMills(parseAggregateBaseQuantityMills(reservedFromWorkOrders[0]?.reservedQty ?? '0', { allowNegative: false }))

  // 3. The holds that are still alive on the branches of the person.
  const heldSalesData = await db.query.heldSales.findMany({
    where: and(
      eq(heldSales.tenantId, tenantId),
      branchFilter(scope, heldSales.branchId),
      sql`${heldSales.expiresAt} > NOW()`
    ),
  })
  for (const held of heldSalesData) {
    const cartItems = held.cartItems as Array<Record<string, unknown>>
    if (!Array.isArray(cartItems)) {
      throw uomError('UOM_SNAPSHOT_INVALID', 'The held cart items must be an array')
    }
    for (const cartItem of cartItems) {
      if (typeof cartItem !== 'object' || cartItem === null || Array.isArray(cartItem)) {
        throw uomError('UOM_SNAPSHOT_INVALID', 'The held line must be an object')
      }
      const heldItemId = cartItem.itemId
      if (typeof heldItemId !== 'string' || heldItemId.length === 0 ||
        heldItemId.toLowerCase() !== itemId.toLowerCase()) continue
      addCommittedMills(readHeldLineBaseMills(cartItem))
    }
  }

  // 4. The estimates that hold their stock, of this company and including
  // the lines of this estimate: only the caller credits the one line it
  // replaces, once.
  const reservedFromEstimates = await db
    .select({
      reservedQty: sql<string>`COALESCE(SUM(CAST(${insuranceEstimateItems.quantity} AS DECIMAL)), 0)`,
    })
    .from(insuranceEstimateItems)
    .innerJoin(insuranceEstimates, and(eq(insuranceEstimateItems.estimateId, insuranceEstimates.id), eq(insuranceEstimates.tenantId, tenantId)))
    .where(
      and(
        eq(insuranceEstimateItems.tenantId, tenantId),
        eq(insuranceEstimateItems.itemId, itemId),
        eq(insuranceEstimates.holdStock, true),
        sql`${insuranceEstimates.status} NOT IN ('cancelled', 'work_order_created')`
      )
    )
  addCommittedMills(parseAggregateBaseQuantityMills(reservedFromEstimates[0]?.reservedQty ?? '0', { allowNegative: false }))

  return currentMills - reservedMills - committedMills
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
        // T071 §5.4: the whole addition is compared in exact base mills
        // against the canonical item identifier of the database. The active
        // work orders, the alive holds and the holding estimates include
        // every existing line of this estimate, so the addition is judged
        // with no credit: it replaces no commitment.
        const demandMills = parseUserQuantityMills(quantity!)
        const availableMills = estimate.warehouseId
          ? await lockStockAndLoadAvailableMills(db, session.user.tenantId, estimate.warehouseId, item.id)
          : await loadScopedAvailableMills(db, session.user.tenantId, item.id, scopeOf(session))
        if (demandMills > availableMills) {
          if (estimate.holdStock) {
            return { error: NextResponse.json({
              error: `Insufficient stock for ${item.name}. Available: ${availableText(availableMills)}`,
              code: 'INSUFFICIENT_STOCK'
            }, { status: 400 }) }
          }
          stockWarning = `${item.name}: need ${Number(demandMills) / 1000}, available ${availableText(availableMills)}`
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
    const uomRefusal = uomErrorResponse(error)
    if (uomRefusal) return uomRefusal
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

      // T071: the quantity of a part edit is validated for the exact-base
      // contract before any write or total, holding or not: a quantity that
      // cannot be stored at three decimals is refused, never rounded. The
      // validated mills are reused by the holding availability check below.
      const quantityEditMills = currentItem.itemType === 'part' && quantity
        ? parseUserQuantityMills(quantity)
        : null

      // Stock validation for quantity changes
      if (quantityEditMills !== null && currentItem.itemId && estimate.holdStock) {
        const partItem = await db.query.items.findFirst({
          where: and(eq(items.id, currentItem.itemId), eq(items.tenantId, session.user.tenantId)),
        })
        if (partItem && partItem.trackStock) {
          // T071 §5.4: the commitments include every line of this estimate,
          // the edited line among them. The credit returns the stored
          // quantity of the edited line exactly once — never the quantity of
          // a sibling line and never the new quantity — so a reduction frees
          // stock and a current deficit of the other lines still binds.
          const availableMills = estimate.warehouseId
            ? await lockStockAndLoadAvailableMills(db, session.user.tenantId, estimate.warehouseId, partItem.id)
            : await loadScopedAvailableMills(db, session.user.tenantId, partItem.id, scopeOf(session))
          const storedLineMills = parseBaseQuantityText(currentItem.quantity ?? '0', { allowNegative: false }).mills
          const adjustedMills = availableMills + storedLineMills
          if (quantityEditMills > adjustedMills) {
            return { error: NextResponse.json({
              error: `Insufficient stock. Available: ${availableText(adjustedMills)}`,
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
    const uomRefusal = uomErrorResponse(error)
    if (uomRefusal) return uomRefusal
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
