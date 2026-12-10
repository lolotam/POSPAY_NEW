import { and, eq, gt, isNotNull, lte, ne, or, type SQL } from 'drizzle-orm'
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
 * The options of a reading of the money of a sale.
 */
export interface SalePaymentReadOptions {
  /**
   * The day the reading is about.
   *
   * The money that arrived after that day is not money of the sale on that
   * day: a receipt of the next morning, a payment entry that was posted
   * later, a journal entry that was cancelled later. The reading then shows
   * the sale as it was on that day, which is what an aging report needs.
   */
  asOfDate?: string | null
}

/**
 * The end of the day of the report: the money of that day itself still counts.
 */
function endOfDay(asOfDate: string): Date {
  return new Date(`${asOfDate}T23:59:59`)
}

/**
 * Whether a row was voided on the day of the reading.
 *
 * A row that was voided after the day of the reading was still a payment of
 * the sale on that day.
 */
function voidedOn(voidedAt: Date | null | undefined, asOfEnd: Date | null): boolean {
  if (!voidedAt) return false
  if (!asOfEnd) return true
  return voidedAt.getTime() <= asOfEnd.getTime()
}

/**
 * Whether an accounting entry was submitted on the day of the reading.
 *
 * An entry that was cancelled after the day of the reading was still
 * submitted on that day.
 */
function submittedOn(
  status: string,
  cancelledAt: Date | null | undefined,
  postingDate: string | null | undefined,
  asOfDate: string | null,
  asOfEnd: Date | null,
): boolean {
  // An entry that was posted after the day of the reading was not
  // posted on it.
  if (asOfDate && postingDate && postingDate > asOfDate) return false
  if (status === 'submitted') return true
  if (status === 'cancelled' && asOfEnd && cancelledAt) {
    return cancelledAt.getTime() > asOfEnd.getTime()
  }
  return false
}

/** One payment row of a sale, as the money of the sale reads it. */
interface SalePaymentRow {
  amount: string
  appliedAmount: string | null
  voidedAt: Date | null
  /** The moment the receipt was taken. */
  createdAt: Date | null
}

/** One reference of a payment entry or a journal entry against a sale. */
interface SaleAllocationRef {
  allocatedAmount: string
  /** The status of the entry: submitted, cancelled or draft. */
  status: string
  /** When the entry was cancelled, if it was. */
  cancelledAt: Date | null
  /** The day the entry was posted. */
  postingDate: string | null
  /** Whether the reference points at a journal entry item. */
  fromJournalEntry: boolean
}

/** One row of a return of a sale. */
interface SaleReturnRow {
  returnId: string
  returnTotal: string
  method: string | null
  amount: string | null
}

/** The header of a sale: the money it carries. */
interface SaleHeaderRow {
  paidAmount: string | null
  status: string | null
  voidedAt: Date | null
  createdAt: Date | null
}

/** Everything the money of one sale is computed from. */
interface SalePaymentSource {
  header: SaleHeaderRow | null
  payments: SalePaymentRow[]
  peRefs: SaleAllocationRef[]
  jeRefs: SaleAllocationRef[]
  returns: SaleReturnRow[]
}

/**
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
  options?: SalePaymentReadOptions,
): Promise<SalePaymentAllocations> {
  const asOfDate = options?.asOfDate ?? null
  const asOfEnd = asOfDate ? endOfDay(asOfDate) : null

  const paymentConditions: SQL[] = [
    eq(payments.saleId, saleId),
    eq(payments.tenantId, tenantId),
  ]
  const scopedPayments = branchFilter(scope, payments.branchId)
  if (scopedPayments) paymentConditions.push(scopedPayments)

  // Every row of the sale is read, of every day: the header of the sale
  // carries the money of all of them, and the part of the header that
  // no row carries is the same on every day.
  const salePayments = await db.query.payments.findMany({
    where: and(...paymentConditions),
  })

  const peRows = await db
    .select({
      allocatedAmount: paymentEntryReferences.allocatedAmount,
      sourceJeItemId: paymentEntryReferences.sourceJeItemId,
      status: paymentEntries.status,
      cancelledAt: paymentEntries.cancelledAt,
      postingDate: paymentEntries.postingDate,
    })
    .from(paymentEntryReferences)
    .innerJoin(paymentEntries, eq(paymentEntryReferences.paymentEntryId, paymentEntries.id))
    .where(
      and(
        eq(paymentEntryReferences.tenantId, tenantId),
        eq(paymentEntryReferences.referenceType, 'sale'),
        eq(paymentEntryReferences.referenceId, saleId),
      ),
    )

  const jeRows = await db
    .select({
      allocatedAmount: paymentEntryReferences.allocatedAmount,
      status: journalEntries.status,
      cancelledAt: journalEntries.cancelledAt,
      postingDate: journalEntries.postingDate,
    })
    .from(paymentEntryReferences)
    .innerJoin(journalEntryItems, eq(paymentEntryReferences.sourceJeItemId, journalEntryItems.id))
    .innerJoin(journalEntries, eq(journalEntryItems.journalEntryId, journalEntries.id))
    .where(
      and(
        eq(paymentEntryReferences.tenantId, tenantId),
        eq(paymentEntryReferences.referenceType, 'sale'),
        eq(paymentEntryReferences.referenceId, saleId),
        isNotNull(paymentEntryReferences.sourceJeItemId),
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
      ...(asOfEnd
        ? [
            or(ne(sales.status, 'void'), gt(sales.voidedAt, asOfEnd)),
            lte(sales.createdAt, asOfEnd),
          ]
        : [ne(sales.status, 'void')]),
    ))

  const headerRow = await db.query.sales.findFirst({
    where: eq(sales.id, saleId),
    columns: { paidAmount: true, status: true, voidedAt: true, createdAt: true },
  })

  return computeSalePaymentAllocations(
    {
      header: headerRow
        ? {
            paidAmount: headerRow.paidAmount ?? null,
            status: headerRow.status ?? null,
            voidedAt: headerRow.voidedAt ?? null,
            createdAt: headerRow.createdAt ?? null,
          }
        : null,
      payments: salePayments.map((payment: SalePaymentRow) => ({
        amount: String(payment.amount),
        appliedAmount:
          payment.appliedAmount === null || payment.appliedAmount === undefined
            ? null
            : String(payment.appliedAmount),
        voidedAt: payment.voidedAt ?? null,
        createdAt: payment.createdAt ?? null,
      })),
      peRefs: peRows.map((row: { allocatedAmount: string; sourceJeItemId: string | null; status: string; cancelledAt: Date | null; postingDate: string | null }) => ({
        allocatedAmount: String(row.allocatedAmount),
        status: row.status,
        cancelledAt: row.cancelledAt ?? null,
        postingDate: row.postingDate ?? null,
        fromJournalEntry: row.sourceJeItemId !== null,
      })),
      jeRefs: jeRows.map((row: { allocatedAmount: string; status: string; cancelledAt: Date | null; postingDate: string | null }) => ({
        allocatedAmount: String(row.allocatedAmount),
        status: row.status,
        cancelledAt: row.cancelledAt ?? null,
        postingDate: row.postingDate ?? null,
        fromJournalEntry: true,
      })),
      returns: returnRows.map((row: SaleReturnRow) => ({
        returnId: String(row.returnId),
        returnTotal: String(row.returnTotal),
        method: row.method ?? null,
        amount: row.amount === null || row.amount === undefined ? null : String(row.amount),
      })),
    },
    currency,
    asOfDate,
    asOfEnd,
  )
}

/**
 * Reads the money of many sales at once (the aging report).
 *
 * The reading of one sale runs five queries. A report that walks thousands
 * of sales would run five queries per sale, so the money of all the sales of
 * the report is read in five queries and computed in memory instead.
 */
export async function readSalePaymentAllocationsBatch(
  scope: BranchScope,
  db: DbLike,
  tenantId: string,
  saleRows: readonly {
    id: string
    paidAmount?: string | null
    status?: string | null
    voidedAt?: Date | null
    createdAt?: Date | null
  }[],
  currency: string,
  options?: SalePaymentReadOptions,
): Promise<Map<string, SalePaymentAllocations>> {
  const result = new Map<string, SalePaymentAllocations>()
  if (saleRows.length === 0) return result

  const asOfDate = options?.asOfDate ?? null
  const asOfEnd = asOfDate ? endOfDay(asOfDate) : null

  const paymentConditions: SQL[] = [eq(payments.tenantId, tenantId)]
  const scopedPayments = branchFilter(scope, payments.branchId)
  if (scopedPayments) paymentConditions.push(scopedPayments)

  const [paymentRows, peRows, jeRows, returnRows] = await Promise.all([
    db
      .select({
        saleId: payments.saleId,
        amount: payments.amount,
        appliedAmount: payments.appliedAmount,
        voidedAt: payments.voidedAt,
        createdAt: payments.createdAt,
      })
      .from(payments)
      .where(and(...paymentConditions)),
    db
      .select({
        saleId: paymentEntryReferences.referenceId,
        allocatedAmount: paymentEntryReferences.allocatedAmount,
        sourceJeItemId: paymentEntryReferences.sourceJeItemId,
        status: paymentEntries.status,
        cancelledAt: paymentEntries.cancelledAt,
        postingDate: paymentEntries.postingDate,
      })
      .from(paymentEntryReferences)
      .innerJoin(paymentEntries, eq(paymentEntryReferences.paymentEntryId, paymentEntries.id))
      .where(
        and(
          eq(paymentEntryReferences.tenantId, tenantId),
          eq(paymentEntryReferences.referenceType, 'sale'),
        ),
      ),
    db
      .select({
        saleId: paymentEntryReferences.referenceId,
        allocatedAmount: paymentEntryReferences.allocatedAmount,
        status: journalEntries.status,
        cancelledAt: journalEntries.cancelledAt,
        postingDate: journalEntries.postingDate,
      })
      .from(paymentEntryReferences)
      .innerJoin(journalEntryItems, eq(paymentEntryReferences.sourceJeItemId, journalEntryItems.id))
      .innerJoin(journalEntries, eq(journalEntryItems.journalEntryId, journalEntries.id))
      .where(
        and(
          eq(paymentEntryReferences.tenantId, tenantId),
          eq(paymentEntryReferences.referenceType, 'sale'),
          isNotNull(paymentEntryReferences.sourceJeItemId),
        ),
      ),
    db
      .select({
        saleId: sales.returnAgainst,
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
        eq(sales.isReturn, true),
        ...(asOfEnd
          ? [
              or(ne(sales.status, 'void'), gt(sales.voidedAt, asOfEnd)),
              lte(sales.createdAt, asOfEnd),
            ]
          : [ne(sales.status, 'void')]),
      )),
  ])

  const sources = new Map<string, SalePaymentSource>()
  for (const row of saleRows) {
    sources.set(row.id, {
      header: {
        paidAmount: row.paidAmount ?? null,
        status: row.status ?? null,
        voidedAt: row.voidedAt ?? null,
        createdAt: row.createdAt ?? null,
      },
      payments: [],
      peRefs: [],
      jeRefs: [],
      returns: [],
    })
  }
  for (const row of paymentRows) {
    const source = sources.get(row.saleId)
    if (!source) continue
    source.payments.push({
      amount: String(row.amount),
      appliedAmount:
        row.appliedAmount === null || row.appliedAmount === undefined
          ? null
          : String(row.appliedAmount),
      voidedAt: row.voidedAt ?? null,
      createdAt: row.createdAt ?? null,
    })
  }
  for (const row of peRows) {
    const source = sources.get(row.saleId)
    if (!source) continue
    source.peRefs.push({
      allocatedAmount: String(row.allocatedAmount),
      status: row.status,
      cancelledAt: row.cancelledAt ?? null,
      postingDate: row.postingDate ?? null,
      fromJournalEntry: row.sourceJeItemId !== null,
    })
  }
  for (const row of jeRows) {
    const source = sources.get(row.saleId)
    if (!source) continue
    source.jeRefs.push({
      allocatedAmount: String(row.allocatedAmount),
      status: row.status,
      cancelledAt: row.cancelledAt ?? null,
      postingDate: row.postingDate ?? null,
      fromJournalEntry: true,
    })
  }
  for (const row of returnRows) {
    if (!row.saleId) continue
    const source = sources.get(row.saleId)
    if (!source) continue
    source.returns.push({
      returnId: String(row.returnId),
      returnTotal: String(row.returnTotal),
      method: row.method ?? null,
      amount: row.amount === null || row.amount === undefined ? null : String(row.amount),
    })
  }

  for (const [saleId, source] of sources) {
    result.set(saleId, computeSalePaymentAllocations(source, currency, asOfDate, asOfEnd))
  }
  return result
}

/**
 * The money of one sale, computed from the rows that were read.
 *
 * The reading is the same for one sale and for many: the batch reader
 * gathers the same rows and runs this function on them, so a report and the
 * screen of a sale never disagree.
 */
function computeSalePaymentAllocations(
  source: SalePaymentSource,
  currency: string,
  asOfDate: string | null,
  asOfEnd: Date | null,
): SalePaymentAllocations {
  const zero = roundMoney('0', currency)
  const absMoney = (value: string) =>
    compareMoney(value, zero, currency) < 0 ? subMoney(zero, value, currency) : roundMoney(value, currency)

  // One entry per return: the amount of the return, the money that was paid
  // back and the part that went to the store credit of the customer.
  const byReturn = new Map<string, { total: string; money: string; credit: string }>()
  for (const row of source.returns) {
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
  const appliedOf = (payment: { amount: string; appliedAmount: string | null }) =>
    moneyText(payment.appliedAmount ?? payment.amount, currency)

  // The receipts that were taken on the day of the reading.
  const rowsAtDate = asOfEnd
    ? source.payments.filter(
        (payment) =>
          payment.createdAt === null || payment.createdAt.getTime() <= asOfEnd.getTime(),
      )
    : source.payments

  const directPaid = sumMoney(
    rowsAtDate
      .filter((payment) => !voidedOn(payment.voidedAt, asOfEnd))
      .map(appliedOf),
    currency,
  )
  // The payment rows of the sale, of every day and the voided ones
  // included: the header of a sale still carries the money of a voided
  // row, and that money is not a payment of the sale any more.
  const grossPaid = sumMoney(
    source.payments.map(appliedOf),
    currency,
  )
  const peAllocated = sumMoney(
    source.peRefs
      .filter((ref) =>
        submittedOn(ref.status, ref.cancelledAt, ref.postingDate, asOfDate, asOfEnd),
      )
      .map((ref) => ref.allocatedAmount),
    currency,
  )
  const jeAllocated = sumMoney(
    source.jeRefs
      .filter((ref) =>
        submittedOn(ref.status, ref.cancelledAt, ref.postingDate, asOfDate, asOfEnd),
      )
      .map((ref) => ref.allocatedAmount),
    currency,
  )

  // Station 3.4 (fix round 6) and fix round 7: a sale that was paid
  // before the tenders existed carries no payment row: the money of such a
  // sale is on the header of the sale.
  //
  // The header is read always, and the part of it that the payment rows,
  // the payment entries and the journal entries already carry is never
  // counted twice: the customer may not collect the same money a second
  // time, and a journal entry that was cancelled may not bring its money
  // back (a cancelled entry takes no money, but the header of the sale
  // still carries it, so it is carried here and not as a payment).
  let legacyHeaderPaid = zero
  const header = source.header
  const headerExists =
    !!header &&
    // A sale that was voided after the day of the reading was still a
    // sale on that day.
    (header.status !== 'void' ||
      (asOfEnd !== null &&
        header.voidedAt !== null &&
        header.voidedAt.getTime() > asOfEnd.getTime())) &&
    (!asOfEnd ||
      (header.createdAt === null || header.createdAt.getTime() <= asOfEnd.getTime()))
  if (headerExists && header?.paidAmount) {
    const headerPaid = roundMoney(String(header.paidAmount), currency)
    // Only money that is there can carry the header: the rows of a return
    // are negative, and they never carry anything.
    //
    // The money the header already carries: the payment rows (the voided
    // ones included, the header still carries them), the payment entries
    // that were allocated to the sale and the journal entries that were
    // reconciled with it. A reference that points at a journal entry is
    // counted once, with the journal entries, and not twice.
    const positive = (amount: string) =>
      compareMoney(amount, zero, currency) > 0 ? amount : zero
    // The journal entries are counted with every status: a journal entry that
    // was cancelled takes no money, but the header of the sale still carries
    // it, so it is carried here and not as a payment of the sale.
    const jeCarried = sumMoney(
      source.jeRefs.map((ref) => ref.allocatedAmount),
      currency,
    )
    // A reference that points at a journal entry is counted once, with the
    // journal entries, and not twice. A payment entry that was cancelled
    // took its money off the header of the sale, so it is not carried.
    const peCarried = sumMoney(
      source.peRefs
        .filter((ref) => !ref.fromJournalEntry && ref.status !== 'cancelled')
        .map((ref) => ref.allocatedAmount),
      currency,
    )
    const alreadyCarried = sumMoney(
      [positive(grossPaid), positive(peCarried), positive(jeCarried)],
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
