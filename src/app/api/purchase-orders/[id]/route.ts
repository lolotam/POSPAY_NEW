import { balances } from '@/lib/uom/receiving'
import { getTableColumns } from 'drizzle-orm'
import { freezeOrders, parents, uomErrorResponse, purchaseTransaction } from '@/lib/uom/purchase'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenant } from '@/lib/db'
import { purchaseOrders, purchaseOrderItems, purchases, suppliers, warehouses, users, items as itemsTable, branches } from '@/lib/db/schema'
import { eq, and, sql } from 'drizzle-orm'
import { requirePermission } from '@/lib/auth/roles'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { updatePurchaseOrderSchema } from '@/lib/validation/schemas/purchases'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { branchOfWarehouse, assertStampsAgree } from '@/lib/branches/writers'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { assertRowFoundInScope, scopeOf, visibleRow } from '@/lib/branches/scope'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'

// Valid status transitions
// Note: 'partially_received' and 'fully_received' are set by the /receive endpoint, not direct status changes
const validTransitions: Record<string, string[]> = {
  'draft': ['submitted', 'cancelled'],
  'submitted': ['confirmed', 'cancelled'],  // Issue #45: Removed draft (no submitted→draft)
  'confirmed': ['cancelled'],  // Can also go to partially_received/fully_received via /receive endpoint
  'partially_received': ['cancelled'],  // Can receive more or create invoice
  'fully_received': ['cancelled'],  // All received, can create invoice
  'invoice_created': ['cancelled'],  // Issue #41: Allow cancellation from invoice_created
  'cancelled': [],
}

// GET single purchase order with items
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

  const result = await withAuthTenant(async (session, db) => {
    const { tenantId } = session.user

    // QA-022/035: a purchase order is a purchasing read.
    const permError = requirePermission(session, 'managePurchases')
    if (permError) return { error: permError }

    // Get purchase order with joins (RLS filters by tenant)
    const [order] = await db
      .select({
        id: purchaseOrders.id,
        branchId: purchaseOrders.branchId,
        branchTimeZone: branches.timezone,
        orderNo: purchaseOrders.orderNo,
        supplierId: purchaseOrders.supplierId,
        supplierName: suppliers.name,
        warehouseId: purchaseOrders.warehouseId,
        warehouseName: warehouses.name,
        expectedDeliveryDate: purchaseOrders.expectedDeliveryDate,
        subtotal: purchaseOrders.subtotal,
        taxAmount: purchaseOrders.taxAmount,
        total: purchaseOrders.total,
        status: purchaseOrders.status,
        notes: purchaseOrders.notes,
        createdBy: purchaseOrders.createdBy,
        createdByName: users.fullName,
        approvedBy: purchaseOrders.approvedBy,
        approvedAt: purchaseOrders.approvedAt,
        cancellationReason: purchaseOrders.cancellationReason,
        cancelledAt: purchaseOrders.cancelledAt,
        tags: purchaseOrders.tags,
        createdAt: purchaseOrders.createdAt,
        updatedAt: purchaseOrders.updatedAt,
      })
      .from(purchaseOrders)
      .leftJoin(branches, and(eq(purchaseOrders.branchId, branches.id), eq(branches.tenantId, tenantId)))
      .leftJoin(suppliers, and(eq(purchaseOrders.supplierId, suppliers.id), eq(suppliers.tenantId, tenantId)))
      .leftJoin(warehouses, and(eq(purchaseOrders.warehouseId, warehouses.id), eq(warehouses.tenantId, tenantId)))
      .leftJoin(users, and(eq(purchaseOrders.createdBy, users.id), eq(users.tenantId, tenantId)))
      .where(and(eq(purchaseOrders.id, id), eq(purchaseOrders.tenantId, tenantId)))

    // Station 1.9b, disposition D: an order of a branch outside the scope of
    // the person answers like an order that does not exist.
    if (!visibleRow(scopeOf(session), order)) {
      return { error: NextResponse.json({ error: 'Purchase order not found' }, { status: 404 }) }
    }

    // Get items
    const items = await db
      .select({
        ...getTableColumns(purchaseOrderItems),
        itemName: purchaseOrderItems.itemName,
        itemSku: itemsTable.sku,
        itemBarcode: itemsTable.barcode,
        itemOemPartNumber: itemsTable.oemPartNumber,
        itemPluCode: itemsTable.pluCode,
        quantity: purchaseOrderItems.quantity,
        receivedQuantity: purchaseOrderItems.receivedQuantity,
        unitPrice: purchaseOrderItems.unitPrice,
        tax: purchaseOrderItems.tax,
        total: purchaseOrderItems.total,
      })
      .from(purchaseOrderItems)
      .leftJoin(itemsTable, and(eq(purchaseOrderItems.itemId, itemsTable.id), eq(itemsTable.tenantId, tenantId)))
      .where(and(eq(purchaseOrderItems.purchaseOrderId, id), eq(purchaseOrderItems.tenantId, tenantId)))

    // Get linked purchase invoices
    const linkedInvoices = await db
      .select({
        id: purchases.id,
        purchaseNo: purchases.purchaseNo,
        status: purchases.status,
        total: purchases.total,
      })
      .from(purchases)
      .where(and(eq(purchases.purchaseOrderId, id), eq(purchases.branchId, order.branchId), eq(purchases.tenantId, tenantId)))

    const currencyCode = await getTenantCurrency(db, tenantId)
    const detail = await balances(db, tenantId, id, order.branchId, currencyCode, items)
    return { data: { ...order, items: detail, linkedInvoices, currencyCode } }
  })

  if (!result) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if ('error' in result) {
    return result.error
  }
  return NextResponse.json(result.data)
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }
}

// PUT update purchase order
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

  const parsed = await validateBody(request, updatePurchaseOrderSchema)
  if (!parsed.success) return parsed.response
  const {
    supplierId,
    warehouseId,
    expectedDeliveryDate,
    notes,
    tags,
    status,
    cancellationReason,
    expectedUpdatedAt,
    changesSummary
  } = parsed.data

  const result = await purchaseTransaction(async (session, tx, _client, afterCommit) => {
    const permError = requirePermission(session, 'managePurchases')
    if (permError) return { error: permError }

    // Lock and get current order to prevent race conditions (RLS filters by tenant)
    const [currentOrder] = await tx
      .select()
      .from(purchaseOrders)
      .where(and(eq(purchaseOrders.id, id), eq(purchaseOrders.tenantId, session.user.tenantId)))
      .for('update')

    // Station 1.9b, B27: fail when RLS hides the purchase order.
    assertRowFoundInScope(scopeOf(session), currentOrder)

    // Optimistic locking check
    if (expectedUpdatedAt) {
      const clientTime = new Date(expectedUpdatedAt).getTime()
      const serverTime = currentOrder.updatedAt ? new Date(currentOrder.updatedAt).getTime() : 0
      if (serverTime > clientTime) {
        return { error: NextResponse.json({
          error: 'This record was modified by another user. Please refresh and try again.',
          code: 'CONFLICT'
        }, { status: 409 }) }
      }
    }

    // Validate status transitions
    if (status !== undefined && status !== currentOrder.status) {
      const allowedTransitions = validTransitions[currentOrder.status] || []
      if (!allowedTransitions.includes(status)) {
        return { error: NextResponse.json({
          error: `Cannot change status from "${currentOrder.status}" to "${status}". Allowed: ${allowedTransitions.join(', ') || 'none'}`
        }, { status: 400 }) }
      }

      // Validate empty items on submission
      if (status === 'submitted' && currentOrder.status === 'draft') {
        const itemCount = await tx
          .select({ count: sql<number>`count(*)` })
          .from(purchaseOrderItems)
          .where(and(eq(purchaseOrderItems.purchaseOrderId, id), eq(purchaseOrderItems.tenantId, session.user.tenantId)))

        if (Number(itemCount[0].count) === 0) {
          return { error: NextResponse.json({
            error: 'Cannot submit a purchase order with no items. Please add at least one item.'
          }, { status: 400 }) }
        }
      }
    }

    // Supplier can only be changed on draft orders
    if (currentOrder.status !== 'draft' && supplierId !== undefined) {
      return { error: NextResponse.json({ error: 'Supplier can only be changed on draft orders' }, { status: 400 }) }
    }

    if (supplierId) await parents(tx, session.user.tenantId, session.user.id, supplierId)
    // Warehouse can be changed only on draft or submitted orders
    const lockedStatuses = ['confirmed', 'partially_received', 'fully_received', 'invoice_created', 'cancelled']
    if (lockedStatuses.includes(currentOrder.status) && warehouseId !== undefined) {
      return { error: NextResponse.json({ error: 'Warehouse cannot be changed after order is confirmed' }, { status: 400 }) }
    }

    // Station 1.8: a stock location may only be replaced by one on the branch
    // of the order itself. A draft cannot be moved to another branch either:
    // the order keeps the site it was stamped with.
    if (warehouseId !== undefined && warehouseId !== currentOrder.warehouseId) {
      try {
        const warehouseBranchId = await branchOfWarehouse(
          tx,
          session.user.tenantId,
          warehouseId
        )
        assertStampsAgree(
          currentOrder.branchId,
          warehouseBranchId,
          'The stock location of this order belongs to another branch than the order itself.'
        )
      } catch (error) {
        const conflict = hierarchyErrorResponse(error)
        if (conflict) return { error: conflict }
        throw error
      }
    }

    // Build update data
    const updateData: Record<string, unknown> = { updatedAt: new Date() }

    if (supplierId !== undefined) updateData.supplierId = supplierId
    if (warehouseId !== undefined) updateData.warehouseId = warehouseId
    if (expectedDeliveryDate !== undefined) updateData.expectedDeliveryDate = expectedDeliveryDate || null
    if (notes !== undefined) updateData.notes = notes || null
    if (tags !== undefined) updateData.tags = tags.length > 0 ? JSON.stringify(tags) : null

    if (status !== undefined) {
      updateData.status = status

      if (status === 'confirmed' && currentOrder.status === 'submitted') {
        updateData.approvedBy = session.user.id
        updateData.approvedAt = new Date()
      }

      if (status === 'cancelled') {
        updateData.cancellationReason = cancellationReason || null
        updateData.cancelledAt = new Date()
      }
    }

    if (status === 'submitted' && currentOrder.status === 'draft') await freezeOrders(tx, scopeOf(session), session.user.tenantId, [currentOrder])
    const [updated] = await tx.update(purchaseOrders)
      .set(updateData)
      .where(and(eq(purchaseOrders.id, id), eq(purchaseOrders.tenantId, session.user.tenantId)))
      .returning()

    if (!updated) {
      return { error: NextResponse.json({ error: 'Purchase order not found' }, { status: 404 }) }
    }

    // Build change description
    const changes: string[] = []
    if (status !== undefined && status !== currentOrder.status) {
      changes.push(`status → ${status}`)
    }
    if (supplierId !== undefined && supplierId !== currentOrder.supplierId) {
      changes.push('supplier changed')
    }
    if (warehouseId !== undefined && warehouseId !== currentOrder.warehouseId) {
      changes.push('warehouse changed')
    }
    if (expectedDeliveryDate !== undefined && expectedDeliveryDate !== currentOrder.expectedDeliveryDate) {
      changes.push('delivery date changed')
    }
    if (notes !== undefined && notes !== currentOrder.notes) {
      changes.push('notes updated')
    }
    if (tags !== undefined) {
      changes.push('tags updated')
    }
    if (changesSummary) {
      changes.push(changesSummary)
    }

    const description = changes.length > 0
      ? `${updated.orderNo}: ${changes.join(', ')}`
      : `Saved ${updated.orderNo}`

    afterCommit(() => logAndBroadcast(session.user.tenantId, 'purchase-order', 'updated', id, {
      userId: session.user.id,
      entityName: updated.orderNo,
      activityAction: status !== undefined && status !== currentOrder.status && status === 'cancelled' ? 'cancel' : 'update',
      description,
      branchIds: [updated.branchId],
    }))

    return { data: updated }
  })

  if (!result) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if ('error' in result) {
    return result.error
  }
  return NextResponse.json(result.data)
  } catch (error) {
    const uom = uomErrorResponse(error)
    if (uom) return uom
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    throw error
  }
}

// DELETE purchase order
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

  const result = await purchaseTransaction(async (session, tx, _client, afterCommit) => {
    const permError = requirePermission(session, 'managePurchases')
    if (permError) return { error: permError }

    // Get current order (RLS filters by tenant)
    const [currentOrder] = await tx
      .select()
      .from(purchaseOrders)
      .where(and(eq(purchaseOrders.id, id), eq(purchaseOrders.tenantId, session.user.tenantId)))

    // Station 1.9b, B27: fail when RLS hides the purchase order.
    assertRowFoundInScope(scopeOf(session), currentOrder)

    // Can only delete draft orders
    if (currentOrder.status !== 'draft') {
      return { error: NextResponse.json({ error: 'Only draft orders can be deleted. Cancel the order instead.' }, { status: 400 }) }
    }

    // Delete items first
    await tx.delete(purchaseOrderItems)
      .where(and(eq(purchaseOrderItems.purchaseOrderId, id), eq(purchaseOrderItems.tenantId, session.user.tenantId)))

    // Delete order
    await tx.delete(purchaseOrders)
      .where(and(eq(purchaseOrders.id, id), eq(purchaseOrders.tenantId, session.user.tenantId)))

    afterCommit(() => logAndBroadcast(session.user.tenantId, 'purchase-order', 'deleted', id, { branchIds: [currentOrder.branchId] }))

    return { data: { success: true } }
  })

  if (!result) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if ('error' in result) {
    return result.error
  }
  return NextResponse.json(result.data)
  } catch (error) {
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    throw error
  }
}
