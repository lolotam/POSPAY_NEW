import type { kitchenProjection } from './restaurant-kitchen'
import { onKitchenScreen } from './restaurant-preparation'

type Projection = Awaited<ReturnType<typeof kitchenProjection>>
type ProjectionBatch = Projection['kitchenOrders'][number]
type ProjectionItem = ProjectionBatch['items'][number]
type ProjectionPortion = ProjectionBatch['portions'][number]
type Preparation = ProjectionItem['status']

function aggregatePreparation(items: { status: Preparation; remainingQuantity: number }[]): Preparation {
  const live = items.filter(item => item.remainingQuantity && item.status !== 'cancelled')
  if (!live.length) return 'cancelled'
  if (live.every(item => item.status === 'served')) return 'served'
  if (live.every(item => item.status === 'served' || item.status === 'ready')) return 'ready'
  if (live.every(item => item.status === 'pending')) return 'pending'
  return 'preparing'
}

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

export function isPortionActive(portion: {
  leftScreenAt: Date | null
  handoffState: string | null
  dispatchedAt?: Date | null
}): boolean {
  if (portion.leftScreenAt !== null) return false
  if (!portion.handoffState) return true
  return portion.dispatchedAt != null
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
  handoffAt: Date | null
  resolvedAt: Date | null
  resolutionOutcome: string | null
  stationActive?: boolean
  reviewReason?: 'KITCHEN_ROUTING_REVIEW_REQUIRED' | null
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
    handoffAt: portion.handoffAt,
    resolvedAt: portion.resolvedAt,
    resolutionOutcome: portion.resolutionOutcome,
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

export type OrderPreparationStatus = 'unsent' | 'pending' | 'preparing' | 'ready' | 'served' | 'departed' | 'cancelled'
export type StationProgressStatus = 'pending' | 'preparing' | 'ready' | 'served' | 'departed' | 'cancelled'

export type StationProgressSummary = {
  stationId: string | null
  stationName: string
  stationNameAr: string
  status: StationProgressStatus
  pendingItems: number
  preparingItems: number
  readyItems: number
  servedItems: number
  totalItems: number
  activePortionCount: number
  departedPortionCount: number
}

export type OrderStationProgress = {
  status: OrderPreparationStatus
  wholeOrderReady: boolean
  partiallyReady: boolean
  unsentQuantity: number
  unsentLineCount: number
  submittedQuantity: number
  pendingItems: number
  preparingItems: number
  readyItems: number
  servedItems: number
  hasRoutedStations: boolean
  stations: StationProgressSummary[]
}

export function hasVisibleStationProgress(
  progress: OrderStationProgress | null | undefined,
): progress is OrderStationProgress {
  return !!progress && (
    progress.hasRoutedStations ||
    progress.submittedQuantity > 0 ||
    progress.status === 'departed'
  )
}

export type OrderProgressInput = {
  status?: string
  unsentQuantity?: number
  items?: readonly { unsentQuantity?: number }[]
  kitchenOrders?: readonly {
    routingVersion?: number
    historical?: boolean
    leftScreenAt?: Date | string | null
    portions?: readonly {
      id: string
      stationId: string
      stationName: string
      stationNameAr: string
      leftScreenAt?: Date | string | null
      departureReason?: string | null
    }[]
    items?: readonly {
      stationPortionId?: string | null
      status: Preparation
      remainingQuantity?: number
      quantity?: number
    }[]
  }[]
}

export type StationProgressRefreshGuard = {
  begin: () => number
  isLatest: (token: number) => boolean
  invalidate: () => void
}

export function createStationProgressRefreshGuard(): StationProgressRefreshGuard {
  let sequence = 0
  return {
    begin: () => ++sequence,
    isLatest: (token: number) => token === sequence,
    invalidate: () => { sequence += 1 },
  }
}

type ProgressAllocation = { status: Preparation; remainingQuantity: number }

function summarizeStation(
  base: Pick<StationProgressSummary, 'stationId' | 'stationName' | 'stationNameAr' | 'activePortionCount' | 'departedPortionCount'>,
  allocations: ProgressAllocation[],
  emptyStatus: 'cancelled' | 'departed' = 'cancelled',
): StationProgressSummary {
  const count = (state: Preparation) => allocations.reduce(
    (total, item) => total + (item.status === state ? item.remainingQuantity : 0), 0,
  )
  const pendingItems = count('pending')
  const preparingItems = count('preparing')
  const readyItems = count('ready')
  const servedItems = count('served')
  return {
    ...base,
    status: allocations.length > 0 ? aggregatePreparation(allocations) : emptyStatus,
    pendingItems,
    preparingItems,
    readyItems,
    servedItems,
    totalItems: pendingItems + preparingItems + readyItems + servedItems,
  }
}

export function deriveOrderStationProgress(order: OrderProgressInput): OrderStationProgress {
  const items = order.items ?? []
  const hasLineUnsent = items.some(line => line.unsentQuantity !== undefined)
  let unsentQuantity = 0
  let unsentLineCount = 0
  if (hasLineUnsent) {
    for (const line of items) {
      const quantity = Math.max(0, line.unsentQuantity ?? 0)
      unsentQuantity += quantity
      if ((line.unsentQuantity ?? 0) > 0) unsentLineCount += 1
    }
  } else {
    unsentQuantity = Math.max(0, order.unsentQuantity ?? 0)
    unsentLineCount = unsentQuantity > 0 ? 1 : 0
  }

  const batches = order.kitchenOrders ?? []
  const hasRoutedStations = batches.some(
    batch => batch.routingVersion === 1 || (batch.portions?.length ?? 0) > 0,
  )

  type StationGroup = {
    stationId: string
    stationName: string
    stationNameAr: string
    activePortionCount: number
    departedPortionCount: number
    allocations: ProgressAllocation[]
    hasDismissedUnserved: boolean
  }
  const groups = new Map<string, StationGroup>()
  const legacyAllocations: ProgressAllocation[] = []
  let hasNonCancelledDeparted = false

  for (const batch of batches) {
    const portions = new Map((batch.portions ?? []).map(portion => [portion.id, portion]))
    for (const portion of batch.portions ?? []) {
      const key = portion.stationId.toLowerCase()
      let group = groups.get(key)
      if (!group) {
        group = {
          stationId: portion.stationId,
          stationName: portion.stationName,
          stationNameAr: portion.stationNameAr,
          activePortionCount: 0,
          departedPortionCount: 0,
          allocations: [],
          hasDismissedUnserved: false,
        }
        groups.set(key, group)
      }
      if (portion.leftScreenAt == null) group.activePortionCount += 1
      else group.departedPortionCount += 1
    }
    for (const item of batch.items ?? []) {
      const quantity = Math.max(0, item.remainingQuantity ?? item.quantity ?? 0)
      if (item.status === 'cancelled' || quantity <= 0) continue
      const portion = batch.routingVersion !== 0 && item.stationPortionId != null
        ? portions.get(item.stationPortionId)
        : undefined
      if (portion) {
        const dismissed = portion.leftScreenAt != null &&
          (portion.departureReason === 'dismissed' || portion.departureReason === 'settled')
        const group = groups.get(portion.stationId.toLowerCase())
        if (dismissed && item.status !== 'served') {
          hasNonCancelledDeparted = true
          if (group) group.hasDismissedUnserved = true
          continue
        }
        if (group) group.allocations.push({ status: item.status, remainingQuantity: quantity })
      } else {
        if ((batch.leftScreenAt != null || batch.historical === true) && item.status !== 'served') {
          hasNonCancelledDeparted = true
          continue
        }
        legacyAllocations.push({ status: item.status, remainingQuantity: quantity })
      }
    }
  }

  const routedStations = [...groups.values()]
    .map(group => summarizeStation({
      stationId: group.stationId,
      stationName: group.stationName,
      stationNameAr: group.stationNameAr,
      activePortionCount: group.activePortionCount,
      departedPortionCount: group.departedPortionCount,
    }, group.allocations, group.hasDismissedUnserved ? 'departed' : 'cancelled'))
    .sort((a, b) =>
      a.stationName.localeCompare(b.stationName, 'en') ||
      (a.stationId ?? '').localeCompare(b.stationId ?? ''),
    )
  const legacyStation = legacyAllocations.length > 0
    ? summarizeStation({
        stationId: null,
        stationName: 'General',
        stationNameAr: 'عام',
        activePortionCount: 0,
        departedPortionCount: 0,
      }, legacyAllocations)
    : null
  const stations: StationProgressSummary[] = hasRoutedStations
    ? [...routedStations, ...(legacyStation && legacyStation.totalItems > 0 ? [legacyStation] : [])]
    : []

  let pendingItems = legacyStation?.pendingItems ?? 0
  let preparingItems = legacyStation?.preparingItems ?? 0
  let readyItems = legacyStation?.readyItems ?? 0
  let servedItems = legacyStation?.servedItems ?? 0
  for (const station of routedStations) {
    pendingItems += station.pendingItems
    preparingItems += station.preparingItems
    readyItems += station.readyItems
    servedItems += station.servedItems
  }

  const submittedQuantity = pendingItems + preparingItems + readyItems + servedItems
  const outstandingSubmitted = pendingItems + preparingItems
  let status: OrderPreparationStatus
  let wholeOrderReady = false
  let partiallyReady = false
  if (order.status === 'cancelled') {
    status = 'cancelled'
  } else if (submittedQuantity === 0 && batches.length > 0 && unsentQuantity === 0) {
    status = hasNonCancelledDeparted ? 'departed' : 'cancelled'
  } else if (submittedQuantity === 0) {
    status = 'unsent'
  } else if (outstandingSubmitted === 0 && readyItems === 0 && servedItems > 0) {
    if (unsentQuantity === 0) {
      status = 'served'
    } else {
      status = 'preparing'
      partiallyReady = true
    }
  } else if (outstandingSubmitted === 0 && readyItems > 0) {
    if (unsentQuantity === 0) {
      status = 'ready'
      wholeOrderReady = true
    } else {
      status = 'preparing'
      partiallyReady = true
    }
  } else {
    partiallyReady = readyItems > 0 || servedItems > 0
    status = preparingItems > 0 || readyItems > 0 || servedItems > 0 ? 'preparing' : 'pending'
  }

  return {
    status,
    wholeOrderReady,
    partiallyReady,
    unsentQuantity,
    unsentLineCount,
    submittedQuantity,
    pendingItems,
    preparingItems,
    readyItems,
    servedItems,
    hasRoutedStations,
    stations,
  }
}
