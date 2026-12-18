import { and, asc, eq, sql } from 'drizzle-orm'
import type { TenantDb } from '@/lib/db'
import { customers, loyaltyTransactions, sales } from '@/lib/db/schema'
import { assertRowInScope, type BranchScope } from '@/lib/branches/scope'

/**
 * Reverse the loyalty points an invoice earned and redeemed.
 *
 * Shared by the two writers that void an invoice: the void of the invoice
 * itself (PUT /api/sales/[id]) and the cancellation of the work order that
 * carries it (PUT /api/work-orders/[id]). Both call it under the row lock the
 * request already holds on the customer of the invoice (the caller reads the
 * points inside that lock, through prepareSaleVoid), so the reversal takes no
 * new row lock on the customer.
 *
 * The insert of the adjustment fires the `track_storage` trigger of
 * `loyalty_transactions` (AFTER INSERT OR DELETE), which updates the row of
 * `tenant_usage` of the company. The caller therefore writes it AFTER the rows
 * of the stock it restores and BEFORE the accounts of the ledger, the place the
 * void of an invoice writes it (docs/pospay/LOCK_ORDER.md).
 *
 * The result is the same for both callers: the points an `earn` row added are
 * taken back (never below zero), the points a `redeem` row took are given
 * back, one `adjustment` row carries the net change when it is not zero, and
 * the balance of the customer is written back. A sale with no loyalty row, or
 * without a customer, writes nothing at all.
 */
export async function reverseSaleLoyalty(
  scope: BranchScope,
  tx: Pick<TenantDb, 'select' | 'insert' | 'update'>,
  sale: Pick<typeof sales.$inferSelect, 'id' | 'tenantId' | 'customerId' | 'branchId' | 'invoiceNo'>,
  customer: { loyaltyPoints: number | null } | null | undefined,
  notes: string
): Promise<void> {
  if (!sale.customerId) return

  // The loyalty of an invoice belongs to the branch of that invoice: a scoped
  // person never reverses the points of an invoice of another branch. This is
  // the check prepareSaleVoid makes for the credit of the same customer
  // (src/lib/accounting/void-sale-credit.ts).
  assertRowInScope(scope, sale)

  if (!customer) return

  // P3 (PR #339): the rows are read in a stable order. POST /api/sales writes
  // the redemption BEFORE the points the invoice earned, and the two rows
  // share the `created_at` of their transaction, so the order is the
  // timestamp, then the kind (redeem, then earn), then the identifier.
  const loyaltyTxns = await tx
    .select({ type: loyaltyTransactions.type, points: loyaltyTransactions.points })
    .from(loyaltyTransactions)
    .where(and(
      eq(loyaltyTransactions.tenantId, sale.tenantId),
      eq(loyaltyTransactions.saleId, sale.id),
      eq(loyaltyTransactions.customerId, sale.customerId)
    ))
    .orderBy(
      asc(loyaltyTransactions.createdAt),
      sql`CASE ${loyaltyTransactions.type} WHEN 'redeem' THEN 0 WHEN 'earn' THEN 1 ELSE 2 END`,
      asc(loyaltyTransactions.id)
    )

  if (loyaltyTxns.length === 0) return

  let currentPoints = customer.loyaltyPoints || 0

  for (const txn of loyaltyTxns) {
    if (txn.type === 'earn') {
      // Points were earned - deduct them
      currentPoints = Math.max(0, currentPoints - txn.points)
    } else if (txn.type === 'redeem') {
      // Points were redeemed (negative value) - restore them
      currentPoints += Math.abs(txn.points)
    }
  }

  // Create reversal loyalty transaction
  const netPointChange = currentPoints - (customer.loyaltyPoints || 0)
  if (netPointChange !== 0) {
    await tx.insert(loyaltyTransactions).values({
      tenantId: sale.tenantId,
      customerId: sale.customerId,
      type: 'adjustment',
      points: netPointChange,
      balanceAfter: currentPoints,
      saleId: sale.id,
      notes,
    })
  }

  await tx.update(customers)
    .set({
      loyaltyPoints: currentPoints,
      updatedAt: new Date(),
    })
    .where(and(eq(customers.tenantId, sale.tenantId), eq(customers.id, sale.customerId)))
}
