import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { insuranceEstimates, insuranceEstimateItems, warehouses } from '@/lib/db/schema'
import { eq, and, sql } from 'drizzle-orm'
import { requirePermission } from '@/lib/auth/roles'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { recalculateDocumentTax } from '@/lib/utils/tax-recalculate'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { reviewEstimateSchema } from '@/lib/validation/schemas/insurance'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { MoneyRangeError, MoneyScaleError, toDbAmount } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { moneyText } from '@/lib/utils/money-values'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import { assertReferencesAvailable, referenceErrorResponse, type TenantReference } from '@/lib/validation/tenant-references'
import { readEstimateLines } from '@/lib/insurance/estimate-writes'

// PUT record insurance review response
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

    const quotaError = await requireQuota(session.user.tenantId, 'essential')
    if (quotaError) return quotaError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id: estimateId } = paramsParsed.data
    // Execute with RLS tenant context
    // withTenant already wraps in a transaction — no nested db.transaction() which resets SET LOCAL RLS context.
    return await withTenant(session, async (db) => {
      // The currency of the tenant decides the number of decimals of every amount below.
      const currency = await getTenantCurrency(db, session.user.tenantId)

      // Lock and get estimate (RLS scopes to tenant).
      // Spec 007, review round 1 (R1-05, R1-13): the lock is the first read
      // of the estimate, it carries the tenant of the request, and the lines
      // of the estimate are read after it, inside this transaction.
      const [lockedEstimate] = await db
        .select()
        .from(insuranceEstimates)
        .where(
          and(
            eq(insuranceEstimates.id, estimateId),
            eq(insuranceEstimates.tenantId, session.user.tenantId),
          ),
        )
        .for('update')

      if (!lockedEstimate) {
        throw new Error('NOT_FOUND')
      }

      // Station 1.9b: a scoped person may review only the estimates of the
      // stock locations of their own branches. An estimate without a stock
      // location belongs to no branch, so only a company-wide person may
      // review it.
      const [estimateWarehouse] = lockedEstimate.warehouseId
        ? await db.select({ branchId: warehouses.branchId })
            .from(warehouses)
            .where(and(
              eq(warehouses.id, lockedEstimate.warehouseId),
              eq(warehouses.tenantId, session.user.tenantId)
            ))
            .limit(1)
        : []
      requireBranchAccess(scopeOf(session), estimateWarehouse?.branchId ?? null)

      const parsed = await validateBody(request, reviewEstimateSchema)
      if (!parsed.success) return parsed.response
      const { status, insuranceRemarks, items } = parsed.data

      // Validate status value early (before transaction)
      const validResponseStatuses = ['under_review', 'approved', 'partially_approved', 'rejected']

      // Get items (they're locked implicitly via estimate lock for most operations)
      const estimateItems = await readEstimateLines(db, estimateId, session.user.tenantId)

      // Spec 007, T057: every supplied line and every relationship the review
      // consumes is checked before an edit and before the aggregates are
      // recalculated.
      const consumed: TenantReference[] = []
      if (lockedEstimate.warehouseId) {
        consumed.push({ kind: 'warehouse', id: lockedEstimate.warehouseId })
      }
      for (const line of estimateItems) {
        if (line.itemId) consumed.push({ kind: 'item', id: line.itemId })
        if (line.serviceTypeId) consumed.push({ kind: 'serviceType', id: line.serviceTypeId })
      }
      if (items && Array.isArray(items)) {
        for (const itemUpdate of items) {
          consumed.push({ kind: 'estimateLine', id: itemUpdate.id, estimateId, lock: 'update' })
        }
      }
      await assertReferencesAvailable(db, session, consumed)

      // Check if this is an unreviewed items update (after review is complete)
      const hasUnreviewedItems = estimateItems.some(i => i.status === 'requires_reinspection' || i.status === 'pending')
      const isUnreviewedUpdate = ['approved', 'partially_approved', 'rejected'].includes(lockedEstimate.status) && hasUnreviewedItems

      // Validate current status
      if (!isUnreviewedUpdate && !['submitted', 'under_review'].includes(lockedEstimate.status)) {
        throw new Error('INVALID_STATUS')
      }

      // For unreviewed updates, only allow updating pending/re-inspection/price_adjusted items
      if (isUnreviewedUpdate && items && Array.isArray(items)) {
        const editableItemIds = estimateItems.filter(i =>
          i.status === 'requires_reinspection' || i.status === 'pending' || i.status === 'price_adjusted'
        ).map(i => i.id)
        const invalidItems = items.filter((item: { id: string }) => !editableItemIds.includes(item.id))
        if (invalidItems.length > 0) {
          throw new Error('INVALID_ITEMS')
        }
      }

      // Validate status for normal review (not re-inspection update)
      if (!isUnreviewedUpdate && (!status || !validResponseStatuses.includes(status))) {
        throw new Error('INVALID_REVIEW_STATUS')
      }
      // Update individual item statuses if provided
      if (items && Array.isArray(items)) {
        for (const itemUpdate of items) {
          const { id: itemId, status: itemStatus, approvedAmount, rejectionReason, assessorNotes } = itemUpdate

          if (!itemId) continue

          const updateData: Record<string, unknown> = {}

          if (itemStatus) {
            const validItemStatuses = ['pending', 'approved', 'price_adjusted', 'rejected', 'requires_reinspection']
            if (!validItemStatuses.includes(itemStatus)) continue
            updateData.status = itemStatus
          }

          // E3: Handle approvedAmount - when status is approved/price_adjusted, ensure amount is set
          if (approvedAmount != null) {
            updateData.approvedAmount = toDbAmount(approvedAmount, currency, { integerDigits: 11 })
          } else if (['approved', 'price_adjusted'].includes(itemStatus!) && approvedAmount === undefined) {
            // E3: When changing to approved/price_adjusted without explicit amount,
            // fetch the item's original amount and use it as default
            const currentItem = estimateItems.find(i => i.id === itemId)
            if (currentItem && !currentItem.approvedAmount) {
              updateData.approvedAmount = currentItem.originalAmount
            }
          }

          if (rejectionReason !== undefined) {
            updateData.rejectionReason = rejectionReason || null
          }

          if (assessorNotes !== undefined) {
            updateData.assessorNotes = assessorNotes || null
          }

          if (Object.keys(updateData).length > 0) {
            await db.update(insuranceEstimateItems)
              .set(updateData)
              .where(and(
                eq(insuranceEstimateItems.tenantId, session.user.tenantId),
                eq(insuranceEstimateItems.id, itemId),
                eq(insuranceEstimateItems.estimateId, estimateId)
              ))
          }
        }
      }

      // E2: Calculate approved totals after item updates
      // Use COALESCE to fall back to original_amount when approved_amount is NULL
      const [totalsResult] = await db
        .select({
          approvedSubtotal: sql<string>`COALESCE(SUM(CAST(COALESCE(approved_amount, original_amount) AS DECIMAL)), 0)`,
        })
        .from(insuranceEstimateItems)
        .where(and(
          eq(insuranceEstimateItems.estimateId, estimateId),
          eq(insuranceEstimateItems.tenantId, session.user.tenantId),
          sql`${insuranceEstimateItems.status} IN ('approved', 'price_adjusted')`
        ))

      const approvedSubtotal = moneyText(totalsResult?.approvedSubtotal || '0', currency)

      // Fetch approved items for per-item template tax calculation
      const approvedItems = await db
        .select()
        .from(insuranceEstimateItems)
        .where(
          and(
            eq(insuranceEstimateItems.estimateId, estimateId),
            eq(insuranceEstimateItems.tenantId, session.user.tenantId),
            sql`${insuranceEstimateItems.status} IN ('approved', 'price_adjusted')`
          ),
        )
      const approvedLineItems = approvedItems.map(item => ({
        itemId: item.itemId,
        lineTotal: moneyText(item.approvedAmount || item.originalAmount, currency),
      }))
      const approvedTaxResult = await recalculateDocumentTax(db, session.user.tenantId, approvedLineItems, { type: 'sales' })
      const approvedTaxAmount = approvedTaxResult.totalTax
      const approvedTotal = approvedTaxResult.total

      // Update estimate status and totals
      // For re-inspection updates, don't change the status - just update totals
      if (isUnreviewedUpdate) {
        await db.update(insuranceEstimates)
          .set({
            approvedSubtotal: toDbAmount(approvedSubtotal, currency, { integerDigits: 11 }),
            approvedTaxAmount: toDbAmount(approvedTaxAmount, currency, { integerDigits: 11 }),
            approvedTotal: toDbAmount(approvedTotal, currency, { integerDigits: 11 }),
            updatedAt: new Date(),
          })
          .where(and(eq(insuranceEstimates.id, estimateId), eq(insuranceEstimates.tenantId, session.user.tenantId)))
      } else {
        await db.update(insuranceEstimates)
          .set({
            status,
            insuranceRemarks: insuranceRemarks || null,
            reviewedAt: status && ['approved', 'partially_approved', 'rejected'].includes(status) ? new Date() : null,
            approvedSubtotal: toDbAmount(approvedSubtotal, currency, { integerDigits: 11 }),
            approvedTaxAmount: toDbAmount(approvedTaxAmount, currency, { integerDigits: 11 }),
            approvedTotal: toDbAmount(approvedTotal, currency, { integerDigits: 11 }),
            updatedAt: new Date(),
          })
          .where(and(eq(insuranceEstimates.id, estimateId), eq(insuranceEstimates.tenantId, session.user.tenantId)))
      }

      // Fetch and return updated estimate
      const updatedEstimate = await db.query.insuranceEstimates.findFirst({
        where: and(eq(insuranceEstimates.id, estimateId), eq(insuranceEstimates.tenantId, session.user.tenantId)),
        with: {
          customer: true,
          vehicle: true,
          insuranceCompany: true,
          items: {
            where: (line, { eq }) => eq(line.tenantId, session.user.tenantId),
            with: {
              serviceType: true,
              item: true,
            },
            orderBy: (items, { asc }) => [asc(items.sortOrder)],
          },
          revisions: { where: (revision, { eq }) => eq(revision.tenantId, session.user.tenantId) },
        },
      })

      // Broadcast the change
      logAndBroadcast(session.user.tenantId, 'estimate', 'updated', estimateId)

      return NextResponse.json(updatedEstimate)
    })
  } catch (error) {
    // Spec 007: an unavailable supplied reference is the generic 400 of the
    // contract, whatever else the transaction did.
    const referenceRefusal = referenceErrorResponse(request, error)
    if (referenceRefusal) return referenceRefusal
    // Station 1.9b: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    logError('api/insurance-estimates/[id]/review', error)
    const message = error instanceof Error ? error.message : ''

    // An amount that does not fit the money column is a bad request, not a server fault.
    if (error instanceof MoneyScaleError || error instanceof MoneyRangeError) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }

    if (message === 'NOT_FOUND') {
      return NextResponse.json({ error: 'Estimate not found' }, { status: 404 })
    }
    if (message === 'INVALID_STATUS') {
      return NextResponse.json({ error: 'Can only review submitted or under review estimates' }, { status: 400 })
    }
    if (message === 'INVALID_ITEMS') {
      return NextResponse.json({ error: 'Can only update pending, re-inspection, or price adjusted items' }, { status: 400 })
    }
    if (message === 'INVALID_REVIEW_STATUS') {
      return NextResponse.json({ error: 'Valid status is required (under_review, approved, partially_approved, rejected)' }, { status: 400 })
    }

    return NextResponse.json({ error: 'Failed to record review response' }, { status: 500 })
  }
}
