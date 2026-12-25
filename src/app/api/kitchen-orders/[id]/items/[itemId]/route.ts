import {assertRowFoundInScope} from '@/lib/branches/scope'
﻿import { type NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { updateKitchenOrderItemSchema } from '@/lib/validation/schemas/restaurant'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { billCommand, refuse } from '@/lib/pos/restaurant-bill'
import { lockTicket, refreshTicket, prepareLine } from '@/lib/pos/restaurant-kitchen'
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
  const {status,expectedStatus,expectedRemainingQuantity} = parsed.data
  const tenantId = session.user.tenantId
  const userId = await resolveUserIdRequired(session)
  return billCommand(request,session,userId,'kitchen.prepare',{id,itemId},parsed.data,async(db,scope)=>{
    const {order,batch,ticket} = await lockTicket(db,tenantId,scope,id)
    assertRowFoundInScope(scope,order)
    const item = batch.items.find(line=>line.id===itemId)
    if (!item) refuse('Allocation not found',404)
    if (!ticket.active || item.status !== expectedStatus || item.remainingQuantity !== expectedRemainingQuantity) {
      throw new AbortWrite(NextResponse.json({error:'Preparation changed',ticket,item},{status:409}))
    }
    await ensureLegacyOrderReadiness(db, tenantId, order.branchId, order.id)
    await prepareLine(db,tenantId,item,status)
    const confirmed = await refreshTicket(db,order,batch)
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
    return {branchId:order.branchId,result:{item,ticket:confirmed,active:confirmed.active}}
  })
}
