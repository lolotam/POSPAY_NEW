import { lockInvoiceExposure } from '@/lib/customers/credit-limit'
import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withAuthTenantTransaction } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { requireQuota } from '@/lib/db/storage-quota'
import { paymentEntries, paymentEntryReferences, paymentSchedules, sales, purchases, paymentLedger, tenants } from '@/lib/db/schema'
import { eq, and, inArray, sql } from 'drizzle-orm'
import { reversePurchasePayment } from '@/lib/purchases/balance'
import { addMoney } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { flushEffects, withDeferredEffects, type DeferredEffect } from '@/lib/effects/scope'
import { reverseGLEntries, lockTenantUsageForGL } from '@/lib/accounting/gl'
import { validateBody } from '@/lib/validation'
import { cancelPaymentEntrySchema } from '@/lib/validation/schemas/accounting'
import { validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { assertRowFoundInScope, requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { lockBranchTableBills } from '@/lib/pos/open-table-bills'
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {

  // Check quota before starting transaction
  const preSession = await authWithCompany()
  if (!preSession) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const quotaError = await requireQuota(preSession.user.tenantId, 'essential')
  if (quotaError) return quotaError

  let result
  let effects: DeferredEffect[] = []
  try {
  const outcome = await withDeferredEffects(() => withAuthTenantTransaction(async (session, tx) => {
    // Station 1.9b, review round 2 (finding 1 and section 3b): an accounting
    // screen has no branch dimension, so a scoped person is refused before any
    // read (B7, OD-3). Without this guard a scoped accountant could cancel a
    // company-wide payment entry: an unallocated advance or an entry linked to
    // a journal entry runs no scope check at all in the loop below.
    requireCompanyScreen(scopeOf(session))
    const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return paramsParsed.response
      const { id } = paramsParsed.data
    const parsed = await validateBody(request, cancelPaymentEntrySchema)
    if (!parsed.success) return parsed.response
    const { cancellationReason } = parsed.data
    const denied = requirePermission(session, 'manageAccounting')
    if (denied) return denied

    const tenantId = session.user.tenantId
    const currency = await getTenantCurrency(tx, tenantId)

    // Station 0189: lock tenants FOR KEY SHARE before payment_entries
    // (FOR NO KEY UPDATE) and lockTenantUsageForGL, matching company deletion
    // (tenants FOR UPDATE -> child tables -> tenant_usage).
    await tx
      .select({ id: tenants.id })
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .for('key share')
      .limit(1)

    // Station 0189: cancel writes non-key columns only, so NO KEY UPDATE still
    // serializes with the other writers of the row, and stays compatible with
    // the RI_FKey_noaction_del check (FOR KEY SHARE) of DELETE
    // bank-accounts/[id], DELETE accounts/[id] and DELETE modes-of-payment/[id].
    const [entry] = await tx.select().from(paymentEntries).where(and(eq(paymentEntries.tenantId, tenantId), eq(paymentEntries.id, id))).for('no key update')
    if (!entry) return NextResponse.json({ error: 'Payment entry not found' }, { status: 404 })
    if (entry.status !== 'submitted') {
      return NextResponse.json({ error: 'Only submitted entries can be cancelled' }, { status: 400 })
    }

    // Fetch references
    const references = await tx.select().from(paymentEntryReferences).where(and(eq(paymentEntryReferences.tenantId, tenantId), eq(paymentEntryReferences.paymentEntryId, id)))

    // Fix round 3 (R2 HIGH-2): the cancellation of a payment entry changes
    // the payment state of every invoice the entry was allocated to, and the
    // invoice of a table order decides whether that table is an open bill.
    //
    // The writer therefore takes the same branch lock of the open table bills
    // that the void of an invoice and the collection of the drawer take, and
    // it takes it BEFORE the rows of the invoices and before the ledger: the
    // order of the locks is the order every writer of the state of an invoice
    // uses (branch -> invoice -> ledger), so no two of them can deadlock.
    const saleReferenceIds = references
      .filter((ref) => ref.referenceType === 'sale')
      .map((ref) => ref.referenceId)
    const purchaseReferenceIds = references
      .filter((ref) => ref.referenceType === 'purchase')
      .map((ref) => ref.referenceId)

    const saleBranchRows = saleReferenceIds.length > 0
      ? await tx
          .select({ id: sales.id, branchId: sales.branchId })
          .from(sales)
          .where(and(
            eq(sales.tenantId, tenantId),
            inArray(sales.id, saleReferenceIds),
          ))
      : []
    const purchaseBranchRows = purchaseReferenceIds.length > 0
      ? await tx
          .select({ id: purchases.id, branchId: purchases.branchId })
          .from(purchases)
          .where(and(
            eq(purchases.tenantId, tenantId),
            inArray(purchases.id, purchaseReferenceIds),
          ))
      : []

    // The locks are taken in the order of the ids of the branches, so two
    // writers of two branches never wait for each other.
    const branchIds = [...new Set(
      [...saleBranchRows, ...purchaseBranchRows]
        .map((row) => row.branchId)
        .filter((branchId): branchId is string => !!branchId),
    )].sort()
    for (const branchId of branchIds) {
      await lockBranchTableBills(tx, tenantId, branchId)
    }

    // The rows of the invoices are locked before the ledger is touched: the
    // collection of the drawer takes the invoice before the accounts, and
    // the cancellation of a payment entry takes them in the same order.
    await lockInvoiceExposure(tx, tenantId, saleReferenceIds)

    // The purchases the entry was allocated to are locked in ONE reading,
    // ordered parent-before-return (a purchase locks before its return
    // against it), like the submit route locks them (sales -> purchases ->
    // GL), so a cancellation and a submission of two entries that touch the
    // same purchases never deadlock, and the money of every purchase is read
    // once, before anything is reversed.
    const lockedPurchases = new Map<string, {
      id: string
      branchId: string
      total: string
      paidAmount: string
      status: string
      isReturn: boolean
    }>()
    if (purchaseReferenceIds.length > 0) {
      const lockedRows = await tx
        .select({ id: purchases.id, branchId: purchases.branchId, total: purchases.total, paidAmount: purchases.paidAmount, status: purchases.status, isReturn: purchases.isReturn })
        .from(purchases)
        .where(and(eq(purchases.tenantId, tenantId), inArray(purchases.id, [...new Set(purchaseReferenceIds)])))
        .orderBy(
          sql`COALESCE(${purchases.returnAgainst}, ${purchases.id})`,
          sql`(${purchases.returnAgainst} IS NOT NULL)`,
          purchases.id,
        )
        .for('update')
      for (const row of lockedRows) lockedPurchases.set(row.id.toLowerCase(), row)
    }

    // 1. Reverse GL entries
    await reverseGLEntries(tx, tenantId, 'payment_entry', id, entry.postingDate)

    // 2. Reverse invoice outstanding updates
    //
    // Station 1.9, K6: the branch of every invoice the entry is allocated to
    // is read in this transaction and checked, so a scoped person never
    // writes an invoice of a branch outside their scope. An invoice of
    // another branch is invisible on the money tables, so it is answered like
    // an invoice that does not exist.
    //
    // The refusal is THROWN, not returned: the GL entries are already
    // reversed at this point, so a response returned from inside the
    // transaction would commit the reversal and leave the invoice paid
    // (station 1.9, fix round 1, item 4). A thrown error rolls the whole
    // transaction back and is mapped to its answer outside.
    const branchScope = scopeOf(session)
    // The branch of every invoice the entry is allocated to, so the broadcast
    // of the invoice carries the branch of the row it is about.
    const branchByReference = new Map<string, string>()
    const purchaseReversals = new Map<string, string>()
    for (const ref of references) {
      if (ref.referenceType === 'sale') {
        const [targetSale] = await tx
          .select({ id: sales.id, branchId: sales.branchId })
          .from(sales)
          .where(and(
            eq(sales.id, ref.referenceId),
            eq(sales.tenantId, tenantId),
          ))
          .limit(1)

        assertRowFoundInScope(branchScope, targetSale)

        branchByReference.set(ref.referenceId, targetSale.branchId)

        await tx.update(sales).set({
          paidAmount: sql`CAST(GREATEST(0, CAST(${sales.paidAmount} AS numeric) - ${Number(ref.allocatedAmount)}) AS numeric(14,3))`,
          status: sql`CASE
            WHEN ${sales.status} = 'void' THEN 'void'
            WHEN CAST(GREATEST(0, CAST(${sales.paidAmount} AS numeric) - ${Number(ref.allocatedAmount)}) AS numeric(14,3)) <= 0 THEN 'pending'
            WHEN CAST(GREATEST(0, CAST(${sales.paidAmount} AS numeric) - ${Number(ref.allocatedAmount)}) AS numeric(14,3)) < CAST(${sales.total} AS numeric) THEN 'partial'
            ELSE ${sales.status}
          END`,
        }).where(and(eq(sales.tenantId, tenantId), eq(sales.id, ref.referenceId)))
      } else if (ref.referenceType === 'purchase') {
        const lockedPurchase = lockedPurchases.get(ref.referenceId.toLowerCase())

        assertRowFoundInScope(branchScope, lockedPurchase)

        branchByReference.set(ref.referenceId, lockedPurchase.branchId)

        // The reversal subtracts exactly the amount that was allocated,
        // rounded to the decimals of the currency, and floors the result at
        // zero. The status is computed with the same money helpers the submit
        // route uses, so a historic row with three decimals is not left
        // 'paid' over a fils the currency cannot express, and a cancelled or
        // draft purchase keeps its status. The allocations of every purchase
        // are accumulated at three decimals and applied once after the loop,
        // so two references of the same purchase in one cancellation reverse
        // cumulatively without rounding each reference before subtracting.
        const key = ref.referenceId.toLowerCase()
        purchaseReversals.set(key, addMoney(purchaseReversals.get(key) ?? '0', ref.allocatedAmount, 'KWD'))
      }

      // Reverse payment schedule updates
      if (ref.paymentScheduleId) {
        await tx.update(paymentSchedules).set({
          paidAmount: sql`CAST(GREATEST(0, CAST(${paymentSchedules.paidAmount} AS numeric) - ${Number(ref.allocatedAmount)}) AS numeric(16,3))`,
          outstanding: sql`CAST(CAST(${paymentSchedules.outstanding} AS numeric) + ${Number(ref.allocatedAmount)} AS numeric(16,3))`,
          status: sql`CASE
            WHEN CAST(GREATEST(0, CAST(${paymentSchedules.paidAmount} AS numeric) - ${Number(ref.allocatedAmount)}) AS numeric(16,3)) <= 0 THEN 'unpaid'
            ELSE 'partly_paid'
          END`,
        }).where(and(eq(paymentSchedules.tenantId, tenantId), eq(paymentSchedules.id, ref.paymentScheduleId)))
      }
    }

    for (const [purchaseKey, totalAllocated] of purchaseReversals) {
      const lockedPurchase = lockedPurchases.get(purchaseKey)
      if (!lockedPurchase) continue
      const { paidAmount: nextPaid, status: nextStatus } = reversePurchasePayment(
        lockedPurchase,
        totalAllocated,
        currency,
      )
      await tx.update(purchases).set({
        paidAmount: nextPaid,
        status: nextStatus,
      }).where(and(eq(purchases.tenantId, tenantId), eq(purchases.id, lockedPurchase.id)))
      lockedPurchase.paidAmount = nextPaid
      lockedPurchase.status = nextStatus
    }

    // 3. Delete payment ledger entries for this PE
    // Station 0189: tenant_usage (slot 12) is locked before the ledger rows
    // go. A payment with no GL entries turns back early from the reversal
    // above, so this is the only lock of tenant_usage on that path; it is a
    // no-op when the reversal already took it.
    await lockTenantUsageForGL(tx, tenantId)
    await tx.delete(paymentLedger).where(
      and(
        eq(paymentLedger.tenantId, tenantId),
        eq(paymentLedger.voucherType, 'payment_entry'),
        eq(paymentLedger.voucherId, id),
      )
    )

    // 4. Update entry status
    const [updated] = await tx.update(paymentEntries).set({
      status: 'cancelled',
      cancelledAt: new Date(),
      cancelledBy: session.user.id,
      cancellationReason,
      updatedAt: new Date(),
    }).where(and(eq(paymentEntries.tenantId, tenantId), eq(paymentEntries.id, id))).returning()

    logAndBroadcast(tenantId, 'payment-entry', 'updated', id)
    // Station 1.9b, review round 2: the invoice event is published only when
    // the branch of the invoice is known. An event without branch ids is
    // dropped for every scoped listener (B17), and the branch of a sale or of
    // a purchase is NOT NULL, so the guard never skips a real event.
    for (const ref of references) {
      const branchId = branchByReference.get(ref.referenceId)
      if (!branchId) continue
      if (ref.referenceType === 'sale') {
        logAndBroadcast(tenantId, 'sale', 'updated', ref.referenceId, { branchIds: [branchId] })
      } else if (ref.referenceType === 'purchase') {
        logAndBroadcast(tenantId, 'purchase', 'updated', ref.referenceId, { branchIds: [branchId] })
      }
    }

    return NextResponse.json(updated)
  }))
  result = outcome.value
  effects = outcome.effects

  } catch (error) {
    // Station 1.9: the refusal of the branch scope and the missing row are
    // answered with their own status, and the transaction is already rolled
    // back, so nothing of the cancellation survives.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }

  if (!result) {
    effects.length = 0
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if (result.ok) {
    flushEffects(effects)
  } else {
    effects.length = 0
  }
  return result
}
