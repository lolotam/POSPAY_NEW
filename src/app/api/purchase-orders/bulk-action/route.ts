import { freezeOrders, uomErrorResponse, purchaseTransaction } from '@/lib/uom/purchase'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { NextRequest, NextResponse } from 'next/server'
import { requirePermission } from '@/lib/auth/roles'
import { requireQuota } from '@/lib/db/storage-quota'
import { purchaseOrders, purchaseOrderItems } from '@/lib/db/schema'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { validateBody } from '@/lib/validation/helpers'
import { purchaseOrderBulkActionSchema } from '@/lib/validation/schemas/purchases'
import { assertRowFoundInScope, scopeOf } from '@/lib/branches/scope'
import { BranchRowNotFoundError, BranchScopeError } from '@/lib/branches/errors'
import { hierarchyErrorResponse } from '@/lib/branches/http'

// Valid status transitions (same as single PO route)
const validTransitions: Record<string, string[]> = {
  'draft': ['submitted', 'cancelled'],
  'submitted': ['confirmed', 'cancelled'],
  'confirmed': ['cancelled'],
  'partially_received': ['cancelled'],
  'fully_received': ['cancelled'],
  'invoice_created': ['cancelled'],
  'cancelled': [],
}

// POST - Bulk action on purchase orders
export async function POST(request: NextRequest) {
  const parsed = await validateBody(request, purchaseOrderBulkActionSchema)
  if (!parsed.success) return parsed.response
  const { action, orderIds, cancellationReason } = parsed.data

  let result
  try {
  result = await purchaseTransaction(async (session, tx, _client, afterCommit) => {
    const permError = requirePermission(session, 'managePurchases')
    if (permError) return { error: permError }

    const quotaError = await requireQuota(session.user.tenantId, 'standard', undefined, tx)
    if (quotaError) return { error: quotaError }

    // Fetch all selected orders
    const orders = await tx.select({
      id: purchaseOrders.id,
      orderNo: purchaseOrders.orderNo,
      status: purchaseOrders.status,
      branchId: purchaseOrders.branchId,
    })
      .from(purchaseOrders)
      .where(and(eq(purchaseOrders.tenantId, session.user.tenantId), inArray(purchaseOrders.id, orderIds)))
      .orderBy(purchaseOrders.id).for('update')

    // Station 1.9b (spec 4.6, backlog 2, B27): every requested order of the
    // batch must exist (not hidden by RLS) and be in scope BEFORE any order is
    // written or broadcast. A missing or out-of-scope row rolls the whole batch
    // back and answers 404 ROW_NOT_FOUND / 403 without leaking any orderNo.
    const ordersById = new Map(orders.map((order) => [order.id, order]))
    for (const orderId of orderIds) {
      assertRowFoundInScope(scopeOf(session), ordersById.get(orderId))
    }

    if (action === 'submit') await freezeOrders(tx, scopeOf(session), session.user.tenantId, orders.filter(o => o.status === 'draft'))
    let processed = 0
    const errors: string[] = []
    const skipped: string[] = []

    for (const order of orders) {
      try {
        // Station 1.9, K6: every order of the batch is a row of a branch, so
        // its branch has to be inside the scope of the person before it is
        // written.
        assertRowFoundInScope(scopeOf(session), order)

        if (action === 'delete') {
          // Only draft orders can be deleted
          if (order.status !== 'draft') {
            errors.push(`${order.orderNo}: can only delete draft orders`)
            continue
          }

          await tx.delete(purchaseOrderItems)
            .where(and(eq(purchaseOrderItems.tenantId, session.user.tenantId), eq(purchaseOrderItems.purchaseOrderId, order.id)))
          await tx.delete(purchaseOrders)
            .where(and(eq(purchaseOrders.tenantId, session.user.tenantId), eq(purchaseOrders.id, order.id)))

          afterCommit(() => logAndBroadcast(session.user.tenantId, 'purchase-order', 'deleted', order.id, { branchIds: [order.branchId] }))
          processed++
          continue
        }

        // Map action to target status
        const targetStatus = action === 'submit' ? 'submitted'
          : action === 'confirm' ? 'confirmed'
          : 'cancelled'

        // Check valid transition
        const allowed = validTransitions[order.status] || []
        if (!allowed.includes(targetStatus)) {
          skipped.push(`${order.orderNo}: cannot ${action} from "${order.status}"`)
          continue
        }

        // For submit: check items exist
        if (action === 'submit') {
          const [{ count }] = await tx.select({ count: sql<number>`count(*)` })
            .from(purchaseOrderItems)
            .where(and(eq(purchaseOrderItems.tenantId, session.user.tenantId), eq(purchaseOrderItems.purchaseOrderId, order.id)))
          if (Number(count) === 0) {
            errors.push(`${order.orderNo}: no items`)
            continue
          }
        }

        // Build update
        const updateData: Record<string, unknown> = {
          status: targetStatus,
          updatedAt: new Date(),
        }

        if (action === 'confirm') {
          updateData.approvedBy = session.user.id
          updateData.approvedAt = new Date()
        }

        if (action === 'cancel') {
          updateData.cancellationReason = cancellationReason || `Bulk cancelled`
          updateData.cancelledAt = new Date()
        }

        await tx.update(purchaseOrders)
          .set(updateData)
          .where(and(eq(purchaseOrders.tenantId, session.user.tenantId), eq(purchaseOrders.id, order.id)))

        afterCommit(() => logAndBroadcast(session.user.tenantId, 'purchase-order', 'updated', order.id, {
          userId: session.user.id,
          entityName: order.orderNo,
          activityAction: action === 'cancel' ? 'cancel' : 'update',
          description: `Bulk ${action}: ${order.orderNo} → ${targetStatus}`,
          branchIds: [order.branchId],
        }))

        processed++
      } catch (error) {
        // Station 1.9b (spec 4.6, backlog 2): a scope refusal is never a
        // per-row message. It rolls the whole batch back and answers 403, so
        // the order number of a row of another branch never leaks.
        if (error instanceof BranchScopeError || error instanceof BranchRowNotFoundError) {
          throw error
        }
        errors.push(`${order.orderNo}: action failed`)
      }
    }

    // Check for missing orders
    const foundIds = new Set(orders.map(o => o.id))
    const missing = orderIds.filter(id => !foundIds.has(id))
    if (missing.length > 0) {
      errors.push(`${missing.length} order(s) not found`)
    }

    return { data: { processed, total: orderIds.length, errors, skipped } }
  })
  } catch (error) {
    const uom = uomErrorResponse(error)
    if (uom) return uom
    // Station 1.9: a branch outside the scope of the person is a 403, not a
    // server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }

  if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if ('error' in result) return result.error
  return NextResponse.json(result.data)
}
