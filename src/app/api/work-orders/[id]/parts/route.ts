import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenantTransaction, TenantDb } from '@/lib/db'
import { workOrderParts, workOrders, items, heldSales, insuranceEstimates, insuranceEstimateItems, warehouseStock, warehouses } from '@/lib/db/schema'
import { eq, and, asc, inArray, ne, sql } from 'drizzle-orm'
import { requirePermission } from '@/lib/auth/roles'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { MoneyRangeError, MoneyScaleError, mulMoney, parseMoneyInput, subMoney, toDbAmount } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { moneyText, toAmountText } from '@/lib/utils/money-values'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { addWorkOrderPartSchema, updateWorkOrderPartSchema } from '@/lib/validation/schemas/work-orders'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { assertRowFoundInScope, branchFilter, scopeOf, warehouseBranchFilter, type BranchScope } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { recalculateWorkOrderTotals } from '@/lib/work-orders/server-totals'
import { assertReferencesAvailable, referenceErrorResponse, type TenantReference } from '@/lib/validation/tenant-references'
import { loadSaleStockReservations } from '@/lib/sales/stock-reservations'
import { parseAggregateBaseQuantityMills, parseBaseQuantityText, parseQuantity, exactRatioOfDecimal, requireInventoryQuantity } from '@/lib/uom/quantity'
import { readHeldLineBaseMills } from '@/lib/uom/availability'
import { uomError } from '@/lib/uom/errors'
import { uomErrorResponse } from '@/lib/uom/http'
/**
 * T071 §5.4 + audit HIGH #4: the available stock of one tracked item when the
 * work order carries no stock location, in exact base mills, across the stock
 * locations the person may see — the same shape as the scoped aggregate of the
 * estimate reads. The stock rows are locked first (FOR UPDATE), and the
 * balance is the current stock minus the persistent `reserved_stock` column
 * (the approved transfers among others), minus the commitments: the active
 * work orders of the branches of the person — every active order stays
 * subtracted except the single line being edited (`excludePartId`), so the
 * sibling lines of the same order remain committed and the final target
 * quantity is compared against the available balance —, the
 * estimates that hold their stock, and the alive holds, read with the
 * exact held-line parser so a corrupt hold refuses the request instead of
 * being counted as zero.
 */
async function loadCompanyWideAvailableMills(db: TenantDb, tenantId: string, itemId: string, excludePartId: string, scope: BranchScope): Promise<bigint> {
  // 1. The stock and its persistent reservation over the visible stock
  // locations, locked one by one: PostgreSQL refuses FOR UPDATE on an
  // aggregate, so the sum is computed here.
  const stockRows = await db
    .select({ currentStock: warehouseStock.currentStock, reservedStock: warehouseStock.reservedStock })
    .from(warehouseStock)
    .innerJoin(warehouses, and(eq(warehouseStock.warehouseId, warehouses.id), eq(warehouses.tenantId, tenantId)))
    .where(
      and(
        eq(warehouseStock.tenantId, tenantId),
        eq(warehouseStock.itemId, itemId),
        warehouseBranchFilter(scope, warehouses.branchId)
      )
    )
    .orderBy(asc(warehouseStock.itemId), asc(warehouseStock.warehouseId))
    .for('update', { of: warehouseStock })
  let availableMills = BigInt(0)
  for (const row of stockRows) {
    availableMills += parseBaseQuantityText(row.currentStock ?? '0').mills
    availableMills -= parseBaseQuantityText(row.reservedStock ?? '0', { allowNegative: false }).mills
  }

  // 2. Reserved from non-invoiced/non-cancelled work orders of the branches
  // of the person. Only the single line being edited (`excludePartId`) is
  // excluded: every sibling line of the same work order and every other
  // active work order stays subtracted, so the caller compares the final
  // target quantity against the available balance (not an increment alone).
  const workOrderReservedWhere = and(
    eq(workOrderParts.itemId, itemId),
    ne(workOrderParts.id, excludePartId),
    sql`${workOrders.status} IN ('draft', 'confirmed', 'in_progress', 'completed')`,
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
    .innerJoin(workOrders, and(eq(workOrderParts.workOrderId, workOrders.id), eq(workOrders.tenantId, tenantId)))
    .where(and(eq(workOrderParts.tenantId, tenantId), workOrderReservedWhere))
  availableMills -= parseAggregateBaseQuantityMills(reservedFromWorkOrders[0]?.reservedQty ?? '0', { allowNegative: false })

  // 3. Reserved from non-expired held sales of the visible stock locations
  // (JSONB cart items). Station 1.9b, B5: the warehouses of the branches of
  // the person, read as a subquery. A correlated reference to the outer table
  // cannot be used here: the relational API of drizzle aliases that table,
  // and PostgreSQL refuses a reference to the name it was given (42P01). A
  // company-wide person gets no predicate at all, so the query keeps its
  // shape and a row without a stock location stays visible.
  const scopedWarehouseIds = warehouseBranchFilter(scope, warehouses.branchId)
  const heldSalesBranch = scopedWarehouseIds
    ? inArray(heldSales.warehouseId, db.select({ id: warehouses.id }).from(warehouses).where(and(eq(warehouses.tenantId, tenantId), scopedWarehouseIds)))
    : undefined
  const estimatesBranch = scopedWarehouseIds
    ? inArray(insuranceEstimates.warehouseId, db.select({ id: warehouses.id }).from(warehouses).where(and(eq(warehouses.tenantId, tenantId), scopedWarehouseIds)))
    : undefined

  const heldSalesData = await db.query.heldSales.findMany({
    where: and(
      eq(heldSales.tenantId, tenantId),
      sql`${heldSales.expiresAt} > NOW()`,
      // A hold of a stock location of another branch, and a hold without a
      // stock location, are not part of the available stock of a scoped person.
      heldSalesBranch
    ),
  })
  for (const held of heldSalesData) {
    const cartItems = held.cartItems as unknown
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
      availableMills -= readHeldLineBaseMills(cartItem)
    }
  }

  // 4. Reserved from estimates with holdStock enabled, of the visible stock
  // locations. An estimate of a stock location of another branch, and an
  // estimate without a stock location, are not part of the available stock
  // of a scoped person.
  const reservedFromEstimates = await db
    .select({
      reservedQty: sql<string>`COALESCE(SUM(CAST(${insuranceEstimateItems.quantity} AS DECIMAL)), 0)`,
    })
    .from(insuranceEstimateItems)
    .innerJoin(insuranceEstimates, and(eq(insuranceEstimateItems.estimateId, insuranceEstimates.id), eq(insuranceEstimates.tenantId, tenantId)))
    .where(and(
      eq(insuranceEstimateItems.tenantId, tenantId),
      eq(insuranceEstimateItems.itemId, itemId),
      eq(insuranceEstimates.holdStock, true),
      sql`${insuranceEstimates.status} NOT IN ('cancelled', 'work_order_created')`,
      sql`${insuranceEstimateItems.itemId} IS NOT NULL`,
      estimatesBranch
    ))
  availableMills -= parseAggregateBaseQuantityMills(reservedFromEstimates[0]?.reservedQty ?? '0', { allowNegative: false })

  return availableMills
}

/**
 * T071 §5.4: the available stock of one tracked item at one stock location, in
 * exact base mills, keyed by the canonical item identifier of the database.
 * The stock row is locked first; the active commitments are read after the
 * lock through the shared T068 reader, inside the same transaction, so the
 * decision pairs the locked row with a fresh reading of the reservations.
 * The persistent `reserved_stock` column (the approved transfers among
 * others) is subtracted once, and the shared reader answers work orders,
 * holds and estimates only, so no commitment is deducted twice.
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

/** The available count of the refusal message: the clamped available base units, formatted with the legacy toFixed(0) rounding. */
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
function parseUserQuantityMills(quantity: number): bigint {
  return requireInventoryQuantity(exactRatioOfDecimal(parseQuantity(String(quantity)))).mills
}

// POST add part to work order
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id: workOrderId } = paramsParsed.data

  const result = await withAuthTenantTransaction(async (session, db) => {
    // W8: Check permission
    const permError = requirePermission(session, 'manageWorkOrders')
    if (permError) return { error: permError }

    const quotaError = await requireQuota(session.user.tenantId, 'standard', undefined, db)
    if (quotaError) return { error: quotaError }

    // Lock work order with FOR UPDATE to prevent concurrent part additions from producing incorrect totals
    const [workOrder] = await db
      .select()
      .from(workOrders)
      .where(and(eq(workOrders.id, workOrderId), eq(workOrders.tenantId, session.user.tenantId)))
      .for('update')

    // Station 1.9b, B27: fail when RLS hides the work order.
    assertRowFoundInScope(scopeOf(session), workOrder)

    const parsed = await validateBody(request, addWorkOrderPartSchema)
    if (!parsed.success) return { error: parsed.response }
    const { itemId, quantity: parsedQuantity, unitPrice } = parsed.data

    // T071 §5.4: the quantity of the request is a user quantity, so it must be
    // exactly representable at three decimals before anything is written. A
    // refusal here is a user error, mapped to 400 UOM_QTY_NOT_REPRESENTABLE.
    const demandMills = parseUserQuantityMills(parsedQuantity)

    // Use transaction for stock locking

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

    // Check if work order can be modified (checked after lock)
    if (['invoiced', 'cancelled'].includes(workOrder.status)) {
      return { error: NextResponse.json({ error: 'Cannot modify invoiced or cancelled work orders' }, { status: 400 }) }
    }

    // Ticket A (T040): the supplied item and the stock location this line consumes.
    const supplied: TenantReference[] = [{ kind: 'item', id: itemId }]
    if (workOrder.warehouseId) supplied.push({ kind: 'warehouse', id: workOrder.warehouseId })
    await assertReferencesAvailable(db, session, supplied)

    // Get item details
    const item = await db.query.items.findFirst({
      where: and(eq(items.id, itemId), eq(items.tenantId, session.user.tenantId)),
    })

    if (!item) {
      return { error: NextResponse.json({ error: 'Item not found' }, { status: 404 }) }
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
          eq(workOrderParts.tenantId, session.user.tenantId),
          eq(workOrderParts.workOrderId, workOrderId),
          eq(workOrderParts.itemId, itemId)
        )
      )

    // Find a part with matching price
    const matchingPart = existingParts.find(p =>
      Math.abs(Number(moneyText(p.unitPrice, currency)) - Number(price)) < 0.001
    )

    if (matchingPart) {
      // Ticket A (T040): the line this request merges into belongs to this work order.
      // LOCK_ORDER: the merge target is locked before the stock row, so two
      // writers of the same line always meet the two rows in one order.
      await assertReferencesAvailable(db, session, [
        { kind: 'workOrderPart', id: matchingPart.id, workOrderId, lock: 'update' },
      ])
    }

    // Check stock if tracked (T071 §5.4): the whole addition is compared in
    // exact base mills against the canonical item identifier of the database,
    // so a different letter case of the same UUID shares one commitment set.
    // The commitments of the active work orders include every existing own
    // line of this order, so the addition is judged with no credit for the
    // line it merges into nor for a sibling line.
    if (item.trackStock && workOrder.warehouseId) {
      const availableMills = await lockStockAndLoadAvailableMills(db, session.user.tenantId, workOrder.warehouseId, item.id)
      if (demandMills > availableMills) {
        return { error: NextResponse.json({
          error: `Insufficient stock. Available: ${availableText(availableMills)}`
        }, { status: 400 }) }
      }
    }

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
        .where(and(eq(workOrderParts.id, matchingPart.id), eq(workOrderParts.tenantId, session.user.tenantId)))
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
    await recalculateWorkOrderTotals(db, workOrderId, session.user.tenantId, currency, scopeOf(session))

    // Get the updated work order's updatedAt
    const [updatedWorkOrder] = await db
      .select({ updatedAt: workOrders.updatedAt })
      .from(workOrders)
      .where(and(eq(workOrders.id, workOrderId), eq(workOrders.tenantId, session.user.tenantId)))

    // The branch of the warehouse the stock of this work order belongs to.
    const [stockWarehouse] = workOrder.warehouseId
      ? await db
          .select({ branchId: warehouses.branchId })
          .from(warehouses)
          .where(and(eq(warehouses.id, workOrder.warehouseId), eq(warehouses.tenantId, session.user.tenantId)))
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
    // Ticket A: an unavailable supplied reference is the generic 400 of the contract.
    const referenceRefusal = referenceErrorResponse(request, error)
    if (referenceRefusal) return { error: referenceRefusal }

    // Station 1.9: a branch outside the scope of the person is a 403, not a
    // server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return { error: refusal }

    // A user quantity the base unit cannot represent exactly is a bad request
    // of the UOM contract, not a server fault.
    const uomRefusal = uomErrorResponse(error)
    if (uomRefusal) return { error: uomRefusal }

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

  const result = await withAuthTenantTransaction(async (session, db) => {
    // W8: Check permission
    const permError = requirePermission(session, 'manageWorkOrders')
    if (permError) return { error: permError }

    // Lock work order with FOR UPDATE to prevent concurrent modifications from producing incorrect totals
    const [workOrder] = await db
      .select()
      .from(workOrders)
      .where(and(eq(workOrders.id, workOrderId), eq(workOrders.tenantId, session.user.tenantId)))
      .for('update')

    // Station 1.9b, B27: fail when RLS hides the work order.
    assertRowFoundInScope(scopeOf(session), workOrder)

    const parsed = await validateBody(request, updateWorkOrderPartSchema)
    if (!parsed.success) return { error: parsed.response }
    const { partId, quantity: parsedQuantity, unitPrice: parsedUnitPrice, expectedUpdatedAt } = parsed.data

    // T071 §5.4: the quantity of the request is a user quantity, so it must be
    // exactly representable at three decimals before anything is written — a
    // reduction is judged by the same rule as a raise. A refusal here is a
    // user error, mapped to 400 UOM_QTY_NOT_REPRESENTABLE.
    const targetMills = parseUserQuantityMills(parsedQuantity)

    // Use transaction to ensure part update + total recalculation are atomic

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

    // Ticket A (T040): the line and the stock location this update consumes.
    // The line is written by this request, so it is locked for update at its
    // first read.
    const supplied: TenantReference[] = [{ kind: 'workOrderPart', id: partId, workOrderId, lock: 'update' }]
    if (workOrder.warehouseId) supplied.push({ kind: 'warehouse', id: workOrder.warehouseId })
    await assertReferencesAvailable(db, session, supplied)

    // Get the current part
    const currentPart = await db.query.workOrderParts.findFirst({
      where: and(
        eq(workOrderParts.tenantId, session.user.tenantId),
        eq(workOrderParts.id, partId),
        eq(workOrderParts.workOrderId, workOrderId)
      ),
    })

    if (!currentPart) {
      return { error: NextResponse.json({ error: 'Part not found' }, { status: 404 }) }
    }

    // Check stock for an increase, compared in exact base mills (T071 §5.4):
    // the target comes from the user-quantity parser, the stored line from the
    // stored-snapshot parser, so stored corruption stays a distinct integrity
    // failure. At a stock location the edited line keeps its current quantity
    // in the commitments, and so does every sibling line of the same item, so
    // an increase is judged on its increment alone. Without a stock location
    // only the single line being edited is excluded from the commitments, so
    // every sibling line and every other active work order stays subtracted
    // and the final target quantity is compared against the available balance.
    const raiseMills = targetMills - parseBaseQuantityText(currentPart.quantity).mills
    if (raiseMills > BigInt(0) && currentPart.itemId) {
      // Ticket A (T040): an increase consumes the stored item of the line.
      await assertReferencesAvailable(db, session, [{ kind: 'item', id: currentPart.itemId }])
      // Audit HIGH #4: the stock of a stock location is read only for an item
      // that tracks stock. A non-stock part holds no stock at all, so its
      // increase is judged on the quantity rule alone — it used to be refused
      // with the empty stock of a location it does not keep.
      const [partItem] = await db
        .select({ id: items.id, trackStock: items.trackStock })
        .from(items)
        .where(and(eq(items.tenantId, session.user.tenantId), eq(items.id, currentPart.itemId)))
      if (partItem?.trackStock) {
        if (workOrder.warehouseId) {
          const availableMills = await lockStockAndLoadAvailableMills(db, session.user.tenantId, workOrder.warehouseId, currentPart.itemId)
          if (raiseMills > availableMills) {
            return { error: NextResponse.json({
              error: `Insufficient stock. Available: ${availableText(availableMills)}`
            }, { status: 400 }) }
          }
        } else {
          // Without a stock location the availability stays the company-wide
          // reading it has always been, exact at base mills. Only the line
          // being edited is excluded from the commitments, so the stored
          // quantity of every sibling line and of every other active work
          // order stays subtracted and the final target is what is compared.
          const availableMills = await loadCompanyWideAvailableMills(db, session.user.tenantId, currentPart.itemId, currentPart.id, scopeOf(session))
          if (targetMills > availableMills) {
            return { error: NextResponse.json({
              error: `Insufficient stock. Available: ${availableText(availableMills)}`
            }, { status: 400 }) }
          }
        }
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
        eq(workOrderParts.tenantId, session.user.tenantId),
        eq(workOrderParts.workOrderId, workOrderId),
      ))
      .returning()

    if (!updated) {
      return { error: NextResponse.json({ error: 'Part not found' }, { status: 404 }) }
    }

    // Recalculate work order totals (inside transaction with work order locked)
    await recalculateWorkOrderTotals(db, workOrderId, session.user.tenantId, currency, scopeOf(session))

    // Get the updated work order's updatedAt
    const [updatedWorkOrder] = await db
      .select({ updatedAt: workOrders.updatedAt })
      .from(workOrders)
      .where(and(eq(workOrders.id, workOrderId), eq(workOrders.tenantId, session.user.tenantId)))

    // The branch of the warehouse the stock of this work order belongs to.
    const [stockWarehouse] = workOrder.warehouseId
      ? await db
          .select({ branchId: warehouses.branchId })
          .from(warehouses)
          .where(and(eq(warehouses.id, workOrder.warehouseId), eq(warehouses.tenantId, session.user.tenantId)))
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
    // Ticket A: an unavailable supplied reference is the generic 400 of the contract.
    const referenceRefusal = referenceErrorResponse(request, error)
    if (referenceRefusal) return { error: referenceRefusal }

    // Station 1.9: a branch outside the scope of the person is a 403, not a
    // server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return { error: refusal }

    // A user quantity the base unit cannot represent exactly is a bad request
    // of the UOM contract, not a server fault.
    const uomRefusal = uomErrorResponse(error)
    if (uomRefusal) return { error: uomRefusal }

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
  const result = await withAuthTenantTransaction(async (session, db) => {
    // W8: Check permission
    const permError = requirePermission(session, 'manageWorkOrders')
    if (permError) return { error: permError }

    // Lock work order with FOR UPDATE to prevent concurrent modifications from producing incorrect totals
    const [workOrder] = await db
      .select()
      .from(workOrders)
      .where(and(eq(workOrders.id, workOrderId), eq(workOrders.tenantId, session.user.tenantId)))
      .for('update')

    // Station 1.9b, B27: fail when RLS hides the work order.
    assertRowFoundInScope(scopeOf(session), workOrder)

    const { searchParams } = new URL(request.url)
    const partId = searchParams.get('partId')

    if (!partId) {
      return { error: NextResponse.json({ error: 'Part ID is required' }, { status: 400 }) }
    }

    // Use transaction to ensure part deletion + total recalculation are atomic

    // Check if work order can be modified (checked after lock)
    if (['invoiced', 'cancelled'].includes(workOrder.status)) {
      return { error: NextResponse.json({ error: 'Cannot modify invoiced or cancelled work orders' }, { status: 400 }) }
    }

    // Ticket A (T040): the line and the stock location this deletion consumes.
    // The line is deleted by this request, so it is locked for update at its
    // first read.
    const supplied: TenantReference[] = [{ kind: 'workOrderPart', id: partId, workOrderId, lock: 'update' }]
    if (workOrder.warehouseId) supplied.push({ kind: 'warehouse', id: workOrder.warehouseId })
    await assertReferencesAvailable(db, session, supplied)

    const [deleted] = await db.delete(workOrderParts)
      .where(and(
        eq(workOrderParts.id, partId),
        eq(workOrderParts.tenantId, session.user.tenantId),
        eq(workOrderParts.workOrderId, workOrderId),
      ))
      .returning()

    if (!deleted) {
      return { error: NextResponse.json({ error: 'Part not found' }, { status: 404 }) }
    }

    // Recalculate work order totals (inside transaction with work order locked)
    const currency = await getTenantCurrency(db, session.user.tenantId)
    await recalculateWorkOrderTotals(db, workOrderId, session.user.tenantId, currency, scopeOf(session))

    // Get the updated work order's updatedAt
    const [updatedWorkOrder] = await db
      .select({ updatedAt: workOrders.updatedAt })
      .from(workOrders)
      .where(and(eq(workOrders.id, workOrderId), eq(workOrders.tenantId, session.user.tenantId)))

    // The branch of the warehouse the stock of this work order belongs to.
    const [stockWarehouse] = workOrder.warehouseId
      ? await db
          .select({ branchId: warehouses.branchId })
          .from(warehouses)
          .where(and(eq(warehouses.id, workOrder.warehouseId), eq(warehouses.tenantId, session.user.tenantId)))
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
    // Ticket A: an unavailable supplied reference is the generic 400 of the contract.
    const referenceRefusal = referenceErrorResponse(request, error)
    if (referenceRefusal) return { error: referenceRefusal }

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
