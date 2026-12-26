import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenantTransaction } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { warehouseStock, stockMovements, items, accountingSettings } from '@/lib/db/schema'
import { eq, and, inArray } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody } from '@/lib/validation/helpers'
import { bulkStockAdjustmentSchema } from '@/lib/validation/schemas/stock'
import { postStockAdjustmentToGL } from '@/lib/accounting/auto-post'
import { branchOfWarehouse } from '@/lib/branches/writers'
import { stockMovementInsert } from '@/lib/branches/inserts'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { BranchScopeError, HierarchyConflictError } from '@/lib/branches/errors'
import { requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import { SERVICE_ITEM_ERROR_CODE } from '@/lib/items/item-kind'
import { formatBaseQuantity, parseBaseQuantityText } from '@/lib/uom/quantity'

const ZERO_MILLS = BigInt(0)

/**
 * A requested quantity in thousandths: its decimal text rounded half away
 * from zero at three decimals, the way the numeric(12,3) column stores it.
 */
function requestedMills(quantity: number): bigint {
  if (!Number.isFinite(quantity)) return ZERO_MILLS
  const negative = quantity < 0
  const [wholeText, fractionText] = String(Math.abs(quantity)).split('.')
  if (!/^\d+$/.test(wholeText) || (fractionText !== undefined && !/^\d+$/.test(fractionText))) {
    // An exponent form (very small or very large): the float reading is exact enough there.
    return BigInt(Math.round(quantity * 1000))
  }
  const fraction = (fractionText ?? '').padEnd(4, '0')
  const thousandths = Number(fraction.slice(0, 3)) + (Number(fraction[3]) >= 5 ? 1 : 0)
  const mills = BigInt(wholeText) * BigInt(1000) + BigInt(thousandths)
  return negative ? -mills : mills
}

/** A stored quantity as exact thousandths. */
function storedMills(value: string | number | null | undefined): bigint {
  return parseBaseQuantityText(value ?? '0', { allowNegative: true }).mills
}

/** A quantity in thousandths as the float the answers of this route have always shown. */
function quantityNumber(mills: bigint): number {
  return Number(mills) / 1000
}

/** The item row as this route locks and reads it (11a). */
interface LockedAdjustmentItem {
  id: string
  name: string
  costPrice: string | null
  kind: 'product' | 'service'
}

/** A movement of this adjustment whose posting to the ledger is still owed. */
interface PendingLedgerPosting {
  movementId: string
  itemId: string
  itemName: string
  costPrice: number
  /** Positive when the stock grew, negative when it shrank. */
  varianceMills: bigint
  notes: string
}

// POST - Apply bulk stock adjustments
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
  const parsed = await validateBody(request, bulkStockAdjustmentSchema)
  if (!parsed.success) return parsed.response
  const body = parsed.data

  const result = await withAuthTenantTransaction(async (session, tx) => {
    const permError = requirePermission(session, 'manageInventory')
    if (permError) return { error: permError }

    const quotaError = await requireQuota(session.user.tenantId, 'standard', undefined, tx)
    if (quotaError) return { error: quotaError }

    // Station 1.8: every movement of this adjustment comes from the stock
    // location the request names. The resolver locks that stock location FOR
    // SHARE, so it cannot move between this decision and the movements
    // below.
    let adjustmentBranchId: string | null = null
    try {
      adjustmentBranchId = await branchOfWarehouse(
        tx,
        session.user.tenantId,
        body.warehouseId
      )
    } catch (error) {
      // A stock location of another company does not exist for this one: it
      // is answered like a row that is not there (404), never as a conflict.
      if (error instanceof HierarchyConflictError && error.reason === 'WAREHOUSE_NOT_FOUND') {
        return { error: NextResponse.json({ error: 'Warehouse not found' }, { status: 404 }) }
      }
      const conflict = hierarchyErrorResponse(error)
      if (conflict) return { error: conflict }
      throw error
    }

    // Station 1.9, K6: the whole adjustment lands in the branch of its own
    // stock location, so that branch has to be inside the scope of the
    // person BEFORE anything is written. The check sits outside the loop
    // and outside the per-item catch, so a refusal can never be swallowed
    // by the error list of the items (station 1.9, fix round 2, item 4).
    requireBranchAccess(scopeOf(session), adjustmentBranchId)

    // T029 (docs/pospay/LOCK_ORDER.md): warehouses (FOR SHARE via
    // branchOfWarehouse) -> accounting_settings (FOR SHARE) -> items (ORDER
    // BY id FOR UPDATE) -> warehouse_stock (ORDER BY item_id, warehouse_id
    // FOR UPDATE) -> every stock_movements (slot 12) -> every posting of the
    // ledger (slot 13). Neither items nor warehouse_stock is ever locked
    // after the first movement, and no row of the ledger is written before
    // the last movement.
    await tx.select({ id: accountingSettings.id }).from(accountingSettings)
      .where(eq(accountingSettings.tenantId, session.user.tenantId))
      .for('share')
      .limit(1)

    const uniqueItemIds = [...new Set(body.adjustments.map((adj) => adj.itemId.toLowerCase()))]
      .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0))

    const lockedItemById = new Map<string, LockedAdjustmentItem>()
    if (uniqueItemIds.length > 0) {
      // 11a: the items, in ascending order of their id.
      const lockedItems: LockedAdjustmentItem[] = await tx
        .select({ id: items.id, name: items.name, costPrice: items.costPrice, kind: items.kind })
        .from(items)
        .where(and(
          eq(items.tenantId, session.user.tenantId),
          inArray(items.id, uniqueItemIds),
        ))
        .orderBy(items.id)
        .for('update')
      for (const item of lockedItems) lockedItemById.set(item.id.toLowerCase(), item)
    }

    // 11c: the stock rows, in ascending order of item and stock location.
    const prelockedStocks = uniqueItemIds.length > 0
      ? await tx.select()
          .from(warehouseStock)
          .where(and(
            eq(warehouseStock.tenantId, session.user.tenantId),
            eq(warehouseStock.warehouseId, body.warehouseId),
            inArray(warehouseStock.itemId, uniqueItemIds),
          ))
          .orderBy(warehouseStock.itemId, warehouseStock.warehouseId)
          .for('update')
      : []
    const lockedStockByItemId = new Map(prelockedStocks.map((row) => [row.itemId.toLowerCase(), { ...row }]))

    let adjusted = 0
    const errors: string[] = []
    // The postings of the ledger, written after every movement of the batch.
    const ledgerPostings: PendingLedgerPosting[] = []

    for (const adj of body.adjustments) {
      try {
        const key = adj.itemId.toLowerCase()

        // Salon 4.2: services carry no stock. The row is skipped and
        // reported with the other errors of this route. The kind is the one
        // of the locked item row.
        if (lockedItemById.get(key)?.kind === 'service') {
          errors.push(`Item ${adj.itemId}: is a service and cannot be given a stock (${SERVICE_ITEM_ERROR_CODE})`)
          continue
        }

        // Read the pre-locked warehouse stock row (locked above in item_id, warehouse_id order).
        const existingStock = lockedStockByItemId.get(key)

        if (!existingStock) {
          errors.push(`Item ${adj.itemId}: no stock record in this warehouse`)
          continue
        }

        const newMills = requestedMills(adj.newQuantity)
        const varianceMills = newMills - storedMills(existingStock.currentStock)

        if (varianceMills === ZERO_MILLS) continue // No change needed

        const [updatedStock] = await tx.update(warehouseStock)
          .set({
            currentStock: formatBaseQuantity(newMills),
            updatedAt: new Date(),
          })
          .where(and(eq(warehouseStock.tenantId, session.user.tenantId), eq(warehouseStock.id, existingStock.id)))
          .returning({ currentStock: warehouseStock.currentStock })
        if (updatedStock) {
          existingStock.currentStock = updatedStock.currentStock
        }

        const notes = adj.reason || `Bulk adjustment: ${varianceMills > ZERO_MILLS ? '+' : ''}${quantityNumber(varianceMills)} units`

        // Create stock movement record
        const [movement] = await tx.insert(stockMovements).values(stockMovementInsert({
          tenantId: session.user.tenantId,
          warehouseId: body.warehouseId,
          itemId: adj.itemId,
          type: 'adjustment',
          quantity: formatBaseQuantity(varianceMills < ZERO_MILLS ? -varianceMills : varianceMills),
          // Station 1.8: the movement carries the branch of its own stock
          // location.
          branchId: adjustmentBranchId,
          referenceType: 'bulk_adjustment',
          notes,
          createdBy: session.user.id,
        })).returning()

        // The posting to the GL is queued (only if the item has a cost
        // price): it is written once every movement of the batch is written.
        const item = lockedItemById.get(key)
        const costPrice = parseFloat(item?.costPrice || '0')
        if (costPrice > 0) {
          ledgerPostings.push({
            movementId: movement.id,
            itemId: adj.itemId,
            itemName: item?.name ?? 'Item',
            costPrice,
            varianceMills,
            notes,
          })
        }

        adjusted++
        // Station 1.9b, review round 2: the stock event is published only when
        // the branch of the adjustment is known, so no event of a branch-bound
        // type is ever sent with an empty branch list (B17).
        if (adjustmentBranchId) {
          logAndBroadcast(session.user.tenantId, 'warehouse-stock', 'updated', existingStock.id, { branchIds: [adjustmentBranchId] })
        }
      } catch (error) {
        // Station 1.9: a refusal of the branch scope is never swallowed. It
        // would commit the change of the stock without the movement that
        // explains it (station 1.9, fix round 2, item 4).
        if (error instanceof BranchScopeError) throw error
        errors.push(`Item ${adj.itemId}: adjustment failed`)
      }
    }

    // 13: the ledger, after the last movement of the batch.
    for (const posting of ledgerPostings) {
      try {
        await postStockAdjustmentToGL(tx, session.user.tenantId, {
          adjustmentId: posting.movementId,
          tenantId: session.user.tenantId,
          itemName: posting.itemName,
          quantityChange: quantityNumber(posting.varianceMills),
          costPrice: posting.costPrice,
          notes: posting.notes,
        })
      } catch (glErr) {
        console.warn(`[GL] Failed to post stock adjustment for item ${posting.itemId}:`, glErr)
      }
    }

    if (adjustmentBranchId) {
      logAndBroadcast(session.user.tenantId, 'stock-movement', 'created', 'bulk', { branchIds: [adjustmentBranchId] })
    }

    return { data: { adjusted, total: body.adjustments.length, errors } }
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
