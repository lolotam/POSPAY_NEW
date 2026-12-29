import type { NextResponse } from 'next/server'
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm'
import { subMoney } from '@/lib/money'
import { withTenant, type TenantDb } from '@/lib/db/tenant-context'
import { BranchScopeError } from '@/lib/branches/errors'
import { requireBranchAccess, scopeOf, type BranchScope } from '@/lib/branches/scope'
import { checkStaffAllowedInBranch, loadBranchStaff } from '@/lib/branches/staff'
import { salesInsert, stockMovementInsert, workOrderInsert } from '@/lib/branches/inserts'
import { nextCounterNumber } from '@/lib/db/document-number'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { parseMoneyInput } from '@/lib/money'
import { recalculateDocumentTax } from '@/lib/utils/tax-recalculate'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { flushEffects, withDeferredEffects } from '@/lib/effects/scope'
import { invoiceMarksFor } from '@/lib/commissions/ownership'
import { loadSaleStockReservations, WORK_ORDER_RESERVING_STATUSES } from '@/lib/sales/stock-reservations'
import { validatePerformerShares, type PerformerRefusalReason } from '@/lib/sales/performers'
import { parseBaseQuantityText } from '@/lib/uom/quantity'
import { workOrderTotalsForWrite } from '@/lib/work-orders/server-totals'
import { workOrderPartTotal, workOrderServiceTotal } from '@/lib/work-orders/screen-totals'
import { bookingClock } from '@/lib/appointments/booking/create'
import { checkBookingCalendar } from '@/lib/appointments/booking/calendar'
import { readBookingBranch } from '@/lib/appointments/booking/read'
import { readServiceLines } from '@/lib/appointments/booking/services'
import { resolveBookingTime, bookingTimes } from '@/lib/appointments/booking/time'
import { canPerformBooking } from '@/lib/appointments/booking/access'
import {
  customers, items, saleItemPerformers, saleItems, sales, serviceAppointmentEvents, serviceAppointmentLines,
  serviceAppointments, stockMovements, users, vehicleMakes, vehicleModels, vehicles, vehicleInventory,
  vehicleSaleDetails, warehouses, warehouseStock, workOrderParts, workOrderServices, workOrders,
} from '@/lib/db/schema'
import type { MobileActor } from './company-access'
import { hasCurrentCompanyAccess, readActiveBranch, readLinkedMobileMember, type LinkedMobileMember } from './company-access'
import { holdsMobilePermission } from './context'
import { mobileJson, mobileRefusal } from './contract'
import { formatKwdMills, parseKwdMills } from './pos-money'
import type { MobilePosBinding } from './pos'
import type { MobileSession } from './session'
import {
  MOBILE_SERVICES_INPUT_SCHEMAS, MOBILE_SERVICES_MONEY,
  type MobileServicesAction, type MobileServicesInputMap,
} from './services-schemas'

// Android demo salon, workshop and dealership service (037-E2 T034/T035,
// shared-record correction). Everything here serves the isolated
// pospay_android_demo database under POSPAY_MOBILE_DEMO=1 only, and every
// method reads and writes the SAME records and rules the web activities use —
// service_appointments with their lines and events, work_orders with their
// services and parts, vehicles, vehicle_inventory with its stock location,
// and the sales ledger with its sale items and performers — through the
// shared domain helpers (resolveBookingTime, readServiceLines,
// checkBookingCalendar, canPerformBooking, workOrderTotalsForWrite,
// loadSaleStockReservations, recalculateDocumentTax, invoiceMarksFor).
// No shadow ledger and no new migration.
//
// The writer fences of the plan (037-E2): one invoice per appointment is
// fenced on the appointment marker in sales.notes, the work-order invoice is
// fenced on work_orders.sale_id under the locked work order row (the web
// rule), and a vehicle sale is fenced on the attempt marker of the sale, so a
// recovered retry of the same attempt replays its committed sale while any
// other attempt on a sold vehicle is refused. Every refusal happens inside
// the transaction, so a refused write leaves no stock, no counter and no
// sale behind.

export interface MobileServicesContext {
  tenantId: string
  branchId: string
  userId: string
}

export type MobileServicesRefusalCode =
  | 'INVALID_REQUEST'
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'APPOINTMENT_CHANGED'
  | 'WORK_ORDER_CHANGED'
  | 'VEHICLE_CHANGED'
  | 'INVALID_STATE'
  | 'VEHICLE_SOLD'
  | 'INSUFFICIENT_STOCK'
  | 'PERFORMERS_INVALID'

/** One checked step of a service action: a value or the fixture refusal. */
export type MobileServicesStep<T> =
  | { ok: true; value: T }
  | { ok: false; status: 400 | 403 | 404 | 409; code: MobileServicesRefusalCode; reason?: PerformerRefusalReason }

export type MobileServicesResult<T> =
  | { kind: 'ok'; value: T }
  | { kind: 'denied' }
  | { kind: 'refused'; status: 400 | 403 | 404 | 409; code: MobileServicesRefusalCode; reason?: PerformerRefusalReason }
  | { kind: 'unavailable' }

/** Maps a services outcome to the mobile contract answer: 200 success, the fixture refusals, 503 outage. */
export function mobileServicesResponse<T>(result: MobileServicesResult<T>): NextResponse {
  switch (result.kind) {
    case 'ok': return mobileJson(result.value)
    case 'denied': return mobileRefusal(403, 'BRANCH_DENIED')
    case 'refused':
      // The performers rule answers with the reason the fixture reads.
      return result.code === 'PERFORMERS_INVALID' && result.reason
        ? mobileJson({ error: result.code, reason: result.reason }, result.status)
        : mobileRefusal(result.status, result.code)
    case 'unavailable': return mobileRefusal(503, 'VALIDATION_UNAVAILABLE')
  }
}

// A refusal can follow writes such as a stock decrement. Throw inside the
// transaction so both the writes and deferred broadcasts are discarded.
class ServicesRefusal extends Error {
  constructor(readonly step: Extract<MobileServicesStep<never>, { ok: false }>) {
    super(step.code)
  }
}

function refuse(status: 400 | 403 | 404 | 409, code: MobileServicesRefusalCode, reason?: PerformerRefusalReason): MobileServicesStep<never> {
  return { ok: false, status, code, ...(reason ? { reason } : {}) }
}

/** The business types the services bridge serves; another business refuses before any record is read. */
const SERVICE_BUSINESS_TYPES = new Set(['salon', 'auto_service', 'dealership'])

/**
 * Runs one demo service action inside the tenant RLS transaction of the bound
 * context: live company access, live membership, active branch and the branch
 * scope of the person are re-read on every call, so a revoked member, a
 * foreign branch or an unrelated business cannot act. The writes run inside
 * the same deferred effects scope the shared web commands use, so broadcasts
 * stay behind the commit.
 */
export async function withMobileServicesContext<T>(
  session: MobileSession,
  actor: MobileActor,
  binding: MobilePosBinding,
  run: (tx: TenantDb, member: LinkedMobileMember, ctx: MobileServicesContext, scope: BranchScope) => Promise<MobileServicesStep<T>>,
): Promise<MobileServicesResult<T>> {
  const person = { user: { id: actor.userId, tenantId: binding.tenantId, accountId: session.accountId } }
  const ctx: MobileServicesContext = { tenantId: binding.tenantId, branchId: binding.branchId, userId: actor.userId }
  try {
    const { value, effects } = await withDeferredEffects(() => withTenant(person, async (tx): Promise<MobileServicesResult<T>> => {
      if (!(await hasCurrentCompanyAccess(tx, actor))) return { kind: 'denied' } as const
      const member = await readLinkedMobileMember(tx, binding.tenantId, session.accountId)
      if (!member || member.user.id !== actor.userId) return { kind: 'denied' } as const
      if (!(await readActiveBranch(tx, binding.tenantId, binding.branchId))) return { kind: 'denied' } as const
      const scope = scopeOf(person)
      requireBranchAccess(scope, binding.branchId)
      // The methods exist only for the three service businesses: a retail,
      // supermarket or restaurant state refuses before any record is read.
      if (!SERVICE_BUSINESS_TYPES.has(member.tenant.businessType)) {
        return { kind: 'refused', status: 403, code: 'FORBIDDEN' } as const
      }
      const step = await run(tx, member, ctx, scope)
      if (!step.ok) throw new ServicesRefusal(step)
      return { kind: 'ok', value: step.value } as const
    }))
    flushEffects(effects)
    return value
  } catch (error) {
    if (error instanceof ServicesRefusal) {
      return { kind: 'refused', status: error.step.status, code: error.step.code, ...(error.step.reason ? { reason: error.step.reason } : {}) }
    }
    if (error instanceof BranchScopeError) return { kind: 'denied' }
    if (error instanceof Error && error.message === 'MOBILE_PERMISSION_UNREADABLE') {
      // An unreadable permission is an authorization failure, never a fall-open.
      return { kind: 'refused', status: 403, code: 'FORBIDDEN' }
    }
    console.error('[mobile] demo service operation is unavailable')
    return { kind: 'unavailable' }
  }
}

// ---------------------------------------------------------------------------
// Shared money, stock and record helpers
// ---------------------------------------------------------------------------

/** Parses a contract money string against the tenant currency; the mills are the exact value. */
function contractMills(text: unknown, currency: string): bigint | null {
  if (typeof text !== 'string' || !MOBILE_SERVICES_MONEY.test(text)) return null
  if (!parseMoneyInput(text, currency).ok) return null
  return parseKwdMills(text)
}

function isUniqueViolation(error: unknown): boolean {
  const direct = error as { code?: unknown } | null
  const cause = (error as { cause?: { code?: unknown } } | null)?.cause
  return direct?.code === '23505' || cause?.code === '23505'
}

/** The ids of the warehouses that carry the stock of the bound branch. */
async function branchWarehouseIds(tx: TenantDb, ctx: MobileServicesContext): Promise<string[]> {
  const rows = await tx.select({ id: warehouses.id }).from(warehouses).where(and(
    eq(warehouses.tenantId, ctx.tenantId), eq(warehouses.branchId, ctx.branchId),
  )).orderBy(asc(warehouses.id))
  return rows.map(row => row.id)
}

/**
 * The available base mills of the given items over the stock locations of the
 * bound branch: the physical stock minus the persistent reserved_stock, minus
 * the dynamic commitments the shared reservation reader counts per location,
 * plus the parts of the active work orders that carry no stock location and
 * belong to the bound branch (the web rule of the work-order oracle).
 */
async function availableStockMills(
  tx: TenantDb, ctx: MobileServicesContext, itemIds: string[], excludeWorkOrderId?: string,
): Promise<Map<string, bigint>> {
  const available = new Map<string, bigint>()
  if (itemIds.length === 0) return available
  const unique = [...new Set(itemIds.map(id => id.toLowerCase()))]
  for (const id of unique) available.set(id, BigInt(0))
  const warehouseIds = await branchWarehouseIds(tx, ctx)
  if (warehouseIds.length > 0) {
    const stockRows = await tx.select({
      itemId: warehouseStock.itemId, currentStock: warehouseStock.currentStock, reservedStock: warehouseStock.reservedStock,
    }).from(warehouseStock).where(and(
      eq(warehouseStock.tenantId, ctx.tenantId),
      inArray(warehouseStock.warehouseId, warehouseIds),
      inArray(warehouseStock.itemId, unique),
    ))
    for (const row of stockRows) {
      const key = row.itemId.toLowerCase()
      const current = parseBaseQuantityText(row.currentStock).mills
      const reserved = parseBaseQuantityText(row.reservedStock, { allowNegative: false }).mills
      available.set(key, (available.get(key) ?? BigInt(0)) + current - reserved)
    }
    for (const warehouseId of warehouseIds) {
      const reservations = await loadSaleStockReservations(tx, { tenantId: ctx.tenantId, warehouseId })
      for (const [itemId, mills] of reservations.snapshotMills) {
        available.set(itemId, (available.get(itemId) ?? BigInt(0)) - mills)
      }
    }
  }
  // The active work orders of the bound branch that carry no stock location.
  const warehouseLess = await tx.select({
    itemId: workOrderParts.itemId,
    reservedQty: sql<string>`COALESCE(SUM(CAST(${workOrderParts.quantity} AS DECIMAL)), 0)`,
  }).from(workOrderParts)
    .innerJoin(workOrders, and(eq(workOrderParts.workOrderId, workOrders.id), eq(workOrders.tenantId, ctx.tenantId)))
    .where(and(
      eq(workOrderParts.tenantId, ctx.tenantId),
      eq(workOrders.tenantId, ctx.tenantId),
      eq(workOrders.branchId, ctx.branchId),
      isNull(workOrders.warehouseId),
      inArray(workOrders.status, [...WORK_ORDER_RESERVING_STATUSES]),
      inArray(workOrderParts.itemId, unique),
    ))
    .groupBy(workOrderParts.itemId)
  for (const row of warehouseLess) {
    if (!row.itemId) continue
    const key = row.itemId.toLowerCase()
    available.set(key, (available.get(key) ?? BigInt(0)) - parseBaseQuantityText(row.reservedQty, { allowNegative: false }).mills)
  }
  // The invoice of one work order judges its parts against the stock the OTHER
  // orders commit: the order's own reservation is given back, whatever reader
  // counted it (a warehouse-bound order included), so a completed order can
  // invoice its own parts and every unrelated reservation stays in place.
  if (excludeWorkOrderId) {
    const ownParts = await tx.select({
      itemId: workOrderParts.itemId, quantity: workOrderParts.quantity,
    }).from(workOrderParts).where(and(
      eq(workOrderParts.tenantId, ctx.tenantId),
      eq(workOrderParts.workOrderId, excludeWorkOrderId),
      inArray(workOrderParts.itemId, unique),
    ))
    for (const part of ownParts) {
      if (!part.itemId) continue
      const key = part.itemId.toLowerCase()
      available.set(key, (available.get(key) ?? BigInt(0)) + parseBaseQuantityText(part.quantity, { allowNegative: false }).mills)
    }
  }
  return available
}

/**
 * Deducts the exact base mills of one item from the stock rows of the bound
 * branch, greedily across the warehouses in id order, every row locked FOR
 * UPDATE. Returns the deducted rows, or null when the locked stock no longer
 * covers the demand.
 */
async function deductItemStock(
  tx: TenantDb, ctx: MobileServicesContext, itemId: string, demandMills: bigint,
): Promise<Array<{ warehouseId: string; quantity: number }> | null> {
  const warehouseIds = await branchWarehouseIds(tx, ctx)
  if (warehouseIds.length === 0) return null
  const rows = await tx.select({
    id: warehouseStock.id, warehouseId: warehouseStock.warehouseId, currentStock: warehouseStock.currentStock,
  }).from(warehouseStock).where(and(
    eq(warehouseStock.tenantId, ctx.tenantId),
    eq(warehouseStock.itemId, itemId),
    inArray(warehouseStock.warehouseId, warehouseIds),
  )).orderBy(asc(warehouseStock.id)).for('update')
  let remaining = demandMills
  const taken: Array<{ warehouseId: string; quantity: number }> = []
  for (const row of rows) {
    if (remaining <= BigInt(0)) break
    const current = parseBaseQuantityText(row.currentStock).mills
    const take = current < remaining ? current : remaining
    if (take <= BigInt(0)) continue
    await tx.update(warehouseStock).set({
      currentStock: sql`${warehouseStock.currentStock} - ${Number(take) / 1000}`,
      updatedAt: new Date(),
    }).where(and(eq(warehouseStock.tenantId, ctx.tenantId), eq(warehouseStock.id, row.id)))
    logAndBroadcast(ctx.tenantId, 'warehouse-stock', 'updated', row.id, { branchIds: [ctx.branchId] })
    remaining -= take
    taken.push({ warehouseId: row.warehouseId, quantity: Number(take) / 1000 })
  }
  if (remaining > BigInt(0)) return null
  return taken
}

/** Records one outbound movement of the shared ledger for a deducted row. */
async function recordStockMovement(
  tx: TenantDb, ctx: MobileServicesContext, itemId: string, warehouseId: string, quantity: number,
  referenceType: 'sale' | 'work_order', referenceId: string, notes: string,
): Promise<void> {
  await tx.insert(stockMovements).values(stockMovementInsert({
    tenantId: ctx.tenantId,
    warehouseId,
    branchId: ctx.branchId,
    itemId,
    type: 'out',
    quantity: String(quantity),
    referenceType,
    referenceId,
    notes,
    createdBy: ctx.userId,
  }))
}

// ---------------------------------------------------------------------------
// State read
// ---------------------------------------------------------------------------

interface StoredAppointment {
  row: typeof serviceAppointments.$inferSelect
  serviceItemIds: string[]
  serviceNames: string[]
}

async function appointmentLinesOf(tx: TenantDb, ctx: MobileServicesContext, appointmentId: string) {
  return tx.select({
    itemId: serviceAppointmentLines.itemId, serviceName: serviceAppointmentLines.serviceName,
    durationMinutes: serviceAppointmentLines.durationMinutes, bufferMinutes: serviceAppointmentLines.bufferMinutes,
    position: serviceAppointmentLines.position,
  }).from(serviceAppointmentLines).where(and(
    eq(serviceAppointmentLines.tenantId, ctx.tenantId), eq(serviceAppointmentLines.appointmentId, appointmentId),
  )).orderBy(asc(serviceAppointmentLines.position))
}

async function readStoredAppointments(tx: TenantDb, ctx: MobileServicesContext): Promise<StoredAppointment[]> {
  const rows = await tx.select().from(serviceAppointments).where(and(
    eq(serviceAppointments.tenantId, ctx.tenantId), eq(serviceAppointments.branchId, ctx.branchId),
  )).orderBy(asc(serviceAppointments.startsAt), asc(serviceAppointments.id))
    // The demo board is a bounded surface; a branch with more appointments
    // reads the earliest ones first.
    .limit(200)
  if (rows.length === 0) return []
  const lines = await tx.select({
    appointmentId: serviceAppointmentLines.appointmentId, itemId: serviceAppointmentLines.itemId,
    serviceName: serviceAppointmentLines.serviceName,
  }).from(serviceAppointmentLines).where(and(
    eq(serviceAppointmentLines.tenantId, ctx.tenantId),
    inArray(serviceAppointmentLines.appointmentId, rows.map(row => row.id)),
  )).orderBy(asc(serviceAppointmentLines.appointmentId), asc(serviceAppointmentLines.position))
  const linesByAppointment = new Map<string, Array<{ itemId: string; serviceName: string }>>()
  for (const line of lines) {
    const list = linesByAppointment.get(line.appointmentId) ?? []
    list.push({ itemId: line.itemId, serviceName: line.serviceName })
    linesByAppointment.set(line.appointmentId, list)
  }
  return rows.map(row => ({
    row,
    serviceItemIds: (linesByAppointment.get(row.id) ?? []).map(line => line.itemId),
    serviceNames: (linesByAppointment.get(row.id) ?? []).map(line => line.serviceName),
  }))
}

function appointmentView(stored: StoredAppointment) {
  return {
    appointmentId: stored.row.id,
    version: stored.row.version,
    status: stored.row.status,
    customerId: stored.row.customerId,
    staffUserId: stored.row.staffUserId,
    scheduledDate: stored.row.scheduledDate,
    scheduledTime: stored.row.scheduledTime.slice(0, 5),
    serviceItemIds: stored.serviceItemIds,
    serviceNames: stored.serviceNames,
  }
}

/**
 * The contract appointment answer of a write: the actual names of the customer
 * and the performer come from the scoped records, on a create, a replay, an
 * update and a status step alike (ServicesProtocol.parseAppointment).
 */
async function appointmentViewWithNames(tx: TenantDb, ctx: MobileServicesContext, stored: StoredAppointment) {
  const [customer] = await tx.select({ name: customers.name }).from(customers).where(and(
    eq(customers.tenantId, ctx.tenantId), eq(customers.id, stored.row.customerId),
  ))
  const [performer] = await tx.select({ fullName: users.fullName }).from(users).where(and(
    eq(users.tenantId, ctx.tenantId), eq(users.id, stored.row.staffUserId),
  ))
  return {
    ...appointmentView(stored),
    customerName: customer?.name ?? stored.row.customerId,
    performerName: performer?.fullName ?? stored.row.staffUserId,
  }
}

async function readServicesState(tx: TenantDb, member: LinkedMobileMember, ctx: MobileServicesContext): Promise<MobileServicesStep<unknown>> {
  const businessType = member.tenant.businessType
  const isSalon = businessType === 'salon'
  const isWorkshop = businessType === 'auto_service'
  const isDealership = businessType === 'dealership'
  const [manageServiceAppointments, manageWorkOrders, createSales, manageVehicles] = await Promise.all([
    holdsMobilePermission(tx, member, 'manageServiceAppointments'),
    holdsMobilePermission(tx, member, 'manageWorkOrders'),
    holdsMobilePermission(tx, member, 'createSales'),
    holdsMobilePermission(tx, member, 'manageVehicles'),
  ])
  // FR-006/017: every record set is read only for the activity and role that
  // needs it. The salon reads appointments, bookable services, performers,
  // products and customers; the workshop reads work orders, their parts stock
  // and the customer vehicle files; the dealership reads the vehicle files
  // and the inventory it sells. A member whose live permissions carry no task
  // in the activity reads no customer, staff or stock list at all.
  const appointmentsAllowed = isSalon && manageServiceAppointments
  const servicesAllowed = isSalon && (manageServiceAppointments || createSales)
  const staffAllowed = servicesAllowed
  const productsAllowed = (isSalon && createSales) || (isWorkshop && manageWorkOrders)
  const customersAllowed = (isSalon && (manageServiceAppointments || createSales)) ||
    (isWorkshop && (manageWorkOrders || manageVehicles)) ||
    (isDealership && (createSales || manageVehicles))
  const workOrdersAllowed = isWorkshop && manageWorkOrders
  const vehiclesAllowed = (isWorkshop || isDealership) && manageVehicles
  const inventoryAllowed = isDealership && createSales

  const serviceRows = servicesAllowed ? await tx.select({
    id: items.id, name: items.name, price: items.sellingPrice, durationMinutes: items.durationMinutes,
  }).from(items).where(and(
    eq(items.tenantId, ctx.tenantId), eq(items.kind, 'service'), eq(items.isActive, true),
  )).orderBy(asc(items.name), asc(items.id)).limit(500) : []
  const productRows = productsAllowed ? await tx.select({
    id: items.id, name: items.name, price: items.sellingPrice, trackStock: items.trackStock,
  }).from(items).where(and(
    eq(items.tenantId, ctx.tenantId), eq(items.kind, 'product'), eq(items.isActive, true),
  )).orderBy(asc(items.name), asc(items.id)).limit(500) : []
  const stock = productRows.some(product => product.trackStock)
    ? await availableStockMills(tx, ctx, productRows.map(product => product.id))
    : new Map<string, bigint>()
  const customerRows = customersAllowed ? await tx.select({ id: customers.id, name: customers.name }).from(customers).where(and(
    eq(customers.tenantId, ctx.tenantId), isNull(customers.archivedAt),
  )).orderBy(asc(customers.name), asc(customers.id)).limit(500) : []
  const staffRows = staffAllowed ? await loadBranchStaff(tx, ctx.tenantId, ctx.branchId) : []
  const storedAppointments = appointmentsAllowed ? await readStoredAppointments(tx, ctx) : []
  const customerNames = new Map(customerRows.map(row => [row.id, row.name]))
  const staffNames = new Map(staffRows.map(row => [row.id, row.fullName]))

  // The work orders of the bound branch, with their lines and the invoice link.
  const workOrderRows = workOrdersAllowed ? await tx.select().from(workOrders).where(and(
    eq(workOrders.tenantId, ctx.tenantId), eq(workOrders.branchId, ctx.branchId),
  )).orderBy(asc(workOrders.orderNo), asc(workOrders.id)).limit(200) : []
  const workOrderServiceRows = workOrderRows.length ? await tx.select().from(workOrderServices).where(and(
    eq(workOrderServices.tenantId, ctx.tenantId),
    inArray(workOrderServices.workOrderId, workOrderRows.map(row => row.id)),
  )).orderBy(asc(workOrderServices.id)) : []
  const workOrderPartRows = workOrderRows.length ? await tx.select({
    workOrderId: workOrderParts.workOrderId, itemId: workOrderParts.itemId,
    quantity: workOrderParts.quantity, unitPrice: workOrderParts.unitPrice, total: workOrderParts.total,
    itemName: items.name,
  }).from(workOrderParts).leftJoin(items, and(
    eq(items.tenantId, workOrderParts.tenantId), eq(items.id, workOrderParts.itemId),
  )).where(and(
    eq(workOrderParts.tenantId, ctx.tenantId),
    inArray(workOrderParts.workOrderId, workOrderRows.map(row => row.id)),
  )).orderBy(asc(workOrderParts.id)) : []

  // The vehicle files are tenant records without a branch of their own (the
  // web read is tenant-wide as well); the inventory sits on the stock
  // locations of the bound branch.
  const vehicleRows = vehiclesAllowed ? await tx.select({
    id: vehicles.id, customerId: vehicles.customerId, make: vehicles.make, model: vehicles.model,
    year: vehicles.year, vin: vehicles.vin, licensePlate: vehicles.licensePlate, updatedAt: vehicles.updatedAt,
  }).from(vehicles).where(eq(vehicles.tenantId, ctx.tenantId))
    .orderBy(asc(vehicles.make), asc(vehicles.model), asc(vehicles.id)).limit(500) : []
  const inventoryRows = inventoryAllowed ? await tx.select({
    id: vehicleInventory.id, stockNo: vehicleInventory.stockNo, vin: vehicleInventory.vin,
    make: vehicleMakes.name, model: vehicleModels.name, year: vehicleInventory.year,
    askingPrice: vehicleInventory.askingPrice, status: vehicleInventory.status, updatedAt: vehicleInventory.updatedAt,
  }).from(vehicleInventory).innerJoin(warehouses, and(
    eq(warehouses.tenantId, vehicleInventory.tenantId), eq(warehouses.id, vehicleInventory.warehouseId),
  )).leftJoin(vehicleMakes, eq(vehicleMakes.id, vehicleInventory.makeId))
    .leftJoin(vehicleModels, eq(vehicleModels.id, vehicleInventory.modelId))
    .where(and(
    eq(vehicleInventory.tenantId, ctx.tenantId),
    eq(warehouses.branchId, ctx.branchId),
    eq(vehicleInventory.isActive, true),
  )).orderBy(asc(vehicleInventory.stockNo), asc(vehicleInventory.id)).limit(500) : []

  return {
    ok: true as const,
    value: {
      businessType: member.tenant.businessType,
      permissions: { manageServiceAppointments, manageWorkOrders, createSales, manageVehicles },
      appointments: storedAppointments.map(stored => ({
        ...appointmentView(stored),
        customerName: customerNames.get(stored.row.customerId) ?? stored.row.customerId,
        performerName: staffNames.get(stored.row.staffUserId) ?? stored.row.staffUserId,
      })),
      services: serviceRows.map(row => ({
        id: row.id, name: row.name, price: row.price, durationMinutes: row.durationMinutes ?? 0,
      })),
      staff: staffRows.map(row => ({ id: row.id, name: row.fullName })),
      products: productRows.map(row => ({
        id: row.id, name: row.name, price: row.price,
        stock: row.trackStock ? Math.max(0, Math.floor(Number(stock.get(row.id.toLowerCase()) ?? BigInt(0)) / 1000)) : 0,
      })),
      customers: customerRows,
      workOrders: workOrderRows.map(row => {
        const orderServices = workOrderServiceRows.filter(line => line.workOrderId === row.id)
        const orderParts = workOrderPartRows.filter(line => line.workOrderId === row.id)
        return {
          workOrderId: row.id,
          orderNo: row.orderNo,
          status: row.status,
          customerId: row.customerId ?? '',
          customerName: row.customerName ?? customerNames.get(row.customerId ?? '') ?? '',
          vehicleId: row.vehicleId ?? '',
          vehicleName: row.vehicleDescription ?? '',
          odometerIn: row.odometerIn ?? 0,
          complaint: row.customerComplaint ?? '',
          services: orderServices.map(line => ({
            description: line.description ?? '',
            hours: Number(line.hours),
            rate: line.rate,
            subtotal: line.amount,
          })),
          parts: orderParts.map(line => ({
            itemId: line.itemId ?? '',
            name: line.itemName ?? line.itemId ?? '',
            quantity: Number(line.quantity),
            unitPrice: line.unitPrice,
            subtotal: line.total,
          })),
          total: row.total,
          ...(row.saleId ? { invoiceId: row.saleId } : {}),
          updatedAt: row.updatedAt.toISOString(),
        }
      }),
      vehicles: vehicleRows.map(row => ({
        vehicleId: row.id,
        customerId: row.customerId ?? '',
        customerName: customerNames.get(row.customerId ?? '') ?? '',
        make: row.make, model: row.model, year: row.year ?? 0,
        vin: row.vin ?? '', licensePlate: row.licensePlate ?? '',
        updatedAt: row.updatedAt.toISOString(),
      })),
      vehicleInventory: inventoryRows.map(row => ({
        vehicleInventoryId: row.id, stockNo: row.stockNo ?? '', vin: row.vin ?? '',
        make: row.make ?? '', model: row.model ?? '', year: row.year ?? 0,
        askingPrice: row.askingPrice ?? '0.000',
        status: row.status === 'sold' ? 'sold' as const : 'available' as const,
        updatedAt: row.updatedAt.toISOString(),
      })),
    },
  }
}

// ---------------------------------------------------------------------------
// Appointments
// ---------------------------------------------------------------------------

function appointmentSignature(customerId: string, staffUserId: string, scheduledDate: string, scheduledTime: string, serviceItemIds: string[]): string {
  return [customerId, staffUserId, scheduledDate, scheduledTime, [...serviceItemIds].sort().join(',')].join('|')
}

/** The stored appointment of the bound branch whose slot identity matches the signature, whatever its state. */
async function appointmentBySignature(
  tx: TenantDb, ctx: MobileServicesContext, signature: string,
): Promise<StoredAppointment | null> {
  const rows = await tx.select().from(serviceAppointments).where(and(
    eq(serviceAppointments.tenantId, ctx.tenantId), eq(serviceAppointments.branchId, ctx.branchId),
  )).orderBy(asc(serviceAppointments.id)).limit(200)
  for (const row of rows) {
    const lines = await appointmentLinesOf(tx, ctx, row.id)
    const itemIds = lines.map(line => line.itemId)
    if (appointmentSignature(row.customerId, row.staffUserId, row.scheduledDate, row.scheduledTime.slice(0, 5), itemIds) === signature) {
      return { row, serviceItemIds: itemIds, serviceNames: lines.map(line => line.serviceName) }
    }
  }
  return null
}

async function createAppointment(
  tx: TenantDb, member: LinkedMobileMember, ctx: MobileServicesContext,
  input: MobileServicesInputMap['appointmentCreate'],
): Promise<MobileServicesStep<unknown>> {
  if (!(await holdsMobilePermission(tx, member, 'manageServiceAppointments'))) return refuse(403, 'FORBIDDEN')
  const [customer] = await tx.select({ id: customers.id }).from(customers).where(and(
    eq(customers.tenantId, ctx.tenantId), eq(customers.id, input.customerId), isNull(customers.archivedAt),
  ))
  if (!customer) return refuse(400, 'INVALID_REQUEST')
  // The performer of the appointment must be staff the branch may use (the
  // shared availability rule of the web booking).
  if (!(await canPerformBooking(tx, ctx.tenantId, ctx.branchId, input.staffUserId))) return refuse(400, 'INVALID_REQUEST')
  const lines = await readServiceLines(tx, ctx.tenantId, input.serviceItemIds)
  if (!lines) return refuse(400, 'INVALID_REQUEST')

  // Repeating the same slot returns the existing appointment, whatever its
  // state is now: the slot identity, not the state, decides the replay.
  const signature = appointmentSignature(input.customerId, input.staffUserId, input.scheduledDate, input.scheduledTime, input.serviceItemIds)
  const existing = await appointmentBySignature(tx, ctx, signature)
  if (existing) return { ok: true as const, value: await appointmentViewWithNames(tx, ctx, existing) }

  const zone = await readBookingBranch(tx, ctx.tenantId, ctx.branchId)
  if (!zone) return refuse(409, 'INVALID_STATE')
  const timing = resolveBookingTime({ scheduledDate: input.scheduledDate, scheduledTime: input.scheduledTime }, zone.tenantZone)
  if ('code' in timing) return refuse(409, 'INVALID_STATE')
  const times = bookingTimes(timing.startsAt, lines)
  const now = await bookingClock(tx)
  // The web calendar rules: a future slot on a covered shift without a conflict.
  const shift = timing.startsAt > now && await checkBookingCalendar(tx, ctx.tenantId, {
    branchId: ctx.branchId, staffUserId: input.staffUserId, branchZone: zone.branchZone,
    startsAt: timing.startsAt, blockedUntil: times.blockedUntil,
  })
  if (!shift) return refuse(409, 'INVALID_STATE')

  const appointmentId = crypto.randomUUID()
  const [row] = await tx.insert(serviceAppointments).values({
    id: appointmentId, tenantId: ctx.tenantId, branchId: ctx.branchId,
    staffUserId: input.staffUserId, customerId: input.customerId, createdBy: ctx.userId,
    scheduledDate: input.scheduledDate, scheduledTime: `${input.scheduledTime}:00`,
    timeZone: timing.timeZone, offsetMinutes: timing.offsetMinutes,
    startsAt: timing.startsAt, durationMinutes: times.durationMinutes,
    bufferMinutes: times.bufferMinutes, blockedUntil: times.blockedUntil,
  }).returning()
  await tx.insert(serviceAppointmentLines).values(lines.map(line => ({
    tenantId: ctx.tenantId, appointmentId: row.id, itemId: line.itemId,
    serviceName: line.serviceName, position: line.position, durationMinutes: line.durationMinutes,
    bufferMinutes: line.bufferMinutes,
  })))
  await tx.insert(serviceAppointmentEvents).values({
    tenantId: ctx.tenantId, appointmentId: row.id, version: row.version, kind: 'created',
    branchId: row.branchId, actorId: ctx.userId, staffUserId: row.staffUserId, status: row.status,
    startsAt: row.startsAt, blockedUntil: row.blockedUntil, recordedAt: now,
  })
  logAndBroadcast(ctx.tenantId, 'service-appointment', 'created', row.id, { branchIds: [ctx.branchId] })
  return {
    ok: true as const,
    value: await appointmentViewWithNames(tx, ctx, {
      row,
      serviceItemIds: lines.map(line => line.itemId),
      serviceNames: lines.map(line => line.serviceName),
    }),
  }
}

async function updateAppointment(
  tx: TenantDb, member: LinkedMobileMember, ctx: MobileServicesContext,
  input: MobileServicesInputMap['appointmentUpdate'],
): Promise<MobileServicesStep<unknown>> {
  if (!(await holdsMobilePermission(tx, member, 'manageServiceAppointments'))) return refuse(403, 'FORBIDDEN')
  // A version that is not the stored integer is a changed appointment, like
  // the fixture answers it.
  if (typeof input.expectedVersion !== 'number' || !Number.isInteger(input.expectedVersion)) {
    return refuse(409, 'APPOINTMENT_CHANGED')
  }
  const [row] = await tx.select().from(serviceAppointments).where(and(
    eq(serviceAppointments.tenantId, ctx.tenantId), eq(serviceAppointments.branchId, ctx.branchId),
    eq(serviceAppointments.id, input.appointmentId),
  )).for('update')
  if (!row) return refuse(404, 'NOT_FOUND')
  if (row.version !== input.expectedVersion || (row.status !== 'scheduled' && row.status !== 'confirmed')) {
    return refuse(409, 'APPOINTMENT_CHANGED')
  }
  if (input.staffUserId !== undefined && input.staffUserId !== row.staffUserId &&
      !(await canPerformBooking(tx, ctx.tenantId, ctx.branchId, input.staffUserId))) {
    return refuse(400, 'INVALID_REQUEST')
  }
  const staffUserId = input.staffUserId ?? row.staffUserId
  const scheduledDate = input.scheduledDate ?? row.scheduledDate
  const scheduledTime = input.scheduledTime ?? row.scheduledTime.slice(0, 5)
  // Unchanged services keep the stored line snapshots; changed services are
  // re-read from the service items with the shared reader.
  const existingLines = await appointmentLinesOf(tx, ctx, row.id)
  const servicesChanged = input.serviceItemIds !== undefined && (
    input.serviceItemIds.length !== existingLines.length ||
    input.serviceItemIds.some((id, index) => id !== existingLines[index].itemId)
  )
  const lines = !servicesChanged || input.serviceItemIds === undefined
    ? existingLines
    : await readServiceLines(tx, ctx.tenantId, input.serviceItemIds)
  if (!lines) return refuse(400, 'INVALID_REQUEST')

  // The moved or re-staffed booking keeps the web calendar rules, itself excluded.
  const zone = await readBookingBranch(tx, ctx.tenantId, ctx.branchId)
  if (!zone) return refuse(409, 'INVALID_STATE')
  const timing = resolveBookingTime({ scheduledDate, scheduledTime }, zone.tenantZone)
  if ('code' in timing) return refuse(409, 'INVALID_STATE')
  const times = bookingTimes(timing.startsAt, lines)
  const now = await bookingClock(tx)
  const changed = input.staffUserId !== undefined || input.serviceItemIds !== undefined ||
    input.scheduledDate !== undefined || input.scheduledTime !== undefined
  if (changed && !(timing.startsAt > now && await checkBookingCalendar(tx, ctx.tenantId, {
    branchId: ctx.branchId, staffUserId, branchZone: zone.branchZone,
    startsAt: timing.startsAt, blockedUntil: times.blockedUntil,
  }, row.id))) {
    return refuse(409, 'INVALID_STATE')
  }
  const [saved] = await tx.update(serviceAppointments).set({
    staffUserId, scheduledDate, scheduledTime: `${scheduledTime}:00`,
    timeZone: timing.timeZone, offsetMinutes: timing.offsetMinutes,
    startsAt: timing.startsAt, durationMinutes: times.durationMinutes,
    bufferMinutes: times.bufferMinutes, blockedUntil: times.blockedUntil,
    version: row.version + 1, updatedAt: now,
  }).where(and(eq(serviceAppointments.tenantId, ctx.tenantId), eq(serviceAppointments.id, row.id))).returning()
  if (servicesChanged) {
    await tx.delete(serviceAppointmentLines).where(and(
      eq(serviceAppointmentLines.tenantId, ctx.tenantId), eq(serviceAppointmentLines.appointmentId, row.id),
    ))
    await tx.insert(serviceAppointmentLines).values(lines.map(line => ({
      tenantId: ctx.tenantId, appointmentId: row.id, itemId: line.itemId,
      serviceName: line.serviceName, position: line.position, durationMinutes: line.durationMinutes,
      bufferMinutes: line.bufferMinutes,
    })))
  }
  await tx.insert(serviceAppointmentEvents).values({
    tenantId: ctx.tenantId, appointmentId: row.id, version: saved.version, kind: 'moved',
    branchId: saved.branchId, actorId: ctx.userId, staffUserId: saved.staffUserId, status: saved.status,
    startsAt: saved.startsAt, blockedUntil: saved.blockedUntil, recordedAt: now,
  })
  logAndBroadcast(ctx.tenantId, 'service-appointment', 'updated', row.id, { branchIds: [ctx.branchId] })
  return {
    ok: true as const,
    value: await appointmentViewWithNames(tx, ctx, {
      row: saved,
      serviceItemIds: lines.map(line => line.itemId),
      serviceNames: lines.map(line => line.serviceName),
    }),
  }
}

const APPOINTMENT_NEXT_STATUS: Record<string, Record<string, string>> = {
  confirm: { scheduled: 'confirmed' },
  arrive: { confirmed: 'arrived' },
  complete: { arrived: 'completed' },
  cancel: { scheduled: 'cancelled', confirmed: 'cancelled' },
  no_show: { scheduled: 'no_show', confirmed: 'no_show' },
}

async function changeAppointmentStatus(
  tx: TenantDb, member: LinkedMobileMember, ctx: MobileServicesContext,
  input: MobileServicesInputMap['appointmentStatus'],
): Promise<MobileServicesStep<unknown>> {
  if (!(await holdsMobilePermission(tx, member, 'manageServiceAppointments'))) return refuse(403, 'FORBIDDEN')
  if (typeof input.expectedVersion !== 'number' || !Number.isInteger(input.expectedVersion)) {
    return refuse(409, 'APPOINTMENT_CHANGED')
  }
  const [row] = await tx.select().from(serviceAppointments).where(and(
    eq(serviceAppointments.tenantId, ctx.tenantId), eq(serviceAppointments.branchId, ctx.branchId),
    eq(serviceAppointments.id, input.appointmentId),
  )).for('update')
  if (!row) return refuse(404, 'NOT_FOUND')
  if (row.version !== input.expectedVersion) return refuse(409, 'APPOINTMENT_CHANGED')
  const next = APPOINTMENT_NEXT_STATUS[String(input.action)]?.[row.status] ?? null
  if (!next) return refuse(409, 'APPOINTMENT_CHANGED')
  const nextStatus = next as 'scheduled' | 'confirmed' | 'arrived' | 'completed' | 'cancelled' | 'no_show'
  const now = await bookingClock(tx)
  // The event rule of the shared table: a cancellation names its reason.
  const [saved] = await tx.update(serviceAppointments).set({
    status: nextStatus, version: row.version + 1, updatedAt: now,
  }).where(and(eq(serviceAppointments.tenantId, ctx.tenantId), eq(serviceAppointments.id, row.id))).returning()
  await tx.insert(serviceAppointmentEvents).values({
    tenantId: ctx.tenantId, appointmentId: row.id, version: saved.version, kind: nextStatus,
    ...(nextStatus === 'cancelled' ? { reason: 'Cancelled from mobile' } : {}),
    branchId: saved.branchId, actorId: ctx.userId, staffUserId: saved.staffUserId, status: saved.status,
    startsAt: saved.startsAt, blockedUntil: saved.blockedUntil, recordedAt: now,
  })
  logAndBroadcast(ctx.tenantId, 'service-appointment', 'updated', row.id, { branchIds: [ctx.branchId] })
  const lines = await appointmentLinesOf(tx, ctx, row.id)
  return {
    ok: true as const,
    value: await appointmentViewWithNames(tx, ctx, {
      row: saved,
      serviceItemIds: lines.map(line => line.itemId),
      serviceNames: lines.map(line => line.serviceName),
    }),
  }
}

// ---------------------------------------------------------------------------
// Invoices (service invoice, product sale)
// ---------------------------------------------------------------------------

interface InvoiceLineView {
  itemId: string
  name: string
  quantity: number
  price: string
  subtotal: string
  performers?: Array<{ userId: string; name: string; shareBps: number }>
}

/** The stored service invoice of one appointment, rebuilt from the shared sale rows. */
async function readServiceInvoice(
  tx: TenantDb, ctx: MobileServicesContext, appointmentId: string,
): Promise<{ saleId: string; invoiceNo: string; lines: InvoiceLineView[]; total: string } | null> {
  const [sale] = await tx.select({ id: sales.id, invoiceNo: sales.invoiceNo, total: sales.total })
    .from(sales).where(and(
      eq(sales.tenantId, ctx.tenantId),
      eq(sales.notes, `service-appointment:${appointmentId}`),
    )).limit(1)
  if (!sale) return null
  const lineRows = await tx.select({
    id: saleItems.id, itemId: saleItems.itemId, itemName: saleItems.itemName,
    quantity: saleItems.quantity, unitPrice: saleItems.unitPrice, total: saleItems.total,
  }).from(saleItems).where(and(eq(saleItems.tenantId, ctx.tenantId), eq(saleItems.saleId, sale.id)))
    .orderBy(asc(saleItems.id))
  const performerRows = lineRows.length ? await tx.select({
    saleItemId: saleItemPerformers.saleItemId, userId: saleItemPerformers.userId,
    shareBps: saleItemPerformers.shareBps, fullName: users.fullName,
  }).from(saleItemPerformers).innerJoin(users, and(
    eq(users.tenantId, saleItemPerformers.tenantId), eq(users.id, saleItemPerformers.userId),
  )).where(and(
    eq(saleItemPerformers.tenantId, ctx.tenantId),
    inArray(saleItemPerformers.saleItemId, lineRows.map(line => line.id)),
  )) : []
  return {
    saleId: sale.id,
    invoiceNo: sale.invoiceNo,
    total: sale.total,
    lines: lineRows.map(line => {
      const performers = performerRows
        .filter(row => row.saleItemId === line.id)
        .map(row => ({ userId: row.userId, name: row.fullName, shareBps: row.shareBps }))
        .sort((left, right) => left.userId < right.userId ? -1 : left.userId > right.userId ? 1 : 0)
      return {
        itemId: line.itemId ?? '', name: line.itemName, quantity: Number(line.quantity),
        price: line.unitPrice, subtotal: line.total,
        ...(performers.length ? { performers } : {}),
      }
    }),
  }
}

function invoiceLinesSignature(lines: InvoiceLineView[]): string {
  return lines.map(line => [
    line.itemId, line.quantity,
    (line.performers ?? []).map(performer => `${performer.userId}:${performer.shareBps}`).join(','),
  ].join('|')).join('\n')
}

async function writeServiceInvoice(
  tx: TenantDb, member: LinkedMobileMember, ctx: MobileServicesContext,
  input: MobileServicesInputMap['serviceInvoice'],
): Promise<MobileServicesStep<unknown>> {
  if (!(await holdsMobilePermission(tx, member, 'createSales'))) return refuse(403, 'FORBIDDEN')
  const [appointment] = await tx.select().from(serviceAppointments).where(and(
    eq(serviceAppointments.tenantId, ctx.tenantId), eq(serviceAppointments.branchId, ctx.branchId),
    eq(serviceAppointments.id, input.appointmentId),
  )).for('update')
  if (!appointment) return refuse(404, 'NOT_FOUND')
  if (appointment.status !== 'arrived' && appointment.status !== 'completed') return refuse(409, 'INVALID_STATE')
  const serviceRows = await tx.select({ id: items.id, name: items.name, price: items.sellingPrice })
    .from(items).where(and(
      eq(items.tenantId, ctx.tenantId), eq(items.kind, 'service'), eq(items.isActive, true),
      inArray(items.id, input.lines.map(line => line.itemId)),
    ))
  const serviceById = new Map(serviceRows.map(row => [row.id, row]))
  const lines: InvoiceLineView[] = []
  for (const line of input.lines) {
    const service = serviceById.get(line.itemId)
    if (!service) return refuse(400, 'INVALID_REQUEST')
    const priceMills = parseKwdMills(service.price)
    if (priceMills === null) return refuse(400, 'INVALID_REQUEST')
    const performers: Array<{ userId: string; shareBps: number }> = (line.performers ?? []).map(performer => ({
      userId: String(performer.userId), shareBps: performer.shareBps as number,
    }))
    // The shared shape rule of the performers, then the shared branch rule.
    const shape = validatePerformerShares(performers)
    if (!shape.ok) return refuse(400, 'PERFORMERS_INVALID', shape.reason)
    const staff = await checkStaffAllowedInBranch(tx, ctx.tenantId, ctx.branchId, performers.map(performer => performer.userId))
    if (!staff.ok) return refuse(400, 'PERFORMERS_INVALID', 'NOT_ALLOWED')
    const names = performers.length ? await tx.select({ id: users.id, fullName: users.fullName }).from(users).where(and(
      eq(users.tenantId, ctx.tenantId), inArray(users.id, performers.map(performer => performer.userId)),
    )) : []
    const nameByUser = new Map(names.map(row => [row.id, row.fullName]))
    const performerRows = performers
      .map(performer => ({ ...performer, name: nameByUser.get(performer.userId) ?? performer.userId }))
      .sort((left, right) => left.userId < right.userId ? -1 : left.userId > right.userId ? 1 : 0)
    lines.push({
      itemId: service.id, name: service.name, quantity: line.quantity, price: service.price,
      subtotal: formatKwdMills(priceMills * BigInt(line.quantity)),
      ...(performerRows.length ? { performers: performerRows } : {}),
    })
  }

  // The fence of the plan: one invoice per appointment. The same lines replay
  // the committed invoice; different lines are refused instead of replacing it.
  const committed = await readServiceInvoice(tx, ctx, appointment.id)
  if (committed) {
    if (invoiceLinesSignature(committed.lines) !== invoiceLinesSignature(lines)) {
      return refuse(409, 'INVALID_STATE')
    }
    return {
      ok: true as const,
      value: {
        saleId: committed.saleId, invoiceNo: committed.invoiceNo, appointmentId: appointment.id,
        lines: committed.lines, total: committed.total, payment: 'simulated' as const,
      },
    }
  }

  const customerRow = await tx.select({ name: customers.name, taxExempt: customers.taxExempt })
    .from(customers).where(and(
      eq(customers.tenantId, ctx.tenantId), eq(customers.id, appointment.customerId),
    ))
  const priced = await recalculateDocumentTax(tx as never, ctx.tenantId,
    lines.map(line => ({ itemId: line.itemId, lineTotal: line.subtotal })),
    { type: 'sales', taxExempt: customerRow[0]?.taxExempt === true, result: 'exact' })
  const invoiceNo = await nextCounterNumber(tx, ctx.tenantId, 'INV')
  const marks = await invoiceMarksFor(tx, { tenantId: ctx.tenantId, writer: 'pos', owner: 'salon_v1' })
  const [sale] = await tx.insert(sales).values(salesInsert({
    tenantId: ctx.tenantId,
    invoiceNo,
    customerId: appointment.customerId,
    branchId: ctx.branchId,
    customerName: customerRow[0]?.name ?? null,
    subtotal: priced.subtotal,
    discountAmount: '0',
    taxAmount: priced.totalTax,
    taxBreakdown: priced.taxBreakdown,
    total: priced.total,
    paidAmount: priced.total,
    paymentMethod: 'cash',
    status: 'completed',
    notes: `service-appointment:${appointment.id}`,
    createdBy: ctx.userId,
    ...marks,
  })).returning()
  for (const line of lines) {
    const [lineRow] = await tx.insert(saleItems).values({
      tenantId: ctx.tenantId, saleId: sale.id, itemId: line.itemId, itemName: line.name,
      quantity: String(line.quantity), unitPrice: line.price, discount: '0', tax: '0', total: line.subtotal,
    }).returning({ id: saleItems.id })
    if (line.performers?.length) {
      await tx.insert(saleItemPerformers).values(line.performers.map(performer => ({
        tenantId: ctx.tenantId, saleItemId: lineRow.id, userId: performer.userId, shareBps: performer.shareBps,
      })))
    }
  }
  logAndBroadcast(ctx.tenantId, 'sale', 'created', sale.id, { branchIds: [ctx.branchId] })
  return {
    ok: true as const,
    value: {
      saleId: sale.id, invoiceNo: sale.invoiceNo, appointmentId: appointment.id,
      lines, total: sale.total, payment: 'simulated' as const,
    },
  }
}

async function writeProductSale(
  tx: TenantDb, member: LinkedMobileMember, ctx: MobileServicesContext,
  input: MobileServicesInputMap['productSale'],
): Promise<MobileServicesStep<unknown>> {
  if (!(await holdsMobilePermission(tx, member, 'createSales'))) return refuse(403, 'FORBIDDEN')
  if (input.customerId !== undefined) {
    const [customer] = await tx.select({ id: customers.id }).from(customers).where(and(
      eq(customers.tenantId, ctx.tenantId), eq(customers.id, input.customerId), isNull(customers.archivedAt),
    ))
    if (!customer) return refuse(400, 'INVALID_REQUEST')
  }
  const itemRows = await tx.select({
    id: items.id, name: items.name, price: items.sellingPrice, trackStock: items.trackStock,
  }).from(items).where(and(
    eq(items.tenantId, ctx.tenantId), eq(items.kind, 'product'), eq(items.isActive, true),
    inArray(items.id, input.lines.map(line => line.itemId)),
  )).orderBy(asc(items.id)).for('update')
  const itemById = new Map(itemRows.map(row => [row.id, row]))
  const demand = new Map<string, bigint>()
  for (const line of input.lines) {
    const item = itemById.get(line.itemId)
    if (!item) return refuse(400, 'INVALID_REQUEST')
    if (item.trackStock) {
      demand.set(line.itemId, (demand.get(line.itemId) ?? BigInt(0)) + BigInt(line.quantity) * BigInt(1000))
    }
  }
  if (demand.size > 0) {
    const available = await availableStockMills(tx, ctx, [...demand.keys()])
    for (const [itemId, demandMills] of demand) {
      if ((available.get(itemId.toLowerCase()) ?? BigInt(0)) < demandMills) return refuse(409, 'INSUFFICIENT_STOCK')
    }
  }
  const lines: InvoiceLineView[] = []
  for (const line of input.lines) {
    const item = itemById.get(line.itemId)
    if (!item) return refuse(400, 'INVALID_REQUEST')
    const priceMills = parseKwdMills(item.price)
    if (priceMills === null) return refuse(400, 'INVALID_REQUEST')
    lines.push({
      itemId: item.id, name: item.name, quantity: line.quantity, price: item.price,
      subtotal: formatKwdMills(priceMills * BigInt(line.quantity)),
    })
  }
  // The stock is deducted before the sale is written: the item rows were
  // locked above, so a concurrent sale cannot slip between check and move.
  // Every deducted row records its outbound movement of the shared ledger,
  // linked to the sale and its warehouse, in the same transaction.
  const takenByItem: Array<{ itemId: string; movement: { warehouseId: string; quantity: number } }> = []
  for (const [itemId, demandMills] of demand) {
    const taken = await deductItemStock(tx, ctx, itemId, demandMills)
    if (!taken) return refuse(409, 'INSUFFICIENT_STOCK')
    for (const movement of taken) takenByItem.push({ itemId, movement })
  }
  const customerRow = input.customerId ? await tx.select({ taxExempt: customers.taxExempt })
    .from(customers).where(and(eq(customers.tenantId, ctx.tenantId), eq(customers.id, input.customerId))) : []
  const priced = await recalculateDocumentTax(tx as never, ctx.tenantId,
    lines.map(line => ({ itemId: line.itemId, lineTotal: line.subtotal })),
    { type: 'sales', taxExempt: customerRow[0]?.taxExempt === true, result: 'exact' })
  const invoiceNo = await nextCounterNumber(tx, ctx.tenantId, 'INV')
  const marks = await invoiceMarksFor(tx, { tenantId: ctx.tenantId, writer: 'pos', owner: 'legacy' })
  const [sale] = await tx.insert(sales).values(salesInsert({
    tenantId: ctx.tenantId,
    invoiceNo,
    customerId: input.customerId ?? null,
    branchId: ctx.branchId,
    subtotal: priced.subtotal,
    discountAmount: '0',
    taxAmount: priced.totalTax,
    taxBreakdown: priced.taxBreakdown,
    total: priced.total,
    paidAmount: priced.total,
    paymentMethod: 'cash',
    status: 'completed',
    createdBy: ctx.userId,
    ...marks,
  })).returning()
  for (const line of lines) {
    await tx.insert(saleItems).values({
      tenantId: ctx.tenantId, saleId: sale.id, itemId: line.itemId, itemName: line.name,
      quantity: String(line.quantity), unitPrice: line.price, discount: '0', tax: '0', total: line.subtotal,
    })
  }
  for (const { itemId, movement } of takenByItem) {
    await recordStockMovement(tx, ctx, itemId, movement.warehouseId, movement.quantity,
      'sale', sale.id, 'Mobile product sale')
  }
  logAndBroadcast(ctx.tenantId, 'sale', 'created', sale.id, { branchIds: [ctx.branchId] })
  return {
    ok: true as const,
    value: { saleId: sale.id, invoiceNo: sale.invoiceNo, lines, total: sale.total, payment: 'simulated' as const },
  }
}

// ---------------------------------------------------------------------------
// Work orders
// ---------------------------------------------------------------------------

const WORK_ORDER_TRANSITIONS: Record<string, string[]> = {
  draft: ['confirmed', 'cancelled'],
  confirmed: ['in_progress', 'cancelled'],
  in_progress: ['completed', 'cancelled'],
  completed: ['cancelled'],
}

async function readWorkOrderView(tx: TenantDb, ctx: MobileServicesContext, workOrderId: string): Promise<unknown> {
  const [row] = await tx.select({
    id: workOrders.id, orderNo: workOrders.orderNo, status: workOrders.status, customerId: workOrders.customerId,
    customerName: workOrders.customerName, vehicleId: workOrders.vehicleId, vehicleDescription: workOrders.vehicleDescription,
    odometerIn: workOrders.odometerIn, complaint: workOrders.customerComplaint, total: workOrders.total,
    saleId: workOrders.saleId, updatedAt: workOrders.updatedAt,
  }).from(workOrders).where(and(eq(workOrders.tenantId, ctx.tenantId), eq(workOrders.id, workOrderId)))
  if (!row) return null
  const serviceRows = await tx.select().from(workOrderServices).where(and(
    eq(workOrderServices.tenantId, ctx.tenantId), eq(workOrderServices.workOrderId, row.id),
  )).orderBy(asc(workOrderServices.id))
  const partRows = await tx.select({
    itemId: workOrderParts.itemId, quantity: workOrderParts.quantity, unitPrice: workOrderParts.unitPrice,
    total: workOrderParts.total, name: items.name,
  }).from(workOrderParts).leftJoin(items, and(
    eq(items.tenantId, workOrderParts.tenantId), eq(items.id, workOrderParts.itemId),
  )).where(and(
    eq(workOrderParts.tenantId, ctx.tenantId), eq(workOrderParts.workOrderId, row.id),
  )).orderBy(asc(workOrderParts.id))
  return {
    workOrderId: row.id, orderNo: row.orderNo, status: row.status,
    customerId: row.customerId ?? '', customerName: row.customerName ?? '',
    vehicleId: row.vehicleId ?? '', vehicleName: row.vehicleDescription ?? '',
    odometerIn: row.odometerIn ?? 0, complaint: row.complaint ?? '',
    services: serviceRows.map(line => ({
      description: line.description ?? '', hours: Number(line.hours), rate: line.rate, subtotal: line.amount,
    })),
    parts: partRows.map(line => ({
      itemId: line.itemId ?? '', name: line.name ?? line.itemId ?? '',
      quantity: Number(line.quantity), unitPrice: line.unitPrice, subtotal: line.total,
    })),
    total: row.total,
    ...(row.saleId ? { invoiceId: row.saleId } : {}),
    updatedAt: row.updatedAt.toISOString(),
  }
}

async function createWorkOrder(
  tx: TenantDb, member: LinkedMobileMember, ctx: MobileServicesContext,
  input: MobileServicesInputMap['workOrderCreate'],
): Promise<MobileServicesStep<unknown>> {
  if (!(await holdsMobilePermission(tx, member, 'manageWorkOrders'))) return refuse(403, 'FORBIDDEN')
  const currency = await getTenantCurrency(tx, ctx.tenantId)
  if (typeof input.odometerIn !== 'number' || !Number.isInteger(input.odometerIn) || input.odometerIn < 1) {
    return refuse(400, 'INVALID_REQUEST')
  }
  const [customer] = await tx.select({ id: customers.id, name: customers.name }).from(customers).where(and(
    eq(customers.tenantId, ctx.tenantId), eq(customers.id, input.customerId), isNull(customers.archivedAt),
  ))
  if (!customer) return refuse(400, 'INVALID_REQUEST')
  const [vehicle] = await tx.select().from(vehicles).where(and(
    eq(vehicles.tenantId, ctx.tenantId), eq(vehicles.id, input.vehicleId),
  ))
  if (!vehicle) return refuse(400, 'INVALID_REQUEST')

  const serviceInputs = Array.isArray(input.services) ? input.services : []
  const partInputs = Array.isArray(input.parts) ? input.parts : []
  if (serviceInputs.length === 0 && partInputs.length === 0) return refuse(400, 'INVALID_REQUEST')
  const services: Array<{ description: string; hours: number; rate: string }> = []
  for (const line of serviceInputs) {
    if (typeof line.hours !== 'number' || !(line.hours > 0)) return refuse(400, 'INVALID_REQUEST')
    if (contractMills(line.rate, currency) === null) return refuse(400, 'INVALID_REQUEST')
    services.push({ description: line.description.trim(), hours: line.hours, rate: line.rate as string })
  }
  const parts: Array<{ itemId: string; quantity: number; unitPrice: string }> = []
  for (const line of partInputs) {
    if (typeof line.quantity !== 'number' || !Number.isInteger(line.quantity) || line.quantity < 1) {
      return refuse(400, 'INVALID_REQUEST')
    }
    if (contractMills(line.unitPrice, currency) === null) return refuse(400, 'INVALID_REQUEST')
    const [item] = await tx.select({ id: items.id }).from(items).where(and(
      eq(items.tenantId, ctx.tenantId), eq(items.kind, 'product'), eq(items.isActive, true),
      eq(items.id, line.itemId),
    ))
    if (!item) return refuse(400, 'INVALID_REQUEST')
    parts.push({ itemId: item.id, quantity: line.quantity, unitPrice: line.unitPrice as string })
  }
  // The stock oracle of the shared create path: the demand of every tracked
  // part is covered by the available stock of the bound branch. The order
  // reserves, the invoice deducts.
  const demandByItem = new Map<string, bigint>()
  if (parts.length > 0) {
    const tracked = await tx.select({ id: items.id, trackStock: items.trackStock }).from(items).where(and(
      eq(items.tenantId, ctx.tenantId), inArray(items.id, [...new Set(parts.map(part => part.itemId))]),
    ))
    const trackedById = new Map(tracked.map(row => [row.id, row]))
    for (const part of parts) {
      if (!trackedById.get(part.itemId)?.trackStock) continue
      demandByItem.set(part.itemId, (demandByItem.get(part.itemId) ?? BigInt(0)) + BigInt(part.quantity) * BigInt(1000))
    }
    if (demandByItem.size > 0) {
      const available = await availableStockMills(tx, ctx, [...demandByItem.keys()])
      for (const [itemId, demandMills] of demandByItem) {
        if ((available.get(itemId.toLowerCase()) ?? BigInt(0)) < demandMills) return refuse(409, 'INSUFFICIENT_STOCK')
      }
    }
  }

  const totals = await workOrderTotalsForWrite(tx, ctx.tenantId, currency, services, parts)
  // A refused request consumes no order number: the counter runs after the checks.
  const orderNo = await nextCounterNumber(tx, ctx.tenantId, 'WO')
  const [row] = await tx.insert(workOrders).values(workOrderInsert({
    tenantId: ctx.tenantId, orderNo,
    customerId: customer.id, vehicleId: vehicle.id, warehouseId: null,
    branchId: ctx.branchId, customerName: customer.name,
    vehiclePlate: vehicle.licensePlate ?? null,
    vehicleDescription: [vehicle.year, vehicle.make, vehicle.model].filter(Boolean).join(' '),
    status: 'draft', odometerIn: input.odometerIn,
    customerComplaint: input.complaint ?? null, createdBy: ctx.userId,
    ...totals,
  })).returning()
  if (services.length > 0) {
    await tx.insert(workOrderServices).values(services.map(line => ({
      tenantId: ctx.tenantId, workOrderId: row.id, description: line.description,
      hours: String(line.hours), rate: line.rate, amount: workOrderServiceTotal(line, currency),
    })))
  }
  if (parts.length > 0) {
    await tx.insert(workOrderParts).values(parts.map(part => ({
      tenantId: ctx.tenantId, workOrderId: row.id, itemId: part.itemId,
      quantity: String(part.quantity), unitPrice: part.unitPrice, discount: '0',
      total: workOrderPartTotal({ quantity: part.quantity, unitPrice: part.unitPrice, discount: '0' }, currency),
    })))
  }
  logAndBroadcast(ctx.tenantId, 'work-order', 'created', row.id, { branchIds: [ctx.branchId] })
  return { ok: true as const, value: await readWorkOrderView(tx, ctx, row.id) }
}

async function updateWorkOrder(
  tx: TenantDb, member: LinkedMobileMember, ctx: MobileServicesContext,
  input: MobileServicesInputMap['workOrderUpdate'],
): Promise<MobileServicesStep<unknown>> {
  if (!(await holdsMobilePermission(tx, member, 'manageWorkOrders'))) return refuse(403, 'FORBIDDEN')
  if (typeof input.expectedUpdatedAt !== 'string' || input.expectedUpdatedAt.length === 0) {
    return refuse(409, 'WORK_ORDER_CHANGED')
  }
  const [row] = await tx.select().from(workOrders).where(and(
    eq(workOrders.tenantId, ctx.tenantId), eq(workOrders.branchId, ctx.branchId),
    eq(workOrders.id, input.workOrderId),
  )).for('update')
  if (!row) return refuse(404, 'NOT_FOUND')
  if (row.updatedAt.toISOString() !== input.expectedUpdatedAt) return refuse(409, 'WORK_ORDER_CHANGED')
  const allowed = WORK_ORDER_TRANSITIONS[row.status] ?? []
  if (!allowed.includes(String(input.status))) return refuse(409, 'INVALID_STATE')
  const nextStatus = String(input.status) as typeof workOrders.$inferInsert['status']
  const now = new Date()
  await tx.update(workOrders).set({
    status: nextStatus,
    ...(nextStatus === 'cancelled' ? { cancelledAt: now, cancellationReason: 'Cancelled from mobile' } : {}),
    updatedAt: now,
  }).where(and(eq(workOrders.tenantId, ctx.tenantId), eq(workOrders.id, row.id)))
  logAndBroadcast(ctx.tenantId, 'work-order', 'updated', row.id, { branchIds: [ctx.branchId] })
  return { ok: true as const, value: await readWorkOrderView(tx, ctx, row.id) }
}

async function invoiceWorkOrder(
  tx: TenantDb, member: LinkedMobileMember, ctx: MobileServicesContext,
  input: MobileServicesInputMap['workOrderInvoice'],
): Promise<MobileServicesStep<unknown>> {
  if (!(await holdsMobilePermission(tx, member, 'manageWorkOrders'))) return refuse(403, 'FORBIDDEN')
  if (typeof input.expectedUpdatedAt !== 'string' || input.expectedUpdatedAt.length === 0) {
    return refuse(409, 'WORK_ORDER_CHANGED')
  }
  const [row] = await tx.select().from(workOrders).where(and(
    eq(workOrders.tenantId, ctx.tenantId), eq(workOrders.branchId, ctx.branchId),
    eq(workOrders.id, input.workOrderId),
  )).for('update')
  if (!row) return refuse(404, 'NOT_FOUND')
  // The fence of the plan: one invoice per work order, on the shared link.
  if (row.saleId) {
    const [sale] = await tx.select({ id: sales.id, invoiceNo: sales.invoiceNo, total: sales.total })
      .from(sales).where(and(eq(sales.tenantId, ctx.tenantId), eq(sales.id, row.saleId))).limit(1)
    if (!sale) return refuse(409, 'INVALID_STATE')
    return {
      ok: true as const,
      value: { saleId: sale.id, invoiceNo: sale.invoiceNo, workOrderId: row.id, total: sale.total, payment: 'simulated' as const },
    }
  }
  if (row.updatedAt.toISOString() !== input.expectedUpdatedAt) return refuse(409, 'WORK_ORDER_CHANGED')
  if (!['draft', 'confirmed', 'in_progress', 'completed'].includes(row.status)) return refuse(409, 'INVALID_STATE')
  const serviceRows = await tx.select().from(workOrderServices).where(and(
    eq(workOrderServices.tenantId, ctx.tenantId), eq(workOrderServices.workOrderId, row.id),
  )).orderBy(asc(workOrderServices.id))
  const partRows = await tx.select({
    itemId: workOrderParts.itemId, quantity: workOrderParts.quantity, unitPrice: workOrderParts.unitPrice,
    total: workOrderParts.total, name: items.name, trackStock: items.trackStock,
  }).from(workOrderParts).leftJoin(items, and(
    eq(items.tenantId, workOrderParts.tenantId), eq(items.id, workOrderParts.itemId),
  )).where(and(
    eq(workOrderParts.tenantId, ctx.tenantId), eq(workOrderParts.workOrderId, row.id),
  )).orderBy(asc(workOrderParts.id))
  if (serviceRows.length + partRows.length === 0) return refuse(400, 'INVALID_REQUEST')

  // The stock of every tracked part is verified and deducted under the locks
  // of the shared invoice path: the demand is exact at base mills and the
  // refusal rolls back.
  const demandByItem = new Map<string, bigint>()
  for (const part of partRows) {
    if (!part.itemId || !part.trackStock) continue
    demandByItem.set(part.itemId, (demandByItem.get(part.itemId) ?? BigInt(0)) + BigInt(Math.round(Number(part.quantity) * 1000)))
  }
  if (demandByItem.size > 0) {
    // The invoice excludes its own order from the reservation oracle.
    const available = await availableStockMills(tx, ctx, [...demandByItem.keys()], row.id)
    for (const [itemId, demandMills] of demandByItem) {
      if ((available.get(itemId.toLowerCase()) ?? BigInt(0)) < demandMills) return refuse(409, 'INSUFFICIENT_STOCK')
    }
  }
  for (const [itemId, demandMills] of demandByItem) {
    const taken = await deductItemStock(tx, ctx, itemId, demandMills)
    if (!taken) return refuse(409, 'INSUFFICIENT_STOCK')
    for (const movement of taken) {
      await recordStockMovement(tx, ctx, itemId, movement.warehouseId, movement.quantity,
        'work_order', row.id, `Work Order ${row.orderNo}`)
    }
  }

  const invoiceNo = await nextCounterNumber(tx, ctx.tenantId, 'INV')
  const marks = await invoiceMarksFor(tx, { tenantId: ctx.tenantId, writer: 'work_order_invoice', owner: 'legacy' })
  const [sale] = await tx.insert(sales).values(salesInsert({
    tenantId: ctx.tenantId,
    invoiceNo,
    workOrderId: row.id,
    customerId: row.customerId ?? null,
    branchId: row.branchId,
    subtotal: row.subtotal,
    discountAmount: '0',
    taxAmount: row.taxAmount,
    taxBreakdown: row.taxBreakdown,
    total: row.total,
    paidAmount: row.total,
    paymentMethod: 'cash',
    status: 'completed',
    createdBy: ctx.userId,
    ...marks,
  })).returning()
  for (const line of serviceRows) {
    await tx.insert(saleItems).values({
      tenantId: ctx.tenantId, saleId: sale.id, itemId: null,
      itemName: `Labor: ${line.description || 'Service'}`,
      quantity: String(Number(line.hours)), unitPrice: line.rate, discount: '0', tax: '0', total: line.amount,
    })
  }
  for (const line of partRows) {
    if (!line.itemId) continue
    await tx.insert(saleItems).values({
      tenantId: ctx.tenantId, saleId: sale.id, itemId: line.itemId, itemName: line.name ?? line.itemId,
      quantity: String(Number(line.quantity)), unitPrice: line.unitPrice, discount: '0', tax: '0', total: line.total,
    })
  }
  await tx.update(workOrders).set({ status: 'invoiced', saleId: sale.id, updatedAt: new Date() })
    .where(and(eq(workOrders.tenantId, ctx.tenantId), eq(workOrders.id, row.id)))
  logAndBroadcast(ctx.tenantId, 'sale', 'created', sale.id, { branchIds: [ctx.branchId] })
  logAndBroadcast(ctx.tenantId, 'work-order', 'updated', row.id, { branchIds: [ctx.branchId] })
  return {
    ok: true as const,
    value: { saleId: sale.id, invoiceNo: sale.invoiceNo, workOrderId: row.id, total: sale.total, payment: 'simulated' as const },
  }
}

// ---------------------------------------------------------------------------
// Vehicle files and sales
// ---------------------------------------------------------------------------

async function createVehicle(
  tx: TenantDb, member: LinkedMobileMember, ctx: MobileServicesContext,
  input: MobileServicesInputMap['vehicleCreate'],
): Promise<MobileServicesStep<unknown>> {
  if (!(await holdsMobilePermission(tx, member, 'manageVehicles'))) return refuse(403, 'FORBIDDEN')
  const [customer] = await tx.select({ id: customers.id, name: customers.name }).from(customers).where(and(
    eq(customers.tenantId, ctx.tenantId), eq(customers.id, input.customerId), isNull(customers.archivedAt),
  ))
  if (!customer) return refuse(400, 'INVALID_REQUEST')
  const make = input.make.trim()
  const model = input.model.trim()
  if (make.length === 0 || model.length === 0) return refuse(400, 'INVALID_REQUEST')
  if (typeof input.year !== 'number' || !Number.isInteger(input.year) || input.year < 1900 || input.year > 2100) {
    return refuse(400, 'INVALID_REQUEST')
  }
  try {
    const [row] = await tx.insert(vehicles).values({
      tenantId: ctx.tenantId, customerId: customer.id,
      make, model, year: input.year,
      vin: typeof input.vin === 'string' && input.vin.length > 0 ? input.vin : null,
      licensePlate: typeof input.licensePlate === 'string' && input.licensePlate.length > 0 ? input.licensePlate : null,
    }).returning()
    logAndBroadcast(ctx.tenantId, 'vehicle', 'created', row.id, { branchIds: [ctx.branchId] })
    return {
      ok: true as const,
      value: {
        vehicleId: row.id, customerId: row.customerId ?? '', customerName: customer.name,
        make: row.make, model: row.model, year: row.year ?? 0,
        vin: row.vin ?? '', licensePlate: row.licensePlate ?? '',
        updatedAt: row.updatedAt.toISOString(),
      },
    }
  } catch (error) {
    // The shared uniqueness of a VIN or a plate is a different vehicle.
    if (isUniqueViolation(error)) return refuse(400, 'INVALID_REQUEST')
    throw error
  }
}

async function updateVehicle(
  tx: TenantDb, member: LinkedMobileMember, ctx: MobileServicesContext,
  input: MobileServicesInputMap['vehicleUpdate'],
): Promise<MobileServicesStep<unknown>> {
  if (!(await holdsMobilePermission(tx, member, 'manageVehicles'))) return refuse(403, 'FORBIDDEN')
  if (typeof input.expectedUpdatedAt !== 'string' || input.expectedUpdatedAt.length === 0) {
    return refuse(409, 'VEHICLE_CHANGED')
  }
  const [row] = await tx.select().from(vehicles).where(and(
    eq(vehicles.tenantId, ctx.tenantId), eq(vehicles.id, input.vehicleId),
  )).for('update')
  if (!row) return refuse(404, 'NOT_FOUND')
  if (row.updatedAt.toISOString() !== input.expectedUpdatedAt) return refuse(409, 'VEHICLE_CHANGED')
  const make = input.make !== undefined ? input.make.trim() : row.make
  const model = input.model !== undefined ? input.model.trim() : row.model
  if (make.length === 0 || model.length === 0) return refuse(400, 'INVALID_REQUEST')
  let year = row.year
  if (input.year !== undefined) {
    if (typeof input.year !== 'number' || !Number.isInteger(input.year) || input.year < 1900 || input.year > 2100) {
      return refuse(400, 'INVALID_REQUEST')
    }
    year = input.year
  }
  const vin = input.vin !== undefined ? (input.vin.length > 0 ? input.vin : null) : row.vin
  const licensePlate = input.licensePlate !== undefined
    ? (input.licensePlate.length > 0 ? input.licensePlate : null)
    : row.licensePlate
  try {
    const [saved] = await tx.update(vehicles).set({
      make, model, ...(year !== null ? { year } : {}), vin, licensePlate, updatedAt: new Date(),
    }).where(and(eq(vehicles.tenantId, ctx.tenantId), eq(vehicles.id, row.id))).returning()
    logAndBroadcast(ctx.tenantId, 'vehicle', 'updated', row.id, { branchIds: [ctx.branchId] })
    const [customer] = saved.customerId ? await tx.select({ name: customers.name }).from(customers).where(and(
      eq(customers.tenantId, ctx.tenantId), eq(customers.id, saved.customerId),
    )) : []
    return {
      ok: true as const,
      value: {
        vehicleId: saved.id, customerId: saved.customerId ?? '', customerName: customer?.name ?? '',
        make: saved.make, model: saved.model, year: saved.year ?? 0,
        vin: saved.vin ?? '', licensePlate: saved.licensePlate ?? '',
        updatedAt: saved.updatedAt.toISOString(),
      },
    }
  } catch (error) {
    if (isUniqueViolation(error)) return refuse(400, 'INVALID_REQUEST')
    throw error
  }
}

/** The attempt marker of a committed vehicle sale, read from the shared sale row. */
function vehicleAttemptOf(notes: string | null): string | null {
  return notes !== null && notes.startsWith('vehicle-attempt:') ? notes.slice('vehicle-attempt:'.length) : null
}

async function sellVehicle(
  tx: TenantDb, member: LinkedMobileMember, ctx: MobileServicesContext,
  input: MobileServicesInputMap['vehicleSale'],
): Promise<MobileServicesStep<unknown>> {
  if (!(await holdsMobilePermission(tx, member, 'createSales'))) return refuse(403, 'FORBIDDEN')
  if (typeof input.attemptId !== 'string' || input.attemptId.length === 0 || input.attemptId.length > 100) {
    return refuse(400, 'INVALID_REQUEST')
  }
  // The vehicles for sale of the bound branch, locked under the scope read.
  const [inventory] = await tx.select({
    id: vehicleInventory.id, status: vehicleInventory.status, askingPrice: vehicleInventory.askingPrice,
    makeName: vehicleMakes.name, modelName: vehicleModels.name, year: vehicleInventory.year,
    saleId: vehicleInventory.saleId,
  }).from(vehicleInventory).innerJoin(warehouses, and(
    eq(warehouses.tenantId, vehicleInventory.tenantId), eq(warehouses.id, vehicleInventory.warehouseId),
  )).leftJoin(vehicleMakes, eq(vehicleMakes.id, vehicleInventory.makeId))
    .leftJoin(vehicleModels, eq(vehicleModels.id, vehicleInventory.modelId))
    .where(and(
    eq(vehicleInventory.tenantId, ctx.tenantId),
    eq(warehouses.branchId, ctx.branchId),
    eq(vehicleInventory.isActive, true),
    eq(vehicleInventory.id, input.vehicleInventoryId),
  )).for('update', { of: vehicleInventory })
  if (!inventory) return refuse(404, 'NOT_FOUND')
  if (inventory.status === 'sold') {
    // The same attempt replays its committed sale; any other attempt is refused.
    const [sale] = inventory.saleId ? await tx.select({
      id: sales.id, invoiceNo: sales.invoiceNo, notes: sales.notes, total: sales.total, customerId: sales.customerId,
    }).from(sales).where(and(eq(sales.tenantId, ctx.tenantId), eq(sales.id, inventory.saleId))).limit(1) : []
    if (sale && vehicleAttemptOf(sale.notes) === input.attemptId) {
      return {
        ok: true as const,
        value: {
          saleId: sale.id, invoiceNo: sale.invoiceNo, vehicleInventoryId: inventory.id,
          customerId: sale.customerId ?? '', total: sale.total, payment: 'simulated' as const,
        },
      }
    }
    return refuse(409, 'VEHICLE_SOLD')
  }
  if (inventory.status !== 'available') return refuse(409, 'INVALID_STATE')
  const currency = await getTenantCurrency(tx, ctx.tenantId)
  const [customer] = await tx.select({ id: customers.id, name: customers.name, taxExempt: customers.taxExempt })
    .from(customers).where(and(
      eq(customers.tenantId, ctx.tenantId), eq(customers.id, input.customerId), isNull(customers.archivedAt),
    ))
  if (!customer) return refuse(400, 'INVALID_REQUEST')
  // The web rule: the sale takes the asking price of the inventory record.
  if (contractMills(input.askingPrice, currency) === null || (inventory.askingPrice ?? '') !== input.askingPrice) {
    return refuse(400, 'INVALID_REQUEST')
  }
  const askingPrice = inventory.askingPrice as string
  const priced = await recalculateDocumentTax(tx as never, ctx.tenantId,
    [{ itemId: null, lineTotal: askingPrice }],
    { type: 'sales', taxExempt: customer.taxExempt === true, result: 'exact' })
  const invoiceNo = await nextCounterNumber(tx, ctx.tenantId, 'VS')
  const marks = await invoiceMarksFor(tx, { tenantId: ctx.tenantId, writer: 'vehicle_sale', owner: 'legacy' })
  const [sale] = await tx.insert(sales).values(salesInsert({
    tenantId: ctx.tenantId,
    invoiceNo,
    customerId: customer.id,
    customerName: customer.name,
    warehouseId: null,
    branchId: ctx.branchId,
    vehicleDescription: [inventory.year, inventory.makeName, inventory.modelName].filter(Boolean).join(' '),
    subtotal: subMoney(priced.total, priced.totalTax, currency),
    discountAmount: '0',
    taxAmount: priced.totalTax,
    taxBreakdown: priced.taxBreakdown,
    total: priced.total,
    paidAmount: priced.total,
    paymentMethod: 'cash',
    status: 'completed',
    notes: `vehicle-attempt:${input.attemptId}`,
    createdBy: ctx.userId,
    ...marks,
  })).returning()
  await tx.insert(vehicleSaleDetails).values({
    tenantId: ctx.tenantId, saleId: sale.id, vehicleInventoryId: inventory.id, salespersonId: ctx.userId,
  })
  await tx.update(vehicleInventory).set({
    status: 'sold', soldDate: new Date().toISOString().slice(0, 10),
    soldPrice: priced.total, saleId: sale.id, updatedAt: new Date(),
  }).where(and(eq(vehicleInventory.tenantId, ctx.tenantId), eq(vehicleInventory.id, inventory.id)))
  logAndBroadcast(ctx.tenantId, 'vehicle-sale', 'created', sale.id, { branchIds: [ctx.branchId] })
  logAndBroadcast(ctx.tenantId, 'vehicle-inventory', 'updated', inventory.id, { branchIds: [ctx.branchId] })
  return {
    ok: true as const,
    value: {
      saleId: sale.id, invoiceNo: sale.invoiceNo, vehicleInventoryId: inventory.id,
      customerId: customer.id, total: sale.total, payment: 'simulated' as const,
    },
  }
}

// ---------------------------------------------------------------------------
// Dispatch
// ---------------------------------------------------------------------------

/** The input judge of one action: the schema of exactly this action, so the validated input narrows to its handler. */
function hasActionInput<K extends MobileServicesAction>(
  action: K,
  input: unknown,
): input is MobileServicesInputMap[K] {
  return MOBILE_SERVICES_INPUT_SCHEMAS[action].safeParse(input).success
}

/** Runs one PosPayServices v1 action inside the tenant transaction of the bound branch. */
/**
 * The activity each method belongs to (FR-006/017): the salon runs the
 * appointments, the performer-linked service invoices and the product sales;
 * the workshop runs the work orders and keeps the customer vehicle files; the
 * dealership keeps the vehicle files and sells the inventory. A method of
 * another activity refuses before any permission check, any record read and
 * any write.
 */
const ACTION_BUSINESS_TYPES: Record<MobileServicesAction, readonly string[]> = {
  state: ['salon', 'auto_service', 'dealership'],
  appointmentCreate: ['salon'],
  appointmentUpdate: ['salon'],
  appointmentStatus: ['salon'],
  serviceInvoice: ['salon'],
  productSale: ['salon'],
  workOrderCreate: ['auto_service'],
  workOrderUpdate: ['auto_service'],
  workOrderInvoice: ['auto_service'],
  vehicleCreate: ['auto_service', 'dealership'],
  vehicleUpdate: ['auto_service', 'dealership'],
  vehicleSale: ['dealership'],
}

export async function runMobileServicesAction(
  tx: TenantDb,
  member: LinkedMobileMember,
  ctx: MobileServicesContext,
  action: MobileServicesAction,
  input: unknown,
): Promise<MobileServicesStep<unknown>> {
  if (!ACTION_BUSINESS_TYPES[action].includes(member.tenant.businessType)) {
    return refuse(403, 'FORBIDDEN')
  }
  switch (action) {
    case 'state': return readServicesState(tx, member, ctx)
    case 'appointmentCreate': {
      if (!hasActionInput('appointmentCreate', input)) return refuse(400, 'INVALID_REQUEST')
      return createAppointment(tx, member, ctx, input)
    }
    case 'appointmentUpdate': {
      if (!hasActionInput('appointmentUpdate', input)) return refuse(400, 'INVALID_REQUEST')
      return updateAppointment(tx, member, ctx, input)
    }
    case 'appointmentStatus': {
      if (!hasActionInput('appointmentStatus', input)) return refuse(400, 'INVALID_REQUEST')
      return changeAppointmentStatus(tx, member, ctx, input)
    }
    case 'serviceInvoice': {
      if (!hasActionInput('serviceInvoice', input)) return refuse(400, 'INVALID_REQUEST')
      return writeServiceInvoice(tx, member, ctx, input)
    }
    case 'productSale': {
      if (!hasActionInput('productSale', input)) return refuse(400, 'INVALID_REQUEST')
      return writeProductSale(tx, member, ctx, input)
    }
    case 'workOrderCreate': {
      if (!hasActionInput('workOrderCreate', input)) return refuse(400, 'INVALID_REQUEST')
      return createWorkOrder(tx, member, ctx, input)
    }
    case 'workOrderUpdate': {
      if (!hasActionInput('workOrderUpdate', input)) return refuse(400, 'INVALID_REQUEST')
      return updateWorkOrder(tx, member, ctx, input)
    }
    case 'workOrderInvoice': {
      if (!hasActionInput('workOrderInvoice', input)) return refuse(400, 'INVALID_REQUEST')
      return invoiceWorkOrder(tx, member, ctx, input)
    }
    case 'vehicleCreate': {
      if (!hasActionInput('vehicleCreate', input)) return refuse(400, 'INVALID_REQUEST')
      return createVehicle(tx, member, ctx, input)
    }
    case 'vehicleUpdate': {
      if (!hasActionInput('vehicleUpdate', input)) return refuse(400, 'INVALID_REQUEST')
      return updateVehicle(tx, member, ctx, input)
    }
    case 'vehicleSale': {
      if (!hasActionInput('vehicleSale', input)) return refuse(400, 'INVALID_REQUEST')
      return sellVehicle(tx, member, ctx, input)
    }
  }
}
