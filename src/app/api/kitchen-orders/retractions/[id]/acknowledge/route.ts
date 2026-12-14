import {requireBranchAccess} from '@/lib/branches/scope'
﻿import { type NextRequest, NextResponse } from 'next/server'
import { and, eq, isNull } from 'drizzle-orm'
import { z } from 'zod'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { branchFilter } from '@/lib/branches/scope'
import { restaurantOrderItemVoids, restaurantOrders as o, kitchenOrders as b,
  kitchenOrderItems as k, restaurantOrderItems as line } from '@/lib/db/schema'
import { billCommand, refuse } from '@/lib/pos/restaurant-bill'
import { logAndBroadcast } from '@/lib/websocket/broadcast'

export async function POST(request: NextRequest, { params }: { params: Promise<{id:string}> }) {
  const session = await authWithCompany()
  if (!session) return NextResponse.json({error:'Unauthorized'}, {status:401})
  const denied = requirePermission(session,'manageRestaurantOrders')
  if (denied) return denied
  const parsed = validateParams(await params,idParamSchema)
  if (!parsed.success) return parsed.response
  const body = await validateBody(request,z.object({}).strict())
  if (!body.success) return body.response
  const { id } = parsed.data
  const { tenantId } = session.user
  const userId = await resolveUserIdRequired(session)
  return billCommand(request,session,userId,'kitchen.acknowledge',{id},body.data,async(db,scope)=>{
    const where = and(eq(restaurantOrderItemVoids.tenantId,tenantId),eq(restaurantOrderItemVoids.id,id))
    const [notice] = await db.select({branchId:o.branchId,orderId:o.id,batch:b.id,ack:restaurantOrderItemVoids.acknowledgedAt}).from(restaurantOrderItemVoids)
      .innerJoin(o,and(eq(o.tenantId,tenantId),eq(o.id,restaurantOrderItemVoids.restaurantOrderId),eq(o.branchId,restaurantOrderItemVoids.branchId)))
      .innerJoin(line,and(eq(line.tenantId,tenantId),eq(line.id,restaurantOrderItemVoids.restaurantOrderItemId),eq(line.orderId,o.id)))
      .innerJoin(k,and(eq(k.tenantId,tenantId),eq(k.id,restaurantOrderItemVoids.kitchenOrderItemId),eq(k.restaurantOrderItemId,line.id)))
      .innerJoin(b,and(eq(b.tenantId,tenantId),eq(b.id,k.kitchenOrderId),eq(b.restaurantOrderId,o.id)))
      .where(and(where,branchFilter(scope,o.branchId))).for('update',{of:restaurantOrderItemVoids})
    if (!notice) refuse('Withdrawal not found',404)
    requireBranchAccess(scope,notice.branchId)
    const acknowledgedAt = notice.ack ?? new Date()
    if (!notice.ack) {
      await db.update(restaurantOrderItemVoids).set({acknowledgedAt,acknowledgedBy:userId}).where(and(where,isNull(restaurantOrderItemVoids.acknowledgedAt)))
      logAndBroadcast(tenantId,'kitchen-order','updated',notice.batch,{branchIds:[notice.branchId]},
        {restaurantOrderId:notice.orderId})
    }
    return {branchId:notice.branchId,result:{id,acknowledgedAt,acknowledged:true}}
  })
}
