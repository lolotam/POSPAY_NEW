import { and, eq } from 'drizzle-orm'
import type { TenantDb } from '@/lib/db'
import { customers, loyaltyTransactions, sales } from '@/lib/db/schema'

/**
 * Reverse the loyalty points an invoice earned and redeemed.
 *
 * Shared by the two writers that void an invoice: the void of the invoice
 * itself (PUT /api/sales/[id]) and the cancellation of the work order that
 * carries it (PUT /api/work-orders/[id]). Both call it under the row lock the
 * request already holds on the customer of the invoice (the caller reads the
 * points inside that lock, through prepareSaleVoid), so the reversal takes no
 * new row lock: the insert of the adjustment only needs the key share the
 * transaction already holds on the customer and on the invoice.
 *
 * The result is the same for both callers: the points an `earn` row added are
 * taken back (never below zero), the points a `redeem` row took are given
 * back, one `adjustment` row carries the net change when it is not zero, and
 * the balance of the customer is written back. A sale with no loyalty row, or
 * without a customer, writes nothing at all.
 */
export async function reverseSaleLoyalty(
  tx: Pick<TenantDb, 'query' | 'insert' | 'update'>,
  sale: Pick<typeof sales.$inferSelect, 'id' | 'tenantId' | 'customerId' | 'invoiceNo'>,
  customer: { loyaltyPoints: number | null } | null | undefined,
  notes: string
): Promise<void> {
  if (!sale.customerId || !customer) return

  const loyaltyTxns = await tx.query.loyaltyTransactions.findMany({
    where: and(
      eq(loyaltyTransactions.tenantId, sale.tenantId),
      eq(loyaltyTransactions.saleId, sale.id),
      eq(loyaltyTransactions.customerId, sale.customerId)
    ),
  })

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
