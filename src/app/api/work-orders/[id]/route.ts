import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { branches, workOrders, workOrderParts, appointments, insuranceEstimateItems, insuranceEstimates, stockMovements, vehicleInspections, sales, payments, customers, vehicles, costCenters, customerCreditTransactions, warehouseStock, warehouses, workOrderAssignmentHistory, users, heldSales, files, workOrderServices } from '@/lib/db/schema'
import { eq, and, sql, inArray, or, type SQL } from 'drizzle-orm'
import { requirePermission } from '@/lib/auth/roles'
import { deleteWorkOrderInspectionFiles } from '@/lib/utils/file-cleanup'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { flushEffects, withDeferredEffects } from '@/lib/effects/scope'
import { triggerNotification } from '@/lib/notifications/auto-trigger'
import { logError } from '@/lib/ai/error-logger'
import { planGLReversals, reverseGLEntries } from '@/lib/accounting/gl'
import { postVoidToGL } from '@/lib/accounting/auto-post'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { updateWorkOrderSchema } from '@/lib/validation/schemas/work-orders'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { MoneyRangeError, MoneyScaleError, compareMoney, toDbAmount } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { assertNoActiveAccountingAllocations, prepareSaleVoid, SaleHasAccountingAllocationsError, SpentOverpaymentError } from '@/lib/accounting/void-sale-credit'
import { reverseSaleLoyalty } from '@/lib/accounting/void-sale-loyalty'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import { branchOfWarehouse, currentBranchOfWarehouse, assertStampsAgree } from '@/lib/branches/writers'
import { stockMovementInsert } from '@/lib/branches/inserts'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { errorResponse } from '@/lib/errors/response'
import { assertRowFoundInScope, assertRowInScope, branchFilter, requireBranchAccess, requireCompanyScreen, scopeOf, visibleRow, warehouseBranchFilter } from '@/lib/branches/scope'
import {
  lockInvoicePaymentSet,
  refuseUnlinkedCancellation,
  resolveWorkOrderCancellationTarget,
  WorkOrderCancellationError,
} from '@/lib/commissions/cancellation'
import {
  assertNoActiveReturn,
  postSalonReversals,
  prepareSalonVoidReversals,
  SalonReversalError,
} from '@/lib/commissions/reversals'
import { sampleOperationClock } from '@/lib/commissions/posting-rules'
import {
  assertReferencesAvailable,
  normalizeReferenceId,
  referenceErrorResponse,
  ReferenceUnavailableError,
  type TenantReference,
} from '@/lib/validation/tenant-references'
import { hasForeignFileDependencies, hasForeignInspectionChildren } from '@/lib/validation/ownership-checks'
import { resolveAttachmentBranch } from '@/lib/files/attachment-access'
import { deleteObjectIfUnreferenced } from '@/lib/files/storage-lifecycle'
import { releaseDocumentFiles } from '@/lib/utils/file-cleanup'
import { readHeldLineBaseMills } from '@/lib/uom/availability'
import { uomError } from '@/lib/uom/errors'
import { uomErrorResponse } from '@/lib/uom/http'
import { parseAggregateBaseQuantityMills, parseBaseQuantityText } from '@/lib/uom/quantity'
import { WORK_ORDER_RESERVING_STATUSES } from '@/lib/sales/stock-reservations'

/**
 * The estimates that are the parents of the rows this request consumes.
 *
 * Spec 007, review round 2 (CB-R2-02): the estimate of a converted line is
 * a parent of that line, even when the estimate itself points at another
 * work order. The parent is locked before the lines, so two writers of the
 * same estimate never meet on the two locks in the opposite order.
 */
function parentEstimateIds(
  linkedEstimates: Array<{ id: string }>,
  convertedLines: Array<{ estimateId: string }>,
): string[] {
  const ids = new Set<string>()
  for (const estimate of linkedEstimates) ids.add(estimate.id)
  for (const line of convertedLines) ids.add(line.estimateId)
  return [...ids]
}

/**
 * The availability of the supplied references, checked WITHOUT a row lock.
 *
 * It is the check `assertReferencesAvailable` makes — the row exists, it belongs
 * to the tenant of the request, and it is inside the branch scope where the kind
 * is branch dependent — with the row locks left out. This route needs it for the
 * answers that come before any row is locked (review round 1, P2-a): the refusal
 * of an unavailable reference keeps the place it has in the order of the answers,
 * and a cancellation that is refused for an unlinked invoice locks no customer,
 * no user and no sale.
 *
 * The rows are locked further down by `assertReferencesAvailable`, which is the
 * check that decides what the request may write. Only the kinds this route
 * supplies are read here; the validator covers every kind.
 */
async function assertSuppliedReferencesAvailableUnlocked(
  tx: TenantDb,
  session: TenantSessionContext,
  refs: readonly TenantReference[],
): Promise<void> {
  if (refs.length === 0) return
  const tenantId = session.user.tenantId
  const scope = scopeOf(session)

  /** The ids of one kind, in the canonical form, without duplicates. */
  const idsOf = (kind: TenantReference['kind']): string[] => {
    const ids = new Set<string>()
    for (const ref of refs) {
      if (ref.kind !== kind) continue
      const id = normalizeReferenceId(ref.id)
      // An identifier that is not a uuid can never match a row: it is refused
      // here as the validator refuses it, instead of reaching the database.
      if (!id) throw new ReferenceUnavailableError()
      ids.add(id)
    }
    return [...ids].sort()
  }

  /** Every id of the kind is answered by a row of the table. */
  const assertEveryIdFound = (rows: ReadonlyArray<{ id: string }>, ids: readonly string[]): void => {
    if (rows.length !== ids.length) throw new ReferenceUnavailableError()
  }

  const customerIds = idsOf('customer')
  if (customerIds.length > 0) {
    const rows = await tx
      .select({ id: customers.id })
      .from(customers)
      .where(and(eq(customers.tenantId, tenantId), inArray(customers.id, customerIds)))
    assertEveryIdFound(rows, customerIds)
  }

  const vehicleIds = idsOf('vehicle')
  if (vehicleIds.length > 0) {
    const rows = await tx
      .select({ id: vehicles.id })
      .from(vehicles)
      .where(and(eq(vehicles.tenantId, tenantId), inArray(vehicles.id, vehicleIds)))
    assertEveryIdFound(rows, vehicleIds)
  }

  const userIds = idsOf('user')
  if (userIds.length > 0) {
    const rows = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.tenantId, tenantId), inArray(users.id, userIds)))
    assertEveryIdFound(rows, userIds)
  }

  const costCenterIds = idsOf('costCenter')
  if (costCenterIds.length > 0) {
    const rows = await tx
      .select({ id: costCenters.id })
      .from(costCenters)
      .where(and(eq(costCenters.tenantId, tenantId), inArray(costCenters.id, costCenterIds)))
    assertEveryIdFound(rows, costCenterIds)
  }

  // A stock location and an invoice are branch dependent: the stamp of the row
  // answers the scope, as it does in the validator.
  const warehouseIds = idsOf('warehouse')
  if (warehouseIds.length > 0) {
    const rows = await tx
      .select({ id: warehouses.id })
      .from(warehouses)
      .where(and(
        eq(warehouses.tenantId, tenantId),
        inArray(warehouses.id, warehouseIds),
        branchFilter(scope, warehouses.branchId),
      ))
    assertEveryIdFound(rows, warehouseIds)
  }

  const saleIds = idsOf('sale')
  if (saleIds.length > 0) {
    const rows = await tx
      .select({ id: sales.id })
      .from(sales)
      .where(and(
        eq(sales.tenantId, tenantId),
        inArray(sales.id, saleIds),
        branchFilter(scope, sales.branchId),
      ))
    assertEveryIdFound(rows, saleIds)
  }
}

// Issue #24: Expanded workflow with intermediate states
const validStatusTransitions: Record<string, string[]> = {
  draft: ['confirmed', 'cancelled'],
  confirmed: ['in_progress', 'cancelled'],
  in_progress: ['completed', 'cancelled'], // Goes to invoiced via invoice endpoint only
  completed: ['cancelled'],
  invoiced: ['cancelled'], // Can cancel invoiced work orders (will void sale and payments)
  cancelled: [], // Terminal state
}

// GET single work order
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageWorkOrders')
    if (permError) return permError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

    // Execute with RLS tenant context
    return await withTenant(session, async (tenantDb) => {
      const tenantId = session.user.tenantId
      const workOrder = await tenantDb.query.workOrders.findFirst({
        where: and(eq(workOrders.id, id), eq(workOrders.tenantId, tenantId)),
        with: {
          customer: true,
          vehicle: {
            with: {
              vehicleType: true,
            },
          },
          warehouse: true,
          assignedUser: { columns: { id: true, fullName: true, email: true, role: true } },
          createdByUser: { columns: { id: true, fullName: true, email: true, role: true } },
          services: {
            where: eq(workOrderServices.tenantId, tenantId),
            with: {
              serviceType: true,
              technician: { columns: { id: true, fullName: true, email: true, role: true } },
            },
          },
          parts: {
            where: eq(workOrderParts.tenantId, tenantId),
            with: {
              item: true,
            },
          },
        },
      })

      // Station 1.9, K9: a work order of another branch is answered like a
      // work order that does not exist.
      if (!workOrder || !visibleRow(scopeOf(session), workOrder)) {
        return NextResponse.json({ error: 'Work order not found' }, { status: 404 })
      }

      const [branch] = await tenantDb.select({ timezone: branches.timezone })
        .from(branches)
        .where(and(eq(branches.id, workOrder.branchId), eq(branches.tenantId, tenantId)))
      const currencyCode = await getTenantCurrency(tenantDb, tenantId)
      const printableWorkOrder = { ...workOrder, branchTimeZone: branch?.timezone ?? null, currencyCode }

      // Enrich parts with availableStock (computed from warehouseStock + reservations)
      const stockItemIds = workOrder.parts
        .filter(p => p.item?.trackStock && p.itemId)
        .map(p => p.itemId as string)

      if (stockItemIds.length === 0) {
        return NextResponse.json(printableWorkOrder)
      }

      const warehouseId = workOrder.warehouseId

      // 1. Get warehouse stock and its persistent reservation (batch), in
      // exact base mills. The persistent reservation of a stock location is
      // one balance that already includes the outbound transfers reserved
      // there (8G), so it is counted once and the transfers are not read a
      // second time.
      const scopedWarehouseBranches = warehouseBranchFilter(scopeOf(session), warehouses.branchId)
      const currentStockMills = new Map<string, bigint>()
      const reservedMills = new Map<string, bigint>()
      const addReservedMills = (itemId: string, mills: bigint): void => {
        const current = reservedMills.get(itemId) ?? BigInt(0)
        reservedMills.set(itemId, current + mills)
      }
      if (warehouseId) {
        const stockData = await tenantDb
          .select({
            itemId: warehouseStock.itemId,
            currentStock: warehouseStock.currentStock,
            reservedStock: warehouseStock.reservedStock,
          })
          .from(warehouseStock)
          .leftJoin(warehouses, and(eq(warehouseStock.warehouseId, warehouses.id), eq(warehouses.tenantId, tenantId)))
          .where(and(
            eq(warehouseStock.tenantId, tenantId),
            eq(warehouseStock.warehouseId, warehouseId),
            inArray(warehouseStock.itemId, stockItemIds),
            scopedWarehouseBranches
          ))
        for (const s of stockData) {
          currentStockMills.set(s.itemId, parseBaseQuantityText(s.currentStock).mills)
          addReservedMills(s.itemId, parseBaseQuantityText(s.reservedStock, { allowNegative: false }).mills)
        }
      } else {
        // Station 1.9b, review round 2 (finding 3): without a stock location the
        // stock was summed across every warehouse of the company, so the answer
        // of a scoped person carried the stock of the branches outside their
        // scope. A scoped person reads the warehouses of their own branches only.
        // Every row is validated by itself (the single-row storage bound) and the
        // sums accumulate as unbounded bigints, so a sum of many rows never
        // fails the bound of one row.
        const stockData = await tenantDb
          .select({
            itemId: warehouseStock.itemId,
            currentStock: warehouseStock.currentStock,
            reservedStock: warehouseStock.reservedStock,
          })
          .from(warehouseStock)
          .leftJoin(warehouses, and(eq(warehouseStock.warehouseId, warehouses.id), eq(warehouses.tenantId, tenantId)))
          .where(and(
            eq(warehouseStock.tenantId, tenantId),
            inArray(warehouseStock.itemId, stockItemIds),
            scopedWarehouseBranches
          ))
        for (const s of stockData) {
          currentStockMills.set(s.itemId, (currentStockMills.get(s.itemId) ?? BigInt(0)) + parseBaseQuantityText(s.currentStock).mills)
          addReservedMills(s.itemId, parseBaseQuantityText(s.reservedStock, { allowNegative: false }).mills)
        }
      }

      // 2. Reservations from OTHER work orders (this one is excluded as a
      // whole, so its repeated lines of the same item never reserve twice).
      // The parts of every ACTIVE work order — draft included — stay
      // committed until the invoice consumes the stock or the cancellation
      // releases it, so a competing draft of another order holds the same
      // stock this one competes for (WORK_ORDER_RESERVING_STATUSES, T071
      // §5.4, FR-044 AC-4).
      const woReservedWhere = and(
        inArray(workOrderParts.itemId, stockItemIds),
        inArray(workOrders.status, [...WORK_ORDER_RESERVING_STATUSES]),
        warehouseId ? eq(workOrders.warehouseId, warehouseId) : undefined,
        sql`${workOrders.id} != ${id}`,
        // Station 1.9b: a scoped person sees the reservations of their own
        // branches only.
        branchFilter(scopeOf(session), workOrders.branchId),
      )
      const woReserved = await tenantDb
        .select({
          itemId: workOrderParts.itemId,
          reservedQty: sql<string>`COALESCE(SUM(CAST(${workOrderParts.quantity} AS DECIMAL)), 0)`,
        })
        .from(workOrderParts)
        .innerJoin(workOrders, and(eq(workOrderParts.workOrderId, workOrders.id), eq(workOrders.tenantId, tenantId)))
        .where(and(eq(workOrderParts.tenantId, tenantId), woReservedWhere))
        .groupBy(workOrderParts.itemId)
      for (const r of woReserved) {
        addReservedMills(r.itemId, parseAggregateBaseQuantityMills(r.reservedQty, { allowNegative: false }))
      }

      // 3. Reservations from held sales
      const heldSalesWhere = and(
        eq(heldSales.tenantId, tenantId),
        warehouseId ? eq(heldSales.warehouseId, warehouseId) : undefined,
        sql`${heldSales.expiresAt} > NOW()`,
        // Station 1.9b: a scoped person sees the holds of their own branches
        // only.
        branchFilter(scopeOf(session), heldSales.branchId),
      )
      const heldSalesData = await tenantDb.query.heldSales.findMany({ where: heldSalesWhere })
      for (const held of heldSalesData) {
        const cartItems = held.cartItems as unknown
        if (!Array.isArray(cartItems)) {
          throw uomError('UOM_SNAPSHOT_INVALID', 'The held cart items must be an array')
        }
        for (const ci of cartItems) {
          if (typeof ci !== 'object' || ci === null || Array.isArray(ci)) {
            throw uomError('UOM_SNAPSHOT_INVALID', 'The held line must be an object')
          }
          const itemId = ci.itemId
          if (typeof itemId !== 'string' || itemId.length === 0) continue
          // The identifiers of the parts of the work order are the
          // identifiers of the database (lower case), so a held line that
          // spells its item in another letter case is still a reservation of
          // that item.
          const itemKey = itemId.toLowerCase()
          if (!stockItemIds.includes(itemKey)) continue
          addReservedMills(itemKey, readHeldLineBaseMills(ci))
        }
      }

      // 4. Reservations from estimates with holdStock
      const estReservedWhere = and(
        inArray(insuranceEstimateItems.itemId, stockItemIds),
        eq(insuranceEstimates.holdStock, true),
        warehouseId ? eq(insuranceEstimates.warehouseId, warehouseId) : undefined,
        sql`${insuranceEstimates.status} NOT IN ('cancelled', 'work_order_created')`,
        sql`${insuranceEstimateItems.itemId} IS NOT NULL`,
        // Station 1.9b, review round 2 (finding 3): the reservations of the
        // estimates of the stock locations of the other branches are not
        // part of the available stock of a scoped person.
        scopedWarehouseBranches
          ? inArray(
              insuranceEstimates.id,
              tenantDb.select({ id: insuranceEstimates.id })
                .from(insuranceEstimates)
                .leftJoin(warehouses, and(eq(insuranceEstimates.warehouseId, warehouses.id), eq(warehouses.tenantId, tenantId)))
                .where(and(scopedWarehouseBranches, eq(insuranceEstimates.tenantId, tenantId)))
            )
          : undefined
      )
      const estReserved = await tenantDb
        .select({
          itemId: insuranceEstimateItems.itemId,
          reservedQty: sql<string>`COALESCE(SUM(CAST(${insuranceEstimateItems.quantity} AS DECIMAL)), 0)`,
        })
        .from(insuranceEstimateItems)
        .innerJoin(insuranceEstimates, and(eq(insuranceEstimateItems.estimateId, insuranceEstimates.id), eq(insuranceEstimates.tenantId, tenantId)))
        .where(and(eq(insuranceEstimateItems.tenantId, tenantId), estReservedWhere))
        .groupBy(insuranceEstimateItems.itemId)
      for (const r of estReserved) {
        if (r.itemId) {
          addReservedMills(r.itemId, parseAggregateBaseQuantityMills(r.reservedQty, { allowNegative: false }))
        }
      }

      // Attach availableStock to each part's item, clamped at zero, from the
      // exact base-mill balances read above.
      const enrichedParts = workOrder.parts.map(p => {
        const currentMills = p.itemId ? (currentStockMills.get(p.itemId) ?? BigInt(0)) : BigInt(0)
        const partReservedMills = p.itemId ? (reservedMills.get(p.itemId) ?? BigInt(0)) : BigInt(0)
        const availableMills = currentMills > partReservedMills ? currentMills - partReservedMills : BigInt(0)
        return {
          ...p,
          item: p.item ? {
            ...p.item,
            availableStock: String(Number(availableMills) / 1000),
            currentStock: String(Number(currentMills) / 1000),
          } : p.item,
        }
      })

      return NextResponse.json({ ...printableWorkOrder, parts: enrichedParts })
    })
  } catch (error) {
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal

    // T071 §5.4: a stored balance or a held line that is not a valid decimal
    // is the stable refusal of the shared reader, never a 500.
    const uomRefusal = uomErrorResponse(error)
    if (uomRefusal) return uomRefusal

    logError('api/work-orders/[id]', error)
    return NextResponse.json({ error: 'Failed to fetch work order' }, { status: 500 })
  }
}

type WorkOrderPutOutcome = {
  response: NextResponse
  notification?: {
    event: 'work_order_completed' | 'work_order_invoiced'
    context: Parameters<typeof triggerNotification>[2]
  }
}

// PUT update work order
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // W8: Check permission
    const permError = requirePermission(session, 'manageWorkOrders')
    if (permError) return permError

    // Resolve valid user ID (session.user.id may be accountId for stale JWTs)
    const userId = await resolveUserIdRequired(session)

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data
    // Execute with RLS tenant context. The broadcasts raised inside are queued
    // and run only after the transaction committed and the response is a success.
    const outcome = await withDeferredEffects(() => withTenant<WorkOrderPutOutcome>(session, async (tenantDb) => {
      // The currency of the tenant decides the number of decimals of every amount below.
      const currency = await getTenantCurrency(tenantDb, session.user.tenantId)

      // Use transaction with FOR UPDATE to prevent TOCTOU race condition
      const result = await tenantDb.transaction(async (tx) => {
      // Spec 007, review round 3, finding CX-R3-04: the body of the request
      // is read before the locks, because the status it carries decides
      // which rows the request locks.
      const parsed = await validateBody(request, updateWorkOrderSchema)
      if (!parsed.success) return { error: parsed.response }
      const { customerId, vehicleId, status, priority, odometerIn, customerComplaint, diagnosis, assignedTo, warehouseId, costCenterId, cancellationReason, expectedUpdatedAt, estimateAction, appointmentAction, assignmentReason } = parsed.data

      // The estimates that name this work order are locked BEFORE the work
      // order itself, when the request cancels it: the cancellation releases
      // the links of the estimate, and the conversion of an estimate locks
      // the estimate first. The two requests met on the two locks in the
      // opposite order, and PostgreSQL answered one of them with 40P01.
      if (status === 'cancelled') {
        const cancelEstimateRows = await tx
          .select({ id: insuranceEstimates.id })
          .from(insuranceEstimates)
          .where(and(
            eq(insuranceEstimates.tenantId, session.user.tenantId),
            or(
              eq(insuranceEstimates.workOrderId, id),
              sql`${id}::uuid = ANY(${insuranceEstimates.workOrderIds})`,
            ),
          ))
        const cancelLineRows = await tx
          .select({ id: insuranceEstimateItems.id, estimateId: insuranceEstimateItems.estimateId })
          .from(insuranceEstimateItems)
          .where(and(
            eq(insuranceEstimateItems.convertedToWorkOrderId, id),
            eq(insuranceEstimateItems.tenantId, session.user.tenantId),
          ))
        const cancelEstimateIds = parentEstimateIds(cancelEstimateRows, cancelLineRows)
        if (cancelEstimateIds.length > 0) {
          await tx
            .select({ id: insuranceEstimates.id })
            .from(insuranceEstimates)
            .where(and(
              eq(insuranceEstimates.tenantId, session.user.tenantId),
              inArray(insuranceEstimates.id, cancelEstimateIds),
            ))
            .orderBy(insuranceEstimates.id)
            .for('update')
        }
      }

        // Lock and get current work order to validate status transition (RLS scopes the query)
        const [currentWorkOrder] = await tx
          .select()
          .from(workOrders)
          .where(and(eq(workOrders.id, id), eq(workOrders.tenantId, session.user.tenantId)))
          .for('update')

      // Station 1.9b, B27: fail when RLS hides the work order.
      assertRowFoundInScope(scopeOf(session), currentWorkOrder)

      // Spec 007 (WSR-012): every relationship this update supplies, and the
      // previous assignee the assignment history copies, has to be available
      // to this request before anything is read from them or written.
      const supplied: TenantReference[] = []
      // A cancellation voids the invoice of the work order and reverses the
      // credit of its customer, so a customer this request may write is locked
      // for update here, at its first read: the cancellation pass below never
      // upgrades a lock this transaction already holds.
      if (customerId) {
        supplied.push(
          status === 'cancelled'
            ? { kind: 'customer', id: customerId, lock: 'update' }
            : { kind: 'customer', id: customerId },
        )
      }
      if (vehicleId) supplied.push({ kind: 'vehicle', id: vehicleId })
      if (warehouseId) supplied.push({ kind: 'warehouse', id: warehouseId })
      if (assignedTo) supplied.push({ kind: 'user', id: assignedTo })
      if (costCenterId) supplied.push({ kind: 'costCenter', id: costCenterId })
      if (assignedTo !== undefined && currentWorkOrder.assignedTo) {
        supplied.push({ kind: 'user', id: currentWorkOrder.assignedTo })
      }

      // Spec 007 (T043): the relationships a transition or a cancellation
      // consumes belong to the same set: the customer and the vehicle a
      // completion or an invoicing notifies, and the stored invoice a
      // cancellation voids.
      if (status === 'completed' || status === 'invoiced') {
        const notifiedCustomerId = customerId !== undefined ? customerId : currentWorkOrder.customerId
        const notifiedVehicleId = vehicleId !== undefined ? vehicleId : currentWorkOrder.vehicleId
        if (notifiedCustomerId) supplied.push({ kind: 'customer', id: notifiedCustomerId })
        if (notifiedVehicleId) supplied.push({ kind: 'vehicle', id: notifiedVehicleId })
      }
      if (status === 'cancelled' && currentWorkOrder.status === 'invoiced' && currentWorkOrder.saleId) {
        // The invoice is voided by this request, so it is locked for update at
        // its first read.
        supplied.push({ kind: 'sale', id: currentWorkOrder.saleId, lock: 'update' })
      }

      // WO-CANCEL-TWO-CUSTOMERS: the cancellation of an invoiced work order
      // locks TWO customers: the one the body supplies and the one of the
      // invoice it voids. They used to be locked one after the other (the body
      // customer here, the customer of the invoice later, in prepareSaleVoid),
      // so two cancellations whose invoices belong to the crossed customers
      // waited on each other and PostgreSQL answered one of them with 40P01.
      //
      // The customer of the invoice is read here WITHOUT a lock — the row of
      // the work order is already locked FOR UPDATE above, so no second
      // cancellation of THIS order can be between its own two reads — and is
      // added to the SAME reference list: loadSimpleKinds locks every customer
      // of one request in ONE statement, ordered by id, and locks the sale of
      // the request BEFORE its customers
      // (src/lib/validation/tenant-references.ts).
      //
      // Review round 1 (P3): the candidate set is the candidate set of
      // resolveWorkOrderCancellationTarget (src/lib/commissions/cancellation.ts):
      // the stored link when it is populated, with the identity that resolver
      // verifies (this work order, this branch, not a return), or, without a
      // stored link, the originals of this work order, voided ones included.
      // More than one candidate is ambiguous and nothing extra is locked.
      //
      // Review round 1 (P1): without a stored link the invoice is named here
      // as well, so that it is locked BEFORE the customers, like every writer
      // of an invoice does.
      //
      // Review round 1 (P2): the LEFT JOIN keeps the refusals of the route as
      // they are. A customer row this request cannot see is not named as a
      // reference, so it never turns into a new 400, and the guard below
      // refuses an invoice whose customer is not the one that was locked.
      let preReadInvoiceFound = false
      let preReadSaleCustomerId: string | null = null
      // LOCK-WO-CANCEL-NOLINK: the request is refused further down, after the
      // checks that take no lock and after the unlocked availability check.
      let unlinkedCancellation = false
      if (status === 'cancelled' && currentWorkOrder.status === 'invoiced') {
        const preReadFilters: Array<SQL | undefined> = [
          eq(sales.tenantId, session.user.tenantId),
          eq(sales.workOrderId, id),
          eq(sales.isReturn, false),
          branchFilter(scopeOf(session), sales.branchId),
        ]
        if (currentWorkOrder.saleId) {
          preReadFilters.push(eq(sales.id, currentWorkOrder.saleId), eq(sales.branchId, currentWorkOrder.branchId))
        }
        const preReadRows = await tx
          .select({
            id: sales.id,
            customerId: sales.customerId,
            branchId: sales.branchId,
            customerRowId: customers.id,
          })
          .from(sales)
          .leftJoin(customers, and(eq(customers.id, sales.customerId), eq(customers.tenantId, sales.tenantId)))
          .where(and(...preReadFilters))
          .limit(2)
        const preReadInvoice = preReadRows.length === 1 && preReadRows[0].branchId === currentWorkOrder.branchId
          ? preReadRows[0]
          : null
        // Review round 2 (P2): without a stored link the invoice is named even
        // when its branch is not the branch of the work order, so it is locked
        // BEFORE the customers in that case too. The row passed the tenant
        // filter and branchFilter(scope) above, so naming it cannot add a
        // refusal of the validator, and resolveWorkOrderCancellationTarget
        // still refuses it with WORK_ORDER_LINK_INVALID. The customer
        // reference and the CONFLICT guard stay tied to the invoice of the
        // branch of the work order, as they are now.
        if (!currentWorkOrder.saleId && preReadRows.length === 1) {
          supplied.push({ kind: 'sale', id: preReadRows[0].id, lock: 'update' })
        }
        if (preReadInvoice) {
          preReadInvoiceFound = true
          preReadSaleCustomerId = preReadInvoice.customerId
          if (preReadInvoice.customerId && preReadInvoice.customerRowId) {
            supplied.push({ kind: 'customer', id: preReadInvoice.customerId, lock: 'update' })
          }
        }
        // LOCK-WO-CANCEL-NOLINK: an invoiced work order whose stored link is
        // empty and whose branch-filtered pre-read found NO invoice is refused
        // WITHOUT a row lock, further down, after the checks that take none. On
        // the old order this request locked the customer of its body and only
        // then asked the resolver for an invoice it cannot reach, so it met the
        // void of an invoice (sale, then customers) on the two locks in the
        // opposite order. The pre-read is NOT widened: the refusal is the one
        // resolveWorkOrderCancellationTarget gives for the same rows, decided
        // without its lock.
        unlinkedCancellation = !currentWorkOrder.saleId && preReadRows.length === 0
      }

      // Review round 1, P2-a: the availability of the supplied references is
      // checked WITHOUT a lock here, so the refusal of an unavailable reference
      // keeps the place it has in the order of the answers of this route and no
      // row is locked for a request that is refused further down. The rows are
      // locked by assertReferencesAvailable after that refusal.
      await assertSuppliedReferencesAvailableUnlocked(tx as unknown as TenantDb, session, supplied)

      // Optimistic locking - check if record was modified since client fetched it
      if (expectedUpdatedAt) {
        const clientUpdatedAt = new Date(expectedUpdatedAt).getTime()
        const serverUpdatedAt = currentWorkOrder.updatedAt ? new Date(currentWorkOrder.updatedAt).getTime() : 0
        if (serverUpdatedAt > clientUpdatedAt) {
          throw new Error('CONFLICT')
        }
      }

      // W5: Validate status transitions
      if (status && status !== currentWorkOrder.status) {
        const allowedTransitions = validStatusTransitions[currentWorkOrder.status] || []
        if (!allowedTransitions.includes(status)) {
          throw new Error(`INVALID_TRANSITION:Cannot change status from '${currentWorkOrder.status}' to '${status}'. Allowed: ${allowedTransitions.join(', ') || 'none (terminal state)'}`)
        }
      }

      // Validate warehouse change
      if (warehouseId !== undefined && warehouseId !== currentWorkOrder.warehouseId) {
        // Only allow warehouse change when in draft status
        if (currentWorkOrder.status !== 'draft') {
          throw new Error('WAREHOUSE_CHANGE_NOT_ALLOWED:Cannot change warehouse after work order is confirmed')
        }
        // Check if parts exist - cannot change warehouse if parts have been added
        const existingParts = await tx.query.workOrderParts.findMany({
          where: and(eq(workOrderParts.workOrderId, id), eq(workOrderParts.tenantId, session.user.tenantId)),
          columns: { id: true },
          limit: 1,
        })
        if (existingParts.length > 0) {
          throw new Error('WAREHOUSE_CHANGE_NOT_ALLOWED:Cannot change warehouse after parts have been added')
        }

        // Station 1.8: a stock location may only be replaced by one on the
        // branch of the work order itself. A draft cannot be moved to
        // another branch either. A work order without a stock location
        // keeps the branch it was stamped with, so there is nothing to
        // compare here.
        if (warehouseId) {
          const warehouseBranchId = await branchOfWarehouse(
            tx as unknown as TenantDb,
            session.user.tenantId,
            warehouseId
          )
          assertStampsAgree(
            currentWorkOrder.branchId,
            warehouseBranchId,
            'The stock location of this work order belongs to another branch than the work order itself.'
          )
        }
      }

      // Review round 1, P2-a: the refusal of an unlinked cancellation comes
      // after the checks that take no lock (the optimistic locking, the
      // transitions, the stock location) and after the unlocked availability
      // check, so those answers keep the order they had; it still takes no row
      // lock on a customer, a user or a sale. The rows of the references are
      // locked right after it, before anything is written.
      if (unlinkedCancellation) {
        await refuseUnlinkedCancellation(
          tx as unknown as TenantDb,
          { id, tenantId: session.user.tenantId, branchId: currentWorkOrder.branchId },
          scopeOf(session),
        )
      }
      await assertReferencesAvailable(tx as unknown as TenantDb, session, supplied)

      // Update customer/vehicle snapshots when IDs change
      let customerNameSnapshot: string | null | undefined = undefined
      if (customerId !== undefined) {
        if (customerId) {
          const cust = await tx.query.customers.findFirst({ where: and(eq(customers.id, customerId), eq(customers.tenantId, session.user.tenantId)) })
          customerNameSnapshot = cust?.name || null
        } else {
          customerNameSnapshot = null
        }
      }
      let vehiclePlateSnapshot: string | null | undefined = undefined
      let vehicleDescSnapshot: string | null | undefined = undefined
      if (vehicleId !== undefined) {
        if (vehicleId) {
          const veh = await tx.query.vehicles.findFirst({ where: and(eq(vehicles.id, vehicleId), eq(vehicles.tenantId, session.user.tenantId)) })
          vehiclePlateSnapshot = veh?.licensePlate || null
          vehicleDescSnapshot = veh ? [veh.year, veh.make, veh.model].filter(Boolean).join(' ') : null
        } else {
          vehiclePlateSnapshot = null
          vehicleDescSnapshot = null
        }
      }

      let sale: typeof sales.$inferSelect | undefined
      let eventTime: Date | undefined
      let preparedVoid: Awaited<ReturnType<typeof prepareSalonVoidReversals>> = null
      // Spec 007, review round 1 (R1-09): the payments of the invoice that
      // the cancellation voids, verified against the scope of the person.
      let verifiedPaymentIds: string[] = []
      if (status === 'cancelled' && currentWorkOrder.status === 'invoiced') {
        // Station 4.5: a return can share the work order ID. Resolve the original
        // from the locked work order before checking for active returns.
        sale = await resolveWorkOrderCancellationTarget(tx, currentWorkOrder, scopeOf(session))
        // WO-CANCEL-TWO-CUSTOMERS, review round 1 (P2): the customer of the
        // invoice was locked together with the customer of the body, from a
        // read that was not locked. The invoice itself is locked FOR UPDATE
        // now, so its customer cannot change any more: an invoice this
        // transaction did not read, or a customer that is not the one it
        // locked (a customer that appeared on an invoice that had none), is a
        // concurrent change, and the request is refused with the conflict
        // answer of the route (409) instead of locking a row that was never
        // ordered. A void invoice locks no customer at all, so it is not a
        // conflict.
        if (sale.status !== 'void' && (!preReadInvoiceFound || sale.customerId !== preReadSaleCustomerId)) {
          throw new Error('CONFLICT')
        }
        if (sale.status !== 'void') {
          // R1-09: the money tables carry a restrictive branch policy, so a
          // payment of another branch disappears from the set the cancellation
          // verifies and from the update that voids it, while the invoice is
          // voided around it. The set of the invoice is read with the branch
          // scope lifted, inside this transaction and before the first
          // financial effect, and a payment outside the scope of the person
          // refuses the whole operation: nothing is written at all.
          verifiedPaymentIds = await lockInvoicePaymentSet(
            tx,
            sale.id,
            session.user.tenantId,
            scopeOf(session),
          )
          await assertNoActiveReturn(tx, { tenantId: session.user.tenantId, originalSaleId: sale.id })
        }
      }
      const saleAlreadyVoided = sale?.status === 'void'
      const { customer, creditReversal } = sale && !saleAlreadyVoided
        ? await prepareSaleVoid(scopeOf(session), tx, sale, currency)
        : { customer: undefined, creditReversal: null }
      if (sale && !saleAlreadyVoided) {
        // Owner decision 06.07: the same guard as the direct void of an
        // invoice blocks the work-order cancellation while an allocation is active.
        // The read-only salon reversal preparation runs after the guards, as on
        // the direct void, so an integrity refusal never hides the active guard.
        await assertNoActiveAccountingAllocations(tx, sale)
        const instant = await sampleOperationClock(tx)
        eventTime = new Date(instant)
        preparedVoid = await prepareSalonVoidReversals(tx, sale, instant)
      }

      // Spec 007 (T043): the rows a cancellation consumes are validated against
      // the resolved invoice before the first write: the invoice itself, its
      // payments and its customer, the stock location and the part items of the
      // restored stock, the linked appointments, the linked estimates and the
      // converted estimate lines.
      const cancellationConsumed: TenantReference[] = []
      if (status === 'cancelled') {
        if (sale) {
          // Every row this cancellation writes is locked for update: the
          // invoice, its customer and its payments.
          cancellationConsumed.push({ kind: 'sale', id: sale.id, lock: 'update' })
          if (!saleAlreadyVoided) {
            if (sale.customerId) {
              cancellationConsumed.push({ kind: 'customer', id: sale.customerId, lock: 'update' })
            }
            // Spec 007, review round 1 (R1-09): the set of the payments is
            // the set the check above verified and locked, not a read that the
            // branch policy of the person could shorten.
            for (const paymentId of verifiedPaymentIds) {
              cancellationConsumed.push({ kind: 'payment', id: paymentId, saleId: sale.id, lock: 'update' })
            }
          }
        }
        if (currentWorkOrder.status === 'invoiced' && !saleAlreadyVoided) {
          if (currentWorkOrder.warehouseId) {
            cancellationConsumed.push({ kind: 'warehouse', id: currentWorkOrder.warehouseId })
          }
          const restoredParts = await tx
            .select({ itemId: workOrderParts.itemId })
            .from(workOrderParts)
            .where(and(eq(workOrderParts.workOrderId, id), eq(workOrderParts.tenantId, session.user.tenantId)))
          for (const part of restoredParts) {
            if (part.itemId) cancellationConsumed.push({ kind: 'item', id: part.itemId })
          }
        }
        const linkedAppointmentRows = await tx
          .select({ id: appointments.id })
          .from(appointments)
          .where(and(eq(appointments.workOrderId, id), eq(appointments.tenantId, session.user.tenantId)))
        for (const linked of linkedAppointmentRows) {
          cancellationConsumed.push({ kind: 'appointment', id: linked.id, lock: 'update' })
        }
        const linkedEstimateRows = await tx
          .select({ id: insuranceEstimates.id })
          .from(insuranceEstimates)
          .where(and(eq(insuranceEstimates.workOrderId, id), eq(insuranceEstimates.tenantId, session.user.tenantId)))
        const convertedLineRows = await tx
          .select({ id: insuranceEstimateItems.id, estimateId: insuranceEstimateItems.estimateId })
          .from(insuranceEstimateItems)
          .where(and(eq(insuranceEstimateItems.convertedToWorkOrderId, id), eq(insuranceEstimateItems.tenantId, session.user.tenantId)))
        // Spec 007, review round 2 (CB-R2-02): the parent estimate of a
        // converted line is a consumed row as well, and it is locked BEFORE
        // its lines. The estimates come first in the list, so the validator
        // takes the lock of the parent before the lock of the child: two
        // writers of the same estimate never meet on the two locks in the
        // opposite order.
        for (const estimateId of parentEstimateIds(linkedEstimateRows, convertedLineRows)) {
          cancellationConsumed.push({ kind: 'insuranceEstimate', id: estimateId, lock: 'update' })
        }
        for (const line of convertedLineRows) {
          cancellationConsumed.push({ kind: 'estimateLine', id: line.id, estimateId: line.estimateId, lock: 'update' })
        }
      }
      await assertReferencesAvailable(tx as unknown as TenantDb, session, cancellationConsumed)

      // Build update data
      const updateData: Record<string, unknown> = {
        customerId: customerId !== undefined ? (customerId || null) : undefined,
        vehicleId: vehicleId !== undefined ? (vehicleId || null) : undefined,
        warehouseId: warehouseId !== undefined ? (warehouseId || null) : undefined,
        customerName: customerNameSnapshot,
        vehiclePlate: vehiclePlateSnapshot,
        vehicleDescription: vehicleDescSnapshot,
        status: status || undefined,
        priority: priority || undefined,
        odometerIn: odometerIn !== undefined ? (odometerIn ?? null) : undefined,
        customerComplaint: customerComplaint !== undefined ? (customerComplaint || null) : undefined,
        diagnosis: diagnosis !== undefined ? (diagnosis || null) : undefined,
        assignedTo: assignedTo !== undefined ? (assignedTo || null) : undefined,
        costCenterId: costCenterId !== undefined ? (costCenterId || null) : undefined,
        updatedAt: new Date(),
      }

      // Add cancellation data if status is cancelled
      if (status === 'cancelled') {
        updateData.cancellationReason = cancellationReason || null
        updateData.cancelledAt = eventTime ?? new Date()
      }

      const [updated] = await tx.update(workOrders)
        .set(updateData)
        .where(and(
          eq(workOrders.id, id),
          eq(workOrders.tenantId, session.user.tenantId),
        ))
        .returning()

      // Track assignment history when assignedTo changes
      if (assignedTo !== undefined) {
        const oldAssignedTo = currentWorkOrder.assignedTo || null
        const newAssignedTo = assignedTo || null

        // Only track if the value actually changed
        if (oldAssignedTo !== newAssignedTo) {
          // Look up user names for the assignees
          let previousAssignedToName: string | null = null
          let assignedToName: string | null = null

          if (oldAssignedTo) {
            const [prevUser] = await tx
              .select({ fullName: users.fullName })
              .from(users)
              .where(and(eq(users.id, oldAssignedTo), eq(users.tenantId, session.user.tenantId)))
            previousAssignedToName = prevUser?.fullName || null
          }

          if (newAssignedTo) {
            const [newUser] = await tx
              .select({ fullName: users.fullName })
              .from(users)
              .where(and(eq(users.id, newAssignedTo), eq(users.tenantId, session.user.tenantId)))
            assignedToName = newUser?.fullName || null
          }

          // Get the name of the user making the change
          const [changingUser] = await tx
            .select({ fullName: users.fullName })
            .from(users)
            .where(and(eq(users.id, userId), eq(users.tenantId, session.user.tenantId)))
          const changedByName = changingUser?.fullName || session.user.name || 'Unknown'

          await tx.insert(workOrderAssignmentHistory).values({
            tenantId: session.user.tenantId,
            workOrderId: id,
            assignedTo: newAssignedTo,
            previousAssignedTo: oldAssignedTo,
            assignedToName,
            previousAssignedToName,
            changedBy: userId,
            changedByName,
            reason: assignmentReason || null,
          })
        }
      }

      // Track modified linked entities for broadcasting
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let linkedAppointmentsList: any[] = []
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let linkedEstimate: any = null

      // When work order is cancelled, clear links from appointments and estimate items
      // This allows users to re-convert from the same appointment/estimate
      if (status === 'cancelled') {
        // Issue 12: Void all associated payments
        // Station 1.9, K6: the payments and the invoice of the work order
        // carry the branch of the work order, which was checked above, so
        // they are inside the scope of the person as well.
        //
        // The payments are voided BEFORE the plan of the locks of the ledger,
        // because the plan must know every voucher the transaction reverses.
        const voidedPayments =
          currentWorkOrder.status === 'invoiced' && sale && !saleAlreadyVoided
            ? await tx.update(payments)
                .set({ voidedAt: eventTime })
                // Spec 007 R1-09: only the locked, verified payment set of the
                // tenant is voided.
                .where(and(
                  eq(payments.saleId, sale.id),
                  eq(payments.tenantId, session.user.tenantId),
                  inArray(payments.id, verifiedPaymentIds),
                ))
                .returning({ id: payments.id })
            : []

        // If cancelling an invoiced work order, void the sale. The credit of its
        // customer and the loyalty of the invoice are reversed after the stock
        // (LOCK-STOCK-USAGE-ORDER below), not here.
        //
        // LOCK-STOCK-GL-ORDER: the reversals of the ledger are written AFTER the
        // stock of the parts is restored (see the block below). The accounts of
        // the ledger are locked FOR NO KEY UPDATE (src/lib/accounting/gl.ts) and
        // the rows of the stock FOR UPDATE: every other writer of both takes the
        // stock first and the accounts after it (POST /api/sales, the void of an
        // invoice, the completion of a layaway, the invoice of a work order), so a
        // cancellation that took the accounts first met them on the two locks in
        // the opposite order and PostgreSQL answered one of the two with 40P01.
        if (currentWorkOrder.status === 'invoiced') {
          if (sale && !saleAlreadyVoided) {
            // Void the sale
            await tx.update(sales)
              .set({
                status: 'void',
                voidReason: cancellationReason || 'Work order cancelled',
                voidedAt: eventTime,
              })
              .where(and(eq(sales.id, sale.id), eq(sales.tenantId, session.user.tenantId)))
          }
        }

        // W3: Restore stock for parts ONLY when cancelling an INVOICED work order
        // Draft work orders only reserve stock (not deducted from currentStock)
        // Stock is only deducted when invoiced, so we only restore when cancelling invoiced orders
        if (currentWorkOrder.status === 'invoiced' && !saleAlreadyVoided) {
          // Station 1.8: the goods go back into the stock location of the
          // work order, and that stock location has to sit on the branch of
          // the work order itself.
          let reversalBranchId: string | null = currentWorkOrder.branchId
          if (currentWorkOrder.warehouseId) {
            // Station 1.8: a historical work order is reversed on the branch
            // it was stamped with. The stock location only has to sit on
            // that branch NOW: a branch that was deactivated in the
            // meantime does not stop the reversal (spec section 5).
            const warehouseBranchId = await currentBranchOfWarehouse(
              tx as unknown as TenantDb,
              session.user.tenantId,
              currentWorkOrder.warehouseId
            )
            assertStampsAgree(
              currentWorkOrder.branchId,
              warehouseBranchId,
              'The stock location of this work order is on another branch than the work order itself.'
            )
            reversalBranchId = currentWorkOrder.branchId
          }

          const parts = await tx.query.workOrderParts.findMany({
            where: and(eq(workOrderParts.workOrderId, id), eq(workOrderParts.tenantId, session.user.tenantId)),
            with: {
              item: true,
            },
          })

          for (const part of parts) {
            const item = Array.isArray(part.item) ? part.item[0] : part.item
            if (item?.trackStock && currentWorkOrder.warehouseId) {
              // Lock and get warehouse stock
              const [existingStock] = await tx
                .select()
                .from(warehouseStock)
                .where(and(
                  eq(warehouseStock.itemId, part.itemId),
                  eq(warehouseStock.warehouseId, currentWorkOrder.warehouseId),
                  eq(warehouseStock.tenantId, session.user.tenantId)
                ))
                .for('update')

              if (existingStock) {
                // Restore stock
                await tx.update(warehouseStock)
                  .set({
                    currentStock: sql`${warehouseStock.currentStock} + ${part.quantity}`,
                    updatedAt: new Date(),
                  })
                  .where(and(eq(warehouseStock.id, existingStock.id), eq(warehouseStock.tenantId, session.user.tenantId)))
              } else {
                // Create warehouse stock record
                await tx.insert(warehouseStock).values({
                  tenantId: session.user.tenantId,
                  warehouseId: currentWorkOrder.warehouseId,
                  itemId: part.itemId,
                  currentStock: part.quantity,
                  minStock: '0',
                })
              }

              // Create stock movement record for traceability
              // Station 1.9, K6: the movement lands in the branch of its own
              // stock location, so that branch has to be inside the scope of
              // the person.
              requireBranchAccess(scopeOf(session), reversalBranchId)

              await tx.insert(stockMovements).values(stockMovementInsert({
                tenantId: session.user.tenantId,
                warehouseId: currentWorkOrder.warehouseId,
                itemId: part.itemId,
                type: 'in',
                quantity: part.quantity,
                // Station 1.8: the movement carries the branch of its own
                // stock location.
                branchId: reversalBranchId,
                referenceType: 'work_order_cancelled',
                referenceId: id,
                notes: `Stock restored from cancelled Work Order ${currentWorkOrder.orderNo}`,
                createdBy: userId,
              }))
            }
          }
        }

        // LOCK-STOCK-USAGE-ORDER (PR #339): the credit of the customer and the
        // loyalty of the invoice are reversed HERE, after the rows of the stock
        // are restored and before the accounts of the ledger are locked. Both
        // inserts (customer_credit_transactions, loyalty_transactions) fire the
        // `track_storage` trigger, which updates the row of `tenant_usage` of
        // the company: the void of an invoice takes the stock first, then
        // `tenant_usage`, then the accounts of the ledger
        // (docs/pospay/LOCK_ORDER.md), and a cancellation that wrote them before
        // the stock met that order backwards.
        if (currentWorkOrder.status === 'invoiced' && sale && !saleAlreadyVoided) {
          // Reverse customer credit transactions if any
          if (sale.customerId && creditReversal && compareMoney(creditReversal.balanceChange, '0', currency) !== 0) {
            const { newBalance, balanceChange } = creditReversal
            // Update customer balance
            await tx.update(customers)
              .set({
                balance: toDbAmount(newBalance, currency, { integerDigits: 11 }),
                updatedAt: new Date(),
              })
              .where(and(eq(customers.id, sale.customerId), eq(customers.tenantId, session.user.tenantId)))

            // Create reversal credit transaction record
            await tx.insert(customerCreditTransactions).values({
              tenantId: session.user.tenantId,
              customerId: sale.customerId,
              type: 'adjustment',
              amount: toDbAmount(balanceChange, currency, { integerDigits: 11 }),
              balanceAfter: toDbAmount(newBalance, currency, { integerDigits: 11 }),
              referenceType: 'work_order_cancelled',
              referenceId: id,
              notes: `Credit reversed from cancelled Work Order ${currentWorkOrder.orderNo}`,
              createdBy: userId,
            })
          }

          // WO-CANCEL-LOYALTY: the points the invoice earned are taken back and
          // the points it redeemed are given back, exactly as the void of the
          // invoice does (PUT /api/sales/[id], src/lib/accounting/void-sale-loyalty.ts).
          //
          // The row of the customer is already locked by this request (the
          // customer of the invoice is one of the references the cancellation
          // locks for update, and prepareSaleVoid re-reads the points under
          // that same lock), so the reversal takes no new row lock on a
          // customer: its insert takes `tenant_usage` through the
          // `track_storage` trigger, which is why it sits after the stock and
          // before the ledger.
          await reverseSaleLoyalty(
            scopeOf(session),
            tx,
            sale,
            customer,
            `Loyalty points reversed from cancelled Work Order ${currentWorkOrder.orderNo}`,
          )
        }

        // The ledger writes of this transaction span every fiscal year of the
        // vouchers it reverses: the sale, its gift card, its payments, the
        // credit payment and the two WIP vouchers of the work order.
        //
        // The plan of the transaction collects them BEFORE the first write of
        // the ledger, so the locks are taken in ONE order (the years by
        // identifier, then the accounts by identifier). A transaction that took
        // an account and then the row of a year would wait for the closing of
        // that year while the closing waits for the account (P1 of the review
        // of PR 168). The plan is declared here, after the stock: the stock of
        // the parts is locked before the accounts, the order every other writer
        // of both uses (LOCK-STOCK-GL-ORDER).
        const glVouchers: { voucherType: string; voucherId: string }[] = []
        if (currentWorkOrder.status === 'invoiced' && sale && !saleAlreadyVoided) {
          glVouchers.push(
            { voucherType: 'sale', voucherId: sale.id },
            { voucherType: 'gift_card_sale', voucherId: sale.id },
            { voucherType: 'payment', voucherId: sale.id },
            ...voidedPayments.map((payment) => ({
              voucherType: 'payment',
              voucherId: payment.id,
            })),
            { voucherType: 'credit_payment', voucherId: sale.id },
          )
        }
        glVouchers.push({ voucherType: 'work_order_part', voucherId: id })
        if (!saleAlreadyVoided) {
          glVouchers.push({ voucherType: 'work_order_invoice', voucherId: id })
        }
        await planGLReversals(tx, session.user.tenantId, glVouchers)

        // Reverse GL entries for the sale (all voucher types)
        if (currentWorkOrder.status === 'invoiced' && sale && !saleAlreadyVoided) {
          await postVoidToGL(tx, session.user.tenantId, 'sale', sale.id)
          await postVoidToGL(tx, session.user.tenantId, 'gift_card_sale', sale.id)
          await postVoidToGL(tx, session.user.tenantId, 'payment', sale.id)
          for (const voidedPayment of voidedPayments) {
            await postVoidToGL(tx, session.user.tenantId, 'payment', voidedPayment.id)
          }
          await postVoidToGL(tx, session.user.tenantId, 'credit_payment', sale.id)
        }

        // Reverse WIP GL entries (work_order_part and work_order_invoice vouchers).
        //
        // A reversal that cannot be written is NOT swallowed: the transaction
        // of the cancellation rolls back and the route answers an error, so
        // the ledger never keeps the movement of a voucher that the
        // cancellation did not reverse. Nothing to reverse is not a failure:
        // the writer answers an empty list when the WIP was never posted.
        await reverseGLEntries(tx, session.user.tenantId, 'work_order_part', id)
        if (!saleAlreadyVoided) {
          await reverseGLEntries(tx, session.user.tenantId, 'work_order_invoice', id)
        }

        // Handle linked appointments based on user's choice
        linkedAppointmentsList = await tx.query.appointments.findMany({
          where: and(eq(appointments.workOrderId, id), eq(appointments.tenantId, session.user.tenantId)),
        })

        for (const linkedAppt of linkedAppointmentsList) {
          // Station 1.9b, B27: the linked appointment must exist and be in scope.
          assertRowFoundInScope(scopeOf(session), linkedAppt)

          if (appointmentAction === 'cancel') {
            // Cancel the linked appointment too
            await tx.update(appointments)
              .set({
                status: 'cancelled',
                cancellationReason: `Linked work order ${currentWorkOrder.orderNo} was cancelled`,
                cancelledAt: new Date(),
                workOrderId: null,
                updatedAt: new Date(),
              })
              .where(and(eq(appointments.id, linkedAppt.id), eq(appointments.workOrderId, id), eq(appointments.tenantId, session.user.tenantId)))
          } else if (appointmentAction === 'revert') {
            // Revert appointment - determine appropriate status based on current status
            // If 'arrived' (customer showed up but work cancelled), set to 'confirmed'
            // Otherwise keep current status (scheduled/confirmed stay as is)
            const revertedStatus = linkedAppt.status === 'arrived' ? 'confirmed' : linkedAppt.status
            await tx.update(appointments)
              .set({
                status: revertedStatus,
                workOrderId: null,
                updatedAt: new Date(),
              })
              .where(and(eq(appointments.id, linkedAppt.id), eq(appointments.workOrderId, id), eq(appointments.tenantId, session.user.tenantId)))
          } else {
            // Default: just clear the link (keep appointment status as is)
            await tx.update(appointments)
              .set({
                workOrderId: null,
                updatedAt: new Date(),
              })
              .where(and(eq(appointments.id, linkedAppt.id), eq(appointments.workOrderId, id), eq(appointments.tenantId, session.user.tenantId)))
          }
        }

        // Handle linked insurance estimate based on user's choice
        linkedEstimate = await tx.query.insuranceEstimates.findFirst({
          where: and(eq(insuranceEstimates.workOrderId, id), eq(insuranceEstimates.tenantId, session.user.tenantId)),
        })

        if (linkedEstimate) {
          if (estimateAction === 'cancel') {
            // Cancel the linked estimate too
            await tx.update(insuranceEstimates)
              .set({
                status: 'cancelled',
                cancellationReason: `Linked work order ${currentWorkOrder.orderNo} was cancelled`,
                cancelledAt: new Date(),
                workOrderId: null,
                updatedAt: new Date(),
              })
              .where(and(eq(insuranceEstimates.id, linkedEstimate.id), eq(insuranceEstimates.tenantId, session.user.tenantId)))
          } else if (estimateAction === 'revert') {
            // Issue 9: Determine correct status based on item statuses
            // If any items are rejected, revert to 'partially_approved', otherwise 'approved'
            const estimateItems = await tx.query.insuranceEstimateItems.findMany({
              where: and(eq(insuranceEstimateItems.estimateId, linkedEstimate.id), eq(insuranceEstimateItems.tenantId, session.user.tenantId)),
            })

            const hasRejectedItems = estimateItems.some(item => item.status === 'rejected')
            const revertStatus = hasRejectedItems ? 'partially_approved' : 'approved'

            // Revert estimate back to appropriate status (allow re-conversion)
            await tx.update(insuranceEstimates)
              .set({
                status: revertStatus,
                workOrderId: null,
                updatedAt: new Date(),
              })
              .where(and(eq(insuranceEstimates.id, linkedEstimate.id), eq(insuranceEstimates.tenantId, session.user.tenantId)))
          } else {
            // Default: clear the link and update status appropriately
            // Since item conversion tracking will be cleared, update status to reflect items are available
            const estimateItems = await tx.query.insuranceEstimateItems.findMany({
              where: and(eq(insuranceEstimateItems.estimateId, linkedEstimate.id), eq(insuranceEstimateItems.tenantId, session.user.tenantId)),
            })
            const hasRejectedItems = estimateItems.some(item => item.status === 'rejected')
            const updatedStatus = hasRejectedItems ? 'partially_approved' : 'approved'

            await tx.update(insuranceEstimates)
              .set({
                status: updatedStatus,
                workOrderId: null,
                updatedAt: new Date(),
              })
              .where(and(eq(insuranceEstimates.id, linkedEstimate.id), eq(insuranceEstimates.tenantId, session.user.tenantId)))
          }

        }

        // Spec 007, review round 2 (CB-R2-02): the lines that point at the
        // cancelled work order are released, even when the estimate they
        // belong to points at another work order. A line of an estimate
        // that was converted in two parts must not stay attached to a work
        // order that does not exist any more.
        await tx.update(insuranceEstimateItems)
          .set({ convertedToWorkOrderId: null })
          .where(and(eq(insuranceEstimateItems.convertedToWorkOrderId, id), eq(insuranceEstimateItems.tenantId, session.user.tenantId)))
      }

        // Acquire commission period locks after the operational writes.
        if (preparedVoid && sale) {
          await postSalonReversals(tx, preparedVoid, { saleId: sale.id, branchId: sale.branchId })
        }

        return {
          workOrder: updated,
          previousWorkOrder: currentWorkOrder,
          input: parsed.data,
          modifiedAppointmentIds: linkedAppointmentsList?.map(a => a.id) || [],
          linkedAppointments: linkedAppointmentsList,
          modifiedEstimateId: linkedEstimate?.id || null,
        }
      })

      // Build change description for activity log
      if (result.error) return { response: result.error }
      const { status, customerId, vehicleId, priority, costCenterId, warehouseId, customerComplaint,
        diagnosis, odometerIn, changesSummary } = result.input
      const prev = result.previousWorkOrder
      const changes: string[] = []
      if (status !== undefined && status !== prev.status) {
        changes.push(`status → ${status}`)
      }
      if (customerId !== undefined && customerId !== prev.customerId) {
        changes.push('customer changed')
      }
      if (vehicleId !== undefined && vehicleId !== prev.vehicleId) {
        changes.push('vehicle changed')
      }
      if (warehouseId !== undefined && warehouseId !== prev.warehouseId) {
        changes.push('warehouse changed')
      }
      if (costCenterId !== undefined && costCenterId !== prev.costCenterId) {
        changes.push('cost center changed')
      }
      if (priority !== undefined && priority !== prev.priority) {
        changes.push(`priority → ${priority}`)
      }
      if (odometerIn !== undefined && odometerIn !== prev.odometerIn) {
        changes.push('odometer updated')
      }
      if (customerComplaint !== undefined && customerComplaint !== prev.customerComplaint) {
        changes.push('customer complaint updated')
      }
      if (diagnosis !== undefined && diagnosis !== prev.diagnosis) {
        changes.push('diagnosis updated')
      }
      if (changesSummary) {
        changes.push(changesSummary)
      }

      const entityName = result.workOrder.orderNo || id
      const description = changes.length > 0
        ? `${entityName}: ${changes.join('; ')}`
        : `Saved ${entityName}`

      // Broadcast the change to connected clients
      logAndBroadcast(session.user.tenantId, 'work-order', 'updated', id, {
        userId,
        entityName,
        activityAction: status === 'cancelled' ? 'cancel' : 'update',
        description,
        branchIds: [result.workOrder.branchId],
      })

      // Broadcast changes to linked appointments and estimates
      if (result.modifiedAppointmentIds.length > 0) {
        for (const appointmentId of result.modifiedAppointmentIds) {
          const linkedAppointment = result.linkedAppointments?.find((a: { id: string }) => a.id === appointmentId)
          // Station 1.9b, review round 2: the appointment event is published
          // only when the branch of the appointment is known, so no event of a
          // branch-bound type is ever sent with an empty branch list (B17).
          if (linkedAppointment?.branchId) {
            logAndBroadcast(session.user.tenantId, 'appointment', 'updated', appointmentId, {
              branchIds: [linkedAppointment.branchId],
            })
          }
        }
      }
      if (result.modifiedEstimateId) {
        logAndBroadcast(session.user.tenantId, 'estimate', 'updated', result.modifiedEstimateId)
      }

      // Notification triggers for status changes run after the commit
      let notification: WorkOrderPutOutcome['notification']
      const completedNow = status === 'completed' && prev.status !== 'completed' && result.workOrder.status === 'completed'
      if (completedNow || status === 'invoiced') {
        notification = {
          event: status === 'completed' ? 'work_order_completed' : 'work_order_invoiced',
          context: {
            tenantId: session.user.tenantId,
            customerId: result.workOrder.customerId,
            workOrderId: id,
            vehicleId: result.workOrder.vehicleId,
          },
        }
      }

      return { response: NextResponse.json(result.workOrder), notification }
    }))

    // The outer transaction is committed and released at this point.
    if (outcome.value.response.ok) {
      flushEffects(outcome.effects)
      if (outcome.value.notification) {
        try {
          void Promise.resolve(
            triggerNotification(
              session.user.tenantId,
              outcome.value.notification.event,
              outcome.value.notification.context,
            ),
          ).catch(() => {})
        } catch {
          // Post-commit notification errors must not fail the committed response
        }
      }
    } else {
      outcome.effects.length = 0
    }
    return outcome.value.response
  } catch (error) {
    // Spec 007: an unavailable supplied reference is the generic 400 of the
    // reference contract, mapped before every other handler.
    const referenceRefusal = referenceErrorResponse(request, error)
    if (referenceRefusal) return referenceRefusal

    // Station 1.8: a branch conflict is a rule conflict, not a server fault.
    const conflict = hierarchyErrorResponse(error)
    if (conflict) return conflict

    const message = error instanceof Error ? error.message : ''
    if (error instanceof SpentOverpaymentError) {
      return NextResponse.json({ error: error.message }, { status: 409 })
    }
    if (error instanceof SaleHasAccountingAllocationsError) {
      return errorResponse(
        request,
        { error: error.message, code: 'SALE_HAS_ACCOUNTING_ALLOCATIONS' },
        { status: 409, issue: { code: 'SALE_HAS_ACCOUNTING_ALLOCATIONS' } }
      )
    }
    if (message === 'USER_NOT_FOUND') {
      return NextResponse.json({ error: 'User not found for this tenant. Please log out and log in again.' }, { status: 400 })
    }
    // Station 4.5: the invoice this cancellation may void could not be
    // resolved, or it carries an active return. Nothing was written: the
    // transaction of the cancellation rolled back with the refusal.
    if (message === 'SALE_HAS_ACTIVE_RETURN') {
      return NextResponse.json(
        { error: 'This sale has returns and cannot be voided', code: 'SALE_HAS_ACTIVE_RETURN' },
        { status: 409 },
      )
    }
    if (error instanceof WorkOrderCancellationError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 409 })
    }
    if (error instanceof SalonReversalError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 409 })
    }
    logError('api/work-orders/[id]', error)

    // An amount that does not fit the money column is a bad request, not a server fault.
    if (error instanceof MoneyScaleError || error instanceof MoneyRangeError) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }

    if (message === 'NOT_FOUND') {
      return NextResponse.json({ error: 'Work order not found' }, { status: 404 })
    }
    if (message === 'CONFLICT') {
      return NextResponse.json({
        error: 'This work order was modified by another user. Please refresh and try again.',
        code: 'CONFLICT'
      }, { status: 409 })
    }
    if (message.startsWith('INVALID_TRANSITION:')) {
      return NextResponse.json({ error: message.replace('INVALID_TRANSITION:', '') }, { status: 400 })
    }
    if (message.startsWith('WAREHOUSE_CHANGE_NOT_ALLOWED:')) {
      return NextResponse.json({ error: message.replace('WAREHOUSE_CHANGE_NOT_ALLOWED:', '') }, { status: 400 })
    }

    return NextResponse.json({ error: 'Failed to update work order' }, { status: 500 })
  }
}

// DELETE work order
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // W8: Check permission
    const permError = requirePermission(session, 'manageWorkOrders')
    if (permError) return permError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

    // Execute with RLS tenant context
    //
    // Spec 007, review round 1, finding R1-02: the objects are removed
    // AFTER this transaction committed, so the transaction is not returned
    // from here: the answer is written after the cleanup.
    const { value: deletedWorkOrder, effects: deleteEffects } = await withDeferredEffects(() => withTenant(session, async (tenantDb) => {
      // Use transaction with FOR UPDATE to prevent TOCTOU race condition
      const deleted = await tenantDb.transaction(async (tx) => {
        // Spec 007, review round 3, finding CX-R3-04 (and CB-R3-02): the
        // estimates that name this work order are locked BEFORE the work
        // order itself, in id order. The conversion of an estimate locks
        // the estimate first, and this removal used to lock the work order
        // first: the two requests met on the two locks in the opposite
        // order, and PostgreSQL answered one of them with 40P01.
        //
        // The rows are read without a lock first, to learn which estimates
        // name this work order: the primary link, and the list of the work
        // orders of a partial conversion.
        const preLinkedEstimateRows = await tx
          .select({ id: insuranceEstimates.id })
          .from(insuranceEstimates)
          .where(and(
            eq(insuranceEstimates.tenantId, session.user.tenantId),
            or(
              eq(insuranceEstimates.workOrderId, id),
              sql`${id}::uuid = ANY(${insuranceEstimates.workOrderIds})`,
            ),
          ))
        const preConvertedLineRows = await tx
          .select({ id: insuranceEstimateItems.id, estimateId: insuranceEstimateItems.estimateId })
          .from(insuranceEstimateItems)
          .where(and(
            eq(insuranceEstimateItems.convertedToWorkOrderId, id),
            eq(insuranceEstimateItems.tenantId, session.user.tenantId),
          ))
        const parentEstimateIdList = parentEstimateIds(preLinkedEstimateRows, preConvertedLineRows)
        if (parentEstimateIdList.length > 0) {
          await tx
            .select({ id: insuranceEstimates.id })
            .from(insuranceEstimates)
            .where(and(
              eq(insuranceEstimates.tenantId, session.user.tenantId),
              inArray(insuranceEstimates.id, parentEstimateIdList),
            ))
            .orderBy(insuranceEstimates.id)
            .for('update')
        }

        // Lock and get work order to validate status (RLS scopes the query)
        const [workOrder] = await tx
          .select()
          .from(workOrders)
          .where(and(eq(workOrders.id, id), eq(workOrders.tenantId, session.user.tenantId)))
          .for('update')

        // Station 1.9b, B27: fail when RLS hides the work order before any write.
        assertRowFoundInScope(scopeOf(session), workOrder)

        if (workOrder.status !== 'draft') {
          throw new Error('NOT_DRAFT')
        }

        if (await hasForeignInspectionChildren(tx, id, null)) {
          throw new Error('FOREIGN_INSPECTION_CHILDREN')
        }

        // Fetch inspections with their photos before deletion (for file cleanup) - RLS scopes
        const inspectionsToCleanup = await tx.query.vehicleInspections.findMany({
          where: and(eq(vehicleInspections.workOrderId, id), eq(vehicleInspections.tenantId, session.user.tenantId)),
          columns: { id: true },
          with: {
            photos: {
              where: (photo, { eq }) => eq(photo.tenantId, session.user.tenantId),
              columns: { photoUrl: true, privatePhotoUrl: true, fileId: true },
            },
          },
        })

        // Spec 007 (T044): the cleanup of a deletion is constrained to the
        // authorized work order: every inspection, appointment, estimate and
        // converted estimate line it consumes has to be available to this
        // request before the first dependent change.
        const cleanupConsumed: TenantReference[] = []
        for (const inspection of inspectionsToCleanup) {
          cleanupConsumed.push({ kind: 'inspection', id: inspection.id, workOrderId: id, lock: 'update' })
        }
        const linkedAppointmentRows = await tx
          .select({ id: appointments.id })
          .from(appointments)
          .where(and(eq(appointments.workOrderId, id), eq(appointments.tenantId, session.user.tenantId)))
        for (const linked of linkedAppointmentRows) {
          cleanupConsumed.push({ kind: 'appointment', id: linked.id, lock: 'update' })
        }
        const linkedEstimateRows = await tx
          .select({ id: insuranceEstimates.id })
          .from(insuranceEstimates)
          .where(and(eq(insuranceEstimates.workOrderId, id), eq(insuranceEstimates.tenantId, session.user.tenantId)))
        const convertedLineRows = await tx
          .select({ id: insuranceEstimateItems.id, estimateId: insuranceEstimateItems.estimateId })
          .from(insuranceEstimateItems)
          .where(and(eq(insuranceEstimateItems.convertedToWorkOrderId, id), eq(insuranceEstimateItems.tenantId, session.user.tenantId)))
        // Spec 007, review round 2 (CB-R2-02): the parent estimate of a
        // converted line is locked before its lines, in both paths.
        for (const estimateId of parentEstimateIds(linkedEstimateRows, convertedLineRows)) {
          cleanupConsumed.push({ kind: 'insuranceEstimate', id: estimateId, lock: 'update' })
        }
        for (const line of convertedLineRows) {
          cleanupConsumed.push({ kind: 'estimateLine', id: line.id, estimateId: line.estimateId, lock: 'update' })
        }
        await assertReferencesAvailable(tx as unknown as TenantDb, session, cleanupConsumed)

        // Spec 007, review round 1, finding R1-02: the rows of the files
        // table of the photos of these inspections belong to these
        // inspections. Their ownership is verified before they are removed,
        // so the object of a photo is released together with the row that
        // named it, and a row of another document is never removed by the
        // removal of this work order.
        //
        // Spec 007, review round 3, finding CB-R3-04: the scope of every
        // file row is resolved BEFORE the inspections are removed. The
        // resolver reads the parent of the row, and the parent of a row of
        // a photo is the inspection of the photo: a row whose parent is
        // gone answers "company only", and a person of one branch would
        // have removed it.
        const inspectionIds = inspectionsToCleanup.map((inspection) => inspection.id)
        const photoFileIds = inspectionsToCleanup
          .flatMap((inspection) => inspection.photos.map((photo) => photo.fileId))
          .filter((fileId): fileId is string => typeof fileId === 'string' && fileId.length > 0)

        const ownedFiles = photoFileIds.length > 0 && inspectionIds.length > 0
          ? await tx.query.files.findMany({
              where: and(
                eq(files.tenantId, session.user.tenantId),
                inArray(files.id, photoFileIds),
                eq(files.attachedToType, 'inspection'),
                inArray(files.attachedToId, inspectionIds),
              ),
            })
          : []

        // The objects the rows of the files table release.
        const releasedUrls = new Set<string>()

        if (ownedFiles.length > 0) {
          // Spec 007, review round 1 (R1-02): the scope of the source of
          // every file row is checked before the row is removed, exactly
          // like the removal of a single photo does it.
          //
          // Spec 007, review round 3, finding CB-R3-04: a row that answers
          // "company only" is a row of the whole company, so a person of
          // one branch may not remove it.
          for (const row of ownedFiles) {
            const fileScope = await resolveAttachmentBranch(tx, row, session.user.tenantId)
            if (fileScope.kind === 'branch') {
              assertRowInScope(scopeOf(session), { branchId: fileScope.branchId })
            } else if (fileScope.kind === 'company-only') {
              requireCompanyScreen(scopeOf(session))
            }

            // Spec 007, review round 3, finding CX-R3-01: the delete of a
            // file row crosses the row level security of the tables that
            // point at it, so a reference of another company would be erased
            // by it. The guard locks the file row and refuses the delete
            // while such a reference exists.
            if (await hasForeignFileDependencies(tx, row.id)) {
              throw new Error('FOREIGN_FILE_DEPENDENCIES')
            }
          }

          await tx.delete(files).where(and(
            eq(files.tenantId, session.user.tenantId),
            inArray(files.id, ownedFiles.map((row) => row.id)),
          ))

          for (const row of ownedFiles) {
            if (row.fileUrl) releasedUrls.add(row.fileUrl)
            // Spec 007, review round 3, finding CB-R3-07: the private copy
            // of the object is an object of its own in the bucket.
            if (row.privateFileUrl) releasedUrls.add(row.privateFileUrl)
          }
        }

        // Spec 007, review round 3, finding CB-R3-05: the rows of the files
        // table that are attached to the work order itself are removed in
        // this transaction as well, with the tenant in the predicate of the
        // delete.
        const documentUrls = await releaseDocumentFiles(tx, session.user.tenantId, 'work_order', id, async (row) => {
          const fileScope = await resolveAttachmentBranch(tx, row, session.user.tenantId)
          if (fileScope.kind === 'branch') {
            assertRowInScope(scopeOf(session), { branchId: fileScope.branchId })
          } else if (fileScope.kind === 'company-only') {
            requireCompanyScreen(scopeOf(session))
          }
        })
        for (const url of documentUrls) {
          releasedUrls.add(url)
        }

        // Issue 5: Clear workOrderId from linked appointments before deletion
        const clearedAppointments = await tx.update(appointments)
          .set({ workOrderId: null, updatedAt: new Date() })
          .where(and(eq(appointments.workOrderId, id), eq(appointments.tenantId, session.user.tenantId)))
          .returning({ branchId: appointments.branchId })

        // Also clear from linked estimates
        await tx.update(insuranceEstimates)
          .set({ workOrderId: null, updatedAt: new Date() })
          .where(and(eq(insuranceEstimates.workOrderId, id), eq(insuranceEstimates.tenantId, session.user.tenantId)))

        // Spec 007, review round 3, finding CX-R3-05 (and CB-R3-02): the
        // identifier of the removed work order is taken out of the list of
        // the work orders of the estimate as well. A list that names a
        // removed work order makes every later conversion of the estimate
        // fail with a validation error, for ever.
        await tx.update(insuranceEstimates)
          .set({
            workOrderIds: sql`array_remove(${insuranceEstimates.workOrderIds}, ${id}::uuid)`,
            updatedAt: new Date(),
          })
          .where(and(
            eq(insuranceEstimates.tenantId, session.user.tenantId),
            sql`${id}::uuid = ANY(${insuranceEstimates.workOrderIds})`,
          ))

        // Clear convertedToWorkOrderId from estimate items
        await tx.update(insuranceEstimateItems)
          .set({ convertedToWorkOrderId: null })
          .where(and(eq(insuranceEstimateItems.convertedToWorkOrderId, id), eq(insuranceEstimateItems.tenantId, session.user.tenantId)))

        // Spec 007, review round 3, finding CB-R3-04: the children of the
        // work order are removed BEFORE the work order itself. The foreign
        // keys of the inspections, the parts, the services and the
        // assignment history are NO ACTION, so the delete of the work order
        // failed with a database error (23503) while a child hung on it.
        await tx.delete(vehicleInspections)
          .where(and(eq(vehicleInspections.workOrderId, id), eq(vehicleInspections.tenantId, session.user.tenantId)))
        await tx.delete(workOrderParts)
          .where(and(eq(workOrderParts.workOrderId, id), eq(workOrderParts.tenantId, session.user.tenantId)))
        await tx.delete(workOrderServices)
          .where(and(eq(workOrderServices.workOrderId, id), eq(workOrderServices.tenantId, session.user.tenantId)))
        await tx.delete(workOrderAssignmentHistory)
          .where(and(eq(workOrderAssignmentHistory.workOrderId, id), eq(workOrderAssignmentHistory.tenantId, session.user.tenantId)))

        await tx.delete(workOrders)
          .where(and(eq(workOrders.id, id), eq(workOrders.tenantId, session.user.tenantId)))

        return {
          inspectionsToCleanup,
          releasedUrls: [...releasedUrls],
          branchId: workOrder.branchId,
          appointmentBranchIds: [...new Set(clearedAppointments.map((a) => a.branchId))],
        }
      })

      // Broadcast the change to connected clients
      logAndBroadcast(session.user.tenantId, 'work-order', 'deleted', id, {
        branchIds: [deleted.branchId],
      })
      if (deleted.appointmentBranchIds.length > 0) {
        logAndBroadcast(session.user.tenantId, 'appointment', 'updated', 'bulk', {
          branchIds: deleted.appointmentBranchIds,
        })
      }
      logAndBroadcast(session.user.tenantId, 'estimate', 'updated', 'bulk')

      return deleted
    }))

    // The transaction is committed: the queued broadcasts run now.
    flushEffects(deleteEffects)

    // The objects are removed after the commit of the transaction above, and
    // only when a scan of the whole tenant proved that no row names their
    // key any more (spec 007, review round 1, finding R1-02).
    // Note: Files may not exist in ephemeral storage environments (e.g., after redeploy)
    if (deletedWorkOrder.inspectionsToCleanup.length > 0) {
      await deleteWorkOrderInspectionFiles(
        session.user.tenantId,
        deletedWorkOrder.inspectionsToCleanup,
        session.user.tenantSlug,
      ).catch(() => {})
    }

    // Spec 007, review round 3, finding CB-R3-05: the rows of the files
    // table are removed inside the transaction that released them, so only
    // the objects are released here, after the commit of that transaction.
    for (const url of deletedWorkOrder.releasedUrls) {
      await deleteObjectIfUnreferenced(
        session.user.tenantId,
        url,
        session.user.tenantSlug,
        'work_orders.delete:file',
      ).catch(() => {})
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    // Spec 007: an unavailable consumed reference is the generic 400 of the
    // reference contract, mapped before every other handler.
    const referenceRefusal = referenceErrorResponse(request, error)
    if (referenceRefusal) return referenceRefusal

    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal

    logError('api/work-orders/[id]', error)
    const message = error instanceof Error ? error.message : ''

    if (message === 'NOT_FOUND') {
      return NextResponse.json({ error: 'Work order not found' }, { status: 404 })
    }
    if (message === 'FOREIGN_INSPECTION_CHILDREN') {
      return NextResponse.json({ error: 'This work order cannot be deleted because its inspections contain records owned by another company.' }, { status: 409 })
    }
    if (message === 'FOREIGN_FILE_DEPENDENCIES') {
      return NextResponse.json({ error: 'This work order cannot be deleted because one of its files is referenced by a record of another company.' }, { status: 409 })
    }
    if (message === 'NOT_DRAFT') {
      return NextResponse.json({ error: 'Only draft work orders can be deleted' }, { status: 400 })
    }

    return NextResponse.json({ error: 'Failed to delete work order' }, { status: 500 })
  }
}
