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
import { BranchScopeError } from '@/lib/branches/errors'
import { requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import { findServiceItems, SERVICE_ITEM_ERROR_CODE } from '@/lib/items/item-kind'

// POST - Apply bulk stock adjustments
export async function POST(request: NextRequest) {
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

    // Station 0189: follow warehouses (FOR SHARE via branchOfWarehouse) ->
    // accounting_settings (FOR SHARE) -> items (ORDER BY id FOR KEY SHARE) ->
    // warehouse_stock (ORDER BY item_id, id FOR UPDATE) -> tenant_usage (slot 12),
    // matching POST /api/warehouses/[id]/stock and POST /api/sales so neither
    // items nor warehouse_stock is ever locked after the first movement.
    await tx.select({ id: accountingSettings.id }).from(accountingSettings)
      .where(eq(accountingSettings.tenantId, session.user.tenantId))
      .for('share')
      .limit(1)

    const uniqueItemIds = [...new Set(body.adjustments.map((adj) => adj.itemId.toLowerCase()))]
    if (uniqueItemIds.length > 0) {
      await tx.select({ id: items.id })
        .from(items)
        .where(and(
          eq(items.tenantId, session.user.tenantId),
          inArray(items.id, uniqueItemIds),
        ))
        .orderBy(items.id)
        .for('key share')
    }
    const prelockedStocks = uniqueItemIds.length > 0
      ? await tx.select()
          .from(warehouseStock)
          .where(and(
            eq(warehouseStock.tenantId, session.user.tenantId),
            eq(warehouseStock.warehouseId, body.warehouseId),
            inArray(warehouseStock.itemId, uniqueItemIds),
          ))
          .orderBy(warehouseStock.itemId, warehouseStock.id)
          .for('update')
      : []
    const lockedStockByItemId = new Map(prelockedStocks.map((row) => [row.itemId.toLowerCase(), { ...row }]))

    let adjusted = 0
    const errors: string[] = []

    for (const adj of body.adjustments) {
      try {
        // Salon 4.2: services carry no stock. The row is skipped and
        // reported with the other errors of this route.
        const serviceItems = await findServiceItems(tx, session.user.tenantId, [adj.itemId])
        if (serviceItems.length > 0) {
          errors.push(`Item ${adj.itemId}: is a service and cannot be given a stock (${SERVICE_ITEM_ERROR_CODE})`)
          continue
        }

        // Read the pre-locked warehouse stock row (locked above in item_id, id order).
        const existingStock = lockedStockByItemId.get(adj.itemId.toLowerCase())

        if (!existingStock) {
          errors.push(`Item ${adj.itemId}: no stock record in this warehouse`)
          continue
        }

        const currentQty = parseFloat(existingStock.currentStock)
        const variance = adj.newQuantity - currentQty

        if (variance === 0) continue // No change needed

        const [updatedStock] = await tx.update(warehouseStock)
          .set({
            currentStock: adj.newQuantity.toString(),
            updatedAt: new Date(),
          })
          .where(eq(warehouseStock.id, existingStock.id))
          .returning({ currentStock: warehouseStock.currentStock })
        if (updatedStock) {
          existingStock.currentStock = updatedStock.currentStock
        }

        // Create stock movement record
        const [movement] = await tx.insert(stockMovements).values(stockMovementInsert({
          tenantId: session.user.tenantId,
          warehouseId: body.warehouseId,
          itemId: adj.itemId,
          type: 'adjustment',
          quantity: Math.abs(variance).toString(),
          // Station 1.8: the movement carries the branch of its own stock
          // location.
          branchId: adjustmentBranchId,
          referenceType: 'bulk_adjustment',
          notes: adj.reason || `Bulk adjustment: ${variance > 0 ? '+' : ''}${variance} units`,
          createdBy: session.user.id,
        })).returning()

        // Post stock adjustment to GL (only if item has a cost price)
        const [item] = await tx.select({ name: items.name, costPrice: items.costPrice })
          .from(items).where(eq(items.id, adj.itemId)).limit(1)

        if (item) {
          const costPrice = parseFloat(item.costPrice || '0')
          if (costPrice > 0 && variance !== 0) {
            try {
              await postStockAdjustmentToGL(tx, session.user.tenantId, {
                adjustmentId: movement.id,
                tenantId: session.user.tenantId,
                itemName: item.name,
                quantityChange: variance,
                costPrice,
                notes: adj.reason || `Bulk adjustment: ${variance > 0 ? '+' : ''}${variance} units`,
              })
            } catch (glErr) {
              console.warn(`[GL] Failed to post stock adjustment for item ${adj.itemId}:`, glErr)
            }
          }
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

    if (adjustmentBranchId) {
      logAndBroadcast(session.user.tenantId, 'stock-movement', 'created', 'bulk', { branchIds: [adjustmentBranchId] })
    }

    return { data: { adjusted, total: body.adjustments.length, errors } }
  })

  if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if ('error' in result) return result.error
  return NextResponse.json(result.data)
  } catch (error) {
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    throw error
  }
}
