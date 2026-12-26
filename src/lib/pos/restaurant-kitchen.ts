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
  branches, kitchenStations,
  kitchenOrders, kitchenOrderItems, kitchenStationPortions, restaurantOrderItems as lines,
  restaurantTables, users, sales, restaurantOrders, restaurantOrderItemVoids,
  restaurantCustomerCollections, restaurantCustomerCollectionItems,
} from '@/lib/db/schema'
import { legacyGeneral, groupDestinations, loadRoutingContext, KitchenRoutingError,
  type RoutableLine } from './kitchen-routing'
import {
  aggregateBatchPreparation, buildScopedTicket, isPortionActive, isPortionLive, portionDepartureReason,
  sanitizeKitchenModifiers, type KitchenModifier, type ScopedKitchenTicket,
} from './kitchen-station-progress'
import { lockKitchenRouting } from './kitchen-stations'
export { sanitizeKitchenModifiers, type KitchenModifier }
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

function visibleTicket(tenantId:string) {
  return and(isNull(kitchenOrders.leftScreenAt), ne(restaurantOrders.status,'cancelled'),
        or(ne(restaurantOrders.status,'completed'),sql`${kitchenOrders.batchNo} is not null`,
          and(ne(restaurantOrders.orderType,'dine_in'),sql`not exists (
            select 1 from kitchen_order_items legacy
            where legacy.tenant_id=${tenantId} and legacy.kitchen_order_id=${kitchenOrders.id}
              and legacy.submitted_quantity is null and legacy.legacy_baseline_quantity is null
          )`)))
}

const lockedProjections = new WeakMap<object, WeakSet<object>>()

function markKitchenChildrenLocked(db: TenantDb, order: object) {
  let set = lockedProjections.get(db)
  if (!set) {
    set = new WeakSet()
    lockedProjections.set(db, set)
  }
  set.add(order)
}

async function lockKitchenChildren(db: TenantDb, tenantId: string, orderIds: string[], branchIds: string[], batchIds: string[]) {
  if (!orderIds.length || !branchIds.length || !batchIds.length) return
  await db.select({ id: kitchenOrders.id }).from(kitchenOrders)
    .where(and(eq(kitchenOrders.tenantId, tenantId), matchesIds(kitchenOrders.restaurantOrderId, orderIds),
      matchesIds(kitchenOrders.id, batchIds)))
    .orderBy(asc(kitchenOrders.id)).for('update')
  await db.select({ id: kitchenStationPortions.id }).from(kitchenStationPortions)
    .where(and(eq(kitchenStationPortions.tenantId, tenantId), matchesIds(kitchenStationPortions.branchId, branchIds),
      matchesIds(kitchenStationPortions.restaurantOrderId, orderIds),
      matchesIds(kitchenStationPortions.kitchenOrderId, batchIds)))
    .orderBy(asc(kitchenStationPortions.id)).for('update')
  await db.select({ id: kitchenOrderItems.id }).from(kitchenOrderItems)
    .where(and(eq(kitchenOrderItems.tenantId, tenantId), matchesIds(kitchenOrderItems.kitchenOrderId, batchIds)))
    .orderBy(asc(kitchenOrderItems.id)).for('update')
}

// The caller holds the parent lock for every mutation. Reads compute the same
// legacy carrier without changing history or taking a write lock.
export async function projectOrders<T extends Bill>(db: TenantDb, tenantId: string, orders: T[], freeze = false, strict = freeze, activeOnly = false, allowRouted = false) {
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
    sql`exists (${activeParents})`,
    and(eq(kitchenOrders.routingVersion, 1), sql`exists (
      select 1 from kitchen_station_portions live
      join restaurant_orders live_order on live_order.tenant_id = live.tenant_id
        and live_order.id = live.restaurant_order_id
      where live.tenant_id = ${tenantId} and live.kitchen_order_id = ${kitchenOrders.id}
        and live.left_screen_at is null and live_order.status <> 'cancelled'
    )`)) : undefined
  // Keep manual print attribution out of shared order and board projections.
  const headers = await db.select({
    id: kitchenOrders.id, tenantId: kitchenOrders.tenantId, restaurantOrderId: kitchenOrders.restaurantOrderId,
    routingVersion: kitchenOrders.routingVersion,
    offlineSubmittedAt:kitchenOrders.offlineSubmittedAt,offlineHandoff:kitchenOrders.offlineHandoff,
    offlineHandoffRevision:kitchenOrders.offlineHandoffRevision,offlineHandoffAt:kitchenOrders.offlineHandoffAt,
    offlineDeliveryRequired:kitchenOrders.offlineDeliveryRequired,
    batchNo: kitchenOrders.batchNo, leftScreenAt: kitchenOrders.leftScreenAt, status: kitchenOrders.status,
    createdAt: kitchenOrders.createdAt, updatedAt: kitchenOrders.updatedAt,
  }).from(kitchenOrders).where(and(eq(kitchenOrders.tenantId, tenantId),
    matchesIds(kitchenOrders.restaurantOrderId, ids), includeTicket)).orderBy(asc(kitchenOrders.createdAt), asc(kitchenOrders.id))
  if (freeze && !allowRouted && headers.some(header => header.routingVersion !== 0)) {
    refuse('Station context required', 409, 'KITCHEN_STATION_MISMATCH')
  }
  if (freeze && headers.length > 0) {
    const branchIds = [...new Set(orders.map(order => order.branchId))]
    await lockKitchenChildren(db, tenantId, ids, branchIds, headers.map(header => header.id))
  }
  const work = await db.select({ line: kitchenOrderItems, orderId: kitchenOrders.restaurantOrderId }).from(kitchenOrderItems)
    .innerJoin(kitchenOrders, and(eq(kitchenOrders.tenantId, tenantId), eq(kitchenOrders.id, kitchenOrderItems.kitchenOrderId)))
    .where(and(eq(kitchenOrderItems.tenantId, tenantId), matchesIds(kitchenOrders.restaurantOrderId, ids), includeTicket))
    .orderBy(asc(kitchenOrders.createdAt), asc(kitchenOrderItems.id))
  const voids = await db.select().from(restaurantOrderItemVoids).where(and(eq(restaurantOrderItemVoids.tenantId, tenantId),
    matchesIds(restaurantOrderItemVoids.restaurantOrderId, ids)))
  // The accepted station partitions ride on their own immutable rows: reads
  // and resumes project the recorded snapshot, never the live configuration.
  // A legacy-only projection reads no portion rows, and a routed projection
  // touches only the accepted batch ids, in stable order.
  const routedBatchIds = headers.filter(header => header.routingVersion !== 0).map(header => header.id)
  const portionRows = routedBatchIds.length ? await db.select({
    id: kitchenStationPortions.id, kitchenOrderId: kitchenStationPortions.kitchenOrderId,
    stationId: kitchenStationPortions.stationId, stationName: kitchenStationPortions.stationName,
    stationNameAr: kitchenStationPortions.stationNameAr, routingRevision: kitchenStationPortions.routingRevision,
    routingSourceVersion: kitchenStationPortions.routingSourceVersion, leftScreenAt: kitchenStationPortions.leftScreenAt,
    departureReason: kitchenStationPortions.departureReason, deliveryRequired: kitchenStationPortions.deliveryRequired,
    dispatchedAt: kitchenStationPortions.dispatchedAt, dispatchSource: kitchenStationPortions.dispatchSource,
    handoffState: kitchenStationPortions.handoffState, handoffRevision: kitchenStationPortions.handoffRevision,
    handoffAt: kitchenStationPortions.handoffAt,
    resolvedAt: kitchenStationPortions.resolvedAt,
    resolutionOutcome: kitchenStationPortions.resolutionOutcome,
    printedAt: kitchenStationPortions.printedAt, printOrigin: kitchenStationPortions.printOrigin,
    createdAt: kitchenStationPortions.createdAt, updatedAt: kitchenStationPortions.updatedAt,
  }).from(kitchenStationPortions).where(and(eq(kitchenStationPortions.tenantId, tenantId),
    matchesIds(kitchenStationPortions.kitchenOrderId, routedBatchIds)))
    .orderBy(asc(kitchenStationPortions.kitchenOrderId), asc(kitchenStationPortions.id)) : []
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
  const byPortion = byKey(portionRows,p=>p.kitchenOrderId)
  const orderLines = byKey(rows.filter(row=>row.quantity>0),row=>row.orderId)
  return orders.map(order => {
    const kitchenOrders = (byOrder.get(order.id) ?? [])
      .map(h => ({ ...h, historical: historicalBatch(order.status, order.orderType, h.batchNo, unfrozen.has(h.id)),
        portions: byPortion.get(h.id) ?? [], items: byBatch.get(h.id) ?? [] }))
    const items = (orderLines.get(order.id) ?? []).map(row => {
      const group = byLine.get(row.id) ?? []
      const sentQuantity = group.reduce((sum,d) => sum + d.remainingQuantity, 0)
      const voidedQuantity = group.reduce((sum,d) => sum + d.voidedQuantity, 0)
      return { ...row, sentQuantity, voidedQuantity, unsentQuantity: row.quantity - sentQuantity }
    })
    const projected = { ...omitInternalDeliveryEvidence(order), items, kitchenOrders, hasSent: kitchenOrders.some(h => h.items.length > 0),
      unsentQuantity: items.reduce((n,item) => n + item.unsentQuantity, 0) }
    if (freeze) markKitchenChildrenLocked(db, projected)
    return projected
  })
}

export async function kitchenProjection(db: TenantDb, order: Bill, freeze = false, strict = freeze, allowRouted = false) {
  return (await projectOrders(db, order.tenantId, [order], freeze, strict, false, allowRouted))[0]
}

export async function legacyGeneralForOrder(db: TenantDb, tenantId: string, scope: BranchScope, id: string) {
  const [source] = await db.select({ order: restaurantOrders, stationId: kitchenStations.id,
    stationName: kitchenStations.name, stationNameAr: kitchenStations.nameAr })
    .from(restaurantOrders)
    .innerJoin(branches, and(eq(branches.tenantId, tenantId), eq(branches.id, restaurantOrders.branchId),
      eq(branches.kitchenStationsEnabled, true)))
    .innerJoin(kitchenStations, and(eq(kitchenStations.tenantId, tenantId), eq(kitchenStations.branchId, branches.id),
      eq(kitchenStations.isGeneral, true), eq(kitchenStations.isActive, true)))
    .where(and(eq(restaurantOrders.tenantId, tenantId), eq(restaurantOrders.id, id),
      branchFilter(scope, restaurantOrders.branchId)))
  if (!source) return []
  const order = await kitchenProjection(db, source.order)
  const headers = await db.select().from(kitchenOrders).where(and(eq(kitchenOrders.tenantId, tenantId),
    eq(kitchenOrders.restaurantOrderId, id), eq(kitchenOrders.routingVersion, 0)))
  const byId = new Map(headers.map(row => [row.id, row]))
  return order.kitchenOrders.flatMap(batch => {
    const header = byId.get(batch.id)
    if (!header) return []
    const ticket = ticketState(order, batch)
    return legacyGeneral(header, source.stationId, ticket.active, ticket.items,
      { name: source.stationName, nameAr: source.stationNameAr })
  })
}

export async function recordedWithdrawals(db: TenantDb, tenantId: string, orderId: string, branchId: string) {
  const v = restaurantOrderItemVoids
  return db.select({id:v.id, kitchenOrderItemId:v.kitchenOrderItemId, kitchenOrderId:kitchenOrders.id,
    itemName:lines.itemName, quantity:v.quantity, reason:v.reason, voidedAt:v.voidedAt,
    stationPortionId:kitchenOrderItems.stationPortionId, stationId:kitchenStationPortions.stationId,
    stationName:kitchenStationPortions.stationName, stationNameAr:kitchenStationPortions.stationNameAr})
    .from(v)
    .innerJoin(lines,and(eq(lines.tenantId,tenantId),eq(lines.id,v.restaurantOrderItemId),eq(lines.orderId,orderId)))
    .innerJoin(kitchenOrderItems,and(eq(kitchenOrderItems.tenantId,tenantId),eq(kitchenOrderItems.id,v.kitchenOrderItemId),
      eq(kitchenOrderItems.restaurantOrderItemId,lines.id)))
    .innerJoin(kitchenOrders,and(eq(kitchenOrders.tenantId,tenantId),eq(kitchenOrders.id,kitchenOrderItems.kitchenOrderId),
      eq(kitchenOrders.restaurantOrderId,orderId)))
    .leftJoin(kitchenStationPortions,and(eq(kitchenStationPortions.tenantId,tenantId),
      eq(kitchenStationPortions.branchId,branchId),eq(kitchenStationPortions.kitchenOrderId,kitchenOrders.id),
      eq(kitchenStationPortions.id,kitchenOrderItems.stationPortionId)))
    .where(and(eq(v.tenantId,tenantId),eq(v.branchId,branchId),eq(v.restaurantOrderId,orderId)))
    .orderBy(asc(v.voidedAt),asc(v.id))
}

// A recognized incomplete routing decision — an item or category reference
// invisible to the tenant scope, a malformed assignment or a missing active
// General — maps to the stable 409 contract before any row is written;
// unexpected errors keep propagating so the caller's transaction rolls back
// to its existing 500 handling.
export async function resolveDestinationGroups<T extends RoutableLine>(
  db: TenantDb, tenantId: string, branchId: string, lines: readonly T[]) {
  try {
    const { stations, routes } = await loadRoutingContext(db, tenantId, branchId,
      lines.map(line => line.itemId))
    return groupDestinations(lines, routes, stations)
  } catch (error) {
    if (error instanceof KitchenRoutingError) refuse('KITCHEN_ROUTING_FAILED', 409, 'KITCHEN_ROUTING_FAILED')
    throw error
  }
}

// The routing state the outer transaction verified: the caller takes the
// branch advisory lock and locks the order BEFORE submitHeld runs, so the
// routing lock itself is never taken inside this function.
export type KitchenRoutingState = { branchId: string; revision: number }

export type OfflineLegacySubmission = Pick<typeof kitchenOrders.$inferInsert,
  'id'|'offlineSubmittedAt'|'offlineHandoff'|'offlineHandoffRevision'|'offlineHandoffBy'|'offlineHandoffAt'|'offlineHandoffDigest'|'offlineDeliveryRequired'>
export type OfflineRoutedPortionSubmission = {
  stationId: string
  stationName: string
  stationNameAr: string
  routingRevision: number
  routingSourceVersion: 1
  handoffState: 'unspecified' | 'handed' | 'not_handed' | 'uncertain'
  handoffRevision: number
  handoffAt: Date
  handoffBy: string
  handoffDigest: string
  deliveryRequired: boolean
  dispatchedAt: Date | null
  dispatchSource: 'recovery' | null
  printedAt: Date | null
  printedBy: string | null
  printOrigin: 'offline' | null
  itemIds: readonly string[]
}
export type OfflineRoutedSubmission = {
  routingVersion: 1
  id: string
  offlineSubmittedAt: Date
  offlineDeliveryRequired: boolean
  portions: readonly OfflineRoutedPortionSubmission[]
}
export type OfflineSubmission = OfflineLegacySubmission | OfflineRoutedSubmission

export async function submitHeld(db: TenantDb, order: Bill, offline?: OfflineSubmission, syncReadiness = true, routing?: KitchenRoutingState) {
  // A draft delivery has no accepted terms yet: kitchen submission is a
  // commitment and can never bypass the delivery decision (spec AC-022, AC-064).
  if (order.orderType === 'delivery' &&
      (order.deliveryPolicyState === 'draft' || order.deliveryPolicyState === 'unclassified')) {
    refuse('Delivery not confirmed', 409, 'DELIVERY_NOT_CONFIRMED')
  }
  // Locks existing kitchen children in ascending id order under the already-held
  // parent order lock, freezes any unfrozen pre-batching v0 baselines without
  // touching v1 allocations, and allows orders with existing v1 batches even
  // when routing is later disabled.
  const current = await kitchenProjection(db, order, true, true, true)
  const sentQuantity = current.unsentQuantity
  const offlineRouted = offline && 'routingVersion' in offline && offline.routingVersion === 1
    ? offline
    : undefined
  if (!sentQuantity) return { order: current, batch: null, sentQuantity,
    ...(routing || offlineRouted ? { stationSummaries: [], fallbackWarnings: [] } : {}) }
  const { id, tenantId } = order
  const batchNo = 1 + current.kitchenOrders.reduce((n,h) => Math.max(n, h.batchNo ?? 0), 0)
  let header: typeof kitchenOrders.$inferSelect
  let stationSummaries: { batchId: string; stationId: string; stationName: string; stationNameAr: string;
    stationPortionId: string; routingRevision: number; submittedQuantity: number }[] = []
  let fallbackWarnings: { restaurantOrderItemId: string; stationId: string }[] = []
  if (routing || offlineRouted) {
    const eligible = current.items.filter(item => item.unsentQuantity > 0)
    const groups = offlineRouted ? [] : await resolveDestinationGroups(db, tenantId, order.branchId, eligible)
    const [routed] = await db.insert(kitchenOrders).values(offlineRouted ? {
      id: offlineRouted.id, tenantId, restaurantOrderId: id, batchNo, routingVersion: 1,
      offlineSubmittedAt: offlineRouted.offlineSubmittedAt,
      offlineDeliveryRequired: offlineRouted.offlineDeliveryRequired,
    } : {
      tenantId, restaurantOrderId: id, batchNo, routingVersion: 1,
    }).returning()
    header = routed
    const portions = await db.insert(kitchenStationPortions).values(offlineRouted
      ? offlineRouted.portions.map(portion => ({
          tenantId, branchId: order.branchId, restaurantOrderId: id, kitchenOrderId: header.id,
          stationId: portion.stationId, stationName: portion.stationName, stationNameAr: portion.stationNameAr,
          routingRevision: portion.routingRevision, routingSourceVersion: portion.routingSourceVersion,
          handoffState: portion.handoffState, handoffRevision: portion.handoffRevision,
          handoffAt: portion.handoffAt, handoffBy: portion.handoffBy, handoffDigest: portion.handoffDigest,
          deliveryRequired: portion.deliveryRequired, dispatchedAt: portion.dispatchedAt,
          dispatchSource: portion.dispatchSource, printedAt: portion.printedAt, printedBy: portion.printedBy,
          printOrigin: portion.printOrigin,
        }))
      : groups.map(group => ({
          tenantId, branchId: order.branchId, restaurantOrderId: id, kitchenOrderId: header.id,
          stationId: group.station.id, stationName: group.station.name, stationNameAr: group.station.nameAr,
          routingRevision: routing!.revision, dispatchedAt: sql`statement_timestamp()`, dispatchSource: 'online',
        }))).returning({ id: kitchenStationPortions.id, stationId: kitchenStationPortions.stationId })
    const portionByStation = new Map(portions.map(portion => [portion.stationId, portion.id]))
    let itemValues: {
      tenantId: string; kitchenOrderId: string; restaurantOrderItemId: string;
      stationPortionId: string; submittedQuantity: number
    }[]
    if (offlineRouted) {
      const eligibleById = new Map(eligible.map(item => [item.id, item]))
      const assignedIds = new Set<string>()
      const selectedSummaries: typeof stationSummaries = []
      itemValues = []
      for (const portion of offlineRouted.portions) {
        let submittedQuantity = 0
        for (const itemId of portion.itemIds) {
          const line = eligibleById.get(itemId)
          if (!line || assignedIds.has(itemId)) refuse('Portions changed', 409)
          assignedIds.add(itemId)
          submittedQuantity += line.unsentQuantity
          itemValues.push({
            tenantId, kitchenOrderId: header.id, restaurantOrderItemId: line.id,
            stationPortionId: portionByStation.get(portion.stationId)!, submittedQuantity: line.unsentQuantity,
          })
        }
        selectedSummaries.push({
          batchId: header.id, stationId: portion.stationId, stationName: portion.stationName,
          stationNameAr: portion.stationNameAr, stationPortionId: portionByStation.get(portion.stationId)!,
          routingRevision: portion.routingRevision, submittedQuantity,
        })
      }
      if (assignedIds.size !== eligible.length) refuse('Portions changed', 409)
      stationSummaries = selectedSummaries
      fallbackWarnings = []
    } else {
      stationSummaries = groups.map(group => ({
        batchId: header.id, stationId: group.station.id, stationName: group.station.name,
        stationNameAr: group.station.nameAr, stationPortionId: portionByStation.get(group.station.id)!,
        routingRevision: routing!.revision,
        submittedQuantity: group.lines.reduce((n, item) => n + item.unsentQuantity, 0),
      }))
      fallbackWarnings = groups.flatMap(group => group.fallbackIds.map(lineId => ({
        restaurantOrderItemId: lineId, stationId: group.station.id,
      })))
      itemValues = groups.flatMap(group => group.lines.map(item => ({
        tenantId, kitchenOrderId: header.id, restaurantOrderItemId: item.id,
        stationPortionId: portionByStation.get(group.station.id)!, submittedQuantity: item.unsentQuantity,
      })))
    }
    await db.insert(kitchenOrderItems).values(itemValues)
  } else {
    const [legacy] = await db.insert(kitchenOrders).values({ ...(offline as OfflineLegacySubmission | undefined), tenantId, restaurantOrderId: id, batchNo }).returning()
    header = legacy
    await db.insert(kitchenOrderItems).values(current.items.filter(item => item.unsentQuantity > 0).map(item => ({
      tenantId, kitchenOrderId: header.id, restaurantOrderItemId: item.id, submittedQuantity: item.unsentQuantity,
    })))
  }
  const [updated] = await db.update(restaurantOrders).set({ updatedAt: nextBillVersion })
    .where(and(eq(restaurantOrders.tenantId,tenantId), eq(restaurantOrders.id,id))).returning()
  const saved = await kitchenProjection(db, updated, false, true)
  if (syncReadiness) await syncOrderReadiness(db, order.tenantId, order.branchId, order.id)
  const batch = saved.kitchenOrders.find(h => h.id === header.id)!
  return { order: saved, batch, sentQuantity, ...(routing || offlineRouted ? { stationSummaries, fallbackWarnings } : {}) }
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

export type KitchenWriteScope = { stationId?: string; allStations?: boolean }
export type ResolvedKitchenWriteScope = {
  stationId?: string
  allStations: boolean
  portionId?: string
  portion?: Projection['kitchenOrders'][number]['portions'][number]
  stationActive?: boolean
}

export async function withdraw(db: TenantDb, order: Projection, line: Projection['items'][number],
  quantity: number, context: { userId: string; openingId: string | null; reason?: string; correctionId: string; at: Date }) {
  const { tenantId, branchId } = order
  const ids: string[] = []
  const affected = new Set<string>()
  if (!quantity) return { ids, affected }
  const reason = await validateReason(db, tenantId, context.reason)
  const currency = await getTenantCurrency(db, tenantId)
  if (!lockedProjections.get(db)?.has(order)) {
    const batchIds = order.kitchenOrders.map(batch => batch.id)
    await lockKitchenChildren(db, tenantId, [order.id], [branchId], batchIds)
    markKitchenChildrenLocked(db, order)
  }
  const latest = [...order.kitchenOrders].sort((a,b) =>
    (b.batchNo ?? 0) - (a.batchNo ?? 0) || b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id))
  for (const batch of latest) {
    const touchedPortionIds = new Set<string>()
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
      allocation.voidedQuantity += take
      if (!allocation.remainingQuantity && !['served','cancelled'].includes(allocation.status)) {
        await db.update(kitchenOrderItems).set({ status: 'cancelled' }).where(and(eq(kitchenOrderItems.tenantId,tenantId),
          eq(kitchenOrderItems.kitchenOrderId,batch.id),eq(kitchenOrderItems.id,allocation.id)))
        allocation.status = 'cancelled'
      }
      if (allocation.stationPortionId) touchedPortionIds.add(allocation.stationPortionId)
      affected.add(batch.id)
    }
    if (affected.has(batch.id)) {
      const stamp = new Date(Math.max(context.at.getTime(), batch.updatedAt.getTime() + 1,
        ...batch.portions.map(portion => portion.updatedAt.getTime() + 1)))
      if (batch.routingVersion === 1) {
        for (const portion of batch.portions) {
          if (!touchedPortionIds.has(portion.id)) continue
          const portionItems = batch.items.filter(item => item.stationPortionId === portion.id)
          const portionStatus = aggregatePreparation(portionItems)
          const shouldDepart = portion.leftScreenAt === null && (portionStatus === 'cancelled' || portionStatus === 'served')
          const departureReason = portionItems.every(item => item.remainingQuantity === 0) ? 'withdrawn' : portionStatus
          const [savedPortion] = await db.update(kitchenStationPortions).set({
            updatedAt: stamp,
            ...(shouldDepart ? { leftScreenAt: stamp, departureReason } : {}),
          }).where(and(eq(kitchenStationPortions.tenantId, tenantId), eq(kitchenStationPortions.branchId, branchId),
            eq(kitchenStationPortions.restaurantOrderId, order.id), eq(kitchenStationPortions.kitchenOrderId, batch.id),
            eq(kitchenStationPortions.id, portion.id))).returning({
              leftScreenAt: kitchenStationPortions.leftScreenAt,
              departureReason: kitchenStationPortions.departureReason,
              updatedAt: kitchenStationPortions.updatedAt,
            })
          if (savedPortion) {
            portion.leftScreenAt = savedPortion.leftScreenAt
            portion.departureReason = savedPortion.departureReason
            portion.updatedAt = savedPortion.updatedAt
          }
        }
      }
      const aggregate = batch.routingVersion === 1 ? aggregateBatchPreparation(batch) : aggregatePreparation(batch.items)
      const shouldDepartBatch = batch.routingVersion === 1
        ? (batch.portions.length > 0 && batch.portions.every(portion => portion.leftScreenAt !== null))
        : (aggregate === 'cancelled' || aggregate === 'served')
      const [saved] = await db.update(kitchenOrders).set({
        updatedAt: stamp,
        status: aggregate,
        ...(shouldDepartBatch ? { leftScreenAt: batch.leftScreenAt ?? stamp } : {}),
      }).where(and(eq(kitchenOrders.tenantId, tenantId), eq(kitchenOrders.id, batch.id),
        eq(kitchenOrders.restaurantOrderId, order.id))).returning()
      if (saved) {
        batch.status = saved.status
        batch.updatedAt = saved.updatedAt
        batch.leftScreenAt = saved.leftScreenAt
      }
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

type ProjectionTicketItem = Projection['kitchenOrders'][number]['items'][number]
type TicketItem = Omit<ProjectionTicketItem, 'stationPortionId'> &
  Partial<Pick<ProjectionTicketItem, 'stationPortionId'>>
type TicketBatch = Omit<Projection['kitchenOrders'][number], 'routingVersion' | 'portions' | 'items'> &
  Partial<Pick<Projection['kitchenOrders'][number], 'routingVersion' | 'portions'>> & { items: TicketItem[] }
type TicketOrder = Omit<Projection, 'kitchenOrders'> & { kitchenOrders: readonly TicketBatch[] }

export function ticketState(order: TicketOrder, batch: TicketBatch) {
  const items = batch.items.map(item=>({...item,quantity:item.remainingQuantity}))
  const status = aggregatePreparation(items)
  const count = (state?:Preparation) => items.reduce((n,item)=>n+(
    item.status !== 'cancelled' && (!state || item.status===state) ? item.quantity : 0),0)
  return { ...batch, branchId:order.branchId, status, items, orderNo:order.orderNo, orderType:order.orderType,
    totalItems: count(), pendingItems:count('pending'), preparingItems:count('preparing'),
    readyItems:count('ready'), servedItems:count('served'),
    active: onKitchenScreen(batch) && order.status !== 'cancelled' && status !== 'served' && status !== 'cancelled' }
}

export async function lockTicket(db: TenantDb, tenantId: string, scope: BranchScope, id: string,
  writeScope?: KitchenWriteScope & { itemId?: string; allowInactiveStation?: boolean }): Promise<{
    order: Projection
    batch: Projection['kitchenOrders'][number]
    ticket: ReturnType<typeof ticketState> | ScopedKitchenTicket
    writeScope: ResolvedKitchenWriteScope
  }> {
  if (writeScope?.stationId !== undefined && writeScope?.allStations === true) {
    refuse('KITCHEN_STATION_ASSIGNMENT_INVALID', 400, 'KITCHEN_STATION_ASSIGNMENT_INVALID')
  }
  const [preview] = await db.select({ branchId: restaurantOrders.branchId }).from(restaurantOrders)
    .innerJoin(kitchenOrders, and(eq(kitchenOrders.tenantId, tenantId), eq(kitchenOrders.restaurantOrderId, restaurantOrders.id)))
    .where(and(eq(restaurantOrders.tenantId, tenantId), eq(kitchenOrders.id, id),
      branchFilter(scope, restaurantOrders.branchId)))
  if (!preview) refuse('Ticket not found', 404)
  const routingStates = await lockKitchenRouting(db, tenantId, scope, [preview.branchId], 'shared')
  const routingState = routingStates.get(preview.branchId.toLowerCase())
  const [parent] = await db.select({ order: restaurantOrders }).from(restaurantOrders)
    .innerJoin(kitchenOrders, and(eq(kitchenOrders.tenantId, tenantId), eq(kitchenOrders.restaurantOrderId, restaurantOrders.id)))
    .where(and(eq(restaurantOrders.tenantId, tenantId), eq(kitchenOrders.id, id),
      branchFilter(scope, restaurantOrders.branchId)))
    .for('update', { of: restaurantOrders })
  if (!parent) refuse('Ticket not found', 404)
  requireBranchAccess(scope, parent.order.branchId)
  if (parent.order.tenantId !== tenantId) refuse('Ticket not found', 404)
  if (parent.order.branchId.toLowerCase() !== preview.branchId.toLowerCase()) refuse('Ticket changed', 409)
  const orderBatches = await db.select({ id: kitchenOrders.id }).from(kitchenOrders)
    .where(and(eq(kitchenOrders.tenantId, tenantId), eq(kitchenOrders.restaurantOrderId, parent.order.id)))
    .orderBy(asc(kitchenOrders.id)).for('update')
  if (orderBatches.length > 0) {
    const orderBatchIds = orderBatches.map(row => row.id)
    await db.select({ id: kitchenStationPortions.id }).from(kitchenStationPortions).where(and(
      eq(kitchenStationPortions.tenantId, tenantId),
      eq(kitchenStationPortions.branchId, parent.order.branchId),
      eq(kitchenStationPortions.restaurantOrderId, parent.order.id),
      matchesIds(kitchenStationPortions.kitchenOrderId, orderBatchIds)))
      .orderBy(asc(kitchenStationPortions.id)).for('update')
    await db.select({ id: kitchenOrderItems.id }).from(kitchenOrderItems).where(and(
      eq(kitchenOrderItems.tenantId, tenantId),
      matchesIds(kitchenOrderItems.kitchenOrderId, orderBatchIds)))
      .orderBy(asc(kitchenOrderItems.id)).for('update')
  }
  const order = await kitchenProjection(db, parent.order, parent.order.status !== 'completed', true, true)
  const batch = order.kitchenOrders.find(header => header.id === id)
  if (!batch) refuse('Ticket not found', 404)
  const normalizedStationId = writeScope?.stationId?.toLowerCase()
  const writeItemId = writeScope?.itemId
  if (batch.routingVersion === 0) {
    if (normalizedStationId !== undefined) {
      const [station] = await db.select({
        id: kitchenStations.id, isActive: kitchenStations.isActive, isGeneral: kitchenStations.isGeneral,
      }).from(kitchenStations).where(and(eq(kitchenStations.tenantId, tenantId),
        eq(kitchenStations.branchId, order.branchId), eq(kitchenStations.id, normalizedStationId)))
      if (!station) refuse('Kitchen station not found', 404, 'KITCHEN_STATION_NOT_FOUND')
      if (writeItemId !== undefined && !batch.items.some(line => line.id === writeItemId)) {
        refuse('Allocation not found', 404)
      }
      if (!station.isActive) refuse('Kitchen station inactive', 409, 'KITCHEN_STATION_INACTIVE')
      if (!(station.isGeneral && routingState?.enabled)) {
        refuse('Station context required', 409, 'KITCHEN_STATION_MISMATCH')
      }
      return { order, batch, ticket: ticketState(order, batch),
        writeScope: { stationId: station.id, allStations: false } }
    }
    return { order, batch, ticket: ticketState(order, batch),
      writeScope: { allStations: writeScope?.allStations === true } }
  }
  if (batch.routingVersion === 1) {
    if (normalizedStationId !== undefined) {
      const [station] = await db.select({ id: kitchenStations.id, isActive: kitchenStations.isActive })
        .from(kitchenStations).where(and(eq(kitchenStations.tenantId, tenantId),
          eq(kitchenStations.branchId, order.branchId), eq(kitchenStations.id, normalizedStationId)))
      if (!station) refuse('Kitchen station not found', 404, 'KITCHEN_STATION_NOT_FOUND')
      const portion = batch.portions.find(candidate => candidate.stationId.toLowerCase() === normalizedStationId)
      const item = writeItemId !== undefined ? batch.items.find(line => line.id === writeItemId) : undefined
      if (writeItemId !== undefined && !item) refuse('Allocation not found', 404)
      if (!portion) {
        if (writeScope?.allowInactiveStation) {
          refuse('Kitchen station mismatch', 409, 'KITCHEN_STATION_MISMATCH')
        }
        if (!station.isActive) refuse('Kitchen station inactive', 409, 'KITCHEN_STATION_INACTIVE')
        refuse('Kitchen station mismatch', 409, 'KITCHEN_STATION_MISMATCH')
      }
      if (writeItemId !== undefined && item!.stationPortionId !== portion.id) {
        refuse('Kitchen station mismatch', 409, 'KITCHEN_STATION_MISMATCH')
      }
      if (!writeScope?.allowInactiveStation && isPortionLive(portion) && !station.isActive) {
        refuse('Kitchen station inactive', 409, 'KITCHEN_STATION_INACTIVE')
      }
      const scoped = buildScopedTicket(order, batch, { stationId: station.id })
      if (!scoped) refuse('Kitchen station mismatch', 409, 'KITCHEN_STATION_MISMATCH')
      return { order, batch, ticket: scoped,
        writeScope: { stationId: station.id, allStations: false, portionId: portion.id, portion, stationActive: station.isActive } }
    }
    if (writeScope?.allStations === true) {
      let resolvedPortion: ResolvedKitchenWriteScope['portion']
      if (writeItemId !== undefined) {
        const item = batch.items.find(line => line.id === writeItemId)
        if (!item) refuse('Allocation not found', 404)
        const portion = batch.portions.find(candidate => candidate.id === item.stationPortionId)
        if (!portion) refuse('Kitchen station mismatch', 409, 'KITCHEN_STATION_MISMATCH')
        resolvedPortion = portion
        if (isPortionLive(portion)) {
          const [station] = await db.select({ id: kitchenStations.id, isActive: kitchenStations.isActive })
            .from(kitchenStations).where(and(eq(kitchenStations.tenantId, tenantId),
              eq(kitchenStations.branchId, order.branchId), eq(kitchenStations.id, portion.stationId)))
          if (!station?.isActive) refuse('Kitchen station inactive', 409, 'KITCHEN_STATION_INACTIVE')
        }
      } else {
        const liveStationIds = [...new Set(batch.portions.filter(isPortionLive).map(portion => portion.stationId))]
        if (liveStationIds.length > 0) {
          const stationRows = await db.select({ id: kitchenStations.id, isActive: kitchenStations.isActive })
            .from(kitchenStations).where(and(eq(kitchenStations.tenantId, tenantId),
              eq(kitchenStations.branchId, order.branchId), inArray(kitchenStations.id, liveStationIds)))
          if (stationRows.length < liveStationIds.length || stationRows.some(row => !row.isActive)) {
            refuse('Kitchen station inactive', 409, 'KITCHEN_STATION_INACTIVE')
          }
        }
      }
      const scoped = resolvedPortion
        ? buildScopedTicket(order, batch, { stationId: resolvedPortion.stationId })
        : buildScopedTicket(order, batch)
      if (!scoped) refuse('Kitchen station mismatch', 409, 'KITCHEN_STATION_MISMATCH')
      return { order, batch, ticket: scoped,
        writeScope: resolvedPortion
          ? { allStations: true, portionId: resolvedPortion.id, portion: resolvedPortion }
          : { allStations: true } }
    }
  }
  if (batch.routingVersion === 1 && writeItemId !== undefined && !batch.items.some(line => line.id === writeItemId)) {
    refuse('Allocation not found', 404)
  }
  refuse('Station context required', 409, 'KITCHEN_STATION_MISMATCH')
}

export async function refreshTicket(db: TenantDb, order: Projection, batch: Projection['kitchenOrders'][number],
  options?: { portionIds?: readonly string[]; stationId?: string }) {
  if (batch.routingVersion === 0) {
    const state = ticketState(order, batch)
    const at = new Date(Math.max(Date.now(), batch.updatedAt.getTime() + 1))
    const [saved] = await db.update(kitchenOrders).set({ status: state.status, updatedAt: at,
      leftScreenAt: state.active ? null : batch.leftScreenAt ?? at })
      .where(and(eq(kitchenOrders.tenantId, order.tenantId), eq(kitchenOrders.restaurantOrderId, order.id),
        eq(kitchenOrders.id, batch.id))).returning()
    return { ...state, ...saved }
  }
  const targetIds = options?.portionIds ? new Set(options.portionIds) : null
  const targets = targetIds ? batch.portions.filter(portion => targetIds.has(portion.id)) : batch.portions
  const at = new Date(Math.max(Date.now(), batch.updatedAt.getTime() + 1,
    ...batch.portions.map(portion => portion.updatedAt.getTime() + 1)))
  for (const portion of targets) {
    const portionItems = batch.items.filter(item => item.stationPortionId === portion.id)
    const portionStatus = aggregatePreparation(portionItems)
    const reason = portionDepartureReason(portionStatus)
    const [saved] = await db.update(kitchenStationPortions).set({
      updatedAt: at,
      ...(portion.leftScreenAt === null && reason !== null
        ? { leftScreenAt: at, departureReason: reason } : {}),
    }).where(and(
      eq(kitchenStationPortions.tenantId, order.tenantId),
      eq(kitchenStationPortions.restaurantOrderId, order.id),
      eq(kitchenStationPortions.kitchenOrderId, batch.id),
      eq(kitchenStationPortions.id, portion.id),
    )).returning({
      leftScreenAt: kitchenStationPortions.leftScreenAt,
      departureReason: kitchenStationPortions.departureReason,
      updatedAt: kitchenStationPortions.updatedAt,
    })
    if (saved) {
      portion.leftScreenAt = saved.leftScreenAt
      portion.departureReason = saved.departureReason
      portion.updatedAt = saved.updatedAt
    }
  }
  const allDeparted = batch.portions.length > 0 && batch.portions.every(portion => portion.leftScreenAt !== null)
  const batchStatus = aggregateBatchPreparation(batch)
  const [saved] = await db.update(kitchenOrders).set({
    status: batchStatus,
    updatedAt: at,
    leftScreenAt: allDeparted ? (batch.leftScreenAt ?? at) : batch.leftScreenAt,
  }).where(and(eq(kitchenOrders.tenantId, order.tenantId), eq(kitchenOrders.restaurantOrderId, order.id),
    eq(kitchenOrders.id, batch.id))).returning()
  batch.status = saved.status
  batch.updatedAt = saved.updatedAt
  batch.leftScreenAt = saved.leftScreenAt
  const confirmed = buildScopedTicket(order, batch, { stationId: options?.stationId })
  if (!confirmed) refuse('Kitchen station mismatch', 409, 'KITCHEN_STATION_MISMATCH')
  return confirmed
}

// Called only inside the transaction recording payment. Earlier dine-in
// work leaves the screen without manufacturing a served timestamp.
export async function settleKitchen(db: TenantDb, order: Bill, linkedCompletion = false, automatic?: Parameters<typeof submitHeld>[2], split?: { last: boolean; keep: string | null }, syncReadiness = true, routing?: KitchenRoutingState) {
  // A linked sale has already sent any new batch. Only legacy allocations
  // still need their baseline and departure established during recovery.
  const submitted = linkedCompletion
    ? { order: await kitchenProjection(db, order, true, true, true), batch: null }
    : await submitHeld(db, order, automatic, false, automatic ? undefined : routing)
  if (automatic && !submitted.batch) refuse('Portions changed', 409)
  const { tenantId, branchId, id } = order
  for (const batch of submitted.order.kitchenOrders) {
    if ((split && (!split.last || (order.orderType === 'dine_in' && batch.id === split.keep))) || batch.leftScreenAt || batch.id === submitted.batch?.id || (linkedCompletion && batch.batchNo !== null)) continue
    const now = new Date(Math.max(Date.now(), batch.updatedAt.getTime() + 1, ...batch.portions.map(portion => portion.updatedAt.getTime() + 1)))
    const livePortions = batch.routingVersion === 1 ? batch.portions.filter(portion => portion.leftScreenAt === null) : []
    const livePortionIds = livePortions.map(portion => portion.id)
    const liveSet = new Set(livePortionIds)
    if (order.orderType === 'dine_in' && (batch.routingVersion === 0 || livePortionIds.length > 0)) {
      await db.update(kitchenOrderItems).set({ status: 'cancelled' }).where(and(
        eq(kitchenOrderItems.tenantId, tenantId),
        eq(kitchenOrderItems.kitchenOrderId, batch.id),
        batch.routingVersion === 1 ? inArray(kitchenOrderItems.stationPortionId, livePortionIds) : undefined,
        eq(kitchenOrderItems.status, 'pending'),
      ))
      for (const item of batch.items) {
        if (item.status === 'pending' && (batch.routingVersion === 0 || (item.stationPortionId !== null && liveSet.has(item.stationPortionId)))) item.status = 'cancelled'
      }
    }
    if (batch.routingVersion === 1 && livePortionIds.length > 0) {
      await db.update(kitchenStationPortions).set({
        updatedAt: now,
        ...(order.orderType === 'dine_in' ? { leftScreenAt: now, departureReason: 'settled' } : {}),
      }).where(and(
        eq(kitchenStationPortions.tenantId, tenantId),
        eq(kitchenStationPortions.branchId, branchId),
        eq(kitchenStationPortions.restaurantOrderId, id),
        eq(kitchenStationPortions.kitchenOrderId, batch.id),
        isNull(kitchenStationPortions.leftScreenAt),
      ))
      for (const portion of livePortions) {
        portion.updatedAt = now
        if (order.orderType === 'dine_in') {
          portion.leftScreenAt = now
          portion.departureReason = 'settled'
        }
      }
    }
    const nextStatus = batch.routingVersion === 1 ? aggregateBatchPreparation(batch) : aggregatePreparation(batch.items)
    await db.update(kitchenOrders).set({ updatedAt: now, ...(order.orderType === 'dine_in' && { leftScreenAt: now, status: nextStatus }) })
      .where(and(eq(kitchenOrders.tenantId, tenantId), eq(kitchenOrders.restaurantOrderId, id), eq(kitchenOrders.id, batch.id)))
    logAndBroadcast(tenantId, 'kitchen-order', 'updated', batch.id, { branchIds: [branchId] }, { restaurantOrderId: id })
  }
  if (submitted.batch) {
    const created = !automatic || (
      'routingVersion' in automatic && automatic.routingVersion === 1
        ? automatic.portions.some(portion => portion.dispatchedAt !== null)
        : automatic.offlineHandoff === 'not_handed'
    )
    logAndBroadcast(tenantId, 'kitchen-order', created ? 'created' : 'updated', submitted.batch.id,
      { branchIds: [branchId] }, { restaurantOrderId: id })
  }
  if (syncReadiness) await syncOrderReadiness(db, tenantId, branchId, id)
  return submitted.batch
}

// Scope changes require a fresh board even if no ticket changed. Keep branch IDs off the wire.
export function kitchenReadScope(tenantId:string,userId:string,scope:BranchScope, filter?:{branchId?:string;stationId?:string}) {
  const branches=scope.mode==='company'?null:[...scope.branchIds].sort()
  const filtered=!!filter && (filter.branchId !== undefined || filter.stationId !== undefined)
  const payload=filtered
    ? [tenantId,userId,branches,filter!.branchId ?? null,filter!.stationId ?? null]
    : [tenantId,userId,branches]
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex')
}

export type KitchenBoardFilter = { branchId?: string; stationId?: string }
export type ResolvedKitchenBoardFilter = { branchId?: string; stationId?: string; includeLegacyGeneral: boolean }

export async function validateKitchenBoardFilter(
  db: TenantDb,
  tenantId: string,
  scope: BranchScope,
  filter?: KitchenBoardFilter,
): Promise<ResolvedKitchenBoardFilter> {
  const branchId = filter?.branchId
  const stationId = filter?.stationId
  let branch: { id: string; kitchenStationsEnabled: boolean } | undefined
  if (branchId) {
    const [row] = await db.select({ id: branches.id, kitchenStationsEnabled: branches.kitchenStationsEnabled })
      .from(branches)
      .where(and(eq(branches.tenantId, tenantId), eq(branches.id, branchId), branchFilter(scope, branches.id)))
    if (!row) refuse('Kitchen station not found', 404, 'KITCHEN_STATION_NOT_FOUND')
    branch = row
  }
  let station: { id: string; isGeneral: boolean; isActive: boolean } | undefined
  if (stationId) {
    if (!branchId) refuse('Kitchen station not found', 404, 'KITCHEN_STATION_NOT_FOUND')
    const [row] = await db.select({
      id: kitchenStations.id, isGeneral: kitchenStations.isGeneral, isActive: kitchenStations.isActive,
    }).from(kitchenStations)
      .where(and(eq(kitchenStations.tenantId, tenantId), eq(kitchenStations.branchId, branchId),
        eq(kitchenStations.id, stationId)))
    if (!row) refuse('Kitchen station not found', 404, 'KITCHEN_STATION_NOT_FOUND')
    station = row
  }
  return {
    branchId: branch?.id,
    stationId: station?.id,
    includeLegacyGeneral: !!(branch?.kitchenStationsEnabled && station?.isGeneral && station.isActive),
  }
}

export async function kitchenTickets(db:TenantDb, tenantId:string, scope:BranchScope, id?:string|string[], activeOnly=false, deliveryOnly=false, filter?:KitchenBoardFilter, resolved?:ResolvedKitchenBoardFilter) {
  const { branchId, stationId, includeLegacyGeneral } = resolved ?? await validateKitchenBoardFilter(db, tenantId, scope, filter)
  const activeTicket = or(
    and(eq(kitchenOrders.routingVersion, 0), visibleTicket(tenantId)),
    and(eq(kitchenOrders.routingVersion, 1), ne(restaurantOrders.status, 'cancelled'),
      sql`exists (select 1 from kitchen_station_portions live where live.tenant_id = ${tenantId}
        and live.kitchen_order_id = ${kitchenOrders.id} and live.left_screen_at is null
        and (live.handoff_state is null or live.dispatched_at is not null)
        ${stationId ? sql`and live.station_id = ${stationId}` : sql``})`),
  )
  const parents = await db.selectDistinct({order:restaurantOrders,tableName:restaurantTables.name,
    tableArea:restaurantTables.area,serverName:users.fullName}).from(restaurantOrders)
    .innerJoin(kitchenOrders,and(eq(kitchenOrders.tenantId,tenantId),eq(kitchenOrders.restaurantOrderId,restaurantOrders.id)))
    .leftJoin(restaurantTables,and(eq(restaurantTables.tenantId,tenantId),eq(restaurantTables.id,restaurantOrders.tableId)))
    .leftJoin(users,and(eq(users.tenantId,tenantId),eq(users.id,restaurantOrders.serverId)))
    .where(and(eq(restaurantOrders.tenantId,tenantId),branchFilter(scope,restaurantOrders.branchId),
      branchId ? eq(restaurantOrders.branchId, branchId) : undefined,
      deliveryOnly ? (stationId
        ? or(
            and(eq(kitchenOrders.routingVersion, 0), eq(kitchenOrders.offlineDeliveryRequired, true)),
            and(eq(kitchenOrders.routingVersion, 1),
              sql`exists (select 1 from kitchen_station_portions p where p.tenant_id = ${tenantId} and p.kitchen_order_id = ${kitchenOrders.id} and p.station_id = ${stationId} and p.delivery_required)`),
          )
        : eq(kitchenOrders.offlineDeliveryRequired, true)) : undefined,
      activeOnly ? activeTicket : undefined,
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
  const tickets = orders.flatMap((order,index)=>{
    const {tableName,tableArea,serverName}=parents[index]
    const sale=order.saleId ? saleById.get(order.saleId) : saleByOrder.get(order.id)
    const paid=(!order.splitMode||order.status==='completed') && !!sale && sale.branchId===order.branchId && (!sale.orderId || sale.orderId===order.id)
    return order.kitchenOrders
      .filter(batch=>!deliveryOnly||(batch.routingVersion === 1 && stationId)||batch.offlineDeliveryRequired)
      .filter(batch=>requested?requested.has(batch.id):!id||batch.id===id)
      .filter(batch=>{
        if (batch.routingVersion === 0 && stationId) return includeLegacyGeneral
        return true
      })
      .flatMap(batch=>{
        const ticket=buildScopedTicket(order,batch,{stationId})
        if(!ticket)return []
        if (deliveryOnly) {
          const delivery = batch.routingVersion === 1 && stationId
            ? ticket.portions.some(portion => portion.deliveryRequired)
            : batch.offlineDeliveryRequired
          if (!delivery) return []
        }
        const liveItems=ticket.items.filter(item=>item.remainingQuantity>0 && item.status!=='cancelled')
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
        const active=ticket.active && (order.status!=='completed'||paid)
        const scoped={
          ...ticket,paid,tableName,tableArea,serverName,collected,collectedByCashier,collectedAt,
          ...(typeof id==='string'||deliveryOnly ? { printItems: ticket.items } : {}),
          ...(deliveryOnly?{nextAction:ticket.active&&ticket.offlineHandoff==='not_handed'?'deliver':'verify'}:{}),
          active,
          items:ticket.items.filter(item=>item.quantity>0 && item.status!=='cancelled'),
        }
        return !activeOnly || active ? [scoped] : []
      })
  })
  const routedTickets = deliveryOnly ? tickets.filter(ticket => ticket.routingVersion === 1) : []
  const stationIds = [...new Set(routedTickets.flatMap(ticket => ticket.portions.map(portion => portion.stationId)))]
  if (!stationIds.length) return tickets
  const branchIds = [...new Set(routedTickets.map(ticket => ticket.branchId))]
  const stations = await db.select({ branchId: kitchenStations.branchId, id: kitchenStations.id, isActive: kitchenStations.isActive })
    .from(kitchenStations).where(and(eq(kitchenStations.tenantId, tenantId),
      inArray(kitchenStations.branchId, branchIds), inArray(kitchenStations.id, stationIds)))
  const stationActiveByKey = new Map(stations.map(station =>
    [`${station.branchId.toLowerCase()}:${station.id.toLowerCase()}`, station.isActive]))
  return tickets.map(ticket => ticket.routingVersion === 1
    ? {
        ...ticket,
        portions: ticket.portions.map(portion => {
          const stationActive = stationActiveByKey.get(
            `${ticket.branchId.toLowerCase()}:${portion.stationId.toLowerCase()}`) ?? false
          return {
            ...portion,
            stationActive,
            reviewReason: portion.deliveryRequired && !stationActive
              ? 'KITCHEN_ROUTING_REVIEW_REQUIRED' as const : null,
          }
        }),
      }
    : ticket)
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
  action:'all_ready'|'mark_served', actorUserId?:string,
  scope?:{portionId?:string;stationId?:string;allStations?:boolean}) {
  const results=[]
  const servedAllocationIds: string[] = []
  const touchedPortionIds = new Set<string>()
  let legacyEnsured=false
  let candidateItems: Projection['kitchenOrders'][number]['items'] = []
  const portionId = scope?.portionId
  if (batch.routingVersion === 0) {
    candidateItems = batch.items
  } else if (portionId) {
    candidateItems = batch.items.filter(item => item.stationPortionId === portionId)
  } else if (scope?.allStations) {
    const livePortionIds = new Set(batch.portions.filter(isPortionActive).map(portion => portion.id))
    candidateItems = batch.items.filter(item => item.stationPortionId !== null && livePortionIds.has(item.stationPortionId))
  } else {
    refuse('Station context required',409,'KITCHEN_STATION_MISMATCH')
  }
  for(const item of candidateItems) {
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
      if(item.stationPortionId) touchedPortionIds.add(item.stationPortionId)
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
    if (batch.routingVersion === 0) {
      await refreshTicket(db,order,batch)
    } else {
      await refreshTicket(db, order, batch, { portionIds: [...touchedPortionIds], stationId: scope?.stationId })
    }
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

export async function dismissTicket(db: TenantDb, order: Projection, batch: Projection['kitchenOrders'][number],
  scope?: { portionId?: string; stationId?: string }) {
  if (batch.routingVersion !== 1) refuse('Invalid ticket routing version', 409)
  const portionId = scope?.portionId
  const stationId = scope?.stationId
  const targetPortions = portionId
    ? batch.portions.filter(portion => portion.id === portionId)
    : stationId
      ? batch.portions.filter(portion => portion.stationId.toLowerCase() === stationId.toLowerCase())
      : batch.portions
  const liveTargets = targetPortions.filter(isPortionActive)
  if (liveTargets.length === 0) {
    const unchanged = buildScopedTicket(order, batch, { stationId })
    if (!unchanged) refuse('Kitchen station mismatch', 409, 'KITCHEN_STATION_MISMATCH')
    return unchanged
  }
  const at = new Date(Math.max(Date.now(), batch.updatedAt.getTime() + 1,
    ...batch.portions.map(portion => portion.updatedAt.getTime() + 1)))
  await ensureLegacyOrderReadiness(db, order.tenantId, order.branchId, order.id)
  const savedPortions = await db.update(kitchenStationPortions).set({
    leftScreenAt: at,
    departureReason: 'dismissed',
    updatedAt: at,
  }).where(and(
    eq(kitchenStationPortions.tenantId, order.tenantId),
    eq(kitchenStationPortions.restaurantOrderId, order.id),
    eq(kitchenStationPortions.kitchenOrderId, batch.id),
    inArray(kitchenStationPortions.id, liveTargets.map(portion => portion.id)),
    isNull(kitchenStationPortions.leftScreenAt),
  )).returning({
    id: kitchenStationPortions.id,
    leftScreenAt: kitchenStationPortions.leftScreenAt,
    departureReason: kitchenStationPortions.departureReason,
    updatedAt: kitchenStationPortions.updatedAt,
  })
  const savedPortionById = new Map(savedPortions.map(portion => [portion.id, portion]))
  for (const portion of batch.portions) {
    const saved = savedPortionById.get(portion.id)
    if (!saved) continue
    portion.leftScreenAt = saved.leftScreenAt
    portion.departureReason = saved.departureReason
    portion.updatedAt = saved.updatedAt
  }
  const allDeparted = batch.portions.length > 0 && batch.portions.every(portion => portion.leftScreenAt !== null)
  const batchStatus = aggregateBatchPreparation(batch)
  const [saved] = await db.update(kitchenOrders).set({
    status: batchStatus,
    updatedAt: at,
    ...(allDeparted ? { leftScreenAt: batch.leftScreenAt ?? at } : {}),
  }).where(and(eq(kitchenOrders.tenantId, order.tenantId), eq(kitchenOrders.restaurantOrderId, order.id),
    eq(kitchenOrders.id, batch.id))).returning()
  batch.status = saved.status
  batch.updatedAt = saved.updatedAt
  batch.leftScreenAt = saved.leftScreenAt
  await syncOrderReadiness(db, order.tenantId, order.branchId, order.id)
  logAndBroadcast(order.tenantId, 'kitchen-order', 'updated', batch.id,
    { branchIds: [order.branchId] }, { restaurantOrderId: order.id })
  const confirmed = buildScopedTicket(order, batch, { stationId: scope?.stationId })
  if (!confirmed) refuse('Kitchen station mismatch', 409, 'KITCHEN_STATION_MISMATCH')
  return confirmed
}
