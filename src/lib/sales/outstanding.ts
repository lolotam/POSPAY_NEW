import { and, eq, isNotNull, ne, type SQL } from 'drizzle-orm'
import {
  journalEntries,
  journalEntryItems,
  paymentEntries,
  paymentEntryReferences,
  payments,
  refunds,
  sales,
} from '@/lib/db/schema'
import { addMoney, compareMoney, roundMoney, subMoney, sumMoney } from '@/lib/money'
import { moneyText } from '@/lib/utils/money-values'
import { isMoneyTenderMethod } from '@/lib/sales/tenders'
import { branchFilter, type BranchScope } from '@/lib/branches/scope'

/**
 * What a sale has been paid, and what is still due.
 *
 * The money of a sale comes from three places: the payments of the sale, the
 * payment entries that were allocated to it and the journal entries that were
 * reconciled with it. Every one of them is a payment of the sale, so the
 * amount that is still due is the total of the sale minus all of them.
 *
 * The reading lives here and not in a route, because two places need it and
 * they have to agree: the screen of the sale and the application of a payment
 * that arrived from a provider.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbLike = any

/** The three sources of the money of a sale. */
export interface SalePaymentAllocations {
  /** The payments of the sale that were not voided. */
  directPaid: string
  /** The payment entries that were allocated to the sale. */
  peAllocated: string
  /** The journal entries that were reconciled with the sale. */
  jeAllocated: string
  /**
   * The money that was paid on a sale and that no payment row carries
   * (station 3.4, fix round 6, fix round 7).
   *
   * A sale that was paid without a tender list has no payment row: the
   * engine of the shift reads its money from the header of the sale. The
   * header keeps that money after the first collection of the sale, and the
   * part of it that the payment rows, the payment entries and the journal
   * entries already carry is never counted twice.
   */
  legacyHeaderPaid: string
  /**
   * The receivable that the returns already posted against the sale have
   * taken down (station 3.4, decision D4).
   *
   * A return that reduces what the customer owes is not a payment: it is the
   * receivable of the sale that goes down. The outstanding of the sale has to
   * take it into account, or the next return of the same sale would credit
   * the receivable a second time.
   */
  returnReceivableReduced: string
}

/** The money of a sale: what was paid and what is due. */
export interface SalePaymentTotals {
  /** Everything that was paid for the sale. */
  totalPaid: string
  /** What is still due. It is never below zero. */
  outstanding: string
}

/**
 * Reads the three sources of the money of a sale.
 *
 * Station 1.9b, B5: the reader takes the scope of the person and filters the
 * payments by the branch they carry. The payment entries and the journal
 * entries carry no branch at all (they are the accounting of the company), so
 * there is nothing to filter on them.
 */
export async function readSalePaymentAllocations(
  scope: BranchScope,
  db: DbLike,
  tenantId: string,
  saleId: string,
  currency: string,
): Promise<SalePaymentAllocations> {
  const paymentConditions: SQL[] = [
    eq(payments.saleId, saleId),
    eq(payments.tenantId, tenantId),
  ]
  const scopedPayments = branchFilter(scope, payments.branchId)
  if (scopedPayments) paymentConditions.push(scopedPayments)

  const salePayments = await db.query.payments.findMany({
    where: and(...paymentConditions),
  })

  const peRefs = await db
    .select({ allocatedAmount: paymentEntryReferences.allocatedAmount })
    .from(paymentEntryReferences)
    .innerJoin(paymentEntries, eq(paymentEntryReferences.paymentEntryId, paymentEntries.id))
    .where(
      and(
        eq(paymentEntryReferences.tenantId, tenantId),
        eq(paymentEntryReferences.referenceType, 'sale'),
        eq(paymentEntryReferences.referenceId, saleId),
        eq(paymentEntries.status, 'submitted'),
      ),
    )

  const jeRefs = await db
    .select({ allocatedAmount: paymentEntryReferences.allocatedAmount })
    .from(paymentEntryReferences)
    .innerJoin(journalEntryItems, eq(paymentEntryReferences.sourceJeItemId, journalEntryItems.id))
    .innerJoin(journalEntries, eq(journalEntryItems.journalEntryId, journalEntries.id))
    .where(
      and(
        eq(paymentEntryReferences.tenantId, tenantId),
        eq(paymentEntryReferences.referenceType, 'sale'),
        eq(paymentEntryReferences.referenceId, saleId),
        isNotNull(paymentEntryReferences.sourceJeItemId),
        // A journal entry that was cancelled is not a payment of the sale.
        eq(journalEntries.status, 'submitted'),
      ),
    )

  // Station 3.4 (decision D4): the returns that are already posted against
  // the sale. Every one of them has taken a part of the receivable of the
  // sale down: the part that was paid back in money and the part that went
  // to the store credit of the customer are not the receivable, the rest is.
  // A return that was voided took nothing, so it is not read.
  const returnRows = await db
    .select({
      returnId: sales.id,
      returnTotal: sales.total,
      method: refunds.method,
      amount: refunds.amount,
    })
    .from(sales)
    .leftJoin(
      refunds,
      and(eq(refunds.saleId, sales.id), eq(refunds.tenantId, tenantId)),
    )
    .where(and(
      eq(sales.tenantId, tenantId),
      eq(sales.returnAgainst, saleId),
      eq(sales.isReturn, true),
      ne(sales.status, 'void'),
    ))

  const zero = roundMoney('0', currency)
  const absMoney = (value: string) =>
    compareMoney(value, zero, currency) < 0 ? subMoney(zero, value, currency) : roundMoney(value, currency)

  // One entry per return: the amount of the return, the money that was paid
  // back and the part that went to the store credit of the customer.
  const byReturn = new Map<string, { total: string; money: string; credit: string }>()
  for (const row of returnRows) {
    const entry = byReturn.get(row.returnId) ?? {
      total: absMoney(String(row.returnTotal)),
      money: zero,
      credit: zero,
    }
    if (row.method && row.amount) {
      const amount = absMoney(String(row.amount))
      if (isMoneyTenderMethod(row.method)) {
        entry.money = addMoney(entry.money, amount, currency)
      } else if (row.method === 'credit') {
        entry.credit = addMoney(entry.credit, amount, currency)
      }
    }
    byReturn.set(row.returnId, entry)
  }

  // What the returns took down of the receivable: the amount of the return
  // without the money that was paid back and without the part that went to
  // the store credit of the customer.
  const returnReceivableReduced = sumMoney(
    [...byReturn.values()].map((entry) => {
      const reduced = subMoney(
        entry.total,
        addMoney(entry.money, entry.credit, currency),
        currency,
      )
      return compareMoney(reduced, zero, currency) > 0 ? reduced : zero
    }),
    currency,
  )

  // Station 3.4, fix round 7: a payment row carries what the invoice was
  // paid with (applied_amount). A row that was written before the column
  // existed settles the invoice with its whole amount.
  const appliedOf = (payment: { amount: string; appliedAmount?: string | null }) =>
    moneyText(payment.appliedAmount ?? payment.amount, currency)

  const directPaid = sumMoney(
    salePayments.filter((payment: { voidedAt: Date | null }) => !payment.voidedAt).map(appliedOf),
    currency,
  )
  // The payment rows of the sale, the voided ones included: the header of a
  // sale still carries the money of a voided row, and that money is not a
  // payment of the sale any more.
  const grossPaid = sumMoney(
    salePayments.map(appliedOf),
    currency,
  )
  const peAllocated = sumMoney(
    peRefs.map((ref: { allocatedAmount: string }) => ref.allocatedAmount),
    currency,
  )
  const jeAllocated = sumMoney(
    jeRefs.map((ref: { allocatedAmount: string }) => ref.allocatedAmount),
    currency,
  )

  // Station 3.4 (fix round 6) and fix round 7: a sale that was paid
  // before the tenders existed carries no payment row: the money of such a
  // sale is on the header of the sale.
  //
  // The header was read only while the sale carried no payment row at all,
  // so the first collection of such a sale made the header disappear: the
  // money of the header was forgotten and the customer could collect it a
  // second time. The header is read always now, and the part of it that the
  // payment rows, the payment entries and the journal entries already carry
  // is never counted twice.
  //
  // The payment rows are counted gross (the voided ones included): a voided
  // row is money the sale does not have any more, and the header of the sale
  // still carries it, so it must not come back as legacy money.
  let legacyHeaderPaid = zero
  const headerRow = await db.query.sales.findFirst({
    where: eq(sales.id, saleId),
    columns: { paidAmount: true, status: true },
  })
  // A voided sale carries no money: its header is the money it never had.
  if (headerRow && headerRow.status !== 'void' && headerRow.paidAmount) {
    const headerPaid = roundMoney(String(headerRow.paidAmount), currency)
    // Only money that is there can carry the header: the rows of a return
    // are negative, and they never carry anything.
    const alreadyCarried = sumMoney(
      [
        compareMoney(grossPaid, zero, currency) > 0 ? grossPaid : zero,
        compareMoney(peAllocated, zero, currency) > 0 ? peAllocated : zero,
        compareMoney(jeAllocated, zero, currency) > 0 ? jeAllocated : zero,
      ],
      currency,
    )
    const extra = subMoney(headerPaid, alreadyCarried, currency)
    legacyHeaderPaid = compareMoney(extra, zero, currency) > 0 ? extra : zero
  }

  return {
    returnReceivableReduced,
    directPaid,
    peAllocated,
    jeAllocated,
    legacyHeaderPaid,
  }
}

/**
 * What a sale has been paid and what is still due.
 */
export function saleOutstanding(
  total: string,
  allocations: SalePaymentAllocations,
  currency: string,
): SalePaymentTotals {
  const totalPaid = sumMoney(
    [
      allocations.directPaid,
      allocations.peAllocated,
      allocations.jeAllocated,
      // The money of a sale that carries no payment row is on its header
      // (station 3.4, fix round 6): it was paid, so it is part of what was
      // paid for the sale.
      allocations.legacyHeaderPaid,
    ],
    currency,
  )
  // What the customer still owes: the total of the sale without the money
  // that was paid for it and without the receivable that the returns already
  // posted against it took down (station 3.4, decision D4).
  const settled = sumMoney(
    [
      allocations.directPaid,
      allocations.peAllocated,
      allocations.jeAllocated,
      allocations.legacyHeaderPaid,
      allocations.returnReceivableReduced,
    ],
    currency,
  )
  const outstanding =
    compareMoney(total, settled, currency) > 0 ? subMoney(total, settled, currency) : '0'
  return { totalPaid, outstanding }
}
