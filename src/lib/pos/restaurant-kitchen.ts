import {logWarning} from '@/lib/ai/error-logger'
import {createHash} from 'node:crypto'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { requireBranchAccess, branchFilter, type BranchScope } from '@/lib/branches/scope'
import { cancellationReasons } from '@/lib/db/schema'
import { mulMoney } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { RESTAURANT_REASONS, BUILTIN_REASONS } from '@/components/modals/cancellation-reasons'
import { sql, ne, or, and, asc, eq, inArray, isNull } from 'drizzle-orm'
import type { TenantDb } from '@/lib/db/tenant-context'
import {
  kitchenOrders, kitchenOrderItems, restaurantOrderItems as lines,
  restaurantTables, users, sales, restaurantOrders, restaurantOrderItemVoids,
  restaurantCustomerCollections, restaurantCustomerCollectionItems,
} from '@/lib/db/schema'
import { type Bill, nextBillVersion, refuse } from './restaurant-bill'
import { omitInternalDeliveryEvidence } from './delivery/acceptance'
import { historicalBatch, legacyQuantity, netSubmitted, onKitchenScreen } from './restaurant-preparation'
import { ensureLegacyOrderReadiness, syncOrderReadiness } from '@/lib/restaurant/customer-display/readiness'
import { recordKdsCollectionIfFinal } from '@/lib/restaurant/customer-display/collection'

function byKey<T>(rows:T[], key:(row:T)=>string) {
  const index = new Map<string,T[]>()
  for (const row of rows) {
    const id=key(row)
    const group=index.get(id)
    if (group) group.push(row)
    else index.set(id,[row])
  }
  return index
}

// Use a single array parameter for an entire board, even on a large tenant.
function matchesIds(column: import('drizzle-orm').Column, ids:string[]) {
  return sql`${column} = ANY(${sql.param(ids)}::uuid[])`
}

export type KitchenModifier = { id?: string; name: string }

export function sanitizeKitchenModifiers(modifiers: unknown): KitchenModifier[] {
  if (!Array.isArray(modifiers)) return []
  const result: KitchenModifier[] = []
  for (const entry of modifiers) {
    if (!entry || typeof entry !== 'object') continue
    const record = entry as { id?: unknown; name?: unknown }
    if (typeof record.name !== 'string') continue
    result.push(typeof record.id === 'string' ? { id: record.id, name: record.name } : { name: record.name })
  }
  return result
}

function visibleTicket(tenantId:string) {
  return and(isNull(kitchenOrders.leftScreenAt), ne(restaurantOrders.status,'cancelled'),
        or(ne(restaurantOrders.status,'completed'),sql`${kitchenOrders.batchNo} is not null`,
          and(ne(restaurantOrders.orderType,'dine_in'),sql`not exists (
            select 1 from kitchen_order_items legacy
            where legacy.tenant_id=${tenantId} and legacy.kitchen_order_id=${kitchenOrders.id}
              and legacy.submitted_quantity is null and legacy.legacy_baseline_quantity is null
          )`)))
}

// The caller holds the parent lock for every mutation. Reads compute the same
// legacy carrier without changing history or taking a write lock.
export async function projectOrders<T extends Bill>(db: TenantDb, tenantId: string, orders: T[], freeze = false, strict = freeze, activeOnly = false) {
  if (!orders.length) return []
  const ids = orders.map(order => order.id)
  const rows = await db.select().from(lines).where(and(eq(lines.tenantId, tenantId), matchesIds(lines.orderId, ids)))
    .orderBy(asc(lines.id))
  // A completed bill can have both historical tickets and a live automatic batch.
  // Running orders still need their original carrier when paging legacy duplicates.
  const activeParents = activeOnly ? db.select({id:restaurantOrders.id}).from(restaurantOrders)
    .where(and(eq(restaurantOrders.tenantId,tenantId),eq(restaurantOrders.id,kitchenOrders.restaurantOrderId),
      visibleTicket(tenantId))) : undefined
  const includeTicket = activeParents ? or(
    matchesIds(kitchenOrders.restaurantOrderId,orders.filter(o=>o.status!=='completed').map(o=>o.id)),
    sql`exists (${activeParents})`) : undefined
  // Keep manual print attribution out of shared order and board projections.
  const headers = await db.select({
    id: kitchenOrders.id, tenantId: kitchenOrders.tenantId, restaurantOrderId: kitchenOrders.restaurantOrderId,
    offlineSubmittedAt:kitchenOrders.offlineSubmittedAt,offlineHandoff:kitchenOrders.offlineHandoff,
    offlineHandoffRevision:kitchenOrders.offlineHandoffRevision,offlineHandoffAt:kitchenOrders.offlineHandoffAt,
    offlineDeliveryRequired:kitchenOrders.offlineDeliveryRequired,
    batchNo: kitchenOrders.batchNo, leftScreenAt: kitchenOrders.leftScreenAt, status: kitchenOrders.status,
    createdAt: kitchenOrders.createdAt, updatedAt: kitchenOrders.updatedAt,
  }).from(kitchenOrders).where(and(eq(kitchenOrders.tenantId, tenantId),
    matchesIds(kitchenOrders.restaurantOrderId, ids), includeTicket)).orderBy(asc(kitchenOrders.createdAt), asc(kitchenOrders.id))
  const work = await db.select({ line: kitchenOrderItems, orderId: kitchenOrders.restaurantOrderId }).from(kitchenOrderItems)
    .innerJoin(kitchenOrders, and(eq(kitchenOrders.tenantId, tenantId), eq(kitchenOrders.id, kitchenOrderItems.kitchenOrderId)))
    .where(and(eq(kitchenOrderItems.tenantId, tenantId), matchesIds(kitchenOrders.restaurantOrderId, ids), includeTicket))
    .orderBy(asc(kitchenOrders.createdAt), asc(kitchenOrderItems.id))
  const voids = await db.select().from(restaurantOrderItemVoids).where(and(eq(restaurantOrderItemVoids.tenantId, tenantId),
    matchesIds(restaurantOrderItemVoids.restaurantOrderId, ids)))
  const byId = new Map(rows.map(row => [row.id, row]))
  const unfrozen = new Set(work.filter(({line})=>line.submittedQuantity===null && line.legacyBaselineQuantity===null)
    .map(({line})=>line.kitchenOrderId))
  function invalid(reason:string, orderId:string) {
    if (strict) refuse(reason,409)
    logWarning('restaurant-kitchen',reason,{tenantId,orderId})
  }
  const carriers = new Set<string>()
  for (const { line, orderId } of work) {
    const source = byId.get(line.restaurantOrderItemId)
    if (!source || source.orderId !== orderId) {
      invalid('Invalid kitchen allocation',orderId)
      continue
    }
    if (line.submittedQuantity !== null) continue
    const baseline = legacyQuantity(carriers, source.id, source.quantity, line.legacyBaselineQuantity)
    if (line.legacyBaselineQuantity === null) {
      line.legacyBaselineQuantity = baseline
      if (freeze) await db.update(kitchenOrderItems).set({ legacyBaselineQuantity: line.legacyBaselineQuantity })
        .where(and(eq(kitchenOrderItems.tenantId, tenantId), eq(kitchenOrderItems.id, line.id),
          isNull(kitchenOrderItems.legacyBaselineQuantity), isNull(kitchenOrderItems.submittedQuantity)))
    }
  }
  const withdrawn = new Map<string,number>()
  for (const row of voids) withdrawn.set(row.kitchenOrderItemId,(withdrawn.get(row.kitchenOrderItemId) ?? 0) + row.quantity)
  const candidates = work.flatMap(({ line, orderId }) => {
    const source = byId.get(line.restaurantOrderItemId)
    if (!source || source.orderId !== orderId) return []
    const voidedQuantity = withdrawn.get(line.id) ?? 0
    const remainingQuantity = netSubmitted(line.submittedQuantity, line.legacyBaselineQuantity, voidedQuantity)
    if (remainingQuantity < 0) {
      invalid('Invalid withdrawal quantity',orderId)
      return []
    }
    return { ...line, itemName: source.itemName, notes: source.notes, modifiers: sanitizeKitchenModifiers(source.modifiers),
      remainingQuantity, voidedQuantity }
  })
  const oversent=new Set<string>()
  for (const [lineId, allocations] of byKey(candidates,d=>d.restaurantOrderItemId)) {
    const source=byId.get(lineId)!
    if (allocations.reduce((n,d)=>n+d.remainingQuantity,0)>source.quantity) {
      invalid('Invalid sent quantity',source.orderId)
      oversent.add(lineId)
    }
  }
  const details=candidates.filter(row=>!oversent.has(row.restaurantOrderItemId))
  const byOrder = byKey(headers,h=>h.restaurantOrderId)
  const byBatch = byKey(details,d=>d.kitchenOrderId)
  const byLine = byKey(details,d=>d.restaurantOrderItemId)
  const orderLines = byKey(rows.filter(row=>row.quantity>0),row=>row.orderId)
  return orders.map(order => {
    const kitchenOrders = (byOrder.get(order.id) ?? [])
      .map(h => ({ ...h, historical: historicalBatch(order.status, order.orderType, h.batchNo, unfrozen.has(h.id)), items: byBatch.get(h.id) ?? [] }))
    const items = (orderLines.get(order.id) ?? []).map(row => {
      const group = byLine.get(row.id) ?? []
      const sentQuantity = group.reduce((sum,d) => sum + d.remainingQuantity, 0)
      const voidedQuantity = group.reduce((sum,d) => sum + d.voidedQuantity, 0)
      return { ...row, sentQuantity, voidedQuantity, unsentQuantity: row.quantity - sentQuantity }
    })
    return { ...omitInternalDeliveryEvidence(order), items, kitchenOrders, hasSent: kitchenOrders.some(h => h.items.length > 0),
      unsentQuantity: items.reduce((n,item) => n + item.unsentQuantity, 0) }
  })
}

export async function kitchenProjection(db: TenantDb, order: Bill, freeze = false, strict = freeze) {
  return (await projectOrders(db, order.tenantId, [order], freeze, strict))[0]
}

export async function recordedWithdrawals(db: TenantDb, tenantId: string, orderId: string, branchId: string) {
  const v = restaurantOrderItemVoids
  return db.select({id:v.id, kitchenOrderItemId:v.kitchenOrderItemId, kitchenOrderId:kitchenOrders.id,
    itemName:lines.itemName, quantity:v.quantity, reason:v.reason, voidedAt:v.voidedAt})
    .from(v)
    .innerJoin(lines,and(eq(lines.tenantId,tenantId),eq(lines.id,v.restaurantOrderItemId),eq(lines.orderId,orderId)))
    .innerJoin(kitchenOrderItems,and(eq(kitchenOrderItems.tenantId,tenantId),eq(kitchenOrderItems.id,v.kitchenOrderItemId),
      eq(kitchenOrderItems.restaurantOrderItemId,lines.id)))
    .innerJoin(kitchenOrders,and(eq(kitchenOrders.tenantId,tenantId),eq(kitchenOrders.id,kitchenOrderItems.kitchenOrderId),
      eq(kitchenOrders.restaurantOrderId,orderId)))
    .where(and(eq(v.tenantId,tenantId),eq(v.branchId,branchId),eq(v.restaurantOrderId,orderId)))
    .orderBy(asc(v.voidedAt),asc(v.id))
}

export async function submitHeld(db: TenantDb, order: Bill, offline?:Pick<typeof kitchenOrders.$inferInsert,
  'id'|'offlineSubmittedAt'|'offlineHandoff'|'offlineHandoffRevision'|'offlineHandoffBy'|'offlineHandoffAt'|'offlineHandoffDigest'|'offlineDeliveryRequired'>, syncReadiness = true) {
  // A draft delivery has no accepted terms yet: kitchen submission is a
  // commitment and can never bypass the delivery decision (spec AC-022, AC-064).
  if (order.orderType === 'delivery' &&
      (order.deliveryPolicyState === 'draft' || order.deliveryPolicyState === 'unclassified')) {
    refuse('Delivery not confirmed', 409, 'DELIVERY_NOT_CONFIRMED')
  }
  const current = await kitchenProjection(db, order, true)
  const sentQuantity = current.unsentQuantity
  if (!sentQuantity) return { order: current, batch: null, sentQuantity }
  const { id, tenantId } = order
  const batchNo = 1 + current.kitchenOrders.reduce((n,h) => Math.max(n, h.batchNo ?? 0), 0)
  const [header] = await db.insert(kitchenOrders).values({ ...offline,tenantId, restaurantOrderId: id, batchNo }).returning()
  await db.insert(kitchenOrderItems).values(current.items.filter(item => item.unsentQuantity > 0).map(item => ({
    tenantId, kitchenOrderId: header.id, restaurantOrderItemId: item.id, submittedQuantity: item.unsentQuantity,
  })))
  const [updated] = await db.update(restaurantOrders).set({ updatedAt: nextBillVersion })
    .where(and(eq(restaurantOrders.tenantId,tenantId), eq(restaurantOrders.id,id))).returning()
  const saved = await kitchenProjection(db, updated, false, true)
  if (syncReadiness) await syncOrderReadiness(db, order.tenantId, order.branchId, order.id)
  return { order: saved, batch: saved.kitchenOrders.find(h => h.id === header.id)!, sentQuantity }
}

export async function validateReason(db: TenantDb, tenantId: string, reason?: string) {
  if (!reason) refuse('Withdrawal reason required')
  const configured = await db.select({ reason: cancellationReasons.reason }).from(cancellationReasons)
    .where(and(eq(cancellationReasons.tenantId, tenantId), eq(cancellationReasons.documentType, 'sales_order'),
      eq(cancellationReasons.isActive, true)))
  const allowed = configured.length ? configured.map(row => row.reason) :
    [...Object.values(BUILTIN_REASONS), ...Object.values(RESTAURANT_REASONS)].map(row => String(row.value))
  if (!allowed.includes(reason)) refuse('Invalid withdrawal reason')
  return reason
}

type Projection = Awaited<ReturnType<typeof kitchenProjection>>

export async function withdraw(db: TenantDb, order: Projection, line: Projection['items'][number],
  quantity: number, context: { userId: string; openingId: string | null; reason?: string; correctionId: string; at: Date }) {
  const { tenantId, branchId } = order
  const ids: string[] = []
  const affected = new Set<string>()
  if (!quantity) return { ids, affected }
  const reason = await validateReason(db, tenantId, context.reason)
  const currency = await getTenantCurrency(db, tenantId)
  const latest = [...order.kitchenOrders].sort((a,b) =>
    (b.batchNo ?? 0) - (a.batchNo ?? 0) || b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id))
  for (const batch of latest) {
    for (const allocation of batch.items) {
      if (allocation.restaurantOrderItemId !== line.id || !allocation.remainingQuantity || !quantity) continue
      const take = Math.min(quantity, allocation.remainingQuantity)
      const [row] = await db.insert(restaurantOrderItemVoids).values({
        tenantId, branchId, restaurantOrderId: order.id, restaurantOrderItemId: line.id,
        correctionId: context.correctionId, kitchenOrderItemId: allocation.id, quantity: take,
        reason, unitPrice: line.unitPrice, value: mulMoney(line.unitPrice, String(take), currency),
        // The shift close cuts off on the DB clock, so the void is stamped on
        // that clock too (statement time, after the item and order locks).
        voidedAt: sql`statement_timestamp()`, voidedBy: context.userId, posOpeningEntryId: context.openingId,
      }).returning()
      ids.push(row.id)
      quantity -= take
      allocation.remainingQuantity -= take
      if (!allocation.remainingQuantity && !['served','cancelled'].includes(allocation.status)) {
        await db.update(kitchenOrderItems).set({ status: 'cancelled' }).where(and(eq(kitchenOrderItems.tenantId,tenantId),
          eq(kitchenOrderItems.kitchenOrderId,batch.id),eq(kitchenOrderItems.id,allocation.id)))
      }
      affected.add(batch.id)
    }
    if (affected.has(batch.id)) {
      const aggregate = aggregatePreparation(batch.items)
      const empty = aggregate === 'cancelled' || aggregate === 'served'
      await db.update(kitchenOrders).set({ updatedAt: context.at, status: aggregate,
        ...(empty && {
          leftScreenAt: batch.leftScreenAt ?? context.at }),
      }).where(and(eq(kitchenOrders.tenantId,tenantId),eq(kitchenOrders.id,batch.id),eq(kitchenOrders.restaurantOrderId,order.id)))
    }
  }
  if (quantity) refuse('Invalid withdrawal',409)
  return { ids, affected }
}

type Preparation = typeof kitchenOrderItems.$inferSelect.status
export const validItemTransitions: Record<Preparation, readonly Preparation[]> = {
  pending: ['preparing','cancelled'], preparing: ['ready','cancelled'], ready: ['served','cancelled'],
  served: [], cancelled: [],
}

export function aggregatePreparation(items: {status:Preparation;remainingQuantity:number}[]): Preparation {
  const live = items.filter(item=>item.remainingQuantity && item.status !== 'cancelled')
  if (!live.length) return 'cancelled'
  if (live.every(item=>item.status==='served')) return 'served'
  if (live.every(item=>item.status==='served'||item.status==='ready')) return 'ready'
  if (live.every(item=>item.status==='pending')) return 'pending'
  return 'preparing'
}

export function ticketState(order: Projection, batch: Projection['kitchenOrders'][number]) {
  const items = batch.items.map(item=>({...item,quantity:item.remainingQuantity}))
  const status = aggregatePreparation(items)
  const count = (state?:Preparation) => items.reduce((n,item)=>n+(
    item.status !== 'cancelled' && (!state || item.status===state) ? item.quantity : 0),0)
  return { ...batch, branchId:order.branchId, status, items, orderNo:order.orderNo, orderType:order.orderType,
    totalItems: count(), pendingItems:count('pending'), preparingItems:count('preparing'),
    readyItems:count('ready'), servedItems:count('served'),
    active: onKitchenScreen(batch) && order.status !== 'cancelled' && status !== 'served' && status !== 'cancelled' }
}

export async function lockTicket(db:TenantDb,tenantId:string,scope:BranchScope,id:string) {
  const [parent] = await db.select({order:restaurantOrders}).from(restaurantOrders)
    .innerJoin(kitchenOrders,and(eq(kitchenOrders.tenantId,tenantId),eq(kitchenOrders.restaurantOrderId,restaurantOrders.id)))
    .where(and(eq(restaurantOrders.tenantId,tenantId),eq(kitchenOrders.id,id),branchFilter(scope,restaurantOrders.branchId)))
    .for('update',{of:restaurantOrders})
  if (!parent) refuse('Ticket not found',404)
  requireBranchAccess(scope,parent.order.branchId)
  await db.select({id:kitchenOrders.id}).from(kitchenOrders).where(and(eq(kitchenOrders.tenantId,tenantId),eq(kitchenOrders.id,id),
    eq(kitchenOrders.restaurantOrderId,parent.order.id))).for('update')
  await db.select({id:kitchenOrderItems.id}).from(kitchenOrderItems).where(and(eq(kitchenOrderItems.tenantId,tenantId),
    eq(kitchenOrderItems.kitchenOrderId,id))).orderBy(asc(kitchenOrderItems.id)).for('update')
  const order = await kitchenProjection(db,parent.order,parent.order.status!=="completed",true)
  const batch = order.kitchenOrders.find(header=>header.id===id)
  if (!batch) refuse('Ticket not found',404)
  return {order,batch,ticket:ticketState(order,batch)}
}

export async function refreshTicket(db:TenantDb,order:Projection,batch:Projection['kitchenOrders'][number]) {
  const state = ticketState(order,batch)
  const at = new Date(Math.max(Date.now(),batch.updatedAt.getTime()+1))
  const [saved] = await db.update(kitchenOrders).set({status:state.status,updatedAt:at,
    leftScreenAt:state.active ? null : batch.leftScreenAt ?? at})
    .where(and(eq(kitchenOrders.tenantId,order.tenantId),eq(kitchenOrders.restaurantOrderId,order.id),eq(kitchenOrders.id,batch.id))).returning()
  return {...state,...saved}
}

// Called only inside the transaction recording payment. Earlier dine-in
// work leaves the screen without manufacturing a served timestamp.
export async function settleKitchen(db: TenantDb, order: Bill, linkedCompletion=false, automatic?:Parameters<typeof submitHeld>[2], split?:{last:boolean;keep:string|null}, syncReadiness = true) {
  // A linked sale has already sent any new batch. Only legacy allocations
  // still need their baseline and departure established during recovery.
  const submitted=linkedCompletion
    ? {order:await kitchenProjection(db,order,true),batch:null}
    : await submitHeld(db,order,automatic,false)
  if(automatic&&!submitted.batch)refuse('Portions changed',409)
  const {tenantId,branchId,id}=order
  for (const batch of submitted.order.kitchenOrders) {
    if ((split && (!split.last || batch.id===split.keep)) || batch.leftScreenAt || batch.id===submitted.batch?.id || (linkedCompletion && batch.batchNo!==null)) continue
    const now=new Date(Math.max(Date.now(),batch.updatedAt.getTime()+1))
    if (order.orderType==='dine_in') {
      await db.update(kitchenOrderItems).set({status:'cancelled'}).where(and(eq(kitchenOrderItems.tenantId,tenantId),
        eq(kitchenOrderItems.kitchenOrderId,batch.id),eq(kitchenOrderItems.status,'pending')))
      for (const item of batch.items) if (item.status === 'pending') item.status = 'cancelled'
    }
    await db.update(kitchenOrders).set({updatedAt:now,...(order.orderType==='dine_in' && {leftScreenAt:now,status:aggregatePreparation(batch.items)})})
      .where(and(eq(kitchenOrders.tenantId,tenantId),eq(kitchenOrders.restaurantOrderId,id),eq(kitchenOrders.id,batch.id)))
    logAndBroadcast(tenantId,'kitchen-order','updated',batch.id,{branchIds:[branchId]},{restaurantOrderId:id})
  }
  if (submitted.batch) logAndBroadcast(tenantId,'kitchen-order','created',submitted.batch.id,
    {branchIds:[branchId]},{restaurantOrderId:id})
  if (syncReadiness) await syncOrderReadiness(db, tenantId, branchId, id)
  return submitted.batch
}

// Scope changes require a fresh board even if no ticket changed. Keep branch IDs off the wire.
export function kitchenReadScope(tenantId:string,userId:string,scope:BranchScope) {
  const branches=scope.mode==='company'?null:[...scope.branchIds].sort()
  return createHash('sha256').update(JSON.stringify([tenantId,userId,branches])).digest('hex')
}

export async function kitchenTickets(db:TenantDb, tenantId:string, scope:BranchScope, id?:string|string[], activeOnly=false,deliveryOnly=false) {
  const parents = await db.selectDistinct({order:restaurantOrders,tableName:restaurantTables.name,
    tableArea:restaurantTables.area,serverName:users.fullName}).from(restaurantOrders)
    .innerJoin(kitchenOrders,and(eq(kitchenOrders.tenantId,tenantId),eq(kitchenOrders.restaurantOrderId,restaurantOrders.id)))
    .leftJoin(restaurantTables,and(eq(restaurantTables.tenantId,tenantId),eq(restaurantTables.id,restaurantOrders.tableId)))
    .leftJoin(users,and(eq(users.tenantId,tenantId),eq(users.id,restaurantOrders.serverId)))
    .where(and(eq(restaurantOrders.tenantId,tenantId),branchFilter(scope,restaurantOrders.branchId),
      deliveryOnly ? eq(kitchenOrders.offlineDeliveryRequired,true) : undefined,
      activeOnly ? visibleTicket(tenantId) : undefined,
      Array.isArray(id)?inArray(kitchenOrders.id,id):id ? eq(kitchenOrders.id,id) : undefined))
  if (!parents.length) return []
  const orders=await projectOrders(db,tenantId,parents.map(row=>row.order),false,false,activeOnly)
  const collections=await db.select({
    kitchenOrderItemId: restaurantCustomerCollectionItems.kitchenOrderItemId,
    source: restaurantCustomerCollections.source,
    handedAt: restaurantCustomerCollections.handedAt,
  }).from(restaurantCustomerCollectionItems)
    .innerJoin(restaurantCustomerCollections, and(
      eq(restaurantCustomerCollections.tenantId, restaurantCustomerCollectionItems.tenantId),
      eq(restaurantCustomerCollections.branchId, restaurantCustomerCollectionItems.branchId),
      eq(restaurantCustomerCollections.orderId, restaurantCustomerCollectionItems.orderId),
      eq(restaurantCustomerCollections.id, restaurantCustomerCollectionItems.collectionId),
    ))
    .where(and(eq(restaurantCustomerCollectionItems.tenantId, tenantId),
      matchesIds(restaurantCustomerCollectionItems.orderId, orders.map(order=>order.id)),
      branchFilter(scope, restaurantCustomerCollections.branchId)))
  const collectionByAllocation=new Map(collections.map(row=>[row.kitchenOrderItemId,{
    source: row.source, handedAt: row.handedAt,
  }]))
  const paymentIds=orders.flatMap(order=>order.saleId?[order.saleId]:[])
  const payments=await db.select({id:sales.id,orderId:sales.restaurantOrderId,branchId:sales.branchId})
    .from(sales).where(and(eq(sales.tenantId,tenantId),ne(sales.status,'void'),eq(sales.isReturn,false),
      or(matchesIds(sales.restaurantOrderId,orders.map(order=>order.id)),matchesIds(sales.id,paymentIds))))
  const saleById=new Map(payments.map(row=>[row.id,row]))
  const saleByOrder=new Map(payments.filter(row=>row.orderId).map(row=>[row.orderId,row]))
  const requested = Array.isArray(id) ? new Set(id) : null
  return orders.flatMap((order,index)=>{
    const {tableName,tableArea,serverName}=parents[index]
    const sale=order.saleId ? saleById.get(order.saleId) : saleByOrder.get(order.id)
    const paid=(!order.splitMode||order.status==='completed') && !!sale && sale.branchId===order.branchId && (!sale.orderId || sale.orderId===order.id)
    return order.kitchenOrders.filter(batch=>!deliveryOnly||batch.offlineDeliveryRequired).filter(batch=>requested?requested.has(batch.id):!id||batch.id===id).map(batch=>{
      const ticket=ticketState(order,batch)
      const liveItems=batch.items.filter(item=>item.remainingQuantity>0 && item.status!=='cancelled')
      const collected=liveItems.length>0 && liveItems.every(item=>collectionByAllocation.has(item.id))
      const collectedByCashier=collected && liveItems.every(item=>collectionByAllocation.get(item.id)?.source==='cashier')
      let collectedAt: string | null = null
      if (collected) {
        let latest = 0
        for (const item of liveItems) {
          const at = collectionByAllocation.get(item.id)!.handedAt
          const time = at instanceof Date ? at.getTime() : Date.parse(String(at))
          if (time > latest) {
            latest = time
            collectedAt = new Date(time).toISOString()
          }
        }
      }
      return {...ticket,paid,tableName,tableArea,serverName,collected,collectedByCashier,collectedAt,
        ...(typeof id==='string'||deliveryOnly ? { printItems: ticket.items } : {}),
        ...(deliveryOnly?{nextAction:ticket.active&&ticket.offlineHandoff==='not_handed'?'deliver':'verify'}:{}),
        active:ticket.active && (order.status!=='completed'||paid),
        items:ticket.items.filter(item=>item.quantity>0 && item.status!=='cancelled')}
    })
  })
}

type Allocation = Projection['kitchenOrders'][number]['items'][number]
export async function prepareLine(db:TenantDb,tenantId:string,item:Allocation,status:Preparation) {
  if(!validItemTransitions[item.status].includes(status)) refuse('Invalid transition')
  const [result]=await db.update(kitchenOrderItems).set({status}).where(and(eq(kitchenOrderItems.tenantId,tenantId),
    eq(kitchenOrderItems.kitchenOrderId,item.kitchenOrderId),eq(kitchenOrderItems.id,item.id),
    eq(kitchenOrderItems.status,item.status))).returning({status:kitchenOrderItems.status})
  if(result?.status!==status) refuse('Kitchen update failed',409)
  item.status=status
}

export async function prepareTicket(db:TenantDb,order:Projection,batch:Projection['kitchenOrders'][number],
  action:'all_ready'|'mark_served', actorUserId?:string) {
  const results=[]
  const servedAllocationIds: string[] = []
  let legacyEnsured=false
  for(const item of batch.items) {
    const line={itemId:item.id,status:item.status,quantity:item.remainingQuantity}
    const target=action==='all_ready'?'ready':'served'
    const eligible=action==='all_ready'?['pending','preparing'].includes(item.status):item.status==='ready'
    if(!eligible || !item.remainingQuantity){
      results.push({...line,outcome:'skipped'})
      continue
    }
    try {
      const draft={...item}
      await db.transaction(async tx=>{
        if(action==='mark_served' && !legacyEnsured) {
          await ensureLegacyOrderReadiness(tx,order.tenantId,order.branchId,order.id)
        }
        if(draft.status==='pending') await prepareLine(tx,order.tenantId,draft,'preparing')
        await prepareLine(tx,order.tenantId,draft,target)
      })
      item.status=draft.status
      if(action==='mark_served') {
        legacyEnsured=true
        servedAllocationIds.push(item.id)
      }
      results.push({...line,status:item.status,outcome:'updated'})
    } catch(error) {
      const cause=(error as {cause?:{code?:string}}).cause ?? error as {code?:string}
      if(!['P0001','23514'].includes(cause.code??'')) throw error
      results.push({...line,outcome:'failed',code:'KITCHEN_LINE_UPDATE_FAILED'})
    }
  }
  const updated=results.some(line=>line.outcome==='updated')
  const failed=results.some(line=>line.outcome==='failed')
  if(updated){
    await refreshTicket(db,order,batch)
    if(action==='mark_served' && actorUserId && servedAllocationIds.length > 0) {
      await recordKdsCollectionIfFinal(db, {
        tenantId: order.tenantId,
        branchId: order.branchId,
        orderId: order.id,
        actorUserId,
        servedAllocationIds,
      })
    }
    await syncOrderReadiness(db, order.tenantId, order.branchId, order.id)
    logAndBroadcast(order.tenantId,'kitchen-order','updated',batch.id,{branchIds:[order.branchId]},{restaurantOrderId:order.id})
  }
  return {results,outcome:updated?(failed?'partial':'complete'):(failed?'failed':'skipped')}
}
