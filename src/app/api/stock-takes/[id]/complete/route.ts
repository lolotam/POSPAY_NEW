import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenantTransaction } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { requireQuota } from '@/lib/db/storage-quota'
import { stockTakes, stockTakeItems, warehouseStock, stockMovements, items } from '@/lib/db/schema'
import { eq, and, inArray } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { postStockAdjustmentToGL } from '@/lib/accounting/auto-post'
import { requireAccountingConfig } from '@/lib/accounting/validate-config'
import { validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { branchOfWarehouse } from '@/lib/branches/writers'
import { stockMovementInsert } from '@/lib/branches/inserts'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { findServiceItems } from '@/lib/items/item-kind'
import { requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import { formatBaseQuantity, parseBaseQuantityText } from '@/lib/uom/quantity'

const ZERO_MILLS = BigInt(0)

/** A stored quantity as exact thousandths. */
function storedMills(value: string | number | null | undefined): bigint {
  return parseBaseQuantityText(value ?? '0', { allowNegative: true }).mills
}

/** A quantity in thousandths as the float the answers of this route have always shown. */
function quantityNumber(mills: bigint): number {
  return Number(mills) / 1000
}

/** A stock row as this route locks and reads it (11c). */
type LockedCountStock = Pick<
  typeof warehouseStock.$inferSelect,
  'id' | 'itemId' | 'warehouseId' | 'currentStock' | 'reservedStock'
>

/** A movement of this count whose posting to the ledger is still owed. */
interface PendingCountPosting {
  movementId: string
  itemName: string
  costPrice: number
  /** Positive when the stock grew, negative when it shrank. */
  varianceMills: bigint
  notes: string
}

// POST - Complete stock take: apply variance adjustments to stock
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  try {
    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

  const result = await withAuthTenantTransaction(async (session, tx) => {
    const permError = requirePermission(session, 'manageInventory')
    if (permError) return { error: permError }

    const quotaError = await requireQuota(session.user.tenantId, 'standard', undefined, tx)
    if (quotaError) return { error: quotaError }

    const tenantId = session.user.tenantId

    // 4: the stock take is locked before anything of it is read or written
    // (T029, docs/pospay/LOCK_ORDER.md).
    const [stockTake] = await tx.select()
      .from(stockTakes)
      .where(and(eq(stockTakes.tenantId, tenantId), eq(stockTakes.id, id)))
      .for('update')

    if (!stockTake) return { error: NextResponse.json({ error: 'Stock take not found' }, { status: 404 }) }

    // Station 1.8: the movements of this stock take come from the stock
    // location the count was taken in. The resolver locks that stock
    // location FOR SHARE, so it cannot move between this decision and the
    // movements below.
    let stockTakeBranchId: string | null = null
    try {
      stockTakeBranchId = await branchOfWarehouse(
        tx,
        tenantId,
        stockTake.warehouseId
      )
    } catch (error) {
      const conflict = hierarchyErrorResponse(error)
      if (conflict) return { error: conflict }
      throw error
    }

    // Station 1.9, K6: the movements of this stock take land in the branch of
    // its own stock location, so that branch has to be inside the scope of
    // the person BEFORE anything is written. The check sits outside the
    // loop, so a refusal can never be swallowed by the error list of the
    // items, and no movement is written before the check.
    requireBranchAccess(scopeOf(session), stockTakeBranchId)

    if (!['in_progress', 'pending_review'].includes(stockTake.status)) {
      return { error: NextResponse.json({
        error: 'Stock take must be in progress or pending review to complete'
      }, { status: 400 }) }
    }

    // Get all items, in ascending order of item and line
    const allItems = await tx.select()
      .from(stockTakeItems)
      .where(and(eq(stockTakeItems.tenantId, tenantId), eq(stockTakeItems.stockTakeId, id)))
      .orderBy(stockTakeItems.itemId, stockTakeItems.id)

    // Salon 4.2: services carry no stock. The services are taken out before
    // the counted check, so a service never blocks the completion.
    const countedItemIds = allItems
      .map((item) => item.itemId)
      .filter((value): value is string => Boolean(value))

    const serviceItems = await findServiceItems(tx, tenantId, countedItemIds)
    const serviceItemIds = new Set(serviceItems.map((item) => item.id))

    // Verify all items are counted (a service carries no stock, so it is skipped)
    const uncounted = allItems.filter(
      (i) => i.countedQuantity === null && !serviceItemIds.has(i.itemId)
    )
    if (uncounted.length > 0) {
      return { error: NextResponse.json({
        error: `${uncounted.length} item(s) have not been counted yet`
      }, { status: 400 }) }
    }

    // Pre-validate accounting config before processing adjustments
    const acctError = await requireAccountingConfig(tx, tenantId, 'stock_adjustment')
    if (acctError) return { error: acctError }

    // The lines that change the stock: the counted products whose count is
    // not what the stock holds. Their items (11a, ascending id) and their
    // stock rows (11c, ascending item and stock location) are locked before
    // the first write, so no stock row is ever locked after a movement.
    const varianceLines = allItems.filter(
      (item) => !serviceItemIds.has(item.itemId) && storedMills(item.variance) !== ZERO_MILLS
    )
    const varianceItemIds = Array.from(new Set(varianceLines.map((item) => item.itemId)))
      .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0))

    const stockByItemId = new Map<string, LockedCountStock>()
    if (varianceItemIds.length > 0) {
      await tx.select({ id: items.id })
        .from(items)
        .where(and(eq(items.tenantId, tenantId), inArray(items.id, varianceItemIds)))
        .orderBy(items.id)
        .for('update')

      const lockedStock: LockedCountStock[] = await tx.select()
        .from(warehouseStock)
        .where(and(
          eq(warehouseStock.tenantId, tenantId),
          eq(warehouseStock.warehouseId, stockTake.warehouseId),
          inArray(warehouseStock.itemId, varianceItemIds),
        ))
        .orderBy(warehouseStock.itemId, warehouseStock.warehouseId)
        .for('update')
      for (const row of lockedStock) stockByItemId.set(row.itemId.toLowerCase(), row)
    }

    // 12: the stock and the movements, then the count is completed. The
    // postings of the ledger are queued meanwhile.
    let adjustmentCount = 0
    // Salon 4.2: every service line of the count is skipped and reported.
    const skippedServices = allItems.filter((item) => serviceItemIds.has(item.itemId)).length
    const ledgerPostings: PendingCountPosting[] = []

    for (const item of varianceLines) {
      adjustmentCount++
      const countedMills = storedMills(item.countedQuantity)
      const varianceMills = storedMills(item.variance)
      const outcome = varianceMills > ZERO_MILLS ? 'surplus' : 'shortage'

      // Update warehouse stock (the row was locked above, 11c)
      const existingStock = stockByItemId.get(item.itemId.toLowerCase())
      if (existingStock) {
        const currentStock = formatBaseQuantity(countedMills)
        await tx.update(warehouseStock)
          .set({ currentStock, updatedAt: new Date() })
          .where(and(eq(warehouseStock.tenantId, tenantId), eq(warehouseStock.id, existingStock.id)))
        existingStock.currentStock = currentStock
      }

      // Create stock movement record
      const [movement] = await tx.insert(stockMovements).values(stockMovementInsert({
        tenantId,
        warehouseId: stockTake.warehouseId,
        itemId: item.itemId,
        type: 'adjustment',
        quantity: formatBaseQuantity(varianceMills < ZERO_MILLS ? -varianceMills : varianceMills),
        // Station 1.8: the movement carries the branch of its own stock
        // location.
        branchId: stockTakeBranchId,
        referenceType: 'stock_take',
        referenceId: id,
        notes: `Stock take ${stockTake.countNo}: ${outcome} of ${quantityNumber(varianceMills < ZERO_MILLS ? -varianceMills : varianceMills)} units`,
        createdBy: session.user.id,
      })).returning()

      // Post stock adjustment to GL (if item has cost price): the posting is
      // queued, and written once every movement is written.
      const costPrice = parseFloat(item.costPrice || '0')
      if (costPrice > 0) {
        ledgerPostings.push({
          movementId: movement.id,
          itemName: item.itemName,
          costPrice,
          varianceMills,
          notes: `Stock take ${stockTake.countNo}: ${outcome}`,
        })
      }
    }

    // Update stock take to completed
    await tx.update(stockTakes)
      .set({
        status: 'completed',
        completedAt: new Date(),
        approvedBy: session.user.id,
        approvedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(and(eq(stockTakes.tenantId, tenantId), eq(stockTakes.id, id)))

    // 13: the ledger, after the last movement and the completion of the count.
    for (const posting of ledgerPostings) {
      await postStockAdjustmentToGL(tx, tenantId, {
        adjustmentId: posting.movementId,
        tenantId,
        itemName: posting.itemName,
        quantityChange: quantityNumber(posting.varianceMills), // positive = surplus, negative = shortage
        costPrice: posting.costPrice,
        notes: posting.notes,
      })
    }

    // Broadcast changes. Station 1.9b, review round 2: the events are published
    // only when the branch of the count is known, so no event of a
    // branch-bound type is ever sent with an empty branch list (B17).
    if (stockTakeBranchId) {
      logAndBroadcast(tenantId, 'stock-take', 'updated', id, { branchIds: [stockTakeBranchId] })
      logAndBroadcast(tenantId, 'warehouse-stock', 'updated', stockTake.warehouseId, { branchIds: [stockTakeBranchId] })
      logAndBroadcast(tenantId, 'stock-movement', 'created', 'bulk', { branchIds: [stockTakeBranchId] })
    }

    return {
      data: {
        success: true,
        message: `Stock take completed. ${adjustmentCount} adjustment(s) applied.`,
        adjustmentCount,
        skippedServices,
      }
    }
  })

  if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  // The refusal of the callback, when it carries one: the answer of this route
  // is always a response.
  if (result.error) return result.error
  return NextResponse.json(result.data)
  } catch (error) {
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    throw error
  }
}
