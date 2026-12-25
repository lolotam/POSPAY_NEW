import { aggregatePreparation, type kitchenProjection } from './restaurant-kitchen'
import { onKitchenScreen } from './restaurant-preparation'

type Projection = Awaited<ReturnType<typeof kitchenProjection>>
type ProjectionBatch = Projection['kitchenOrders'][number]
type ProjectionItem = ProjectionBatch['items'][number]
type ProjectionPortion = ProjectionBatch['portions'][number]
type Preparation = ProjectionItem['status']

export type KitchenModifier = { id?: string; name: string }

export function aggregateBatchPreparation(
  batch: Pick<ProjectionBatch, 'routingVersion' | 'portions' | 'items'>,
): Preparation {
  if (batch.routingVersion !== 1) return aggregatePreparation(batch.items)
  const dismissedPortionIds = new Set(
    batch.portions
      .filter(portion => portion.leftScreenAt !== null &&
        (portion.departureReason === 'dismissed' || portion.departureReason === 'settled'))
      .map(portion => portion.id),
  )
  if (dismissedPortionIds.size === 0) return aggregatePreparation(batch.items)
  const remaining = batch.items.filter(
    item => item.stationPortionId === null || !dismissedPortionIds.has(item.stationPortionId),
  )
  return remaining.length > 0
    ? aggregatePreparation(remaining)
    : aggregatePreparation(batch.items)
}

export function isPortionLive(portion: { leftScreenAt: Date | null }): boolean {
  return portion.leftScreenAt === null
}

export function isPortionActive(portion: { leftScreenAt: Date | null; handoffState: string | null }): boolean {
  return portion.leftScreenAt === null && (!portion.handoffState || portion.handoffState === 'not_handed')
}

export function portionDepartureReason(status: Preparation): 'served' | 'cancelled' | null {
  return status === 'served' || status === 'cancelled' ? status : null
}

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

export type ScopedKitchenItem = {
  id: string
  tenantId: string
  kitchenOrderId: string
  restaurantOrderItemId: string
  stationPortionId: string | null
  submittedQuantity: number | null
  legacyBaselineQuantity: number | null
  status: Preparation
  itemName: string
  notes: string | null
  modifiers: KitchenModifier[]
  remainingQuantity: number
  voidedQuantity: number
  quantity: number
}

export type ScopedKitchenPortion = {
  id: string
  kitchenOrderId: string
  stationId: string
  stationName: string
  stationNameAr: string
  routingRevision: number
  routingSourceVersion: number
  leftScreenAt: Date | null
  departureReason: string | null
  deliveryRequired: boolean
  dispatchedAt: Date | null
  dispatchSource: string | null
  handoffState: string | null
  handoffRevision: number | null
  printedAt: Date | null
  printOrigin: string | null
  createdAt: Date
  updatedAt: Date
}

export type ScopedKitchenTicket = {
  id: string
  tenantId: string
  restaurantOrderId: string
  branchId: string
  routingVersion: number
  batchNo: number | null
  historical: boolean
  orderNo: string
  orderType: Projection['orderType']
  status: Preparation
  active: boolean
  leftScreenAt: Date | null
  createdAt: Date
  updatedAt: Date
  offlineSubmittedAt: Date | null
  offlineHandoff: string | null
  offlineHandoffRevision: number | null
  offlineHandoffAt: Date | null
  offlineDeliveryRequired: boolean
  items: ScopedKitchenItem[]
  portions: ScopedKitchenPortion[]
  totalItems: number
  pendingItems: number
  preparingItems: number
  readyItems: number
  servedItems: number
}

export function allowListedKitchenItem(item: ProjectionItem, stationPortionId: string | null): ScopedKitchenItem {
  return {
    id: item.id,
    tenantId: item.tenantId,
    kitchenOrderId: item.kitchenOrderId,
    restaurantOrderItemId: item.restaurantOrderItemId,
    stationPortionId,
    submittedQuantity: item.submittedQuantity,
    legacyBaselineQuantity: item.legacyBaselineQuantity,
    status: item.status,
    itemName: item.itemName,
    notes: item.notes,
    modifiers: sanitizeKitchenModifiers(item.modifiers),
    remainingQuantity: item.remainingQuantity,
    voidedQuantity: item.voidedQuantity,
    quantity: item.remainingQuantity,
  }
}

function allowListedPortion(portion: ProjectionPortion): ScopedKitchenPortion {
  return {
    id: portion.id,
    kitchenOrderId: portion.kitchenOrderId,
    stationId: portion.stationId,
    stationName: portion.stationName,
    stationNameAr: portion.stationNameAr,
    routingRevision: portion.routingRevision,
    routingSourceVersion: portion.routingSourceVersion,
    leftScreenAt: portion.leftScreenAt,
    departureReason: portion.departureReason,
    deliveryRequired: portion.deliveryRequired,
    dispatchedAt: portion.dispatchedAt,
    dispatchSource: portion.dispatchSource,
    handoffState: portion.handoffState,
    handoffRevision: portion.handoffRevision,
    printedAt: portion.printedAt,
    printOrigin: portion.printOrigin,
    createdAt: portion.createdAt,
    updatedAt: portion.updatedAt,
  }
}

function countItems(items: ScopedKitchenItem[], actionableItems: ScopedKitchenItem[] = items) {
  const count = (list: ScopedKitchenItem[], state?: Preparation) => list.reduce((total, item) =>
    total + (item.status !== 'cancelled' && (!state || item.status === state) ? item.quantity : 0), 0)
  return {
    totalItems: count(items),
    pendingItems: count(actionableItems, 'pending'),
    preparingItems: count(actionableItems, 'preparing'),
    readyItems: count(actionableItems, 'ready'),
    servedItems: count(items, 'served'),
  }
}

function commonTicket(order: Projection, batch: ProjectionBatch) {
  return {
    id: batch.id,
    tenantId: batch.tenantId,
    restaurantOrderId: batch.restaurantOrderId,
    branchId: order.branchId,
    routingVersion: batch.routingVersion,
    batchNo: batch.batchNo,
    historical: batch.historical,
    orderNo: order.orderNo,
    orderType: order.orderType,
    createdAt: batch.createdAt,
    updatedAt: batch.updatedAt,
    offlineSubmittedAt: batch.offlineSubmittedAt,
    offlineHandoff: batch.offlineHandoff,
    offlineHandoffRevision: batch.offlineHandoffRevision,
    offlineHandoffAt: batch.offlineHandoffAt,
    offlineDeliveryRequired: batch.offlineDeliveryRequired,
  }
}

export function buildScopedTicket(
  order: Projection,
  batch: ProjectionBatch,
  options?: { stationId?: string },
): ScopedKitchenTicket | null {
  const targetStationId = options?.stationId?.toLowerCase()
  const base = commonTicket(order, batch)
  if (batch.routingVersion === 0) {
    const items = batch.items.map(item => allowListedKitchenItem(item, null))
    const status = aggregatePreparation(items)
    return {
      ...base,
      status,
      active: onKitchenScreen(batch) && order.status !== 'cancelled' && status !== 'served' && status !== 'cancelled',
      leftScreenAt: batch.leftScreenAt,
      items,
      portions: [],
      ...countItems(items),
    }
  }
  if (targetStationId !== undefined) {
    const portion = batch.portions.find(candidate => candidate.stationId.toLowerCase() === targetStationId)
    if (!portion) return null
    const items = batch.items.filter(item => item.stationPortionId === portion.id)
      .map(item => allowListedKitchenItem(item, item.stationPortionId))
    const status = aggregatePreparation(items)
    return {
      ...base,
      status,
      active: isPortionActive(portion) &&
        order.status !== 'cancelled' && status !== 'served' && status !== 'cancelled',
      leftScreenAt: portion.leftScreenAt,
      items,
      portions: [allowListedPortion(portion)],
      ...countItems(items),
    }
  }
  const items = batch.items.map(item => allowListedKitchenItem(item, item.stationPortionId))
  const status = aggregateBatchPreparation(batch)
  const activePortionIds = new Set(batch.portions.filter(isPortionActive).map(portion => portion.id))
  const actionableItems = items.filter(
    item => item.stationPortionId !== null && activePortionIds.has(item.stationPortionId),
  )
  return {
    ...base,
    status,
    active: activePortionIds.size > 0 && !batch.leftScreenAt && order.status !== 'cancelled' &&
      status !== 'served' && status !== 'cancelled',
    leftScreenAt: batch.leftScreenAt,
    items,
    portions: batch.portions.map(allowListedPortion),
    ...countItems(items, actionableItems),
  }
}
