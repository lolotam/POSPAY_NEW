import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenantTransaction } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { requireQuota } from '@/lib/db/storage-quota'
import { stockTakes, stockTakeItems, warehouseStock, stockMovements, items } from '@/lib/db/schema'
import { eq, and, inArray } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { postStockAdjustmentToGL } from '@/lib/accounting/auto-post'
import { logError } from '@/lib/ai/error-logger'
import { requireAccountingConfig } from '@/lib/accounting/validate-config'
import { validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { branchOfWarehouse } from '@/lib/branches/writers'
import { stockMovementInsert } from '@/lib/branches/inserts'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireBranchAccess, scopeOf } from '@/lib/branches/scope'

// POST - Complete stock take: apply variance adjustments to stock
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

  const result = await withAuthTenantTransaction(async (session, tx) => {
    const permError = requirePermission(session, 'manageInventory')
    if (permError) return { error: permError }

    const quotaError = await requireQuota(session.user.tenantId, 'standard')
    if (quotaError) return { error: quotaError }

    const [stockTake] = await tx.select()
      .from(stockTakes)
      .where(eq(stockTakes.id, id))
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
        session.user.tenantId,
        stockTake.warehouseId
      )
    } catch (error) {
      const conflict = hierarchyErrorResponse(error)
      if (conflict) return { error: conflict }
      throw error
    }

    if (!['in_progress', 'pending_review'].includes(stockTake.status)) {
      return { error: NextResponse.json({
        error: 'Stock take must be in progress or pending review to complete'
      }, { status: 400 }) }
    }

    // Get all items
    const allItems = await tx.select()
      .from(stockTakeItems)
      .where(eq(stockTakeItems.stockTakeId, id))

    // Salon station 4.2: a service is never stock-tracked, so it gets no
    // stock and no movement. It can only be in the count when the item
    // became a service after the count started. The services are taken out
    // before the counted check, so a service never blocks the completion.
    const countedItemIds = allItems
      .map((item) => item.itemId)
      .filter((value): value is string => Boolean(value))

    const serviceItemIds = new Set<string>()
    if (countedItemIds.length > 0) {
      const serviceRows = await tx
        .select({ id: items.id })
        .from(items)
        .where(and(
          eq(items.tenantId, session.user.tenantId),
          inArray(items.id, countedItemIds),
          eq(items.kind, 'service')
        ))

      for (const row of serviceRows) serviceItemIds.add(row.id)
    }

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
    const acctError = await requireAccountingConfig(tx, session.user.tenantId, 'stock_adjustment')
    if (acctError) return { error: acctError }

    // Apply adjustments for items with variance
    let adjustmentCount = 0
    let skippedServices = 0

    for (const item of allItems) {
      if (serviceItemIds.has(item.itemId)) {
        skippedServices++
        continue
      }

      const variance = parseFloat(item.variance || '0')
      if (variance === 0) continue

      adjustmentCount++
      const countedQty = parseFloat(item.countedQuantity!)

      // Lock and update warehouse stock
      const [existingStock] = await tx.select()
        .from(warehouseStock)
        .where(and(
          eq(warehouseStock.tenantId, session.user.tenantId),
          eq(warehouseStock.warehouseId, stockTake.warehouseId),
          eq(warehouseStock.itemId, item.itemId)
        ))
        .for('update')

      if (existingStock) {
        await tx.update(warehouseStock)
          .set({
            currentStock: countedQty.toString(),
            updatedAt: new Date(),
          })
          .where(eq(warehouseStock.id, existingStock.id))
      }

      // Create stock movement record
      // Station 1.9, K6: the movement lands in the branch of its own stock
      // location, so that branch has to be inside the scope of the person.
      requireBranchAccess(scopeOf(session), stockTakeBranchId)

      const [movement] = await tx.insert(stockMovements).values(stockMovementInsert({
        tenantId: session.user.tenantId,
        warehouseId: stockTake.warehouseId,
        itemId: item.itemId,
        type: 'adjustment',
        quantity: Math.abs(variance).toString(),
        // Station 1.8: the movement carries the branch of its own stock
        // location.
        branchId: stockTakeBranchId,
        referenceType: 'stock_take',
        referenceId: id,
        notes: `Stock take ${stockTake.countNo}: ${variance > 0 ? 'surplus' : 'shortage'} of ${Math.abs(variance)} units`,
        createdBy: session.user.id,
      })).returning()

      // Post stock adjustment to GL (if item has cost price)
      const costPrice = parseFloat(item.costPrice || '0')
      if (costPrice > 0) {
        await postStockAdjustmentToGL(tx, session.user.tenantId, {
          adjustmentId: movement.id,
          tenantId: session.user.tenantId,
          itemName: item.itemName,
          quantityChange: variance, // positive = surplus, negative = shortage
          costPrice,
          notes: `Stock take ${stockTake.countNo}: ${variance > 0 ? 'surplus' : 'shortage'}`,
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
      .where(eq(stockTakes.id, id))

    // Broadcast changes
    logAndBroadcast(session.user.tenantId, 'stock-take', 'updated', id)
    logAndBroadcast(session.user.tenantId, 'warehouse-stock', 'updated', stockTake.warehouseId)
    logAndBroadcast(session.user.tenantId, 'stock-movement', 'created', 'bulk')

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
