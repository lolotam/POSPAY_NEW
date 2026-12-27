import {posOfflineActions,posOfflineActionEvents} from '@/lib/db/schema'
import {logActivityTx} from '@/lib/utils/activity-log'
import {logError} from '@/lib/ai/error-logger'
import {assertRowFoundInScope,visibleRow} from '@/lib/branches/scope'
import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { requireAnyPermission, requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { branches, kitchenOrders, kitchenStationPortions, restaurantOrders } from '@/lib/db/schema'
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm'
import { scopeOf } from '@/lib/branches/scope'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { validateBody, validateParams, validateSearchParams } from '@/lib/validation/helpers'
import { kitchenOrderDetailQuerySchema, updateKitchenOrderSchema } from '@/lib/validation/schemas/restaurant'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { AbortWrite } from '@/lib/idempotency'

import { billCommand, refuse } from '@/lib/pos/restaurant-bill'
import { branchOutputs } from '@/lib/print/branch-outputs'
import { recordedWithdrawals, kitchenReadScope, kitchenTickets, lockTicket, prepareTicket, dismissTicket } from '@/lib/pos/restaurant-kitchen'
import { ensureLegacyOrderReadiness, syncOrderReadiness } from '@/lib/restaurant/customer-display/readiness'

type Context = {params:Promise<{id:string}>}

export async function GET(request:NextRequest,{params}:Context) {
  const session=await authWithCompany()
  if (!session) return NextResponse.json({error:'Unauthorized'},{status:401})
  // The ticket of the kitchen is read by the people who take the orders and
  // by the people who drive the station: the cashier reads the ticket of his
  // order without driving the station, and the manager of the station reads
  // the board without taking the orders.
  const denied=requireAnyPermission(session,['takeRestaurantOrders','manageRestaurantOrders'])
  if (denied) return denied
  const resource=validateParams(await params,idParamSchema)
  if (!resource.success) return resource.response
  const query=validateSearchParams(request,kitchenOrderDetailQuerySchema)
  if (!query.success) return query.response
  try {
    return await withTenant(session,async db=>{
      const scope=scopeOf(session)
      const filter={branchId:query.data.branchId,stationId:query.data.stationId}
      const [ticket]=await kitchenTickets(db,session.user.tenantId,scope,resource.data.id,false,false,filter)
      const scopedPortion = ticket?.routingVersion === 1 && query.data.stationId ? ticket.portions[0] : undefined
      let documents = {}
      if(ticket && ticket.branchId){
        const [parent]=await db.select({branchId:restaurantOrders.branchId,branchTimeZone:branches.timezone}).from(restaurantOrders)
          .innerJoin(branches,and(eq(branches.tenantId,session.user.tenantId),eq(branches.id,restaurantOrders.branchId)))
          .where(and(eq(restaurantOrders.tenantId,session.user.tenantId),eq(restaurantOrders.id,ticket.restaurantOrderId)))
        if(!visibleRow(scope,parent))return NextResponse.json({error:'Ticket not found'},{status:404})
        const [branch] = await branchOutputs(db,session.user.tenantId,scope,ticket.branchId)
        if (branch) {
          const rows = await recordedWithdrawals(db,session.user.tenantId,ticket.restaurantOrderId,branch.id)
          const itemIds = new Set(((ticket.printItems ?? ticket.items) as Array<{id:string}>).map(item=>item.id))
          documents = {
            branchTimeZone: parent.branchTimeZone,
            outputMode: branch.outputMode,
            withdrawals: rows.filter(row => row.kitchenOrderId === ticket.id && itemIds.has(row.kitchenOrderItemId) &&
              (!scopedPortion || row.stationPortionId === scopedPortion.id)),
          }
        }
        if (scopedPortion) {
          const effectiveUpdatedAt = scopedPortion.updatedAt.getTime() > ticket.updatedAt.getTime()
            ? scopedPortion.updatedAt
            : ticket.updatedAt
          documents = {
            ...documents,
            stationPortionId: scopedPortion.id,
            stationId: scopedPortion.stationId,
            stationName: scopedPortion.stationName,
            stationNameAr: scopedPortion.stationNameAr,
            printedAt: scopedPortion.printedAt,
            printOrigin: scopedPortion.printOrigin,
            updatedAt: effectiveUpdatedAt,
          }
        }
      }
      return ticket ? NextResponse.json({...ticket,...documents},{headers:{'X-Kitchen-Scope':kitchenReadScope(session.user.tenantId,session.user.id,scope,filter)}}) : NextResponse.json({error:'Ticket not found'},{status:404})
    })
  } catch (error) {
    if (error instanceof AbortWrite) return error.response
    throw error
  }
}

export async function PUT(request:NextRequest,{params}:Context) {
  const session=await authWithCompany()
  if (!session) return NextResponse.json({error:'Unauthorized'},{status:401})
  const denied=requirePermission(session,'manageRestaurantOrders')
  if (denied) return denied
  const resource=validateParams(await params,idParamSchema)
  if (!resource.success) return resource.response
  const {id}=resource.data
  const command=await validateBody(request,updateKitchenOrderSchema)
  if (!command.success) return command.response
  const tenantId=session.user.tenantId
  const userId=await resolveUserIdRequired(session)
  return billCommand(request,session,userId,'kitchen.'+command.data.action,{id},command.data,async(db,scope)=>{
    const requestedScope = command.data.action === 'resolve_delivery'
      ? (command.data.stationId ? { stationId: command.data.stationId, allowInactiveStation: true } : undefined)
      : { stationId: command.data.stationId, allStations: command.data.allStations }
    const {order,batch,writeScope}=await lockTicket(db,tenantId,scope,id,requestedScope)
    const {branchId}=order
    assertRowFoundInScope(scope,order)
    const readFilter = writeScope.stationId ? { branchId, stationId: writeScope.stationId } : undefined
    const [ticket]=await kitchenTickets(db,tenantId,scope,id,false,false,readFilter)
    if(command.data.action==='resolve_delivery'){
      const change=command.data
      let revision: number
      let details: Record<string, unknown>
      let result: Record<string, unknown>
      if (batch.routingVersion === 1) {
        if (!writeScope.portion || !change.stationId || !change.outcome) {
          refuse('Station context required', 409, 'KITCHEN_STATION_MISMATCH')
        }
        const portion = writeScope.portion
        const outcome = change.outcome
        if (!portion.deliveryRequired || portion.handoffState === 'resolved' || portion.handoffState === 'handed' ||
            portion.dispatchedAt !== null || change.revision !== portion.handoffRevision) {
          refuse('Delivery changed', 409)
        }
        const shouldDispatch = outcome === 'not_received'
        if (shouldDispatch && !writeScope.stationActive) {
          refuse('KITCHEN_ROUTING_REVIEW_REQUIRED', 409, 'KITCHEN_ROUTING_REVIEW_REQUIRED')
        }
        const at = new Date(Math.max(Date.now(), batch.updatedAt.getTime() + 1, portion.updatedAt.getTime() + 1))
        revision = change.revision + 1
        await ensureLegacyOrderReadiness(db, tenantId, branchId, order.id)
        const [saved] = await db.update(kitchenStationPortions).set({
          handoffState: 'resolved', handoffRevision: revision, handoffAt: at, deliveryRequired: false,
          resolvedAt: at, resolvedBy: userId, resolutionReason: change.reason, resolutionOutcome: outcome,
          ...(shouldDispatch ? { dispatchedAt: at, dispatchSource: 'recovery' } : {}), updatedAt: at,
        }).where(and(
          eq(kitchenStationPortions.tenantId, tenantId),
          eq(kitchenStationPortions.branchId, branchId),
          eq(kitchenStationPortions.restaurantOrderId, order.id),
          eq(kitchenStationPortions.kitchenOrderId, id),
          eq(kitchenStationPortions.id, portion.id),
          eq(kitchenStationPortions.handoffRevision, change.revision),
          eq(kitchenStationPortions.deliveryRequired, true),
          isNull(kitchenStationPortions.resolvedAt),
          isNull(kitchenStationPortions.dispatchedAt),
        )).returning()
        if (!saved) refuse('Delivery changed', 409)
        details = {
          batchId: id, portionId: portion.id, stationId: portion.stationId,
          stationName: portion.stationName, stationNameAr: portion.stationNameAr,
          routingVersion: 1, revision, reason: change.reason, disposition: 'resolved',
          outcome, dispatched: shouldDispatch, originalHandoffBy: saved.handoffBy, resolvedBy: userId,
        }
        result = {
          id, portionId: portion.id, stationId: portion.stationId, revision, outcome,
          dispatched: shouldDispatch, deliveryRequired: false,
          offlineDeliveryRequired: batch.portions.some(p => p.id !== portion.id && p.deliveryRequired),
          resolvedAt: saved.resolvedAt, resolvedBy: saved.resolvedBy, resolutionReason: saved.resolutionReason,
        }
      } else {
        if (batch.routingVersion === 0 && change.stationId !== undefined) {
          refuse('Kitchen station mismatch', 409, 'KITCHEN_STATION_MISMATCH')
        }
        if(!batch.offlineDeliveryRequired||change.revision!==batch.offlineHandoffRevision)refuse('Delivery changed',409)
        const at=new Date(Math.max(Date.now(),batch.updatedAt.getTime()+1))
        revision=change.revision+1
        await ensureLegacyOrderReadiness(db, tenantId, branchId, order.id)
        const [saved]=await db.update(kitchenOrders).set({offlineHandoff:'resolved',offlineHandoffRevision:revision,
          offlineHandoffAt:at,offlineDeliveryRequired:false,updatedAt:at}).where(and(eq(kitchenOrders.tenantId,tenantId),
          eq(kitchenOrders.restaurantOrderId,order.id),eq(kitchenOrders.id,id),eq(kitchenOrders.offlineHandoffRevision,change.revision))).returning()
        if(!saved)refuse('Delivery changed',409)
        details={batchId:id,revision,reason:change.reason,disposition:'resolved'}
        result={id,revision,offlineDeliveryRequired:false}
      }
      const [original]=await db.select({id:posOfflineActions.id}).from(posOfflineActions).where(and(
        eq(posOfflineActions.tenantId,tenantId),eq(posOfflineActions.branchId,branchId),eq(posOfflineActions.restaurantOrderId,order.id),
        eq(posOfflineActions.kitchenOrderId,id),inArray(posOfflineActions.operation,['kitchen.send','sale.create','payment.verify'])))
        .orderBy(sql`case ${posOfflineActions.operation} when 'kitchen.send' then 0 when 'sale.create' then 1 else 2 end`, asc(posOfflineActions.receivedAt), asc(posOfflineActions.id)).limit(1)
      if(original)await db.insert(posOfflineActionEvents).values({tenantId,branchId,actionId:original.id,
        actorUserId:userId,eventType:'handoff',details})
      await logActivityTx(db,{tenantId,userId,entityType:'kitchen_order',entityId:id,action:'update',metadata:details})
      await syncOrderReadiness(db, tenantId, branchId, order.id)
      logAndBroadcast(tenantId,'kitchen-order','updated',id,{branchIds:[branchId]},{restaurantOrderId:order.id})
      return {branchId,result}
    }
    if(command.data.action!=='bump'){
      if(!ticket?.active) refuse('Ticket inactive',409)
      const outcomes=await prepareTicket(db,order,batch,command.data.action,userId,
        batch.routingVersion === 1
          ? { portionId: writeScope.portionId, stationId: writeScope.stationId, allStations: writeScope.allStations }
          : undefined)
      const [confirmed]=await kitchenTickets(db,tenantId,scope,id,false,false,readFilter)
      return {branchId,result:{...confirmed,...outcomes}}
    }
    if (!ticket?.paid) refuse('Paid ticket required',409)
    if (batch.routingVersion === 1) {
      const allTargetDeparted = writeScope.portion
        ? writeScope.portion.leftScreenAt !== null
        : batch.leftScreenAt !== null || (batch.portions.length > 0 && batch.portions.every(portion => portion.leftScreenAt !== null))
      if (allTargetDeparted) return {branchId,result:ticket}
      if (!ticket.active) refuse('Ticket inactive',409)
      const dismissed = await dismissTicket(db, order, batch,
        writeScope.stationId ? { portionId: writeScope.portionId, stationId: writeScope.stationId } : undefined)
      const [confirmed]=await kitchenTickets(db,tenantId,scope,id,false,false,readFilter)
      return {branchId,result:confirmed ?? dismissed}
    }
    if (batch.leftScreenAt) return {branchId,result:ticket}
    if (!ticket.active) refuse('Ticket inactive',409)
    const at=new Date(Math.max(Date.now(),batch.updatedAt.getTime()+1))
    await ensureLegacyOrderReadiness(db, tenantId, branchId, order.id)
    const [saved]=await db.update(kitchenOrders).set({leftScreenAt:at,updatedAt:at}).where(and(
      eq(kitchenOrders.tenantId,tenantId),eq(kitchenOrders.id,id),eq(kitchenOrders.restaurantOrderId,order.id))).returning()
    await syncOrderReadiness(db, tenantId, branchId, order.id)
    logAndBroadcast(tenantId,'kitchen-order','updated',id,{branchIds:[branchId]},{restaurantOrderId:order.id})
    return {branchId,result:{...ticket,leftScreenAt:saved.leftScreenAt,updatedAt:saved.updatedAt,active:false}}
  }).catch(error=>{
    logError('api/kitchen-orders/[id]',error)
    return NextResponse.json({error:'Kitchen update failed'},{status:500})
  })
}
