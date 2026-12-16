import { lockInvoiceExposure, lockReconciliationJournals } from '@/lib/customers/credit-limit'
import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenantTransaction } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { paymentEntries, paymentEntryReferences, sales, purchases, paymentLedger } from '@/lib/db/schema'
import { eq, and, sql, inArray } from 'drizzle-orm'
import { toDbAmount } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { validateBody } from '@/lib/validation/helpers'
import { paymentReconciliationUnreconcileSchema } from '@/lib/validation/schemas/accounting'
import { assertRowFoundInScope, requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'

// POST: Reverse a reconciliation (unallocate a payment entry reference)
export async function POST(request: NextRequest) {

  let result
  try {
  result = await withAuthTenantTransaction(async (session, tx) => {
    // Station 1.9b, review round 2 (finding 1): the reconciliation screen has no
    // branch dimension, so a scoped person is refused before any read (B7, OD-3).
    // A reference of type journal_entry runs no scope check below, so without
    // this guard a scoped accountant reverses a company-wide allocation.
    requireCompanyScreen(scopeOf(session))
    const parsed = await validateBody(request, paymentReconciliationUnreconcileSchema)
    if (!parsed.success) return parsed.response
    const denied = requirePermission(session, 'manageAccounting')
    if (denied) return denied

    const tenantId = session.user.tenantId
    const { paymentEntryReferenceIds } = parsed.data

    // The currency of the tenant decides the decimals of every amount.
    const currency = await getTenantCurrency(tx, tenantId)

    const refs = await tx.select().from(paymentEntryReferences).where(and(
      eq(paymentEntryReferences.tenantId, tenantId), inArray(paymentEntryReferences.id, paymentEntryReferenceIds)))
    const sources = refs.flatMap(row => row.paymentEntryId ? [row.paymentEntryId] : [])
    if (sources.length) await tx.select({ id: paymentEntries.id }).from(paymentEntries)
      .where(and(eq(paymentEntries.tenantId, tenantId), inArray(paymentEntries.id, sources)))
      .orderBy(paymentEntries.id).for('update')
    const journals = await lockReconciliationJournals(tx, tenantId, refs)
    await lockInvoiceExposure(tx, tenantId, refs.filter(row => row.referenceType === 'sale').map(row => row.referenceId))
    let unreconciled = 0

    for (const refId of paymentEntryReferenceIds) {
      // Get the reference
      const [ref] = await tx.select().from(paymentEntryReferences).where(and(eq(paymentEntryReferences.tenantId, tenantId), eq(paymentEntryReferences.id, refId)))
      if (!ref) continue
      const source = ref.sourceJeItemId ? journals.get(ref.sourceJeItemId) : undefined
      if (ref.sourceJeItemId && !source) continue
      if (ref.referenceType === 'journal_entry' && !journals.has(ref.referenceId)) continue

      // The reversal subtracts exactly the amount that was allocated.
      const allocatedAmount = toDbAmount(ref.allocatedAmount, currency, { integerDigits: 13 })

      // Reverse payment entry amounts (only if PE-based)
      if (ref.paymentEntryId) {
        await tx.update(paymentEntries).set({
          totalAllocatedAmount: sql`CAST(CAST(${paymentEntries.totalAllocatedAmount} AS numeric) - ${allocatedAmount} AS numeric(16,3))`,
          unallocatedAmount: sql`CAST(CAST(${paymentEntries.unallocatedAmount} AS numeric) + ${allocatedAmount} AS numeric(16,3))`,
          updatedAt: new Date(),
        }).where(and(eq(paymentEntries.tenantId, tenantId), eq(paymentEntries.id, ref.paymentEntryId)))
      }
      // For JE-based (sourceJeItemId): no PE to update, allocation tracked via references

      // Reverse invoice outstanding
      //
      // Station 1.9, K6: the branch of every invoice the allocation belongs
      // to is read in this transaction and checked, so a scoped person never
      // writes an invoice of a branch outside their scope. An invoice of
      // another branch is invisible on the money tables, so it is answered
      // like an invoice that does not exist.
      const branchScope = scopeOf(session)
      // The branch of the invoice the allocation belongs to, so the broadcast
      // of the invoice carries the branch of the row it is about.
      let referenceBranchId: string | null = null
      if (ref.referenceType === 'sale') {
        const [targetSale] = await tx
          .select({ id: sales.id, branchId: sales.branchId })
          .from(sales)
          .where(and(
            eq(sales.id, ref.referenceId),
            eq(sales.tenantId, tenantId),
          ))
          .limit(1)

        // The refusal is THROWN, not returned: the amounts of the payment
        // entry are already reversed at this point, so a response returned
        // from inside the transaction would commit the reversal and leave the
        // invoice reconciled (station 1.9, fix round 1, item 4).
        assertRowFoundInScope(branchScope, targetSale)

        referenceBranchId = targetSale.branchId

        await tx.update(sales).set({
          paidAmount: sql`CAST(GREATEST(CAST(${sales.paidAmount} AS numeric) - ${allocatedAmount}, 0) AS numeric(14,3))`,
          status: sql`CASE
            WHEN CAST(GREATEST(CAST(${sales.paidAmount} AS numeric) - ${allocatedAmount}, 0) AS numeric(14,3)) <= 0 THEN 'pending'
            WHEN CAST(GREATEST(CAST(${sales.paidAmount} AS numeric) - ${allocatedAmount}, 0) AS numeric(14,3)) < CAST(${sales.total} AS numeric) THEN 'partial'
            ELSE ${sales.status}
          END`,
        }).where(and(eq(sales.tenantId, tenantId), eq(sales.id, ref.referenceId)))
      } else if (ref.referenceType === 'purchase') {
        const [targetPurchase] = await tx
          .select({ id: purchases.id, branchId: purchases.branchId })
          .from(purchases)
          .where(and(
            eq(purchases.id, ref.referenceId),
            eq(purchases.tenantId, tenantId),
          ))
          .limit(1)

        assertRowFoundInScope(branchScope, targetPurchase)

        referenceBranchId = targetPurchase.branchId

        await tx.update(purchases).set({
          paidAmount: sql`CAST(GREATEST(CAST(${purchases.paidAmount} AS numeric) - ${allocatedAmount}, 0) AS numeric(14,3))`,
          status: sql`CASE
            WHEN CAST(GREATEST(CAST(${purchases.paidAmount} AS numeric) - ${allocatedAmount}, 0) AS numeric(14,3)) <= 0 THEN 'received'
            WHEN CAST(GREATEST(CAST(${purchases.paidAmount} AS numeric) - ${allocatedAmount}, 0) AS numeric(14,3)) < CAST(${purchases.total} AS numeric) THEN 'partial'
            ELSE ${purchases.status}
          END`,
        }).where(and(eq(purchases.tenantId, tenantId), eq(purchases.id, ref.referenceId)))
      }

      // Delete payment ledger entries for this allocation
      if (ref.paymentEntryId) {
        await tx.delete(paymentLedger).where(
          and(
            eq(paymentLedger.tenantId, tenantId),
            eq(paymentLedger.voucherType, 'payment_entry'),
            eq(paymentLedger.voucherId, ref.paymentEntryId),
            eq(paymentLedger.againstVoucherId, ref.referenceId),
          )
        )
      } else if (source) {
        // For JE-based: voucherId is the journal entry ID (parent of the JE item)
        await tx.delete(paymentLedger).where(
          and(
            eq(paymentLedger.againstVoucherId, ref.referenceId),
            eq(paymentLedger.tenantId, tenantId),
            eq(paymentLedger.voucherId, source.id),
            eq(paymentLedger.voucherType, 'journal_entry'),
          )
        )
      }

      // Delete the reference
      await tx.delete(paymentEntryReferences).where(and(eq(paymentEntryReferences.tenantId, tenantId), eq(paymentEntryReferences.id, refId)))

      if (ref.paymentEntryId) {
        logAndBroadcast(tenantId, 'payment-entry', 'updated', ref.paymentEntryId)
      }
      if (ref.sourceJeItemId) {
        logAndBroadcast(tenantId, 'journal-entry', 'updated', ref.sourceJeItemId)
      }
      // Station 1.9b, review round 2: the invoice event is published only when
      // the branch of the invoice is known, so no event of a branch-bound type
      // is ever sent with an empty branch list (B17).
      if (ref.referenceType === 'sale' && referenceBranchId) {
        logAndBroadcast(tenantId, 'sale', 'updated', ref.referenceId, { branchIds: [referenceBranchId] })
      } else if (ref.referenceType === 'purchase' && referenceBranchId) {
        logAndBroadcast(tenantId, 'purchase', 'updated', ref.referenceId, { branchIds: [referenceBranchId] })
      } else if (ref.referenceType === 'journal_entry') {
        logAndBroadcast(tenantId, 'journal-entry', 'updated', ref.referenceId)
      }
      unreconciled++
    }

    return NextResponse.json({ success: true, unreconciled })
  })

  } catch (error) {
    // Station 1.9: the refusal of the branch scope and the missing row are
    // answered with their own status, and the transaction is already rolled
    // back, so nothing of the reversal survives.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }

  if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return result
}
