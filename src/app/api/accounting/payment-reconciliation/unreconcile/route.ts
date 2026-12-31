import { lockInvoiceExposure, lockReconciliationJournals } from '@/lib/customers/credit-limit'
import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenantTransaction } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { paymentEntries, paymentEntryReferences, sales, purchases, paymentLedger, journalEntryItems, tenants } from '@/lib/db/schema'
import { eq, and, sql, inArray, desc, ne, type SQL } from 'drizzle-orm'
import { compareMoney, subMoney, toDbAmount } from '@/lib/money'
import { reversePurchasePayment } from '@/lib/purchases/balance'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { validateBody } from '@/lib/validation/helpers'
import { paymentReconciliationUnreconcileSchema } from '@/lib/validation/schemas/accounting'
import { assertRowFoundInScope, requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { lockTenantUsageForGL } from '@/lib/accounting/gl'

type PendingUnreconcileEvent =
  | { kind: 'payment-entry'; tenantId: string; id: string }
  | { kind: 'journal-entry'; tenantId: string; id: string }
  | { kind: 'sale'; tenantId: string; id: string; branchId: string }
  | { kind: 'purchase'; tenantId: string; id: string; branchId: string }

// POST: Reverse a reconciliation (unallocate a payment entry reference)
export async function POST(request: NextRequest) {
  // Notifications are collected here and flushed only after the transaction
  // commits and the route is about to return a successful response, so a
  // rollback or a non-success answer never publishes an event.
  const pendingEvents: PendingUnreconcileEvent[] = []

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

    // Canonical three-decimal text for the numeric(16,3) money columns: the
    // raw key keeps every stored decimal without rounding to the currency.
    const rawKey = (value: string) => toDbAmount(value, 'KWD', { integerDigits: 13 })

    // Removes the payment ledger row of one allocation pair while protecting
    // the ledger rows of the sibling references of the same pair. When no
    // sibling reference remains, every remaining row of the pair is swept so
    // no orphan is left behind; the pair predicate always pins the voucher and
    // the against voucher, so an advance row (againstVoucherId IS NULL) is
    // never touched.
    const deleteLedgerForReference = async (
      pairPredicate: SQL | undefined,
      siblings: Array<{ id: string; allocatedAmount: string }>,
      rawAllocated: string,
      allocatedAmount: string,
    ) => {
      // Station 0189: tenant_usage (slot 12) is locked right before a ledger
      // row goes, after every read of the pair.
      if (siblings.length === 0) {
        await lockTenantUsageForGL(tx, tenantId)
        await tx.delete(paymentLedger).where(pairPredicate)
        return
      }

      const pairRows = await tx.select({ id: paymentLedger.id, amount: paymentLedger.amount })
        .from(paymentLedger)
        .where(pairPredicate)
        .orderBy(desc(paymentLedger.createdAt), desc(paymentLedger.id))

      // Exact positive 3-decimal magnitude key for a stored ledger amount.
      const rowMagnitudeKey = (amount: string) => rawKey(subMoney('0', amount, 'KWD'))
      const reserved = new Set<string>()
      const unmatchedSiblings: Array<{ id: string; allocatedAmount: string }> = []

      // Pass 1: each sibling first reserves its own exact three-decimal row.
      for (const sibling of siblings) {
        const siblingRawKey = rawKey(sibling.allocatedAmount)
        const exactMatch = pairRows.find(
          (row) => !reserved.has(row.id) && rowMagnitudeKey(row.amount) === siblingRawKey,
        )
        if (exactMatch) {
          reserved.add(exactMatch.id)
        } else {
          unmatchedSiblings.push(sibling)
        }
      }

      // Pass 2: only siblings without an exact row reserve a currency-rounded row.
      for (const sibling of unmatchedSiblings) {
        const siblingRoundedKey = toDbAmount(sibling.allocatedAmount, currency, { integerDigits: 13 })
        const roundedMatch = pairRows.find(
          (row) => !reserved.has(row.id) && rowMagnitudeKey(row.amount) === siblingRoundedKey,
        )
        if (roundedMatch) {
          reserved.add(roundedMatch.id)
        }
      }

      const available = pairRows.filter((row) => !reserved.has(row.id))
      const rawRefKey = rawKey(rawAllocated)
      const target =
        available.find((row) => rowMagnitudeKey(row.amount) === rawRefKey) ??
        available.find((row) => rowMagnitudeKey(row.amount) === allocatedAmount)

      if (target) {
        await lockTenantUsageForGL(tx, tenantId)
        await tx.delete(paymentLedger).where(
          and(eq(paymentLedger.tenantId, tenantId), eq(paymentLedger.id, target.id)),
        )
      }
    }

    const refs = await tx.select().from(paymentEntryReferences).where(and(
      eq(paymentEntryReferences.tenantId, tenantId), inArray(paymentEntryReferences.id, paymentEntryReferenceIds)))
    const sources = refs.flatMap(row => row.paymentEntryId ? [row.paymentEntryId] : [])
    // Station 0189: lock tenants FOR KEY SHARE unconditionally before
    // payment_entries, journals, invoices, purchases, and
    // deleteLedgerForReference, matching company deletion (tenants FOR UPDATE
    // -> child tables -> tenant_usage).
    await tx
      .select({ id: tenants.id })
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .for('key share')
      .limit(1)

    // Station 0189: unreconcile writes non-key columns only, so NO KEY UPDATE
    // still serializes the writers of the row and stays compatible with the
    // RI_FKey_noaction_del check (FOR KEY SHARE) of DELETE
    // modes-of-payment/[id], DELETE accounts/[id] and DELETE bank-accounts/[id].
    const lockedEntries = sources.length ? await tx.select({ id: paymentEntries.id, status: paymentEntries.status }).from(paymentEntries)
      .where(and(eq(paymentEntries.tenantId, tenantId), inArray(paymentEntries.id, sources)))
      .orderBy(paymentEntries.id).for('no key update') : []
    const submitted = new Set(lockedEntries.filter(entry => entry.status === 'submitted').map(entry => entry.id))
    const journals = await lockReconciliationJournals(tx, tenantId, refs)
    await lockInvoiceExposure(tx, tenantId, refs.filter(row => row.referenceType === 'sale').map(row => row.referenceId))

    // The purchases the reversal touches are locked in ONE reading, ordered
    // parent-before-return (a purchase locks before its return against it),
    // like the submit and reconcile routes lock them (sales -> purchases ->
    // GL), so two writers of the same purchases never deadlock, and the
    // money of every purchase is read once, before anything is reversed.
    // The map is keyed by the lower-cased id, so a reference that carries the
    // id with a different case still finds its row.
    const purchaseReferenceIds = [...new Set(
      refs.filter(row => row.referenceType === 'purchase').map(row => row.referenceId),
    )]
    const lockedPurchases = new Map<string, {
      id: string
      branchId: string
      total: string
      paidAmount: string
      status: string
      isReturn: boolean
    }>()
    if (purchaseReferenceIds.length) {
      const lockedRows = await tx
        .select({ id: purchases.id, branchId: purchases.branchId, total: purchases.total, paidAmount: purchases.paidAmount, status: purchases.status, isReturn: purchases.isReturn })
        .from(purchases)
        .where(and(eq(purchases.tenantId, tenantId), inArray(purchases.id, purchaseReferenceIds)))
        .orderBy(
          sql`COALESCE(${purchases.returnAgainst}, ${purchases.id})`,
          sql`(${purchases.returnAgainst} IS NOT NULL)`,
          purchases.id,
        )
        .for('update')
      for (const row of lockedRows) lockedPurchases.set(row.id.toLowerCase(), row)
    }

    let unreconciled = 0

    for (const refId of paymentEntryReferenceIds) {
      // Get the reference
      const [ref] = await tx.select().from(paymentEntryReferences).where(and(eq(paymentEntryReferences.tenantId, tenantId), eq(paymentEntryReferences.id, refId)))
      if (!ref) continue
      if (ref.referenceType !== 'sale' && ref.referenceType !== 'purchase' && ref.referenceType !== 'journal_entry') continue
      if (ref.paymentEntryId && ref.sourceJeItemId) continue
      const source = ref.sourceJeItemId ? journals.get(ref.sourceJeItemId) : undefined
      // A submitted funding source is active. Inactive payment references and
      // draft journal sources stay untouched. A positive legacy reference from
      // an explicitly cancelled journal source may be released once without
      // reactivating that funding or posting another GL reversal.
      if (ref.paymentEntryId) {
        if (!submitted.has(ref.paymentEntryId)) continue
      } else if (ref.sourceJeItemId) {
        if (!source) continue
        if (source.status === 'cancelled') {
          if (compareMoney(ref.allocatedAmount, '0', currency) <= 0) continue
        } else if (source.status !== 'submitted') {
          continue
        }
      } else {
        continue
      }
      if (ref.referenceType === 'journal_entry' && !journals.has(ref.referenceId)) continue

      // The reversal subtracts exactly the amount that was allocated.
      const allocatedAmount = toDbAmount(ref.allocatedAmount, currency, { integerDigits: 13 })

      // Reverse payment entry amounts (only if PE-based), subtracting and
      // restoring the exact stored allocation with clamps so a historic
      // three-decimal allocation conserves the balance of the payment entry.
      if (ref.paymentEntryId) {
        await tx.update(paymentEntries).set({
          totalAllocatedAmount: sql`CAST(GREATEST(CAST(${paymentEntries.totalAllocatedAmount} AS numeric) - CAST(${ref.allocatedAmount} AS numeric), 0) AS numeric(16,3))`,
          unallocatedAmount: sql`CAST(LEAST(CAST(${paymentEntries.unallocatedAmount} AS numeric) + CAST(${ref.allocatedAmount} AS numeric), GREATEST(CAST(${paymentEntries.paidAmount} AS numeric) - CAST(${paymentEntries.writeOffAmount} AS numeric), 0)) AS numeric(16,3))`,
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
            WHEN ${sales.status} = 'void' THEN ${sales.status}
            WHEN CAST(GREATEST(CAST(${sales.paidAmount} AS numeric) - ${allocatedAmount}, 0) AS numeric(14,3)) <= 0 THEN 'pending'
            WHEN CAST(GREATEST(CAST(${sales.paidAmount} AS numeric) - ${allocatedAmount}, 0) AS numeric(14,3)) < CAST(${sales.total} AS numeric) THEN 'partial'
            ELSE ${sales.status}
          END`,
        }).where(and(eq(sales.tenantId, tenantId), eq(sales.id, ref.referenceId)))
      } else if (ref.referenceType === 'purchase') {
        const targetPurchase = lockedPurchases.get(ref.referenceId.toLowerCase())

        assertRowFoundInScope(branchScope, targetPurchase)

        referenceBranchId = targetPurchase.branchId

        // The reversal subtracts exactly the amount that was allocated and
        // floors the result at zero. The status is computed with the same
        // money helpers the submit route uses, so a historic row with three
        // decimals is not left 'paid' over a fils the currency cannot
        // express, and a cancelled or draft purchase keeps its status. The
        // locked row is advanced in memory too, so two references of the same
        // purchase in one reversal reverse cumulatively.
        const { paidAmount: nextPaid, status: nextStatus } = reversePurchasePayment(targetPurchase, ref.allocatedAmount, currency)
        await tx.update(purchases).set({
          paidAmount: nextPaid,
          status: nextStatus,
        }).where(and(eq(purchases.tenantId, tenantId), eq(purchases.id, ref.referenceId)))
        targetPurchase.paidAmount = nextPaid
        targetPurchase.status = nextStatus
      }

      // Delete the payment ledger rows of this allocation pair without leaving
      // an orphan behind. A historic three-decimal row is matched by its raw
      // negated amount first; the currency-rounded row is matched next. When
      // neither tier finds an unclaimed row, the remaining rows of the pair
      // are removed only when no sibling reference of the same allocation pair
      // remains, so unreconciling one of two references against the same
      // voucher never removes the ledger line of the other, and a final
      // reference always clears every remaining pair row.
      if (ref.paymentEntryId) {
        const pairPredicate = and(
          eq(paymentLedger.tenantId, tenantId),
          eq(paymentLedger.voucherType, 'payment_entry'),
          eq(paymentLedger.voucherId, ref.paymentEntryId),
          eq(paymentLedger.againstVoucherId, ref.referenceId),
        )
        const siblings = await tx.select({
          id: paymentEntryReferences.id,
          allocatedAmount: paymentEntryReferences.allocatedAmount,
        })
          .from(paymentEntryReferences)
          .where(and(
            eq(paymentEntryReferences.tenantId, tenantId),
            eq(paymentEntryReferences.paymentEntryId, ref.paymentEntryId),
            eq(paymentEntryReferences.referenceId, ref.referenceId),
            ne(paymentEntryReferences.id, refId),
          ))
        await deleteLedgerForReference(
          pairPredicate,
          siblings,
          ref.allocatedAmount,
          allocatedAmount,
        )
      } else if (source && ref.sourceJeItemId) {
        // For JE-based: voucherId is the journal entry ID (parent of the JE item)
        const pairPredicate = and(
          eq(paymentLedger.againstVoucherId, ref.referenceId),
          eq(paymentLedger.tenantId, tenantId),
          eq(paymentLedger.voucherId, source.id),
          eq(paymentLedger.voucherType, 'journal_entry'),
        )
        const siblings = await tx.select({
          id: paymentEntryReferences.id,
          allocatedAmount: paymentEntryReferences.allocatedAmount,
        })
          .from(paymentEntryReferences)
          .innerJoin(
            journalEntryItems,
            and(
              eq(journalEntryItems.tenantId, tenantId),
              eq(journalEntryItems.id, paymentEntryReferences.sourceJeItemId),
            ),
          )
          .where(and(
            eq(paymentEntryReferences.tenantId, tenantId),
            eq(journalEntryItems.journalEntryId, source.id),
            eq(paymentEntryReferences.referenceId, ref.referenceId),
            ne(paymentEntryReferences.id, refId),
          ))
        await deleteLedgerForReference(
          pairPredicate,
          siblings,
          ref.allocatedAmount,
          allocatedAmount,
        )
      }

      // Delete the reference
      await tx.delete(paymentEntryReferences).where(and(eq(paymentEntryReferences.tenantId, tenantId), eq(paymentEntryReferences.id, refId)))

      if (ref.paymentEntryId) {
        pendingEvents.push({ kind: 'payment-entry', tenantId, id: ref.paymentEntryId })
      }
      if (ref.sourceJeItemId) {
        pendingEvents.push({ kind: 'journal-entry', tenantId, id: ref.sourceJeItemId })
      }
      // Station 1.9b, review round 2: the invoice event is published only when
      // the branch of the invoice is known, so no event of a branch-bound type
      // is ever sent with an empty branch list (B17).
      if (ref.referenceType === 'sale' && referenceBranchId) {
        pendingEvents.push({ kind: 'sale', tenantId, id: ref.referenceId, branchId: referenceBranchId })
      } else if (ref.referenceType === 'purchase' && referenceBranchId) {
        pendingEvents.push({ kind: 'purchase', tenantId, id: ref.referenceId, branchId: referenceBranchId })
      } else if (ref.referenceType === 'journal_entry') {
        pendingEvents.push({ kind: 'journal-entry', tenantId, id: ref.referenceId })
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

  if (!result) {
    pendingEvents.length = 0
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if (result.ok) {
    for (const event of pendingEvents.splice(0)) {
      try {
        switch (event.kind) {
          case 'payment-entry':
            logAndBroadcast(event.tenantId, 'payment-entry', 'updated', event.id)
            break
          case 'journal-entry':
            logAndBroadcast(event.tenantId, 'journal-entry', 'updated', event.id)
            break
          case 'sale':
            logAndBroadcast(event.tenantId, 'sale', 'updated', event.id, { branchIds: [event.branchId] })
            break
          case 'purchase':
            logAndBroadcast(event.tenantId, 'purchase', 'updated', event.id, { branchIds: [event.branchId] })
            break
        }
      } catch (error) {
        console.error('[Unreconcile] Post-commit broadcast failed:', error)
      }
    }
  } else {
    pendingEvents.length = 0
  }
  return result
}
