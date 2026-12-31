import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import {terminalReferenceConflict,reviewedShift,approvedAttempt,recoveredSettlement,physical,managerResolutions,recordAppliedAttempt} from '@/lib/pos/split-terminal'
import {lockBill,refuse,readSplit,splitSettlementResult,unsettledSplitParts} from '@/lib/pos/restaurant-bill'
import type {TenantDb} from '@/lib/db/tenant-context'
import { restaurantBillParts, accountingSettings, sales, payments, customers, customerCreditTransactions, paymentEntryReferences, paymentEntries, journalEntryItems, journalEntries, costCenters } from '@/lib/db/schema'
import { eq, and, isNotNull, getTableColumns } from 'drizzle-orm'
import { utcStatementTimestamp } from '@/lib/db/statement-time'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { DEFAULT_CURRENCY_CODE, addMoney, compareMoney, parseMoneyInput, roundMoney, subMoney, toDbAmount } from '@/lib/money'
import { moneyNumber, moneyText, toAmountText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { postPaymentToGL, postCreditPaymentToGL } from '@/lib/accounting/auto-post'
import { postIfEnabled } from '@/lib/accounting/post-if-enabled'
import { readSalePaymentAllocations, saleOutstanding, wallClockColumn, wallClockDate } from '@/lib/sales/outstanding'
import { requireAccountingConfig, requireOverpaymentAdvanceAccount } from '@/lib/accounting/validate-config'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { addSalePaymentSchema } from '@/lib/validation/schemas/sales'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { AbortWrite, hashRequest, parseIdempotencyKey, resolveMembership, runIdempotentWrite, type IdempotencyReservation } from '@/lib/idempotency'
import { flushEffects, withDeferredEffects } from '@/lib/effects/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { findLatestShiftOfCashier, findOpenShiftOfCashier } from '@/lib/branches/operations'
import { paymentInsert } from '@/lib/branches/inserts'
import { requireBranchAccess, COMPANY_SCOPE, scopeOf, visibleRow, withScopeElevated, type ScopeElevationClient } from '@/lib/branches/scope'
import { LEGACY_HEADER_PRIOR_ROWS_REFERENCE, LEGACY_HEADER_REFERENCE, isLegacyHeaderPinRow } from '@/lib/utils/pos-calculations'
import { substituteLayawayTenders } from '@/lib/layaways/summary-payment'
import { errorResponse } from '@/lib/errors/response'
import { glRefusal, logGLRefusal } from '@/lib/accounting/gl-refusal'
import { isKnet } from '@/lib/accounting/knet-method'
import type { ErrorCode } from '@/lib/errors/catalogue'
import { lockBranchTableBills } from '@/lib/pos/open-table-bills'

/**
 * A money amount must fit the decimals of the currency of the tenant: a third decimal
 * is refused for a two-decimal company instead of being rounded away. The request
 * schema cannot know the currency, so the route checks the amount once it knows it.
 */
function moneyError(name: string, value: number | string, currency: string): string | null {
  const parsed = parseMoneyInput(toAmountText(value), currency)
  return parsed.ok ? null : `${name} is not valid for ${currency}: ${parsed.reason}`
}

// GET payments for a sale
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return errorResponse(
        request,
        { error: 'Unauthorized' },
        { status: 401, issue: { code: 'UNAUTHORIZED' } }
      )
    }

    const paramsParsed = validateParams(await params, idParamSchema, request)
    if (!paramsParsed.success) return paramsParsed.response
    const { id: saleId } = paramsParsed.data

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // The currency of the tenant decides the decimals of the amounts below. The
      // lookup is one query; when the database cannot answer it the request continues
      // with the default currency and the write checks the amount against the column.
      const currency = await getTenantCurrency(db, session.user.tenantId).catch(() => DEFAULT_CURRENCY_CODE)

      // Get sale (RLS scopes to tenant)
      const sale = await db.query.sales.findFirst({
        where: eq(sales.id, saleId),
      })

      // Station 1.9b, disposition P: the payments are the children of the sale, so
      // the parent is checked first and a hidden parent answers like a missing one.
      const scope = scopeOf(session)
      if (!sale || !visibleRow(scope, sale)) {
        return errorResponse(
          request,
          { error: 'Sale not found' },
          { status: 404, issue: { code: 'SALE_NOT_FOUND' } }
        )
      }

      // Get payments (RLS scopes to tenant)
      const salePayments = await db.query.payments.findMany({
        where: eq(payments.saleId, saleId),
        with: {
          receivedByUser: { columns: { id: true, fullName: true, email: true, role: true } },
        },
      })

      // The tenders of the invoice, with the summary of a layaway replaced by
      // the instalments it stands for (R06, R08).
      //
      // The summary is not a tender and its reference is an internal marker:
      // the list of the receipts of the invoice shows the instalments the
      // summary stands for, and never the marker itself.
      //
      // The proof of the summary reads the contract of the company and the
      // receipts that brought its money in, and the money of the invoice may
      // live in another branch: the money tables hide the rows of the other
      // branches from a scoped person. The read therefore runs with the scope
      // of the branch lifted, the way the other readers of the money of a
      // sale read (fix round 4, P1-c).
      const layawaySubstitution = await withScopeElevated(
        db as unknown as ScopeElevationClient,
        async () =>
          substituteLayawayTenders(
            db,
            session.user.tenantId,
            {
              id: sale.id,
              customerId: sale.customerId,
              total: moneyText(sale.total, currency),
            },
            salePayments.map((payment) => ({
              method: payment.method,
              amount: moneyText(payment.amount, currency),
              appliedAmount:
                payment.appliedAmount === null || payment.appliedAmount === undefined
                  ? null
                  : moneyText(payment.appliedAmount, currency),
              voidedAt: payment.voidedAt,
              reference: payment.reference,
              receivedBy: payment.receivedBy,
            })),
            currency,
          ),
      )

      const layawayReceiptRows = layawaySubstitution.receipts.map((receipt) => ({
        id: receipt.id,
        amount: moneyText(receipt.amount, currency),
        method: receipt.paymentMethod,
        reference: null as string | null,
        receivedBy: null as string | null,
        createdAt: receipt.createdAt,
      }))

      // The receipts of the invoice, as the answer shows them. The amount of a
      // receipt is written at the decimals of the currency, so the answer
      // carries the same text the money module works with (QA-049).
      const displayPayments = layawaySubstitution.isLayawaySale
        ? layawayReceiptRows
        : salePayments.map((p) => {
            const receivedByUser = Array.isArray(p.receivedByUser) ? p.receivedByUser[0] : p.receivedByUser
            return {
              id: p.id,
              amount: moneyText(p.amount, currency),
              method: p.method,
              reference: p.reference as string | null,
              receivedBy: receivedByUser?.fullName || null,
              createdAt: p.createdAt,
            }
          })

      // Fetch PE-based payment entry references for this sale
      const peRefs = await db
        .select({
          id: paymentEntryReferences.id,
          paymentEntryId: paymentEntryReferences.paymentEntryId,
          allocatedAmount: paymentEntryReferences.allocatedAmount,
          createdAt: paymentEntryReferences.createdAt,
          entryNumber: paymentEntries.entryNumber,
          paymentType: paymentEntries.paymentType,
          postingDate: paymentEntries.postingDate,
          status: paymentEntries.status,
          paidAmount: paymentEntries.paidAmount,
        })
        .from(paymentEntryReferences)
        .innerJoin(paymentEntries, eq(paymentEntryReferences.paymentEntryId, paymentEntries.id))
        .where(
          and(
            eq(paymentEntryReferences.referenceType, 'sale'),
            eq(paymentEntryReferences.referenceId, saleId),
            eq(paymentEntries.status, 'submitted')
          )
        )

      // Fetch JE-based payment references (from journal entry reconciliation)
      const jeRefs = await db
        .select({
          id: paymentEntryReferences.id,
          sourceJeItemId: paymentEntryReferences.sourceJeItemId,
          allocatedAmount: paymentEntryReferences.allocatedAmount,
          createdAt: paymentEntryReferences.createdAt,
          entryNumber: journalEntries.entryNumber,
          postingDate: journalEntries.postingDate,
        })
        .from(paymentEntryReferences)
        .innerJoin(journalEntryItems, eq(paymentEntryReferences.sourceJeItemId, journalEntryItems.id))
        .innerJoin(journalEntries, eq(journalEntryItems.journalEntryId, journalEntries.id))
        .where(
          and(
            eq(paymentEntryReferences.referenceType, 'sale'),
            eq(paymentEntryReferences.referenceId, saleId),
            isNotNull(paymentEntryReferences.sourceJeItemId)
          )
        )

      // One definition decides what is paid: the payments of the sale, the
      // payment entries that were allocated to it and the journal entries
      // that were reconciled with it. A journal entry that was cancelled is
      // not a payment of the sale.
      //
      // Station 3.4 (decision D4, fix round 6): the payments of the sale and
      // the returns that were already posted against it may live in another
      // branch, and the money tables hide the rows of the other branches
      // from a scoped person. The read therefore runs with the branch scope
      // lifted: what the customer still owes is the real one. The scope of
      // the transaction is restored right after the read, and the read
      // itself writes nothing.
      //
      // Station 1.9c.ii (payments lead): the balance that is still due counts
      // EVERY row of the sale: the payments of every branch (the rows that
      // pin the money of the header, LEGACY_HEADER and
      // LEGACY_HEADER_PRIOR_ROWS, as well), the payment entries, the journal
      // entries, the money of the header and the returns that took the
      // receivable down. It is never worked out from the rows of the branches
      // of the person: a balance that leaves one row out is a balance that is
      // too big, and a cashier that works with it collects the same money
      // twice. The money of the branches of the person is a figure of its own
      // (paidAmountInScope, read below with the scope of the person), and it
      // never feeds the balance.
      const allocations = await withScopeElevated(
        db as unknown as ScopeElevationClient,
        async () =>
          readSalePaymentAllocations(
            // Station 1.9c.ii (R-B2): the mode is named. This read runs
            // with the branch scope of the transaction lifted, so the money
            // of the sale is read from every branch on purpose: a payment
            // of the sale and a return that was posted against it may live
            // in another branch (station 3.4, decision D4).
            { elevated: true },
            COMPANY_SCOPE,
            db,
            session.user.tenantId,
            saleId,
            currency,
          ),
      )
      const { totalPaid, outstanding } = saleOutstanding(
        moneyText(sale.total, currency),
        allocations,
        currency,
      )
      const balanceDue = outstanding

      // A company person reads the answer of today, unchanged.
      if (scope.mode === 'company') {
        return NextResponse.json({
          sale: {
            id: sale.id,
            invoiceNo: sale.invoiceNo,
            total: sale.total,
            paidAmount: sale.paidAmount,
            status: sale.status,
          },
          payments: displayPayments,
          paymentEntries: peRefs.map(pe => ({
            id: pe.id,
            paymentEntryId: pe.paymentEntryId,
            entryNumber: pe.entryNumber,
            paymentType: pe.paymentType,
            postingDate: pe.postingDate,
            status: pe.status,
            allocatedAmount: pe.allocatedAmount,
            paidAmount: pe.paidAmount,
            createdAt: pe.createdAt,
          })),
          journalEntryAllocations: jeRefs.map(je => ({
            id: je.id,
            sourceJeItemId: je.sourceJeItemId,
            entryNumber: je.entryNumber,
            postingDate: je.postingDate,
            allocatedAmount: je.allocatedAmount,
            createdAt: je.createdAt,
          })),
          // Station QA (shift prefill): the money of the invoice travels as
          // exact decimal text at the decimals of the currency.
          totalPaid: moneyText(totalPaid, currency),
          balanceDue: moneyText(balanceDue, currency),
        })
      }

      // Station 1.9c.ii (R-B1): a scoped person reads the money of their own
      // branches and nothing that decomposes the amount that is still due by
      // branch, tender or voucher. The elevated read above is kept for the
      // balance only: what the customer still owes is a property of the sale,
      // so a scoped cashier can never collect it twice.
      const inScopeAllocations = await readSalePaymentAllocations(
        { elevated: false },
        scope,
        db,
        session.user.tenantId,
        saleId,
        currency,
      )
      const { totalPaid: paidInScope } = saleOutstanding(
        moneyText(sale.total, currency),
        inScopeAllocations,
        currency,
      )

      // Station 1.9c.ii (R-B7): the server says whether a part of the sale was
      // settled with money the person does not see. A return that took the
      // receivable down is not money that was paid, so it never makes the flag
      // true, whatever branch posted it.
      const settledOutsideScope = compareMoney(totalPaid, paidInScope, currency) > 0

      // Station 1.9c.ii (review round 2): the row that pins the money of the
      // header of an old sale is written on the branch of the invoice, so the
      // scope lets it through; it is the money of every branch, so it is
      // answered the way the header is: not at all. A receipt of a cashier
      // that carries the same free text is a real receipt and stays.
      //
      // The receipts of a layaway are the instalments of a contract of the
      // company, read with the scope lifted for the balance only: their
      // details are a company screen (/api/layaways/[id]/payments refuses a
      // scoped person), so a scoped person gets the totals and no rows.
      const scopedPaymentRows = layawaySubstitution.isLayawaySale
        ? []
        : salePayments
            .filter((p) => !isLegacyHeaderPinRow({ reference: p.reference, receivedBy: p.receivedBy }))
            .map((p) => {
              const receivedByUser = Array.isArray(p.receivedByUser) ? p.receivedByUser[0] : p.receivedByUser
              return {
                id: p.id,
                amount: moneyText(p.amount, currency),
                method: p.method,
                reference: p.reference as string | null,
                receivedBy: receivedByUser?.fullName || null,
                createdAt: p.createdAt,
              }
            })

      return NextResponse.json({
        sale: {
          id: sale.id,
          invoiceNo: sale.invoiceNo,
          total: sale.total,
          status: sale.status,
          // The header of the sale is the sum of every branch, so it is not
          // answered; the sum of the rows the person may see takes its place.
          // Station QA (shift prefill): exact decimal text at the decimals of
          // the currency, like every other balance of the answer.
          paidAmountInScope: moneyText(inScopeAllocations.directPaid, currency),
        },
        payments: scopedPaymentRows,
        layawayReceiptsHidden: layawaySubstitution.isLayawaySale,
        // The allocation to this sale stays; the total of the voucher does
        // not, because a voucher may cover invoices of other branches.
        paymentEntries: peRefs.map(pe => ({
          id: pe.id,
          paymentEntryId: pe.paymentEntryId,
          entryNumber: pe.entryNumber,
          paymentType: pe.paymentType,
          postingDate: pe.postingDate,
          status: pe.status,
          allocatedAmount: pe.allocatedAmount,
          createdAt: pe.createdAt,
        })),
        journalEntryAllocations: jeRefs.map(je => ({
          id: je.id,
          sourceJeItemId: je.sourceJeItemId,
          entryNumber: je.entryNumber,
          postingDate: je.postingDate,
          allocatedAmount: je.allocatedAmount,
          createdAt: je.createdAt,
        })),
        // Station QA (shift prefill): exact decimal text at the decimals of
        // the currency.
        totalPaid: moneyText(paidInScope, currency),
        balanceDue: moneyText(balanceDue, currency),
        settledOutsideScope,
        scope: { mode: 'scoped', partial: true },
      })
    })
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/sales/[id]/payments', error)
    return errorResponse(
      request,
      { error: 'Failed to fetch payments' },
      { status: 500, issue: { code: 'INTERNAL_ERROR' } }
    )
  }
}

// POST add payment to sale
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  // The company of the request, for the log of a refused posting (R36): the
  // refusal is logged outside the transaction, where the session is gone.
  let requestTenantId: string | undefined
  try {
    const session = await authWithCompany()
    if (!session) {
      return errorResponse(
        request,
        { error: 'Unauthorized' },
        { status: 401, issue: { code: 'UNAUTHORIZED' } }
      )
    }
    requestTenantId = session.user.tenantId

    const permError = requirePermission(session, 'createSales')
    if (permError) return permError

    // The idempotency key is read before the body: a malformed key is refused before
    // any write. A missing key is accepted (owner decision C4) and logged once below.
    const parsedKey = parseIdempotencyKey(request)
    if ('error' in parsedKey) return parsedKey.error
    const idempotencyKey = parsedKey.key

    const paramsParsed = validateParams(await params, idParamSchema, request)
    if (!paramsParsed.success) return paramsParsed.response
    const { id: saleId } = paramsParsed.data

    const rawPayment=await request.clone().json().catch(()=>null)
    const parsed = await validateBody(request, addSalePaymentSchema)
    if (!parsed.success) return parsed.response
    const { amount, method, reference, creditAmount, addOverpaymentToCredit } = parsed.data

    if (!idempotencyKey) {
      console.warn('[idempotency] idempotency_key_missing', {
        operation: 'POST /api/sales/[id]/payments',
        tenantId: session.user.tenantId,
      })
    }

    // K7: the actor is the resolved tenant user, not the raw session id (a stale JWT
    // can carry an account id here). It is resolved only after the request is known to
    // be valid, so an invalid request provisions no user.
    const userId = await resolveUserIdRequired(session)

    // The scope and the fingerprint of the request: a retry of the same key must carry
    // the same body and the same sale.
    const scope = 'payment.create'
    const decision=managerResolutions.get(request)
    const requestHash = hashRequest('POST /api/sales/[id]/payments', { saleId }, decision??parsed.data)
    const routeResources: Record<string, unknown> = { saleId }

    // The write and its idempotency key share one transaction: an error rolls both
    // back, so the same key can be retried. The side effects wait for the commit.
    const { value: response, effects } = await withDeferredEffects(async () =>
      withTenant(session, async (db) => {
        // The membership of the actor (K2): a replay must come from the same membership.
        const membership = idempotencyKey
          ? await resolveMembership(db, session.user.accountId, session.user.tenantId)
          : null

        const reservation: IdempotencyReservation | null = idempotencyKey
          ? {
              tenantId: session.user.tenantId,
              scope,
              key: idempotencyKey,
              userId,
              membershipId: membership?.id ?? null,
              membershipActive: membership?.isActive ?? true,
              routeResources,
              requestHash,
            }
          : null

        // Station 1.8: the branch of the invoice this payment belongs to. It
        // is stored on the idempotency key row (K6).
        let operationBranchId: string | null = null

        return runIdempotentWrite(db, reservation, async () => {
          if(!decision&&parsed.data.attemptKey){
            if(parsed.data.attemptKey!==idempotencyKey)refuse('SPLIT_TERMS',409)
            if(session.user.accountId&&!membership?.isActive)refuse('Forbidden',403)
            const recovered=await recoveredSettlement(db,session.user.tenantId,scopeOf(session),userId,
              parsed.data.attemptKey,parsed.data.intentDigest,{saleId})
            if(recovered){
              operationBranchId=recovered.branchId
              return NextResponse.json(recovered.result)
            }
          }
          // K6: the quota and the accounting configuration are mutable rows, so they are
          // read after the reservation: a committed payment replays even when the quota
          // ran out or the configuration changed meanwhile.
          const quotaError = await requireQuota(session.user.tenantId, 'essential', undefined, db)
          if (quotaError) return quotaError

          // Station R36 (fix round 4, P5): the money of a KNET amount is money
          // of the bank of the company, never money of the drawer, so the
          // cash account of the company is NOT required to take a KNET
          // payment. Every other method keeps the requirement.
          const acctError = await requireAccountingConfig(db, session.user.tenantId, 'payment', {
            readThroughHandle: true,
            skipAccounts: isKnet(method) ? ['defaultCashAccountId'] : [],
          })
          if (acctError) return acctError

          // The currency of the tenant decides the decimals of the amounts below. The
          // lookup is one query; when the database cannot answer it the request continues
          // with the default currency and the write checks the amount against the column.
          const currency = await getTenantCurrency(db, session.user.tenantId).catch(() => DEFAULT_CURRENCY_CODE)

          for (const [name, value] of [['amount', amount], ['creditAmount', creditAmount]] as Array<[string, number]>) {
            const error = moneyError(name, value, currency)
            if (error) return NextResponse.json({ error }, { status: 400 })
          }

          const cashCardAmount = moneyNumber(amount, currency)
          const creditUsed = moneyNumber(creditAmount, currency)
          const totalPayment = moneyNumber(addMoney(cashCardAmount, creditUsed, currency), currency)

          if (totalPayment <= 0) {
            return errorResponse(
              request,
              { error: 'Payment amount is required' },
              { status: 400, issue: { code: 'SALE_PAYMENT_AMOUNT_REQUIRED' } }
            )
          }

          // Owner decision B (2026-12-11): a cash collection taken later belongs
          // to the drawer of the collector. It is refused when the collector has
          // no open shift, and the money lands in the drawer of the shift that
          // is open now, not in the drawer of the shift of the invoice.
          //
          // Only cash requires an open shift. Store credit does not enter the drawer.
          //
          // The shift is the FIRST lock of this write, the same order the sale
          // takes (shift -> sale), so two writers cannot deadlock.
          const collectionMethod = method || 'cash'
          const takesMoney =
            collectionMethod !== 'credit' &&
            compareMoney(moneyText(cashCardAmount, currency), '0', currency) > 0
          const takesCash = takesMoney && collectionMethod === 'cash'
          const reviewed=decision?await reviewedShift(db,session.user.tenantId,request):undefined
          let collectorShiftId: string | null = reviewed?.openingId??null
          if (takesMoney&&!decision) {
            // The branch of the invoice is read before any lock: the shift of
            // the collector is the FIRST lock of this write (shift -> sale) and
            // it has to be a shift of the branch of the invoice (fix round 2,
            // P1-6). This read locks nothing, so the order of the locks does
            // not change. An invoice the person does not see is answered by
            // the transaction below (404), never by a refusal about a shift.
            const [invoiceBranch] = await db
              .select({ branchId: sales.branchId })
              .from(sales)
              .where(and(eq(sales.id, saleId), eq(sales.tenantId, session.user.tenantId)))
              .limit(1)

            if (invoiceBranch) {
              const openShift = await findOpenShiftOfCashier(
                db,
                session.user.tenantId,
                userId,
                invoiceBranch.branchId,
              )
              if (!openShift && takesCash) {
                // The collector worked in the branch of the invoice and his
                // shift closed meanwhile: the collection is refused because
                // that shift is not open any more (fix round 2, P2-10).
                const lastShift = await findLatestShiftOfCashier(
                  db,
                  session.user.tenantId,
                  userId,
                  invoiceBranch.branchId,
                )
                if (lastShift) {
                  return NextResponse.json(
                    {
                      error: 'This shift is not open',
                      code: 'SHIFT_NOT_OPEN',
                      reason: 'SHIFT_NOT_OPEN',
                    },
                    { status: 409 },
                  )
                }
                return NextResponse.json(
                  {
                    error: 'A cash collection needs an open shift: open a shift before you collect',
                    code: 'OPEN_SHIFT_REQUIRED',
                  },
                  { status: 400 },
                )
              }
              collectorShiftId = openShift?.id ?? null
            }
          }

          // Create payment in transaction with row-level locking
          // All balance checks are INSIDE the transaction to prevent race conditions
          const result = await db.transaction(async (tx) => {
            // B8 (HIGH-2): a collection changes the payment state of an
            // invoice, and the invoice of a table order decides whether that
            // table is an open bill. The branch lock of the open table bills
            // is therefore taken BEFORE the row of the sale, in the order
            // every writer of the set uses (shift -> branch bills -> order):
            // the close of a shift can never decide on a list that a
            // collection has already changed.
            const [saleBranch] = await tx
              .select({
                branchId: sales.branchId,
                restaurantOrderId: sales.restaurantOrderId,partId:sales.restaurantBillPartId,
              })
              .from(sales)
              .where(and(
                eq(sales.id, saleId),
                eq(sales.tenantId, session.user.tenantId),
              ))
              .limit(1)
            //
            // Fix round 3 (R2 HIGH-2): EVERY writer of the payment state of an
            // invoice takes this lock, the branch of the invoice and nothing
            // else: the void of an invoice, the collection of the drawer and
            // the cancellation of a payment entry of the accounting. A change
            // of the payment state of an invoice of a branch can change the
            // set of the open bills of that branch, whatever the invoice is
            // the invoice of a table order or not.
            if (saleBranch?.branchId) {
              await lockBranchTableBills(tx, session.user.tenantId, saleBranch.branchId)
            }

            // NO KEY UPDATE keeps the order compatible with the deferred
            // split FK check (KEY SHARE) of a concurrent receipt at COMMIT.
            const splitOrder=saleBranch?.restaurantOrderId && saleBranch.partId ?
              await lockBill(tx as unknown as TenantDb,session.user.tenantId,scopeOf(session),saleBranch.restaurantOrderId,undefined,false,true):null
            const allocation=splitOrder?await readSplit(tx as unknown as TenantDb,splitOrder):null

            // The lock order of the billing paths is
            //   gateway_transactions -> sales -> customers -> payments
            // The sale is locked first, then the customer: the online payment
            // of a provider takes the same locks in the same order.
            const [sale] = await tx
              .select({
                ...getTableColumns(sales),
                // The moment of the sale, as the wall clock of the database
                // (fix round 3, P1-NEW-2): the legacy row copies it
                // exactly, and the time zone of the server cannot move it.
                createdAtWallClock: wallClockColumn(sales.createdAt),
              })
              .from(sales)
              .where(and(
                eq(sales.id, saleId),
                eq(sales.tenantId, session.user.tenantId),
              ))
              .for('update')

            if (!sale) {
              throw new Error('NOT_FOUND')
            }

            // Station 1.9, K6: an invoice of another branch is invisible to a
            // scoped person, so it is answered like an invoice that does not
            // exist. The payments of the invoice carry its branch, so that
            // branch has to be inside the scope of the person as well.
            if (!visibleRow(scopeOf(session), sale)) {
              throw new Error('NOT_FOUND')
            }

            requireBranchAccess(scopeOf(session), sale.branchId)
            if(sale.restaurantBillPartId && (!['cash','card','knet','bank_transfer'].includes(collectionMethod)||
              !rawPayment||typeof rawPayment.amount!=='string'||(rawPayment.creditAmount!==undefined&&typeof rawPayment.creditAmount!=='string')||
              (takesMoney?!rawPayment.method:rawPayment.method!==undefined)||
              Object.keys(rawPayment).some(k=>!['amount','creditAmount','method','reference','expectedOutstanding','attemptKey',
                'intentDigest','addOverpaymentToCredit'].includes(k)))){
              throw new Error('SPLIT_UNSUPPORTED_TENDER')
            }

            // A voided sale must never receive payments (would revive it via the status update below)
            if (sale.status === 'void') {
              throw new Error('SALE_VOID')
            }

            // Lock order (station 1.10, F4/F6/F7): original sale -> customer
            // -> the counter -> the insert of the payment -> the usage row.
            const saleCustomerId = sale.customerId

            // Station 3.4 (decision D4): one definition decides what is paid
            // and what is still due: the payments of the sale, the payment
            // entries that were allocated to it, the journal entries that were
            // reconciled with it and the receivable that the returns already
            // took down. The sale is locked, so the figure cannot change
            // under this write: a collection can never take more than what
            // the customer still owes.
            const saleTotal = moneyText(sale.total, currency)
            // Station 3.4 (decision D4, fix round 6): the payments of the sale
            // and the returns that were already posted against it may live in
            // another branch, and the money tables hide the rows of the other
            // branches from a scoped person. The read therefore runs with the
            // branch scope lifted, so a return that was posted in another
            // branch counts. The read writes nothing, and the scope of the
            // transaction is restored right after it.
            const allocations = await withScopeElevated(
              tx as unknown as ScopeElevationClient,
              async () =>
                readSalePaymentAllocations(
                  // Station 1.9c.ii (R-B2, R-B3): the mode is named. The
                  // read runs with the branch scope of the transaction
                  // lifted, so the money of the sale is read from every
                  // branch on purpose (station 3.4, decision D4).
                  { elevated: true },
                  COMPANY_SCOPE,
                  tx,
                  session.user.tenantId,
                  saleId,
                  currency,
                ),
            )
            const { totalPaid: currentPaid, outstanding } = saleOutstanding(
              saleTotal,
              allocations,
              currency,
            )

            const approval=splitOrder && allocation?.pending ?
              approvedAttempt(allocation.pending.pendingAttempt,decision?.attemptKey??idempotencyKey,userId,parsed.data.intentDigest,splitOrder.updatedAt.toISOString(),decision):null
            if(sale.restaurantBillPartId){
              if(!idempotencyKey||!splitOrder||!allocation||(!takesMoney&&creditUsed<=0))refuse('SPLIT_PAYMENT_REQUIRED')
              if(!parsed.data.expectedOutstanding||compareMoney(parsed.data.expectedOutstanding,outstanding,currency)!==0)
                refuse('STALE_INVOICE',409)
              if(approval){
                if((approval.openingId??null)!==collectorShiftId)refuse('SPLIT_OPENING_CHANGED',409)
                const terms=approval.terms
                if(creditUsed>0||terms.operation!=='later_collection'||terms.saleId!==sale.id||terms.attemptKey!==parsed.data.attemptKey||
                  terms.payments[0].method!==collectionMethod||approval.results[0].reference!==reference||
                  compareMoney(terms.total,cashCardAmount,currency)!==0||terms.allocationDigest!==splitOrder.splitAllocationDigest||
                  compareMoney(terms.expectedOutstanding!,outstanding,currency)!==0)refuse('SPLIT_TERMS',409)
              }else if(physical({method:collectionMethod})||parsed.data.attemptKey)refuse('SPLIT_APPROVAL_REQUIRED',409)
            }

            // Station 3.4, fix round 2 (R2-01): the money that a sale paid
            // before the tenders existed lives on the header of the sale,
            // and every collection rewrites that header. The share of the
            // header that no payment row carries is therefore written once,
            // as a payment row of its own, so that the later reads never
            // derive it again from a header that moved.
            //
            // The row is dated at the day of the sale (the money was paid
            // then), it carries the method of the header of the sale, and it
            // is not posted to the general ledger: that money was posted
            // when it was paid.
            const legacyShare = allocations.legacyHeaderPaid
            // The share of the header that no row carries is pinned as a row
            // of its own, whether the sale already carries rows or not (fix
            // round 3, R2-01).
            //
            // Every collection rewrites the header of the sale, and a header
            // that is rewritten without its historical part loses it: the
            // money that was paid before the tenders existed is then paid
            // again by the customer. A sale that already carries rows (a
            // collection that was made before, or a receipt that was
            // cancelled) is in the same case: the part of the header that no
            // row carries is money that was paid, and it has to survive the
            // next collection.
            const materialisesLegacy = compareMoney(legacyShare, '0', currency) > 0
            // The reference of the row that pins the legacy money (fix
            // round 4, P1-A). A sale that carried NO payment row when the
            // row is written gets `LEGACY_HEADER`: the row replaces exactly
            // the money the engine of the shift was already counting through
            // the header of the sale, so it stays money of the drawer. A
            // sale that already carried rows (a receipt, a voided row)
            // gets `LEGACY_HEADER_PRIOR_ROWS`: the engine of the shift
            // never counted that money, because a sale that carries rows is
            // read from its rows, so the row must not add cash to the
            // drawer. Every other reading of the money of the sale treats
            // the two references the same way.
            const legacyReference =
              allocations.paymentRowCount === 0
                ? LEGACY_HEADER_REFERENCE
                : LEGACY_HEADER_PRIOR_ROWS_REFERENCE
            // The allocations once the legacy money is a row of its own: the
            // money of the sale does not change, it only stops being read
            // from the header.
            const allocationsAfterLegacy = materialisesLegacy
              ? {
                  ...allocations,
                  directPaid: addMoney(allocations.directPaid, legacyShare, currency),
                  legacyHeaderPaid: roundMoney('0', currency),
                }
              : allocations
            // Station 1.9c.ii (payments lead): the cap of the collection is
            // the balance of the sale, and the balance counts every row of
            // the sale (the rows that pin the money of the header,
            // LEGACY_HEADER and LEGACY_HEADER_PRIOR_ROWS, and the payments
            // that were taken in another branch as well). It is never worked
            // out from the rows of the branches of the person: a cap that
            // leaves one row out is a cap that is too high, and the cashier
            // collects the same money twice.
            const balanceDue = moneyNumber(outstanding, currency)

            if (balanceDue <= 0) {
              throw new Error('ALREADY_PAID')
            }

            // Reject payment that exceeds remaining balance unless overpayment-to-credit is explicitly requested
            if (totalPayment > balanceDue && !addOverpaymentToCredit) {
              // The figure of the refusal travels as the exact decimal text
              // of the money module: a number would drop the fils of a dinar
              // (fix round 2, P2-12).
              throw new Error(`OVERPAYMENT:${moneyText(outstanding, currency)}`)
            }

            // Station 3.4 (decision D4, fix round 6): the excess of the
            // collection is what is paid over what the customer still owes.
            // The returns that already took the receivable down made the
            // balance smaller, so the excess is measured against the balance
            // of the sale and not against its total: the money that is paid
            // over the balance is the money that goes to the store credit of
            // the customer.
            const totalPaymentText = addMoney(
              moneyText(cashCardAmount, currency),
              moneyText(creditUsed, currency),
              currency,
            )
            // Station 3.4, fix round 7: the part of the collection that
            // settles the invoice. The rest of the receipt is money the
            // customer keeps: it is credited to the credit of the customer,
            // or it is the change the cashier gave back. Only the part that
            // settles the invoice is a payment of the invoice.
            const appliedTotalText = compareMoney(totalPaymentText, outstanding, currency) < 0
              ? totalPaymentText
              : outstanding
            const cashCardText = moneyText(cashCardAmount, currency)
            const creditText = moneyText(creditUsed, currency)
            // One order of the allocation everywhere (station 3.4, fix round
            // 7): the store credit of the customer settles the invoice
            // first, the cash and the card pay what is left of it. The
            // payment rows, the ledger, the credit of the customer and the
            // returns all read the very same two amounts, so they never
            // disagree on what settled the invoice.
            const appliedCreditText = compareMoney(creditText, appliedTotalText, currency) < 0
              ? creditText
              : appliedTotalText
            const appliedCashText = subMoney(appliedTotalText, appliedCreditText, currency)
            // The header of the sale carries what the invoice was paid with:
            // the part of the collection that settles it, and the money the
            // sale was paid with before this collection.
            const newTotalPaid = moneyNumber(addMoney(currentPaid, appliedTotalText, currency), currency)
            const excessRaw = subMoney(totalPaymentText, outstanding, currency)
            const overpayment = compareMoney(excessRaw, '0', currency) > 0
              ? moneyNumber(excessRaw, currency)
              : 0
            // What the customer still owes after this payment. The payment
            // joins the payments of the sale, so the figure is the one the
            // screen and the reports read.
            const newOutstanding = saleOutstanding(
              saleTotal,
              {
                ...allocationsAfterLegacy,
                // Only the part of the collection that settles the invoice
                // joins the payments of the sale.
                directPaid: addMoney(
                  allocationsAfterLegacy.directPaid,
                  appliedTotalText,
                  currency,
                ),
              },
              currency,
            ).outstanding
            const isFullyPaid = compareMoney(newOutstanding, '0', currency) <= 0

            // Store credit can only be used or added against a customer account; without one the
            // payment would be recorded but never debited (or the overpayment would vanish)
            if (!sale.customerId && (creditUsed > 0 || (addOverpaymentToCredit && overpayment > 0))) {
              throw new Error('CREDIT_REQUIRES_CUSTOMER')
            }

            // The row of the customer is locked right after the sale and
            // before any insert, so this payment and a concurrent POS sale
            // of the same customer cannot deadlock. The lock is only as
            // strong as the request needs: only a payment that changes the
            // row of the customer (credit spent, or overpayment moved to the
            // credit of the customer) locks it for update. A payment that
            // touches neither does not lock the row at all, so it cannot
            // block a request that writes the row of the customer.
            // Every collection changes posted exposure, including a cash-only collection.
            const [lockedCustomer] = saleCustomerId
              ? await tx
                  .select()
                  .from(customers)
                  .where(and(
                    eq(customers.id, saleCustomerId),
                    eq(customers.tenantId, session.user.tenantId),
                  ))
                  .for('update') // Row-level lock prevents concurrent credit deductions
              : [undefined]

            if (addOverpaymentToCredit && overpayment > 0) {
              const errorResponse = await requireOverpaymentAdvanceAccount(tx, session.user.tenantId)
              if (errorResponse) return errorResponse
            }

            // Station 0189: lock accounting_settings FOR SHARE before INSERT payments
            // (track_storage -> tenant_usage, slot 12) so every path follows
            // accounting_settings -> tenant_usage (docs/pospay/LOCK_ORDER.md).
            const [postingSettings] = cashCardAmount > 0 || (creditUsed > 0 && Boolean(sale.customerId))
              ? await tx
                  .select({ autoPostSales: accountingSettings.autoPostSales })
                  .from(accountingSettings)
                  .where(eq(accountingSettings.tenantId, session.user.tenantId))
                  .for('share')
              : [undefined]

            // Station 0189: follow accounting_settings -> cost_centers ->
            // tenant_usage (slot 12) before the receipt rows go. A receipt
            // carries the cost center of the sale, so the row is locked FOR
            // KEY SHARE in the order of every writer of this route.
            if (sale.costCenterId) {
              await tx.select({ id: costCenters.id }).from(costCenters)
                .where(and(
                  eq(costCenters.tenantId, session.user.tenantId),
                  eq(costCenters.id, sale.costCenterId),
                ))
                .for('key share')
                .limit(1)
            }

            // Verify the credit balance under the lock of the row taken above.
            if (creditUsed > 0 && saleCustomerId) {
              if (!lockedCustomer || compareMoney(lockedCustomer.balance, creditUsed, currency) < 0) {
                throw new Error('Insufficient customer credit balance')
              }
            }

            // Station 1.8: a payment of an old invoice inherits the branch of
            // that invoice. Every invoice carries that branch after the
            // contract step of station 1.8. The check runs after the money
            // guards, so an invalid request is refused with its own answer
            // first.
            operationBranchId = sale.branchId

            // The rows of the receipts of this collection: the legacy money of
            // the sale (when it is written for the first time) and the
            // receipt of the cash or the card. They are written in ONE
            // statement, so the number of the writes of this route does not
            // change (the ratchet of the writers of station 1.8 counts
            // them), and the branch of the operation is named in the
            // statement itself.
            let cashCardPaymentId: string | null = null
            // A writer can wait behind a shift close after BEGIN. Stamp each
            // new row at its INSERT so a later receipt cannot predate that close.
            if (materialisesLegacy || cashCardAmount > 0) {
              const inserted = await tx
                .insert(payments)
                .values([
                  // The legacy money of the sale becomes a row of its own,
                  // so that the header of the sale never has to carry it
                  // again. The row carries the method of the header.
                  //
                  // The money of the drawer changes only when the sale
                  // already carried rows: the engine of the shift reads a
                  // sale that carries rows from its rows and never counted
                  // the part of the header that no row carries. The
                  // reference of the row says which case it is
                  // (`legacyReference` above), so the engine keeps the
                  // money of the drawer exactly as it was.
                  ...(materialisesLegacy
                    ? [
                        paymentInsert({
                          tenantId: session.user.tenantId,
                          saleId,
                          branchId: sale.branchId,
                          amount: toDbAmount(legacyShare, currency, { integerDigits: 11 }),
                          // The whole row settled the invoice: it is the
                          // money that was already paid.
                          appliedAmount: toDbAmount(legacyShare, currency, { integerDigits: 11 }),
                          method: sale.paymentMethod ?? 'cash',
                          reference: legacyReference,
                          receivedBy: null,
                          // The money was paid on the day of the sale, not
                          // on the day of this collection.
                          //
                          // The row copies the moment of the sale exactly
                          // (fix round 3, P1-NEW-2): the wall clock of the
                          // sale is copied as it is, and no offset of the
                          // time zone of the server can move it. A report of
                          // the day of the sale counts the money, and a
                          // report of an older day does not.
                          createdAt: wallClockDate(sale.createdAtWallClock),
                        }),
                      ]
                    : []),
                  // Create cash/card payment record
                  ...(cashCardAmount > 0
                    ? [
                        paymentInsert({
                          tenantId: session.user.tenantId,
                          saleId,
                          branchId: sale.branchId,
                          amount: toDbAmount(cashCardAmount, currency, { integerDigits: 11 }),
                          // Station 3.4, fix round 7: the part of the
                          // receipt that settled the invoice. The amount
                          // above stays gross: it is the cash the cashier
                          // handed over.
                          appliedAmount: toDbAmount(appliedCashText, currency, { integerDigits: 11 }),
                          method: collectionMethod,
                          reference: reference || null,
                          receivedBy: reviewed?.actor??userId,
                          // Owner decision B: the cash of a later collection
                          // counts in the drawer of the collector. R1: the money
                          // of every other method counts there as well, so the
                          // report of the method of a collection taken later is
                          // not short any more. A collection with no open shift
                          // names no shift, and it is read through the sale it
                          // belongs to.
                          posOpeningEntryId: collectorShiftId,
                          createdAt: utcStatementTimestamp,
                          terminalId:approval?.terms.payments[0].terminalId,terminalBusinessDate:approval?.terms.payments[0].businessDate,
                          splitCollectionUnassigned: !!sale.restaurantBillPartId && !collectorShiftId && collectionMethod!=='cash',
                        }),
                      ]
                    : []),
                ])
                .returning({ id: payments.id })
              // The receipt of the cash or the card is the last row, and it
              // is the row the general ledger is posted from. The legacy
              // row is never posted: that money was posted when it was
              // paid.
              if (cashCardAmount > 0) {
                cashCardPaymentId = inserted[inserted.length - 1]?.id ?? null
              }
            }

            // Create credit payment record
            if (creditUsed > 0) {
              await tx.insert(payments).values(paymentInsert({
                tenantId: session.user.tenantId,
                saleId,
                branchId: sale.branchId,
                amount: toDbAmount(creditUsed, currency, { integerDigits: 11 }),
                // Station 3.4, fix round 7: the part of the receipt that
                // settled the invoice.
                appliedAmount: toDbAmount(appliedCreditText, currency, { integerDigits: 11 }),
                method: 'credit',
                splitCollectionUnassigned:!!sale.restaurantBillPartId,
                reference: null,
                receivedBy: userId,
                createdAt: utcStatementTimestamp,
              }))
            }

            // Handle customer credit transactions. The row of the customer was
            // locked right after the sale and is reused here: a second lock
            // after the counter would break the lock order of station 1.10.
            if (saleCustomerId && (creditUsed > 0 || (overpayment > 0 && addOverpaymentToCredit))) {
              const customer = lockedCustomer

              if (customer) {
                let newBalance = moneyNumber(customer.balance, currency)

                // Deduct credit if used (re-verify balance with locked row)
                if (creditUsed > 0) {
                  if (compareMoney(newBalance, creditUsed, currency) < 0) {
                    throw new Error('Insufficient customer credit balance')
                  }
                  newBalance = moneyNumber(subMoney(newBalance, creditUsed, currency), currency)
                  await tx.insert(customerCreditTransactions).values({
                    tenantId: session.user.tenantId,
                    customerId: saleCustomerId,
                    type: 'use',
                    createdAt: utcStatementTimestamp,
                    amount: toDbAmount(creditUsed, currency, { integerDigits: 11 }),
                    balanceAfter: toDbAmount(newBalance, currency, { integerDigits: 11 }),
                    referenceType: 'sale',
                    referenceId: saleId,
                    notes: `Payment for ${sale.invoiceNo}`,
                    createdBy: userId,
                  })
                }

                // Add overpayment as credit (only if customer requested)
                if (overpayment > 0 && addOverpaymentToCredit) {
                  newBalance = moneyNumber(addMoney(newBalance, overpayment, currency), currency)
                  await tx.insert(customerCreditTransactions).values({
                    tenantId: session.user.tenantId,
                    customerId: saleCustomerId,
                    type: 'overpayment',
                    createdAt: utcStatementTimestamp,
                    amount: toDbAmount(overpayment, currency, { integerDigits: 11 }),
                    balanceAfter: toDbAmount(newBalance, currency, { integerDigits: 11 }),
                    referenceType: 'sale',
                    referenceId: saleId,
                    notes: `Overpayment for ${sale.invoiceNo}`,
                    createdBy: userId,
                  })
                }

                // Update customer balance
                await tx.update(customers)
                  .set({
                    balance: toDbAmount(newBalance, currency, { integerDigits: 11 }),
                    updatedAt: new Date(),
                  })
                  .where(and(
                    eq(customers.id, saleCustomerId),
                    eq(customers.tenantId, session.user.tenantId),
                  ))
              }
            }

            // Update sale paid amount and status
            // Issue #13: Use 'partial' status for partially-paid sales
            const newStatus = isFullyPaid ? 'completed' : newTotalPaid > 0 ? 'partial' : 'pending'

            await tx.update(sales)
              .set({
                paidAmount: toDbAmount(
                  compareMoney(newTotalPaid, saleTotal, currency) > 0 ? saleTotal : newTotalPaid,
                  currency,
                  { integerDigits: 11 },
                ),
                status: newStatus,
              })
              .where(and(
                eq(sales.id, saleId),
                eq(sales.tenantId, session.user.tenantId),
              ))

            if(approval&&splitOrder&&sale.restaurantBillPartId){
              await tx.update(restaurantBillParts).set({pendingAttemptKey:null,pendingAttempt:null}).where(and(
                eq(restaurantBillParts.tenantId,session.user.tenantId),eq(restaurantBillParts.branchId,sale.branchId),
                eq(restaurantBillParts.orderId,splitOrder.id),eq(restaurantBillParts.id,sale.restaurantBillPartId),
                eq(restaurantBillParts.pendingAttemptKey,approval.terms.attemptKey)))
            }
            // The excess of every tender: the part of the receipt that did
            // not settle the invoice. It is the money that was credited to
            // the customer. The ledger reads the very same two amounts, so
            // the receivable it books is the one the payment rows carry.
            const cashOverpaymentText = subMoney(cashCardText, appliedCashText, currency)
            const creditOverpaymentText = subMoney(creditText, appliedCreditText, currency)
            const cashOverpayment = moneyNumber(cashOverpaymentText, currency)

            // Post payment to GL (account resolved from Modes of Payment in auto-post)
            // Station 0189: the settings were read FOR SHARE before the insert of
            // the receipts, so `tenant_usage` is never taken before them.
            if (cashCardAmount > 0 && cashCardPaymentId) {
              if(reviewed?.late)reviewed.late.result={autoPostSales:postingSettings?.autoPostSales===true,adjustmentVoucherId:null}
              const paymentId = cashCardPaymentId
              await postIfEnabled(postingSettings ?? null, () => postPaymentToGL(tx, session.user.tenantId, {
                paymentId,
                paymentDate: new Date().toISOString().split('T')[0],
                amount: cashCardAmount,
                overpaymentCredit: cashOverpayment,
                paymentMethod: method || 'cash',
                partyType: 'customer',
                partyId: sale.customerId || null, // null for walk-in sales
                referenceNumber: sale.invoiceNo,
                costCenterId: sale.costCenterId,
              }))
            }

            if(approval&&splitOrder&&sale.restaurantBillPartId)
              await recordAppliedAttempt(tx as unknown as TenantDb,splitOrder,approval,userId,saleId,decision,cashCardPaymentId,reviewed?.late)

            // Post credit portion to GL: Dr Customer Advance, Cr Accounts Receivable
            if (creditUsed > 0 && sale.customerId) {
              await postCreditPaymentToGL(tx, session.user.tenantId, {
                saleId,
                paymentDate: new Date().toISOString().split('T')[0],
                amount: moneyNumber(subMoney(creditText, creditOverpaymentText, currency), currency),
                customerId: sale.customerId,
                referenceNumber: sale.invoiceNo,
                costCenterId: sale.costCenterId,
              })
            }

            // Station 1.9c.ii (R-B9): the money that was written, the cap of
            // the collection, the status of the sale and the rows of the ledger
            // are computed on the real money of the sale and stay as they are.
            // The answer of a scoped person never carries the aggregate of
            // that money: it carries the money of their own branches, the same
            // way the reads of the sale do.
            const personScope = scopeOf(session)
            const splitSettlement = allocation && sale.restaurantBillPartId
              ? splitSettlementResult(saleId, unsettledSplitParts(allocation.parts))
              : undefined
            if (personScope.mode !== 'company') {
              const inScopeAllocations = await readSalePaymentAllocations(
                { elevated: false },
                personScope,
                tx,
                session.user.tenantId,
                saleId,
                currency,
              )
              const { totalPaid: paidInScope } = saleOutstanding(
                saleTotal,
                inScopeAllocations,
                currency,
              )

              return {
                ...splitSettlement,
                totalPaid: moneyNumber(paidInScope, currency),
                paidAmountInScope: moneyNumber(inScopeAllocations.directPaid, currency),
                balanceDue: moneyNumber(newOutstanding, currency),
                status: newStatus,
                customerId: sale.customerId,
                scope: { mode: 'scoped', partial: true },
              }
            }

            return {
              ...splitSettlement,
              totalPaid: newTotalPaid,
              // The amount that is still due, as the definition of the sale
              // reads it: the returns that already took the receivable down
              // are part of it.
              balanceDue: moneyNumber(newOutstanding, currency),
              status: newStatus,
              customerId: sale.customerId,
            }
          })

          if (result instanceof NextResponse) return result

          // Broadcast the change
          // Station 1.9b, review round 2: the invoice event is published only
          // when the branch of the operation is known, so no event of a
          // branch-bound type is ever sent with an empty branch list (B17).
          if (operationBranchId) {
            logAndBroadcast(session.user.tenantId, 'sale', 'updated', saleId, { branchIds: [operationBranchId] })
          }
          if (result.customerId) {
            logAndBroadcast(session.user.tenantId, 'customer', 'updated', result.customerId)
          }

          return NextResponse.json(result)

        }, { resourceIdFromBody: () => saleId, operationBranch: () => operationBranchId, scope: scopeOf(session) })
      })
    )

    // The write is committed: the broadcasts can run now.
    flushEffects(effects)

    return response
  } catch (error) {
    // The write was refused on purpose: the transaction is rolled back and the answer
    // of the route is the one the write produced.
    const conflict = terminalReferenceConflict(request, error)
    if (conflict) return conflict
    if (error instanceof AbortWrite) return error.response

    // Station R36: the ledger refused the posting of the money (a KNET amount
    // needs a bank account of the company, and a mode of payment that points
    // at an account that cannot carry the voucher is refused). The refusal
    // leaves the transaction, the transaction rolls back and nothing of the
    // payment is kept: the answer is built here, outside the transaction.
    const glRefusalAnswer = glRefusal(error)
    if (glRefusalAnswer) {
      logGLRefusal('api/sales/[id]/payments', error, requestTenantId)
      // The whole answer of the refusal travels, the name of the setting
      // included (fix round 2, P2-1): a screen that collects a KNET amount on
      // a part that was issued before answers the sentence of the bank account
      // of KNET only when the answer names that setting. A body that was
      // rebuilt by hand dropped it and the screen fell back to the generic
      // sentence of a missing account of the ledger.
      return errorResponse(
        request,
        glRefusalAnswer.body,
        {
          status: glRefusalAnswer.status,
          issue: { code: glRefusalAnswer.body.code as ErrorCode },
        }
      )
    }

    // Station 1.8: a rule conflict of the resolver is a 409 with a stable
    // reason, and an access refusal of the resolver is a 403.
    const hierarchyResponse = hierarchyErrorResponse(error)
    if (hierarchyResponse) return hierarchyResponse

    const message = error instanceof Error ? error.message : ''
    if (message === 'USER_NOT_FOUND') {
      return errorResponse(
        request,
        { error: 'User not found for this tenant. Please log out and log in again.' },
        { status: 400, issue: { code: 'TENANT_USER_NOT_FOUND' } }
      )
    }
    if(message==='SPLIT_UNSUPPORTED_TENDER')return NextResponse.json({error:message},{status:400})
    if (message === 'NOT_FOUND') {
      return errorResponse(
        request,
        { error: 'Sale not found' },
        { status: 404, issue: { code: 'SALE_NOT_FOUND' } }
      )
    }
    if (message === 'ALREADY_PAID') {
      return errorResponse(
        request,
        { error: 'Sale is already fully paid' },
        { status: 400, issue: { code: 'SALE_ALREADY_PAID' } }
      )
    }
    if (message === 'SALE_VOID') {
      return errorResponse(
        request,
        { error: 'Cannot add payment to a voided sale' },
        { status: 400, issue: { code: 'SALE_VOIDED_CANNOT_TAKE_PAYMENT' } }
      )
    }
    if (message.startsWith('OVERPAYMENT:')) {
      const remaining = message.replace('OVERPAYMENT:', '')
      return errorResponse(
        request,
        {
          error: `Payment amount exceeds remaining balance. Remaining balance is ${remaining}. Reduce the payment amount or enable overpayment to credit.`,
          code: 'OVERPAYMENT',
          remainingBalance: remaining,
        },
        { status: 400, issue: { code: 'OVERPAYMENT', params: { remaining } } }
      )
    }
    if (message === 'CREDIT_REQUIRES_CUSTOMER') {
      return errorResponse(
        request,
        { error: 'A customer is required to use or add store credit' },
        { status: 400, issue: { code: 'SALE_PAYMENT_REQUIRES_CUSTOMER' } }
      )
    }
    if (message === 'Insufficient customer credit balance') {
      return errorResponse(
        request,
        { error: message },
        { status: 400, issue: { code: 'SALE_INSUFFICIENT_CREDIT' } }
      )
    }
    logError('api/sales/[id]/payments', error)
    return errorResponse(
      request,
      { error: 'Failed to add payment' },
      { status: 500, issue: { code: 'SALE_PAYMENT_FAILED' } }
    )
  }
}
