import type { NextResponse } from 'next/server'
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import { withTenant, type TenantDb } from '@/lib/db/tenant-context'
import { BranchScopeError } from '@/lib/branches/errors'
import { requireBranchAccess, scopeOf, type BranchScope } from '@/lib/branches/scope'
import { checkStaffAllowedInBranch } from '@/lib/branches/staff'
import { restaurantOrderInsert } from '@/lib/branches/inserts'
import { nextCounterNumber } from '@/lib/db/document-number'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { logActivityTx } from '@/lib/utils/activity-log'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { flushEffects, withDeferredEffects } from '@/lib/effects/scope'
import { AbortWrite } from '@/lib/idempotency'
import { compareMoneyExact, sumDecimals, toDbAmount } from '@/lib/money'
import { allowedOrderTypesFor } from '@/lib/pos/restaurant-order-type-policy'
import { captureServicePolicy } from '@/lib/pos/restaurant-service-charge'
import { resolveSalePosProfileRules } from '@/lib/pos/profile-rules'
import { lockBranchTableBills } from '@/lib/pos/open-table-bills'
import { lockDeliveryPolicy } from '@/lib/pos/delivery/locks'
import { commitDeliveryGuard, deliveryDecisionPolicyFromLock } from '@/lib/pos/delivery/commitment'
import { lockKitchenRouting } from '@/lib/pos/kitchen-stations'
import { loadRoutingContext, type KitchenRouteEntry, type RoutableStation } from '@/lib/pos/kitchen-routing'
import {
  aggregatePreparation, kitchenTickets, lockTicket, prepareTicket, projectOrders, submitHeld,
} from '@/lib/pos/restaurant-kitchen'
import {
  acceptedLine, amount, assertUnpaid, lockBill, nextBillVersion, priceBill, readBill, readSplit,
} from '@/lib/pos/restaurant-bill'
import { allocateBill, allocateDeliveryFee, splitDeliveryFee, SplitError } from '@/lib/pos/restaurant-bill-split'
import { insertSplitParts, splitAllocationDigest, splitBillSources } from '@/lib/pos/restaurant-bill-split-apply'
import type { MobileActor } from './company-access'
import { hasCurrentCompanyAccess, readActiveBranch, readLinkedMobileMember, type LinkedMobileMember } from './company-access'
import { holdsMobilePermission } from './context'
import { mobileJson, mobileRefusal } from './contract'
import { formatKwdMills, parseKwdMills } from './pos-money'
import { persistOriginalPrintJobs, routedBatchPortions } from './print'
import type { MobilePosBinding } from './pos'
import type { MobileSession } from './session'
import {
  MOBILE_RESTAURANT_INPUT_SCHEMAS, MOBILE_RESTAURANT_ORDER_TYPES,
  type MobileRestaurantAction, type MobileRestaurantInputMap,
} from './restaurant-schemas'
import {
  branches, items, kitchenStationAssignments, kitchenStationPortions, kitchenStations,
  restaurantOrderItems, restaurantOrders, restaurantTables, tenants,
} from '@/lib/db/schema'

// Android demo restaurant service (037-E1 T033, shared-record correction).
// Everything here serves the isolated pospay_android_demo database under
// POSPAY_MOBILE_DEMO=1 only, and every method reads and writes the SAME
// records and rules the web restaurant uses — restaurant_orders, its items,
// kitchen_orders with station routing, restaurant_tables and the delivery
// policy — through the shared domain helpers (submitHeld, lockTicket,
// prepareTicket, priceBill, allocateBill, insertSplitParts, commitDeliveryGuard).
// No shadow ledger: the demo route may lazily provision the synthetic
// restaurant catalog (stations, items, assignments, tables) of a fresh demo
// branch into those shared tables, exactly like the demo POS provisions its
// items and customers, and nothing else.
//
// The offline rule of FR-008 lives on the client: the server has no queue and
// no replay. The reconnect rule lives here: a kitchen send locks the order
// row first (lockBill), so a reconnected resend serializes with the first one
// and submitHeld finds nothing unsent — the committed batch is returned
// again, and no second batch can exist.

export interface MobileRestaurantContext {
  tenantId: string
  branchId: string
  userId: string
}

export type MobileRestaurantRefusalCode =
  | 'INVALID_REQUEST'
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'ORDER_TYPE_NOT_ALLOWED'
  | 'TABLE_OCCUPIED'
  | 'INVALID_STATE'
  | 'SPLIT_INELIGIBLE'

/** One checked step of a restaurant action: a value or the fixture refusal. */
export type MobileRestaurantStep<T> =
  | { ok: true; value: T }
  | { ok: false; status: 400 | 403 | 404 | 409; code: MobileRestaurantRefusalCode }

export type MobileRestaurantResult<T> =
  | { kind: 'ok'; value: T }
  | { kind: 'denied' }
  | { kind: 'refused'; status: 400 | 403 | 404 | 409; code: MobileRestaurantRefusalCode }
  | { kind: 'unavailable' }

/** Maps a restaurant outcome to the mobile contract answer: 200 success, the fixture refusals, 503 outage. */
export function mobileRestaurantResponse<T>(result: MobileRestaurantResult<T>): NextResponse {
  switch (result.kind) {
    case 'ok': return mobileJson(result.value)
    case 'denied': return mobileRefusal(403, 'BRANCH_DENIED')
    case 'refused': return mobileRefusal(result.status, result.code)
    case 'unavailable': return mobileRefusal(503, 'VALIDATION_UNAVAILABLE')
  }
}

// A refusal can follow writes such as delivery acceptance. Throw inside
// the transaction so both the writes and deferred broadcasts are discarded.
class RestaurantRefusal extends Error {
  constructor(readonly step: Extract<MobileRestaurantStep<never>, { ok: false }>) {
    super(step.code)
  }
}

function refuse(status: 400 | 403 | 404 | 409, code: MobileRestaurantRefusalCode): MobileRestaurantStep<never> {
  return { ok: false, status, code }
}

/** The stable mobile code of a shared-domain refusal that escaped the adapter's own checks. */
function refusedCodeOf(status: number): MobileRestaurantRefusalCode | null {
  if (status === 400) return 'INVALID_REQUEST'
  if (status === 403) return 'FORBIDDEN'
  if (status === 404) return 'NOT_FOUND'
  if (status === 409) return 'INVALID_STATE'
  return null
}

/**
 * Runs one demo restaurant action inside the tenant RLS transaction of the
 * bound context: live company access, live membership, active branch, the
 * branch scope of the person and the live restaurant state (businessType)
 * are re-read on every call, so a revoked member, a foreign branch or a
 * non-restaurant branch cannot act. The writes run inside the same deferred
 * effects scope the shared web commands use, so broadcasts stay behind the
 * commit.
 */
export async function withMobileRestaurantContext<T>(
  session: MobileSession,
  actor: MobileActor,
  binding: MobilePosBinding,
  run: (tx: TenantDb, member: LinkedMobileMember, ctx: MobileRestaurantContext, scope: BranchScope) => Promise<MobileRestaurantStep<T>>,
): Promise<MobileRestaurantResult<T>> {
  const person = { user: { id: actor.userId, tenantId: binding.tenantId, accountId: session.accountId } }
  const ctx: MobileRestaurantContext = { tenantId: binding.tenantId, branchId: binding.branchId, userId: actor.userId }
  try {
    const { value, effects } = await withDeferredEffects(() => withTenant(person, async (tx): Promise<MobileRestaurantResult<T>> => {
      if (!(await hasCurrentCompanyAccess(tx, actor))) return { kind: 'denied' } as const
      const member = await readLinkedMobileMember(tx, binding.tenantId, session.accountId)
      if (!member || member.user.id !== actor.userId) return { kind: 'denied' } as const
      if (!(await readActiveBranch(tx, binding.tenantId, binding.branchId))) return { kind: 'denied' } as const
      const scope = scopeOf(person)
      requireBranchAccess(scope, binding.branchId)
      // The restaurant methods exist only for restaurant branches: a retail
      // or supermarket state refuses before any record is read.
      if (member.tenant.businessType !== 'restaurant') {
        return { kind: 'refused', status: 403, code: 'FORBIDDEN' }
      }
      const step = await run(tx, member, ctx, scope)
      if (!step.ok) throw new RestaurantRefusal(step)
      return { kind: 'ok', value: step.value }
    }))
    flushEffects(effects)
    return value
  } catch (error) {
    if (error instanceof RestaurantRefusal) {
      return { kind: 'refused', status: error.step.status, code: error.step.code }
    }
    if (error instanceof BranchScopeError) return { kind: 'denied' }
    // A shared-domain rule that fired behind the adapter's own checks keeps
    // its status; the code maps to the stable mobile vocabulary.
    if (error instanceof AbortWrite) {
      const code = refusedCodeOf(error.response.status)
      if (code) return { kind: 'refused', status: error.response.status as 400 | 403 | 404 | 409, code }
    }
    console.error('[mobile] demo restaurant operation is unavailable')
    return { kind: 'unavailable' }
  }
}

// The synthetic restaurant catalog a fresh demo branch provisions on its
// first state read, into the shared web tables: one active General station
// (the routing rule requires exactly one), the Grill and Drinks stations,
// their items and the item→station assignments, and the two tables.
const DEMO_STATIONS: ReadonlyArray<{ name: string; nameAr: string; isGeneral?: boolean }> = [
  { name: 'General', nameAr: 'عام', isGeneral: true },
  { name: 'Grill', nameAr: 'مشوي' },
  { name: 'Drinks', nameAr: 'مشروبات' },
]
const DEMO_MENU: ReadonlyArray<{ name: string; price: string; station: string }> = [
  { name: 'Burger', price: formatKwdMills(BigInt(3500)), station: 'Grill' },
  { name: 'Salad', price: formatKwdMills(BigInt(2000)), station: 'Grill' },
  { name: 'Tea', price: formatKwdMills(BigInt(1250)), station: 'Drinks' },
  { name: 'Cola', price: formatKwdMills(BigInt(1000)), station: 'Drinks' },
]
const DEMO_TABLE_NAMES = ['T1', 'T2'] as const

/** Provisions the synthetic restaurant catalog of a fresh demo branch into the shared web records; existing records stay. */
async function ensureDemoRestaurant(tx: TenantDb, ctx: MobileRestaurantContext): Promise<void> {
  const [existing] = await tx.select({ id: kitchenStations.id }).from(kitchenStations)
    .where(and(eq(kitchenStations.tenantId, ctx.tenantId), eq(kitchenStations.branchId, ctx.branchId))).limit(1)
  if (existing) return
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${ctx.tenantId} || ':' || ${ctx.branchId} || ':restaurant-seed', 0))`)
  const [still] = await tx.select({ id: kitchenStations.id }).from(kitchenStations)
    .where(and(eq(kitchenStations.tenantId, ctx.tenantId), eq(kitchenStations.branchId, ctx.branchId))).limit(1)
  if (still) return

  await tx.insert(kitchenStations).values(DEMO_STATIONS.map(station => ({
    tenantId: ctx.tenantId, branchId: ctx.branchId,
    name: station.name, nameAr: station.nameAr, isGeneral: station.isGeneral === true,
  })))
  const stations = await tx.select({ id: kitchenStations.id, name: kitchenStations.name })
    .from(kitchenStations)
    .where(and(eq(kitchenStations.tenantId, ctx.tenantId), eq(kitchenStations.branchId, ctx.branchId)))
  const stationByName = new Map(stations.map(station => [station.name, station.id]))

  // The routing rule of the branch is the switch the shared send path reads;
  // the provisioning turns it on once, the way the station settings do.
  const [branch] = await tx.select({ revision: branches.kitchenStationRevision })
    .from(branches)
    .where(and(eq(branches.tenantId, ctx.tenantId), eq(branches.id, ctx.branchId)))
    .for('update')
  if (branch) {
    await tx.update(branches).set({
      kitchenStationsEnabled: true,
      kitchenStationRevision: (branch.revision ?? 0) + 1,
      updatedAt: new Date(),
    }).where(and(eq(branches.tenantId, ctx.tenantId), eq(branches.id, ctx.branchId)))
  }

  const menuNames = DEMO_MENU.map(entry => entry.name)
  const knownItems = await tx.select({ id: items.id, name: items.name })
    .from(items)
    .where(and(eq(items.tenantId, ctx.tenantId), inArray(items.name, menuNames)))
  const knownByName = new Map(knownItems.map(item => [item.name, item.id]))
  const missing = DEMO_MENU.filter(entry => !knownByName.has(entry.name))
  if (missing.length) {
    const inserted = await tx.insert(items).values(missing.map(entry => ({
      tenantId: ctx.tenantId, name: entry.name, sellingPrice: entry.price, trackStock: false,
    }))).returning({ id: items.id, name: items.name })
    for (const item of inserted) knownByName.set(item.name, item.id)
  }
  const assignments = DEMO_MENU
    .map(entry => {
      const itemId = knownByName.get(entry.name)
      const stationId = stationByName.get(entry.station)
      return itemId && stationId ? { tenantId: ctx.tenantId, branchId: ctx.branchId, stationId, itemId } : null
    })
    .filter(entry => entry !== null)
  if (assignments.length) {
    await tx.insert(kitchenStationAssignments).values(assignments).onConflictDoNothing()
  }

  const knownTables = await tx.select({ id: restaurantTables.id, name: restaurantTables.name })
    .from(restaurantTables)
    .where(and(eq(restaurantTables.tenantId, ctx.tenantId), inArray(restaurantTables.name, [...DEMO_TABLE_NAMES])))
  const knownTableNames = new Set(knownTables.map(table => table.name))
  const missingTables = DEMO_TABLE_NAMES.filter(name => !knownTableNames.has(name))
  if (missingTables.length) {
    await tx.insert(restaurantTables).values(missingTables.map(name => ({ tenantId: ctx.tenantId, name })))
  }
}

/** The live permission and order-type derivation of the member: the fixture projections are read, never trusted. */
async function restaurantPermissions(tx: TenantDb, member: LinkedMobileMember): Promise<{
  takeOrders: boolean
  manageKitchen: boolean
  split: boolean
  orderTypes: string[]
}> {
  const takeOrders = await holdsMobilePermission(tx, member, 'takeRestaurantOrders')
  const manageKitchen = await holdsMobilePermission(tx, member, 'manageRestaurantOrders')
  // The split gate of the shared route: takeRestaurantOrders or createSales.
  const split = takeOrders || await holdsMobilePermission(tx, member, 'createSales')
  const mobileTypes = new Set<string>(MOBILE_RESTAURANT_ORDER_TYPES)
  const orderTypes = allowedOrderTypesFor(member.effectiveRole, takeOrders)
    .filter(type => mobileTypes.has(type))
  return { takeOrders, manageKitchen, split, orderTypes }
}

/** The station an item routes to, read with the shared routing context; a configuration problem leaves the menu unrouted. */
async function menuStations(
  tx: TenantDb, ctx: MobileRestaurantContext, itemIds: string[],
): Promise<{ routes: Map<string, KitchenRouteEntry>; stations: RoutableStation[] } | null> {
  if (!itemIds.length) return { routes: new Map(), stations: [] }
  try {
    return await loadRoutingContext(tx, ctx.tenantId, ctx.branchId, itemIds)
  } catch {
    return null
  }
}

function routedMenuStation(
  routing: { routes: Map<string, KitchenRouteEntry>; stations: RoutableStation[] } | null,
  itemId: string,
): { stationId: string; stationName: string } {
  if (!routing) return { stationId: '', stationName: '' }
  const byId = new Map(routing.stations.map(station => [station.id, station]))
  let general: RoutableStation | undefined
  for (const station of routing.stations) {
    if (station.isGeneral && station.isActive) general = station
  }
  const entry = routing.routes.get(itemId)
  const itemStation = entry?.item ? byId.get(entry.item) : undefined
  const categoryStation = entry?.category ? byId.get(entry.category) : undefined
  const station = (itemStation?.isActive && itemStation) || (categoryStation?.isActive && categoryStation) || general
  return station ? { stationId: station.id, stationName: station.name } : { stationId: '', stationName: '' }
}

/** The line subtotal of the contract view: the stored unit price times the quantity, in mills. */
function lineSubtotal(unitPrice: string, quantity: number): string {
  const mills = parseKwdMills(unitPrice)
  return mills === null ? unitPrice : formatKwdMills(mills * BigInt(quantity))
}

interface DemoTicketView {
  ticketId: string
  stationId: string
  stationName: string
  status: string
  items: Array<{
    itemId: string
    name: string
    quantity: number
    stationId: string
    stationName: string
    status: string
  }>
}

/**
 * The contract tickets of one projected order: one ticket per station portion
 * of a routed batch, and the General station of a legacy batch, with the
 * aggregate preparation status the shared board uses.
 */
function ticketsOfProjection(
  order: Awaited<ReturnType<typeof projectOrders>>[number],
  itemIdsByAllocation: Map<string, string>,
  general?: { id: string; name: string },
): DemoTicketView[] {
  return order.kitchenOrders.flatMap(batch => {
    const allocationItem = (allocation: { restaurantOrderItemId: string; itemName: string; remainingQuantity: number; status: string },
      stationId: string, stationName: string) => ({
      itemId: itemIdsByAllocation.get(allocation.restaurantOrderItemId) ?? '',
      name: allocation.itemName,
      quantity: allocation.remainingQuantity,
      stationId,
      stationName,
      status: allocation.status,
    })
    if (batch.routingVersion === 1) {
      // The routed ticket of the contract is the station portion: its id is
      // unique per station, so a ticket action can never touch another one.
      return batch.portions.map(portion => {
        const allocations = batch.items.filter(item => item.stationPortionId === portion.id)
        return {
          ticketId: portion.id,
          stationId: portion.stationId,
          stationName: portion.stationName,
          status: aggregatePreparation(allocations),
          items: allocations.map(allocation =>
            allocationItem(allocation, portion.stationId, portion.stationName)),
        }
      })
    }
    const stationId = general?.id ?? ''
    const stationName = general?.name ?? 'General'
    return [{
      ticketId: batch.id,
      stationId,
      stationName,
      status: batch.status,
      items: batch.items.map(allocation => allocationItem(allocation, stationId, stationName)),
    }]
  })
}

/** The contract view of stored orders: names, prices, stations and tickets come from the records, never from the request. */
async function projectDemoOrders(
  tx: TenantDb, ctx: MobileRestaurantContext, scope: BranchScope,
  rows: Array<typeof restaurantOrders.$inferSelect>,
) {
  if (!rows.length) return []
  const projected = await projectOrders(tx, ctx.tenantId, rows)
  const itemIds = [...new Set(projected.flatMap(order =>
    order.items.flatMap(line => line.itemId ? [line.itemId] : [])))]
  const routing = await menuStations(tx, ctx, itemIds)
  const routedById = new Map(itemIds.map(id => [id, routedMenuStation(routing, id)]))
  const general = routing?.stations.find(station => station.isGeneral && station.isActive)
  const tableIds = [...new Set(rows.map(row => row.tableId).filter((id): id is string => id !== null))]
  const tables = tableIds.length ? await tx.select({ id: restaurantTables.id, name: restaurantTables.name })
    .from(restaurantTables).where(and(eq(restaurantTables.tenantId, ctx.tenantId), inArray(restaurantTables.id, tableIds))) : []
  const nameByTable = new Map(tables.map(table => [table.id, table.name]))
  return Promise.all(rows.map(async (row, index) => {
    const order = projected[index]
    const itemIdsByAllocation = new Map(order.items.map(line => [line.id, line.itemId ?? '']))
    const split = row.splitMode ? await readSplit(tx, row, scope) : null
    const view: Record<string, unknown> = {
      orderId: row.id,
      orderNo: row.orderNo,
      orderType: row.orderType,
      status: row.status,
      items: order.items.map(line => ({
        itemId: line.itemId,
        name: line.itemName,
        quantity: line.quantity,
        price: line.unitPrice,
        subtotal: lineSubtotal(line.unitPrice, line.quantity),
        ...(routedById.get(line.itemId ?? '') ?? { stationId: '', stationName: '' }),
      })),
      total: row.total,
      kitchen: ticketsOfProjection(order, itemIdsByAllocation, general),
      split: split
        ? { mode: split.mode, partCount: split.parts.length, parts: split.parts.map(part => ({ partNo: part.partNo, total: part.total })) }
        : null,
    }
    if (row.tableId) {
      view.tableId = row.tableId
      const tableName = nameByTable.get(row.tableId)
      if (tableName) view.tableName = tableName
    }
    if (row.orderType === 'delivery') {
      view.deliveryAddress = row.deliveryAddress ?? ''
      view.deliveryPhone = row.deliveryPhone ?? ''
      view.deliveryStatus = row.deliveryStatus ?? 'pending'
    }
    return view
  }))
}

async function openOrdersOfBranch(tx: TenantDb, ctx: MobileRestaurantContext) {
  return tx.select().from(restaurantOrders).where(and(
    eq(restaurantOrders.tenantId, ctx.tenantId),
    eq(restaurantOrders.branchId, ctx.branchId),
    eq(restaurantOrders.status, 'open'),
  )).orderBy(asc(restaurantOrders.createdAt), asc(restaurantOrders.id))
}

/** The GET-equivalent state read: the shared restaurant records of the bound branch. */
async function readRestaurantState(
  tx: TenantDb, member: LinkedMobileMember, ctx: MobileRestaurantContext, scope: BranchScope,
) {
  await ensureDemoRestaurant(tx, ctx)
  const permissions = await restaurantPermissions(tx, member)
  const tables = await tx.select({ id: restaurantTables.id, name: restaurantTables.name, status: restaurantTables.status })
    .from(restaurantTables)
    .where(and(eq(restaurantTables.tenantId, ctx.tenantId), eq(restaurantTables.isActive, true)))
    .orderBy(asc(restaurantTables.name), asc(restaurantTables.id))
  const menuRows = await tx.select({ id: items.id, name: items.name, price: items.sellingPrice })
    .from(items)
    .where(and(eq(items.tenantId, ctx.tenantId), eq(items.isActive, true)))
    .orderBy(asc(items.name), asc(items.id))
  const routing = await menuStations(tx, ctx, menuRows.map(item => item.id))
  const rows = permissions.takeOrders ? await openOrdersOfBranch(tx, ctx) : []
  return {
    ok: true as const,
    value: {
      station006: false,
      orderTypes: permissions.orderTypes,
      permissions: {
        takeOrders: permissions.takeOrders,
        manageKitchen: permissions.manageKitchen,
        split: permissions.split,
      },
      tables: tables.map(table => ({
        id: table.id, name: table.name, status: table.status === 'occupied' ? 'occupied' : 'available',
      })),
      menu: menuRows.map(item => ({ id: item.id, name: item.name, price: item.price, ...routedMenuStation(routing, item.id) })),
      // A member without the live order permission reads no order data.
      openOrders: await projectDemoOrders(tx, ctx, scope, rows.filter(row => permissions.orderTypes.includes(row.orderType))),
    },
  }
}

async function createRestaurantOrder(
  tx: TenantDb,
  member: LinkedMobileMember,
  ctx: MobileRestaurantContext,
  scope: BranchScope,
  input: MobileRestaurantInputMap['orderCreate'],
) {
  const permissions = await restaurantPermissions(tx, member)
  if (!permissions.takeOrders) return refuse(403, 'FORBIDDEN')
  if (!permissions.orderTypes.includes(input.orderType)) return refuse(403, 'ORDER_TYPE_NOT_ALLOWED')
  if (!(MOBILE_RESTAURANT_ORDER_TYPES as readonly string[]).includes(input.orderType)) return refuse(400, 'INVALID_REQUEST')
  const orderType = input.orderType
  if (orderType !== 'dine_in' && input.tableId !== undefined) return refuse(400, 'INVALID_REQUEST')
  if (orderType === 'dine_in' && !input.tableId) return refuse(400, 'INVALID_REQUEST')
  if (orderType === 'delivery' && !input.deliveryAddress) return refuse(400, 'INVALID_REQUEST')

  const currency = await getTenantCurrency(tx, ctx.tenantId)
  // Station 5.2: the accepted policy is frozen when the order is first saved.
  const [policyRow] = await tx.select({
    enabled: tenants.serviceChargeEnabled, rateBps: tenants.serviceChargeRateBps, revision: tenants.serviceChargeRevision,
  }).from(tenants).where(eq(tenants.id, ctx.tenantId))
  const serviceSnapshot = captureServicePolicy({
    enabled: policyRow?.enabled ?? false, rateBps: policyRow?.rateBps ?? null,
    revision: policyRow?.revision ?? 0, currency,
  })

  let governedDelivery = false
  if (orderType === 'delivery') {
    // Station 5.10 (slot 2b): the classification of a new delivery follows
    // the locked policy of its branch, taken before the order row.
    const policyLock = await lockDeliveryPolicy(tx, ctx.tenantId, ctx.branchId, 'share')
    if (!policyLock.branchFound) return refuse(404, 'NOT_FOUND')
    governedDelivery = policyLock.policy?.isActive === true
  }

  // B8: a new table bill enters the set of open bills of the branch before
  // the order row, so a shift close cannot miss it.
  if (orderType === 'dine_in') {
    await lockBranchTableBills(tx, ctx.tenantId, ctx.branchId)
  }

  let assignedServer: string | null = null
  let tableId: string | null = null
  if (input.tableId) {
    const [table] = await tx.select().from(restaurantTables)
      .where(and(eq(restaurantTables.tenantId, ctx.tenantId), eq(restaurantTables.id, input.tableId)))
      .for('update')
    // The table rules of the shared create path, with the fixture codes.
    if (!table || !table.isActive) return refuse(400, 'INVALID_REQUEST')
    if (table.currentOrderId || orderType === 'dine_in' &&
        (table.status === 'occupied' || (table.status !== 'available' && table.status !== 'reserved'))) {
      return refuse(409, 'TABLE_OCCUPIED')
    }
    tableId = table.id
    assignedServer = table.serverId
  }
  // The assigned server is validated before the counter or the order run, so
  // a rejected server consumes no order number and leaves no orphan order.
  if (assignedServer) {
    const staff = await checkStaffAllowedInBranch(tx, ctx.tenantId, ctx.branchId, [assignedServer])
    if (!staff.ok) return refuse(400, 'INVALID_REQUEST')
  }

  // The shared counter of the web restaurant (B26), after the checks: a
  // refused request consumes no number.
  const orderNo = await nextCounterNumber(tx, ctx.tenantId, 'RO')
  const [order] = await tx.insert(restaurantOrders).values(restaurantOrderInsert({
    tenantId: ctx.tenantId,
    orderNo,
    tableId,
    customerId: null,
    branchId: ctx.branchId,
    orderType: orderType as 'dine_in' | 'takeaway' | 'delivery',
    status: 'open',
    customerCount: 1,
    subtotal: toDbAmount('0', currency, { integerDigits: 11 }),
    taxAmount: toDbAmount('0', currency, { integerDigits: 11 }),
    tipAmount: amount('0', currency),
    total: toDbAmount('0', currency, { integerDigits: 11 }),
    ...(serviceSnapshot ?? {}),
    ...(orderType === 'delivery' && {
      deliveryAddress: input.deliveryAddress ?? '',
      deliveryPhone: input.deliveryPhone ?? '',
      deliveryStatus: 'pending' as const,
      deliveryPolicyState: governedDelivery ? ('draft' as const) : ('manual' as const),
      deliveryAcceptedAt: governedDelivery ? null : new Date(),
      deliveryDecisionRevision: governedDelivery ? 0 : 1,
      deliveryFee: governedDelivery ? null : toDbAmount('0', currency, { integerDigits: 11 }),
    }),
    createdBy: ctx.userId,
  })).returning()

  const profile = await resolveSalePosProfileRules(tx, {
    tenantId: ctx.tenantId, userId: ctx.userId, branchId: ctx.branchId, scope,
  })
  // The catalogue price is the only price: the adapter never accepts a
  // caller-supplied unit price.
  const values = []
  for (const line of input.items) {
    values.push(await acceptedLine(tx, order, { itemId: line.itemId, quantity: line.quantity, unitPrice: amount('0', currency) }, profile, true))
  }
  await tx.insert(restaurantOrderItems).values(values)
  const { header } = await priceBill(tx, order, profile)
  const [saved] = await tx.update(restaurantOrders).set(header)
    .where(and(eq(restaurantOrders.tenantId, ctx.tenantId), eq(restaurantOrders.id, order.id))).returning()
  if (tableId) {
    await tx.update(restaurantTables).set({ status: 'occupied', currentOrderId: saved.id, occupiedAt: new Date() })
      .where(and(eq(restaurantTables.tenantId, ctx.tenantId), eq(restaurantTables.id, tableId)))
    logAndBroadcast(ctx.tenantId, 'table', 'updated', tableId)
  }
  logAndBroadcast(ctx.tenantId, 'restaurant-order', 'created', saved.id, { branchIds: [saved.branchId] })
  const [view] = await projectDemoOrders(tx, ctx, scope, [saved])
  return { ok: true as const, value: view }
}

/** The serialized kitchen send: the locked order row is the fence, submitHeld the single writer of batches. */
async function sendOrderToKitchen(
  tx: TenantDb,
  member: LinkedMobileMember,
  ctx: MobileRestaurantContext,
  scope: BranchScope,
  orderId: string,
) {
  const permissions = await restaurantPermissions(tx, member)
  if (!permissions.takeOrders) return refuse(403, 'FORBIDDEN')
  // Station 5.10 (slot 2b): the policy lock precedes the order row; the
  // routing lock precedes it too, exactly like the shared send route.
  const [preview] = await tx.select({ branchId: restaurantOrders.branchId, orderType: restaurantOrders.orderType })
    .from(restaurantOrders)
    .where(and(eq(restaurantOrders.tenantId, ctx.tenantId), eq(restaurantOrders.id, orderId),
      eq(restaurantOrders.branchId, ctx.branchId)))
    .limit(1)
  if (!preview) return refuse(404, 'NOT_FOUND')
  const policyLock = preview.orderType === 'delivery'
    ? await lockDeliveryPolicy(tx, ctx.tenantId, preview.branchId, 'share')
    : null
  if (policyLock && !policyLock.branchFound) return refuse(404, 'NOT_FOUND')
  const routingStates = await lockKitchenRouting(tx, ctx.tenantId, scope, [preview.branchId], 'shared')
  const routingState = routingStates.get(preview.branchId.toLowerCase())
  if (!routingState) return refuse(409, 'INVALID_STATE')
  const order = await lockBill(tx, ctx.tenantId, scope, orderId, undefined)
  if (order.branchId !== preview.branchId) return refuse(409, 'INVALID_STATE')
  // The stored type is the one that counts: the waiter never sends a
  // takeaway or a delivery, not even one that is already there.
  if (!permissions.orderTypes.includes(order.orderType)) return refuse(403, 'ORDER_TYPE_NOT_ALLOWED')
  await assertUnpaid(tx, order)
  if (order.status !== 'open' || order.saleId) return refuse(409, 'INVALID_STATE')
  if (order.orderType === 'dine_in' && !order.tableId) return refuse(400, 'INVALID_REQUEST')
  // The first kitchen submission of a delivery is its first commitment.
  const guarded = await commitDeliveryGuard(tx, {
    tenantId: ctx.tenantId, actorUserId: ctx.userId, order,
    policy: deliveryDecisionPolicyFromLock(policyLock), mode: 'commit', now: new Date(),
  })
  const routing = routingState.enabled ? { branchId: order.branchId, revision: routingState.revision } : undefined
  const result = await submitHeld(tx, guarded.order, undefined, true, routing)
  if (result.batch) {
    logAndBroadcast(ctx.tenantId, 'kitchen-order', 'created', result.batch.id,
      { branchIds: [order.branchId] }, { restaurantOrderId: orderId })
    // The durable mobile print jobs of the same send (037-G T044, FR-020):
    // one original kitchen job per station portion and per active kitchen
    // destination of the branch, so the mobile claim and the browser print
    // route share one original. A routed batch only: a legacy batch has no
    // station portion to stamp, so the shared kitchen claim does not apply.
    for (const portion of await routedBatchPortions(tx, ctx.tenantId, result.batch.id)) {
      await persistOriginalPrintJobs(tx, { tenantId: ctx.tenantId, branchId: order.branchId }, 'kitchen', portion.id)
    }
  }
  const itemIdsByAllocation = new Map(result.order.items.map(line => [line.id, line.itemId ?? '']))
  const general = (await loadRoutingContext(tx, ctx.tenantId, ctx.branchId,
    [...itemIdsByAllocation.values()])).stations.find(station => station.isGeneral && station.isActive)
  return {
    ok: true as const,
    value: {
      orderId: order.id,
      tickets: ticketsOfProjection(result.order, itemIdsByAllocation, general),
    },
  }
}

/** The read-only authoritative recovery read of one order, behind the live order permission and allowed types. */
async function readOrderStatus(
  tx: TenantDb, member: LinkedMobileMember, ctx: MobileRestaurantContext, scope: BranchScope, orderId: string,
) {
  const permissions = await restaurantPermissions(tx, member)
  if (!permissions.takeOrders) return refuse(403, 'FORBIDDEN')
  const order = await readBill(tx, ctx.tenantId, scope, orderId, undefined)
  if (!permissions.orderTypes.includes(order.orderType)) return refuse(403, 'ORDER_TYPE_NOT_ALLOWED')
  const [view] = await projectDemoOrders(tx, ctx, scope, [order])
  return { ok: true as const, value: view }
}

async function splitRestaurantBill(
  tx: TenantDb,
  member: LinkedMobileMember,
  ctx: MobileRestaurantContext,
  scope: BranchScope,
  input: MobileRestaurantInputMap['splitOrder'],
) {
  const permissions = await restaurantPermissions(tx, member)
  if (!permissions.takeOrders) return refuse(403, 'FORBIDDEN')
  const partCount = input.partCount
  const partsRequested = input.mode === 'equal' && typeof partCount === 'number' &&
    Number.isInteger(partCount) && partCount >= 2 && partCount <= 50
  const [target] = await tx.select({ branchId: restaurantOrders.branchId, orderType: restaurantOrders.orderType })
    .from(restaurantOrders)
    .where(and(eq(restaurantOrders.tenantId, ctx.tenantId), eq(restaurantOrders.id, input.orderId),
      eq(restaurantOrders.branchId, ctx.branchId)))
  if (!target) return refuse(404, 'NOT_FOUND')
  if (partsRequested) {
    // The branch-bills lock precedes the order row, like the shared confirm.
    await lockBranchTableBills(tx, ctx.tenantId, target.branchId)
  }
  const policyLock = partsRequested && target.orderType === 'delivery'
    ? await lockDeliveryPolicy(tx, ctx.tenantId, target.branchId, 'share')
    : null
  if (policyLock && !policyLock.branchFound) return refuse(404, 'NOT_FOUND')
  const order = await lockBill(tx, ctx.tenantId, scope, input.orderId, undefined)
  if (order.branchId !== target.branchId) return refuse(409, 'INVALID_STATE')
  // The type of the STORED order is the one that counts.
  if (!permissions.orderTypes.includes(order.orderType)) return refuse(403, 'ORDER_TYPE_NOT_ALLOWED')
  if (!permissions.split) return refuse(403, 'FORBIDDEN')
  // The eligibility of the shared split path, with the fixture codes: an
  // open, unsplit bill of a splittable shape and an equal 2..50 allocation.
  if (order.status !== 'open' || order.splitMode ||
      !((order.orderType === 'delivery' && !order.tableId) || (order.orderType === 'dine_in' && order.tableId)) ||
      !partsRequested) {
    return refuse(409, 'SPLIT_INELIGIBLE')
  }
  if (order.tableId) {
    const [table] = await tx.select({ id: restaurantTables.id }).from(restaurantTables).where(and(
      eq(restaurantTables.tenantId, ctx.tenantId), eq(restaurantTables.id, order.tableId),
      eq(restaurantTables.currentOrderId, order.id), eq(restaurantTables.isActive, true),
    )).for('update')
    if (!table) return refuse(409, 'SPLIT_INELIGIBLE')
  }
  try {
    await assertUnpaid(tx, order)
    // The acceptance of a draft delivery rides the split confirmation.
    const guarded = await commitDeliveryGuard(tx, {
      tenantId: ctx.tenantId, actorUserId: ctx.userId, order,
      policy: deliveryDecisionPolicyFromLock(policyLock), mode: 'commit', now: new Date(),
    })
    const current = guarded.order
    const priced = await priceBill(tx, current, undefined, undefined, 200)
    if (!priced.lines.length) return refuse(409, 'SPLIT_INELIGIBLE')
    const currency = priced.currency
    const sources = await splitBillSources(tx, current, priced)
    const serviceInput = priced.service.available ? priced.service.amount : undefined
    // allocateBill numbers the equal parts 1..n and carries the mode itself.
    const allocated = allocateBill(currency, sources, current.tipAmount,
      { mode: 'equal', partCount: partCount as number }, false, serviceInput)
    const fee = splitDeliveryFee(current)
    const fees = allocateDeliveryFee(currency, fee, [], allocated, true)
    const parts = allocated.map((part, index) => ({ ...part, ...fees[index], allocatedTotal: fees[index].total }))
    const exactTotal = sumDecimals(parts.map(part => part.total))
    const withFee = sumDecimals([fee, priced.header.total])
    if (compareMoneyExact(exactTotal, toDbAmount(exactTotal, currency, 11)) !== 0 ||
        compareMoneyExact(exactTotal, withFee) !== 0) {
      return refuse(409, 'INVALID_STATE')
    }
    const parent = and(eq(restaurantOrders.tenantId, ctx.tenantId), eq(restaurantOrders.branchId, ctx.branchId),
      eq(restaurantOrders.id, current.id))
    const [version] = await tx.update(restaurantOrders).set({ updatedAt: nextBillVersion })
      .where(parent).returning({ updatedAt: restaurantOrders.updatedAt })
    const allocationDigest = splitAllocationDigest({
      tenantId: ctx.tenantId, branchId: ctx.branchId, orderId: current.id,
      operation: 'confirmed', version: version.updatedAt.toISOString(), edit: 'confirm',
      previousDigest: current.splitAllocationDigest, tableId: current.tableId, customerId: current.customerId,
      currency, sources, header: priced.header, tip: current.tipAmount, parts,
      ...(priced.service.available ? { service: {
        policyRevision: current.servicePolicyRevision, rateBps: current.serviceRateBps,
        base: priced.service.base, amount: priced.service.amount, currency: priced.service.currency,
        removed: priced.service.removed, removalId: current.serviceRemovalId,
      } } : {}),
      discountType: current.discountType, discountValue: current.discountValue, discountReason: current.discountReason,
    })
    await tx.update(restaurantOrders).set({
      splitMode: 'equal', splitCurrency: currency, splitAllocationDigest: allocationDigest,
    }).where(parent)
    const confirmed = parts.map(part => ({ ...part, id: crypto.randomUUID() }))
    await insertSplitParts(tx, {
      tenantId: ctx.tenantId, branchId: ctx.branchId, orderId: current.id, actor: ctx.userId,
      currency, parts: confirmed, scope,
    })
    await logActivityTx(tx, {
      tenantId: ctx.tenantId, userId: ctx.userId, entityType: 'restaurant_order', entityId: current.id,
      action: 'update', metadata: { operation: 'confirm', branchId: ctx.branchId, order, parts },
    })
    logAndBroadcast(ctx.tenantId, 'restaurant-order', 'updated', current.id, { branchIds: [ctx.branchId] })
    return {
      ok: true as const,
      value: {
        orderId: current.id, mode: 'equal', partCount: partCount as number,
        parts: confirmed.map(part => ({ partNo: part.partNo, total: part.total })),
      },
    }
  } catch (error) {
    if (error instanceof SplitError) return refuse(400, 'INVALID_REQUEST')
    throw error
  }
}

/** Every kitchen ticket of the branch board the shared read returns, with its order context. */
async function readKitchenState(
  tx: TenantDb, member: LinkedMobileMember, ctx: MobileRestaurantContext, scope: BranchScope,
) {
  const takeOrders = await holdsMobilePermission(tx, member, 'takeRestaurantOrders')
  if (!takeOrders && !(await holdsMobilePermission(tx, member, 'manageRestaurantOrders'))) {
    return refuse(403, 'FORBIDDEN')
  }
  const tickets = await kitchenTickets(tx, ctx.tenantId, scope, undefined, false, false, { branchId: ctx.branchId })
  const allocationIds = tickets.flatMap(ticket => ticket.items.map(item => item.restaurantOrderItemId))
  const sourceLines = allocationIds.length ? await tx.select({ id: restaurantOrderItems.id, itemId: restaurantOrderItems.itemId })
    .from(restaurantOrderItems)
    .where(and(eq(restaurantOrderItems.tenantId, ctx.tenantId), inArray(restaurantOrderItems.id, allocationIds))) : []
  const itemIdByAllocation = new Map(sourceLines.map(line => [line.id, line.itemId]))
  return {
    ok: true as const,
    value: {
      tickets: tickets.flatMap(ticket => {
        if (ticket.routingVersion === 1) {
          // The routed ticket of the contract is the station portion: its id
          // is unique per station.
          return ticket.portions.map(portion => {
            const allocations = ticket.items.filter(item => item.stationPortionId === portion.id)
            return {
              ticketId: portion.id, orderId: ticket.restaurantOrderId, orderNo: ticket.orderNo,
              orderType: ticket.orderType, stationId: portion.stationId, stationName: portion.stationName,
              status: aggregatePreparation(allocations),
              items: allocations.map(item => ({
                itemId: itemIdByAllocation.get(item.restaurantOrderItemId) ?? '', name: item.itemName,
                quantity: item.remainingQuantity, stationId: portion.stationId, stationName: portion.stationName,
                status: item.status,
              })),
            }
          })
        }
        return [{
          ticketId: ticket.id, orderId: ticket.restaurantOrderId, orderNo: ticket.orderNo,
          orderType: ticket.orderType, stationId: '', stationName: 'General', status: ticket.status,
          items: ticket.items.map(item => ({
            itemId: itemIdByAllocation.get(item.restaurantOrderItemId) ?? '', name: item.itemName,
            quantity: item.remainingQuantity, stationId: '', stationName: 'General', status: item.status,
          })),
        }]
      }),
    },
  }
}

/** The ticket transition through the shared prepare path: all_ready pending/preparing→ready, mark_served ready→served. */
async function actOnKitchenTicket(
  tx: TenantDb,
  member: LinkedMobileMember,
  ctx: MobileRestaurantContext,
  scope: BranchScope,
  input: MobileRestaurantInputMap['kitchenAction'],
) {
  if (!(await holdsMobilePermission(tx, member, 'manageRestaurantOrders'))) return refuse(403, 'FORBIDDEN')
  // A routed ticket id is the station portion: resolving it first makes the
  // lock and the prepare run for exactly that station and never another one.
  const [portion] = await tx.select({
    id: kitchenStationPortions.id, kitchenOrderId: kitchenStationPortions.kitchenOrderId,
    stationId: kitchenStationPortions.stationId,
  }).from(kitchenStationPortions)
    .where(and(eq(kitchenStationPortions.tenantId, ctx.tenantId), eq(kitchenStationPortions.id, input.ticketId)))
  if (portion) {
    const { order, batch, writeScope } = await lockTicket(tx, ctx.tenantId, scope, portion.kitchenOrderId,
      { stationId: portion.stationId })
    const outcome = await prepareTicket(tx, order, batch, input.action, ctx.userId,
      { portionId: writeScope.portionId, stationId: writeScope.stationId })
    if (outcome.outcome === 'skipped' || outcome.outcome === 'failed') return refuse(409, 'INVALID_STATE')
    const [refreshed] = await kitchenTickets(tx, ctx.tenantId, scope, portion.kitchenOrderId)
    if (!refreshed) return refuse(404, 'NOT_FOUND')
    const live = refreshed.items.filter(item => item.stationPortionId === portion.id)
    return { ok: true as const, value: { ticketId: input.ticketId, status: aggregatePreparation(live) } }
  }
  // A legacy batch keeps the batch id as its ticket id.
  const { order, batch } = await lockTicket(tx, ctx.tenantId, scope, input.ticketId, { allStations: true })
  const outcome = await prepareTicket(tx, order, batch, input.action, ctx.userId)
  if (outcome.outcome === 'skipped' || outcome.outcome === 'failed') return refuse(409, 'INVALID_STATE')
  const [refreshed] = await kitchenTickets(tx, ctx.tenantId, scope, input.ticketId)
  if (!refreshed) return refuse(404, 'NOT_FOUND')
  return { ok: true as const, value: { ticketId: input.ticketId, status: refreshed.status } }
}

/** The delivery steps on the shared order: dispatched follows pending, delivered follows dispatched or in transit. */
async function updateDeliveryStatus(
  tx: TenantDb,
  member: LinkedMobileMember,
  ctx: MobileRestaurantContext,
  scope: BranchScope,
  input: MobileRestaurantInputMap['deliveryUpdate'],
) {
  if (!(await holdsMobilePermission(tx, member, 'manageRestaurantOrders'))) return refuse(403, 'FORBIDDEN')
  const [preview] = await tx.select({ branchId: restaurantOrders.branchId, orderType: restaurantOrders.orderType })
    .from(restaurantOrders)
    .where(and(eq(restaurantOrders.tenantId, ctx.tenantId), eq(restaurantOrders.id, input.orderId),
      eq(restaurantOrders.branchId, ctx.branchId)))
    .limit(1)
  if (!preview) return refuse(404, 'NOT_FOUND')
  const policyLock = preview.orderType === 'delivery'
    ? await lockDeliveryPolicy(tx, ctx.tenantId, preview.branchId, 'share')
    : null
  if (policyLock && !policyLock.branchFound) return refuse(404, 'NOT_FOUND')
  const order = await lockBill(tx, ctx.tenantId, scope, input.orderId, undefined)
  if (order.orderType !== 'delivery') return refuse(400, 'INVALID_REQUEST')
  if (!allowedOrderTypesFor(member.effectiveRole, true).includes('delivery')) return refuse(403, 'ORDER_TYPE_NOT_ALLOWED')
  const next = input.deliveryStatus === 'dispatched' || input.deliveryStatus === 'delivered'
    ? input.deliveryStatus
    : null
  const current = order.deliveryStatus ?? 'pending'
  const allowed: Record<string, string[]> = { pending: ['dispatched'], dispatched: ['delivered'], in_transit: ['delivered'] }
  if (!next || order.status === 'cancelled' || !(allowed[current] ?? []).includes(next)) {
    return refuse(409, 'INVALID_STATE')
  }
  // Dispatch is not a first commitment: the terms must be accepted already.
  if (order.deliveryPolicyState === 'draft' || order.deliveryPolicyState === 'unclassified') {
    return refuse(409, 'INVALID_STATE')
  }
  const [saved] = await tx.update(restaurantOrders).set({
    deliveryStatus: next, updatedAt: nextBillVersion,
    actualDeliveryTime: next === 'delivered' ? new Date() : order.actualDeliveryTime,
  }).where(and(eq(restaurantOrders.tenantId, ctx.tenantId), eq(restaurantOrders.id, order.id))).returning()
  logAndBroadcast(ctx.tenantId, 'restaurant-order', 'updated', order.id, { branchIds: [order.branchId] })
  return { ok: true as const, value: { orderId: saved.id, deliveryStatus: saved.deliveryStatus ?? next } }
}

/** The input judge of one action: the schema of exactly this action, so the validated input narrows to its handler. */
function hasActionInput<K extends MobileRestaurantAction>(
  action: K,
  input: unknown,
): input is MobileRestaurantInputMap[K] {
  return MOBILE_RESTAURANT_INPUT_SCHEMAS[action].safeParse(input).success
}

/** Runs one PosPayRestaurant v1 action inside the tenant transaction of the bound branch. */
export async function runMobileRestaurantAction(
  tx: TenantDb,
  member: LinkedMobileMember,
  ctx: MobileRestaurantContext,
  action: MobileRestaurantAction,
  input: unknown,
): Promise<MobileRestaurantStep<unknown>> {
  // Even a company-wide member operates only in the branch bound to this session.
  const scope: BranchScope = { mode: 'scoped', branchIds: [ctx.branchId] }
  switch (action) {
    case 'state': return readRestaurantState(tx, member, ctx, scope)
    case 'orderCreate': {
      if (!hasActionInput('orderCreate', input)) return refuse(400, 'INVALID_REQUEST')
      return createRestaurantOrder(tx, member, ctx, scope, input)
    }
    case 'orderSend': {
      if (!hasActionInput('orderSend', input)) return refuse(400, 'INVALID_REQUEST')
      return sendOrderToKitchen(tx, member, ctx, scope, input.orderId)
    }
    case 'orderStatus': {
      if (!hasActionInput('orderStatus', input)) return refuse(400, 'INVALID_REQUEST')
      return readOrderStatus(tx, member, ctx, scope, input.orderId)
    }
    case 'splitOrder': {
      if (!hasActionInput('splitOrder', input)) return refuse(400, 'INVALID_REQUEST')
      return splitRestaurantBill(tx, member, ctx, scope, input)
    }
    case 'kitchenState': return readKitchenState(tx, member, ctx, scope)
    case 'kitchenAction': {
      if (!hasActionInput('kitchenAction', input)) return refuse(400, 'INVALID_REQUEST')
      return actOnKitchenTicket(tx, member, ctx, scope, input)
    }
    case 'deliveryUpdate': {
      if (!hasActionInput('deliveryUpdate', input)) return refuse(400, 'INVALID_REQUEST')
      return updateDeliveryStatus(tx, member, ctx, scope, input)
    }
  }
}
