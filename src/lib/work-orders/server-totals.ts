import { and, eq } from 'drizzle-orm'
import { workOrderParts, workOrders, workOrderServices } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { assertRowFoundInScope, type BranchScope } from '@/lib/branches/scope'
import { toDbAmount } from '@/lib/money'
import { toTaxBreakdownJson, type ResolvedTaxTemplate } from '@/lib/utils/tax-template'
import { getDefaultTaxTemplate, resolveTaxTemplatesForItems } from '@/lib/utils/tax-template-resolver'
import { workOrderScreenTotals, type WorkOrderPartLine, type WorkOrderServiceLine } from './screen-totals'

export async function workOrderTotalsForWrite(
  db: TenantDb,
  tenantId: string,
  currency: string,
  services: readonly WorkOrderServiceLine[],
  parts: readonly (WorkOrderPartLine & { itemId: string })[],
) {
  const defaultTemplate = await getDefaultTaxTemplate(db, tenantId)
  const itemTemplates = await resolveTaxTemplatesForItems(db, parts.map((part) => part.itemId), tenantId)
  const templates = new Map<string, ResolvedTaxTemplate>()
  const partLines = parts.map((part) => {
    const template = itemTemplates.get(part.itemId)
    if (template) templates.set(template.id, template)
    return { ...part, taxTemplateId: template?.id }
  })
  const { subtotal, tax, total, taxBreakdown } = workOrderScreenTotals({
    services,
    parts: partLines,
    currency,
    templates,
    defaultTemplate,
  })

  return {
    subtotal: toDbAmount(subtotal, currency, { integerDigits: 11 }),
    taxAmount: toDbAmount(tax, currency, { integerDigits: 11 }),
    // Store the breakdown as decimal text for invoice and accounting readers.
    taxBreakdown: toTaxBreakdownJson(taxBreakdown.length ? taxBreakdown : null),
    total: toDbAmount(total, currency, { integerDigits: 11 }),
  }
}

/** Refresh the totals inside the transaction that holds the work order lock. */
export async function recalculateWorkOrderTotals(
  db: TenantDb,
  workOrderId: string,
  tenantId: string,
  currency: string,
  scope: BranchScope,
) {
  const orderFilter = and(eq(workOrders.id, workOrderId), eq(workOrders.tenantId, tenantId))
  // Station 1.9, K6: the order's branch must be inside the writer's scope.
  const workOrder = await db.query.workOrders.findFirst({
    where: orderFilter,
    columns: { id: true, branchId: true },
  })
  assertRowFoundInScope(scope, workOrder ?? null)

  const services = await db.query.workOrderServices.findMany({
    where: and(eq(workOrderServices.workOrderId, workOrderId), eq(workOrderServices.tenantId, tenantId)),
    columns: { hours: true, rate: true, amount: true },
  })
  const parts = await db.query.workOrderParts.findMany({
    where: and(eq(workOrderParts.workOrderId, workOrderId), eq(workOrderParts.tenantId, tenantId)),
    columns: { itemId: true, quantity: true, unitPrice: true, total: true },
  })

  const totals = await workOrderTotalsForWrite(db, tenantId, currency, services, parts)
  await db.update(workOrders).set({ ...totals, updatedAt: new Date() }).where(orderFilter)
}
