/**
 * The money of the tenders of the sales of a period (station 3.4).
 *
 * A sale that is paid with several tenders has one payment row per tender, and
 * the reports show every tender under its own method. The cash of a sale that
 * gave change is counted without its change: the rule is the one of the shift
 * engine, the tenders of the sale hold the change over the total of the sale
 * and the change comes out of the cash.
 *
 * Every amount is an exact decimal text at the decimals of the currency of the
 * company, and every operation is one of the operations of `@/lib/money`.
 */

import { and, eq, gte, inArray, lte, sql } from 'drizzle-orm'
import { customerCreditTransactions, payments, sales } from '@/lib/db/schema'
import { branchFilter, type BranchScope } from '@/lib/branches/scope'
import { addMoney, compareMoney, roundMoney, subMoney } from '@/lib/money'
import { moneyText } from '@/lib/utils/money-values'
import { zonedDayBounds } from '@/lib/time/zoned-day-bounds'
import { isValidTimeZone } from '@/lib/branches/timezone'
import {
  notLayawaySummaryRow,
  oneSummaryRowPerSale,
  readLayawaySummaryRows,
  readLayawaySummaryTenders,
} from '@/lib/layaways/summary-payment'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbInstance = any

/** The filters of a report of the tenders of a period. */
export interface TenderAmountFilters {
  /** The first day of the period, or undefined for every day. */
  fromDate?: string
  /** The last day of the period, or undefined for every day. */
  toDate?: string
  /** The branch the tenders are filtered on, or null for every branch. */
  branchId?: string | null
  /**
   * The zone the days are read in. Absent: the days of the server, as before.
   * The sales summary passes the zone of the tenant so its tenders and its
   * totals are cut at the same instants.
   */
  timeZone?: string
}

/** The instants a period covers, and the SQL that names the day of a sale in it. */
function periodOf(filters: TenderAmountFilters) {
  const zone = filters.timeZone && isValidTimeZone(filters.timeZone) ? filters.timeZone : null
  const zoned = zone && filters.fromDate && filters.toDate ? zonedDayBounds(filters.fromDate, filters.toDate, zone) : null
  const from = zoned ? zoned.start : filters.fromDate ? new Date(filters.fromDate) : null
  const to = zoned ? zoned.end : filters.toDate ? new Date(filters.toDate + 'T23:59:59') : null
  // The zone is a checked IANA name written into the statement, so the select
  // list and GROUP BY carry the same text.
  const day = zone
    ? sql`TO_CHAR((${sales.createdAt} AT TIME ZONE 'UTC') AT TIME ZONE ${sql.raw(`'${zone.replace(/'/g, "''")}'`)}, 'YYYY-MM-DD')`
    : sql`TO_CHAR(${sales.createdAt}, 'YYYY-MM-DD')`
  return { from, to, day }
}

/** The money of the tenders of a day, per method. */
export interface TenderAmountsByMethod {
  date: string
  method: string
  /** The amount of the tenders of the method, without the change of the cash. */
  amount: string
  /** The number of sales that carry a tender of that method. */
  orderCount: number
}

/**
 * The change that the sales of a period gave back, per day.
 *
 * Only the sales whose tenders hold more than their total are looked at: the
 * others cannot have a change.
 */
export async function getChangeByDay(
  db: DbInstance,
  tenantId: string,
  filters: TenderAmountFilters,
  currency: string,
  scope?: BranchScope,
): Promise<Map<string, string>> {
  const period = periodOf(filters)
  const salesFilter = and(
    eq(sales.tenantId, tenantId),
    period.from ? gte(sales.createdAt, period.from) : undefined,
    period.to ? lte(sales.createdAt, period.to) : undefined,
    sql`${sales.status} != 'void'`,
    eq(sales.isReturn, false),
  )

  // The sales whose tenders hold more than their total: the only ones that can
  // have given change.
  const candidates = await db.select({
    saleId: sales.id,
    date: period.day.mapWith(String),
    total: sql<string>`CAST(${sales.total} AS numeric)`,
    paid: sql<string>`COALESCE(SUM(CAST(${payments.amount} AS numeric)), 0)`,
  })
    .from(sales)
    .innerJoin(
      payments,
      and(eq(payments.saleId, sales.id), eq(payments.tenantId, tenantId), sql`${payments.voidedAt} IS NULL`),
    )
    .where(and(
      salesFilter,
      // A summary of a layaway is not a tender: the receipts of the layaway
      // are the money that came in (R06, R08).
      notLayawaySummaryRow(),
      scope && branchFilter(scope, payments.branchId),
      filters.branchId ? eq(payments.branchId, filters.branchId) : undefined,
    ))
    .groupBy(sales.id, period.day, sales.total)
    .having(sql`COALESCE(SUM(CAST(${payments.amount} AS numeric)), 0) > CAST(${sales.total} AS numeric)`)

  const changeByDay = new Map<string, string>()
  if (candidates.length === 0) return changeByDay

  // The overpayment that was credited to the credit of a customer is not money
  // of the drawer: it is taken off the change of the sale.
  const creditedRows = await db.select({
    referenceId: customerCreditTransactions.referenceId,
    amount: sql<string>`COALESCE(SUM(CAST(${customerCreditTransactions.amount} AS numeric)), 0)`,
  })
    .from(customerCreditTransactions)
    .where(and(
      eq(customerCreditTransactions.tenantId, tenantId),
      eq(customerCreditTransactions.type, 'overpayment'),
      eq(customerCreditTransactions.referenceType, 'sale'),
      inArray(
        customerCreditTransactions.referenceId,
        candidates.map((candidate: { saleId: string }) => candidate.saleId),
      ),
    ))
    .groupBy(customerCreditTransactions.referenceId)

  const credited = new Map<string, string>()
  for (const row of creditedRows) {
    if (!row.referenceId) continue
    credited.set(row.referenceId, moneyText(row.amount, currency))
  }

  for (const candidate of candidates) {
    const rawChange = subMoney(
      subMoney(
        moneyText(candidate.paid, currency),
        moneyText(candidate.total, currency),
        currency,
      ),
      credited.get(candidate.saleId) ?? roundMoney('0', currency),
      currency,
    )
    if (compareMoney(rawChange, '0', currency) <= 0) continue

    changeByDay.set(
      candidate.date,
      addMoney(
        changeByDay.get(candidate.date) ?? roundMoney('0', currency),
        rawChange,
        currency,
      ),
    )
  }

  return changeByDay
}

/**
 * The money of the tenders of the sales of a period, per day and per method.
 *
 * The cash of a day is counted without the change the sales of that day gave
 * back: the rule of the shift engine.
 */
export async function getTenderAmountsByMethod(
  db: DbInstance,
  tenantId: string,
  filters: TenderAmountFilters,
  currency: string,
): Promise<TenderAmountsByMethod[]> {
  const period = periodOf(filters)
  const rows = await db.select({
    date: period.day.mapWith(String),
    method: payments.method,
    amount: sql<string>`COALESCE(SUM(CAST(${payments.amount} AS numeric)), 0)`,
    orderCount: sql<number>`COUNT(DISTINCT ${payments.saleId})::int`,
  })
    .from(payments)
    .innerJoin(sales, and(eq(payments.saleId, sales.id), eq(sales.tenantId, tenantId)))
    .where(and(
      eq(payments.tenantId, tenantId),
      period.from ? gte(sales.createdAt, period.from) : undefined,
      period.to ? lte(sales.createdAt, period.to) : undefined,
      sql`${sales.status} != 'void'`,
      sql`${payments.voidedAt} IS NULL`,
      eq(sales.isReturn, false),
      // A summary of a layaway is not a tender: the money of the layaway came
      // in through its receipts, and the summary stands for them (R06, R08).
      notLayawaySummaryRow(),
      // The branch the payment was taken at, which is the stamp of the
      // payment itself (station 1.8).
      filters.branchId ? eq(payments.branchId, filters.branchId) : undefined,
    ))
    .groupBy(period.day, payments.method)

  // The summaries of the layaways of the period. A summary is not a tender,
  // so the report shows the receipts it stands for instead: the money of a
  // layaway is counted once, by the receipt that brought it in, and the day
  // and the branch of the sale are kept (R08).
  const summaryRows = await readLayawaySummaryRows(
    db,
    tenantId,
    {
      branchId: filters.branchId,
      period,
    },
    [sql`${sales.status} != 'void'`, eq(sales.isReturn, false)],
  )
  const summaryTenders = await readLayawaySummaryTenders(db, tenantId, summaryRows, currency)

  interface MergedTender {
    date: string
    method: string
    amount: string
    orderCount: number
    summarySales: Set<string>
  }
  const merged = new Map<string, MergedTender>()
  const keyOf = (date: string, method: string) => `${date}|${method}`

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const row of rows as any[]) {
    merged.set(keyOf(row.date, row.method), {
      date: row.date,
      method: row.method,
      amount: moneyText(row.amount, currency),
      orderCount: Number(row.orderCount ?? 0),
      summarySales: new Set<string>(),
    })
  }

  // The money of an invoice is added once: two rows of the same invoice
  // stand for the same money (fix round 3, P2-1).
  for (const summaryRow of oneSummaryRowPerSale(summaryRows)) {
    const tenders = summaryTenders.get(summaryRow.saleId)
    if (!tenders) continue
    for (const tender of tenders) {
      const key = keyOf(summaryRow.date, tender.method)
      const entry = merged.get(key) ?? {
        date: summaryRow.date,
        method: tender.method,
        amount: moneyText('0', currency),
        orderCount: 0,
        summarySales: new Set<string>(),
      }
      entry.amount = addMoney(entry.amount, tender.amount, currency)
      entry.summarySales.add(summaryRow.saleId)
      merged.set(key, entry)
    }
  }

  const changeByDay = await getChangeByDay(db, tenantId, filters, currency)

  return [...merged.values()].map((row) => {
    const change = row.method === 'cash' ? (changeByDay.get(row.date) ?? roundMoney('0', currency)) : roundMoney('0', currency)
    const net = subMoney(row.amount, change, currency)

    return {
      date: row.date,
      method: row.method,
      amount: compareMoney(net, '0', currency) < 0 ? roundMoney('0', currency) : net,
      orderCount: row.orderCount + row.summarySales.size,
    }
  })
}
