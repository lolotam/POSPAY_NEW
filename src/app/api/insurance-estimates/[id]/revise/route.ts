import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { insuranceEstimates, insuranceEstimateItems, insuranceEstimateRevisions, warehouses } from '@/lib/db/schema'
import { and, eq } from 'drizzle-orm'
import { requirePermission } from '@/lib/auth/roles'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { recalculateDocumentTax } from '@/lib/utils/tax-recalculate'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { reviseEstimateSchema } from '@/lib/validation/schemas/insurance'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { MoneyRangeError, MoneyScaleError, sumMoney, toDbAmount } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { moneyText } from '@/lib/utils/money-values'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import { assertReferencesAvailable, referenceErrorResponse, type TenantReference } from '@/lib/validation/tenant-references'
import { lockEstimateForUpdate, readEstimateLines } from '@/lib/insurance/estimate-writes'

// POST create a revision of the estimate (for resubmission after rejection/partial approval)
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

    const quotaError = await requireQuota(session!.user.tenantId, 'standard')
    if (quotaError) return quotaError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id: estimateId } = paramsParsed.data
    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // The currency of the tenant decides the number of decimals of every amount below.
      const currency = await getTenantCurrency(db, session.user.tenantId)

      // Spec 007, review round 1 (R1-05): the estimate is locked for
      // update at its first read, and its lines are read after that lock,
      // inside this transaction. The snapshot below is therefore a snapshot
      // of the state this revision writes.
      const estimate = await lockEstimateForUpdate(db, estimateId, session.user.tenantId)

      if (!estimate) {
        return NextResponse.json({ error: 'Estimate not found' }, { status: 404 })
      }

      const estimateItems = await readEstimateLines(db, estimateId, session.user.tenantId)

      // Station 1.9b: a scoped person may revise only the estimates of the
      // stock locations of their own branches. An estimate without a stock
      // location belongs to no branch, so only a company-wide person may
      // revise it.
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

      const parsed = await validateBody(request, reviseEstimateSchema)
      if (!parsed.success) return parsed.response
      const { changeReason } = parsed.data

      // Validate current status - can only revise rejected or partially_approved estimates
      if (!['rejected', 'partially_approved'].includes(estimate.status)) {
        return NextResponse.json({ error: 'Can only revise rejected or partially approved estimates' }, { status: 400 })
      }

      // Spec 007, T058: every relationship the revision snapshots or reads is
      // checked before the snapshot is written. `changeReason` stays text.
      const consumed: TenantReference[] = [
        // The revision resets every line of this estimate and rewrites the
        // estimate itself, so the estimate is locked for update at its first
        // read and every line with it.
        { kind: 'insuranceEstimate', id: estimateId, lock: 'update' },
      ]
      if (estimate.warehouseId) consumed.push({ kind: 'warehouse', id: estimate.warehouseId })
      if (estimate.customerId) consumed.push({ kind: 'customer', id: estimate.customerId })
      if (estimate.vehicleId) consumed.push({ kind: 'vehicle', id: estimate.vehicleId })
      if (estimate.insuranceCompanyId) {
        consumed.push({ kind: 'insuranceCompany', id: estimate.insuranceCompanyId })
      }
      for (const line of estimateItems) {
        if (line.serviceTypeId) consumed.push({ kind: 'serviceType', id: line.serviceTypeId })
        if (line.itemId) consumed.push({ kind: 'item', id: line.itemId })
        consumed.push({ kind: 'estimateLine', id: line.id, estimateId, lock: 'update' })
      }
      await assertReferencesAvailable(db, session, consumed)

      // Create revision snapshot before revising
      const estimateSnapshot = {
        estimateNo: estimate.estimateNo,
        customerId: estimate.customerId,
        vehicleId: estimate.vehicleId,
        insuranceCompanyId: estimate.insuranceCompanyId,
        policyNumber: estimate.policyNumber,
        claimNumber: estimate.claimNumber,
        assessorName: estimate.assessorName,
        assessorPhone: estimate.assessorPhone,
        assessorEmail: estimate.assessorEmail,
        incidentDate: estimate.incidentDate,
        incidentDescription: estimate.incidentDescription,
        odometerIn: estimate.odometerIn,
        // The snapshot carries money as decimal text at the currency's decimals.
        originalSubtotal: moneyText(estimate.originalSubtotal, currency),
        originalTaxAmount: moneyText(estimate.originalTaxAmount, currency),
        originalTotal: moneyText(estimate.originalTotal, currency),
        approvedSubtotal: moneyText(estimate.approvedSubtotal, currency),
        approvedTaxAmount: moneyText(estimate.approvedTaxAmount, currency),
        approvedTotal: moneyText(estimate.approvedTotal, currency),
        insuranceRemarks: estimate.insuranceRemarks,
        reviewedAt: estimate.reviewedAt,
      }

      const itemsSnapshot = estimateItems.map(item => ({
        id: item.id,
        itemType: item.itemType,
        serviceTypeId: item.serviceTypeId,
        description: item.description,
        hours: item.hours,
        // The snapshot carries money as decimal text at the currency's decimals.
        rate: item.rate != null ? moneyText(item.rate, currency) : item.rate,
        itemId: item.itemId,
        partName: item.partName,
        quantity: item.quantity,
        unitPrice: item.unitPrice != null ? moneyText(item.unitPrice, currency) : item.unitPrice,
        originalAmount: moneyText(item.originalAmount, currency),
        approvedAmount: item.approvedAmount != null ? moneyText(item.approvedAmount, currency) : item.approvedAmount,
        status: item.status,
        rejectionReason: item.rejectionReason,
        assessorNotes: item.assessorNotes,
      }))

      const newRevisionNumber = estimate.revisionNumber + 1

      // withTenant already wraps in a transaction — no nested db.transaction() which resets SET LOCAL RLS context.

      // Create revision record for current state
      await db.insert(insuranceEstimateRevisions).values({
        tenantId: session.user.tenantId,
        estimateId,
        revisionNumber: estimate.revisionNumber,
        estimateSnapshot,
        itemsSnapshot,
        changeReason: changeReason || `Revision ${estimate.revisionNumber} before resubmission`,
        changedBy: session.user.id,
      })

      // Reset all item statuses to pending
      await db.update(insuranceEstimateItems)
        .set({
          status: 'pending',
          approvedAmount: null,
          rejectionReason: null,
          assessorNotes: null,
        })
        .where(and(eq(insuranceEstimateItems.estimateId, estimateId), eq(insuranceEstimateItems.tenantId, session.user.tenantId)))

      // Issue #58: Recalculate original totals from current item values
      // The subtotal is money: the lines are summed exactly at the currency's decimals.
      const recalcSubtotal = sumMoney(
        estimateItems.map(item => moneyText(item.originalAmount, currency)),
        currency,
      )

      // Use tax template system to recalculate
      const lineItems = estimateItems.map(item => ({
        itemId: item.itemId,
        lineTotal: moneyText(item.originalAmount, currency),
      }))
      const taxResult = await recalculateDocumentTax(db, session.user.tenantId, lineItems, { type: 'sales' })
      const recalcTaxAmount = taxResult.totalTax
      const recalcTotal = taxResult.total

      // Reset estimate to draft with new revision number and recalculated totals
      await db.update(insuranceEstimates)
        .set({
          status: 'draft',
          revisionNumber: newRevisionNumber,
          originalSubtotal: toDbAmount(recalcSubtotal, currency, { integerDigits: 11 }),
          originalTaxAmount: toDbAmount(recalcTaxAmount, currency, { integerDigits: 11 }),
          originalTotal: toDbAmount(recalcTotal, currency, { integerDigits: 11 }),
          approvedSubtotal: toDbAmount('0', currency, { integerDigits: 11 }),
          approvedTaxAmount: toDbAmount('0', currency, { integerDigits: 11 }),
          approvedTotal: toDbAmount('0', currency, { integerDigits: 11 }),
          insuranceRemarks: null,
          reviewedAt: null,
          submittedAt: null,
          submittedBy: null,
          updatedAt: new Date(),
        })
        .where(and(eq(insuranceEstimates.id, estimateId), eq(insuranceEstimates.tenantId, session.user.tenantId)))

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
          revisions: {
            where: (revision, { eq }) => eq(revision.tenantId, session.user.tenantId),
            orderBy: (revisions, { desc }) => [desc(revisions.revisionNumber)],
          },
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
    logError('api/insurance-estimates/[id]/revise', error)
    // An amount that does not fit the money column is a bad request, not a server fault.
    if (error instanceof MoneyScaleError || error instanceof MoneyRangeError) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }
    return NextResponse.json({ error: 'Failed to revise estimate' }, { status: 500 })
  }
}
