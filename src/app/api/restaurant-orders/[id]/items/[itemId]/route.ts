import {direct,isPrepared} from '@/lib/pos/offline/replay'
import { type NextRequest, NextResponse } from 'next/server'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { ORDER_TYPE_NOT_ALLOWED } from '@/lib/pos/restaurant-order-type-policy'
import { canTakeOrderType } from '@/lib/pos/restaurant-order-type-access'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { removeRestaurantOrderItemSchema, updateRestaurantOrderItemSchema } from '@/lib/validation/schemas/restaurant'
import { restaurantOrderItems, restaurantOrders } from '@/lib/db/schema'
import { findOpenShiftOfCashier } from '@/lib/branches/operations'
import { assertRowFoundInScope, requireBranchAccess } from '@/lib/branches/scope'
import { canChangeTableBillAmount, lockTableBillWrites } from '@/lib/pos/open-table-bills'
import { acceptedLine, assertUnpaid, billCommand, lockBill, nextBillVersion, priceBill, refuse, releaseTable } from '@/lib/pos/restaurant-bill'
import { kitchenProjection, withdraw } from '@/lib/pos/restaurant-kitchen'
import { resolveSalePosProfileRules } from '@/lib/pos/profile-rules'
import { logActivityTx } from '@/lib/utils/activity-log'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { compareMoney } from '@/lib/money'
import { commitDeliveryGuard, deliveryDecisionPolicyFromLock } from '@/lib/pos/delivery/commitment'
import { lockDeliveryPolicy } from '@/lib/pos/delivery/locks'
import { lockKitchenRouting } from '@/lib/pos/kitchen-stations'
import { ensureLegacyOrderReadiness, syncOrderReadiness } from '@/lib/restaurant/customer-display/readiness'

type Context = { params: Promise<{ id: string; itemId: string }> }
type Change = z.infer<typeof updateRestaurantOrderItemSchema>

async function correct(request: NextRequest, { params }: Context, remove: boolean) {
  try {
    const session = await authWithCompany()
    if (!session) return NextResponse.json({error:'Unauthorized'}, {status:401})
    const denied = requirePermission(session, 'takeRestaurantOrders')
    if (denied) return denied
    // Once the kitchen got the order, withdrawing the last line cancels the
    // order, and that cancellation is the work of the station of the
    // restaurant, as in the order route. What was sent is read inside the
    // transaction below, under the same locks as the write.
    let mayManageOrders = true
    {
      const deniedManage = requirePermission(session, 'manageRestaurantOrders')
      if (deniedManage) {
        if (deniedManage.status === 503) return deniedManage
        mayManageOrders = false
      }
    }
    const resource = validateParams(await params, z.object({id:z.string().uuid(),itemId:z.string().uuid()}))
    if (!resource.success) return resource.response
    const { id, itemId } = resource.data
    if(await isPrepared(request))return direct(request,remove?'line.remove':'line.update',id,itemId)
    const parsed = remove ? await validateBody(request, removeRestaurantOrderItemSchema)
      : await validateBody(request, updateRestaurantOrderItemSchema, { keepNulls: true })
    if (!parsed.success) return parsed.response
    const data: Change = remove ? { ...parsed.data, quantity: 0 } : parsed.data
    const tenantId = session.user.tenantId
    const userId = await resolveUserIdRequired(session)
    return await billCommand(request, session, userId, 'restaurant.correct', {id,itemId}, data, async (db,scope) => {
      const where = and(eq(restaurantOrders.tenantId,tenantId),eq(restaurantOrders.id,id))
      const [preview] = await db.select({branchId:restaurantOrders.branchId,orderType:restaurantOrders.orderType}).from(restaurantOrders).where(where)
      assertRowFoundInScope(scope,preview)
      requireBranchAccess(scope,preview.branchId)
      const opening = await findOpenShiftOfCashier(db, tenantId, userId, preview.branchId, 'share')
      const shift = await lockTableBillWrites(db,tenantId,preview.branchId)
      if (!canChangeTableBillAmount(shift)) refuse('Shift closed',409)
      // Station 5.10 (slot 2b): the branch delivery policy lock precedes the order row.
      const policyLock = preview.orderType === 'delivery'
        ? await lockDeliveryPolicy(db, tenantId, preview.branchId, 'share')
        : null
      if (policyLock && !policyLock.branchFound) refuse('Restaurant order not found', 404)
      await lockKitchenRouting(db, tenantId, scope, [preview.branchId], 'shared')
      const order = await lockBill(db,tenantId,scope,id,data.expectedUpdatedAt)
      // The order type of the order the person touches: the waiter never
      // touches a takeaway or a delivery, not even one that is already there.
      if (!canTakeOrderType(session, order.orderType)) refuse('Order type not allowed', 403, ORDER_TYPE_NOT_ALLOWED)
      if (order.status !== 'open' || order.branchId !== preview.branchId) refuse('Cannot edit order',409)
      await assertUnpaid(db,order)
      const target = and(eq(restaurantOrderItems.tenantId,tenantId),eq(restaurantOrderItems.orderId,id),
        eq(restaurantOrderItems.id,itemId))
      await db.select({id:restaurantOrderItems.id}).from(restaurantOrderItems).where(target).for('update')
      const current = await kitchenProjection(db,order,true,true,true)
      const line = current.items.find(row => row.id === itemId)
      if (!line) refuse('Line not found',404)
      const at = new Date()
      const profile = await resolveSalePosProfileRules(db,{tenantId,userId,branchId:order.branchId,scope})
      // An increase of an accepted delivery is a fresh obligation; the
      // previous eligible merchandise is captured before any mutation.
      let oldEligible: string | null = null
      if (order.orderType === 'delivery' &&
        order.deliveryPolicyState !== 'draft' && order.deliveryPolicyState !== 'unclassified') {
        oldEligible = (await priceBill(db, order, profile)).eligibleAmount
      }
      const replace = data.affectedQuantity !== undefined
      const quantity = replace ? line.quantity - data.affectedQuantity! : data.quantity ?? line.quantity
      const withdrawn = replace ? data.affectedSentQuantity! : Math.max(0,line.sentQuantity - quantity)
      if (quantity < 0 || withdrawn > line.sentQuantity ||
          (replace && data.affectedQuantity! - withdrawn > line.unsentQuantity)) refuse('Invalid quantity')
      // Withdrawing the only line of the order cancels the order. Once the
      // kitchen got the order, only the station of the restaurant may cancel
      // it. The projection was read under the lock of the order, so a send or
      // a cancel that races this write is serialized with it.
      const cancelsOrder = !replace && quantity === 0 && current.items.length === 1
      if (cancelsOrder && current.hasSent && !mayManageOrders) {
        refuse('Only the station of the restaurant may cancel an order that was sent to the kitchen',
          403,'INSUFFICIENT_PERMISSIONS')
      }
      await ensureLegacyOrderReadiness(db, tenantId, order.branchId, id)
      const { ids, affected } = await withdraw(db,current,line,withdrawn,{
        userId,openingId:opening?.id ?? null,at,reason:data.cancellationReason,correctionId:crypto.randomUUID(),
      })
      let replacementId: string | undefined
      const patch: Partial<typeof restaurantOrderItems.$inferInsert> = {quantity}
      if (replace || data.unitPrice !== undefined || data.performers !== undefined) {
        if (!line.itemId) refuse('Item unavailable')
        const accepted = await acceptedLine(db,order,{
          itemId:line.itemId,quantity:data.affectedQuantity ?? quantity,
          modifiers:data.modifiers ?? (line.modifiers ?? []) as {id:string}[],
          notes:data.notes === undefined ? line.notes : data.notes,
          performers:data.performers ?? line.performers ?? undefined,
          unitPrice:data.unitPrice ?? line.unitPrice,
        },profile,data.unitPrice === undefined)
        if (replace) {
          const [replacement] = await db.insert(restaurantOrderItems).values({
            ...accepted, unitPrice:data.modifiers === undefined ? line.unitPrice : accepted.unitPrice,
          }).returning()
          replacementId = replacement.id
        } else if (data.unitPrice !== undefined) {
          patch.unitPrice = accepted.unitPrice
          if (line.sentQuantity && patch.unitPrice !== line.unitPrice) {
            await logActivityTx(db,{tenantId,userId,action:'update',entityType:'restaurant_order_item',
              entityId:itemId,createdAt:at,metadata:{restaurantOrderId:id,oldUnitPrice:line.unitPrice,newUnitPrice:patch.unitPrice}})
          }
        } else patch.performers = accepted.performers
      }
      await db.update(restaurantOrderItems).set(patch).where(target)
      const empty = !replacementId && !quantity && current.items.length === 1
      const adjusted = empty ? {...order,tipAmount:'0',discountType:null,discountValue:null,discountReason:null} : order
      const pricedNow = await priceBill(db,adjusted,profile)
      const {header} = pricedNow
      if (!empty && oldEligible !== null &&
        (quantity > line.quantity || compareMoney(pricedNow.eligibleAmount, oldEligible, pricedNow.currency) > 0)) {
        // The increased obligation needs a fresh eligible decision; a refusal
        // rolls back the line change, the withdrawal and every side effect.
        await commitDeliveryGuard(db, {
          tenantId,
          actorUserId: userId,
          order,
          policy: deliveryDecisionPolicyFromLock(policyLock),
          mode: 'mutation',
          fresh: true,
          now: new Date(),
        })
      }
      if (empty) await releaseTable(db,order)
      const [saved] = await db.update(restaurantOrders).set({
        ...header, updatedAt: nextBillVersion,
        ...(empty && {status:'cancelled',cancelledAt:at,cancellationReason:data.cancellationReason ?? null,
          tipAmount:'0',discountType:null,discountValue:null,discountReason:null}),
      }).where(where).returning()
      await syncOrderReadiness(db, tenantId, order.branchId, id)
      const result = await kitchenProjection(db, saved, false, true)
      logAndBroadcast(tenantId,'restaurant-order','updated',id,{branchIds:[order.branchId]})
      for (const batch of affected) logAndBroadcast(tenantId,'kitchen-order','updated',batch,{branchIds:[order.branchId]},{restaurantOrderId:id})
      return {branchId:order.branchId,result:{...result,originalId:itemId,replacementId,withdrawalIds:ids}}
    })
  } catch (error) {
    logError('api/restaurant-orders/[id]/items/[itemId]',error)
    return NextResponse.json({error:'Correction failed'},{status:500})
  }
}

export function PUT(request: NextRequest, context: Context) { return correct(request,context,false) }
export function DELETE(request: NextRequest, context: Context) { return correct(request,context,true) }
