import { and, asc, count, eq, inArray, isNotNull, isNull, ne, or, sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { branchFilter, scopeOf, type BranchScope } from '@/lib/branches/scope'
import {
  branches, categories, items, kitchenOrders, kitchenStations as stations, kitchenStationAssignments as links,
  kitchenStationPortions as portions, kitchenOrderItems as allocations, restaurantOrderItemVoids as notices,
  restaurantOrders,
} from '@/lib/db/schema'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import { AbortWrite } from '@/lib/idempotency'
import { branchOutputs } from '@/lib/print/branch-outputs'
import { logActivityTx } from '@/lib/utils/activity-log'
import { lockReferences, type TenantReference } from '@/lib/validation/tenant-references'
import type { StationChanges } from '@/lib/validation/schemas/kitchen-stations'
import { refuse } from './restaurant-bill'

// Acquire the complete set before any order lock. Never upgrade a shared key.
// Configuration locks the target branches FOR NO KEY UPDATE in sorted branch-UUID
// order, BEFORE its exclusive routing advisory locks, serializing against slot 2b
// fallback locks (FOR SHARE / FOR UPDATE) while staying compatible with
// `confirmDraft`'s INSERT INTO restaurant_orders FK FOR KEY SHARE lock on
// `branches(tenant_id, id)`. This resolves the `confirmDraft` ↔ station-config
// lock cycle.
export async function lockKitchenRouting(db: TenantDb, tenantId: string, scope: BranchScope,
  branchIds: readonly string[], mode: 'shared' | 'exclusive') {
  const sorted = [...new Set(branchIds.map(value => value.toLowerCase()))].sort()
  const result = new Map<string, { enabled: boolean; revision: number }>()
  if (sorted.length === 0) return result
  if (mode === 'exclusive') {
    const lockedBranches = await db.select({ id: branches.id }).from(branches)
      .where(and(eq(branches.tenantId, tenantId), inArray(branches.id, sorted), branchFilter(scope, branches.id)))
      .orderBy(asc(branches.id)).for('no key update')
    if (lockedBranches.length !== sorted.length) {
      refuse('Kitchen station not found', 404, 'KITCHEN_STATION_NOT_FOUND')
    }
  }
  for (const id of sorted) {
    const key = sql`hashtextextended('kitchen-routing:' || ${tenantId}::uuid::text || ':' || ${id}::uuid::text, 0)`
    await db.execute(mode === 'exclusive'
      ? sql`select pg_advisory_xact_lock(${key})`
      : sql`select pg_advisory_xact_lock_shared(${key})`)
    const [branch] = await db.select({
      enabled: branches.kitchenStationsEnabled, revision: branches.kitchenStationRevision,
    }).from(branches).where(and(eq(branches.tenantId, tenantId), eq(branches.id, id), branchFilter(scope, branches.id)))
    if (!branch) refuse('Kitchen station not found', 404, 'KITCHEN_STATION_NOT_FOUND')
    result.set(id, branch)
  }
  return result
}

type State = { tenantId: string; branchId: string; enabled: boolean; revision: number }
const labels = { id: stations.id, name: stations.name, nameAr: stations.nameAr }
const stationScope = ({ tenantId, branchId }: State) =>
  and(eq(stations.tenantId, tenantId), eq(stations.branchId, branchId))
const linkScope = ({ tenantId, branchId }: State) =>
  and(eq(links.tenantId, tenantId), eq(links.branchId, branchId))

export async function discoverStations(db: TenantDb, state: State) {
  const active = await db.select(labels).from(stations)
    .where(and(stationScope(state), eq(stations.isActive, true))).orderBy(stations.name, stations.id)
  return { enabled: state.enabled, revision: state.revision, stations: active }
}

export type StationBlockingSummary = {
  stationId: string
  name: string
  nameAr: string
  active: number
  notices: number
  deliveries: number
}

async function impact(db: TenantDb, { tenantId, branchId }: State) {
  const scope = and(eq(portions.tenantId, tenantId), eq(portions.branchId, branchId))
  const work = await db.select({
    id: portions.stationId,
    active: sql<number>`count(*) filter (where ${portions.leftScreenAt} is null and ${restaurantOrders.status} <> 'cancelled')::int`,
    deliveries: sql<number>`count(*) filter (where ${portions.deliveryRequired})::int`,
  }).from(portions)
    .innerJoin(restaurantOrders, and(eq(restaurantOrders.tenantId, tenantId),
      eq(restaurantOrders.branchId, branchId), eq(restaurantOrders.id, portions.restaurantOrderId)))
    .where(and(scope, or(
      and(isNull(portions.leftScreenAt), ne(restaurantOrders.status, 'cancelled')),
      eq(portions.deliveryRequired, true),
    )))
    .groupBy(portions.stationId)
  const outstanding = await db.select({ id: portions.stationId, total: count() }).from(notices)
    .innerJoin(allocations, and(eq(allocations.tenantId, tenantId), eq(allocations.id, notices.kitchenOrderItemId)))
    .innerJoin(portions, and(scope, eq(allocations.kitchenOrderId, portions.kitchenOrderId),
      eq(portions.id, allocations.stationPortionId)))
    .where(and(eq(notices.tenantId, tenantId), eq(notices.branchId, branchId), isNull(notices.acknowledgedAt)))
    .groupBy(portions.stationId)
  const [legacyRow] = await db.select({ total: count() }).from(kitchenOrders)
    .innerJoin(restaurantOrders, and(eq(restaurantOrders.tenantId, tenantId),
      eq(restaurantOrders.branchId, branchId), eq(restaurantOrders.id, kitchenOrders.restaurantOrderId)))
    .where(and(
      eq(kitchenOrders.tenantId, tenantId),
      eq(kitchenOrders.routingVersion, 0),
      isNull(kitchenOrders.leftScreenAt),
      ne(restaurantOrders.status, 'cancelled'),
      ne(kitchenOrders.status, 'served'),
      ne(kitchenOrders.status, 'cancelled'),
      or(isNull(kitchenOrders.offlineHandoff), eq(kitchenOrders.offlineHandoff, 'not_handed')),
      or(ne(restaurantOrders.status, 'completed'), isNotNull(kitchenOrders.batchNo),
        and(ne(restaurantOrders.orderType, 'dine_in'),
          sql`not exists (select 1 from kitchen_order_items legacy where legacy.tenant_id = ${tenantId} and legacy.kitchen_order_id = ${kitchenOrders.id} and legacy.submitted_quantity is null and legacy.legacy_baseline_quantity is null)`)),
    ))
  return {
    work: new Map(work.map(row => [row.id, row])),
    notices: new Map(outstanding.map(row => [row.id, row.total])),
    legacyActive: Number(legacyRow?.total ?? 0),
  }
}

async function snapshot(db: TenantDb, state: State, write = false) {
  const list = await db.select({ ...labels, isGeneral: stations.isGeneral, isActive: stations.isActive })
    .from(stations).where(stationScope(state)).orderBy(stations.id)
  const query = db.select({ item: links.itemId, category: links.categoryId, stationId: links.stationId })
    .from(links).where(linkScope(state)).orderBy(links.id)
  const rows = await (write ? query.for('update') : query)
  const totals = new Map<string, number>()
  const assignments = rows.map(({ item, category, stationId }) => {
    totals.set(stationId, (totals.get(stationId) ?? 0) + 1)
    if (item) return { kind: 'item', id: item, stationId }
    if (category) return { kind: 'category', id: category, stationId }
    throw Error('Missing assignment subject')
  })
  const busy = await impact(db, state)
  return {
    branchId: state.branchId, enabled: state.enabled, revision: state.revision, assignments,
    generalId: list.find(row => row.isGeneral)?.id ?? null,
    legacyActive: busy.legacyActive,
    stations: list.map(row => ({
      ...row, impact: totals.get(row.id) ?? 0, active: busy.work.get(row.id)?.active ?? 0,
      deliveries: busy.work.get(row.id)?.deliveries ?? 0, notices: busy.notices.get(row.id) ?? 0,
    })),
  }
}

type Snapshot = Awaited<ReturnType<typeof snapshot>>
const size = 20

async function catalogue(db: TenantDb, tenantId: string, config: Snapshot, page: number) {
  const products = await db.select({
    id: items.id, name: items.name, sku: items.sku, isActive: items.isActive, category: categories.id,
  }).from(items).leftJoin(categories, and(eq(categories.tenantId, tenantId),
    eq(categories.id, items.categoryId), eq(categories.isActive, true)))
    .where(eq(items.tenantId, tenantId)).orderBy(items.name, items.id).limit(size + 1).offset(page * size)
  const groups = await db.select({ id: categories.id, name: categories.name, isActive: categories.isActive })
    .from(categories).where(eq(categories.tenantId, tenantId))
    .orderBy(categories.name, categories.id).limit(size + 1).offset(page * size)
  const active = new Set(config.stations.filter(s => s.isActive).map(s => s.id))
  const assigned = new Map(config.assignments.map(a => [a.kind + a.id, a.stationId]))
  const valid = (id?: string) => id && active.has(id) ? id : null
  function preview(kind: 'category' | 'item', row: { id: string; name: string; isActive: boolean }, category?: string | null) {
    const stationId = assigned.get(kind + row.id)
    const target = valid(stationId) ?? (category ? valid(assigned.get('category' + category)) : null)
    return { kind, ...row, stationId: stationId ?? null, inactive: !!stationId && !valid(stationId),
      effectiveId: target ?? config.generalId, fallback: !target }
  }
  return {
    ...config, page, more: products.length > size || groups.length > size,
    catalogue: [
      ...groups.slice(0, size).map(row => preview('category', row)),
      ...products.slice(0, size).map(row => preview('item', {
        ...row, name: row.sku ? row.name + ' · ' + row.sku : row.name,
      }, row.category)),
    ],
  }
}

export async function stationConfig(db: TenantDb, state: State, page: number) {
  return catalogue(db, state.tenantId, await snapshot(db, state), page)
}

export type StationConfig = Awaited<ReturnType<typeof stationConfig>>

function invalid(): never {
  refuse('Invalid station change', 400, 'KITCHEN_STATION_ASSIGNMENT_INVALID')
}

function refuseBusy(revision: number, blocking: StationBlockingSummary[]): never {
  throw new AbortWrite(NextResponse.json({
    error: 'Outstanding kitchen work',
    code: 'KITCHEN_STATION_BUSY',
    revision,
    blocking,
  }, { status: 409 }))
}

function planChanges(before: Snapshot, changes: StationChanges) {
  if (changes.enabled === true) {
    refuse('Kitchen station activation is disabled pending settlement verification', 409, 'KITCHEN_STATION_ACTIVATION_DISABLED')
  }
  const enabled = changes.enabled ?? before.enabled
  const current = new Map(before.stations.map(row => [row.id, row]))
  const create = changes.stations.flatMap(change => change.op === 'create'
    ? [{ name: change.name, nameAr: change.nameAr, isGeneral: false }] : [])
  if (!before.generalId && (enabled || create.length)) {
    create.unshift({ name: 'General', nameAr: 'عام', isGeneral: true })
  }
  const busy = (s: Snapshot['stations'][number]) => s.active || s.notices || s.deliveries
  if (before.enabled && !enabled && before.stations.some(busy)) {
    refuseBusy(before.revision, before.stations.filter(busy).map(s => ({
      stationId: s.id, name: s.name, nameAr: s.nameAr,
      active: s.active, notices: s.notices, deliveries: s.deliveries,
    })))
  }
  const updates: Snapshot['stations'] = []
  const blockedDeactivations: StationBlockingSummary[] = []
  for (const change of changes.stations) {
    if (change.op === 'create') continue
    const row = current.get(change.id)
    if (!row) invalid()
    if (row.isGeneral && (change.op === 'remove' || change.op === 'deactivate')) {
      refuse('General is permanent', 409, 'KITCHEN_DEFAULT_STATION_REQUIRED')
    }
    if (change.op === 'remove') invalid()
    if (change.op === 'deactivate' && busy(row)) {
      blockedDeactivations.push({
        stationId: row.id, name: row.name, nameAr: row.nameAr,
        active: row.active, notices: row.notices, deliveries: row.deliveries,
      })
      continue
    }
    const next = change.op === 'rename' ? { ...row, name: change.name, nameAr: change.nameAr }
      : { ...row, isActive: change.op === 'activate' }
    current.set(row.id, next)
    updates.push(next)
  }
  if (blockedDeactivations.length) refuseBusy(before.revision, blockedDeactivations)
  const final = [...current.values(), ...create]
  for (const names of [final.map(s => s.name.toLowerCase()), final.map(s => s.nameAr.toLowerCase())]) {
    if (new Set(names).size !== names.length) refuse('Duplicate station', 409, 'KITCHEN_STATION_NAME_EXISTS')
  }
  for (const change of changes.assignments) {
    if (change.op === 'set' && !current.get(change.stationId)?.isActive) invalid()
  }
  return { enabled, create, updates }
}

export async function saveStationConfig(db: TenantDb, session: TenantSessionContext, userId: string,
  state: State, changes: StationChanges, page: number, recheck: () => Promise<void>) {
  const { tenantId, branchId, revision } = state
  if (revision !== changes.expectedRevision) {
    throw new AbortWrite(NextResponse.json({
      error: 'Configuration changed',
      code: 'KITCHEN_STATION_CHANGED',
      revision,
    }, { status: 409 }))
  }
  const refs: TenantReference[] = [{ kind: 'user', id: userId }]
  for (const change of changes.stations) {
    if (change.op !== 'create') refs.push({ kind: 'kitchenStation', branchId, id: change.id, lock: 'update' })
  }
  for (const change of changes.assignments) {
    refs.push({ kind: change.kind, id: change.id })
    if (change.op === 'set') refs.push({ kind: 'kitchenStation', branchId, id: change.stationId })
  }
  const locked = await lockReferences(db, session, refs)
  if (!(await branchOutputs(db, tenantId, scopeOf(session), branchId)).length) {
    refuse('Active restaurant branch required', 400, 'KITCHEN_STATION_INELIGIBLE')
  }
  for (const change of changes.assignments) {
    if (change.op === 'set' && !locked.row(change.kind, change.id)?.isActive) invalid()
  }
  const before = await snapshot(db, state, true)
  const { enabled, create, updates } = planChanges(before, changes)
  await recheck()

  const where = (id: string) => and(stationScope(state), eq(stations.id, id))
  // Vacate both unique labels before a rename cycle, inside the same transaction.
  if (updates.length > 1) {
    for (const row of updates) {
      const temporary = crypto.randomUUID()
      await db.update(stations).set({ name: temporary, nameAr: temporary }).where(where(row.id))
    }
  }
  for (const { id, name, nameAr, isActive } of updates) {
    await db.update(stations).set({ name, nameAr, isActive, updatedAt: new Date() }).where(where(id))
  }
  if (create.length) await db.insert(stations).values(create.map(row => ({ tenantId, branchId, ...row })))
  if (changes.assignments.length) {
    const affected = changes.assignments.map(a => eq(a.kind === 'item' ? links.itemId : links.categoryId, a.id))
    await db.delete(links).where(and(linkScope(state), or(...affected)))
    const insert = changes.assignments.flatMap(a => a.op === 'clear' ? [] : [{
      tenantId, branchId, stationId: a.stationId,
      itemId: a.kind === 'item' ? a.id : null, categoryId: a.kind === 'category' ? a.id : null,
    }])
    if (insert.length) await db.insert(links).values(insert)
  }
  const [saved] = await db.update(branches).set({
    kitchenStationRevision: revision + 1, kitchenStationsEnabled: enabled, updatedAt: new Date(),
  }).where(and(eq(branches.tenantId, tenantId), eq(branches.id, branchId),
    eq(branches.kitchenStationRevision, revision))).returning({ id: branches.id })
  if (!saved) {
    throw new AbortWrite(NextResponse.json({
      error: 'Configuration changed',
      code: 'KITCHEN_STATION_CHANGED',
      revision,
    }, { status: 409 }))
  }
  const after = await snapshot(db, { ...state, revision: revision + 1, enabled })
  await logActivityTx(db, {
    tenantId, userId, action: 'update', entityType: 'kitchen_stations', entityId: branchId,
    metadata: { branchId, before, after },
  })
  return catalogue(db, tenantId, after, page)
}
