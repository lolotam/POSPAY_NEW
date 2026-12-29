import { lockInvoiceExposure, lockReconciliationJournals } from '@/lib/customers/credit-limit'
import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenantTransaction } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { paymentEntries, paymentEntryReferences, sales, purchases, paymentLedger, accountingSettings, journalEntryItems, journalEntries, tenants, restaurantBillParts } from '@/lib/db/schema'
import { eq, and, sql, inArray } from 'drizzle-orm'
import { addMoney, compareMoney, subMoney, toDbAmount } from '@/lib/money'
import { moneyText } from '@/lib/utils/money-values'
import { applyPurchasePayment, purchaseBalanceDue, purchaseOverpayment } from '@/lib/purchases/balance'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { readMoneyAmount } from '@/lib/accounting/gl'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { requireQuota } from '@/lib/db/storage-quota'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { AbortWrite, hashRequest, parseIdempotencyKey, resolveMembership, runIdempotentWrite, type IdempotencyReservation } from '@/lib/idempotency'
import { validateBody } from '@/lib/validation/helpers'
import { paymentReconciliationReconcileSchema } from '@/lib/validation/schemas/accounting'
import { assertRowFoundInScope, COMPANY_SCOPE, requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { readSalePaymentAllocations, saleOutstanding } from '@/lib/sales/outstanding'
import { activeAllocationReferenceCondition, isEligibleAllocationPaymentEntry } from '@/lib/accounting/journal-allocations'

const RECONCILE_SCOPE = 'accounting.payment-reconciliation.reconcile'
const RECONCILE_OPERATION = 'POST /api/accounting/payment-reconciliation/reconcile'

// POST: Execute reconciliation - allocate payments to invoices
export async function POST(request: NextRequest) {

  const preSession = await authWithCompany()
  if (!preSession) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const permError = requirePermission(preSession, 'manageAccounting')
  if (permError) return permError

  const quotaError = await requireQuota(preSession.user.tenantId, 'essential')
  if (quotaError) return quotaError

  const parsedKey = parseIdempotencyKey(request)
  if ('error' in parsedKey) return parsedKey.error
  const idempotencyKey = parsedKey.key

  // The broadcasts of the write are sent after the transaction commits: a
  // client must never see a change that was rolled back (station 1.9, fix
  // round 2, item 3).
  const pendingBroadcasts: Array<() => void> = []

  let result
  try {
    const idempotencyUserId = idempotencyKey ? await resolveUserIdRequired(preSession) : null
    result = await withAuthTenantTransaction(async (session, tx) => {
      // Station 1.9b, review round 2 (finding 1): the reconciliation screen has
      // no branch dimension, so a scoped person is refused before any read (B7,
      // OD-3). An allocation against a journal entry runs no scope check at all
      // below, so the guard is the only thing that keeps a scoped accountant
      // from reallocating company-wide payments.
      requireCompanyScreen(scopeOf(session))
      const parsed = await validateBody(request, paymentReconciliationReconcileSchema)
      if (!parsed.success) return parsed.response
      const tenantId = session.user.tenantId
      const { allocations } = parsed.data

      // Only the three targets the reconciliation reader can offer are
      // accepted. The allowlist is checked before the idempotency replay so a
      // stored response of an older malformed request cannot bypass it.
      if (allocations.some(allocation =>
        allocation.referenceType !== 'sale' &&
        allocation.referenceType !== 'purchase' &&
        allocation.referenceType !== 'journal_entry')) {
        throw NextResponse.json({ error: 'Unsupported allocation target type' }, { status: 400 })
      }

      if (!idempotencyKey) {
        console.warn('[idempotency] idempotency_key_missing', {
          operation: RECONCILE_OPERATION,
          tenantId,
        })
      }
      const membership = idempotencyKey
        ? await resolveMembership(tx, session.user.accountId, tenantId)
        : null
      const reservation: IdempotencyReservation | null = idempotencyKey && idempotencyUserId
        ? {
            tenantId,
            scope: RECONCILE_SCOPE,
            key: idempotencyKey,
            userId: idempotencyUserId,
            membershipId: membership?.id ?? null,
            membershipActive: membership?.isActive ?? true,
            routeResources: {},
            requestHash: hashRequest(RECONCILE_OPERATION, {}, parsed.data),
          }
        : null

      return runIdempotentWrite(tx, reservation, async () => {
      // The scope of the person, loaded with the transaction.
      const branchScope = scopeOf(session)

      // The currency of the tenant decides how many decimals an amount may carry.
      const currency = await getTenantCurrency(tx, tenantId)

      const [settings] = await tx.select().from(accountingSettings).where(eq(accountingSettings.tenantId, tenantId)).limit(1)

      // Station 0189: lock tenants FOR KEY SHARE unconditionally before
      // payment_entries, journals, invoices, and purchases, matching company
      // deletion (tenants FOR UPDATE -> child tables -> tenant_usage).
      await tx
        .select({ id: tenants.id })
        .from(tenants)
        .where(eq(tenants.id, tenantId))
        .for('key share')
        .limit(1)

      const sources = allocations.flatMap(row => row.paymentEntryId ? [row.paymentEntryId] : [])
      // Station 0189: reconcile writes non-key columns only, so NO KEY UPDATE
      // still serializes the writers of the row and stays compatible with the
      // RI_FKey_noaction_del check (FOR KEY SHARE) of DELETE
      // modes-of-payment/[id], DELETE accounts/[id] and DELETE bank-accounts/[id].
      if (sources.length) await tx.select({ id: paymentEntries.id }).from(paymentEntries)
        .where(and(eq(paymentEntries.tenantId, tenantId), inArray(paymentEntries.id, sources)))
        .orderBy(paymentEntries.id).for('no key update')
      const journals = await lockReconciliationJournals(tx, tenantId, allocations)
      await lockInvoiceExposure(tx, tenantId, allocations.flatMap(row =>
        row.referenceType === 'sale' && row.referenceId ? [row.referenceId] : []))

      // The purchases of the batch are locked in ONE reading, ordered
      // parent-before-return (a purchase locks before its return against it),
      // like the submit route locks them (sales -> purchases -> GL): two
      // reconciliations that touch the same purchases take the locks in the
      // same order and cannot deadlock, and the live balance of a purchase
      // cannot change between the check and the update below. The map is
      // keyed by the lower-cased id, so a reference that carries the id with
      // a different case still finds its row.
      const purchaseIds = [...new Set(allocations.flatMap(row =>
        row.referenceType === 'purchase' && row.referenceId ? [row.referenceId] : []))]
      const lockedPurchases = new Map<string, {
        id: string
        branchId: string | null
        supplierId: string | null
        total: string
        paidAmount: string
        status: string
        isReturn: boolean
      }>()
      if (purchaseIds.length) {
        const lockedRows = await tx.select({
          id: purchases.id,
          branchId: purchases.branchId,
          supplierId: purchases.supplierId,
          total: purchases.total,
          paidAmount: purchases.paidAmount,
          status: purchases.status,
          isReturn: purchases.isReturn,
        }).from(purchases).where(and(eq(purchases.tenantId, tenantId), inArray(purchases.id, purchaseIds)))
          .orderBy(
            sql`COALESCE(${purchases.returnAgainst}, ${purchases.id})`,
            sql`(${purchases.returnAgainst} IS NOT NULL)`,
            purchases.id,
          )
          .for('update')
        for (const row of lockedRows) lockedPurchases.set(row.id.toLowerCase(), row)
      }

      // Pre-existing allocations of the locked sources, read as rows and not
      // as sums. The exhausted-source replay skip matches only a request that
      // repeats the complete prior allocation set of that source (same target
      // types and targets, exact amount per row, including multiple rows).
      type PriorReplayRow = { referenceType: string; referenceId: string; amount: string }
      const priorPaymentEntryIds = [...new Set(sources)]
      const priorSourceJeItemIds = [...new Set(allocations.flatMap(row =>
        row.sourceJeItemId ? [row.sourceJeItemId] : []))]
      const priorPeRows = priorPaymentEntryIds.length
        ? await tx
            .select({
              paymentEntryId: paymentEntryReferences.paymentEntryId,
              referenceType: paymentEntryReferences.referenceType,
              referenceId: paymentEntryReferences.referenceId,
              allocatedAmount: paymentEntryReferences.allocatedAmount,
            })
            .from(paymentEntryReferences)
            .where(and(
              eq(paymentEntryReferences.tenantId, tenantId),
              inArray(paymentEntryReferences.paymentEntryId, priorPaymentEntryIds),
            ))
        : []
      const priorJeRows = priorSourceJeItemIds.length
        ? await tx
            .select({
              sourceJeItemId: paymentEntryReferences.sourceJeItemId,
              referenceType: paymentEntryReferences.referenceType,
              referenceId: paymentEntryReferences.referenceId,
              allocatedAmount: paymentEntryReferences.allocatedAmount,
            })
            .from(paymentEntryReferences)
            .where(and(
              eq(paymentEntryReferences.tenantId, tenantId),
              inArray(paymentEntryReferences.sourceJeItemId, priorSourceJeItemIds),
            ))
        : []
      const priorPeBySource = new Map<string, PriorReplayRow[]>()
      const priorJeBySource = new Map<string, PriorReplayRow[]>()
      for (const row of priorPeRows) {
        if (!row.paymentEntryId) continue
        const sourceKey = row.paymentEntryId.toLowerCase()
        const list = priorPeBySource.get(sourceKey) ?? []
        list.push({
          referenceType: row.referenceType,
          referenceId: row.referenceId.toLowerCase(),
          amount: row.allocatedAmount,
        })
        priorPeBySource.set(sourceKey, list)
      }
      for (const row of priorJeRows) {
        if (!row.sourceJeItemId) continue
        const sourceKey = row.sourceJeItemId.toLowerCase()
        const list = priorJeBySource.get(sourceKey) ?? []
        list.push({
          referenceType: row.referenceType,
          referenceId: row.referenceId.toLowerCase(),
          amount: row.allocatedAmount,
        })
        priorJeBySource.set(sourceKey, list)
      }
      const requestPeBySource = new Map<string, PriorReplayRow[]>()
      const requestJeBySource = new Map<string, PriorReplayRow[]>()
      for (const allocation of allocations) {
        if ((!allocation.paymentEntryId && !allocation.sourceJeItemId) ||
            !allocation.referenceType || !allocation.referenceId || !allocation.allocatedAmount) continue
        const amount = readMoneyAmount(allocation.allocatedAmount, currency)
        if (amount === null) continue
        const row: PriorReplayRow = {
          referenceType: allocation.referenceType,
          referenceId: allocation.referenceId.toLowerCase(),
          amount,
        }
        if (allocation.paymentEntryId) {
          const sourceKey = allocation.paymentEntryId.toLowerCase()
          const list = requestPeBySource.get(sourceKey) ?? []
          list.push(row)
          requestPeBySource.set(sourceKey, list)
        } else if (allocation.sourceJeItemId) {
          const sourceKey = allocation.sourceJeItemId.toLowerCase()
          const list = requestJeBySource.get(sourceKey) ?? []
          list.push(row)
          requestJeBySource.set(sourceKey, list)
        }
      }
      const exactSourceReplay = (
        priorBySource: Map<string, PriorReplayRow[]>,
        requestBySource: Map<string, PriorReplayRow[]>,
        sourceKey: string,
      ): boolean => {
        const priorRows = priorBySource.get(sourceKey)
        const requestRows = requestBySource.get(sourceKey)
        if (!priorRows || !requestRows || priorRows.length === 0 || priorRows.length !== requestRows.length) {
          return false
        }
        const used = priorRows.map(() => false)
        for (const requestRow of requestRows) {
          const index = priorRows.findIndex((priorRow, i) =>
            !used[i] &&
            priorRow.referenceType === requestRow.referenceType &&
            priorRow.referenceId === requestRow.referenceId &&
            compareMoney(priorRow.amount, requestRow.amount, currency) === 0,
          )
          if (index < 0) return false
          used[index] = true
        }
        return true
      }
      const replayPeSources = new Set([...requestPeBySource.keys()]
        .filter(sourceKey => exactSourceReplay(priorPeBySource, requestPeBySource, sourceKey)))
      const replayJeSources = new Set([...requestJeBySource.keys()]
        .filter(sourceKey => exactSourceReplay(priorJeBySource, requestJeBySource, sourceKey)))
      const hasReplaySources = replayPeSources.size > 0 || replayJeSources.size > 0

      type LockedSaleForBatch = {
        id: string
        branchId: string | null
        customerId: string | null
        total: string
        paidAmount: string
        status: string
        isReturn: boolean
        restaurantOrderId: string | null
        restaurantBillPartId: string | null
      }
      type SaleBatchState = {
        saleId: string
        branchId: string | null
        total: string
        remaining: string
        paidDelta: string
      }
      const saleBatch = new Map<string, SaleBatchState>()
      const openingPaymentEntryRemaining = new Map<string, string>()
      const openingJournalItemRemaining = new Map<string, string>()

      // Shared by the payment-entry and journal-entry paths. The target is
      // validated before any source skip so a sale-related batch never hides
      // a missing, cancelled, returned or protected target behind a skip.
      async function validateSaleTarget(sale: LockedSaleForBatch | undefined): Promise<LockedSaleForBatch> {
        assertRowFoundInScope(branchScope, sale)
        if (sale.isReturn || !['pending', 'partial', 'completed'].includes(sale.status)) {
          throw NextResponse.json(
            { error: 'This invoice cannot receive a payment', code: 'SALE_NOT_PAYABLE', saleId: sale.id },
            { status: 400 },
          )
        }
        if (sale.restaurantBillPartId) {
          const saleBranchId = sale.branchId
          const saleOrderId = sale.restaurantOrderId
          const salePartId = sale.restaurantBillPartId
          if (!saleBranchId || !saleOrderId) {
            throw NextResponse.json(
              { error: 'Payment verification is pending for a split part of this invoice', code: 'PAYMENT_VERIFICATION_PENDING', saleId: sale.id },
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
            throw NextResponse.json(
              { error: 'Payment verification is pending for a split part of this invoice', code: 'PAYMENT_VERIFICATION_PENDING', saleId: sale.id },
              { status: 409 },
            )
          }
        }
        return sale
      }

      // The live outstanding is read once per canonical sale; the returned
      // consume() applies the line only when it is written.
      async function prepareSaleAllocation(sale: LockedSaleForBatch, allocatedText: string) {
        const key = sale.id.toLowerCase()
        let state = saleBatch.get(key)
        if (!state) {
          const allocations = await readSalePaymentAllocations(
            { elevated: true },
            COMPANY_SCOPE,
            tx,
            tenantId,
            sale.id,
            currency,
          )
          const { outstanding } = saleOutstanding(sale.total, allocations, currency)
          state = { saleId: sale.id, branchId: sale.branchId, total: sale.total, remaining: outstanding, paidDelta: '0' }
          saleBatch.set(key, state)
        }
        const batchState = state
        if (compareMoney(allocatedText, batchState.remaining, currency) > 0) {
          throw NextResponse.json(
            {
              error: `Allocated amount (${allocatedText}) exceeds what is still due on the invoice (${batchState.remaining})`,
              code: 'AMOUNT_OVER_OUTSTANDING',
              saleId: batchState.saleId,
              outstanding: batchState.remaining,
            },
            { status: 400 },
          )
        }
        const outstandingAmount = batchState.remaining
        return {
          totalAmount: sale.total,
          outstandingAmount,
          consume() {
            batchState.remaining = subMoney(batchState.remaining, allocatedText, currency)
            batchState.paidDelta = addMoney(batchState.paidDelta, allocatedText, currency)
          },
        }
      }

      function refuseSaleSourceOverconsumption(allocatedText: string, remaining: string): never {
        throw NextResponse.json(
          { error: `Allocated amount (${allocatedText}) exceeds what remains on the payment source (${remaining})` },
          { status: 400 },
        )
      }

      function refuseJournalTargetOverconsumption(allocatedText: string, outstanding: string): never {
        throw NextResponse.json(
          {
            error: `Allocated amount (${allocatedText}) exceeds what is still due on the journal entry (${moneyText(outstanding, currency)})`,
            code: 'AMOUNT_OVER_OUTSTANDING',
            outstanding: moneyText(outstanding, currency),
          },
          { status: 400 },
        )
      }

      // Journal target capacity is read once under the journal parent locks,
      // before any write. Duplicate target ids are canonicalized and summed
      // with the money helpers, and only active positive references funded by
      // a submitted payment entry or journal entry consume the target due.
      const journalRequestedByTarget = new Map<string, string>()
      for (const allocation of allocations) {
        if (
          allocation.referenceType !== 'journal_entry' ||
          !allocation.referenceId ||
          !allocation.allocatedAmount
        ) continue
        const amount = readMoneyAmount(allocation.allocatedAmount, currency)
        if (amount === null) continue
        const key = allocation.referenceId.toLowerCase()
        const previous = journalRequestedByTarget.get(key)
        journalRequestedByTarget.set(
          key,
          previous === undefined ? amount : addMoney(previous, amount, currency),
        )
      }
      const journalLiveDueByTarget = new Map<string, string>()
      if (journalRequestedByTarget.size > 0) {
        const targetIds = [...journalRequestedByTarget.keys()]
        const targetRows = await tx
          .select({
            id: journalEntryItems.id,
            debit: journalEntryItems.debit,
            credit: journalEntryItems.credit,
            partyType: journalEntryItems.partyType,
          })
          .from(journalEntryItems)
          .where(and(
            eq(journalEntryItems.tenantId, tenantId),
            inArray(journalEntryItems.id, targetIds),
          ))
        const allocatedRows = await tx
          .select({
            referenceId: paymentEntryReferences.referenceId,
            total: sql<string>`COALESCE(SUM(CAST(${paymentEntryReferences.allocatedAmount} AS numeric)), 0)`,
          })
          .from(paymentEntryReferences)
          .where(and(
            activeAllocationReferenceCondition(tenantId),
            eq(paymentEntryReferences.referenceType, 'journal_entry'),
            inArray(paymentEntryReferences.referenceId, targetIds),
          ))
          .groupBy(paymentEntryReferences.referenceId)
        const allocatedByTarget = new Map(
          allocatedRows.map((row) => [row.referenceId.toLowerCase(), row.total || '0'] as const),
        )
        for (const row of targetRows) {
          const key = row.id.toLowerCase()
          if (!journalRequestedByTarget.has(key)) continue
          const amount = row.partyType === 'customer'
            ? row.debit
            : row.partyType === 'supplier'
              ? row.credit
              : '0'
          journalLiveDueByTarget.set(
            key,
            subMoney(amount, allocatedByTarget.get(key) ?? '0', currency),
          )
        }
      }

      let reconciled = 0
      for (const alloc of allocations) {
        const { paymentEntryId, sourceJeItemId, referenceType, referenceId, referenceNumber, allocatedAmount } = alloc
        if ((!paymentEntryId && !sourceJeItemId) || !referenceType || !referenceId || !allocatedAmount) {
          throw NextResponse.json({ error: 'Invalid allocation line' }, { status: 400 })
        }

        // The amount arrives as decimal text; an amount with more decimals than the
        // currency has is refused instead of being rounded.
        const allocatedText = readMoneyAmount(allocatedAmount, currency)
        if (allocatedText === null) {
          throw new Error('MONEY_INPUT: The allocated amount must have at most the decimals of the currency')
        }

        // Static target eligibility is checked before the source and before
        // any replay skip. A missing or unposted source cannot hide an invalid
        // target, and an invalid line never commits beside a valid sibling.
        let targetSale: LockedSaleForBatch | undefined
        let targetPurchase: {
          id: string; branchId: string | null; supplierId: string | null; total: string;
          paidAmount: string; status: string; isReturn: boolean
        } | undefined
        let targetJournalItem: {
          id: string; debit: string; credit: string; partyType: string | null; partyId: string | null
        } | undefined
        let cancelledTargetNoop = false
        if (referenceType === 'sale') {
          const [row] = await tx
            .select({
              id: sales.id,
              branchId: sales.branchId,
              customerId: sales.customerId,
              total: sales.total,
              paidAmount: sales.paidAmount,
              status: sales.status,
              isReturn: sales.isReturn,
              restaurantOrderId: sales.restaurantOrderId,
              restaurantBillPartId: sales.restaurantBillPartId,
            })
            .from(sales)
            .where(and(
              eq(sales.id, referenceId),
              eq(sales.tenantId, tenantId),
            ))
            .limit(1)
          targetSale = await validateSaleTarget(row)
        } else if (referenceType === 'purchase') {
          // The row was already locked with the batch above; a purchase of
          // another branch is refused with a 403, and a draft or a cancelled
          // purchase is never payable.
          targetPurchase = lockedPurchases.get(referenceId.toLowerCase())
          assertRowFoundInScope(branchScope, targetPurchase)
          if (targetPurchase.isReturn || targetPurchase.status === 'draft' || targetPurchase.status === 'cancelled') {
            throw NextResponse.json({ error: 'Purchase is not payable', code: 'PURCHASE_NOT_PAYABLE' }, { status: 400 })
          }
        } else if (referenceType === 'journal_entry') {
          const targetJournalStatus = journals.get(referenceId.toLowerCase())?.status
          // The existing standalone cancelled-target retry stays a no-op.
          // Only an explicitly cancelled parent qualifies: a missing or draft
          // target and any mixed batch remain refused. The opposite source,
          // party, direction and excess are still validated before the skip.
          cancelledTargetNoop = targetJournalStatus === 'cancelled' && allocations.length === 1
          if (!cancelledTargetNoop && targetJournalStatus !== 'submitted') {
            throw NextResponse.json({ error: 'Journal entry target is not posted' }, { status: 400 })
          }
          const [jeTarget] = await tx
            .select({
              id: journalEntryItems.id,
              debit: journalEntryItems.debit,
              credit: journalEntryItems.credit,
              partyType: journalEntryItems.partyType,
              partyId: journalEntryItems.partyId,
            })
            .from(journalEntryItems)
            .where(and(eq(journalEntryItems.tenantId, tenantId), eq(journalEntryItems.id, referenceId)))
            .limit(1)
          if (!jeTarget) {
            throw NextResponse.json({ error: 'Journal entry target is not posted' }, { status: 400 })
          }
          targetJournalItem = jeTarget
        } else {
          throw NextResponse.json({ error: 'Unsupported allocation target type' }, { status: 400 })
        }

        const sourceLookupKey = (paymentEntryId ?? sourceJeItemId ?? '').toLowerCase()
        let selectedPartyType: 'customer' | 'supplier' | null = null
        let selectedPartyId: string | null = null
        let sourcePaymentEntry: typeof paymentEntries.$inferSelect | null = null
        let sourceJournalItem: {
          id: string; debit: string; credit: string; partyType: string | null; partyId: string | null;
          accountId: string; jeStatus: string; jePostingDate: string; journalEntryId: string
        } | null = null
        let cancelledSourceNoop = false

        if (paymentEntryId) {
          const [pe] = await tx
            .select()
            .from(paymentEntries)
            .where(and(eq(paymentEntries.tenantId, tenantId), eq(paymentEntries.id, paymentEntryId)))
            .limit(1)
          if (!pe || pe.status !== 'submitted') {
            throw NextResponse.json({ error: 'Payment entry source is not posted' }, { status: 400 })
          }
          if (!isEligibleAllocationPaymentEntry(pe)) {
            throw NextResponse.json(
              { error: 'Payment entry source is not eligible for party reconciliation' },
              { status: 400 },
            )
          }
          if ((pe.partyType !== 'customer' && pe.partyType !== 'supplier') || !pe.partyId) {
            throw NextResponse.json({ error: 'Payment entry source has no identified party' }, { status: 400 })
          }
          selectedPartyType = pe.partyType === 'customer' ? 'customer' : 'supplier'
          selectedPartyId = pe.partyId
          sourcePaymentEntry = pe
        } else if (sourceJeItemId) {
          const sourceJournalStatus = journals.get(sourceLookupKey)?.status
          // The existing single-line cancelled journal no-op is kept, but the
          // source item and the opposite target are validated before it skips.
          cancelledSourceNoop = sourceJournalStatus === 'cancelled' && allocations.length === 1
          if (!cancelledSourceNoop && sourceJournalStatus !== 'submitted') {
            throw NextResponse.json({ error: 'Journal entry source is not posted' }, { status: 400 })
          }
          const [jeItem] = await tx
            .select({
              id: journalEntryItems.id,
              debit: journalEntryItems.debit,
              credit: journalEntryItems.credit,
              partyType: journalEntryItems.partyType,
              partyId: journalEntryItems.partyId,
              accountId: journalEntryItems.accountId,
              jeStatus: journalEntries.status,
              jePostingDate: journalEntries.postingDate,
              journalEntryId: journalEntryItems.journalEntryId,
            })
            .from(journalEntryItems)
            .innerJoin(journalEntries, and(
              eq(journalEntries.tenantId, tenantId),
              eq(journalEntryItems.journalEntryId, journalEntries.id),
            ))
            .where(and(eq(journalEntryItems.tenantId, tenantId), eq(journalEntryItems.id, sourceJeItemId)))
            .limit(1)
          if (!jeItem || (cancelledSourceNoop ? jeItem.jeStatus !== 'cancelled' : jeItem.jeStatus !== 'submitted')) {
            throw NextResponse.json({ error: 'Journal entry source is not posted' }, { status: 400 })
          }
          if ((jeItem.partyType !== 'customer' && jeItem.partyType !== 'supplier') || !jeItem.partyId) {
            throw NextResponse.json({ error: 'Journal entry source has no identified party' }, { status: 400 })
          }
          const sourceSideAmount = jeItem.partyType === 'customer' ? jeItem.credit : jeItem.debit
          if (compareMoney(sourceSideAmount, '0', currency) <= 0) {
            throw NextResponse.json({ error: 'Journal entry source side is not eligible for this party' }, { status: 400 })
          }
          selectedPartyType = jeItem.partyType === 'customer' ? 'customer' : 'supplier'
          selectedPartyId = jeItem.partyId
          sourceJournalItem = jeItem
        } else {
          throw NextResponse.json({ error: 'Invalid allocation line' }, { status: 400 })
        }

        if (!selectedPartyType || !selectedPartyId) {
          throw NextResponse.json({ error: 'Allocation source has no identified party' }, { status: 400 })
        }
        const partyType: 'customer' | 'supplier' = selectedPartyType
        const partyId = selectedPartyId

        // The selected party and the side of the target must agree with GET:
        // sale against customer, purchase against supplier, and a journal
        // target on the opposite side for the same identified party.
        if (referenceType === 'sale') {
          if (partyType !== 'customer' || !targetSale?.customerId ||
              targetSale.customerId.toLowerCase() !== partyId.toLowerCase()) {
            throw NextResponse.json({ error: 'Sale does not belong to the selected customer' }, { status: 400 })
          }
        } else if (referenceType === 'purchase') {
          if (partyType !== 'supplier' || !targetPurchase?.supplierId ||
              targetPurchase.supplierId.toLowerCase() !== partyId.toLowerCase()) {
            throw NextResponse.json({ error: 'Purchase does not belong to the selected supplier' }, { status: 400 })
          }
        } else if (referenceType === 'journal_entry') {
          if (!targetJournalItem || targetJournalItem.partyType !== partyType ||
              !targetJournalItem.partyId ||
              targetJournalItem.partyId.toLowerCase() !== partyId.toLowerCase()) {
            throw NextResponse.json({ error: 'Journal entry target does not belong to the selected party' }, { status: 400 })
          }
          const targetSideAmount = partyType === 'customer' ? targetJournalItem.debit : targetJournalItem.credit
          if (compareMoney(targetSideAmount, '0', currency) <= 0) {
            throw NextResponse.json({ error: 'Journal entry target side is not eligible for this party' }, { status: 400 })
          }
          const targetKey = referenceId.toLowerCase()
          const liveDue = journalLiveDueByTarget.get(targetKey)
          const requestedTotal = journalRequestedByTarget.get(targetKey) ?? allocatedText
          if (
            liveDue !== undefined &&
            (!hasReplaySources || cancelledTargetNoop || cancelledSourceNoop) &&
            compareMoney(requestedTotal, liveDue, currency) > 0
          ) {
            refuseJournalTargetOverconsumption(requestedTotal, liveDue)
          }
        }

        const allocated = toDbAmount(allocatedText, currency, { integerDigits: 13 })

        // Variables for payment ledger entry
        let postingDate: string = new Date().toISOString().split('T')[0]
        let voucherType: string
        let voucherId: string

        if (paymentEntryId) {
          // === Payment Entry-based allocation (existing flow) ===
          const pe = sourcePaymentEntry!
          const sourceKey = paymentEntryId.toLowerCase()
          let openingRemaining = openingPaymentEntryRemaining.get(sourceKey)
          if (openingRemaining === undefined) {
            openingRemaining = pe.unallocatedAmount
            openingPaymentEntryRemaining.set(sourceKey, openingRemaining)
          }
          const sourceInsufficient = compareMoney(pe.unallocatedAmount, allocatedText, currency) < 0
          // The exact replay of a receipt already drained by an earlier batch
          // keeps its silent success (200, reconciled 0, no effects) only when
          // it repeats the complete prior allocation set of this source.
          if (
            sourceInsufficient &&
            compareMoney(openingRemaining, '0', currency) <= 0 &&
            replayPeSources.has(sourceKey)
          ) continue

          if (referenceType === 'purchase') {
            const excess = purchaseOverpayment(targetPurchase!, allocatedText, currency)
            if (excess) throw NextResponse.json(excess, { status: 400 })
          }

          postingDate = pe.postingDate
          voucherType = 'payment_entry'
          voucherId = pe.id

          let preparedSale: Awaited<ReturnType<typeof prepareSaleAllocation>> | null = null
          if (referenceType === 'sale') {
            // Target eligibility, pending protection and overage are checked
            // before an insufficient source skips the line: a target violation
            // aborts the whole batch. The target is consumed only when written.
            preparedSale = await prepareSaleAllocation(targetSale!, allocatedText)
          }
          if (sourceInsufficient) {
            refuseSaleSourceOverconsumption(allocatedText, moneyText(pe.unallocatedAmount, currency))
          }
          if (cancelledSourceNoop || cancelledTargetNoop) continue

          // Get invoice total for reference
          let totalAmount = '0'
          let outstandingAmount = '0'
          if (referenceType === 'sale') {
            // The refusal is thrown, never returned: the reference of the
            // allocation is written right after this block, and the whole
            // batch must roll back with every earlier allocation.
            if (preparedSale) {
              preparedSale.consume()
              totalAmount = preparedSale.totalAmount
              outstandingAmount = preparedSale.outstandingAmount
            }
          } else if (referenceType === 'purchase') {
            assertRowFoundInScope(branchScope, targetPurchase)
            totalAmount = targetPurchase.total
            outstandingAmount = purchaseBalanceDue(targetPurchase, currency)
          } else if (referenceType === 'journal_entry') {
            const jeAmount = partyType === 'customer' ? targetJournalItem!.debit : targetJournalItem!.credit
            const [allocatedRow] = await tx.select({
              total: sql<string>`COALESCE(SUM(CAST(${paymentEntryReferences.allocatedAmount} AS numeric)), 0)`,
            })
              .from(paymentEntryReferences)
              .where(and(
                activeAllocationReferenceCondition(tenantId),
                eq(paymentEntryReferences.referenceType, 'journal_entry'),
                eq(paymentEntryReferences.referenceId, referenceId),
              ))
            const alreadyAllocated = allocatedRow?.total || '0'
            totalAmount = jeAmount
            outstandingAmount = subMoney(jeAmount, alreadyAllocated, currency)
          }

          if (referenceType === 'journal_entry' && compareMoney(outstandingAmount, allocatedText, currency) < 0) {
            refuseJournalTargetOverconsumption(allocatedText, outstandingAmount)
          }

          // Create payment entry reference
          await tx.insert(paymentEntryReferences).values({
            tenantId,
            paymentEntryId,
            sourceJeItemId: null,
            referenceType,
            referenceId,
            referenceNumber: referenceNumber || null,
            totalAmount: toDbAmount(totalAmount, currency, { integerDigits: 13 }),
            outstandingAmount: toDbAmount(outstandingAmount, currency, { integerDigits: 13 }),
            allocatedAmount: allocated,
          })

          // Update payment entry amounts
          await tx.update(paymentEntries).set({
            totalAllocatedAmount: sql`CAST(CAST(${paymentEntries.totalAllocatedAmount} AS numeric) + ${allocated} AS numeric(16,3))`,
            unallocatedAmount: sql`CAST(CAST(${paymentEntries.unallocatedAmount} AS numeric) - ${allocated} AS numeric(16,3))`,
            updatedAt: new Date(),
          }).where(and(eq(paymentEntries.tenantId, tenantId), eq(paymentEntries.id, paymentEntryId)))

          pendingBroadcasts.push(() => logAndBroadcast(tenantId, 'payment-entry', 'updated', paymentEntryId))
        } else if (sourceJeItemId) {
          // === JE-based payment allocation (new flow) ===
          const jeItem = sourceJournalItem!
          postingDate = jeItem.jePostingDate
          voucherType = 'journal_entry'
          voucherId = jeItem.journalEntryId

          // Payment amount: credit for customers, debit for suppliers
          const jePaymentAmount = partyType === 'customer' ? jeItem.credit : jeItem.debit

          // Check already-allocated from active existing references
          const [allocatedRow] = await tx.select({
            total: sql<string>`COALESCE(SUM(CAST(${paymentEntryReferences.allocatedAmount} AS numeric)), 0)`,
          })
            .from(paymentEntryReferences)
            .where(and(
              activeAllocationReferenceCondition(tenantId),
              eq(paymentEntryReferences.sourceJeItemId, sourceJeItemId),
            ))

          const alreadyAllocated = allocatedRow?.total || '0'
          const remaining = subMoney(jePaymentAmount, alreadyAllocated, currency)

          const sourceKey = sourceJeItemId.toLowerCase()
          let openingRemaining = openingJournalItemRemaining.get(sourceKey)
          if (openingRemaining === undefined) {
            openingRemaining = remaining
            openingJournalItemRemaining.set(sourceKey, openingRemaining)
          }
          const sourceInsufficient = compareMoney(remaining, allocatedText, currency) < 0
          if (
            sourceInsufficient &&
            compareMoney(openingRemaining, '0', currency) <= 0 &&
            replayJeSources.has(sourceKey)
          ) continue

          if (referenceType === 'purchase') {
            const excess = purchaseOverpayment(targetPurchase!, allocatedText, currency)
            if (excess) throw NextResponse.json(excess, { status: 400 })
          }

          let preparedSale: Awaited<ReturnType<typeof prepareSaleAllocation>> | null = null
          if (referenceType === 'sale') {
            preparedSale = await prepareSaleAllocation(targetSale!, allocatedText)
          }
          if (sourceInsufficient) {
            refuseSaleSourceOverconsumption(allocatedText, moneyText(remaining, currency))
          }
          if (cancelledSourceNoop || cancelledTargetNoop) continue

          // Get invoice total for reference
          let totalAmount = '0'
          let outstandingAmount = '0'
          if (referenceType === 'sale') {
            if (preparedSale) {
              preparedSale.consume()
              totalAmount = preparedSale.totalAmount
              outstandingAmount = preparedSale.outstandingAmount
            }
          } else if (referenceType === 'purchase') {
            assertRowFoundInScope(branchScope, targetPurchase)
            totalAmount = targetPurchase.total
            outstandingAmount = purchaseBalanceDue(targetPurchase, currency)
          } else if (referenceType === 'journal_entry') {
            const jeAmount = partyType === 'customer' ? targetJournalItem!.debit : targetJournalItem!.credit
            const [invAllocated] = await tx.select({
              total: sql<string>`COALESCE(SUM(CAST(${paymentEntryReferences.allocatedAmount} AS numeric)), 0)`,
            })
              .from(paymentEntryReferences)
              .where(and(
                activeAllocationReferenceCondition(tenantId),
                eq(paymentEntryReferences.referenceType, 'journal_entry'),
                eq(paymentEntryReferences.referenceId, referenceId),
              ))
            totalAmount = jeAmount
            outstandingAmount = subMoney(jeAmount, invAllocated?.total || '0', currency)
          }

          if (referenceType === 'journal_entry' && compareMoney(outstandingAmount, allocatedText, currency) < 0) {
            refuseJournalTargetOverconsumption(allocatedText, outstandingAmount)
          }

          // Create payment entry reference with sourceJeItemId
          await tx.insert(paymentEntryReferences).values({
            tenantId,
            paymentEntryId: null,
            sourceJeItemId,
            referenceType,
            referenceId,
            referenceNumber: referenceNumber || null,
            totalAmount: toDbAmount(totalAmount, currency, { integerDigits: 13 }),
            outstandingAmount: toDbAmount(outstandingAmount, currency, { integerDigits: 13 }),
            allocatedAmount: allocated,
          })

          pendingBroadcasts.push(() => logAndBroadcast(tenantId, 'journal-entry', 'updated', jeItem.journalEntryId))
        } else {
          throw NextResponse.json({ error: 'Invalid allocation line' }, { status: 400 })
        }

        reconciled++
        // Sale header writes are collected and applied once per affected
        // sale after the loop; non-sale targets keep their existing updates.
        if (referenceType === 'purchase') {
          // The paid amount and the status are computed with the money
          // helpers, not with SQL CASE text: the comparison rounds every
          // operand to the minor units of the currency, so a purchase whose
          // historic row carries three decimals is marked paid exactly when
          // its rounded balance reaches zero, and a cancelled or draft
          // purchase never takes a paid status here.
          if (targetPurchase) {
            const { paidAmount: nextPaid, status: nextStatus } = applyPurchasePayment(targetPurchase, allocated, currency)
            await tx.update(purchases).set({
              paidAmount: nextPaid,
              status: nextStatus,
            }).where(and(eq(purchases.tenantId, tenantId), eq(purchases.id, referenceId)))
            // The balance is advanced in memory too: a second allocation of
            // the same batch to this purchase is checked against the updated
            // paidAmount, so one batch can never overpay the same purchase.
            targetPurchase.paidAmount = nextPaid
            targetPurchase.status = nextStatus
            const purchaseBranchId = targetPurchase.branchId
            if (purchaseBranchId) {
              pendingBroadcasts.push(() => logAndBroadcast(tenantId, 'purchase', 'updated', referenceId, { branchIds: [purchaseBranchId] }))
            }
          }
        } else if (referenceType === 'journal_entry') {
          pendingBroadcasts.push(() => logAndBroadcast(tenantId, 'journal-entry', 'updated', referenceId))
        }

        // Create payment ledger entry
        if (partyType && partyId) {
          const accountType = partyType === 'customer' ? 'receivable' : 'payable'
          const accountId = partyType === 'customer'
            ? settings?.defaultReceivableAccountId
            : settings?.defaultPayableAccountId

          if (accountId) {
            await tx.insert(paymentLedger).values({
              tenantId,
              postingDate,
              accountType,
              accountId,
              partyType,
              partyId,
              voucherType: voucherType!,
              voucherId: voucherId!,
              againstVoucherType: referenceType,
              againstVoucherId: referenceId,
              // Negative = reduces the outstanding balance.
              amount: toDbAmount(subMoney('0', allocatedText, currency), currency, { integerDigits: 13 }),
            })
          }
        }
      }

      const affectedSales = [...saleBatch.values()]
        .filter((saleState) => compareMoney(saleState.paidDelta, '0', currency) > 0)
        .sort((left, right) =>
          left.saleId.toLowerCase().localeCompare(right.saleId.toLowerCase()))
      for (const saleState of affectedSales) {
        const paidDelta = toDbAmount(saleState.paidDelta, currency, { integerDigits: 13 })
        const status = compareMoney(saleState.remaining, '0', currency) <= 0 ? 'completed' : 'partial'
        await tx.update(sales).set({
          paidAmount: sql`CAST(CAST(${sales.paidAmount} AS numeric) + ${paidDelta} AS numeric(14,3))`,
          status,
        }).where(and(eq(sales.tenantId, tenantId), eq(sales.id, saleState.saleId)))
        // Station 1.9b, review round 2: the invoice event is published only
        // when the branch of the invoice is known, so no event of a
        // branch-bound type is ever sent with an empty branch list (B17).
        const saleBranchId = saleState.branchId
        if (saleBranchId) {
          pendingBroadcasts.push(() => logAndBroadcast(tenantId, 'sale', 'updated', saleState.saleId, { branchIds: [saleBranchId] }))
        }
      }

      return NextResponse.json({ success: true, reconciled })
      }, { scope: scopeOf(session) })
    })
  } catch (error) {
    if (error instanceof AbortWrite) return error.response
    if (error instanceof NextResponse) return error
    // Station 1.9: a branch outside the scope of the person is a 403.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    // The transaction rolled back; the request only carries a bad money amount.
    if ((error as Error).message?.startsWith('MONEY_INPUT:')) {
      return NextResponse.json(
        { error: (error as Error).message.replace('MONEY_INPUT: ', '') },
        { status: 400 }
      )
    }
    throw error
  }

  if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // The transaction is committed: the changes are broadcast now, so a
  // client never sees a change that was rolled back (station 1.9, fix round
  // 2, item 3).
  for (const broadcast of pendingBroadcasts) broadcast()

  result.headers.set('Cache-Control', 'private, no-store')
  return result
}
