import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { insuranceEstimates, insuranceEstimateRevisions, warehouses } from '@/lib/db/schema'
import { and, eq } from 'drizzle-orm'
import { requirePermission } from '@/lib/auth/roles'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { moneyText } from '@/lib/utils/money-values'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import { assertReferencesAvailable, referenceErrorResponse, type TenantReference } from '@/lib/validation/tenant-references'
import { lockEstimateForUpdate, readEstimateLines } from '@/lib/insurance/estimate-writes'

// POST submit estimate to insurance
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
      // of the state this submission writes.
      const estimate = await lockEstimateForUpdate(db, estimateId, session.user.tenantId)

      if (!estimate) {
        return NextResponse.json({ error: 'Estimate not found' }, { status: 404 })
      }

      const estimateItems = await readEstimateLines(db, estimateId, session.user.tenantId)

      // Station 1.9b: a scoped person may submit only the estimates of the
      // stock locations of their own branches. An estimate without a stock
      // location belongs to no branch, so only a company-wide person may
      // submit it.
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

      // Validate current status - can only submit from draft
      if (estimate.status !== 'draft') {
        return NextResponse.json({ error: 'Can only submit draft estimates' }, { status: 400 })
      }

      // Validate estimate has items
      if (estimateItems.length === 0) {
        return NextResponse.json({ error: 'Estimate must have at least one item to submit' }, { status: 400 })
      }

      // E1: Insurance company required only for insurance estimates, not direct estimates
      const isDirectEstimate = estimate.estimateType === 'direct'
      if (!isDirectEstimate && !estimate.insuranceCompanyId) {
        return NextResponse.json({ error: 'Insurance company is required to submit insurance estimates' }, { status: 400 })
      }

      // Spec 007, T056: every relationship the submission snapshots or reads
      // is checked before the revision is created.
      const consumed: TenantReference[] = [
        // The status of this estimate is written by the submission, so the
        // estimate is locked for update at its first read.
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
      }
      await assertReferencesAvailable(db, session, consumed)

      // Create revision snapshot before submitting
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
      }))

      // withTenant already wraps in a transaction — no nested db.transaction() which resets SET LOCAL RLS context.

      // Create revision record
      await db.insert(insuranceEstimateRevisions).values({
        tenantId: session.user.tenantId,
        estimateId,
        revisionNumber: estimate.revisionNumber,
        estimateSnapshot,
        itemsSnapshot,
        changeReason: 'Initial submission',
        changedBy: session.user.id,
      })

      // Update estimate status
      await db.update(insuranceEstimates)
        .set({
          status: 'submitted',
          submittedBy: session.user.id,
          submittedAt: new Date(),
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
          items: { where: (line, { eq }) => eq(line.tenantId, session.user.tenantId) },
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
    logError('api/insurance-estimates/[id]/submit', error)
    return NextResponse.json({ error: 'Failed to submit estimate' }, { status: 500 })
  }
}
