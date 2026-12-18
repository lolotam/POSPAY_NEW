import {direct,isPrepared} from '@/lib/pos/offline/replay'
import {requireBranchAccess} from '@/lib/branches/scope'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { deferIfCollecting } from '@/lib/effects/scope'
﻿import { type NextRequest, NextResponse } from 'next/server'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { ORDER_TYPE_NOT_ALLOWED } from '@/lib/pos/restaurant-order-type-policy'
import { canTakeOrderType } from '@/lib/pos/restaurant-order-type-access'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { sendRestaurantOrderSchema } from '@/lib/validation/schemas/restaurant'
import { assertUnpaid, billCommand, lockBill, refuse } from '@/lib/pos/restaurant-bill'
import { submitHeld } from '@/lib/pos/restaurant-kitchen'
import { logError } from '@/lib/ai/error-logger'

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await authWithCompany()
    if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const denied = requirePermission(session, 'takeRestaurantOrders')
    if (denied) return denied
    const resource = validateParams(await params, idParamSchema)
    if (!resource.success) return resource.response
    if(await isPrepared(request))return direct(request,'kitchen.send',resource.data.id)
    const body = await validateBody(request, sendRestaurantOrderSchema)
    if (!body.success) return body.response
    const { id } = resource.data
    const userId = await resolveUserIdRequired(session)
    return await billCommand(request, session, userId, 'restaurant.send', { id }, body.data, async (db, scope) => {
      const order = await lockBill(db, session.user.tenantId, scope, id, body.data.expectedUpdatedAt)
      // The order type of the order the person sends: the waiter sends the
      // orders of the tables and of the cars, and never a takeaway or a
      // delivery, not even one that is already there.
      if (!canTakeOrderType(session, order.orderType)) refuse('Order type not allowed', 403, ORDER_TYPE_NOT_ALLOWED)
      requireBranchAccess(scope,order.branchId)
      await assertUnpaid(db, order)
      if (order.status !== 'open' || order.saleId) refuse('Order cannot be sent', 409)
      if (order.orderType === 'dine_in' && !order.tableId) refuse('Table required')
      const result = await submitHeld(db, order)
      const batch = result.batch
      if (batch) deferIfCollecting(() => logAndBroadcast(order.tenantId, 'kitchen-order', 'created',
        batch.id, { branchIds: [order.branchId] }, { restaurantOrderId: id }))
      return { branchId: order.branchId, result }
    })
  } catch (error) {
    logError('api/restaurant-orders/[id]/send', error)
    return NextResponse.json({ error: 'Submission failed' }, { status: 500 })
  }
}
