import { lockInvoiceExposure, lockReconciliationJournals } from '@/lib/customers/credit-limit'
import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenantTransaction } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { paymentEntries, paymentEntryReferences, paymentEntryDeductions, accountingSettings, purchases, sales, tenants, journalEntryItems, restaurantBillParts } from '@/lib/db/schema'
import { purchaseOverpayment } from '@/lib/purchases/balance'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { addMoney, compareMoney, hasExcessPrecision, roundMoney, subMoney } from '@/lib/money'
import { moneyText } from '@/lib/utils/money-values'
import { readSalePaymentAllocations, saleOutstanding } from '@/lib/sales/outstanding'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { postPaymentEntryToGL, updateInvoiceOutstanding, createPaymentLedgerEntries } from '@/lib/accounting/payment-entry'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { requireQuota } from '@/lib/db/storage-quota'
import { authWithCompany } from '@/lib/auth'
import { validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { assertRowFoundInScope, COMPANY_SCOPE, requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { glRefusal } from '@/lib/accounting/gl-refusal'
import { activeAllocationReferenceCondition } from '@/lib/accounting/journal-allocations'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { flushEffects, withDeferredEffects, type DeferredEffect } from '@/lib/effects/scope'

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

  const preSession = await authWithCompany()
  if (!preSession) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const permError = requirePermission(preSession, 'manageAccounting')
  if (permError) return permError

  const quotaError = await requireQuota(preSession.user.tenantId, 'essential')
  if (quotaError) return quotaError

  let result
  let effects: DeferredEffect[] = []
  try {
  const deferred = await withDeferredEffects(() => withAuthTenantTransaction(async (session, tx) => {
    // Station 1.9b: a screen with no branch dimension is a company screen:
    // a scoped person is refused before any read (B7, OD-3).
    requireCompanyScreen(scopeOf(session))

    const tenantId = session.user.tenantId

    // The currency of the tenant decides the decimals of every amount written here.
    const currency = await getTenantCurrency(tx, tenantId)

    // Station 0189: lock tenants FOR KEY SHARE before payment_entries
    // (FOR NO KEY UPDATE) and GL posting, matching company deletion (tenants
    // FOR UPDATE -> child tables -> tenant_usage).
    await tx
      .select({ id: tenants.id })
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .for('key share')
      .limit(1)

    // Fetch entry
    // Station 0189: submit writes non-key columns only, so NO KEY UPDATE still
    // serializes with the other writers of the row, and stays compatible with
    // the RI_FKey_noaction_del check (FOR KEY SHARE) of DELETE
    // bank-accounts/[id], DELETE accounts/[id] and DELETE modes-of-payment/[id].
    const [entry] = await tx.select().from(paymentEntries).where(and(eq(paymentEntries.tenantId, tenantId), eq(paymentEntries.id, id))).for('no key update')
    if (!entry) return NextResponse.json({ error: 'Payment entry not found' }, { status: 404 })
    if (entry.status !== 'draft') {
      return NextResponse.json({ error: 'Only draft entries can be submitted' }, { status: 400 })
    }

    // Validate accounts are set
    if (!entry.paidFromAccountId || !entry.paidToAccountId) {
      return NextResponse.json({ error: 'Both paid from and paid to accounts must be set' }, { status: 400 })
    }

    // Fetch references and deductions
    const references = await tx.select().from(paymentEntryReferences).where(and(eq(paymentEntryReferences.tenantId, tenantId), eq(paymentEntryReferences.paymentEntryId, id)))
    const deductions = await tx.select().from(paymentEntryDeductions).where(and(eq(paymentEntryDeductions.tenantId, tenantId), eq(paymentEntryDeductions.paymentEntryId, id)))

    if (entry.paymentType === 'internal_transfer' && references.length > 0) {
      return NextResponse.json(
        { error: 'Internal transfers cannot carry payment references' },
        { status: 400 },
      )
    }

    // Reject historic draft entries carrying sub-currency decimals (e.g.
    // 1.005 SAR) before locking sales/purchases or posting GL, matching
    // POST /api/accounting/payment-entries and reconcile, so GL,
    // payment_ledger, invoice paidAmount, cancel, and unreconcile always
    // post and reverse the exact same amount without rounding drift.
    if (hasExcessPrecision([
      entry.paidAmount,
      entry.receivedAmount,
      entry.totalAllocatedAmount,
      entry.unallocatedAmount,
      entry.writeOffAmount,
      ...references.map((r) => r.allocatedAmount),
      ...deductions.map((d) => d.amount),
    ], currency)) {
      return NextResponse.json(
        {
          error: 'Payment entry amounts must have at most the decimals of the currency',
          code: 'MONEY_INPUT',
        },
        { status: 400 },
      )
    }

    // Journal targets must still be submitted under the journal parent lock,
    // belong to the entry's tenant party in the payment direction, and have
    // enough live submitted-only due for the aggregated references.
    const lockedJournals = await lockReconciliationJournals(tx, tenantId, references)
    const journalReferences = references.filter((reference) => reference.referenceType === 'journal_entry')
    if (journalReferences.length > 0) {
      const journalTargetKeys = [...new Set(journalReferences.map((reference) => reference.referenceId.toLowerCase()))]
      const journalTargetRows = await tx
        .select({
          id: journalEntryItems.id,
          journalEntryId: journalEntryItems.journalEntryId,
          debit: journalEntryItems.debit,
          credit: journalEntryItems.credit,
          partyType: journalEntryItems.partyType,
          partyId: journalEntryItems.partyId,
        })
        .from(journalEntryItems)
        .where(and(
          eq(journalEntryItems.tenantId, tenantId),
          inArray(journalEntryItems.id, journalTargetKeys),
        ))
      const journalTargets = new Map(journalTargetRows.map((row) => [row.id.toLowerCase(), row] as const))
      const requestedByTarget = new Map<string, string>()
      for (const reference of journalReferences) {
        const key = reference.referenceId.toLowerCase()
        const amount = moneyText(reference.allocatedAmount, currency)
        const previous = requestedByTarget.get(key)
        requestedByTarget.set(key, previous === undefined ? amount : addMoney(previous, amount, currency))
      }
      const requestedTargetIds = [...requestedByTarget.keys()]
      const allocatedRows = await tx
        .select({
          referenceId: paymentEntryReferences.referenceId,
          total: sql<string>`COALESCE(SUM(CAST(${paymentEntryReferences.allocatedAmount} AS numeric)), 0)`,
        })
        .from(paymentEntryReferences)
        .where(and(
          activeAllocationReferenceCondition(tenantId),
          eq(paymentEntryReferences.referenceType, 'journal_entry'),
          inArray(paymentEntryReferences.referenceId, requestedTargetIds),
        ))
        .groupBy(paymentEntryReferences.referenceId)
      const allocatedByTarget = new Map(
        allocatedRows.map((row) => [row.referenceId.toLowerCase(), row.total || '0'] as const),
      )
      const expectedPartyType = entry.paymentType === 'receive'
        ? 'customer'
        : entry.paymentType === 'pay'
          ? 'supplier'
          : null
      for (const targetKey of requestedTargetIds) {
        const parent = lockedJournals.get(targetKey)
        const target = journalTargets.get(targetKey)
        if (
          !parent ||
          parent.status !== 'submitted' ||
          !target ||
          parent.id.toLowerCase() !== target.journalEntryId.toLowerCase()
        ) {
          return NextResponse.json(
            { error: 'Journal entry target is not submitted', code: 'JOURNAL_TARGET_NOT_SUBMITTED' },
            { status: 400 },
          )
        }
        if (
          !expectedPartyType ||
          entry.partyType !== expectedPartyType ||
          !entry.partyId ||
          target.partyType !== expectedPartyType ||
          !target.partyId ||
          target.partyId.toLowerCase() !== entry.partyId.toLowerCase()
        ) {
          return NextResponse.json(
            { error: 'Journal entry target does not belong to the payment party' },
            { status: 400 },
          )
        }
        const targetAmount = expectedPartyType === 'customer' ? target.debit : target.credit
        if (compareMoney(targetAmount, '0', currency) <= 0) {
          return NextResponse.json(
            { error: 'Journal entry target side is not eligible for this payment direction' },
            { status: 400 },
          )
        }
        const liveDue = subMoney(targetAmount, allocatedByTarget.get(targetKey) ?? '0', currency)
        const requested = requestedByTarget.get(targetKey) ?? roundMoney('0', currency)
        if (compareMoney(requested, liveDue, currency) > 0) {
          return NextResponse.json(
            {
              error: `Allocated amount (${requested}) exceeds what is still due on the journal entry (${moneyText(liveDue, currency)})`,
              code: 'AMOUNT_OVER_OUTSTANDING',
              outstanding: moneyText(liveDue, currency),
            },
            { status: 400 },
          )
        }
      }
    }

    // Fetch accounting config for payment ledger
    const [settings] = await tx.select().from(accountingSettings).where(eq(accountingSettings.tenantId, tenantId)).limit(1)

    // Build data for GL posting
    const data = {
      id: entry.id,
      tenantId,
      entryNumber: entry.entryNumber,
      paymentType: entry.paymentType,
      postingDate: entry.postingDate,
      partyType: entry.partyType,
      partyId: entry.partyId,
      modeOfPaymentId: entry.modeOfPaymentId,
      paidFromAccountId: entry.paidFromAccountId,
      paidToAccountId: entry.paidToAccountId,
      paidAmount: Number(entry.paidAmount),
      receivedAmount: Number(entry.receivedAmount),
      totalAllocatedAmount: Number(entry.totalAllocatedAmount),
      unallocatedAmount: Number(entry.unallocatedAmount),
      writeOffAmount: Number(entry.writeOffAmount),
      references: references.map(r => ({
        referenceType: r.referenceType,
        referenceId: r.referenceId,
        referenceNumber: r.referenceNumber,
        totalAmount: Number(r.totalAmount),
        outstandingAmount: Number(r.outstandingAmount),
        allocatedAmount: Number(r.allocatedAmount),
        paymentScheduleId: r.paymentScheduleId,
      })),
      deductions: deductions.map(d => ({
        accountId: d.accountId,
        costCenterId: d.costCenterId,
        amount: Number(d.amount),
        description: d.description,
      })),
    }

    // Stage 3 critique, item 1: the draft carries the balance the client sent
    // when it was created, and that balance may be stale by the time the entry
    // is submitted: two drafts of the same amount can be written against one
    // debt. The live balance is recomputed here, before a single line reaches
    // the ledger, so a second draft is refused with no GL effect.
    //
    // The sales the entry allocates to are locked FOR UPDATE in a fixed order
    // (the order of their ids), so two submits of the same invoices take the
    // locks in the same order and cannot deadlock, and the balance cannot
    // change between this check and the update of the invoice below.
    const saleReferenceIds = [
      ...new Set(
        references
          .filter((reference) => reference.referenceType === 'sale')
          .map((reference) => reference.referenceId),
      ),
    ].sort()

    if (saleReferenceIds.length > 0) {
      const lockedSales = new Map<string, string>()
      for (const saleId of saleReferenceIds) {
        const [lockedSale] = await tx
          .select({
            id: sales.id,
            total: sales.total,
            status: sales.status,
            isReturn: sales.isReturn,
            branchId: sales.branchId,
            restaurantOrderId: sales.restaurantOrderId,
            restaurantBillPartId: sales.restaurantBillPartId,
          })
          .from(sales)
          .where(and(eq(sales.id, saleId), eq(sales.tenantId, tenantId)))
          .for('update')
        assertRowFoundInScope(COMPANY_SCOPE, lockedSale)
        if (
          lockedSale.isReturn ||
          !['pending', 'partial', 'completed'].includes(lockedSale.status)
        ) {
          return NextResponse.json(
            { error: 'This invoice cannot receive a payment', code: 'SALE_NOT_PAYABLE', saleId },
            { status: 400 },
          )
        }
        if (lockedSale.restaurantBillPartId) {
          const saleBranchId = lockedSale.branchId
          const saleOrderId = lockedSale.restaurantOrderId
          const salePartId = lockedSale.restaurantBillPartId
          if (!saleBranchId || !saleOrderId) {
            return NextResponse.json(
              { error: 'Payment verification is pending for a split part of this invoice', code: 'PAYMENT_VERIFICATION_PENDING', saleId: lockedSale.id },
              { status: 409 },
            )
          }
          // A plain read: the parent order and part were not locked in this
          // order, so no late parent lock is taken under the locked sale.
          const [splitPart] = await tx
            .select({ id: restaurantBillParts.id, pendingAttemptKey: restaurantBillParts.pendingAttemptKey })
            .from(restaurantBillParts)
            .where(and(
              eq(restaurantBillParts.tenantId, tenantId),
              eq(restaurantBillParts.branchId, saleBranchId),
              eq(restaurantBillParts.orderId, saleOrderId),
              eq(restaurantBillParts.id, salePartId),
            ))
            .limit(1)
          if (!splitPart || splitPart.pendingAttemptKey !== null) {
            return NextResponse.json(
              { error: 'Payment verification is pending for a split part of this invoice', code: 'PAYMENT_VERIFICATION_PENDING', saleId: lockedSale.id },
              { status: 409 },
            )
          }
        }
        lockedSales.set(lockedSale.id, moneyText(lockedSale.total, currency))
      }

      // Every allocation of this entry is summed per sale: one entry may
      // allocate to the same invoice more than once.
      await lockInvoiceExposure(tx, tenantId, saleReferenceIds)
      const allocatedBySale = new Map<string, string>()
      for (const reference of references) {
        if (reference.referenceType !== 'sale') continue
        const previous = allocatedBySale.get(reference.referenceId) ?? roundMoney('0', currency)
        allocatedBySale.set(
          reference.referenceId,
          addMoney(previous, moneyText(reference.allocatedAmount, currency), currency),
        )
      }

      // The screen of this route is a company screen, so the money of the
      // invoice is read at company scope: a payment that was taken in another
      // branch counts, and the entry can never allocate more than what is
      // still owed.
      for (const [saleId, allocatedText] of allocatedBySale) {
        const saleTotal = lockedSales.get(saleId)
        if (saleTotal === undefined) continue
        const allocations = await readSalePaymentAllocations(
          { elevated: true },
          COMPANY_SCOPE,
          tx,
          tenantId,
          saleId,
          currency,
        )
        const { outstanding } = saleOutstanding(saleTotal, allocations, currency)
        if (compareMoney(allocatedText, outstanding, currency) > 0) {
          return NextResponse.json(
            {
              error: `Allocated amount (${allocatedText}) exceeds what is still due on the invoice (${outstanding})`,
              code: 'AMOUNT_OVER_OUTSTANDING',
              saleId,
              outstanding,
            },
            { status: 400 },
          )
        }
      }
    }

    // Lock purchases and check the whole draft against each live balance.
    //
    // The ids of the references are lower-cased before they are merged and
    // sorted, so two references that differ only in the case of the id can
    // never bypass the balance check, and the allocations of the draft are
    // summed per purchase. The rows are locked in ONE reading ordered
    // parent-before-return (a purchase locks before its return against it),
    // like the purchase route locks them, so two submits that touch the same
    // purchases take the locks in the same order and cannot deadlock.
    const byPurchase = new Map<string, string>()
    for (const ref of references) {
      if (ref.referenceType !== 'purchase') continue
      const key = ref.referenceId.toLowerCase()
      const previous = byPurchase.get(key) ?? '0'
      byPurchase.set(key, addMoney(previous, ref.allocatedAmount, currency))
    }
    const purchaseIds = [...new Set(
      references.filter((ref) => ref.referenceType === 'purchase').map((ref) => ref.referenceId),
    )]
    const lockedPurchases = new Map<string, {
      id: string
      branchId: string
      total: string
      paidAmount: string
      status: string
      isReturn: boolean
    }>()
    if (purchaseIds.length > 0) {
      const lockedRows = await tx.select({
        id: purchases.id, branchId: purchases.branchId, total: purchases.total, paidAmount: purchases.paidAmount, status: purchases.status, isReturn: purchases.isReturn,
      }).from(purchases).where(and(eq(purchases.tenantId, tenantId), inArray(purchases.id, purchaseIds)))
        .orderBy(
          sql`COALESCE(${purchases.returnAgainst}, ${purchases.id})`,
          sql`(${purchases.returnAgainst} IS NOT NULL)`,
          purchases.id,
        )
        .for('update')
      for (const row of lockedRows) lockedPurchases.set(row.id.toLowerCase(), row)
    }
    for (const [purchaseId, amount] of [...byPurchase].sort(([a], [b]) => a.localeCompare(b))) {
      const purchase = lockedPurchases.get(purchaseId)
      assertRowFoundInScope(COMPANY_SCOPE, purchase)
      if (purchase.isReturn || purchase.status === 'draft' || purchase.status === 'cancelled') {
        return NextResponse.json({ error: 'Purchase is not payable', code: 'PURCHASE_NOT_PAYABLE' }, { status: 400 })
      }
      const excess = purchaseOverpayment(purchase, amount, currency)
      if (excess) return NextResponse.json(excess, { status: 400 })
    }

    // 1. Create GL entries
    await postPaymentEntryToGL(tx, data, currency)

    // 2. Update invoice outstanding amounts
    let branchByReference = new Map<string, string>()
    if (references.length > 0) {
      branchByReference = await updateInvoiceOutstanding(tx, references, currency, {
        tenantId: session.user.tenantId,
        scope: scopeOf(session),
      })
    }

    // 3. Create payment ledger entries
    const config = settings ? {
      defaultReceivableAccountId: settings.defaultReceivableAccountId,
      defaultPayableAccountId: settings.defaultPayableAccountId,
      defaultCashAccountId: settings.defaultCashAccountId,
      defaultBankAccountId: settings.defaultBankAccountId,
      defaultWriteOffAccountId: settings.defaultWriteOffAccountId,
      defaultAdvanceReceivedAccountId: settings.defaultAdvanceReceivedAccountId,
      defaultAdvancePaidAccountId: settings.defaultAdvancePaidAccountId,
      currentFiscalYearId: settings.currentFiscalYearId,
    } : null
    await createPaymentLedgerEntries(tx, data, config, currency)

    // 4. Update entry status
    const [updated] = await tx.update(paymentEntries).set({
      status: 'submitted',
      submittedAt: new Date(),
      submittedBy: session.user.id,
      updatedAt: new Date(),
    }).where(and(eq(paymentEntries.tenantId, tenantId), eq(paymentEntries.id, id))).returning()

    logAndBroadcast(tenantId, 'payment-entry', 'updated', id)
    // Also broadcast sale/purchase updates
    //
    // The branch of every invoice the allocation touches is in the map:
    // `updateInvoiceOutstanding` reads the branch of the sale or of the
    // purchase and that column is NOT NULL, so the lookup never comes back
    // empty for a reference of those two types.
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
  result = deferred.value
  effects = deferred.effects
  } catch (error) {
    const postingRefusal = glRefusal(error)
    if (postingRefusal) return NextResponse.json(postingRefusal.body, { status: postingRefusal.status })

    // Station 1.9: the allocation of a payment entry writes the invoices it
    // is allocated to, so the refusal of the branch scope and the missing
    // invoice are answered with their own status. The transaction is already
    // rolled back, so nothing of the posting survives.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }

  if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (result.status >= 200 && result.status < 300) {
    flushEffects(effects)
  }
  return result
}
