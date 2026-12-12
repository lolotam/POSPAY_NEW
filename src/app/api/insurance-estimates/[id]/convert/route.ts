import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { insuranceEstimates, insuranceEstimateItems, workOrders, workOrderServices, workOrderParts, warehouseStock, warehouses } from '@/lib/db/schema'
import { eq, and, sql } from 'drizzle-orm'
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
import { requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import {
  lockReferences,
  normalizeReferenceId,
  referenceErrorResponse,
  type TenantReference,
} from '@/lib/validation/tenant-references'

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

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // The currency of the tenant decides the number of decimals of every amount below.
      const currency = await getTenantCurrency(db, session.user.tenantId)

      // Spec 007: the conversion changes this estimate and its lines, so the
      // estimate is locked before it is read and its lines stay authoritative
      // for the whole operation.
      await db
        .select({ id: insuranceEstimates.id })
        .from(insuranceEstimates)
        .where(and(
          eq(insuranceEstimates.id, estimateId),
          eq(insuranceEstimates.tenantId, session.user.tenantId)
        ))
        .for('update')

      // Review round 1 (R1-06 sweep): this conversion writes the lines of the
      // estimate, so they are locked FOR UPDATE before they are read, in id
      // order. The read below is then the authoritative one.
      await db
        .select({ id: insuranceEstimateItems.id })
        .from(insuranceEstimateItems)
        .where(and(
          eq(insuranceEstimateItems.estimateId, estimateId),
          eq(insuranceEstimateItems.tenantId, session.user.tenantId)
        ))
        .orderBy(insuranceEstimateItems.id)
        .for('update')

      // Get estimate with items (RLS scopes to tenant)
      const estimate = await db.query.insuranceEstimates.findFirst({
        where: eq(insuranceEstimates.id, estimateId),
        with: {
          items: {
            with: {
              serviceType: true,
              item: true,
            },
          },
        },
      })

      if (!estimate) {
        return NextResponse.json({ error: 'Estimate not found' }, { status: 404 })
      }

      // Station 1.9b: the estimate belongs to the branch of its stock
      // location, and the conversion changes that estimate and creates a work
      // order in that branch. A scoped person may convert only the estimates
      // of the stock locations of their own branches; an estimate without a
      // stock location belongs to no branch, so only a company-wide person
      // may convert it. The check sits before the first write, so a refusal
      // can never leave a half-converted estimate behind.
      const [estimateWarehouse] = estimate.warehouseId
        ? await db.select({ branchId: warehouses.branchId })
            .from(warehouses)
            .where(and(
              eq(warehouses.id, estimate.warehouseId),
              eq(warehouses.tenantId, session.user.tenantId)
            ))
            .limit(1)
        : []
      requireBranchAccess(scopeOf(session), estimateWarehouse?.branchId ?? null)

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
      for (const item of estimate.items) {
        if (item.serviceTypeId) consumed.push({ kind: 'serviceType', id: item.serviceTypeId })
        // Review round 1, R1-06: this conversion locks the inventory item of
        // every part it converts FOR UPDATE, so the item is locked with that
        // mode at its first read. A FOR SHARE followed by that lock deadlocks
        // two conversions that share an item.
        if (item.itemId) consumed.push({ kind: 'item', id: item.itemId, lock: 'update' })
        if (item.convertedToWorkOrderId) consumed.push({ kind: 'workOrder', id: item.convertedToWorkOrderId })
      }
      for (const adjustment of itemAdjustments) {
        // The adjusted lines are written by this conversion.
        consumed.push({ kind: 'estimateLine', id: adjustment.itemId, estimateId: estimate.id, lock: 'update' })
      }
      const locked = await lockReferences(db, session, consumed)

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
      const approvedServices = estimate.items.filter(
        item => item.itemType === 'service' &&
                !item.convertedToWorkOrderId && // Not yet converted
                parseFloat(item.hours || '0') > 0 && // C7: Must have positive hours
                (isDirectEstimate || ['approved', 'price_adjusted'].includes(item.status))
      )

      // Track services with zero hours that would otherwise be approved
      const servicesWithZeroHours = estimate.items.filter(
        item => item.itemType === 'service' &&
                !item.convertedToWorkOrderId && // Not yet converted
                parseFloat(item.hours || '0') <= 0 && // Zero or negative hours
                (isDirectEstimate || ['approved', 'price_adjusted'].includes(item.status))
      )

      // E1: Track parts that would be approved but lack itemId (cannot be added to work order)
      const partsNeedingInventoryLink = estimate.items.filter(
        item => item.itemType === 'part' &&
                !item.convertedToWorkOrderId && // Not yet converted
                !item.itemId && // Missing inventory item link
                (isDirectEstimate || ['approved', 'price_adjusted'].includes(item.status))
      )

      // C7: Parts must have itemId and quantity > 0 to be converted to work order
      const approvedParts = estimate.items.filter(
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

      for (const part of approvedParts) {
        if (part.itemId) {
          // The row the validator locked FOR UPDATE at its first read.
          const item = locked.row('item', part.itemId)
          if (item) {
            const requiredQty = parseFloat(part.quantity || '1')
            const trackStock = item.trackStock

            // Get stock from specific warehouse (or aggregated if no warehouse)
            let currentStock = 0
            if (estimate.warehouseId) {
              const [stockData] = await db
                .select({
                  totalStock: sql<string>`COALESCE(${warehouseStock.currentStock}, '0')`,
                })
                .from(warehouseStock)
                .where(
                  and(
                    eq(warehouseStock.warehouseId, estimate.warehouseId),
                    eq(warehouseStock.itemId, part.itemId)
                  )
                )
              currentStock = parseFloat(stockData?.totalStock || '0')
            } else {
              const [stockData] = await db
                .select({
                  totalStock: sql<string>`COALESCE(SUM(CAST(${warehouseStock.currentStock} AS DECIMAL)), 0)`,
                })
                .from(warehouseStock)
                .where(eq(warehouseStock.itemId, part.itemId))
              currentStock = parseFloat(stockData?.totalStock || '0')
            }

            stockInfo.push({
              itemId: part.id,
              partName: part.partName || item.name,
              inventoryItemId: part.itemId,
              requiredQty,
              availableStock: currentStock,
              hasStockIssue: trackStock && currentStock < requiredQty,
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

      for (const part of approvedParts) {
        const info = stockInfo.find(s => s.itemId === part.id)
        const adjustment = adjustmentMap.get(part.id)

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
            if (info && info.trackStock && adjustment.quantity > info.availableStock) {
              return NextResponse.json({
                error: `Invalid quantity for ${part.partName}. Requested: ${adjustment.quantity}, Available: ${info.availableStock}`
              }, { status: 400 })
            }
            partsToConvert.push({ ...part, adjustedQuantity: adjustment.quantity })
            continue
          }
          // action === 'convert' - fall through to normal processing
        }

        // No user adjustment or action is 'convert' - check stock
        if (info && info.hasStockIssue) {
          partsSkippedNoStock.push({
            part,
            reason: `Insufficient stock (need: ${info.requiredQty}, available: ${info.availableStock})`
          })
          continue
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
            .where(eq(insuranceEstimateItems.id, part.id))
        }

        for (const part of partsSkippedByUser) {
          const reason = 'Skipped by user during conversion'
          const existing = part.conversionSkippedReason
          await db.update(insuranceEstimateItems)
            .set({ conversionSkippedReason: existing ? `${existing}; ${reason}` : reason })
            .where(eq(insuranceEstimateItems.id, part.id))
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
        // Lock estimate to prevent double conversion
        const [lockedEstimate] = await tx
          .select({ status: insuranceEstimates.status })
          .from(insuranceEstimates)
          .where(eq(insuranceEstimates.id, estimateId))
          .for('update')

        if (!lockedEstimate) {
          throw new Error('ESTIMATE_NOT_FOUND')
        }

        // Reject terminal statuses explicitly (defense-in-depth against race conditions)
        if (['rejected', 'cancelled'].includes(lockedEstimate.status)) {
          throw new Error('INVALID_STATUS')
        }

        const allowedStatuses = isDirectEstimate
          ? ['draft', 'work_order_created']
          : ['approved', 'partially_approved', 'work_order_created']
        if (!allowedStatuses.includes(lockedEstimate.status)) {
          throw new Error('INVALID_STATUS')
        }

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
        requireBranchAccess(scopeOf(session), workOrderBranchId)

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
              .where(eq(insuranceEstimateItems.id, service.id))
          }
        }

        // Insert parts with row-level stock locking
        if (partsToConvert.length > 0) {
          for (const p of partsToConvert) {
            if (p.itemId) {
              // The row the validator locked FOR UPDATE at its first read: the
              // stock check of this conversion reads the locked row instead of
              // taking a second, stronger lock on it.
              const lockedItem = locked.row('item', p.itemId)

              if (lockedItem && lockedItem.trackStock && estimate.warehouseId) {
                // Use adjusted quantity if available
                const requiredQty = 'adjustedQuantity' in p && p.adjustedQuantity !== undefined
                  ? p.adjustedQuantity
                  : parseFloat(p.quantity || '1')

                // Get stock from specific warehouse
                const [stockData] = await tx
                  .select({
                    totalStock: sql<string>`COALESCE(${warehouseStock.currentStock}, '0')`,
                  })
                  .from(warehouseStock)
                  .where(
                    and(
                      eq(warehouseStock.warehouseId, estimate.warehouseId),
                      eq(warehouseStock.itemId, p.itemId)
                    )
                  )
                const currentStock = parseFloat(stockData?.totalStock || '0')

                if (currentStock < requiredQty) {
                  throw new Error(`Insufficient stock for ${p.partName || lockedItem.name}. Available: ${currentStock}, Required: ${requiredQty}`)
                }
              }
            }
          }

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
              .where(eq(insuranceEstimateItems.id, part.id))
          }
        }

        // Issue #59: Append skip reasons instead of overwriting
        for (const { part, reason } of partsSkippedNoStock) {
          const existing = part.conversionSkippedReason
          await tx.update(insuranceEstimateItems)
            .set({ conversionSkippedReason: existing ? `${existing}; ${reason}` : reason })
            .where(eq(insuranceEstimateItems.id, part.id))
        }

        for (const part of partsSkippedByUser) {
          const reason = 'Skipped by user during conversion'
          const existing = part.conversionSkippedReason
          await tx.update(insuranceEstimateItems)
            .set({ conversionSkippedReason: existing ? `${existing}; ${reason}` : reason })
            .where(eq(insuranceEstimateItems.id, part.id))
        }

        for (const part of partsNeedingInventoryLink) {
          const reason = 'Not linked to inventory item'
          const existing = part.conversionSkippedReason
          await tx.update(insuranceEstimateItems)
            .set({ conversionSkippedReason: existing ? `${existing}; ${reason}` : reason })
            .where(eq(insuranceEstimateItems.id, part.id))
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
          .where(eq(insuranceEstimates.id, estimateId))

        return newWorkOrder
      })

      // Fetch the complete work order
      const workOrder = await db.query.workOrders.findFirst({
        where: eq(workOrders.id, result.id),
        with: {
          customer: true,
          vehicle: true,
          services: {
            with: {
              serviceType: true,
            },
          },
          parts: {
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
    if (message === 'ESTIMATE_NOT_FOUND') {
      return NextResponse.json({ error: 'Estimate not found' }, { status: 404 })
    }
    if (message === 'INVALID_STATUS') {
      return NextResponse.json({ error: 'Estimate can no longer be converted' }, { status: 400 })
    }
    return NextResponse.json({ error: 'Failed to convert estimate' }, { status: 500 })
  }
}
