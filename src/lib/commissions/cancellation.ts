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

/**
 * The originals a work order has in the entire tenant, voided ones included.
 *
 * The read lifts the branch scope: a candidate may live in another branch than
 * the work order, and the decision that follows — none, one, or more than one —
 * is the same whatever the scope of the person is. What to do with the
 * candidates is decided by the caller, under the scope of the person.
 */
async function originalCandidates(
  tx: TenantDb,
  order: { id: string; tenantId: string },
): Promise<Array<{ id: string }>> {
  return withScopeElevated(tx, () => tx.select({ id: sales.id })
    .from(sales).where(and(
      eq(sales.tenantId, order.tenantId),
      eq(sales.workOrderId, order.id),
      eq(sales.isReturn, false),
    )).limit(2))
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
    const candidates = await originalCandidates(tx, order)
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

/**
 * LOCK-WO-CANCEL-NOLINK: the refusal `resolveWorkOrderCancellationTarget`
 * gives for an invoiced work order whose stored link is empty AND whose
 * branch-filtered pre-read found no invoice at all — decided WITHOUT the row
 * lock that resolver takes on the invoice.
 *
 * The route reaches this helper only when the pre-read found nothing, so the
 * resolver can never resolve an invoice the pre-read did not see: it reads the
 * same candidates (tenant-wide, scope elevated), and the invoice it would lock
 * is then verified under the scope of the person, exactly as the resolver
 * verifies it after its lock. Every branch of the decision is the decision of
 * the resolver, so the answer of the request is the answer it gives today; the
 * only difference is that no row is locked on the way.
 *
 * The helper throws the refusal (or the scope refusal of `requireBranchAccess`)
 * and returns normally when the resolver would have resolved an invoice, so
 * nothing that succeeds today is refused here.
 */
export async function refuseUnlinkedCancellation(
  tx: TenantDb,
  order: { id: string; tenantId: string; branchId: string | null },
  scope: BranchScope,
): Promise<void> {
  const candidates = await originalCandidates(tx, order)

  if (candidates.length === 0) {
    throw new WorkOrderCancellationError('WORK_ORDER_ORIGINAL_NOT_FOUND', 'This work order has no original invoice')
  }
  if (candidates.length > 1) {
    throw new WorkOrderCancellationError('WORK_ORDER_ORIGINAL_AMBIGUOUS', 'This work order has multiple original invoices')
  }

  // The row the resolver would lock FOR UPDATE, read without the lock under
  // the scope of the person: the branch policy hides the invoice of another
  // branch from a scoped person exactly as it hides it from the locked read.
  const [invoice] = await tx.select().from(sales).where(and(
    eq(sales.tenantId, order.tenantId),
    eq(sales.id, candidates[0].id),
  ))

  if (!invoice || invoice.isReturn || invoice.workOrderId !== order.id || invoice.branchId !== order.branchId) {
    throw new WorkOrderCancellationError('WORK_ORDER_LINK_INVALID', 'The linked original invoice could not be verified')
  }
  requireBranchAccess(scope, invoice.branchId)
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
