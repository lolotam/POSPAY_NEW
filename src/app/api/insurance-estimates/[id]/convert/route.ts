import { lockEstimateForUpdate, readEstimateLines } from '@/lib/insurance/estimate-writes'
import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withTenantTransaction } from '@/lib/db'
import { insuranceEstimates, insuranceEstimateItems, workOrders, workOrderServices, workOrderParts, warehouseStock, warehouses, items } from '@/lib/db/schema'
import { eq, and, sql, inArray, isNull } from 'drizzle-orm'
import { nextCounterNumber } from '@/lib/db/document-number'
import { requirePermission } from '@/lib/auth/roles'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { MoneyRangeError, MoneyScaleError, mulMoney, toDbAmount } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { moneyText } from '@/lib/utils/money-values'
import { toTaxBreakdownJson } from '@/lib/utils/tax-template'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { recalculateDocumentTax } from '@/lib/utils/tax-recalculate'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { convertEstimateSchema } from '@/lib/validation/schemas/insurance'
import { idParamSchema } from '@/lib/validation/schemas/common'
import type { TenantDb } from '@/lib/db/tenant-context'
import { branchOfWarehouse, branchOfDefault } from '@/lib/branches/writers'
import { workOrderInsert } from '@/lib/branches/inserts'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { branchFilter, requireBranchAccess, scopeOf, warehouseBranchFilter, type BranchScope } from '@/lib/branches/scope'
import {
  lockReferences,
  normalizeReferenceId,
  referenceErrorResponse,
  ReferenceUnavailableError,
  type TenantReference,
} from '@/lib/validation/tenant-references'
import { WORK_ORDER_RESERVING_STATUSES, loadSaleStockReservations } from '@/lib/sales/stock-reservations'
import { lockItems } from '@/lib/uom/purchase'
import { prelockInventory } from '@/lib/uom/locks'
import { type UomQueryable } from '@/lib/uom/resolve'
import { checkAvailability } from '@/lib/uom/availability'
import { formatBaseQuantity, parseAggregateBaseQuantityMills, parseBaseQuantityText } from '@/lib/uom/quantity'
import { isUomError, uomError } from '@/lib/uom/errors'
import { uomErrorResponse } from '@/lib/uom/http'

/**
 * A conflict of the hierarchy resolver that happened INSIDE the transaction
 * of the conversion.
 *
 * The response of a conflict cannot be thrown as it is: a thrown NextResponse
 * is not an Error, so the route would answer 500 instead of the 409 the
 * resolver decided on. This wrapper carries the original error out of the
 * transaction (which rolls back) and the route turns it into its response
 * outside.
 */
class ConversionConflictError extends Error {
  /** The error of the resolver, to be turned into its response outside. */
  readonly conflict: unknown

  constructor(conflict: unknown) {
    super('The hierarchy refused this conversion.')
    this.name = 'ConversionConflictError'
    this.conflict = conflict
  }
}

/**
 * The reservation this estimate itself holds on its stock location.
 *
 * The shared reader counts every stock-holding estimate whose status is not
 * cancelled or work_order_created. The conversion replaces that commitment,
 * so its own reservation is excluded once; an estimate that already reached
 * work_order_created is not in the snapshot of the reader and is not
 * excluded a second time.
 */
function ownReservationMillsByItem(
  estimate: { holdStock: boolean; status: string; warehouseId: string | null },
  estimateItems: ReadonlyArray<{ itemId: string | null; quantity: string | null }>,
): Map<string, bigint> {
  const reserved = new Map<string, bigint>()
  if (!estimate.holdStock || estimate.warehouseId === null) return reserved
  if (['cancelled', 'work_order_created'].includes(estimate.status)) return reserved
  for (const line of estimateItems) {
    if (!line.itemId) continue
    const key = line.itemId.toLowerCase()
    const quantityMills = line.quantity === null
      ? BigInt(0)
      : parseBaseQuantityText(line.quantity, { allowNegative: false }).mills
    reserved.set(key, (reserved.get(key) ?? BigInt(0)) + quantityMills)
  }
  return reserved
}

/**
 * The available stock per item, in exact base mills, through the shared
 * reservation reader of each stock location (FR-044, T071).
 *
 * With a stock location, that location's stock, its persistent reservation
 * and the reservations of the location are read. With no stock location, the
 * stock of every visible warehouse of the scope is aggregated, as the
 * conversion always read it.
 */
async function loadAvailableMillsByItem(
  db: TenantDb,
  input: {
    tenantId: string
    warehouseId: string | null
    itemIds: readonly string[]
    ownReservedMills: ReadonlyMap<string, bigint>
    scope: BranchScope
  },
): Promise<Map<string, bigint>> {
  const available = new Map<string, bigint>()
  if (input.itemIds.length === 0) return available

  const stockByItem = new Map<string, { currentMills: bigint; reservedMills: bigint }>()
  if (input.warehouseId) {
    const stockRows = await db
      .select({
        itemId: warehouseStock.itemId,
        currentStock: warehouseStock.currentStock,
        reservedStock: warehouseStock.reservedStock,
      })
      .from(warehouseStock)
      .where(
        and(
          eq(warehouseStock.tenantId, input.tenantId),
          eq(warehouseStock.warehouseId, input.warehouseId),
          inArray(warehouseStock.itemId, [...input.itemIds]),
        )
      )
    for (const row of stockRows) {
      stockByItem.set(row.itemId.toLowerCase(), {
        currentMills: parseBaseQuantityText(row.currentStock).mills,
        reservedMills: parseBaseQuantityText(row.reservedStock, { allowNegative: false }).mills,
      })
    }
  } else {
    // Every row is validated by itself (the single-row storage bound) and the
    // sums accumulate as unbounded bigints, so a sum of many rows never fails
    // the bound of one row.
    const stockRows = await db
      .select({
        itemId: warehouseStock.itemId,
        currentStock: warehouseStock.currentStock,
        reservedStock: warehouseStock.reservedStock,
      })
      .from(warehouseStock)
      .innerJoin(warehouses, and(eq(warehouseStock.warehouseId, warehouses.id), eq(warehouses.tenantId, input.tenantId)))
      .where(
        and(
          eq(warehouseStock.tenantId, input.tenantId),
          inArray(warehouseStock.itemId, [...input.itemIds]),
          eq(warehouses.tenantId, input.tenantId),
          warehouseBranchFilter(input.scope, warehouses.branchId),
        )
      )
    for (const row of stockRows) {
      const key = row.itemId.toLowerCase()
      const existing = stockByItem.get(key)
      stockByItem.set(key, {
        currentMills: (existing?.currentMills ?? BigInt(0)) + parseBaseQuantityText(row.currentStock).mills,
        reservedMills: (existing?.reservedMills ?? BigInt(0)) + parseBaseQuantityText(row.reservedStock, { allowNegative: false }).mills,
      })
    }
  }

  const dynamicByItem = new Map<string, bigint>()
  const accumulate = (snapshotMills: ReadonlyMap<string, bigint>): void => {
    for (const [itemId, mills] of snapshotMills) {
      const key = itemId.toLowerCase()
      dynamicByItem.set(key, (dynamicByItem.get(key) ?? BigInt(0)) + mills)
    }
  }
  if (input.warehouseId) {
    const snapshot = await loadSaleStockReservations(db, {
      tenantId: input.tenantId,
      warehouseId: input.warehouseId,
    })
    accumulate(snapshot.snapshotMills)
  } else {
    const visibleWarehouses = await db
      .select({ id: warehouses.id })
      .from(warehouses)
      .where(
        and(
          eq(warehouses.tenantId, input.tenantId),
          warehouseBranchFilter(input.scope, warehouses.branchId),
        )
      )
      .orderBy(warehouses.id)
    for (const warehouse of visibleWarehouses) {
      const snapshot = await loadSaleStockReservations(db, {
        tenantId: input.tenantId,
        warehouseId: warehouse.id,
      })
      accumulate(snapshot.snapshotMills)
    }
    // Work orders without a stock location belong to no warehouse snapshot,
    // so their commitments are read once here, in the same scope the stock
    // above was aggregated with — even when no warehouse is visible.
    const warehouseLessWorkOrders = await db
      .select({
        itemId: workOrderParts.itemId,
        reservedQty: sql<string>`COALESCE(SUM(CAST(${workOrderParts.quantity} AS DECIMAL)), 0)`,
      })
      .from(workOrderParts)
      .innerJoin(workOrders, and(eq(workOrderParts.workOrderId, workOrders.id), eq(workOrders.tenantId, input.tenantId)))
      .where(and(
        eq(workOrderParts.tenantId, input.tenantId),
        eq(workOrders.tenantId, input.tenantId),
        inArray(workOrderParts.itemId, [...input.itemIds]),
        isNull(workOrders.warehouseId),
        inArray(workOrders.status, [...WORK_ORDER_RESERVING_STATUSES]),
        branchFilter(input.scope, workOrders.branchId),
      ))
      .groupBy(workOrderParts.itemId)
    for (const row of warehouseLessWorkOrders) {
      if (!row.itemId) continue
      const key = row.itemId.toLowerCase()
      const mills = parseAggregateBaseQuantityMills(row.reservedQty, { allowNegative: false })
      dynamicByItem.set(key, (dynamicByItem.get(key) ?? BigInt(0)) + mills)
    }
  }

  for (const itemId of input.itemIds) {
    const key = itemId.toLowerCase()
    const stock = stockByItem.get(key)
    const currentMills = stock?.currentMills ?? BigInt(0)
    const persistentReservedMills = stock?.reservedMills ?? BigInt(0)
    const dynamicMills = dynamicByItem.get(key) ?? BigInt(0)
    const ownMills = input.ownReservedMills.get(key) ?? BigInt(0)
    const competingDynamicMills = dynamicMills > ownMills ? dynamicMills - ownMills : BigInt(0)
    available.set(key, currentMills - persistentReservedMills - competingDynamicMills)
  }
  return available
}

/** Refuses a shortage through the shared availability contract with the exact amounts. */
function assertStockCovered(availableMills: bigint, demandMills: bigint, itemName: string): void {
  try {
    checkAvailability(availableMills, demandMills)
  } catch (error) {
    if (isUomError(error) && error.code === 'INSUFFICIENT_STOCK') {
      const available = availableMills > BigInt(0) ? availableMills : BigInt(0)
      throw uomError(
        'INSUFFICIENT_STOCK',
        `Insufficient stock for "${itemName}". Available: ${formatBaseQuantity(available)}, Required: ${formatBaseQuantity(demandMills)}`,
      )
    }
    throw error
  }
}

// POST convert approved estimate to work order (supports partial conversion)
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // E5: Check permission
    const permError = requirePermission(session, 'manageInsuranceEstimates')
    if (permError) return permError

    const quotaError = await requireQuota(session.user.tenantId, 'essential')
    if (quotaError) return quotaError

    // Resolve valid user ID (session.user.id may be accountId for stale JWTs)
    const userId = await resolveUserIdRequired(session)

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id: estimateId } = paramsParsed.data

    // Execute with RLS tenant context
    return await withTenantTransaction(session, async (db, client) => {
      // The currency of the tenant decides the number of decimals of every amount below.
      const currency = await getTenantCurrency(db, session.user.tenantId)
      const scope = scopeOf(session)

      const lockedEstimate = await lockEstimateForUpdate(db, estimateId, session.user.tenantId)
      if (!lockedEstimate) {
        return NextResponse.json({ error: 'Estimate not found' }, { status: 404 })
      }

      // Station 1.9b: the estimate belongs to the branch of its stock
      // location, and the conversion changes that estimate and creates a work
      // order in that branch. A scoped person may convert only the estimates
      // of the stock locations of their own branches; an estimate without a
      // stock location belongs to no branch, so only a company-wide person
      // may convert it. The check sits before the first write, so a refusal
      // can never leave a half-converted estimate behind.
      const [estimateWarehouse] = lockedEstimate.warehouseId
        ? await db.select({ branchId: warehouses.branchId })
            .from(warehouses)
            .where(and(
              eq(warehouses.id, lockedEstimate.warehouseId),
              eq(warehouses.tenantId, session.user.tenantId)
            ))
            .limit(1)
        : []
      requireBranchAccess(scope, estimateWarehouse?.branchId ?? null)

      // Parse request body (empty body is OK for backward compatibility)
      let checkOnly = false
      let itemAdjustments: { itemId: string; action: 'convert' | 'skip' | 'partial'; quantity?: number }[] = []
      try {
        const parsed = await validateBody(request, convertEstimateSchema)
        if (!parsed.success) return parsed.response
        checkOnly = parsed.data.checkOnly
        itemAdjustments = parsed.data.itemAdjustments
      } catch {
        // Empty body is OK for backward compatibility
      }

      // Review round 1, R1-14: the validator matches a supplied identifier in
      // its canonical form, so this conversion matches the same form in the
      // execution as well. An adjustment whose identifier is spelled in another
      // case is the adjustment of that line, not a second adjustment nobody
      // reads: the line would otherwise convert with its original quantity.
      itemAdjustments = itemAdjustments.map((adjustment) => ({
        ...adjustment,
        itemId: normalizeReferenceId(adjustment.itemId) ?? adjustment.itemId,
      }))

      const estimate = lockedEstimate
      const estimateItems = await readEstimateLines(db, estimateId, session.user.tenantId, true)

      // Spec 007 (WSR-012): every relationship this conversion consumes — the
      // carried customer, vehicle and stock location, the work orders the
      // estimate is already linked to, the service types and the inventory
      // items of the lines, and the lines the request adjusts — is checked
      // against the authenticated tenant, the effective scope and the parent
      // estimate before the stock disclosure and before the first write, for
      // `checkOnly` as well as for the conversion itself. The insurance company
      // and the assessor are not consumed here: they are validated on the
      // estimate itself.
      const consumed: TenantReference[] = []
      if (estimate.warehouseId) consumed.push({ kind: 'warehouse', id: estimate.warehouseId })
      if (estimate.customerId) consumed.push({ kind: 'customer', id: estimate.customerId })
      if (estimate.vehicleId) consumed.push({ kind: 'vehicle', id: estimate.vehicleId })
      if (estimate.workOrderId) consumed.push({ kind: 'workOrder', id: estimate.workOrderId })
      for (const linkedId of estimate.workOrderIds || []) consumed.push({ kind: 'workOrder', id: linkedId })
      for (const item of estimateItems) {
        if (item.serviceTypeId) consumed.push({ kind: 'serviceType', id: item.serviceTypeId })
        // The inventory item of every part is validated below without a row
        // lock: the inventory prelock of plan §6.3 locks the complete set
        // FOR UPDATE after the document counter. Locking it FOR SHARE here
        // and then FOR UPDATE would deadlock two conversions that share an
        // item.
        if (item.convertedToWorkOrderId) consumed.push({ kind: 'workOrder', id: item.convertedToWorkOrderId })
      }
      for (const adjustment of itemAdjustments) {
        // The adjusted lines are written by this conversion.
        consumed.push({ kind: 'estimateLine', id: adjustment.itemId, estimateId: estimate.id, lock: 'update' })
      }
      await lockReferences(db, session, consumed)

      // The inventory items are validated before any stock is disclosed and
      // before the first write, without a row lock (see the prelock below).
      const estimateItemIds = [...new Set(
        estimateItems
          .map((item) => (item.itemId ? normalizeReferenceId(item.itemId) : null))
          .filter((id): id is string => id !== null),
      )].sort()
      const itemRowsById = new Map<string, typeof items.$inferSelect>()
      if (estimateItemIds.length > 0) {
        const itemRows = await db
          .select()
          .from(items)
          .where(and(eq(items.tenantId, session.user.tenantId), inArray(items.id, estimateItemIds)))
          .orderBy(items.id)
        for (const row of itemRows) itemRowsById.set(row.id.toLowerCase(), row)
        if (itemRowsById.size !== estimateItemIds.length) throw new ReferenceUnavailableError()
      }

      const isDirectEstimate = estimate.estimateType === 'direct'

      // Reject terminal/invalid statuses explicitly (defense-in-depth)
      if (['rejected', 'cancelled'].includes(estimate.status)) {
        return NextResponse.json({ error: `Cannot convert a ${estimate.status} estimate` }, { status: 400 })
      }

      // Validate current status based on estimate type
      if (isDirectEstimate) {
        // Direct estimates can be converted from draft or work_order_created (for remaining items)
        if (!['draft', 'work_order_created'].includes(estimate.status)) {
          return NextResponse.json({ error: 'Cannot convert this estimate' }, { status: 400 })
        }
      } else {
        // Insurance estimates require approval, or work_order_created for remaining items
        if (!['approved', 'partially_approved', 'work_order_created'].includes(estimate.status)) {
          return NextResponse.json({ error: 'Can only convert approved or partially approved estimates' }, { status: 400 })
        }
      }

      // Get items to convert - only items not yet converted
      // For direct estimates: all items at original amounts
      // For insurance estimates: only approved/price_adjusted items at approved amounts
      // C7: Services must have hours > 0 to be converted
      const approvedServices = estimateItems.filter(
        item => item.itemType === 'service' &&
                !item.convertedToWorkOrderId && // Not yet converted
                parseFloat(item.hours || '0') > 0 && // C7: Must have positive hours
                (isDirectEstimate || ['approved', 'price_adjusted'].includes(item.status))
      )

      // Track services with zero hours that would otherwise be approved
      const servicesWithZeroHours = estimateItems.filter(
        item => item.itemType === 'service' &&
                !item.convertedToWorkOrderId && // Not yet converted
                parseFloat(item.hours || '0') <= 0 && // Zero or negative hours
                (isDirectEstimate || ['approved', 'price_adjusted'].includes(item.status))
      )

      // E1: Track parts that would be approved but lack itemId (cannot be added to work order)
      const partsNeedingInventoryLink = estimateItems.filter(
        item => item.itemType === 'part' &&
                !item.convertedToWorkOrderId && // Not yet converted
                !item.itemId && // Missing inventory item link
                (isDirectEstimate || ['approved', 'price_adjusted'].includes(item.status))
      )

      // C7: Parts must have itemId and quantity > 0 to be converted to work order
      const approvedParts = estimateItems.filter(
        item => item.itemType === 'part' &&
                !item.convertedToWorkOrderId && // Not yet converted
                item.itemId && // Must have linked inventory item
                parseFloat(item.quantity || '0') > 0 && // C7: Must have positive quantity
                (isDirectEstimate || ['approved', 'price_adjusted'].includes(item.status))
      )

      if (approvedServices.length === 0 && approvedParts.length === 0) {
        // E1: Include info about skipped parts in the error
        if (partsNeedingInventoryLink.length > 0) {
          return NextResponse.json({
            error: `No items to convert. ${partsNeedingInventoryLink.length} part(s) were skipped because they are not linked to inventory items.`
          }, { status: 400 })
        }
        return NextResponse.json({ error: 'No items to convert. All eligible items may have already been converted.' }, { status: 400 })
      }

      // The shared reservation reader of the stock location: the draft work
      // orders, the active holds and the stock-holding estimates reserve the
      // stock (FR-044, T071). The estimate's own reservation is excluded once,
      // and the repeated demand of one item is aggregated in exact base mills.
      const ownReservedMills = ownReservationMillsByItem(estimate, estimateItems)
      const approvedPartItemIds = [...new Set(
        approvedParts
          .map((part) => part.itemId?.toLowerCase() ?? null)
          .filter((id): id is string => id !== null),
      )].sort()
      const availableByItem = await loadAvailableMillsByItem(db, {
        tenantId: session.user.tenantId,
        warehouseId: estimate.warehouseId,
        itemIds: approvedPartItemIds,
        ownReservedMills,
        scope,
      })

      // Check stock availability for all parts
      const stockInfo: {
        itemId: string // estimate item id
        partName: string
        inventoryItemId: string
        requiredQty: number
        availableStock: number
        hasStockIssue: boolean
        trackStock: boolean
      }[] = []
      const cumulativeDemandMills = new Map<string, bigint>()

      for (const part of approvedParts) {
        if (part.itemId) {
          const item = itemRowsById.get(part.itemId.toLowerCase())
          if (item) {
            const requiredQty = parseFloat(part.quantity || '1')
            const trackStock = item.trackStock
            const itemKey = part.itemId.toLowerCase()
            const requiredMills = parseBaseQuantityText(part.quantity ?? '1', { allowNegative: false }).mills
            const priorMills = cumulativeDemandMills.get(itemKey) ?? BigInt(0)
            const itemAvailableMills = availableByItem.get(itemKey) ?? BigInt(0)
            const remainingMills = itemAvailableMills > priorMills
              ? itemAvailableMills - priorMills
              : BigInt(0)
            cumulativeDemandMills.set(
              itemKey,
              priorMills + requiredMills,
            )

            stockInfo.push({
              itemId: part.id,
              partName: part.partName || item.name,
              inventoryItemId: part.itemId,
              requiredQty,
              availableStock: Number(remainingMills) / 1000,
              hasStockIssue: trackStock && requiredMills > remainingMills,
              trackStock,
            })
          }
        }
      }

      // If checkOnly, return stock availability info
      if (checkOnly) {
        const itemsWithStockIssues = stockInfo.filter(s => s.hasStockIssue)
        return NextResponse.json({
          checkOnly: true,
          canConvert: true,
          services: approvedServices.length,
          parts: approvedParts.length,
          partsNeedingInventoryLink: partsNeedingInventoryLink.length,
          stockInfo,
          hasStockIssues: itemsWithStockIssues.length > 0,
          itemsWithStockIssues,
        })
      }

      // Build adjustment map from user decisions
      const adjustmentMap = new Map<string, typeof itemAdjustments[number]>()
      for (const adj of itemAdjustments) {
        adjustmentMap.set(adj.itemId, adj)
      }

      // Process parts based on stock and user adjustments
      const partsToConvert: (typeof approvedParts[0] & { adjustedQuantity?: number })[] = []
      const partsSkippedNoStock: { part: typeof approvedParts[0], reason: string }[] = []
      const partsSkippedByUser: typeof approvedParts = []

      // The remaining available stock per item, consumed line by line in the
      // order of the estimate lines: repeated demand is compared against what
      // the earlier lines already took, never against the same point twice.
      const remainingByItem = new Map<string, bigint>()
      for (const [itemId, available] of availableByItem) {
        remainingByItem.set(itemId, available > BigInt(0) ? available : BigInt(0))
      }
      const remainingOf = (itemId: string): bigint => remainingByItem.get(itemId) ?? BigInt(0)
      const consume = (itemId: string, quantityMills: bigint): void => {
        const before = remainingOf(itemId)
        remainingByItem.set(itemId, before > quantityMills ? before - quantityMills : BigInt(0))
      }

      for (const part of approvedParts) {
        const info = stockInfo.find(s => s.itemId === part.id)
        const adjustment = adjustmentMap.get(part.id)
        const itemKey = part.itemId?.toLowerCase() ?? null

        if (adjustment) {
          // User made a decision for this item
          if (adjustment.action === 'skip') {
            partsSkippedByUser.push(part)
            continue
          } else if (adjustment.action === 'partial' && adjustment.quantity !== undefined) {
            // Validate partial quantity
            if (adjustment.quantity <= 0) {
              partsSkippedByUser.push(part)
              continue
            }
            const requestedMills = parseBaseQuantityText(String(adjustment.quantity), { allowNegative: false }).mills
            const remainingMills = itemKey ? remainingOf(itemKey) : BigInt(0)
            if (info && info.trackStock && requestedMills > remainingMills) {
              return NextResponse.json({
                error: `Invalid quantity for ${part.partName}. Requested: ${adjustment.quantity}, Available: ${Number(remainingMills) / 1000}`
              }, { status: 400 })
            }
            if (info?.trackStock && itemKey) consume(itemKey, requestedMills)
            partsToConvert.push({ ...part, adjustedQuantity: adjustment.quantity })
            continue
          }
          // action === 'convert' - fall through to normal processing
        }

        // No user adjustment or action is 'convert' - check stock
        const requiredMills = parseBaseQuantityText(part.quantity ?? '1', { allowNegative: false }).mills
        if (info?.trackStock && itemKey) {
          const remainingMills = remainingOf(itemKey)
          if (requiredMills > remainingMills) {
            partsSkippedNoStock.push({
              part,
              reason: `Insufficient stock (need: ${info.requiredQty}, available: ${Number(remainingMills) / 1000})`
            })
            continue
          }
          consume(itemKey, requiredMills)
        }

        partsToConvert.push(part)
      }

      // If nothing can be converted at all, return error
      if (approvedServices.length === 0 && partsToConvert.length === 0) {
        // Issue #59: Append skip reasons instead of overwriting
        for (const { part, reason } of partsSkippedNoStock) {
          const existing = part.conversionSkippedReason
          await db.update(insuranceEstimateItems)
            .set({ conversionSkippedReason: existing ? `${existing}; ${reason}` : reason })
            .where(and(eq(insuranceEstimateItems.id, part.id), eq(insuranceEstimateItems.estimateId, estimateId), eq(insuranceEstimateItems.tenantId, session.user.tenantId)))
        }

        for (const part of partsSkippedByUser) {
          const reason = 'Skipped by user during conversion'
          const existing = part.conversionSkippedReason
          await db.update(insuranceEstimateItems)
            .set({ conversionSkippedReason: existing ? `${existing}; ${reason}` : reason })
            .where(and(eq(insuranceEstimateItems.id, part.id), eq(insuranceEstimateItems.estimateId, estimateId), eq(insuranceEstimateItems.tenantId, session.user.tenantId)))
        }

        return NextResponse.json({
          error: 'No items could be converted due to insufficient stock',
          skippedItems: partsSkippedNoStock.map(p => ({
            name: p.part.partName || 'Unknown part',
            reason: p.reason
          }))
        }, { status: 400 })
      }

      // Calculate totals from items that will actually be converted
      // Build line items for tax template calculation
      const lineItems: { itemId: string | null; lineTotal: string }[] = []
      for (const service of approvedServices) {
        const amount = moneyText(
          isDirectEstimate ? service.originalAmount : (service.approvedAmount || service.originalAmount),
          currency,
        )
        lineItems.push({ itemId: null, lineTotal: amount })
      }
      for (const part of partsToConvert) {
        const hasAdjustedQty = 'adjustedQuantity' in part && part.adjustedQuantity !== undefined
        const originalUnitPrice = moneyText(part.unitPrice || '0', currency)
        const originalAmount = moneyText(part.originalAmount, currency)
        const approvedAmount = moneyText(part.approvedAmount || part.originalAmount, currency)

        // Compute the same adjusted unit price used for work order line items
        let finalUnitPrice: string
        if (isDirectEstimate) {
          finalUnitPrice = originalUnitPrice
        } else {
          if (approvedAmount !== originalAmount && Number(originalAmount) > 0) {
            const adjustmentRatio = Number(approvedAmount) / Number(originalAmount)
            finalUnitPrice = mulMoney(originalUnitPrice, adjustmentRatio, currency)
          } else {
            finalUnitPrice = originalUnitPrice
          }
        }

        let lineTotal: string
        if (hasAdjustedQty) {
          lineTotal = mulMoney(finalUnitPrice, part.adjustedQuantity!, currency)
        } else {
          lineTotal = isDirectEstimate ? originalAmount : approvedAmount
        }
        lineItems.push({ itemId: part.itemId || null, lineTotal })
      }

      // Use tax template system for consistent tax calculation across conversion chain
      const taxResult = await recalculateDocumentTax(db, session.user.tenantId, lineItems, { type: 'sales' })
      const subtotal = taxResult.subtotal
      const taxAmount = taxResult.totalTax
      const total = taxResult.total
      const taxBreakdown = taxResult.taxBreakdown

      // Create work order in transaction
      const result = await db.transaction(async (tx) => {
        // Create work order with customer complaint containing estimate info
        const customerComplaint = isDirectEstimate
          ? `Estimate: ${estimate.estimateNo}\n${estimate.incidentDescription || ''}`
          : `Insurance Estimate: ${estimate.estimateNo}\n` +
            `Claim #: ${estimate.claimNumber || 'N/A'}\n` +
            `Policy #: ${estimate.policyNumber || 'N/A'}\n` +
            `Incident: ${estimate.incidentDescription || 'N/A'}`

        const orderNo = await nextCounterNumber(tx, session.user.tenantId, 'WO')

        // Station 1.8: the branch of this work order is the branch of the
        // stock location of the estimate it comes from, and the default
        // branch of the company when the estimate has no stock location.
        // The resolver locks the stock location FOR SHARE, so it cannot move
        // between this decision and the insert below.
        let workOrderBranchId: string
        try {
          if (estimate.warehouseId) {
            workOrderBranchId = await branchOfWarehouse(
              tx as unknown as TenantDb,
              session.user.tenantId,
              estimate.warehouseId
            )
          } else {
            workOrderBranchId = await branchOfDefault(
              tx as unknown as TenantDb,
              session.user.tenantId
            )
          }
        } catch (error) {
          // A conflict of the resolver leaves the transaction here: the
          // transaction is rolled back and the response of the conflict is
          // carried OUT of it, so the caller gets the 409 and not a 500.
          throw new ConversionConflictError(error)
        }

        // Station 1.9, K6: the work order lands in this branch, so the branch
        // has to be inside the scope of the person.
        requireBranchAccess(scope, workOrderBranchId)

        // Pre-lock the complete inventory set of the parts this conversion
        // inserts, in the documented order (plan §6.3): after the document
        // counter, the items (11a), the vocabulary and the mappings (11b) and
        // the stock rows (11c), before the first insert. The commitments are
        // rechecked under these locks.
        if (partsToConvert.length > 0) {
          const demandMillsByItem = new Map<string, bigint>()
          for (const part of partsToConvert) {
            if (!part.itemId) continue
            const key = part.itemId.toLowerCase()
            const hasAdjustedQty = 'adjustedQuantity' in part && part.adjustedQuantity !== undefined
            const finalQuantity = hasAdjustedQty ? String(part.adjustedQuantity) : (part.quantity ?? '1')
            const quantityMills = parseBaseQuantityText(finalQuantity, { allowNegative: false }).mills
            demandMillsByItem.set(
              key,
              (demandMillsByItem.get(key) ?? BigInt(0)) + quantityMills,
            )
          }
          const lockedItemIds = [...demandMillsByItem.keys()].sort()
          if (lockedItemIds.length > 0) {
            // The catalogue of the rows comes from the prelock itself:
            // lockItems locks the items (11a) FOR UPDATE and returns their
            // full rows, so a separate FOR UPDATE read of the same rows in
            // front of it would only lock them a second time.
            const lockedCatalogue = await lockItems(tx as unknown as TenantDb, client as unknown as UomQueryable, session.user.tenantId, lockedItemIds, estimate.warehouseId ?? undefined)
            const lockedItemsById = new Map<string, { name: string; trackStock: boolean }>()
            for (const [itemId, row] of lockedCatalogue) lockedItemsById.set(itemId.toLowerCase(), row)
            if (estimate.warehouseId === null) {
              const visibleWarehouses = await tx
                .select({ id: warehouses.id })
                .from(warehouses)
                .where(
                  and(
                    eq(warehouses.tenantId, session.user.tenantId),
                    warehouseBranchFilter(scope, warehouses.branchId),
                  )
                )
                .orderBy(warehouses.id)
              if (visibleWarehouses.length > 0) {
                await prelockInventory(client as unknown as UomQueryable, {
                  tenantId: session.user.tenantId,
                  itemIds: [],
                  stockPairs: lockedItemIds.flatMap((itemId) =>
                    visibleWarehouses.map((warehouse) => ({ itemId, warehouseId: warehouse.id }))
                  ),
                })
              }
            }
            const lockedAvailable = await loadAvailableMillsByItem(tx as unknown as TenantDb, {
              tenantId: session.user.tenantId,
              warehouseId: estimate.warehouseId,
              itemIds: lockedItemIds,
              ownReservedMills,
              scope,
            })
            for (const itemId of lockedItemIds) {
              const item = lockedItemsById.get(itemId)
              if (!item?.trackStock) continue
              const demandMills = demandMillsByItem.get(itemId) ?? BigInt(0)
              const availableMills = lockedAvailable.get(itemId) ?? BigInt(0)
              assertStockCovered(availableMills, demandMills, item.name)
            }
          }
        }

        const [newWorkOrder] = await tx.insert(workOrders).values(workOrderInsert({
          tenantId: session.user.tenantId,
          orderNo,
          customerId: estimate.customerId,
          vehicleId: estimate.vehicleId,
          warehouseId: estimate.warehouseId, // Carry forward from estimate
          // Station 1.8: the branch of the stock location of the estimate.
          branchId: workOrderBranchId,
          status: 'draft',
          priority: 'normal',
          customerComplaint,
          odometerIn: estimate.odometerIn, // Carry forward from estimate
          createdBy: userId,
          subtotal: toDbAmount(subtotal, currency, { integerDigits: 11 }),
          taxAmount: toDbAmount(taxAmount, currency, { integerDigits: 11 }),
          // The tax breakdown is stored as decimal text, so a reader gets the same amount
          // back whatever wrote it.
          taxBreakdown: toTaxBreakdownJson(taxBreakdown),
          total: toDbAmount(total, currency, { integerDigits: 11 }),
        })).returning()

        // Insert services and mark as converted
        if (approvedServices.length > 0) {
          await tx.insert(workOrderServices).values(
            approvedServices.map(s => {
              const originalAmount = moneyText(s.originalAmount, currency)
              const approvedAmount = moneyText(s.approvedAmount || s.originalAmount, currency)
              const originalRate = moneyText(s.rate || '0', currency)

              let finalRate: string
              let finalAmount: string

              if (isDirectEstimate) {
                finalRate = originalRate
                finalAmount = originalAmount
              } else {
                if (approvedAmount !== originalAmount && Number(originalAmount) > 0) {
                  const adjustmentRatio = Number(approvedAmount) / Number(originalAmount)
                  finalRate = mulMoney(originalRate, adjustmentRatio, currency)
                } else {
                  finalRate = originalRate
                }
                finalAmount = approvedAmount
              }

              return {
                tenantId: session.user.tenantId,
                workOrderId: newWorkOrder.id,
                serviceTypeId: s.serviceTypeId,
                description: s.description,
                hours: s.hours || '1',
                rate: toDbAmount(finalRate, currency, { integerDigits: 11 }),
                amount: toDbAmount(finalAmount, currency, { integerDigits: 11 }),
              }
            })
          )

          // Mark services as converted
          for (const service of approvedServices) {
            await tx.update(insuranceEstimateItems)
              .set({ convertedToWorkOrderId: newWorkOrder.id })
              .where(and(eq(insuranceEstimateItems.id, service.id), eq(insuranceEstimateItems.estimateId, estimateId), eq(insuranceEstimateItems.tenantId, session.user.tenantId)))
          }
        }

        // Insert parts: the stock of every part was rechecked under the
        // inventory locks above.
        if (partsToConvert.length > 0) {
          await tx.insert(workOrderParts).values(
            partsToConvert.map(p => {
              const originalUnitPrice = moneyText(p.unitPrice || '0', currency)

              // Use adjusted quantity if available
              const hasAdjustedQty = 'adjustedQuantity' in p && p.adjustedQuantity !== undefined
              const finalQuantity = hasAdjustedQty ? p.adjustedQuantity! : parseFloat(p.quantity || '1')

              let finalUnitPrice: string
              let finalAmount: string

              if (isDirectEstimate) {
                finalUnitPrice = originalUnitPrice
                finalAmount = mulMoney(originalUnitPrice, finalQuantity, currency)
              } else {
                const originalAmount = moneyText(p.originalAmount, currency)
                const approvedAmount = moneyText(p.approvedAmount || p.originalAmount, currency)

                if (approvedAmount !== originalAmount && Number(originalAmount) > 0) {
                  const adjustmentRatio = Number(approvedAmount) / Number(originalAmount)
                  finalUnitPrice = mulMoney(originalUnitPrice, adjustmentRatio, currency)
                } else {
                  finalUnitPrice = originalUnitPrice
                }

                // If quantity was adjusted, recalculate amount
                if (hasAdjustedQty) {
                  finalAmount = mulMoney(finalUnitPrice, finalQuantity, currency)
                } else {
                  finalAmount = approvedAmount
                }
              }

              return {
                tenantId: session.user.tenantId,
                workOrderId: newWorkOrder.id,
                itemId: p.itemId!,
                quantity: String(finalQuantity),
                unitPrice: toDbAmount(finalUnitPrice, currency, { integerDigits: 11 }),
                total: toDbAmount(finalAmount, currency, { integerDigits: 11 }),
              }
            })
          )

          // Mark parts as converted (with partial note if applicable)
          for (const part of partsToConvert) {
            const hasAdjustedQty = 'adjustedQuantity' in part && part.adjustedQuantity !== undefined
            const originalQty = parseFloat(part.quantity || '1')

            await tx.update(insuranceEstimateItems)
              .set({
                convertedToWorkOrderId: newWorkOrder.id,
                // If partial, note the remaining quantity
                conversionSkippedReason: hasAdjustedQty
                  ? `Partial: ${part.adjustedQuantity} of ${originalQty} converted`
                  : null
              })
              .where(and(eq(insuranceEstimateItems.id, part.id), eq(insuranceEstimateItems.estimateId, estimateId), eq(insuranceEstimateItems.tenantId, session.user.tenantId)))
          }
        }

        // Issue #59: Append skip reasons instead of overwriting
        for (const { part, reason } of partsSkippedNoStock) {
          const existing = part.conversionSkippedReason
          await tx.update(insuranceEstimateItems)
            .set({ conversionSkippedReason: existing ? `${existing}; ${reason}` : reason })
            .where(and(eq(insuranceEstimateItems.id, part.id), eq(insuranceEstimateItems.estimateId, estimateId), eq(insuranceEstimateItems.tenantId, session.user.tenantId)))
        }

        for (const part of partsSkippedByUser) {
          const reason = 'Skipped by user during conversion'
          const existing = part.conversionSkippedReason
          await tx.update(insuranceEstimateItems)
            .set({ conversionSkippedReason: existing ? `${existing}; ${reason}` : reason })
            .where(and(eq(insuranceEstimateItems.id, part.id), eq(insuranceEstimateItems.estimateId, estimateId), eq(insuranceEstimateItems.tenantId, session.user.tenantId)))
        }

        for (const part of partsNeedingInventoryLink) {
          const reason = 'Not linked to inventory item'
          const existing = part.conversionSkippedReason
          await tx.update(insuranceEstimateItems)
            .set({ conversionSkippedReason: existing ? `${existing}; ${reason}` : reason })
            .where(and(eq(insuranceEstimateItems.id, part.id), eq(insuranceEstimateItems.estimateId, estimateId), eq(insuranceEstimateItems.tenantId, session.user.tenantId)))
        }

        // Update estimate status - set work_order_created and link work order(s)
        // AEW-3: Track multiple work orders from partial conversions
        const currentWorkOrderIds = estimate.workOrderIds || []
        const updatedWorkOrderIds = [...currentWorkOrderIds, newWorkOrder.id]

        const updateData: Record<string, unknown> = {
          status: 'work_order_created',
          workOrderIds: updatedWorkOrderIds, // AEW-3: Array of all work orders
          updatedAt: new Date(),
        }
        // Keep workOrderId for backward compatibility (first work order)
        if (!estimate.workOrderId) {
          updateData.workOrderId = newWorkOrder.id
        }

        await tx.update(insuranceEstimates)
          .set(updateData)
          .where(and(eq(insuranceEstimates.id, estimateId), eq(insuranceEstimates.tenantId, session.user.tenantId)))

        return newWorkOrder
      })

      // Fetch the complete work order
      const workOrder = await db.query.workOrders.findFirst({
        where: and(eq(workOrders.id, result.id), eq(workOrders.tenantId, session.user.tenantId)),
        with: {
          customer: true,
          vehicle: true,
          services: {
            where: (line, { eq }) => eq(line.tenantId, session.user.tenantId),
            with: {
              serviceType: true,
            },
          },
          parts: {
            where: (line, { eq }) => eq(line.tenantId, session.user.tenantId),
            with: {
              item: true,
            },
          },
        },
      })

      // Build response with conversion details
      const warnings: string[] = []

      // Count partial conversions
      const partialConversions = partsToConvert.filter(p => 'adjustedQuantity' in p && p.adjustedQuantity !== undefined)

      if (partsSkippedNoStock.length > 0) {
        warnings.push(
          `${partsSkippedNoStock.length} part(s) skipped due to insufficient stock: ${partsSkippedNoStock.map(p => p.part.partName || 'Unknown').join(', ')}. You can convert these later when stock is available.`
        )
      }

      if (partsSkippedByUser.length > 0) {
        warnings.push(
          `${partsSkippedByUser.length} part(s) skipped by user: ${partsSkippedByUser.map(p => p.partName || 'Unknown').join(', ')}`
        )
      }

      if (partialConversions.length > 0) {
        warnings.push(
          `${partialConversions.length} part(s) converted with reduced quantity`
        )
      }

      if (partsNeedingInventoryLink.length > 0) {
        warnings.push(
          `${partsNeedingInventoryLink.length} part(s) skipped because not linked to inventory: ${partsNeedingInventoryLink.map(p => p.partName || p.description || 'Unknown').join(', ')}`
        )
      }

      if (servicesWithZeroHours.length > 0) {
        warnings.push(
          `${servicesWithZeroHours.length} service(s) skipped because hours = 0: ${servicesWithZeroHours.map(s => s.description || 'Unknown service').join(', ')}`
        )
      }

      const response: {
        success: boolean
        workOrder: typeof workOrder
        message: string
        warnings?: string[]
        converted: { services: number; parts: number; partialParts: number }
        skipped: { noStock: number; noInventoryLink: number; byUser: number; zeroHourServices: number }
      } = {
        success: true,
        workOrder,
        message: `Work order ${result.orderNo} created successfully`,
        converted: {
          services: approvedServices.length,
          parts: partsToConvert.length,
          partialParts: partialConversions.length,
        },
        skipped: {
          noStock: partsSkippedNoStock.length,
          noInventoryLink: partsNeedingInventoryLink.length,
          byUser: partsSkippedByUser.length,
          zeroHourServices: servicesWithZeroHours.length,
        },
      }

      if (warnings.length > 0) {
        response.warnings = warnings
      }

      // Broadcast changes for both estimate and work order
      logAndBroadcast(session.user.tenantId, 'estimate', 'updated', estimateId, estimateWarehouse?.branchId ? { branchIds: [estimateWarehouse.branchId] } : undefined)
      logAndBroadcast(session.user.tenantId, 'work-order', 'created', result.id, { branchIds: [result.branchId] })

      return NextResponse.json(response)
    })
  } catch (error) {
    // Spec 007: an unavailable supplied reference is the generic 400 of the
    // reference contract, mapped before every other answer.
    const referenceRefusal = referenceErrorResponse(request, error)
    if (referenceRefusal) return referenceRefusal

    // Station 1.9b: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500. The mapping comes before every other answer.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal

    // Station 6.1 (T071): the insufficient stock refusal of the locked
    // recheck keeps its stable 400 refusal contract, never a 500.
    const uomRefusal = uomErrorResponse(error)
    if (uomRefusal) return uomRefusal

    const message = error instanceof Error ? error.message : ''
    if (message === 'USER_NOT_FOUND') {
      return NextResponse.json({ error: 'User not found for this tenant. Please log out and log in again.' }, { status: 400 })
    }
    // A conflict of the hierarchy that happened inside the transaction comes
    // back as its own 409 (or 403), never as a 500.
    if (error instanceof ConversionConflictError) {
      const conflict = hierarchyErrorResponse(error.conflict)
      if (conflict) return conflict
    }
    logError('api/insurance-estimates/[id]/convert', error)
    // An amount that does not fit the money column is a bad request, not a server fault.
    if (error instanceof MoneyScaleError || error instanceof MoneyRangeError) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }
    return NextResponse.json({ error: 'Failed to convert estimate' }, { status: 500 })
  }
}
