import { and, eq, isNotNull, isNull, ne, notInArray, or, sql, type Column, type SQL } from 'drizzle-orm'
import {
  journalEntries,
  journalEntryItems,
  paymentEntries,
  paymentEntryReferences,
  payments,
  refunds,
  sales,
  serviceDepositEvents,
} from '@/lib/db/schema'
import { addMoney, compareMoney, roundMoney, subMoney, sumMoney } from '@/lib/money'
import { moneyText } from '@/lib/utils/money-values'
import { isMoneyTenderMethod } from '@/lib/sales/tenders'
import { branchFilter, COMPANY_SCOPE, type BranchScope } from '@/lib/branches/scope'
import {
  LEGACY_HEADER_PRIOR_ROWS_REFERENCE,
  LEGACY_HEADER_REFERENCE,
} from '@/lib/utils/pos-calculations'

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
  appointmentAdvance?: string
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
   * The number of payment rows the sale carries (the voided ones included).
   *
   * A sale with no payment row at all is a sale that was paid before the
   * tenders existed: its money lives on its header only, and the share of
   * the header that no row carries is the legacy money of the sale.
   */
  paymentRowCount: number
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
   * The returns that were already posted against the sales, when the caller
   * read them itself (station 1.9c.ii, review round 2).
   *
   * A return that takes the receivable of a sale down may live in another
   * branch than the sale, so a caller that already read the returns with the
   * branch scope lifted hands them to the reading instead of letting it read
   * them again under the scope of the person. The reading of many sales uses
   * them; the reading of one sale always reads the returns itself.
   */
  returns?: readonly SaleReturnInputRow[] | null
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
 * How the payments of a sale are read (station 1.9c.ii, R-B2).
 *
 * The caller names the mode; there is no default, so no read of the money of a
 * sale is narrowed or widened by accident:
 *
 * - `{ elevated: true }`: the payments of the sale are read from every branch.
 *   The write paths use it: the cap of an overpayment and the status of the
 *   sale are computed on the real money. The caller lifts the branch scope of
 *   its own transaction before the read; the `scope` argument is not used for
 *   the payments in this mode.
 * - `{ elevated: false }`: the payments of the sale are filtered by the scope
 *   of the person. The read paths that answer a scoped person use it.
 */
export type SalePaymentReadMode = { elevated: true } | { elevated: false }

/**
 * The wall clock of a moment, in the way the database holds it.
 *
 * A column of the database holds the wall clock of the moment and not an
 * instant, and a day of a report is a range of wall clocks. The driver hands
 * the column back as the text it holds, and the ORM builds the Date of that
 * text with an offset of zero (`new Date(text + '+0000')`), so the wall
 * clock of a column is the UTC wall clock of the Date it is read as: the
 * local getters of the server would move the moment by the offset of the
 * time zone of the server (fix round 4, P1-B).
 *
 * The text is the one `wallClockColumn` reads in SQL
 * (`YYYY-MM-DD HH24:MI:SS.US`), so the code and the SQL of a report compare
 * the very same text: a payment row and an allocation that were made at the
 * same instant land on the same day of the report.
 */
export function wallClock(value: Date | string): string {
  if (typeof value === 'string') return value.trim()
  const pad = (n: number, width = 2) => String(n).padStart(width, '0')
  return (
    `${value.getUTCFullYear()}-${pad(value.getUTCMonth() + 1)}-${pad(value.getUTCDate())} ` +
    `${pad(value.getUTCHours())}:${pad(value.getUTCMinutes())}:${pad(value.getUTCSeconds())}` +
    `.${pad(value.getUTCMilliseconds(), 3)}000`
  )
}

/**
 * The end of the reading of a day: the start of the next day, exclusive.
 *
 * The end of a day is a border and not a moment: everything that happened
 * before the start of the next day happened on that day. A payment that was
 * taken at 23:59:59.500 belongs to the day, and one that was taken at
 * 00:00:00.000 of the next day does not (fix round 2, R2-05).
 *
 * The border is a wall clock, so the filters of the database and the
 * comparisons of the code read the same day in the same way.
 */
export function startOfNextDay(asOfDate: string): string {
  const start = new Date(`${asOfDate}T00:00:00Z`)
  start.setUTCDate(start.getUTCDate() + 1)
  return wallClock(start)
}

/**
 * Whether a moment of the database is before the border of the day.
 *
 * A moment that is not known counts as before the border: a row without a
 * date belongs to no day of its own, and the reading of the day keeps it.
 */
function beforeBorder(value: Date | string | null | undefined, border: string | null): boolean {
  if (!value) return true
  if (!border) return true
  return wallClock(value) < border
}

/**
 * The wall clock of a column of the database, as the database holds it.
 *
 * The columns hold a wall clock and not an instant, so the reading of a
 * column has to be the wall clock itself and not the wall clock of the
 * server: a JavaScript Date is read in the time zone of the server, and the
 * value it carries then is not the value the column holds (fix round 3,
 * P1-NEW-2).
 *
 * The expression is the one the reports of the codebase already use
 * (`TO_CHAR`), so the SQL that compares the column and the code that
 * compares the text of the column read the same value.
 */
export function wallClockColumn(column: Column): SQL<string> {
  return sql<string>`to_char(${column}, 'YYYY-MM-DD HH24:MI:SS.US')`
}

/**
 * The Date whose UTC wall clock is the wall clock of the database.
 *
 * A row that copies the moment of another row has to carry the very same
 * wall clock: the driver writes the UTC wall clock of the Date it is given,
 * so a Date built from the wall clock of the column is written back as that
 * column, and no time zone of the server can move it (fix round 3,
 * P1-NEW-2).
 */
export function wallClockDate(wallClockText: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?$/.exec(
    wallClockText.trim(),
  )
  if (!match) {
    throw new Error(`Not a wall clock: ${wallClockText}`)
  }
  const milliseconds = match[7] ? Math.round(Number(`0.${match[7]}`) * 1000) : 0
  return new Date(
    Date.UTC(
      Number(match[1]),
      Number(match[2]) - 1,
      Number(match[3]),
      Number(match[4]),
      Number(match[5]),
      Number(match[6]),
      milliseconds,
    ),
  )
}

/**
 * Whether a row was voided on the day of the reading.
 *
 * A row that was voided after the day of the reading was still a payment of
 * the sale on that day.
 */
function voidedOn(voidedAt: Date | string | null | undefined, asOfEnd: string | null): boolean {
  if (!voidedAt) return false
  if (!asOfEnd) return true
  return wallClock(voidedAt) < asOfEnd
}

/**
 * Whether an accounting entry was submitted on the day of the reading.
 *
 * An entry that was cancelled after the day of the reading was still
 * submitted on that day.
 */
function submittedOn(
  status: string,
  cancelledAt: string | null | undefined,
  postingDate: string | null | undefined,
  asOfDate: string | null,
  asOfEnd: string | null,
): boolean {
  // An entry that was posted after the day of the reading was not
  // posted on it.
  if (asOfDate && postingDate && postingDate > asOfDate) return false
  if (status === 'submitted') return true
  if (status === 'cancelled' && asOfEnd && cancelledAt) {
    // The moment of the cancellation is the wall clock of the database, and
    // the border of the day is a wall clock too: they are compared as the
    // texts they are (fix round 3, P1-NEW-2).
    return cancelledAt >= asOfEnd
  }
  return false
}

/**
 * Whether an allocation of an entry was a payment of the sale on the day of
 * the reading.
 *
 * Two moments decide it: the moment the allocation was made (the row of the
 * reference) and the state of the entry on that day.
 *
 * - An allocation that was made after the day of the reading did not settle
 *   the invoice on that day, even when the entry itself was posted before
 *   it: the money of an entry of day 1 that is reconciled with an invoice on
 *   day 5 reached that invoice on day 5 (fix round 2, P1-4).
 * - An entry that was submitted is a payment of the invoice, and an entry
 *   that was cancelled after the day of the reading was still one on that
 *   day.
 */
function allocatedOn(
  ref: SaleAllocationRef,
  asOfDate: string | null,
  asOfEnd: string | null,
): boolean {
  // The moment of the allocation is the wall clock of the database and the
  // border of the day is a wall clock too: they are compared as the texts
  // they are, so the code reads exactly what the SQL of the report reads
  // (fix round 3, P1-NEW-2).
  if (asOfEnd && ref.createdAt !== null && ref.createdAt >= asOfEnd) {
    return false
  }
  return submittedOn(ref.status, ref.cancelledAt, ref.postingDate, asOfDate, asOfEnd)
}

/** One payment row of a sale, as the money of the sale reads it. */
interface SalePaymentRow {
  amount: string
  appliedAmount: string | null
  /**
   * When the receipt was voided, if it was: the wall clock of the database,
   * as the text it is held by (fix round 4, P1-B).
   */
  voidedAt: string | null
  /** The moment the receipt was taken: the wall clock of the database, as text. */
  createdAt: string | null
}

/** One reference of a payment entry or a journal entry against a sale. */
interface SaleAllocationRef {
  allocatedAmount: string
  /** The status of the entry: submitted, cancelled or draft. */
  status: string
  /**
   * When the entry was cancelled, if it was: the wall clock of the
   * database, as the text it is held by (fix round 3, P1-NEW-2).
   */
  cancelledAt: string | null
  /** The day the entry was posted. */
  postingDate: string | null
  /**
   * When the allocation was made: the moment the reference row was written.
   *
   * It is the moment the money of the entry reached the invoice, and not the
   * day the entry was posted: an entry of day 1 that is reconciled with an
   * invoice on day 5 settled that invoice on day 5 (fix round 2, P1-4).
   *
   * The moment is the wall clock of the database, as the text it is held by
   * (fix round 3, P1-NEW-2): the border of the day is a wall clock too, and
   * the SQL of the reports compares the column itself.
   */
  createdAt: string | null
  /** Whether the reference points at a journal entry item. */
  fromJournalEntry: boolean
}

/**
 * One row of a return of a sale, as a caller that read the returns itself
 * hands it to the reading of many sales.
 *
 * A return that carries several refunds is one row per refund, exactly like
 * the rows the reading builds from its own query.
 */
export interface SaleReturnInputRow {
  /** The sale the return was posted against. */
  saleId: string | null
  returnId: string
  returnTotal: string
  method: string | null
  amount: string | null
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
  /**
   * When the sale was voided and when it was made: the wall clock of the
   * database, as the text it is held by (fix round 4, P1-B). A caller that
   * hands a Date is read with the UTC getters of the Date.
   */
  voidedAt: Date | string | null
  createdAt: Date | string | null
}

/**
 * The SQL condition that leaves the system rows of the header out of a read of
 * the payments (station 1.9c.ii, review round 2).
 *
 * It is the SQL twin of `isLegacyHeaderPinRow`: a row is the money of the
 * header when it carries one of the two reserved references AND no receiver,
 * because the write path of the collection writes it with `receivedBy: null`.
 * A receipt of a cashier that happens to carry the same free text has a
 * receiver, so it is never left out.
 */
export function notLegacyHeaderPinRow(): SQL | undefined {
  return or(
    isNull(payments.reference),
    notInArray(payments.reference, [
      LEGACY_HEADER_REFERENCE,
      LEGACY_HEADER_PRIOR_ROWS_REFERENCE,
    ]),
    isNotNull(payments.receivedBy),
  )
}

/**
 * The part of the deposit of an appointment that a return gave back.
 *
 * Station 4.11 (Carbon round 5, finding 1): the share of a return that the
 * deposit of the appointment paid for is written as an 'unapply' event whose
 * operation is the return itself. The share is money of the customer that is
 * owed to them, so it is NOT the receivable of the sale: it is subtracted
 * from what the return took down of the receivable.
 */
interface SaleDepositReturnShare {
  /** The return the share was given back by. */
  returnId: string
  /** The money of the deposit the return gave back. */
  amount: string
}

/** Everything the money of one sale is computed from. */
interface SalePaymentSource {
  header: SaleHeaderRow | null
  payments: SalePaymentRow[]
  peRefs: SaleAllocationRef[]
  jeRefs: SaleAllocationRef[]
  returns: SaleReturnRow[]
  /** The part of the deposit of an appointment every return gave back. */
  depositReturns: SaleDepositReturnShare[]
}

/**
 * The part of the deposit of an appointment that the returns gave back.
 *
 * The events of the deposit are read by the ids of the returns: the share of
 * a return is written as an 'unapply' event whose operation is the return
 * (station 4.11). The scope is the scope of the payments: the advance of the
 * appointment and the share the returns gave back are read the same way, so
 * the money that was counted and the money that is subtracted always belong
 * to the same reading.
 *
 * @param db - The database of the company
 * @param tenantId - The company of the sale
 * @param returnIds - The returns that were posted against the sale
 * @param scope - The scope of the reading
 * @param asOfEnd - The end of the day of the reading, when it is about a day
 */
async function readDepositReturnShares(
  db: DbLike,
  tenantId: string,
  returnIds: readonly string[],
  scope: BranchScope,
  asOfEnd: string | null,
): Promise<SaleDepositReturnShare[]> {
  if (!returnIds.length) return []
  return db
    .select({
      returnId: serviceDepositEvents.operationId,
      amount: serviceDepositEvents.amount,
    })
    .from(serviceDepositEvents)
    .where(and(
      eq(serviceDepositEvents.tenantId, tenantId),
      eq(serviceDepositEvents.kind, 'unapply'),
      // The ids travel as ONE 'uuid[]' parameter and not as one parameter per
      // id: a statement binds at most 65,535 parameters.
      sql`${serviceDepositEvents.operationId} = ANY(${sql.param([...returnIds])}::uuid[])`,
      branchFilter(scope, serviceDepositEvents.branchId),
      asOfEnd
        ? sql`${serviceDepositEvents.occurredAt} < ${asOfEnd}::timestamp AT TIME ZONE 'UTC'`
        : undefined,
    ))
}

/**
 * Station 1.9b, B5: the reader takes the scope of the person and filters the
 * payments by the branch they carry. The payment entries and the journal
 * entries carry no branch at all (they are the accounting of the company), so
 * there is nothing to filter on them.
 *
 * Station 1.9c.ii, R-B2: the mode is named by the caller. The header of the
 * sale (`sales.paidAmount`) is the denormalised sum of every branch, so it is
 * only read when the payments are read from every branch: a narrowed read
 * never takes the money of another branch from the header. The rows that pin
 * the money of the header (station 3.4, fix rounds 2 and 3) are that same
 * money, so a narrowed read leaves them out as well.
 */
export async function readSalePaymentAllocations(
  mode: SalePaymentReadMode,
  scope: BranchScope,
  db: DbLike,
  tenantId: string,
  saleId: string,
  currency: string,
  options?: SalePaymentReadOptions,
): Promise<SalePaymentAllocations> {
  const asOfDate = options?.asOfDate ?? null
  const asOfEnd = asOfDate ? startOfNextDay(asOfDate) : null

  // Station 1.9c.ii (R-B2): the mode decides where the payments are read
  // from. The elevated mode reads them from every branch, whatever scope
  // the caller hands; the in-scope mode filters them by the branch of the
  // person.
  const paymentsScope: BranchScope = mode.elevated ? COMPANY_SCOPE : scope

  const paymentConditions: SQL[] = [
    eq(payments.saleId, saleId),
    eq(payments.tenantId, tenantId),
  ]
  const scopedPayments = branchFilter(paymentsScope, payments.branchId)
  if (scopedPayments) paymentConditions.push(scopedPayments)
  // The money of the header of the sale is the sum of every branch, so an
  // in-scope read never takes it. The write path pins that money as a row of
  // its own in the branch of the invoice (station 3.4, fix rounds 2 and 3):
  // the in-scope read leaves those rows out the way it leaves the header out,
  // so a scoped person reads the money of their own branches only, before and
  // after the first collection of an old sale.
  const notHeaderMoney = notLegacyHeaderPinRow()
  if (!mode.elevated && notHeaderMoney) paymentConditions.push(notHeaderMoney)

  // Every row of the sale is read, of every day: the header of the sale
  // carries the money of all of them, and the part of the header that
  // no row carries is the same on every day.
  //
  // The moments of the rows are read as the wall clock the database holds
  // (fix round 4, P1-B): the code then compares the very same text the SQL
  // of a report compares, and the time zone of the server cannot move a
  // payment row to another day than the allocation that was made with it.
  const salePayments = await db
    .select({
      amount: payments.amount,
      appliedAmount: payments.appliedAmount,
      voidedAt: wallClockColumn(payments.voidedAt),
      createdAt: wallClockColumn(payments.createdAt),
    })
    .from(payments)
    .where(and(...paymentConditions))

  const peRows = await db
    .select({
      allocatedAmount: paymentEntryReferences.allocatedAmount,
      sourceJeItemId: paymentEntryReferences.sourceJeItemId,
      status: paymentEntries.status,
      cancelledAt: wallClockColumn(paymentEntries.cancelledAt),
      postingDate: paymentEntries.postingDate,
      createdAt: wallClockColumn(paymentEntryReferences.createdAt),
    })
    .from(paymentEntryReferences)
    .innerJoin(
      paymentEntries,
      and(
        eq(paymentEntryReferences.paymentEntryId, paymentEntries.id),
        eq(paymentEntries.tenantId, tenantId),
      ),
    )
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
      cancelledAt: wallClockColumn(journalEntries.cancelledAt),
      postingDate: journalEntries.postingDate,
      createdAt: wallClockColumn(paymentEntryReferences.createdAt),
    })
    .from(paymentEntryReferences)
    .innerJoin(
      journalEntryItems,
      and(
        eq(paymentEntryReferences.sourceJeItemId, journalEntryItems.id),
        eq(journalEntryItems.tenantId, tenantId),
      ),
    )
    .innerJoin(
      journalEntries,
      and(
        eq(journalEntryItems.journalEntryId, journalEntries.id),
        eq(journalEntries.tenantId, tenantId),
      ),
    )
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
            // The border of the day goes into the query as a wall clock: the
            // columns hold the wall clock of the moment, and an instant
            // would be sent as the UTC time of the server.
            or(ne(sales.status, 'void'), sql`${sales.voidedAt} >= ${asOfEnd}`),
            sql`${sales.createdAt} < ${asOfEnd}`,
          ]
        : [ne(sales.status, 'void')]),
    ))

  // The header of the sale, with its moments read as the wall clock the
  // database holds (fix round 4, P1-B).
  //
  // Station 1.9c.ii (R-B2): the header is the denormalised sum of every
  // branch, so an in-scope read never takes the money of another branch
  // from it. The header is read in the elevated mode only; the in-scope
  // read carries no header at all, so the one computation below derives
  // nothing from it.
  const [headerRow] = mode.elevated
    ? await db
        .select({
          paidAmount: sales.paidAmount,
          status: sales.status,
          voidedAt: wallClockColumn(sales.voidedAt),
          createdAt: wallClockColumn(sales.createdAt),
        })
        .from(sales)
        // The id of a sale is its primary key: the query answers at most one
        // row.
        .where(eq(sales.id, saleId))
    : []

  const [advance] = await db.select({ amount: sql<string>`coalesce(sum(${serviceDepositEvents.amount}), 0)` })
    .from(serviceDepositEvents).where(and(eq(serviceDepositEvents.tenantId, tenantId),
      eq(serviceDepositEvents.saleId, saleId), eq(serviceDepositEvents.kind, 'apply'),
      branchFilter(paymentsScope, serviceDepositEvents.branchId),
      asOfEnd ? sql`${serviceDepositEvents.occurredAt} < ${asOfEnd}::timestamp AT TIME ZONE 'UTC'` : undefined))
  const appointmentAdvance = moneyText(advance?.amount ?? '0', currency)
  // Station 4.11 (Carbon round 5, finding 1): the part of the deposit that
  // the returns gave back. The share of a return is money of the customer
  // that is owed to them, so it is NOT part of what the return took down of
  // the receivable of the sale: it is subtracted from it. Without it, every
  // fil of the deposit is counted twice: once as the advance of the sale and
  // once as the receivable the returns already took down.
  const depositReturns = await readDepositReturnShares(
    db,
    tenantId,
    returnRows.map((row: SaleReturnRow) => row.returnId),
    paymentsScope,
    asOfEnd,
  )
  const allocation = computeSalePaymentAllocations(
    {
      header: headerRow
        ? {
            paidAmount: headerRow.paidAmount == null ? null : subMoney(headerRow.paidAmount, appointmentAdvance, currency),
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
      peRefs: peRows.map((row: { allocatedAmount: string; sourceJeItemId: string | null; status: string; cancelledAt: string | null; postingDate: string | null; createdAt: string | null }) => ({
        allocatedAmount: String(row.allocatedAmount),
        status: row.status,
        cancelledAt: row.cancelledAt ?? null,
        postingDate: row.postingDate ?? null,
        createdAt: row.createdAt ?? null,
        fromJournalEntry: row.sourceJeItemId !== null,
      })),
      jeRefs: jeRows.map((row: { allocatedAmount: string; status: string; cancelledAt: string | null; postingDate: string | null; createdAt: string | null }) => ({
        allocatedAmount: String(row.allocatedAmount),
        status: row.status,
        cancelledAt: row.cancelledAt ?? null,
        postingDate: row.postingDate ?? null,
        createdAt: row.createdAt ?? null,
        fromJournalEntry: true,
      })),
      returns: returnRows.map((row: SaleReturnRow) => ({
        returnId: String(row.returnId),
        returnTotal: String(row.returnTotal),
        method: row.method ?? null,
        amount: row.amount === null || row.amount === undefined ? null : String(row.amount),
      })),
      depositReturns: depositReturns.map(row => ({
        returnId: String(row.returnId),
        amount: String(row.amount),
      })),
    },
    currency,
    asOfDate,
    asOfEnd,
  )
  return { ...allocation, appointmentAdvance }
}

/**
 * The condition that restricts a query to the sales of a batch read.
 *
 * The ids travel as ONE `uuid[]` parameter (`= ANY($n::uuid[])`) and not as
 * one parameter per id: a statement binds at most 65,535 parameters, so a
 * report that hands every invoice of a large company to the batch reader
 * would make the query fail to bind (station 1.9c.ii, review round 3, P1).
 */
function anySaleId(column: Column, saleIds: readonly string[]): SQL {
  return sql`${column} = ANY(${sql.param([...saleIds])}::uuid[])`
}

/**
 * Reads the money of many sales at once (the aging report).
 *
 * The reading of one sale runs five queries. A report that walks thousands
 * of sales would run five queries per sale, so the money of all the sales of
 * the report is read in five queries and computed in memory instead.
 *
 * Station 1.9c.ii (payments lead): the scope is the scope of the PAYMENTS
 * that are read. A caller that needs the money of the sale itself (the
 * balance that is still due) reads it from every branch: it passes
 * COMPANY_SCOPE and lifts the branch scope of its transaction for the time of
 * the read. The balance counts every row of the sale: the rows that pin the
 * money of the header (LEGACY_HEADER, LEGACY_HEADER_PRIOR_ROWS) and the
 * payments that were taken in another branch as well. It is never worked out
 * from the rows of the branches of the person: a balance that leaves one row
 * out is a balance that is too big, and a cashier that works with it collects
 * the same money twice.
 */
export async function readSalePaymentAllocationsBatch(
  scope: BranchScope,
  db: DbLike,
  tenantId: string,
  saleRows: readonly {
    id: string
    paidAmount?: string | null
    status?: string | null
    /**
     * When the sale was voided and when it was made: the wall clock of the
     * database, as the text `wallClockColumn` reads it. A caller that hands
     * a Date is read with the UTC getters of the Date (fix round 4, P1-B).
     */
    voidedAt?: Date | string | null
    createdAt?: Date | string | null
  }[],
  currency: string,
  options?: SalePaymentReadOptions & { endExclusive?: Date },
): Promise<Map<string, SalePaymentAllocations>> {
  const result = new Map<string, SalePaymentAllocations>()
  if (saleRows.length === 0) return result

  const asOfDate = options?.asOfDate ?? null
  const asOfEnd = options?.endExclusive
    ? wallClock(options.endExclusive)
    : asOfDate ? startOfNextDay(asOfDate) : null

  // The reading answers the sales it was handed and nothing else: every
  // query is restricted to their ids (the rows of another sale were dropped
  // in memory before, the restriction only keeps the queries of a list of a
  // page from walking the whole table). The ids are bound as one `uuid[]`
  // parameter per query, so the number of parameters of a statement never
  // grows with the number of invoices of the report.
  const saleIds = saleRows.map((row) => row.id)

  const paymentConditions: SQL[] = [
    eq(payments.tenantId, tenantId),
    anySaleId(payments.saleId, saleIds),
  ]
  const scopedPayments = branchFilter(scope, payments.branchId)
  if (scopedPayments) paymentConditions.push(scopedPayments)

  // The returns: the caller may hand the rows it read itself (a return may
  // live in another branch than the sale, and the caller read them with the
  // branch scope lifted), otherwise they are read here.
  const returnsRead = options?.returns
    ? Promise.resolve([...options.returns])
    : db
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
          anySaleId(sales.returnAgainst, saleIds),
          ...(asOfEnd
            ? [
                // The border of the day goes into the query as a wall clock:
                // the columns hold the wall clock of the moment, and an
                // instant would be sent as the UTC time of the server.
                or(ne(sales.status, 'void'), sql`${sales.voidedAt} >= ${asOfEnd}`),
                sql`${sales.createdAt} < ${asOfEnd}`,
              ]
            : [ne(sales.status, 'void')]),
        ))

  const [paymentRows, peRows, jeRows, returnRows, advanceRows] = await Promise.all([
    db
      .select({
        saleId: payments.saleId,
        amount: payments.amount,
        appliedAmount: payments.appliedAmount,
        // The moments of the rows, as the wall clock the database holds
        // (fix round 4, P1-B).
        voidedAt: wallClockColumn(payments.voidedAt),
        createdAt: wallClockColumn(payments.createdAt),
      })
      .from(payments)
      .where(and(...paymentConditions)),
    db
      .select({
        saleId: paymentEntryReferences.referenceId,
        allocatedAmount: paymentEntryReferences.allocatedAmount,
        sourceJeItemId: paymentEntryReferences.sourceJeItemId,
        status: paymentEntries.status,
        cancelledAt: wallClockColumn(paymentEntries.cancelledAt),
        postingDate: paymentEntries.postingDate,
        // When the allocation was made: the moment the money of the entry
        // reached the invoice (fix round 2, P1-4). The moment is the wall
        // clock of the database (fix round 3, P1-NEW-2).
        createdAt: wallClockColumn(paymentEntryReferences.createdAt),
      })
      .from(paymentEntryReferences)
      .innerJoin(paymentEntries, and(
        eq(paymentEntryReferences.paymentEntryId, paymentEntries.id),
        eq(paymentEntries.tenantId, tenantId),
      ))
      .where(
        and(
          eq(paymentEntryReferences.tenantId, tenantId),
          eq(paymentEntryReferences.referenceType, 'sale'),
          anySaleId(paymentEntryReferences.referenceId, saleIds),
        ),
      ),
    db
      .select({
        saleId: paymentEntryReferences.referenceId,
        allocatedAmount: paymentEntryReferences.allocatedAmount,
        status: journalEntries.status,
        cancelledAt: wallClockColumn(journalEntries.cancelledAt),
        postingDate: journalEntries.postingDate,
        // When the allocation was made: the moment the money of the entry
        // reached the invoice (fix round 2, P1-4). The moment is the wall
        // clock of the database (fix round 3, P1-NEW-2).
        createdAt: wallClockColumn(paymentEntryReferences.createdAt),
      })
      .from(paymentEntryReferences)
      .innerJoin(journalEntryItems, and(
        eq(paymentEntryReferences.sourceJeItemId, journalEntryItems.id),
        eq(journalEntryItems.tenantId, tenantId),
      ))
      .innerJoin(journalEntries, and(
        eq(journalEntryItems.journalEntryId, journalEntries.id),
        eq(journalEntries.tenantId, tenantId),
      ))
      .where(
        and(
          eq(paymentEntryReferences.tenantId, tenantId),
          eq(paymentEntryReferences.referenceType, 'sale'),
          isNotNull(paymentEntryReferences.sourceJeItemId),
          anySaleId(paymentEntryReferences.referenceId, saleIds),
        ),
      ),
    returnsRead,
    // Station 4.11 (Carbon round 5, finding 1): the money of the deposit of an
    // appointment that funded the sales of the batch. The reading of many
    // sales read the money of the deposit of every one of them, the way the
    // reading of one sale does.
    db
      .select({
        saleId: serviceDepositEvents.saleId,
        amount: serviceDepositEvents.amount,
      })
      .from(serviceDepositEvents)
      .where(and(
        eq(serviceDepositEvents.tenantId, tenantId),
        eq(serviceDepositEvents.kind, 'apply'),
        anySaleId(serviceDepositEvents.saleId, saleIds),
        branchFilter(scope, serviceDepositEvents.branchId),
        asOfEnd
          ? sql`${serviceDepositEvents.occurredAt} < ${asOfEnd}::timestamp AT TIME ZONE 'UTC'`
          : undefined,
      )),
  ])

  // The advance of every sale of the batch: the money of the deposit of an
  // appointment that the sale took. The header of the sale carries it, so it
  // is taken off the header before the header is read: the money of the
  // deposit is counted once, as the advance of the sale.
  const advanceBySale = new Map<string, string>()
  for (const row of advanceRows as { saleId: string | null; amount: string }[]) {
    if (!row.saleId) continue
    advanceBySale.set(
      row.saleId,
      addMoney(advanceBySale.get(row.saleId) ?? roundMoney('0', currency), String(row.amount), currency),
    )
  }

  // Station 4.11 (Carbon round 5, finding 1): the part of the deposit that
  // the returns gave back.
  const depositReturns = await readDepositReturnShares(
    db,
    tenantId,
    returnRows.map((row: { returnId: string }) => row.returnId),
    scope,
    asOfEnd,
  )

  const sources = new Map<string, SalePaymentSource>()
  for (const row of saleRows) {
    const advance = advanceBySale.get(row.id)
    sources.set(row.id, {
      header: {
        paidAmount: advance !== undefined && row.paidAmount != null
          ? subMoney(row.paidAmount, moneyText(advance, currency), currency)
          : (row.paidAmount ?? null),
        status: row.status ?? null,
        voidedAt: row.voidedAt ?? null,
        createdAt: row.createdAt ?? null,
      },
      payments: [],
      peRefs: [],
      jeRefs: [],
      returns: [],
      depositReturns: [],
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
      createdAt: row.createdAt ?? null,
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
      createdAt: row.createdAt ?? null,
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

  // Station 4.11 (Carbon round 5, finding 1): the share of the deposit that
  // every return gave back belongs to the sale the return was posted
  // against: it is subtracted from what that return took down of the
  // receivable of the sale.
  const saleOfReturn = new Map<string, string>()
  for (const row of returnRows) {
    if (!row.saleId) continue
    saleOfReturn.set(String(row.returnId), row.saleId)
  }
  for (const row of depositReturns) {
    const saleId = saleOfReturn.get(String(row.returnId))
    if (!saleId) continue
    const source = sources.get(saleId)
    if (!source) continue
    source.depositReturns.push({ returnId: String(row.returnId), amount: String(row.amount) })
  }

  for (const [saleId, source] of sources) {
    const allocation = computeSalePaymentAllocations(source, currency, asOfDate, asOfEnd)
    const advance = advanceBySale.get(saleId)
    result.set(saleId, advance === undefined
      ? allocation
      : { ...allocation, appointmentAdvance: moneyText(advance, currency) })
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
  asOfEnd: string | null,
): SalePaymentAllocations {
  const zero = roundMoney('0', currency)
  const absMoney = (value: string) =>
    compareMoney(value, zero, currency) < 0 ? subMoney(zero, value, currency) : roundMoney(value, currency)

  // One entry per return: the amount of the return, the money that was paid
  // back, the part that went to the store credit of the customer and the part
  // that the deposit of the appointment gave back.
  //
  // Station 4.11 (Carbon round 5, finding 1): the share of the deposit is
  // money of the customer that is owed to them, so it is not the receivable
  // of the sale: the return took it down of the receivable, and it is
  // subtracted from what the return took down.
  const depositByReturn = new Map<string, string>()
  for (const row of source.depositReturns) {
    depositByReturn.set(
      row.returnId,
      addMoney(depositByReturn.get(row.returnId) ?? zero, row.amount, currency),
    )
  }
  const byReturn = new Map<string, { total: string; money: string; credit: string; deposit: string }>()
  for (const row of source.returns) {
    const entry = byReturn.get(row.returnId) ?? {
      total: absMoney(String(row.returnTotal)),
      money: zero,
      credit: zero,
      deposit: zero,
    }
    if (row.method && row.amount) {
      const amount = absMoney(String(row.amount))
      if (isMoneyTenderMethod(row.method)) {
        entry.money = addMoney(entry.money, amount, currency)
      } else if (row.method === 'credit') {
        entry.credit = addMoney(entry.credit, amount, currency)
      }
    }
    entry.deposit = depositByReturn.get(row.returnId) ?? zero
    byReturn.set(row.returnId, entry)
  }

  // What the returns took down of the receivable: the amount of the return
  // without the money that was paid back, without the part that went to the
  // store credit of the customer and without the part that the deposit of the
  // appointment gave back.
  const returnReceivableReduced = sumMoney(
    [...byReturn.values()].map((entry) => {
      const reduced = subMoney(
        entry.total,
        addMoney(addMoney(entry.money, entry.credit, currency), entry.deposit, currency),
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
    ? source.payments.filter((payment) => beforeBorder(payment.createdAt, asOfEnd))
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
      .filter((ref) => allocatedOn(ref, asOfDate, asOfEnd))
      .map((ref) => ref.allocatedAmount),
    currency,
  )
  const jeAllocated = sumMoney(
    source.jeRefs
      .filter((ref) => allocatedOn(ref, asOfDate, asOfEnd))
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
        wallClock(header.voidedAt) >= asOfEnd)) &&
    (!asOfEnd || beforeBorder(header.createdAt, asOfEnd))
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
    // journal entries, and not twice.
    //
    // Only a payment entry that was SUBMITTED is carried by the header: a
    // draft entry never touched the header of the sale, and a cancelled one
    // took its money off it. A draft entry that allocates 3.000 to a sale
    // whose header carries 4.000 therefore does not shrink the money of the
    // header: the sale still owes what it owes (fix round 2, R2-01).
    const peCarried = sumMoney(
      source.peRefs
        .filter((ref) => !ref.fromJournalEntry && ref.status === 'submitted')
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
    paymentRowCount: source.payments.length,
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
      allocations.appointmentAdvance ?? '0',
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
      allocations.appointmentAdvance ?? '0',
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
