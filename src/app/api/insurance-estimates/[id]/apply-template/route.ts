import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { insuranceEstimates, insuranceEstimateItems, estimateTemplates, warehouses } from '@/lib/db/schema'
import { and, eq } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { applyTemplateSchema } from '@/lib/validation/schemas/insurance'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { MoneyRangeError, MoneyScaleError, mulMoney, sumMoney, toDbAmount } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { moneyText } from '@/lib/utils/money-values'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import { assertReferencesAvailable, referenceErrorResponse, type TenantReference } from '@/lib/validation/tenant-references'
import { lockEstimateForUpdate, readEstimateLines } from '@/lib/insurance/estimate-writes'

interface TemplateItem {
  itemType: 'service' | 'part'
  serviceTypeId?: string | null
  description?: string | null
  hours?: number | null
  rate?: number | null
  itemId?: string | null
  partName?: string | null
  quantity?: number | null
  unitPrice?: number | null
}

// E25: Apply a template to an estimate
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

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
      // inside this transaction.
      const estimate = await lockEstimateForUpdate(db, estimateId, session.user.tenantId)

      if (!estimate) {
        return NextResponse.json({ error: 'Estimate not found' }, { status: 404 })
      }

      // Station 1.9b: a scoped person may change only the estimates of the
      // stock locations of their own branches. An estimate without a stock
      // location belongs to no branch, so only a company-wide person may
      // change it.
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

      const parsed = await validateBody(request, applyTemplateSchema)
      if (!parsed.success) return parsed.response
      const { templateId } = parsed.data

      if (estimate.status !== 'draft') {
        return NextResponse.json({ error: 'Can only apply templates to draft estimates' }, { status: 400 })
      }

      // Spec 007, T053: the template is a supplied reference of this tenant,
      // so an unavailable one is refused with the generic answer instead of the
      // 404 the lookup of a row that does not exist would give.
      await assertReferencesAvailable(db, session, [
        { kind: 'estimateTemplate', id: templateId },
        // The lines are inserted into this estimate and its totals are
        // rewritten, so the estimate is locked for update at its first read.
        { kind: 'insuranceEstimate', id: estimateId, lock: 'update' },
      ])

      // Get the template (RLS scopes to tenant)
      const template = await db.query.estimateTemplates.findFirst({
        where: and(eq(estimateTemplates.id, templateId), eq(estimateTemplates.tenantId, session.user.tenantId)),
      })

      if (!template || !template.isActive) {
        return NextResponse.json({ error: 'Template not found' }, { status: 404 })
      }

      const templateItems = template.itemsTemplate as TemplateItem[]

      // Spec 007, T053: the complete expansion is validated before the first
      // insertion, so a template that copies an unavailable catalogue row
      // leaves the estimate exactly as it was.
      const consumed: TenantReference[] = []
      for (const templateItem of templateItems) {
        if (templateItem.serviceTypeId) {
          consumed.push({ kind: 'serviceType', id: templateItem.serviceTypeId })
        }
        if (templateItem.itemId) consumed.push({ kind: 'item', id: templateItem.itemId })
      }
      if (estimate.warehouseId) consumed.push({ kind: 'warehouse', id: estimate.warehouseId })
      await assertReferencesAvailable(db, session, consumed)

      // Get current max sort order
      const existingItems = await readEstimateLines(db, estimateId, session.user.tenantId)
      let maxSortOrder = existingItems.reduce((max, item) => Math.max(max, item.sortOrder), 0)

      // Add template items to the estimate
      const addedItems = []
      for (const templateItem of templateItems) {
        maxSortOrder++

        // The amount of the line is money: the hours or the quantity times the price,
        // rounded once at the currency's decimals.
        const originalAmount = templateItem.itemType === 'service'
          ? mulMoney(templateItem.hours || 0, templateItem.rate || 0, currency)
          : mulMoney(templateItem.quantity || 0, templateItem.unitPrice || 0, currency)

        const [newItem] = await db.insert(insuranceEstimateItems).values({
          tenantId: session.user.tenantId,
          estimateId,
          itemType: templateItem.itemType,
          serviceTypeId: templateItem.serviceTypeId || null,
          description: templateItem.description || null,
          hours: templateItem.hours?.toString() || null,
          rate: templateItem.rate != null
            ? toDbAmount(templateItem.rate, currency, { integerDigits: 11 })
            : null,
          itemId: templateItem.itemId || null,
          partName: templateItem.partName || null,
          quantity: templateItem.quantity?.toString() || null,
          unitPrice: templateItem.unitPrice != null
            ? toDbAmount(templateItem.unitPrice, currency, { integerDigits: 11 })
            : null,
          originalAmount: toDbAmount(originalAmount, currency, { integerDigits: 11 }),
          status: 'pending',
          sortOrder: maxSortOrder,
        }).returning()

        addedItems.push(newItem)
      }

      // Recalculate estimate totals
      const allItems = await readEstimateLines(db, estimateId, session.user.tenantId)

      // The subtotal is money: the lines are summed exactly at the currency's decimals.
      const subtotal = sumMoney(
        allItems.map(item => moneyText(item.originalAmount, currency)),
        currency,
      )
      const taxAmount = '0' // No tax by default, adjust if needed

      await db.update(insuranceEstimates)
        .set({
          originalSubtotal: toDbAmount(subtotal, currency, { integerDigits: 11 }),
          originalTaxAmount: toDbAmount(taxAmount, currency, { integerDigits: 11 }),
          originalTotal: toDbAmount(subtotal, currency, { integerDigits: 11 }),
          updatedAt: new Date(),
        })
        .where(and(eq(insuranceEstimates.id, estimateId), eq(insuranceEstimates.tenantId, session.user.tenantId)))

      // Broadcast the change
      logAndBroadcast(session.user.tenantId, 'estimate', 'updated', estimateId)

      return NextResponse.json({
        success: true,
        itemsAdded: addedItems.length,
        templateName: template.name,
      })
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
    logError('api/insurance-estimates/[id]/apply-template', error)
    // An amount that does not fit the money column is a bad request, not a server fault.
    if (error instanceof MoneyScaleError || error instanceof MoneyRangeError) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }
    return NextResponse.json({ error: 'Failed to apply template' }, { status: 500 })
  }
}
