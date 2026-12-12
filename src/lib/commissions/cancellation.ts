import { and, eq } from 'drizzle-orm'
import { requireBranchAccess, withScopeElevated, type BranchScope } from '@/lib/branches/scope'
import { payments, sales, workOrders } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'

type CancellationCode =
  | 'WORK_ORDER_LINK_INVALID'
  | 'WORK_ORDER_ORIGINAL_NOT_FOUND'
  | 'WORK_ORDER_ORIGINAL_AMBIGUOUS'
  | 'INVOICE_PAYMENTS_OUT_OF_SCOPE'

export class WorkOrderCancellationError extends Error {
  constructor(readonly code: CancellationCode, message: string) {
    super(message)
    this.name = 'WorkOrderCancellationError'
  }
}

/** The route has locked and authorized the work order before resolving its original. */
export async function resolveWorkOrderCancellationTarget(
  tx: TenantDb,
  order: Pick<typeof workOrders.$inferSelect, 'id' | 'tenantId' | 'saleId' | 'branchId'>,
  scope: BranchScope,
): Promise<typeof sales.$inferSelect> {
  let saleId = order.saleId
  if (saleId === null) {
    // A null historical link can be resolved only when there is one original
    // in the entire tenant. Include voided originals in that decision.
    const candidates = await withScopeElevated(tx, () => tx.select({ id: sales.id })
      .from(sales).where(and(
        eq(sales.tenantId, order.tenantId),
        eq(sales.workOrderId, order.id),
        eq(sales.isReturn, false),
      )).limit(2))
    if (!candidates.length) {
      throw new WorkOrderCancellationError('WORK_ORDER_ORIGINAL_NOT_FOUND', 'This work order has no original invoice')
    }
    if (candidates.length > 1) {
      throw new WorkOrderCancellationError('WORK_ORDER_ORIGINAL_AMBIGUOUS', 'This work order has multiple original invoices')
    }
    saleId = candidates[0].id
  }

  // A populated link is authoritative. Lock that exact invoice under caller
  // scope and verify its identity before any cancellation writes.
  const [invoice] = await tx.select().from(sales).where(and(
    eq(sales.tenantId, order.tenantId),
    eq(sales.id, saleId),
  )).for('update')

  if (!invoice || invoice.isReturn || invoice.workOrderId !== order.id || invoice.branchId !== order.branchId) {
    throw new WorkOrderCancellationError('WORK_ORDER_LINK_INVALID', 'The linked original invoice could not be verified')
  }
  requireBranchAccess(scope, invoice.branchId)
  return invoice
}

/** Lock the complete payment set after locking the invoice and before any void. */
export async function lockInvoicePaymentSet(
  tx: TenantDb,
  saleId: string,
  tenantId: string,
  scope: BranchScope,
): Promise<string[]> {
  const rows = await withScopeElevated(tx, () => tx
    .select({ id: payments.id, branchId: payments.branchId })
    .from(payments)
    .where(and(
      eq(payments.tenantId, tenantId),
      eq(payments.saleId, saleId),
    ))
    .orderBy(payments.id)
    .for('update'))

  if (scope.mode === 'scoped' && rows.some(({ branchId }) => !branchId || !scope.branchIds.includes(branchId))) {
    throw new WorkOrderCancellationError(
      'INVOICE_PAYMENTS_OUT_OF_SCOPE',
      'This invoice carries payments outside your scope and cannot be cancelled.',
    )
  }

  return rows.map((row) => row.id)
}
