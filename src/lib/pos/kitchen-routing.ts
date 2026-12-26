import { and, asc, eq, inArray, or } from 'drizzle-orm'
import type { TenantDb } from '@/lib/db/tenant-context'
import { categories, items, kitchenOrders, kitchenStationAssignments, kitchenStations } from '@/lib/db/schema'

type LegacyHeader = Pick<typeof kitchenOrders.$inferSelect,
  'id' | 'routingVersion' | 'printedAt' | 'offlineDeliveryRequired' | 'offlineHandoff' |
  'offlineHandoffRevision' | 'offlineHandoffAt' | 'offlineSubmittedAt'>

// The original header remains the single claim and receipt record, even after re-enabling.
export function legacyGeneral<T>(header: LegacyHeader, stationId: string, active: boolean, items: T[],
  label?: { name?: string | null; nameAr?: string | null }) {
  if (header.routingVersion !== 0 || (!active && !header.offlineDeliveryRequired)) return []
  return [{
    stationId, batchId: header.id, printId: header.id, claimed: header.printedAt !== null,
    automatic: false, active, items, deliveryRequired: header.offlineDeliveryRequired,
    stationName: label?.name?.trim() || 'General', stationNameAr: label?.nameAr?.trim() || 'عام',
    handoff: header.offlineHandoff, revision: header.offlineHandoffRevision,
    reportedAt: header.offlineHandoffAt, submittedAt: header.offlineSubmittedAt,
  }]
}

export type RoutableLine = { id: string; itemId: string | null }

export type KitchenRouteEntry = { item: string | null; category: string | null }

export type RoutableStation = {
  id: string
  name: string
  nameAr: string
  isGeneral: boolean
  isActive: boolean
}

export type DestinationGroup<T extends RoutableLine, S extends RoutableStation = RoutableStation> = {
  station: S
  lines: T[]
  fallbackIds: string[]
}

export class KitchenRoutingError extends Error {}

function failRouting(reason: string): never {
  throw new KitchenRoutingError(`KITCHEN_ROUTING_FAILED: ${reason}`)
}

function routeLine<T extends RoutableLine, S extends RoutableStation>(
  line: T,
  routes: ReadonlyMap<string, KitchenRouteEntry>,
  stationById: ReadonlyMap<string, S>,
  general: S,
): { station: S; fallback: boolean } {
  const entry = line.itemId === null ? undefined : routes.get(line.itemId)
  if (!entry) return { station: general, fallback: true }

  const itemStation = entry.item !== null ? stationById.get(entry.item) : undefined
  const categoryStation = entry.category !== null ? stationById.get(entry.category) : undefined
  // Both supplied references are checked before resolution: an assignment that
  // names a station outside the loaded branch set is malformed configuration,
  // not a missing assignment, even when the other reference would have won.
  if (entry.item !== null && !itemStation) {
    failRouting(`item override ${entry.item} of item ${line.itemId} is not a loaded branch station`)
  }
  if (entry.category !== null && !categoryStation) {
    failRouting(`category destination ${entry.category} of item ${line.itemId} is not a loaded branch station`)
  }

  if (itemStation?.isActive) return { station: itemStation, fallback: false }
  if (categoryStation?.isActive) return { station: categoryStation, fallback: false }
  return { station: general, fallback: true }
}

/**
 * Resolves each eligible line's destination once and groups the accepted lines
 * per station, in first-resolution order, preserving line identity, order,
 * modifiers, notes and quantities. Pure and set-based: the send route loads
 * the branch stations and per-item assignments up front, so this decision is
 * a synchronous map walk with no I/O, no pricing and no partial success — a
 * configuration problem refuses the whole decision atomically with
 * KITCHEN_ROUTING_FAILED before any group is returned.
 *
 * Precedence per line: the active item override, then the active direct
 * category, then the single active General station. A known-but-inactive
 * reference is an unusable assignment and falls through; reaching General
 * without an explicit assignment records the line id in `fallbackIds`, while
 * an explicit assignment to General is intentional and stays warning-free.
 * An empty selection makes no routing decision and skips the General guard.
 *
 * @param lines    eligible order lines whose `itemId` keys `routes`
 * @param routes   per-item assignment entries (item override and direct category)
 * @param stations the loaded branch station records
 * @returns one group per used station with its snapshot, accepted lines and fallback warnings
 */
export function groupDestinations<T extends RoutableLine, S extends RoutableStation>(
  lines: readonly T[],
  routes: ReadonlyMap<string, KitchenRouteEntry>,
  stations: readonly S[],
): DestinationGroup<T, S>[] {
  if (lines.length === 0) return []

  const stationById = new Map<string, S>()
  let general: S | undefined
  let activeGenerals = 0
  for (const station of stations) {
    stationById.set(station.id, station)
    if (station.isGeneral && station.isActive) {
      general = station
      activeGenerals += 1
    }
  }
  if (activeGenerals !== 1 || !general) {
    failRouting(`routing requires exactly one active General station, found ${activeGenerals}`)
  }

  const groups = new Map<string, DestinationGroup<T, S>>()
  const groupFor = (station: S): DestinationGroup<T, S> => {
    const existing = groups.get(station.id)
    if (existing) return existing
    const created: DestinationGroup<T, S> = { station, lines: [], fallbackIds: [] }
    groups.set(station.id, created)
    return created
  }

  for (const line of lines) {
    const routed = routeLine(line, routes, stationById, general)
    const group = groupFor(routed.station)
    group.lines.push(line)
    if (routed.fallback) group.fallbackIds.push(line.id)
  }
  return [...groups.values()]
}

/**
 * Loads the branch station records and the per-item assignment entries the
 * resolver needs, in bounded set queries scoped to the tenant and the branch.
 * The caller holds the branch routing advisory lock, so this snapshot stays
 * the authoritative configuration for the whole transaction. Every supplied
 * non-null item id and the direct category of each returned item must be
 * visible in the tenant scope — an invisible reference is an incomplete
 * routing decision raised as `KitchenRoutingError` for the caller's stable
 * 409 contract, while a visible item without an assignment is the ordinary
 * General fallback. An assignment naming a station outside the loaded branch
 * set is refused by `groupDestinations`.
 */
export async function loadRoutingContext(db: TenantDb, tenantId: string, branchId: string,
  itemIds: readonly (string | null)[]) {
  const stations = await db.select({
    id: kitchenStations.id, name: kitchenStations.name, nameAr: kitchenStations.nameAr,
    isGeneral: kitchenStations.isGeneral, isActive: kitchenStations.isActive,
  }).from(kitchenStations)
    .where(and(eq(kitchenStations.tenantId, tenantId), eq(kitchenStations.branchId, branchId)))
    .orderBy(asc(kitchenStations.id))
  const wanted = [...new Set(itemIds.filter((id): id is string => id !== null))]
  // No eligible line names an item, so no assignment can be relevant and the
  // routes stay empty: every true-null line falls through to General.
  if (!wanted.length) return { stations, routes: new Map<string, KitchenRouteEntry>() }
  const itemRows = await db.select({ id: items.id, categoryId: items.categoryId })
    .from(items).where(and(eq(items.tenantId, tenantId), inArray(items.id, wanted)))
  // An eligible line whose item row is invisible to the tenant scope names an
  // inaccessible reference — an incomplete routing decision, refused before
  // any destination is chosen. A visible item with no assignment is the
  // ordinary General fallback and stays warning-free only when explicit.
  const knownItems = new Set(itemRows.map(row => row.id))
  const inaccessibleItems = wanted.filter(id => !knownItems.has(id))
  if (inaccessibleItems.length) {
    throw new KitchenRoutingError(
      `items ${inaccessibleItems.join(', ')} are not visible in the tenant scope`)
  }
  // The direct categories of the accepted items must belong to the tenant as
  // well: the plain categoryId foreign key alone cannot prove tenancy.
  const categoryIds = [...new Set(itemRows.map(row => row.categoryId).filter((id): id is string => id !== null))]
  let activeCategories = new Set<string>()
  if (categoryIds.length) {
    const categoryRows = await db.select({ id: categories.id, isActive: categories.isActive }).from(categories)
      .where(and(eq(categories.tenantId, tenantId), inArray(categories.id, categoryIds)))
    const knownCategories = new Set(categoryRows.map(row => row.id))
    const inaccessibleCategories = categoryIds.filter(id => !knownCategories.has(id))
    if (inaccessibleCategories.length) {
      throw new KitchenRoutingError(
        `categories ${inaccessibleCategories.join(', ')} are not visible in the tenant scope`)
    }
    // An inactive category is an unusable assignment, just as an inactive
    // station is: the line falls through to General and records a warning,
    // matching the settings preview that hides the inactive category.
    activeCategories = new Set(categoryRows.filter(row => row.isActive).map(row => row.id))
  }
  const assignments = await db.select({
    item: kitchenStationAssignments.itemId, category: kitchenStationAssignments.categoryId,
    stationId: kitchenStationAssignments.stationId,
  }).from(kitchenStationAssignments)
    .where(and(eq(kitchenStationAssignments.tenantId, tenantId), eq(kitchenStationAssignments.branchId, branchId),
      or(inArray(kitchenStationAssignments.itemId, wanted),
        categoryIds.length ? inArray(kitchenStationAssignments.categoryId, categoryIds) : undefined)))
  const itemStations = new Map(assignments.filter(row => row.item).map(row => [row.item!, row.stationId]))
  const categoryStations = new Map(assignments.filter(row => row.category).map(row => [row.category!, row.stationId]))
  const routes = new Map<string, KitchenRouteEntry>()
  for (const row of itemRows) {
    routes.set(row.id, {
      item: itemStations.get(row.id) ?? null,
      category: row.categoryId && activeCategories.has(row.categoryId)
        ? categoryStations.get(row.categoryId) ?? null : null,
    })
  }
  return { stations, routes }
}
