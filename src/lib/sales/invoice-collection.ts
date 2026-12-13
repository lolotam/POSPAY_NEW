/**
 * Collects the money a table still owes on the invoice the POS wrote.
 *
 * The POS can invoice a table and leave the invoice unpaid: a table that is
 * paid on the account of a customer, or a table the guest paid in part. The
 * drawer that settles the table collects the rest of the money on that
 * invoice, so the tenders the cashier chose are recorded, the money reaches
 * the drawer of the shift, the ledger carries the payment, and the table is
 * settled only when the invoice is paid in full.
 *
 * The rules are the rules of the POS: the tenders are planned against what is
 * still owed, the change comes out of the cash, and the cash of a collection
 * needs the open shift of the cashier.
 *
 * Fix round 3 (HIGH-1): the completion of an order and the collection of its
 * invoice are TWO things. A request that names NO list of tenders collects
 * NOTHING: the absence of a tender is not a tender of cash. The order is
 * completed, its invoice stays open, and the drawer of the shift settles it
 * later with the tenders the cashier chooses.
 *
 * Fix round 3 (HIGH-2): the invoice row is locked FOR UPDATE before its money
 * is read, and the money of the invoice is read with the ONE definition the
 * product uses (readSalePaymentAllocations and saleOutstanding): the payment
 * rows, the payment entries that were allocated to it, the journal entries
 * that were reconciled with it, the returns that took its receivable down and
 * the money an old invoice carries on its header. There is no second formula
 * for what an invoice owes.
 */

import { and, eq } from 'drizzle-orm'
import { payments, sales, type PaymentMethod } from '@/lib/db/schema'
import { addMoney, compareMoney, toDbAmount } from '@/lib/money'
import { moneyText } from '@/lib/utils/money-values'
import { recordSaleTenders } from '@/lib/sales/sale-finalisation'
import { planTenders } from '@/lib/sales/tenders'
import { cashOfTenders, type OpenShiftCheck } from '@/lib/pos/open-shift'
import { postSaleCollectionToGL } from '@/lib/accounting/auto-post'
import {
  readSalePaymentAllocations,
  saleOutstanding,
  wallClockColumn,
  wallClockDate,
} from '@/lib/sales/outstanding'
import { COMPANY_SCOPE, requireBranchAccess, withScopeElevated, type BranchScope, type ScopeElevationClient } from '@/lib/branches/scope'
import { paymentInsert } from '@/lib/branches/inserts'
import {
  LEGACY_HEADER_PRIOR_ROWS_REFERENCE,
  LEGACY_HEADER_REFERENCE,
} from '@/lib/utils/pos-calculations'

export interface LinkedInvoice {
  id: string
  invoiceNo: string
  /** The total of the invoice, at the decimals of the currency. */
  total: string
  /** The money that was paid on the invoice before this collection. */
  paidAmount: string | null
  customerId: string | null
  costCenterId: string | null
  branchId: string
}

export interface CollectionTender {
  method: string
  amount: string | number
  reference?: string | undefined
}

/**
 * What the collection did.
 */
export interface CollectionOutcome {
  /** Whether money was collected in this call. */
  collected: boolean
  /** What the invoice still owes after the collection. */
  outstanding: string
  /** The change that was given back. */
  change: string
}

export async function collectOnLinkedInvoice(input: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tx: any
  tenantId: string
  userId: string | null
  currency: string
  /** The invoice of the table, when it has one. */
  invoice: LinkedInvoice | null
  /** The tenders the cashier chose in the drawer. */
  tenders: CollectionTender[] | null
  /** The answer of the rule of the shift. */
  shiftCheck: OpenShiftCheck | null
  /** The shift whose drawer holds the cash of the collection. */
  shiftId: string | null
  /**
   * The branch scope of the person, when the caller has one.
   *
   * Station 1.9, K6: the invoice that is collected carries a branch, so that
   * branch is checked against the scope of the person before any money is
   * written.
   */
  scope?: BranchScope | null
  /**
   * Whether a settle that hands money for an invoice that owes nothing is
   * refused (INVOICE_NOT_OWING) instead of being ignored.
   *
   * The completion of a table refuses it: the money the guest handed over
   * would never be recorded on the invoice, and the drawer of the shift would
   * never see it. The collection of the balance of a table that is ALREADY
   * completed does not refuse it: that request is the replay of a settle
   * that was already applied, and a replay is answered, it is not a new
   * collection.
   */
  refuseTenderWhenNothingIsOwed?: boolean
}): Promise<CollectionOutcome> {
  const { tx, tenantId, userId, currency, invoice, tenders, shiftCheck, shiftId } = input
  const zero = moneyText('0', currency)
  if (!invoice) return { collected: false, outstanding: zero, change: zero }

  // Fix round 3 (HIGH-2): the row of the invoice is locked FOR UPDATE before
  // its money is read. A payment of the gateway (or of the accounting) cannot
  // slip in between the read of the balance and the write of the collection:
  // the collection of the drawer and the payment of the provider are one
  // thing at the same time, and the second one waits for the first.
  const [lockedSale] = await tx
    .select({
      id: sales.id,
      invoiceNo: sales.invoiceNo,
      total: sales.total,
      paidAmount: sales.paidAmount,
      paymentMethod: sales.paymentMethod,
      cashTendered: sales.cashTendered,
      changeAmount: sales.changeAmount,
      customerId: sales.customerId,
      costCenterId: sales.costCenterId,
      branchId: sales.branchId,
      // The moment of the invoice, as the wall clock the database holds: the
      // money that was paid before the tenders existed was paid then.
      createdAtWallClock: wallClockColumn(sales.createdAt),
    })
    .from(sales)
    .where(and(
      eq(sales.id, invoice.id),
      eq(sales.tenantId, tenantId),
    ))
    .for('update')

  if (!lockedSale) {
    throw new Error('INVOICE_NOT_FOUND:The invoice of this table does not exist')
  }

  // Station 1.9, K6: the branch of the invoice is checked against the scope
  // of the person before a single row of money is written.
  if (input.scope) {
    requireBranchAccess(input.scope, lockedSale.branchId ?? invoice.branchId)
  }

  const total = moneyText(lockedSale.total, currency)

  // The money of the invoice, read with the definition the product uses
  // everywhere: the payment rows of the invoice, the payment entries that
  // were allocated to it, the journal entries that were reconciled with it,
  // the returns that took its receivable down and the money an old invoice
  // carries on its header. The read runs with the branch scope lifted: a
  // receipt of the invoice and a return of it may live in another branch.
  const allocations = await withScopeElevated(
    tx as unknown as ScopeElevationClient,
    async () =>
      readSalePaymentAllocations(
        { elevated: true },
        COMPANY_SCOPE,
        tx,
        tenantId,
        lockedSale.id,
        currency,
      ),
  )
  const { totalPaid, outstanding } = saleOutstanding(total, allocations, currency)

  // The invoice is paid in full: there is nothing to collect.
  //
  // A settle that hands money for an invoice that owes nothing is REFUSED
  // (INVOICE_NOT_OWING): the money the guest handed over would never be
  // recorded on the invoice, and the drawer of the shift would never see
  // it. The money of the POS is never taken twice, and neither is the money
  // of the drawer.
  //
  // A settle that names NO tender (or an empty list) collects nothing and
  // leaves the order to complete: that is the table that was paid already.
  if (compareMoney(outstanding, zero, currency) <= 0) {
    if (input.refuseTenderWhenNothingIsOwed && tenders !== null && tenders.length > 0) {
      throw new Error('INVOICE_NOT_OWING:This invoice owes nothing: no payment is taken')
    }
    return { collected: false, outstanding: zero, change: zero }
  }

  // Fix round 3 (HIGH-1): a request that names NO list of tenders collects
  // nothing. The absence of a tender is not a tender of cash: the order is
  // completed, its invoice stays open, and the cashier settles it from the
  // drawer with the tenders he chooses.
  if (tenders === null) {
    return { collected: false, outstanding, change: zero }
  }

  if (tenders.length === 0) {
    throw new Error('INVOICE_STILL_OWES:This invoice still owes money and the settle took no payment')
  }

  // The tenders of the cashier are planned against what is still owed, not
  // against the total of the table: the money that was already paid is not
  // paid twice.
  const planned = planTenders({
    tenders: collectionTendersOf(tenders, currency),
    total: outstanding,
    creditUsed: '0',
    currency,
  })
  if (!planned.ok) {
    throw new Error('TENDER_REFUSED:' + planned.error.code + ':' + planned.error.message)
  }
  const plan = planned.plan

  // The cash of a collection belongs to the drawer of the open shift of the
  // cashier, the way it belongs to the drawer when a table is settled with a
  // new invoice.
  if (
    compareMoney(cashOfTenders(plan.moneyTenders, currency), zero, currency) > 0 &&
    !shiftCheck?.ok
  ) {
    throw new Error('OPEN_SHIFT_REQUIRED')
  }

  // The rows of the invoice keep the order they were written in: the new rows
  // come after the old ones.
  const existingRows = await tx
    .select({ sortOrder: payments.sortOrder })
    .from(payments)
    .where(and(
      eq(payments.saleId, lockedSale.id),
      eq(payments.tenantId, tenantId),
    ))
  const nextOrder = existingRows.reduce(
    (max: number, row: { sortOrder: number | null }) => Math.max(max, Number(row.sortOrder ?? 0) + 1),
    0,
  )

  // The money the header of the invoice carried before the tenders existed is
  // pinned as a row of its own (fix round 4, item 1), the way the payment
  // route pins it (`src/app/api/sales/[id]/payments/route.ts`): the header
  // never carries that money again, and every engine that reads the money of
  // a sale reads the row instead of the header.
  //
  // A sale that carried NO payment row when the row is written gets
  // `LEGACY_HEADER`: the row replaces exactly the money the engine of the
  // shift was already counting through the header of the sale, so it stays
  // money of the drawer. A sale that already carried rows gets
  // `LEGACY_HEADER_PRIOR_ROWS`: the engine of the shift never counted that
  // money, so the row must not add cash to the drawer.
  const legacyShare = allocations.legacyHeaderPaid
  const materialisesLegacy = compareMoney(legacyShare, zero, currency) > 0
  if (materialisesLegacy) {
    const legacyReference =
      allocations.paymentRowCount === 0
        ? LEGACY_HEADER_REFERENCE
        : LEGACY_HEADER_PRIOR_ROWS_REFERENCE
    await tx.insert(payments).values(paymentInsert({
      tenantId,
      saleId: lockedSale.id,
      branchId: lockedSale.branchId ?? invoice.branchId,
      amount: toDbAmount(legacyShare, currency, { integerDigits: 11 }),
      // The whole row settled the invoice: it is the money that was already
      // paid.
      appliedAmount: toDbAmount(legacyShare, currency, { integerDigits: 11 }),
      method: (lockedSale.paymentMethod ?? 'cash') as PaymentMethod,
      reference: legacyReference,
      // The row is written by the system and not by a person: that is what
      // tells it apart from a receipt of a cashier that carries the same
      // words.
      receivedBy: null,
      // The money was paid on the day of the sale, not on the day of this
      // collection.
      createdAt: wallClockDate(lockedSale.createdAtWallClock),
      sortOrder: nextOrder,
    }))
  }

  await recordSaleTenders({
    tx,
    tenantId,
    userId,
    saleId: lockedSale.id,
    branchId: lockedSale.branchId ?? invoice.branchId,
    currency,
    tenders: plan.moneyTenders,
    invoiceTotal: outstanding,
    change: plan.change,
    appliedCredit: '0',
    shiftId,
    startingOrder: materialisesLegacy ? nextOrder + 1 : nextOrder,
  })

  // The invoice is paid in full now.
  //
  // Fix round 3 (HIGH-3): the cash the cashier handed over and the change he
  // gave back are stored with the collection, the way the invoice of the POS
  // carries them. The drawer of the shift reads the NET of the collection
  // (the money that stayed), and the audit of the invoice carries the gross
  // cash and the change that left it.
  //
  // The money that was paid for the invoice: what was paid before this
  // collection and what this collection applied.
  //
  // It is NEVER the total of the invoice (fix round 4, item 1): a return that
  // took the receivable down did not pay anything, and the receivable the
  // return took down must never appear on the header as money that was paid.
  const paidAfterCollection = addMoney(totalPaid, plan.netMoneyReceived, currency)
  const paidAmount =
    compareMoney(paidAfterCollection, total, currency) > 0 ? total : paidAfterCollection

  await tx.update(sales)
    .set({
      paidAmount: toDbAmount(paidAmount, currency, { integerDigits: 11 }),
      status: 'completed',
      cashTendered: toDbAmount(
        addMoney(
          moneyText(lockedSale.cashTendered ?? '0', currency),
          plan.cashTendered,
          currency,
        ),
        currency,
        { integerDigits: 11 },
      ),
      changeAmount: toDbAmount(
        addMoney(
          moneyText(lockedSale.changeAmount ?? '0', currency),
          plan.change,
          currency,
        ),
        currency,
        { integerDigits: 11 },
      ),
    })
    .where(and(
      eq(sales.id, lockedSale.id),
      eq(sales.tenantId, tenantId),
    ))

  // The ledger: the money that was collected is a payment on the invoice. The
  // voucher of the sale was posted when the sale was made, so the collection
  // posts the payment and nothing else.
  await postSaleCollectionToGL(tx, tenantId, {
    saleId: lockedSale.id,
    invoiceNumber: lockedSale.invoiceNo,
    saleDate: new Date().toISOString().split('T')[0],
    tenders: plan.moneyTenders.map((tender) => ({
      method: tender.method,
      amount: tender.amount,
    })),
    changeAmount: plan.change,
    appliedAmount: plan.netMoneyReceived,
    customerId: lockedSale.customerId,
    costCenterId: lockedSale.costCenterId,
  })

  // The invoice is paid in full now: nothing is left on it.
  return {
    collected: true,
    outstanding: zero,
    change: plan.change,
  }
}

/**
 * The tenders of the request, at the decimals of the currency.
 */
function collectionTendersOf(tenders: readonly CollectionTender[], currency: string) {
  return tenders.map((tender) => ({
    method: tender.method,
    amount: moneyText(tender.amount, currency),
    reference: tender.reference,
  }))
}
