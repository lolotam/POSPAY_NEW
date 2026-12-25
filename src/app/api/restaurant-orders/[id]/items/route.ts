import {direct,isPrepared} from '@/lib/pos/offline/replay'
import { kitchenProjection } from '@/lib/pos/restaurant-kitchen'
import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { ORDER_TYPE_NOT_ALLOWED } from '@/lib/pos/restaurant-order-type-policy'
import { canTakeOrderType } from '@/lib/pos/restaurant-order-type-access'
import { withTenant } from '@/lib/db'
import { restaurantOrders, restaurantOrderItems } from '@/lib/db/schema'
import { and, eq } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { addRestaurantOrderItemSchema } from '@/lib/validation/schemas/restaurant'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { assertRowFoundInScope, scopeOf, visibleRow } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { canChangeTableBillAmount, lockTableBillWrites } from '@/lib/pos/open-table-bills'
import { commitDeliveryGuard, deliveryDecisionPolicyFromLock } from '@/lib/pos/delivery/commitment'
import { lockDeliveryPolicy } from '@/lib/pos/delivery/locks'
import { ensureLegacyOrderReadiness, syncOrderReadiness } from '@/lib/restaurant/customer-display/readiness'

// GET all items for a restaurant order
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
    const { id: orderId } = paramsParsed.data

    return await withTenant(session, async (db) => {
      // Verify order exists
      const order = await db.query.restaurantOrders.findFirst({
        where: and(eq(restaurantOrders.tenantId, session.user.tenantId), eq(restaurantOrders.id, orderId)),
      })

      // Station 1.9b: the lines belong to the order, so an order of a
      // branch outside the scope of the person is answered like an order
      // that does not exist (P).
      const visibleOrder = visibleRow(scopeOf(session), order)

      if (!visibleOrder) {
        return NextResponse.json({ error: 'Restaurant order not found' }, { status: 404 })
      }

      const orderItems = await db.query.restaurantOrderItems.findMany({
        where: and(eq(restaurantOrderItems.tenantId, session.user.tenantId), eq(restaurantOrderItems.orderId, orderId)),
        with: {
          item: true,
        },
      })

      const projection = await kitchenProjection(db, visibleOrder)
      return NextResponse.json(projection.items.map(line => ({
        ...line, item: orderItems.find(row => row.id === line.id)?.item,
      })))
    })
  } catch (error) {
    // Station 1.9: a branch outside the scope of the person is a 403, not a
    // server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/restaurant-orders/[id]/items', error)
    return NextResponse.json({ error: 'Failed to fetch order items' }, { status: 500 })
  }
}

import { acceptedLine, assertUnpaid, billCommand, lockBill, nextBillVersion, priceBill, refuse } from '@/lib/pos/restaurant-bill'
import { resolveSalePosProfileRules } from '@/lib/pos/profile-rules'

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'takeRestaurantOrders')
    if (permError) return permError

    const quotaError = await requireQuota(session!.user.tenantId, 'standard')
    if (quotaError) return quotaError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id: orderId } = paramsParsed.data
    if(await isPrepared(request))return direct(request,'line.add',orderId)
    const parsed = await validateBody(request, addRestaurantOrderItemSchema)
    if (!parsed.success) return parsed.response
    const tenantId = session.user.tenantId
    const userId = await resolveUserIdRequired(session)
    return await billCommand(request, session, userId, 'restaurant.add', { orderId }, parsed.data, async (db, scope) => {
      const where = and(eq(restaurantOrders.tenantId, tenantId), eq(restaurantOrders.id, orderId))
      const [preview] = await db.select({ branchId: restaurantOrders.branchId, orderType: restaurantOrders.orderType }).from(restaurantOrders).where(where)
      assertRowFoundInScope(scope, preview)
      const shift = await lockTableBillWrites(db, tenantId, preview.branchId)
      if (!canChangeTableBillAmount(shift)) throw new Error('SHIFT_NOT_OPEN')
      // Station 5.10 (slot 2b): the branch delivery policy lock precedes the order row.
      const policyLock = preview.orderType === 'delivery'
        ? await lockDeliveryPolicy(db, tenantId, preview.branchId, 'share')
        : null
      if (policyLock && !policyLock.branchFound) refuse('Restaurant order not found', 404)
      const order = await lockBill(db, tenantId, scope, orderId, parsed.data.expectedUpdatedAt)
      if (order.branchId !== preview.branchId || order.orderType !== preview.orderType) refuse('Order changed', 409)
      // The order type of the order the person touches: the waiter never
      // touches a takeaway or a delivery, not even one that is already there.
      if (!canTakeOrderType(session, order.orderType)) refuse('Order type not allowed', 403, ORDER_TYPE_NOT_ALLOWED)
      await assertUnpaid(db, order)
      if (order.status !== 'open') refuse('Order is not open', 409)
      const profile = await resolveSalePosProfileRules(db, { tenantId, userId, scope, branchId: order.branchId })
      const line = await acceptedLine(db, order, parsed.data, profile)
      await ensureLegacyOrderReadiness(db, tenantId, order.branchId, orderId)
      await db.insert(restaurantOrderItems).values(line)
      // Adding an item to an accepted delivery increases the obligation: a
      // fresh decision must still find it eligible. A refusal rolls back the
      // inserted line with the transaction. Draft edits stay incremental.
      await commitDeliveryGuard(db, {
        tenantId,
        actorUserId: userId,
        order,
        policy: deliveryDecisionPolicyFromLock(policyLock),
        mode: 'mutation',
        fresh: true,
        now: new Date(),
      })
      const { header } = await priceBill(db, order, profile)
      const [saved] = await db.update(restaurantOrders).set({ ...header, updatedAt: nextBillVersion })
        .where(where).returning()
      await syncOrderReadiness(db, tenantId, order.branchId, orderId)
      logAndBroadcast(tenantId, 'restaurant-order', 'updated', orderId, { branchIds: [order.branchId] })
      return { branchId: order.branchId, result: await kitchenProjection(db, saved, false, true) }
    })
  } catch (error) {
    if (error instanceof Error && error.message === 'SHIFT_NOT_OPEN') {
      return NextResponse.json({ error: 'Shift closed', code: 'SHIFT_NOT_OPEN', reason: 'SHIFT_NOT_OPEN' }, { status: 409 })
    }
    logError('api/restaurant-orders/[id]/items', error)
    return NextResponse.json({ error: 'Failed to add item' }, { status: 500 })
  }
}
