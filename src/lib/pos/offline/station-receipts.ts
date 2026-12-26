// Pure local/offline station receipt and routing evidence rules.
// This module is imported by client and server code: no database, server,
// Node-only or kitchen configuration imports are allowed here.
export const OFFLINE_KITCHEN_ROUTING_VERSION = 1 as const
export const OFFLINE_STATION_EVIDENCE_VERSION = 1 as const

export type OfflineKitchenStation = { id: string; name: string; nameAr: string; isGeneral: boolean }
export type OfflineKitchenRouteSource = 'item' | 'category' | 'general'
export type OfflineKitchenRoute = { itemId: string; stationId: string; source: OfflineKitchenRouteSource; fallback: boolean }
export type OfflineKitchenRoutingSnapshot = {
  version: typeof OFFLINE_KITCHEN_ROUTING_VERSION
  branchId: string
  enabled: boolean
  revision: number
  generalStationId: string | null
  stations: OfflineKitchenStation[]
  routes: OfflineKitchenRoute[]
}
export type Handoff = 'handed' | 'not_handed' | 'uncertain'
export type HandoffState = Handoff | 'unspecified'
export type PersistedHandoffState = HandoffState | 'resolved'
export type History = { revision: number; disposition: HandoffState; reportedAt: string }
export type StationPrintStatus = 'unclaimed' | 'reserved' | 'claimed'
export type LocalStationPrintEvidence = { status: StationPrintStatus; updatedAt?: string }
export type LocalStationItem = {
  restaurantOrderItemId: string
  itemName: string
  quantity: number
  notes?: string | null
  modifiers: { id: string; name?: string }[]
}
export type LocalStationPortion = {
  stationId: string
  stationName: string
  stationNameAr: string
  isGeneral: boolean
  routingSourceVersion: typeof OFFLINE_STATION_EVIDENCE_VERSION
  routingRevision: number
  items: LocalStationItem[]
  history: History[]
  print: LocalStationPrintEvidence
}
export type FrozenStationPortion = {
  stationId: string
  stationName: string
  stationNameAr: string
  isGeneral: boolean
  routingSourceVersion: typeof OFFLINE_STATION_EVIDENCE_VERSION
  routingRevision: number
  itemIds: string[]
  frozenRevision: number
  disposition: HandoffState
  history: History[]
  historyDigest: string
  print: LocalStationPrintEvidence
}
export type StationBatchLike = {
  batchId: string
  clientOrderId: string
  orderType: string
  submittedAt: string
  tableName?: string
  serverName?: string
  routingVersion?: typeof OFFLINE_STATION_EVIDENCE_VERSION
  routingRevision?: number
  items: LocalStationItem[]
  history: History[]
  portions?: LocalStationPortion[]
}

const UUID_PATTERN = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/i

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function hasExactKeys(row: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(row)
  return actual.length === keys.length && keys.every(key => Object.hasOwn(row, key))
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value)
}

function isHandoffState(value: unknown): value is HandoffState {
  return value === 'unspecified' || value === 'handed' || value === 'not_handed' || value === 'uncertain'
}

function isRouteSource(value: unknown): value is OfflineKitchenRouteSource {
  return value === 'item' || value === 'category' || value === 'general'
}

function isTimestamp(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
}

function nonBlank(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

export function canonicalValue(input: unknown): string {
  if (Array.isArray(input)) return '[' + input.map(canonicalValue).join(',') + ']'
  if (input && typeof input === 'object') {
    const row = input as Record<string, unknown>
    return '{' + Object.keys(row).sort().filter(k => row[k] !== undefined)
      .map(k => JSON.stringify(k) + ':' + canonicalValue(row[k])).join(',') + '}'
  }
  if (input === undefined || typeof input === 'number' && !Number.isSafeInteger(input)) throw Error('Invalid immutable field')
  return JSON.stringify(input)
}

export async function sha256Hex(text: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
  return Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('')
}

export async function hashCanonical(data: unknown): Promise<string> {
  return sha256Hex(canonicalValue(data))
}

export function buildDisabledOfflineKitchenRouting(branchId: string, revision: number): OfflineKitchenRoutingSnapshot {
  return {
    version: OFFLINE_KITCHEN_ROUTING_VERSION,
    branchId,
    enabled: false,
    revision,
    generalStationId: null,
    stations: [],
    routes: [],
  }
}

export function buildOfflineKitchenRouting(input: {
  branchId: string
  enabled: boolean
  revision: number
  stations: readonly { id: string; name: string; nameAr: string; isGeneral: boolean; isActive: boolean }[]
  routes: ReadonlyMap<string, { item: string | null; category: string | null }>
  itemIds: readonly string[]
}): OfflineKitchenRoutingSnapshot | null {
  if (!input.enabled) return buildDisabledOfflineKitchenRouting(input.branchId, input.revision)
  const stationById = new Map<string, (typeof input.stations)[number]>()
  for (const station of input.stations) {
    if (!station || typeof station.id !== 'string' || !station.id || stationById.has(station.id)) return null
    stationById.set(station.id, station)
  }
  const generals = input.stations.filter(station => station.isGeneral && station.isActive)
  if (generals.length !== 1) return null
  const general = generals[0]
  for (const entry of input.routes.values()) {
    if (!entry || typeof entry !== 'object') return null
    if (entry.item !== null && !stationById.has(entry.item)) return null
    if (entry.category !== null && !stationById.has(entry.category)) return null
  }
  const activeStations: OfflineKitchenStation[] = []
  for (const station of [...input.stations].sort((a, b) => compareText(a.id, b.id))) {
    if (!station.isActive) continue
    if (!nonBlank(station.name) || !nonBlank(station.nameAr)) return null
    activeStations.push({ id: station.id, name: station.name, nameAr: station.nameAr, isGeneral: station.isGeneral })
  }
  const routes: OfflineKitchenRoute[] = []
  for (const itemId of [...new Set(input.itemIds)].sort(compareText)) {
    const entry = input.routes.get(itemId)
    if (!entry) {
      routes.push({ itemId, stationId: general.id, source: 'general', fallback: true })
      continue
    }
    const itemStation = entry.item !== null ? stationById.get(entry.item) : undefined
    const categoryStation = entry.category !== null ? stationById.get(entry.category) : undefined
    if (itemStation?.isActive) {
      routes.push({ itemId, stationId: itemStation.id, source: 'item', fallback: false })
    } else if (categoryStation?.isActive) {
      routes.push({ itemId, stationId: categoryStation.id, source: 'category', fallback: false })
    } else {
      routes.push({ itemId, stationId: general.id, source: 'general', fallback: true })
    }
  }
  return {
    version: OFFLINE_KITCHEN_ROUTING_VERSION,
    branchId: input.branchId,
    enabled: true,
    revision: input.revision,
    generalStationId: general.id,
    stations: activeStations,
    routes,
  }
}

export function parseOfflineKitchenRouting(value: unknown): OfflineKitchenRoutingSnapshot | null {
  if (!isRecord(value)) return null
  if (!hasExactKeys(value, ['version', 'branchId', 'enabled', 'revision', 'generalStationId', 'stations', 'routes'])) return null
  if (value.version !== OFFLINE_KITCHEN_ROUTING_VERSION) return null
  const branchId = value.branchId, enabled = value.enabled, revision = value.revision
  if (!isUuid(branchId)) return null
  if (typeof enabled !== 'boolean') return null
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0) return null
  const rawStations = value.stations, rawRoutes = value.routes
  if (!Array.isArray(rawStations) || !Array.isArray(rawRoutes)) return null
  if (!enabled) {
    if (value.generalStationId !== null || rawStations.length !== 0 || rawRoutes.length !== 0) return null
    return buildDisabledOfflineKitchenRouting(branchId, revision)
  }
  const generalStationId = value.generalStationId
  if (!isUuid(generalStationId)) return null
  const lowerStationIds = new Set<string>()
  const exactStationIds = new Set<string>()
  const stations: OfflineKitchenStation[] = []
  let generalCount = 0
  let generalId: string | undefined
  for (const station of rawStations) {
    if (!isRecord(station) || !hasExactKeys(station, ['id', 'name', 'nameAr', 'isGeneral'])) return null
    const id = station.id, name = station.name, nameAr = station.nameAr, isGeneral = station.isGeneral
    if (!isUuid(id) || !nonBlank(name) || !nonBlank(nameAr) || typeof isGeneral !== 'boolean') return null
    const stationKey = id.toLowerCase()
    if (lowerStationIds.has(stationKey)) return null
    lowerStationIds.add(stationKey)
    exactStationIds.add(id)
    if (isGeneral) {
      generalCount += 1
      generalId = id
    }
    stations.push({ id, name, nameAr, isGeneral })
  }
  if (generalCount !== 1 || generalId !== generalStationId) return null
  const routeItemIds = new Set<string>()
  const routes: OfflineKitchenRoute[] = []
  for (const route of rawRoutes) {
    if (!isRecord(route) || !hasExactKeys(route, ['itemId', 'stationId', 'source', 'fallback'])) return null
    const itemId = route.itemId, stationId = route.stationId, source = route.source, fallback = route.fallback
    if (!isUuid(itemId) || !isUuid(stationId) || !isRouteSource(source) || typeof fallback !== 'boolean') return null
    if (!exactStationIds.has(stationId)) return null
    if (source === 'general' && (stationId !== generalStationId || !fallback)) return null
    if (source !== 'general' && fallback) return null
    const routeKey = itemId.toLowerCase()
    if (routeItemIds.has(routeKey)) return null
    routeItemIds.add(routeKey)
    routes.push({ itemId, stationId, source, fallback })
  }
  stations.sort((a, b) => compareText(a.id, b.id))
  routes.sort((a, b) => compareText(a.itemId, b.itemId))
  return {
    version: OFFLINE_KITCHEN_ROUTING_VERSION,
    branchId,
    enabled: true,
    revision,
    generalStationId,
    stations,
    routes,
  }
}

export function canTransitionReceipt(current: PersistedHandoffState, next: HandoffState): boolean {
  if (next === 'unspecified') return false
  if (current === 'unspecified') return next === 'handed' || next === 'not_handed' || next === 'uncertain'
  if (current === 'not_handed') return next === 'handed' || next === 'uncertain'
  if (current === 'uncertain') return next === 'handed'
  return false
}

export function validateReceiptHistory(history: readonly History[], submittedAt: string): boolean {
  if (!Array.isArray(history) || history.length < 1 || history.length > 500) return false
  if (!isTimestamp(submittedAt)) return false
  for (let i = 0; i < history.length; i += 1) {
    const entry = history[i] as unknown
    if (!isRecord(entry) || !hasExactKeys(entry, ['revision', 'disposition', 'reportedAt'])) return false
    const revision = entry.revision, disposition = entry.disposition, reportedAt = entry.reportedAt
    if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1) return false
    if (!isHandoffState(disposition) || !isTimestamp(reportedAt)) return false
    if (i === 0) {
      if (revision !== 1 || disposition !== 'unspecified' || reportedAt !== submittedAt) return false
      continue
    }
    const previous = history[i - 1]
    if (revision !== i + 1 || !canTransitionReceipt(previous.disposition, disposition)) return false
  }
  return true
}

export function partitionBatchForRouting(
  batchBase: Omit<StationBatchLike, 'history' | 'portions' | 'routingVersion' | 'routingRevision'>,
  billItems: readonly { id: string; itemId: string }[],
  routing: OfflineKitchenRoutingSnapshot,
): { routingVersion: typeof OFFLINE_KITCHEN_ROUTING_VERSION; routingRevision: number; portions: LocalStationPortion[] } {
  const parsed = parseOfflineKitchenRouting(routing)
  if (!parsed || !parsed.enabled) throw Error('KITCHEN_ROUTING_INVALID')
  const itemIdByOrderItemId = new Map(billItems.map(item => [item.id, item.itemId]))
  const routeByItemId = new Map(parsed.routes.map(route => [route.itemId, route]))
  const stationById = new Map(parsed.stations.map(station => [station.id, station]))
  const grouped = new Map<string, LocalStationItem[]>()
  for (const line of batchBase.items) {
    const itemId = itemIdByOrderItemId.get(line.restaurantOrderItemId)
    if (itemId === undefined) throw Error('KITCHEN_ROUTING_INVALID')
    const route = routeByItemId.get(itemId)
    if (!route) throw Error('KITCHEN_ROUTING_INVALID')
    const station = stationById.get(route.stationId)
    if (!station) throw Error('KITCHEN_ROUTING_INVALID')
    const copy: LocalStationItem = {
      restaurantOrderItemId: line.restaurantOrderItemId,
      itemName: line.itemName,
      quantity: line.quantity,
      notes: line.notes ?? null,
      modifiers: line.modifiers.map(({ id, name }) => ({ id, name })),
    }
    const existing = grouped.get(station.id)
    if (existing) existing.push(copy)
    else grouped.set(station.id, [copy])
  }
  const portions: LocalStationPortion[] = [...grouped.entries()]
    .sort(([left], [right]) => compareText(left, right))
    .map(([stationId, items]) => {
      const station = stationById.get(stationId)!
      return {
        stationId,
        stationName: station.name,
        stationNameAr: station.nameAr,
        isGeneral: station.isGeneral,
        routingSourceVersion: OFFLINE_STATION_EVIDENCE_VERSION,
        routingRevision: parsed.revision,
        items,
        history: [{ revision: 1, disposition: 'unspecified', reportedAt: batchBase.submittedAt }],
        print: { status: 'unclaimed' },
      }
    })
  return {
    routingVersion: OFFLINE_KITCHEN_ROUTING_VERSION,
    routingRevision: parsed.revision,
    portions,
  }
}

function validPrintEvidence(value: unknown): value is LocalStationPrintEvidence {
  if (!isRecord(value)) return false
  if (Object.keys(value).some(key => key !== 'status' && key !== 'updatedAt')) return false
  if (value.status !== 'unclaimed' && value.status !== 'reserved' && value.status !== 'claimed') return false
  if (value.updatedAt !== undefined && !isTimestamp(value.updatedAt)) return false
  return true
}

function normalizeModifiers(value: unknown): string | null {
  if (!Array.isArray(value)) return null
  const normalized: { id: string; name: string | null }[] = []
  for (const modifier of value) {
    if (!isRecord(modifier)) return null
    const id = modifier.id, name = modifier.name
    if (typeof id !== 'string' || id.length === 0) return null
    if (name !== undefined && name !== null && typeof name !== 'string') return null
    normalized.push({ id, name: typeof name === 'string' ? name : null })
  }
  normalized.sort((left, right) => {
    const byId = compareText(left.id, right.id)
    if (byId !== 0) return byId
    return compareText(left.name ?? '', right.name ?? '')
  })
  return canonicalValue(normalized)
}

function normalizeItem(value: unknown): { id: string; name: string; quantity: number; notes: string | null; modifiers: string } | null {
  if (!isRecord(value)) return null
  const id = value.restaurantOrderItemId, name = value.itemName, quantity = value.quantity, notes = value.notes
  if (typeof id !== 'string' || id.length === 0) return null
  if (typeof name !== 'string') return null
  if (typeof quantity !== 'number' || !Number.isSafeInteger(quantity) || quantity <= 0) return null
  if (notes !== undefined && notes !== null && typeof notes !== 'string') return null
  const modifiers = normalizeModifiers(value.modifiers)
  if (modifiers === null) return null
  return {
    id,
    name,
    quantity,
    notes: typeof notes === 'string' ? notes : null,
    modifiers,
  }
}

export function validateStationPartition(
  batch: StationBatchLike,
  routing?: OfflineKitchenRoutingSnapshot | null,
  itemIdByOrderItemId?: ReadonlyMap<string, string>,
): { ok: true } | { ok: false; reason: string } {
  try {
    if (!isRecord(batch)) return { ok: false, reason: 'BATCH_INVALID' }
    const row = batch as unknown as Record<string, unknown>
    if (row.routingVersion !== OFFLINE_STATION_EVIDENCE_VERSION) return { ok: false, reason: 'ROUTING_VERSION_INVALID' }
    const routingRevision = row.routingRevision
    if (typeof routingRevision !== 'number' || !Number.isSafeInteger(routingRevision) || routingRevision < 0) {
      return { ok: false, reason: 'ROUTING_REVISION_INVALID' }
    }
    const portions = row.portions
    const items = row.items
    const submittedAt = row.submittedAt
    if (!Array.isArray(portions) || portions.length === 0) return { ok: false, reason: 'PORTIONS_INVALID' }
    if (!Array.isArray(items) || items.length === 0) return { ok: false, reason: 'ITEMS_INVALID' }
    if (typeof submittedAt !== 'string') return { ok: false, reason: 'HISTORY_INVALID' }
    if (!Array.isArray(row.history) || row.history.length !== 1 ||
        !validateReceiptHistory(row.history as History[], submittedAt)) {
      return { ok: false, reason: 'HISTORY_INVALID' }
    }
    const baseItems = new Map<string, ReturnType<typeof normalizeItem>>()
    for (const item of items) {
      const normalized = normalizeItem(item)
      if (!normalized) return { ok: false, reason: 'ITEMS_INVALID' }
      if (baseItems.has(normalized.id)) return { ok: false, reason: 'ITEMS_INVALID' }
      baseItems.set(normalized.id, normalized)
    }
    const stationIds = new Set<string>()
    const seenItems = new Set<string>()
    for (const portion of portions) {
      if (!isRecord(portion)) return { ok: false, reason: 'PORTION_INVALID' }
      const stationId = portion.stationId
      if (!isUuid(stationId)) return { ok: false, reason: 'STATION_INVALID' }
      const stationKey = stationId.toLowerCase()
      if (stationIds.has(stationKey)) return { ok: false, reason: 'STATION_DUPLICATE' }
      stationIds.add(stationKey)
      if (!nonBlank(portion.stationName) || !nonBlank(portion.stationNameAr)) return { ok: false, reason: 'STATION_LABEL_INVALID' }
      if (typeof portion.isGeneral !== 'boolean') return { ok: false, reason: 'STATION_INVALID' }
      if (portion.routingSourceVersion !== OFFLINE_STATION_EVIDENCE_VERSION) return { ok: false, reason: 'ROUTING_VERSION_INVALID' }
      if (portion.routingRevision !== routingRevision) return { ok: false, reason: 'ROUTING_REVISION_INVALID' }
      if (!validPrintEvidence(portion.print)) return { ok: false, reason: 'PRINT_INVALID' }
      if (!validateReceiptHistory(portion.history as History[], submittedAt)) {
        return { ok: false, reason: 'HISTORY_INVALID' }
      }
      const portionItems = portion.items
      if (!Array.isArray(portionItems) || portionItems.length === 0) return { ok: false, reason: 'ITEMS_INVALID' }
      for (const item of portionItems) {
        const normalized = normalizeItem(item)
        if (!normalized) return { ok: false, reason: 'ITEMS_INVALID' }
        if (seenItems.has(normalized.id)) return { ok: false, reason: 'ITEM_DUPLICATE' }
        const original = baseItems.get(normalized.id)
        if (!original) return { ok: false, reason: 'ITEM_UNKNOWN' }
        if (original.name !== normalized.name || original.quantity !== normalized.quantity ||
            original.notes !== normalized.notes || original.modifiers !== normalized.modifiers) {
          return { ok: false, reason: 'ITEM_MISMATCH' }
        }
        seenItems.add(normalized.id)
      }
    }
    if (seenItems.size !== baseItems.size) return { ok: false, reason: 'ITEM_MISSING' }
    if (routing != null) {
      const parsed = parseOfflineKitchenRouting(routing)
      if (!parsed || !parsed.enabled) return { ok: false, reason: 'ROUTING_INVALID' }
      if (parsed.revision !== routingRevision) return { ok: false, reason: 'ROUTING_REVISION_INVALID' }
      const routingStations = new Map(parsed.stations.map(station => [station.id, station]))
      const routeByItem = new Map(parsed.routes.map(route => [route.itemId, route]))
      for (const portion of portions as LocalStationPortion[]) {
        const station = routingStations.get(portion.stationId)
        if (!station) return { ok: false, reason: 'ROUTING_STATION_INVALID' }
        if (station.name !== portion.stationName || station.nameAr !== portion.stationNameAr ||
            station.isGeneral !== portion.isGeneral) {
          return { ok: false, reason: 'ROUTING_STATION_MISMATCH' }
        }
        if (itemIdByOrderItemId) {
          for (const item of portion.items) {
            const itemId = itemIdByOrderItemId.get(item.restaurantOrderItemId)
            if (itemId === undefined) return { ok: false, reason: 'ROUTING_ITEM_MISSING' }
            const route = routeByItem.get(itemId)
            if (!route || route.stationId !== portion.stationId) return { ok: false, reason: 'ROUTING_MISMATCH' }
          }
        }
      }
    }
    return { ok: true }
  } catch {
    return { ok: false, reason: 'INVALID_PARTITION' }
  }
}

export function transitionStationReceipt<T extends StationBatchLike>(
  batch: T,
  stationId: string,
  nextState: Handoff,
  options?: { expectedRevision?: number; reportedAt?: string },
): T {
  const portions = batch.portions
  if (!Array.isArray(portions)) throw Error('Invalid receipt transition')
  const index = portions.findIndex(portion => portion.stationId === stationId)
  if (index < 0) throw Error('Invalid receipt transition')
  const portion = portions[index]
  const last = portion.history.at(-1)
  if (!last) throw Error('Invalid receipt transition')
  if (options?.expectedRevision !== undefined && last.revision !== options.expectedRevision) throw Error('Delivery changed')
  if (!canTransitionReceipt(last.disposition, nextState)) throw Error('Invalid receipt transition')
  const reportedAt = options?.reportedAt ?? new Date().toISOString()
  const updated: LocalStationPortion = {
    ...portion,
    history: [...portion.history, { revision: last.revision + 1, disposition: nextState, reportedAt }],
  }
  const nextPortions = portions.map((entry, position) => position === index ? updated : entry)
  const history = batch.history.length ? [batch.history[0]] : []
  return { ...batch, history, portions: nextPortions } as T
}

export function canPresentStation(batch: StationBatchLike, stationId: string, inFlight: boolean): boolean {
  if (inFlight) return false
  const portion = batch.portions?.find(entry => entry.stationId === stationId)
  return !!portion && portion.print.status === 'unclaimed' && portion.history.at(-1)?.disposition === 'unspecified'
}

export function reserveStationPrint<T extends StationBatchLike>(batch: T, stationId: string, reportedAt?: string): T {
  if (!canPresentStation(batch, stationId, false)) throw Error('Station print already claimed')
  const timestamp = reportedAt ?? new Date().toISOString()
  const next = transitionStationReceipt(batch, stationId, 'uncertain', { reportedAt: timestamp })
  const portions = next.portions!.map(portion => portion.stationId === stationId
    ? { ...portion, print: { status: 'reserved' as const, updatedAt: timestamp } }
    : portion)
  return { ...next, portions } as T
}

export function deriveBatchAggregateDisposition(portions: readonly { history: readonly History[] }[]): HandoffState {
  if (!portions.length) return 'unspecified'
  const states = portions.map(portion => portion.history.at(-1)?.disposition ?? 'unspecified')
  if (states.every(state => state === 'handed')) return 'handed'
  if (states.every(state => state === 'not_handed')) return 'not_handed'
  if (states.every(state => state === 'unspecified')) return 'unspecified'
  return 'uncertain'
}

export function immutableBatchEnvelope(batch: StationBatchLike) {
  return {
    batchId: batch.batchId,
    clientOrderId: batch.clientOrderId,
    orderType: batch.orderType,
    submittedAt: batch.submittedAt,
    tableName: batch.tableName,
    serverName: batch.serverName,
    routingVersion: batch.routingVersion,
    routingRevision: batch.routingRevision,
    history: batch.history,
    items: batch.items,
    portions: [...(batch.portions ?? [])]
      .sort((a, b) => compareText(a.stationId, b.stationId))
      .map(portion => ({
        stationId: portion.stationId,
        stationName: portion.stationName,
        stationNameAr: portion.stationNameAr,
        isGeneral: portion.isGeneral,
        routingSourceVersion: portion.routingSourceVersion,
        routingRevision: portion.routingRevision,
        items: portion.items,
      })),
  }
}

export async function computeStationFreezeDigests(batch: StationBatchLike): Promise<{
  historyDigest: string
  evidenceDigest: string
  frozenRevision: number
  disposition: HandoffState
  portions: FrozenStationPortion[]
}> {
  const validation = validateStationPartition(batch)
  if (!validation.ok) throw Error('Invalid station partition')
  const portions = batch.portions!
  const original = immutableBatchEnvelope(batch)
  const frozenPortions: FrozenStationPortion[] = []
  for (const portion of [...portions].sort((left, right) => compareText(left.stationId, right.stationId))) {
    const last = portion.history.at(-1)!
    frozenPortions.push({
      stationId: portion.stationId,
      stationName: portion.stationName,
      stationNameAr: portion.stationNameAr,
      isGeneral: portion.isGeneral,
      routingSourceVersion: portion.routingSourceVersion,
      routingRevision: portion.routingRevision,
      itemIds: portion.items.map(item => item.restaurantOrderItemId),
      frozenRevision: last.revision,
      disposition: last.disposition,
      history: portion.history.map(entry => ({ ...entry })),
      historyDigest: await hashCanonical(portion.history),
      print: { ...portion.print },
    })
  }
  const historyDigest = await hashCanonical(frozenPortions.map(portion => ({
    stationId: portion.stationId,
    historyDigest: portion.historyDigest,
    print: portion.print,
  })))
  const evidenceDigest = await hashCanonical({ original, historyDigest })
  return {
    historyDigest,
    evidenceDigest,
    frozenRevision: Math.max(...frozenPortions.map(portion => portion.frozenRevision)),
    disposition: deriveBatchAggregateDisposition(portions),
    portions: frozenPortions,
  }
}

export async function verifyStationFreezeDigest(
  batch: StationBatchLike,
  frozen: {
    routingVersion?: number
    routingRevision?: number
    frozenRevision: number
    disposition: HandoffState
    history?: History[]
    historyDigest: string
    evidenceDigest: string
    portions?: FrozenStationPortion[]
  },
): Promise<boolean> {
  try {
    if (!frozen || typeof frozen !== 'object') return false
    if (frozen.routingVersion !== OFFLINE_STATION_EVIDENCE_VERSION || frozen.routingVersion !== batch.routingVersion) return false
    if (frozen.routingRevision !== batch.routingRevision) return false
    if (!Array.isArray(frozen.history) || canonicalValue(frozen.history) !== canonicalValue(batch.history)) return false
    if (!frozen.portions) return false
    const computed = await computeStationFreezeDigests(batch)
    return canonicalValue(frozen.frozenRevision) === canonicalValue(computed.frozenRevision) &&
      canonicalValue(frozen.disposition) === canonicalValue(computed.disposition) &&
      canonicalValue(frozen.historyDigest) === canonicalValue(computed.historyDigest) &&
      canonicalValue(frozen.evidenceDigest) === canonicalValue(computed.evidenceDigest) &&
      canonicalValue(frozen.portions) === canonicalValue(computed.portions)
  } catch {
    return false
  }
}
