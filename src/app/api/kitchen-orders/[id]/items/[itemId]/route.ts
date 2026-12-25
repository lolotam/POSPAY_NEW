import {assertRowFoundInScope} from '@/lib/branches/scope'
import { type NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { updateKitchenOrderItemSchema } from '@/lib/validation/schemas/restaurant'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { billCommand, refuse } from '@/lib/pos/restaurant-bill'
import { lockTicket, refreshTicket, prepareLine } from '@/lib/pos/restaurant-kitchen'
import { allowListedKitchenItem, isPortionActive } from '@/lib/pos/kitchen-station-progress'
import { AbortWrite } from '@/lib/idempotency'
import { ensureLegacyOrderReadiness, syncOrderReadiness } from '@/lib/restaurant/customer-display/readiness'
import { recordKdsCollectionIfFinal } from '@/lib/restaurant/customer-display/collection'

export async function PUT(request: NextRequest, {params}:{params:Promise<{id:string;itemId:string}>}) {
  const session = await authWithCompany()
  if (!session) return NextResponse.json({error:'Unauthorized'},{status:401})
  const denied = requirePermission(session,'manageRestaurantOrders')
  if (denied) return denied
  const resource = validateParams(await params,z.object({id:z.string().uuid(),itemId:z.string().uuid()}))
  if (!resource.success) return resource.response
  const parsed = await validateBody(request,updateKitchenOrderItemSchema)
  if (!parsed.success) return parsed.response
  const {id,itemId} = resource.data
  const {status,expectedStatus,expectedRemainingQuantity,stationId,allStations} = parsed.data
  const tenantId = session.user.tenantId
  const userId = await resolveUserIdRequired(session)
  return billCommand(request,session,userId,'kitchen.prepare',{id,itemId},parsed.data,async(db,scope)=>{
    const {order,batch,ticket,writeScope} = await lockTicket(db,tenantId,scope,id,{stationId,allStations,itemId})
    assertRowFoundInScope(scope,order)
    const item = batch.items.find(line=>line.id===itemId)
    if (!item) refuse('Allocation not found',404)
    const safeItem = batch.routingVersion === 1 ? allowListedKitchenItem(item, item.stationPortionId) : item
    if (item.status !== expectedStatus || item.remainingQuantity !== expectedRemainingQuantity) {
      throw new AbortWrite(NextResponse.json({error:'Preparation changed',ticket,item:safeItem},{status:409}))
    }
    const targetActive = batch.routingVersion === 1 && writeScope.portion
      ? ticket.active && isPortionActive(writeScope.portion)
      : ticket.active
    if (!targetActive) {
      if (batch.routingVersion === 1) refuse('Ticket inactive',409)
      throw new AbortWrite(NextResponse.json({error:'Preparation changed',ticket,item:safeItem},{status:409}))
    }
    await ensureLegacyOrderReadiness(db, tenantId, order.branchId, order.id)
    await prepareLine(db,tenantId,item,status)
    const confirmed = batch.routingVersion === 1
      ? await refreshTicket(db,order,batch,{
          portionIds: item.stationPortionId ? [item.stationPortionId] : undefined,
          stationId: writeScope.stationId ?? writeScope.portion?.stationId,
        })
      : await refreshTicket(db,order,batch)
    const updatedItem = batch.routingVersion === 1 ? allowListedKitchenItem(item, item.stationPortionId) : item
    if (status === 'served') {
      await recordKdsCollectionIfFinal(db, {
        tenantId,
        branchId: order.branchId,
        orderId: order.id,
        actorUserId: userId,
        servedAllocationIds: [item.id],
      })
    }
    await syncOrderReadiness(db, tenantId, order.branchId, order.id)
    logAndBroadcast(tenantId,'kitchen-order','updated',id,{branchIds:[order.branchId]},{restaurantOrderId:order.id})
    return {branchId:order.branchId,result:{item:updatedItem,ticket:confirmed,active:confirmed.active}}
  })
}
