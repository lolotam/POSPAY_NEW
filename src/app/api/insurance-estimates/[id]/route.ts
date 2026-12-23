import { assertUniqueClaimNumber, ClaimNumberConflict } from '@/lib/insurance/claim-number'
import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { branches, insuranceEstimates, insuranceEstimateItems, insuranceEstimateAttachments, customers, vehicles, insuranceCompanies, insuranceAssessors, workOrders, workOrderParts, warehouseStock, heldSales, warehouses, files, insuranceEstimateRevisions } from '@/lib/db/schema'
import { eq, and, sql, inArray } from 'drizzle-orm'
import { requirePermission } from '@/lib/auth/roles'
import { deleteEstimateAttachmentFiles } from '@/lib/utils/file-cleanup'
import { deleteObjectIfUnreferenced } from '@/lib/files/storage-lifecycle'
import { hasForeignFileDependencies } from '@/lib/validation/ownership-checks'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { triggerNotification } from '@/lib/notifications/auto-trigger'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { updateInsuranceEstimateSchema } from '@/lib/validation/schemas/insurance'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { branchFilter, requireBranchAccess, scopeOf, warehouseBranchFilter, assertRowInScope, requireCompanyScreen } from '@/lib/branches/scope'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { resolveAttachmentBranch } from '@/lib/files/attachment-access'
import {
  lockReferences,
  referenceErrorResponse,
  type TenantReference,
} from '@/lib/validation/tenant-references'
import { readHeldLineBaseMills } from '@/lib/uom/availability'
import { uomError } from '@/lib/uom/errors'
import { parseAggregateBaseQuantityMills, parseBaseQuantityText } from '@/lib/uom/quantity'
import { uomErrorResponse } from '@/lib/uom/http'

// E12: Valid status transitions for estimates
// Issue 10: Allow cancellation from more statuses
const validStatusTransitions: Record<string, string[]> = {
  draft: ['submitted', 'cancelled'],
  submitted: ['under_review', 'cancelled'],
  under_review: ['approved', 'partially_approved', 'rejected', 'cancelled'],
  approved: ['work_order_created', 'cancelled'],
  partially_approved: ['work_order_created', 'draft', 'cancelled'], // Can revise (back to draft), convert, or cancel
  rejected: ['draft', 'cancelled'], // Can revise (back to draft) or cancel
  work_order_created: [], // Terminal state
  cancelled: [], // Terminal state
}

/**
 * The values this update stores, from the locked row, the status rules and
 * the difference between an omitted field and an explicit null.
 *
 * A field the request omits keeps the stored value; a field the request
 * sends as null clears it. A field that the status of the estimate does not
 * allow to change keeps the stored value, even when the request sends it:
 * the value that is stored is the one the operation consumes.
 */
function storedEstimateValues(
  estimate: typeof insuranceEstimates.$inferSelect,
  request: {
    customerId?: string | null
    vehicleId?: string | null
    insuranceCompanyId?: string | null
    assessorId?: string | null
  },
): {
  customerId: string | null
  vehicleId: string | null
  insuranceCompanyId: string | null
  assessorId: string | null
} {
  const draft = estimate.status === 'draft'
  const reviewable = [
    'submitted',
    'under_review',
    'approved',
    'rejected',
    'partially_approved',
  ].includes(estimate.status)

  return {
    customerId:
      draft && request.customerId !== undefined
        ? request.customerId || null
        : estimate.customerId,
    vehicleId:
      draft && request.vehicleId !== undefined
        ? request.vehicleId || null
        : estimate.vehicleId,
    insuranceCompanyId:
      draft && request.insuranceCompanyId !== undefined
        ? request.insuranceCompanyId || null
        : estimate.insuranceCompanyId,
    assessorId:
      (draft || reviewable) && request.assessorId !== undefined
        ? request.assessorId || null
        : estimate.assessorId,
  }
}

// GET single insurance estimate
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
    return await withTenant(session, async (db) => {
      // Station 1.9b: an estimate belongs to the branch of its stock
      // location. A scoped person sees only the estimates of the stock
      // locations of their own branches; an estimate of another branch is
      // answered like an estimate that does not exist.
      const tenantId = session.user.tenantId
      const conditions = [eq(insuranceEstimates.id, id), eq(insuranceEstimates.tenantId, tenantId)]
      const scoped = warehouseBranchFilter(scopeOf(session), warehouses.branchId)
      if (scoped) {
        conditions.push(inArray(
          insuranceEstimates.id,
          db.select({ id: insuranceEstimates.id })
            .from(insuranceEstimates)
            .leftJoin(warehouses, and(eq(insuranceEstimates.warehouseId, warehouses.id), eq(warehouses.tenantId, tenantId)))
            .where(and(scoped, eq(insuranceEstimates.tenantId, tenantId)))
        ))
      }

      const estimate = await db.query.insuranceEstimates.findFirst({
        where: and(...conditions),
        with: {
          customer: true,
          vehicle: true,
          insuranceCompany: true,
          assessor: true,
          workOrder: true,
          createdByUser: { columns: { id: true, fullName: true, email: true, role: true } },
          submittedByUser: { columns: { id: true, fullName: true, email: true, role: true } },
          items: {
            where: eq(insuranceEstimateItems.tenantId, tenantId),
            with: {
              serviceType: true,
              item: true,
            },
            orderBy: (items, { asc }) => [asc(items.sortOrder)],
          },
          revisions: {
            where: eq(insuranceEstimateRevisions.tenantId, tenantId),
            orderBy: (revisions, { desc }) => [desc(revisions.revisionNumber)],
          },
        },
      })

      if (!estimate) {
        return NextResponse.json({ error: 'Insurance estimate not found' }, { status: 404 })
      }

      const [branch] = estimate.warehouseId
        ? await db.select({ timezone: branches.timezone })
          .from(warehouses)
          .innerJoin(branches, and(eq(warehouses.branchId, branches.id), eq(branches.tenantId, tenantId)))
          .where(and(eq(warehouses.id, estimate.warehouseId), eq(warehouses.tenantId, tenantId)))
        : []
      const currencyCode = await getTenantCurrency(db, tenantId)
      const printableEstimate = { ...estimate, branchTimeZone: branch?.timezone ?? null, currencyCode }

      // Enrich items with availableStock (computed from warehouseStock + reservations)
      const stockItemIds = estimate.items
        .filter(item => item.item && !Array.isArray(item.item) && item.item.trackStock && item.itemId)
        .map(item => item.itemId as string)

      if (stockItemIds.length === 0) {
        return NextResponse.json(printableEstimate)
      }

      const warehouseId = estimate.warehouseId

      // 1. Get warehouse stock and its persistent reservation (batch), in
      // exact base mills. The persistent reservation of a stock location is
      // one balance that already includes the outbound transfers reserved
      // there (8G), so it is counted once and the transfers are not read a
      // second time.
      const currentStockMills = new Map<string, bigint>()
      const reservedMills = new Map<string, bigint>()
      const addReservedMills = (itemId: string, mills: bigint): void => {
        const current = reservedMills.get(itemId) ?? BigInt(0)
        reservedMills.set(itemId, current + mills)
      }
      if (warehouseId) {
        const stockData = await db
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
            warehouseBranchFilter(scopeOf(session), warehouses.branchId)
          ))
        for (const s of stockData) {
          currentStockMills.set(s.itemId, parseBaseQuantityText(s.currentStock).mills)
          addReservedMills(s.itemId, parseBaseQuantityText(s.reservedStock, { allowNegative: false }).mills)
        }
      } else {
        // Every row is validated by itself (the single-row storage bound) and the
        // sums accumulate as unbounded bigints, so a sum of many rows never
        // fails the bound of one row.
        const stockData = await db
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
            warehouseBranchFilter(scopeOf(session), warehouses.branchId)
          ))
        for (const s of stockData) {
          currentStockMills.set(s.itemId, (currentStockMills.get(s.itemId) ?? BigInt(0)) + parseBaseQuantityText(s.currentStock).mills)
          addReservedMills(s.itemId, parseBaseQuantityText(s.reservedStock, { allowNegative: false }).mills)
        }
      }

      // 2. Reservations from work orders
      const woReservedWhere = and(
        inArray(workOrderParts.itemId, stockItemIds),
        sql`${workOrders.status} IN ('draft', 'confirmed', 'in_progress', 'completed')`,
        warehouseId ? eq(workOrders.warehouseId, warehouseId) : undefined,
        // Station 1.9b: a scoped person sees the reservations of their own
        // branches only.
        branchFilter(scopeOf(session), workOrders.branchId)
      )
      const woReserved = await db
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
        branchFilter(scopeOf(session), heldSales.branchId)
      )
      const heldSalesData = await db.query.heldSales.findMany({ where: heldSalesWhere })
      for (const held of heldSalesData) {
        const cartItems = held.cartItems as Array<Record<string, unknown>>
        if (!Array.isArray(cartItems)) {
          throw uomError('UOM_SNAPSHOT_INVALID', 'The held cart items must be an array')
        }
        for (const ci of cartItems) {
          if (typeof ci !== 'object' || ci === null || Array.isArray(ci)) {
            throw uomError('UOM_SNAPSHOT_INVALID', 'The held line must be an object')
          }
          const itemId = ci.itemId
          if (typeof itemId !== 'string' || itemId.length === 0) continue
          // The identifiers of the items of the estimate are the identifiers
          // of the database (lower case), so a held line that spells its item
          // in another letter case is still a reservation of that item.
          const itemKey = itemId.toLowerCase()
          if (!stockItemIds.includes(itemKey)) continue
          addReservedMills(itemKey, readHeldLineBaseMills(ci))
        }
      }

      // 4. Reservations from OTHER estimates with holdStock (excluding this one)
      const estReservedWhere = and(
        inArray(insuranceEstimateItems.itemId, stockItemIds),
        eq(insuranceEstimates.holdStock, true),
        warehouseId ? eq(insuranceEstimates.warehouseId, warehouseId) : undefined,
        sql`${insuranceEstimates.status} NOT IN ('cancelled', 'work_order_created')`,
        sql`${insuranceEstimates.id} != ${id}`,
        // Station 1.9b: the other estimates are warehouse-derived rows too.
        scoped
          ? inArray(
              insuranceEstimates.id,
              db.select({ id: insuranceEstimates.id })
                .from(insuranceEstimates)
                .leftJoin(warehouses, and(eq(insuranceEstimates.warehouseId, warehouses.id), eq(warehouses.tenantId, tenantId)))
                .where(and(scoped, eq(insuranceEstimates.tenantId, tenantId)))
            )
          : undefined
      )
      const estReserved = await db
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

      // Attach availableStock to each item's nested item object
      const enrichedItems = estimate.items.map(item => {
        const currentMills = item.itemId ? (currentStockMills.get(item.itemId) ?? BigInt(0)) : BigInt(0)
        const itemReservedMills = item.itemId ? (reservedMills.get(item.itemId) ?? BigInt(0)) : BigInt(0)
        const availableMills = currentMills > itemReservedMills ? currentMills - itemReservedMills : BigInt(0)
        return {
          ...item,
          item: item.item && !Array.isArray(item.item) ? {
            ...item.item,
            availableStock: String(Number(availableMills) / 1000),
            currentStock: String(Number(currentMills) / 1000),
          } : item.item,
        }
      })

      return NextResponse.json({ ...printableEstimate, items: enrichedItems })
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    const uomRefusal = uomErrorResponse(error)
    if (uomRefusal) return uomRefusal
    logError('api/insurance-estimates/[id]', error)
    return NextResponse.json({ error: 'Failed to fetch insurance estimate' }, { status: 500 })
  }
}

// PUT update insurance estimate
export async function PUT(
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

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data
    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // Use transaction with FOR UPDATE to prevent TOCTOU race condition
      const result = await db.transaction(async (tx) => {
        // Spec 007, review round 1 (R1-05, R1-13): the target of the
        // operation is resolved first and it is locked at its first read.
        // A missing estimate keeps its own 404 and the scope of the
        // operation keeps its own 403, before any reference of the request
        // is answered with the generic 400 of the reference contract.
        const [currentEstimate] = await tx
          .select()
          .from(insuranceEstimates)
          .where(
            and(
              eq(insuranceEstimates.id, id),
              eq(insuranceEstimates.tenantId, session.user.tenantId),
            ),
          )
          .for('update')

        if (!currentEstimate) {
          throw new Error('NOT_FOUND')
        }

        // Station 1.9b: a scoped person may change only the estimates of the
        // stock locations of their own branches. An estimate without a stock
        // location belongs to no branch, so only a company-wide person may
        // change it.
        const [estimateWarehouse] = currentEstimate.warehouseId
          ? await tx.select({ branchId: warehouses.branchId })
              .from(warehouses)
              .where(and(
                eq(warehouses.id, currentEstimate.warehouseId),
                eq(warehouses.tenantId, session.user.tenantId)
              ))
              .limit(1)
          : []
        requireBranchAccess(scopeOf(session), estimateWarehouse?.branchId ?? null)

        // Spec 007, review round 1 (R1-11): the explicit null reaches the
        // schema, so an omitted field and a field that is cleared are two
        // different things. The values this update stores are computed from
        // that difference.
        const parsed = await validateBody(request, updateInsuranceEstimateSchema, { keepNulls: true })
        if (!parsed.success) return { error: parsed.response }
        const {
          customerId,
          vehicleId,
          insuranceCompanyId,
          policyNumber,
          claimNumber,
          assessorId,
          assessorName,
          assessorPhone,
          assessorEmail,
          incidentDate,
          incidentDescription,
          odometerIn,
          status,
          insuranceRemarks,
          cancellationReason,
          expectedUpdatedAt,
          holdStock,
        } = parsed.data

        // Spec 007, review round 1 (R1-11, R1-12): the values this update
        // stores are computed from the locked row, the status rules and the
        // difference between an omitted field and an explicit null.
        const stored = storedEstimateValues(currentEstimate, {
          customerId,
          vehicleId,
          insuranceCompanyId,
          assessorId,
        })

        // Spec 007 (WSR-012): every client-supplied relationship of this
        // operation is checked against the authenticated tenant and the
        // effective scope before any business read and before the first write.
        // A refusal throws through the transaction boundary, so nothing of the
        // operation is written.
        const supplied: TenantReference[] = []
        if (customerId) supplied.push({ kind: 'customer', id: customerId })
        if (vehicleId) supplied.push({ kind: 'vehicle', id: vehicleId })
        // Spec 007, review round 1 (R1-11): the company that is checked is
        // the company that is STORED. A request that comes after the draft
        // keeps the company of the estimate, so the company it sends is not
        // checked at all: a request that cannot change the company is never
        // refused because of it.
        // Spec 007, FR-014 (review round 3, CB-R3-06): a reference the
        // request supplies EXPLICITLY has to satisfy the requirements even
        // when its value is the value that is stored already. The estimate
        // of a draft may carry the company of another company (the legacy
        // rows of WSR-012), and a request that sends that identifier again
        // has to be refused: the request supplies the reference, so the
        // reference is checked.
        //
        // After the draft the company of the estimate cannot change any
        // more (review round 1, R1-11), so a request that sends it is not
        // refused because of it.
        if (
          stored.insuranceCompanyId &&
          ((Boolean(insuranceCompanyId) && currentEstimate.status === 'draft') ||
            stored.insuranceCompanyId !== currentEstimate.insuranceCompanyId)
        ) {
          supplied.push({ kind: 'insuranceCompany', id: stored.insuranceCompanyId })
        }
        const pairChanged = stored.assessorId !== currentEstimate.assessorId ||
          stored.insuranceCompanyId !== currentEstimate.insuranceCompanyId
        if (pairChanged && stored.insuranceCompanyId) {
          supplied.push({ kind: 'insuranceCompany', id: stored.insuranceCompanyId })
        }
        if (stored.assessorId && (pairChanged || assessorId === stored.assessorId)) {
          supplied.push(stored.insuranceCompanyId
            ? { kind: 'insuranceAssessorOfCompany', id: stored.assessorId, insuranceCompanyId: stored.insuranceCompanyId }
            : { kind: 'insuranceAssessor', id: stored.assessorId })
        }
        if (assessorId && assessorId !== stored.assessorId) {
          supplied.push({ kind: 'insuranceAssessor', id: assessorId })
        }
        // Spec 007, review round 1 (R1-13): the rows the validator locked
        // are the rows this update reads, so a customer, a vehicle, a
        // company or an assessor is never read again by its id alone.
        await lockReferences(tx, session, supplied)

        // Spec 007: the relationships this update consumes without the
        // request supplying them — the stock location that decides the scope
        // of the estimate and the customer the notification of the result
        // carries — are checked before they are used.
        const consumed: TenantReference[] = []
        if (currentEstimate.warehouseId) consumed.push({ kind: 'warehouse', id: currentEstimate.warehouseId })
        // Spec 007, review round 1 (R1-12): the customer of the notification
        // is the customer this update stores, and it is checked when the
        // notification fires. An unrelated edit of an estimate with an old
        // customer is not refused by a customer the operation does not use.
        const notificationFires = status === 'approved' || status === 'rejected'
        if (
          notificationFires &&
          stored.customerId &&
          stored.customerId === currentEstimate.customerId
        ) {
          consumed.push({ kind: 'customer', id: stored.customerId })
        }
        await lockReferences(tx, session, consumed)

        // Optimistic locking - check if record was modified since client fetched it
        if (expectedUpdatedAt) {
          const clientUpdatedAt = new Date(expectedUpdatedAt).getTime()
          const serverUpdatedAt = currentEstimate.updatedAt ? new Date(currentEstimate.updatedAt).getTime() : 0
          if (serverUpdatedAt > clientUpdatedAt) {
            throw new Error('CONFLICT')
          }
        }

        // E12: Validate status transitions
        if (status && status !== currentEstimate.status) {
          const allowedTransitions = validStatusTransitions[currentEstimate.status] || []
          if (!allowedTransitions.includes(status)) {
            throw new Error(`INVALID_TRANSITION:Cannot change status from '${currentEstimate.status}' to '${status}'. Allowed: ${allowedTransitions.join(', ') || 'none (terminal state)'}`)
          }
        }

        if (currentEstimate.status === 'draft' && currentEstimate.estimateType === 'insurance' &&
          claimNumber && claimNumber !== currentEstimate.claimNumber) {
          await assertUniqueClaimNumber(tx, session.user.tenantId, estimateWarehouse?.branchId ?? null, claimNumber, id)
        }

        // Build update data
        const updateData: Record<string, unknown> = {
          updatedAt: new Date(),
        }

        // Only allow certain fields to be updated based on status
        if (currentEstimate.status === 'draft') {
          if (customerId !== undefined) updateData.customerId = stored.customerId
          if (vehicleId !== undefined) updateData.vehicleId = stored.vehicleId
          if (insuranceCompanyId !== undefined) updateData.insuranceCompanyId = stored.insuranceCompanyId
          if (policyNumber !== undefined) updateData.policyNumber = policyNumber || null
          if (claimNumber !== undefined) updateData.claimNumber = claimNumber || null
          if (assessorId !== undefined) updateData.assessorId = stored.assessorId
          if (assessorName !== undefined) updateData.assessorName = assessorName || null
          if (assessorPhone !== undefined) updateData.assessorPhone = assessorPhone || null
          if (assessorEmail !== undefined) updateData.assessorEmail = assessorEmail || null
          if (incidentDate !== undefined) updateData.incidentDate = incidentDate || null
          if (incidentDescription !== undefined) updateData.incidentDescription = incidentDescription || null
          if (odometerIn !== undefined) updateData.odometerIn = odometerIn || null
        }

        // Allow assessor and incident description updates even after submission (before work order created)
        if (['submitted', 'under_review', 'approved', 'rejected', 'partially_approved'].includes(currentEstimate.status)) {
          if (assessorId !== undefined) updateData.assessorId = stored.assessorId
          if (assessorName !== undefined) updateData.assessorName = assessorName || null
          if (assessorPhone !== undefined) updateData.assessorPhone = assessorPhone || null
          if (assessorEmail !== undefined) updateData.assessorEmail = assessorEmail || null
          if (incidentDescription !== undefined) updateData.incidentDescription = incidentDescription || null
        }

        // Status changes and insurance remarks can be updated at various stages
        if (status !== undefined && status !== null) updateData.status = status
        if (insuranceRemarks !== undefined) updateData.insuranceRemarks = insuranceRemarks || null

        // Allow holdStock to be updated when estimate is not in terminal states
        const stockWarnings: string[] = []
        if (holdStock !== undefined && holdStock !== null && !['work_order_created', 'cancelled'].includes(currentEstimate.status)) {
          updateData.holdStock = holdStock

          // When enabling holdStock, validate stock availability for all items
          if (holdStock && !currentEstimate.holdStock) {
            // Spec 007: the inventory items of the lines this hold consumes are
            // relationships of the operation, so they are checked before the
            // lines are read for the availability answer.
            const holdItems = await tx
              .select({ itemId: insuranceEstimateItems.itemId })
              .from(insuranceEstimateItems)
              .where(and(
                eq(insuranceEstimateItems.estimateId, id),
                eq(insuranceEstimateItems.tenantId, session.user.tenantId),
                eq(insuranceEstimateItems.itemType, 'part')
              ))
            await lockReferences(
              tx,
              session,
              holdItems
                .filter((row): row is { itemId: string } => row.itemId !== null)
                .map((row) => ({ kind: 'item' as const, id: row.itemId }))
            )

            // Get all part items in this estimate with their item details
            const estimateParts = await tx.query.insuranceEstimateItems.findMany({
              where: and(
                eq(insuranceEstimateItems.estimateId, id),
                eq(insuranceEstimateItems.tenantId, session.user.tenantId),
                eq(insuranceEstimateItems.itemType, 'part')
              ),
              with: {
                item: true,
              },
            })

            // Aggregate total quantity needed per unique itemId
            // This handles cases where the same item appears on multiple lines
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const itemQtyMap = new Map<string, { item: any, totalQty: number }>()
            for (const part of estimateParts) {
              const item = Array.isArray(part.item) ? part.item[0] : part.item
              if (!part.itemId || !item || !item.trackStock) continue
              const existing = itemQtyMap.get(part.itemId)
              const partQty = parseFloat(part.quantity || '0')
              if (existing) {
                existing.totalQty += partQty
              } else {
                itemQtyMap.set(part.itemId, { item, totalQty: partQty })
              }
            }

            // Calculate reserved stock from all sources and validate each unique item
            for (const [itemId, { item, totalQty }] of itemQtyMap) {
              let totalReserved = 0

              // 1. Reserved from draft work orders (warehouse-scoped)
              const workOrderWhere = currentEstimate.warehouseId
                ? and(eq(workOrderParts.itemId, itemId), eq(workOrders.status, 'draft'), eq(workOrders.warehouseId, currentEstimate.warehouseId))
                : and(eq(workOrderParts.itemId, itemId), eq(workOrders.status, 'draft'))
              const [workOrderReserved] = await tx
                .select({
                  reservedQty: sql<string>`COALESCE(SUM(CAST(${workOrderParts.quantity} AS DECIMAL)), 0)`,
                })
                .from(workOrderParts)
                .innerJoin(workOrders, eq(workOrderParts.workOrderId, workOrders.id))
                .where(and(
                  eq(workOrderParts.tenantId, session.user.tenantId),
                  eq(workOrders.tenantId, session.user.tenantId),
                  workOrderWhere,
                ))
              totalReserved += parseFloat(workOrderReserved?.reservedQty || '0')

              // 2. Reserved from non-expired held sales (warehouse-scoped)
              const heldSalesWhere = currentEstimate.warehouseId
                ? and(eq(heldSales.warehouseId, currentEstimate.warehouseId), sql`${heldSales.expiresAt} > NOW()`)
                : sql`${heldSales.expiresAt} > NOW()`
              const heldSalesData = await tx.query.heldSales.findMany({
                where: and(eq(heldSales.tenantId, session.user.tenantId), heldSalesWhere),
              })
              for (const held of heldSalesData) {
                const cartItems = held.cartItems as Array<{ itemId: string; quantity: number }>
                if (Array.isArray(cartItems)) {
                  for (const cartItem of cartItems) {
                    if (cartItem.itemId === itemId) {
                      totalReserved += cartItem.quantity || 0
                    }
                  }
                }
              }

              // 3. Reserved from OTHER estimates with holdStock (not this one, warehouse-scoped)
              const otherEstWhere = currentEstimate.warehouseId
                ? and(
                    eq(insuranceEstimateItems.itemId, itemId),
                    eq(insuranceEstimates.holdStock, true),
                    eq(insuranceEstimates.warehouseId, currentEstimate.warehouseId),
                    sql`${insuranceEstimates.status} NOT IN ('cancelled', 'work_order_created')`,
                    sql`${insuranceEstimates.id} != ${id}`
                  )
                : and(
                    eq(insuranceEstimateItems.itemId, itemId),
                    eq(insuranceEstimates.holdStock, true),
                    sql`${insuranceEstimates.status} NOT IN ('cancelled', 'work_order_created')`,
                    sql`${insuranceEstimates.id} != ${id}`
                  )
              const [otherEstimatesReserved] = await tx
                .select({
                  reservedQty: sql<string>`COALESCE(SUM(CAST(${insuranceEstimateItems.quantity} AS DECIMAL)), 0)`,
                })
                .from(insuranceEstimateItems)
                .innerJoin(insuranceEstimates, eq(insuranceEstimateItems.estimateId, insuranceEstimates.id))
                .where(and(
                  eq(insuranceEstimateItems.tenantId, session.user.tenantId),
                  eq(insuranceEstimates.tenantId, session.user.tenantId),
                  otherEstWhere,
                ))
              totalReserved += parseFloat(otherEstimatesReserved?.reservedQty || '0')

              // Get stock from specific warehouse (or aggregated if no warehouse)
              let currentStock = 0
              if (currentEstimate.warehouseId) {
                const [stockData] = await tx
                  .select({
                    totalStock: sql<string>`COALESCE(${warehouseStock.currentStock}, '0')`,
                  })
                  .from(warehouseStock)
                  .where(
                    and(
                      eq(warehouseStock.warehouseId, currentEstimate.warehouseId),
                      eq(warehouseStock.tenantId, session.user.tenantId),
                      eq(warehouseStock.itemId, itemId)
                    )
                  )
                currentStock = parseFloat(stockData?.totalStock || '0')
              } else {
                const [stockData] = await tx
                  .select({
                    totalStock: sql<string>`COALESCE(SUM(CAST(${warehouseStock.currentStock} AS DECIMAL)), 0)`,
                  })
                  .from(warehouseStock)
                  .where(and(eq(warehouseStock.itemId, itemId), eq(warehouseStock.tenantId, session.user.tenantId)))
                currentStock = parseFloat(stockData?.totalStock || '0')
              }
              const availableStock = Math.max(0, currentStock - totalReserved)

              if (totalQty > availableStock) {
                stockWarnings.push(`${item!.name}: need ${totalQty}, available ${availableStock}`)
              }
            }

            // If any items exceed available stock, reject enabling holdStock
            if (stockWarnings.length > 0) {
              throw new Error(`INSUFFICIENT_STOCK:${stockWarnings.join(', ')}`)
            }
          }
        }

        // Add cancellation data if status is cancelled
        if (status === 'cancelled') {
          updateData.cancellationReason = cancellationReason || null
          updateData.cancelledAt = new Date()
          // Issue 20: Release held stock when cancelling
          updateData.holdStock = false
        }

        const [updated] = await tx.update(insuranceEstimates)
          .set(updateData)
          .where(and(eq(insuranceEstimates.id, id), eq(insuranceEstimates.tenantId, session.user.tenantId)))
          .returning()

        return { updated, previousEstimate: currentEstimate, branchId: estimateWarehouse?.branchId ?? null, input: parsed.data }
      })

      if (result.error) return result.error
      const { status, customerId, vehicleId, insuranceCompanyId, assessorId, assessorName,
        incidentDescription, insuranceRemarks, holdStock, policyNumber, claimNumber } = result.input

      // Build change description for activity log
      const prev = result.previousEstimate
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
      if (insuranceCompanyId !== undefined && insuranceCompanyId !== prev.insuranceCompanyId) {
        changes.push('insurance company changed')
      }
      if (assessorId !== undefined && assessorId !== prev.assessorId) {
        changes.push('assessor changed')
      }
      if (assessorName !== undefined && assessorName !== prev.assessorName) {
        changes.push('assessor details updated')
      }
      if (incidentDescription !== undefined && incidentDescription !== prev.incidentDescription) {
        changes.push('incident description updated')
      }
      if (insuranceRemarks !== undefined && insuranceRemarks !== prev.insuranceRemarks) {
        changes.push('insurance remarks updated')
      }
      if (holdStock !== undefined && holdStock !== prev.holdStock) {
        changes.push(holdStock ? 'stock hold enabled' : 'stock hold disabled')
      }
      if (policyNumber !== undefined && policyNumber !== prev.policyNumber) {
        changes.push('policy number updated')
      }
      if (claimNumber !== undefined && claimNumber !== prev.claimNumber) {
        changes.push('claim number updated')
      }

      const entityName = prev.estimateNo || id
      const description = changes.length > 0
        ? `${entityName}: ${changes.join('; ')}`
        : `Saved ${entityName}`

      // Broadcast the change to connected clients
      logAndBroadcast(session.user.tenantId, 'estimate', 'updated', id, {
        branchIds: result.branchId ? [result.branchId] : undefined,
        entityName,
        activityAction: status === 'cancelled' ? 'cancel' : 'update',
        description,
      })
      // Station 1.9b, review round 2: the stock event is published only when
      // the branch of the estimate is known, so no event of a branch-bound type
      // is ever sent with an empty branch list (B17).
      if (holdStock !== undefined && result.branchId) {
        logAndBroadcast(session.user.tenantId, 'warehouse-stock', 'updated', '', { userId: session.user.id, branchIds: [result.branchId] })
      }

      // Fire-and-forget notification triggers for status changes
      if (status === 'approved') {
        triggerNotification(session.user.tenantId, 'estimate_approved', {
          tenantId: session.user.tenantId,
          customerId: result.updated.customerId,
          estimateId: id,
        }).catch(() => {})
      }
      if (status === 'rejected') {
        triggerNotification(session.user.tenantId, 'estimate_rejected', {
          tenantId: session.user.tenantId,
          customerId: result.updated.customerId,
          estimateId: id,
        }).catch(() => {})
      }

      return NextResponse.json(result.updated)
    })
  } catch (error) {
    // Spec 007: an unavailable supplied reference is the generic 400 of the
    // reference contract, mapped before every other handler so it can never be
    // answered as a hierarchy conflict, as a missing row or as a server fault.
    const referenceRefusal = referenceErrorResponse(request, error)
    if (referenceRefusal) return referenceRefusal

    // Station 1.9b: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    logError('api/insurance-estimates/[id]', error)
    const message = error instanceof Error ? error.message : ''

    if (error instanceof ClaimNumberConflict) {
      return NextResponse.json({ error: error.message }, { status: 409 })
    }
    if (message === 'NOT_FOUND') {
      return NextResponse.json({ error: 'Insurance estimate not found' }, { status: 404 })
    }
    if (message === 'CONFLICT') {
      return NextResponse.json({
        error: 'This estimate was modified by another user. Please refresh and try again.',
        code: 'CONFLICT'
      }, { status: 409 })
    }
    if (message.startsWith('INVALID_TRANSITION:')) {
      return NextResponse.json({ error: message.replace('INVALID_TRANSITION:', '') }, { status: 400 })
    }
    if (message.startsWith('INSUFFICIENT_STOCK:')) {
      return NextResponse.json({
        error: `Cannot reserve stock - insufficient availability: ${message.replace('INSUFFICIENT_STOCK:', '')}`,
        code: 'INSUFFICIENT_STOCK'
      }, { status: 400 })
    }

    return NextResponse.json({ error: 'Failed to update insurance estimate' }, { status: 500 })
  }
}

// DELETE insurance estimate
export async function DELETE(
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

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

    // Execute with RLS tenant context
    const removal = await withTenant(session, async (db) => {
      // The branch of the stock location of the estimate, so the broadcast
      // carries the branch of the row it is about.
      let estimateBranchId: string | null = null
      // The objects of the file rows removed with the estimate (CX-R2-04).
      const releasedFileUrls: string[] = []

      // Use transaction with FOR UPDATE to prevent TOCTOU race condition
      const attachmentsToDelete = await db.transaction(async (tx) => {
        // Lock and get estimate to validate status (RLS scopes to tenant)
        const [estimate] = await tx
          .select()
          .from(insuranceEstimates)
          .where(and(
            eq(insuranceEstimates.id, id),
            eq(insuranceEstimates.tenantId, session.user.tenantId),
          ))
          .for('update')

        if (!estimate) {
          throw new Error('NOT_FOUND')
        }

        // Station 1.9b: a scoped person may delete only the estimates of the
        // stock locations of their own branches. An estimate without a stock
        // location belongs to no branch, so only a company-wide person may
        // delete it.
        const [estimateWarehouse] = estimate.warehouseId
          ? await tx.select({ branchId: warehouses.branchId })
              .from(warehouses)
              .where(and(
                eq(warehouses.id, estimate.warehouseId),
                eq(warehouses.tenantId, session.user.tenantId)
              ))
              .limit(1)
          : []
        estimateBranchId = estimateWarehouse?.branchId ?? null
        requireBranchAccess(scopeOf(session), estimateWarehouse?.branchId ?? null)

        if (estimate.status !== 'draft') {
          throw new Error('NOT_DRAFT')
        }

        // Fetch attachments before deletion (for file cleanup)
        const attachmentsToDelete = await tx.query.insuranceEstimateAttachments.findMany({
          where: and(
            eq(insuranceEstimateAttachments.estimateId, id),
            eq(insuranceEstimateAttachments.tenantId, session.user.tenantId),
          ),
          columns: { filePath: true, fileHash: true },
        })

        // Spec 007, review round 2 (CX-R2-04): the rows of the files table
        // of the estimate go with it, so an upload that committed before this
        // delete leaves no orphaned row. Each row is guarded against a
        // reference of another company before it is removed (CX-R3-01).
        const estimateFiles = await tx
          .select({
            id: files.id,
            tenantId: files.tenantId,
            fileUrl: files.fileUrl,
            privateFileUrl: files.privateFileUrl,
            isFolder: files.isFolder,
            attachedToType: files.attachedToType,
            attachedToId: files.attachedToId,
            branchId: files.branchId,
            linkSourceBranchId: files.linkSourceBranchId,
            linkedFromFileId: files.linkedFromFileId,
          })
          .from(files)
          .where(and(
            eq(files.tenantId, session.user.tenantId),
            eq(files.attachedToType, 'estimate'),
            eq(files.attachedToId, id),
          ))
          .orderBy(files.id)
          .for('update')
        // PR #167 bot review: the scope of the source of every file row is
        // checked like the single attachment delete does it (a row can stay
        // in another branch after the stock location of the estimate moved),
        // and every check runs before the first delete.
        for (const fileRow of estimateFiles) {
          const fileScope = await resolveAttachmentBranch(tx, fileRow, session.user.tenantId)
          if (fileScope.kind === 'branch') {
            assertRowInScope(scopeOf(session), { branchId: fileScope.branchId })
          } else if (fileScope.kind === 'company-only') {
            requireCompanyScreen(scopeOf(session))
          }
          if (await hasForeignFileDependencies(tx, fileRow.id)) {
            throw new Error('FOREIGN_FILE_DEPENDENCY')
          }
        }
        for (const fileRow of estimateFiles) {
          await tx.delete(files)
            .where(and(eq(files.id, fileRow.id), eq(files.tenantId, session.user.tenantId)))
          if (fileRow.isFolder) continue
          for (const url of [fileRow.fileUrl, fileRow.privateFileUrl]) {
            if (url) releasedFileUrls.push(url)
          }
        }

        // Delete attachments first
        // Spec 007: every dependent write carries the tenant of the request
        // next to the parent it belongs to.
        await tx.delete(insuranceEstimateAttachments)
          .where(and(
            eq(insuranceEstimateAttachments.estimateId, id),
            eq(insuranceEstimateAttachments.tenantId, session.user.tenantId),
          ))

        // Delete items
        await tx.delete(insuranceEstimateItems)
          .where(and(
            eq(insuranceEstimateItems.estimateId, id),
            eq(insuranceEstimateItems.tenantId, session.user.tenantId),
          ))

        // Delete the estimate
        await tx.delete(insuranceEstimates)
          .where(and(
            eq(insuranceEstimates.id, id),
            eq(insuranceEstimates.tenantId, session.user.tenantId),
          ))
        return attachmentsToDelete
      })

      // Broadcast the change to connected clients
      logAndBroadcast(session.user.tenantId, 'estimate', 'deleted', id, estimateBranchId ? { branchIds: [estimateBranchId] } : undefined)

      return { response: NextResponse.json({ success: true }), attachments: attachmentsToDelete, releasedFileUrls }
    })

    // The objects are removed after the commit of the transaction above, and
    // only when a scan of the whole tenant proved that no row names their
    // key any more (spec 007, review round 1, finding R1-02).
    // Note: Files may not exist in ephemeral storage environments (e.g., after redeploy)
    for (const url of new Set(removal.releasedFileUrls)) {
      await deleteObjectIfUnreferenced(
        session.user.tenantId,
        url,
        session.user.tenantSlug,
        'insurance_estimates.delete',
      )
    }
    if (removal.attachments.length > 0) {
      await deleteEstimateAttachmentFiles(
        session.user.tenantId,
        removal.attachments,
        session.user.tenantSlug,
      ).catch(() => {})
    }

    return removal.response
  } catch (error) {
    // Spec 007: an unavailable supplied reference is the generic 400 of the
    // reference contract, mapped before every other handler.
    const referenceRefusal = referenceErrorResponse(request, error)
    if (referenceRefusal) return referenceRefusal

    // Station 1.9b: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    logError('api/insurance-estimates/[id]', error)
    const message = error instanceof Error ? error.message : ''

    if (message === 'NOT_FOUND') {
      return NextResponse.json({ error: 'Insurance estimate not found' }, { status: 404 })
    }
    if (message === 'NOT_DRAFT') {
      return NextResponse.json({ error: 'Only draft estimates can be deleted' }, { status: 400 })
    }
    if (message === 'FOREIGN_FILE_DEPENDENCY') {
      return NextResponse.json({ error: 'This estimate cannot be deleted because a record of another company points at one of its files.' }, { status: 409 })
    }

    return NextResponse.json({ error: 'Failed to delete insurance estimate' }, { status: 500 })
  }
}
