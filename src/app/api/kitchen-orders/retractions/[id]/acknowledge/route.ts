import { branchFilter, requireBranchAccess } from '@/lib/branches/scope'
import { type NextRequest, NextResponse } from 'next/server'
import { and, asc, eq, isNull } from 'drizzle-orm'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { acknowledgeRetractionSchema } from '@/lib/validation/schemas/restaurant'
import { restaurantOrderItemVoids, restaurantOrders as o, kitchenOrders as b,
  kitchenOrderItems as k, restaurantOrderItems as line, kitchenStations,
  kitchenStationPortions as p } from '@/lib/db/schema'
import { billCommand, refuse } from '@/lib/pos/restaurant-bill'
import { lockKitchenRouting } from '@/lib/pos/kitchen-stations'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import type { TenantDb } from '@/lib/db/tenant-context'

async function assertAcknowledgeStationScope(
  db: TenantDb,
  tenantId: string,
  notice: { branchId: string; routingVersion: number; stationId: string | null },
  routingState: { enabled: boolean } | undefined,
  input: { stationId?: string; allStations?: boolean },
) {
  const { stationId, allStations } = input
  if (stationId !== undefined && allStations === true) {
    refuse('KITCHEN_STATION_ASSIGNMENT_INVALID', 400, 'KITCHEN_STATION_ASSIGNMENT_INVALID')
  }
  const normalizedStationId = stationId?.toLowerCase()
  if (notice.routingVersion === 0) {
    if (normalizedStationId !== undefined) {
      const [station] = await db.select({
        id: kitchenStations.id, isGeneral: kitchenStations.isGeneral, isActive: kitchenStations.isActive,
      }).from(kitchenStations).where(and(
        eq(kitchenStations.tenantId, tenantId),
        eq(kitchenStations.branchId, notice.branchId),
        eq(kitchenStations.id, normalizedStationId),
      ))
      if (!station) refuse('Kitchen station not found', 404, 'KITCHEN_STATION_NOT_FOUND')
      if (!(station.isGeneral && station.isActive && routingState?.enabled)) {
        refuse('Kitchen station mismatch', 409, 'KITCHEN_STATION_MISMATCH')
      }
    }
  } else if (notice.routingVersion === 1) {
    if (normalizedStationId !== undefined) {
      const [station] = await db.select({ id: kitchenStations.id }).from(kitchenStations).where(and(
        eq(kitchenStations.tenantId, tenantId),
        eq(kitchenStations.branchId, notice.branchId),
        eq(kitchenStations.id, normalizedStationId),
      ))
      if (!station) refuse('Kitchen station not found', 404, 'KITCHEN_STATION_NOT_FOUND')
      // Do NOT reject inactive historical stations (AC-109)!
      if (!notice.stationId || notice.stationId.toLowerCase() !== normalizedStationId) {
        refuse('Kitchen station mismatch', 409, 'KITCHEN_STATION_MISMATCH')
      }
    } else if (allStations !== true) {
      refuse('Station context required', 409, 'KITCHEN_STATION_MISMATCH')
    }
  } else {
    refuse('Station context required', 409, 'KITCHEN_STATION_MISMATCH')
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{id:string}> }) {
  const session = await authWithCompany()
  if (!session) return NextResponse.json({error:'Unauthorized'}, {status:401})
  const denied = requirePermission(session,'manageRestaurantOrders')
  if (denied) return denied
  const parsed = validateParams(await params,idParamSchema)
  if (!parsed.success) return parsed.response
  const body = await validateBody(request,acknowledgeRetractionSchema,{strictBody:true})
  if (!body.success) return body.response
  const { id } = parsed.data
  const { tenantId } = session.user
  const userId = await resolveUserIdRequired(session)
  const where = and(eq(restaurantOrderItemVoids.tenantId,tenantId),eq(restaurantOrderItemVoids.id,id))
  return billCommand(request,session,userId,'kitchen.acknowledge',{id},body.data,async(db,scope)=>{
    const { stationId, allStations } = body.data
    const [preview] = await db.select({branchId:o.branchId,orderId:o.id,batchId:b.id}).from(restaurantOrderItemVoids)
      .innerJoin(o,and(eq(o.tenantId,tenantId),eq(o.id,restaurantOrderItemVoids.restaurantOrderId),eq(o.branchId,restaurantOrderItemVoids.branchId)))
      .innerJoin(line,and(eq(line.tenantId,tenantId),eq(line.id,restaurantOrderItemVoids.restaurantOrderItemId),eq(line.orderId,o.id)))
      .innerJoin(k,and(eq(k.tenantId,tenantId),eq(k.id,restaurantOrderItemVoids.kitchenOrderItemId),eq(k.restaurantOrderItemId,line.id)))
      .innerJoin(b,and(eq(b.tenantId,tenantId),eq(b.id,k.kitchenOrderId),eq(b.restaurantOrderId,o.id)))
      .where(and(where,branchFilter(scope,o.branchId)))
    if (!preview) refuse('Withdrawal not found',404)
    const routingStates = await lockKitchenRouting(db, tenantId, scope, [preview.branchId], 'shared')
    const routingState = routingStates.get(preview.branchId.toLowerCase())
    const [lockedOrder] = await db.select({id:o.id,branchId:o.branchId}).from(o)
      .where(and(eq(o.tenantId,tenantId),eq(o.id,preview.orderId),branchFilter(scope,o.branchId))).for('update')
    if (!lockedOrder) refuse('Withdrawal not found',404)
    requireBranchAccess(scope,lockedOrder.branchId)
    if (lockedOrder.branchId.toLowerCase() !== preview.branchId.toLowerCase()) refuse('Withdrawal changed',409)
    await db.select({id:b.id}).from(b).where(and(eq(b.tenantId,tenantId),eq(b.restaurantOrderId,preview.orderId),
      eq(b.id,preview.batchId))).for('update')
    await db.select({id:p.id}).from(p).where(and(eq(p.tenantId,tenantId),eq(p.branchId,lockedOrder.branchId),
      eq(p.restaurantOrderId,preview.orderId),eq(p.kitchenOrderId,preview.batchId))).orderBy(asc(p.id)).for('update')
    const [notice] = await db.select({
      branchId:o.branchId,orderId:o.id,batch:b.id,routingVersion:b.routingVersion,
      stationPortionId:k.stationPortionId,stationId:p.stationId,ack:restaurantOrderItemVoids.acknowledgedAt,
    }).from(restaurantOrderItemVoids)
      .innerJoin(o,and(eq(o.tenantId,tenantId),eq(o.id,restaurantOrderItemVoids.restaurantOrderId),eq(o.branchId,restaurantOrderItemVoids.branchId)))
      .innerJoin(line,and(eq(line.tenantId,tenantId),eq(line.id,restaurantOrderItemVoids.restaurantOrderItemId),eq(line.orderId,o.id)))
      .innerJoin(k,and(eq(k.tenantId,tenantId),eq(k.id,restaurantOrderItemVoids.kitchenOrderItemId),eq(k.restaurantOrderItemId,line.id)))
      .innerJoin(b,and(eq(b.tenantId,tenantId),eq(b.id,k.kitchenOrderId),eq(b.restaurantOrderId,o.id)))
      .leftJoin(p,and(eq(p.tenantId,tenantId),eq(p.branchId,o.branchId),eq(p.kitchenOrderId,b.id),eq(p.id,k.stationPortionId)))
      .where(and(where,eq(o.id,preview.orderId),eq(b.id,preview.batchId),branchFilter(scope,o.branchId)))
      .for('update',{of:restaurantOrderItemVoids})
    if (!notice) refuse('Withdrawal not found',404)
    requireBranchAccess(scope,notice.branchId)
    await assertAcknowledgeStationScope(db, tenantId, notice, routingState, { stationId, allStations })
    const acknowledgedAt = notice.ack ?? new Date()
    if (!notice.ack) {
      await db.update(restaurantOrderItemVoids).set({acknowledgedAt,acknowledgedBy:userId})
        .where(and(where,isNull(restaurantOrderItemVoids.acknowledgedAt)))
      logAndBroadcast(tenantId,'kitchen-order','updated',notice.batch,{branchIds:[notice.branchId]},
        {restaurantOrderId:notice.orderId})
    }
    return {
      branchId:notice.branchId,
      result:{
        id,
        acknowledgedAt,
        acknowledged:true,
        ...(notice.routingVersion === 1 ? {stationId:notice.stationId,stationPortionId:notice.stationPortionId} : {}),
      },
    }
  }, async (db, scope) => {
    const [preview] = await db.select({branchId:o.branchId,orderId:o.id,batchId:b.id}).from(restaurantOrderItemVoids)
      .innerJoin(o,and(eq(o.tenantId,tenantId),eq(o.id,restaurantOrderItemVoids.restaurantOrderId),eq(o.branchId,restaurantOrderItemVoids.branchId)))
      .innerJoin(line,and(eq(line.tenantId,tenantId),eq(line.id,restaurantOrderItemVoids.restaurantOrderItemId),eq(line.orderId,o.id)))
      .innerJoin(k,and(eq(k.tenantId,tenantId),eq(k.id,restaurantOrderItemVoids.kitchenOrderItemId),eq(k.restaurantOrderItemId,line.id)))
      .innerJoin(b,and(eq(b.tenantId,tenantId),eq(b.id,k.kitchenOrderId),eq(b.restaurantOrderId,o.id)))
      .where(and(where,branchFilter(scope,o.branchId)))
    if (!preview) refuse('Withdrawal not found',404)
    const routingStates = await lockKitchenRouting(db, tenantId, scope, [preview.branchId], 'shared')
    const routingState = routingStates.get(preview.branchId.toLowerCase())
    const [notice] = await db.select({
      branchId:o.branchId,orderId:o.id,batch:b.id,routingVersion:b.routingVersion,
      stationPortionId:k.stationPortionId,stationId:p.stationId,ack:restaurantOrderItemVoids.acknowledgedAt,
    }).from(restaurantOrderItemVoids)
      .innerJoin(o,and(eq(o.tenantId,tenantId),eq(o.id,restaurantOrderItemVoids.restaurantOrderId),eq(o.branchId,restaurantOrderItemVoids.branchId)))
      .innerJoin(line,and(eq(line.tenantId,tenantId),eq(line.id,restaurantOrderItemVoids.restaurantOrderItemId),eq(line.orderId,o.id)))
      .innerJoin(k,and(eq(k.tenantId,tenantId),eq(k.id,restaurantOrderItemVoids.kitchenOrderItemId),eq(k.restaurantOrderItemId,line.id)))
      .innerJoin(b,and(eq(b.tenantId,tenantId),eq(b.id,k.kitchenOrderId),eq(b.restaurantOrderId,o.id)))
      .leftJoin(p,and(eq(p.tenantId,tenantId),eq(p.branchId,o.branchId),eq(p.kitchenOrderId,b.id),eq(p.id,k.stationPortionId)))
      .where(and(where,eq(o.id,preview.orderId),eq(b.id,preview.batchId),branchFilter(scope,o.branchId)))
    if (!notice) refuse('Withdrawal not found',404)
    requireBranchAccess(scope,notice.branchId)
    await assertAcknowledgeStationScope(db, tenantId, notice, routingState, {
      stationId: body.data.stationId,
      allStations: body.data.allStations,
    })
    return null
  })
}
