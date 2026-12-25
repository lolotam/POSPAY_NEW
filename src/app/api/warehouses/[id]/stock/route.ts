import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { db as rawDb, withTenant, withTenantTransaction } from '@/lib/db'
import { warehouses, warehouseStock, items, stockMovements, accountingSettings, costCenters } from '@/lib/db/schema'
import { eq, and, ilike, sql } from 'drizzle-orm'
import { escapeLikePattern } from '@/lib/utils/sql'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { checkStockAnomalies } from '@/lib/ai/anomaly-detector'
import { postStockAdjustmentToGL } from '@/lib/accounting/auto-post'
import { requireAccountingConfig } from '@/lib/accounting/validate-config'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody, validateSearchParams, validateParams } from '@/lib/validation/helpers'
import { warehouseStockListSchema, adjustWarehouseStockSchema } from '@/lib/validation/schemas/stock'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { branchOfWarehouse } from '@/lib/branches/writers'
import { stockMovementInsert } from '@/lib/branches/inserts'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { COMPANY_SCOPE, requireBranchAccess, scopeOf, visibleRow, warehouseBranchFilter } from '@/lib/branches/scope'
import { findServiceItems, serviceItemResponse } from '@/lib/items/item-kind'

// GET warehouse stock (with pagination)
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id: warehouseId } = paramsParsed.data

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // Verify warehouse exists (RLS scopes to tenant)
      const warehouse = await db.query.warehouses.findFirst({
        where: and(eq(warehouses.id, warehouseId), eq(warehouses.tenantId, session.user.tenantId)),
      })

      if (!warehouse) {
        return NextResponse.json({ error: 'Warehouse not found' }, { status: 404 })
      }

      // Station 1.9b: the stock of a stock location belongs to the branch of
      // that stock location, so a stock location of another branch does not
      // exist for a scoped person: the answer is the answer of a stock
      // location that does not exist.
      const scope = scopeOf(session)
      if (!visibleRow(scope, warehouse)) {
        return NextResponse.json({ error: 'Warehouse not found' }, { status: 404 })
      }

      const qsParsed = validateSearchParams(request, warehouseStockListSchema)
      if (!qsParsed.success) return qsParsed.response
      const { page, pageSize, search, all, lowStockOnly } = qsParsed.data

      // Build base query
      const conditions = [
        eq(warehouseStock.tenantId, session.user.tenantId),
        eq(warehouseStock.warehouseId, warehouseId),
      ]

      // Station 1.9b, B1a: the stock rows reach a branch through the stock
      // location, so they are filtered with the branch of that stock location.
      // A company-wide person reads every stock row: the filter is empty for
      // them, so the answer stays exactly the same as before.
      const scoped = warehouseBranchFilter(scope, warehouses.branchId)
      if (scoped) conditions.push(scoped)

      if (lowStockOnly) {
        conditions.push(sql`${warehouseStock.currentStock} <= ${warehouseStock.minStock}`)
      }

      const whereClause = and(...conditions)

      // Get total count
      const [{ count }] = await db
        .select({ count: sql<number>`count(*)` })
        .from(warehouseStock)
        .innerJoin(items, and(eq(warehouseStock.itemId, items.id), eq(items.tenantId, session.user.tenantId)))
        .innerJoin(warehouses, and(eq(warehouseStock.warehouseId, warehouses.id), eq(warehouses.tenantId, session.user.tenantId)))
        .where(and(
          whereClause,
          search ? ilike(items.name, `%${escapeLikePattern(search)}%`) : sql`1=1`
        ))

      const total = Number(count)
      const totalPages = Math.ceil(total / pageSize)

      // Get results with item details
      const results = await db
        .select({
          id: warehouseStock.id,
          warehouseId: warehouseStock.warehouseId,
          itemId: warehouseStock.itemId,
          currentStock: warehouseStock.currentStock,
          minStock: warehouseStock.minStock,
          reorderQty: warehouseStock.reorderQty,
          binLocation: warehouseStock.binLocation,
          updatedAt: warehouseStock.updatedAt,
          item: {
            id: items.id,
            name: items.name,
            sku: items.sku,
            barcode: items.barcode,
            unit: items.unit,
            sellingPrice: items.sellingPrice,
            costPrice: items.costPrice,
            trackStock: items.trackStock,
            isActive: items.isActive,
          }
        })
        .from(warehouseStock)
        .innerJoin(items, and(eq(warehouseStock.itemId, items.id), eq(items.tenantId, session.user.tenantId)))
        .innerJoin(warehouses, and(eq(warehouseStock.warehouseId, warehouses.id), eq(warehouses.tenantId, session.user.tenantId)))
        .where(and(
          whereClause,
          search ? ilike(items.name, `%${escapeLikePattern(search)}%`) : sql`1=1`
        ))
        .orderBy(items.name)
        .limit(all ? 1000 : pageSize)
        .offset(all ? 0 : (page - 1) * pageSize)

      if (all) {
        return NextResponse.json(results)
      }

      return NextResponse.json({
        data: results,
        pagination: { page, pageSize, total, totalPages },
      })
    })
  } catch (error) {
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal

    logError('api/warehouses/[id]/stock', error)
    return NextResponse.json({ error: 'Failed to fetch warehouse stock' }, { status: 500 })
  }
}

// POST adjust warehouse stock
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    const permError = requirePermission(session, 'manageInventory')
    if (permError) return permError
    const quotaError = await requireQuota(session!.user.tenantId, 'standard')
    if (quotaError) return quotaError

    // Pre-validate accounting config before starting transaction.
    // Station 1.9b, B6: the privileged handle reads nothing but the
    // tenant-level accounting settings (accounting_settings), a table
    // without a branch dimension. The helper opens its own tenant context.
    const acctError = await requireAccountingConfig(rawDb, session!.user.tenantId, 'stock_adjustment')
    if (acctError) return acctError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id: warehouseId } = paramsParsed.data

    const parsed = await validateBody(request, adjustWarehouseStockSchema)
    if (!parsed.success) return parsed.response
    const { itemId, quantity, type, notes, binLocation, minStock, reorderQty, costCenterId } = parsed.data

    // Issue #62: Use transaction with FOR UPDATE lock for stock adjustments
    return await withTenantTransaction(session!, async (tx) => {
      // Verify warehouse exists (RLS scopes to tenant)
      const warehouse = await tx.query.warehouses.findFirst({
        where: and(eq(warehouses.id, warehouseId), eq(warehouses.tenantId, session!.user.tenantId)),
      })

      if (!warehouse) {
        return NextResponse.json({ error: 'Warehouse not found' }, { status: 404 })
      }

      // Station 1.8: the movement of this adjustment comes from the stock
      // location of the route. The resolver locks that stock location FOR
      // SHARE, so it cannot move between this decision and the movement
      // below.
      let movementBranchId: string | null = null
      try {
        movementBranchId = await branchOfWarehouse(
          tx,
          session!.user.tenantId,
          warehouseId
        )
      } catch (error) {
        const conflict = hierarchyErrorResponse(error)
        if (conflict) return conflict
        throw error
      }

      // Verify item exists (RLS scopes to tenant)
      const item = await tx.query.items.findFirst({
        where: and(eq(items.id, itemId), eq(items.tenantId, session!.user.tenantId)),
      })

      if (!item) {
        return NextResponse.json({ error: 'Item not found' }, { status: 404 })
      }

      // Salon 4.2: services carry no stock. Station 1.9b, review round 1
      // (Carbon finding 7): the service is refused before the branch check, so
      // a service answers 400 whatever the scope of the person is.
      const serviceItems = await findServiceItems(tx, session!.user.tenantId, [itemId])
      if (serviceItems.length > 0) {
        return NextResponse.json(serviceItemResponse(
          `"${serviceItems[0].name}" is a service and cannot be given a stock.`
        ), { status: 400 })
      }

      // Station 1.9, K6: the movement lands in the branch of its own stock
      // location, so that branch has to be inside the scope of the person.
      // The check runs before the first write of this handler: a scoped
      // person never touches the stock of another branch.
      requireBranchAccess(scopeOf(session!), movementBranchId)

      const isMetadataOnly =
        quantity === undefined
        && (binLocation !== undefined || minStock !== undefined || reorderQty !== undefined)

      // Station 0189: follow warehouses (FOR SHARE via branchOfWarehouse) ->
      // accounting_settings (FOR SHARE) -> cost_centers (FOR KEY SHARE) ->
      // items (FOR KEY SHARE) -> warehouse_stock (FOR UPDATE) -> tenant_usage
      // (slot 12), matching POST /api/stock-adjustments/bulk and POST /api/sales.
      // Never hold a warehouse_stock lock while acquiring accounting_settings,
      // cost_centers, or items, and skip those locks entirely when updating
      // metadata on an existing stock row (no tracked row or GL write).
      if (!isMetadataOnly) {
        await tx.select({ id: accountingSettings.id }).from(accountingSettings)
          .where(eq(accountingSettings.tenantId, session!.user.tenantId))
          .for('share')
          .limit(1)
        if (costCenterId) {
          await tx.select({ id: costCenters.id }).from(costCenters)
            .where(and(eq(costCenters.tenantId, session!.user.tenantId), eq(costCenters.id, costCenterId)))
            .for('key share')
            .limit(1)
        }
        await tx.select({ id: items.id }).from(items)
          .where(and(eq(items.tenantId, session!.user.tenantId), eq(items.id, itemId)))
          .for('key share')
          .limit(1)
      }

      // Get or create stock record with FOR UPDATE lock
      const [existingStock] = await tx
        .select()
        .from(warehouseStock)
        .where(and(
          eq(warehouseStock.tenantId, session!.user.tenantId),
          eq(warehouseStock.warehouseId, warehouseId),
          eq(warehouseStock.itemId, itemId)
        ))
        .for('update')

      // Metadata-only edit on an existing stock row performs no tracked write
      // and no GL posting; return immediately without accounting locks.
      if (existingStock && isMetadataOnly) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const updates: any = { updatedAt: new Date() }
        if (binLocation !== undefined) updates.binLocation = binLocation
        if (minStock !== undefined) updates.minStock = minStock.toString()
        if (reorderQty !== undefined) updates.reorderQty = reorderQty?.toString()

        const [updated] = await tx.update(warehouseStock)
          .set(updates)
          .where(and(eq(warehouseStock.id, existingStock.id), eq(warehouseStock.tenantId, session!.user.tenantId)))
          .returning()

        logAndBroadcast(session!.user.tenantId, 'warehouse-stock', 'updated', warehouseId, { branchIds: [warehouse.branchId] })
        return NextResponse.json(updated)
      }

      let stockRecord = existingStock

      if (!stockRecord) {
        // Metadata-only creation matched 0 existing warehouse_stock rows (no
        // warehouse_stock row lock held), so locking settings before the
        // tracked warehouse_stock creation keeps the same global order.
        if (isMetadataOnly) {
          await tx.select({ id: accountingSettings.id }).from(accountingSettings)
            .where(eq(accountingSettings.tenantId, session!.user.tenantId))
            .for('share')
            .limit(1)
          if (costCenterId) {
            await tx.select({ id: costCenters.id }).from(costCenters)
              .where(and(eq(costCenters.tenantId, session!.user.tenantId), eq(costCenters.id, costCenterId)))
              .for('key share')
              .limit(1)
          }
          await tx.select({ id: items.id }).from(items)
            .where(and(eq(items.tenantId, session!.user.tenantId), eq(items.id, itemId)))
            .for('key share')
            .limit(1)
        }

        // Create new stock record
        const [newStock] = await tx.insert(warehouseStock).values({
          tenantId: session!.user.tenantId,
          warehouseId,
          itemId,
          currentStock: '0',
          minStock: minStock != null ? minStock.toString() : '0',
          reorderQty: reorderQty != null ? reorderQty.toString() : null,
          binLocation: binLocation || null,
        }).returning()

        stockRecord = newStock

        if (isMetadataOnly) {
          logAndBroadcast(session!.user.tenantId, 'warehouse-stock', 'updated', warehouseId, { branchIds: [warehouse.branchId] })
          return NextResponse.json(stockRecord)
        }
      }

      // Calculate new stock based on type
      const currentStockNum = parseFloat(stockRecord.currentStock || '0')
      const quantityNum = quantity ?? 0

      let newStock: number
      let movementType: 'in' | 'out' | 'adjustment'
      let movementQty: number

      switch (type) {
        case 'set':
          // Direct set
          newStock = quantityNum
          movementType = 'adjustment'
          movementQty = quantityNum - currentStockNum
          break
        case 'add':
          // Add to current stock
          newStock = currentStockNum + quantityNum
          movementType = 'in'
          movementQty = quantityNum
          break
        case 'subtract':
          // Subtract from current stock
          newStock = currentStockNum - quantityNum
          movementType = 'out'
          movementQty = -quantityNum
          if (newStock < 0) {
            return NextResponse.json({
              error: `Insufficient stock. Current: ${currentStockNum}, Requested: ${quantityNum}`
            }, { status: 400 })
          }
          break
        default:
          return NextResponse.json({ error: 'Invalid adjustment type' }, { status: 400 })
      }

      // Update stock record
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const updates: any = {
        currentStock: newStock.toString(),
        updatedAt: new Date(),
      }
      if (binLocation !== undefined) updates.binLocation = binLocation
      if (minStock !== undefined) updates.minStock = minStock.toString()
      if (reorderQty !== undefined) updates.reorderQty = reorderQty?.toString()

      const [updated] = await tx.update(warehouseStock)
        .set(updates)
        .where(and(eq(warehouseStock.id, stockRecord.id), eq(warehouseStock.tenantId, session!.user.tenantId)))
        .returning()

      // Record stock movement. The branch of the movement was checked above,
      // before the first write of this handler.
      const [movement] = await tx.insert(stockMovements).values(stockMovementInsert({
        tenantId: session!.user.tenantId,
        warehouseId,
        itemId,
        type: movementType,
        quantity: movementQty.toString(),
        // Station 1.8: the movement carries the branch of its own stock
        // location.
        branchId: movementBranchId,
        referenceType: 'manual_adjustment',
        notes: notes || `Stock ${type}: ${quantity}`,
        createdBy: session!.user.id,
        costCenterId: costCenterId || null,
      })).returning()

      // Post stock adjustment to GL (only if item has a cost price)
      const costPrice = parseFloat(item.costPrice || '0')
      if (costPrice > 0 && movementQty !== 0) {
        await postStockAdjustmentToGL(tx, session!.user.tenantId, {
          adjustmentId: movement.id,
          tenantId: session!.user.tenantId,
          itemName: item.name,
          quantityChange: movementQty,
          costPrice,
          costCenterId: costCenterId || null,
          notes: notes || `Stock ${type}: ${quantity}`,
        })
      }

      // Broadcast changes
      logAndBroadcast(session!.user.tenantId, 'warehouse-stock', 'updated', warehouseId, { branchIds: [warehouse.branchId] })
      logAndBroadcast(session!.user.tenantId, 'item', 'updated', itemId, { branchIds: [warehouse.branchId] })

      // AI: Stock anomaly detection (fire-and-forget)
      checkStockAnomalies(COMPANY_SCOPE, session!.user.tenantId, {
        id: updated.id,
        itemId,
        itemName: item.name,
        type: movementType,
        quantity: movementQty,
        previousStock: currentStockNum,
        reason: notes || undefined,
      })

      return NextResponse.json(updated)
    })
  } catch (error) {
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal

    logError('api/warehouses/[id]/stock', error)
    return NextResponse.json({ error: 'Failed to adjust warehouse stock' }, { status: 500 })
  }
}
