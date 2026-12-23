// The sales by staff report (station 4.3).
//
// The report answers "who sold what". Every line of a sale is split over the
// people who served it, by their share, and the parts are added to the person
// of the line.
//
// The split is the split of the commission engine (allocatePerformerShares in
// src/lib/sales/performers.ts): the parts of a line always add up to the net
// of the line, so the report and the future commission base are the same
// number.
//
// The net of a line is the line without its tax: when the tax of the company
// is inside the price, the tax of the line is taken out of the total of the
// line, exactly like the brief of the station says.
//
// The net is after the discount of the line: the total of a line is already
// the subtotal of the line minus its own discount (the sale writes the
// discount of the line inside its total), so the number of the report is the
// same number the return of the line refunds. The discount of the invoice is
// another thing: it is allocated over the lines in station 4.4.
//
// The tax of a line is read from the line itself: the breakdown of the line
// says which part of the tax was inside the price. A line written before the
// breakdown was stored is read with the tax of its own sale, never with the
// setting of the company: the setting changes over time, so it cannot answer
// for a sale of the past. What is stored with the sale can answer it (see
// saleTaxIsInclusive below).

import { and, eq, gte, inArray, lt, sql, type SQL } from 'drizzle-orm'
import { saleItemPerformers, saleItems, sales, users } from '@/lib/db/schema'
import { fromMinor, toMinor } from '@/lib/money'
import { moneyText } from '@/lib/utils/money-values'
import { allocatePerformerShares, type PerformerShare } from '@/lib/sales/performers'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbInstance = any

/** One row of the report. */
export interface SalesByStaffRow {
  /** The id of the person, or null for the lines that are not assigned. */
  userId: string | null
  /** The name of the person, or null for the lines that are not assigned. */
  staffName: string | null
  /** The lines the person served. */
  lines: number
  /** The quantity of those lines. */
  quantity: number
  /** The sold lines of the person (the return lines are not counted here). */
  soldLines: number
  /** The return lines of the person. */
  returnedLines: number
  /** The quantity the person sold. */
  soldQuantity: number
  /**
   * The quantity the person returned. It keeps the sign of the line: a return
   * line has a negative quantity, like the returns money of the row.
   */
  returnedQuantity: number
  /**
   * The net sales of the person, without the tax.
   *
   * Money is decimal text at the decimals of the currency: the report never
   * hands a float to the screen.
   */
  netSales: string
  /** The returns of the person, without the tax (a negative amount). */
  returns: string
  /** The net after the returns. */
  netAfterReturns: string
}

/** The answer of the report. */
export interface SalesByStaffResult {
  data: SalesByStaffRow[]
  totals: {
    lines: number
    quantity: number
    soldLines: number
    returnedLines: number
    soldQuantity: number
    returnedQuantity: number
    netSales: string
    returns: string
    netAfterReturns: string
  }
}

/** One component of the tax of a line. */
interface LineTaxComponent {
  amount: number | string
  includedInPrice?: boolean
}

/**
 * The tax of a line that was inside its price, in minor units.
 *
 * The line knows its own tax: the components of its breakdown say which part
 * of the tax was already inside the price. The tax of the sale is only the
 * answer for a line that was written before the breakdown was stored, and it
 * never overrides what the line says.
 *
 * @param saleTaxInclusive - Was the tax of the sale inside the price of its
 *   lines? It comes from the amounts stored with the sale.
 */
function inclusiveTaxMinor(
  row: Record<string, unknown>,
  currency: string,
  saleTaxInclusive: boolean,
): bigint {
  const zero = BigInt(0)
  const breakdown = row.taxBreakdown as LineTaxComponent[] | null | undefined

  if (Array.isArray(breakdown) && breakdown.length > 0) {
    let sum = zero
    for (const component of breakdown) {
      if (!component || component.includedInPrice !== true) continue
      const amount = toMinor(moneyText(component.amount, currency), currency)
      sum += amount < zero ? -amount : amount
    }
    return sum
  }

  if (!saleTaxInclusive) return zero
  const tax = toMinor(moneyText((row.taxAmount as string) ?? '0', currency), currency)
  return tax < zero ? -tax : tax
}

/**
 * The net of a line without the tax that was inside its price.
 *
 * The sign of the total decides the sign of the tax: a return stores a
 * negative total and a positive tax, and the tax of a return is taken out of
 * the total of the return (net = total - sign(total) * tax).
 */
function netMinorOf(totalMinor: bigint, taxMinor: bigint): bigint {
  const zero = BigInt(0)
  if (totalMinor > zero) return totalMinor - taxMinor
  if (totalMinor < zero) return totalMinor + taxMinor
  return zero
}

/**
 * Was the tax of a sale inside the price of its lines?
 *
 * The setting of the company (tenants.taxInclusive) changes over time, so it
 * cannot answer for a sale of the past: the net of a line written before a
 * change of the setting has to stay the number it was. What is stored with the
 * sale can answer it:
 *
 *   - the total of the sale is bigger than its subtotal minus its discount:
 *     the tax was added on top of the prices, so the price of a line is
 *     already without its tax (the sale is exclusive);
 *   - the total of the sale is the same as its subtotal minus its discount:
 *     the tax was inside the prices, so the tax of a line has to be taken out
 *     of its total (the sale is inclusive).
 *
 * The amounts are read with their sign and compared by their size: a return
 * stores negative amounts.
 *
 * @param row - The line of the report, with the amounts of its sale
 * @param currency - The currency of the company
 */
function saleTaxIsInclusive(row: Record<string, unknown>, currency: string): boolean {
  const zero = BigInt(0)
  const absolute = (value: bigint) => (value < zero ? -value : value)
  const totalMinor = absolute(toMinor(moneyText(row.saleTotal as string, currency), currency))
  const subtotalMinor = absolute(toMinor(moneyText(row.saleSubtotal as string, currency), currency))
  const discountMinor = absolute(toMinor(moneyText(row.saleDiscount as string, currency), currency))
  // The base of the sale: its subtotal without its discount. A discount that
  // is bigger than the subtotal leaves nothing, and the tax was then added on
  // top of the prices.
  const baseMinor = subtotalMinor > discountMinor ? subtotalMinor - discountMinor : zero
  return totalMinor <= baseMinor
}

export async function getSalesByStaff(
  db: DbInstance,
  tenantId: string,
  filters: {
    fromDate: string
    toDate: string
    branchId?: string | null
    /** The branches the reader may see (station 1.9). */
    scopeFilter?: SQL
  },
  currency: string
): Promise<SalesByStaffResult> {
  // The period of the report is half-open: it starts at the midnight of the
  // first day and ends at the midnight of the day after the last one. A sale
  // of the last second of the last day is inside the period (the old
  // 23:59:59 left it out). The bound keeps the timezone handling of the old
  // one: the midnight of the day is a local midnight.
  const periodEnd = new Date(filters.toDate + 'T00:00:00')
  periodEnd.setDate(periodEnd.getDate() + 1)

  const conditions = [
    eq(saleItems.tenantId, tenantId),
    gte(sales.createdAt, new Date(filters.fromDate)),
    lt(sales.createdAt, periodEnd),
    // A voided sale is not a sale: the report leaves it out, like the other
    // reports of the company.
    sql`${sales.status} != 'void'`,
    // Station 5.2: a dedicated service_charge line is not merchandise.
    sql`(${saleItems.lineKind} IS NULL OR ${saleItems.lineKind} <> 'service_charge')`,
  ]

  if (filters.branchId) {
    conditions.push(eq(sales.branchId, filters.branchId))
  }
  if (filters.scopeFilter) {
    conditions.push(filters.scopeFilter)
  }

  // One row per line and per performer. A line without a performer comes back
  // with a null performer: it is the "not assigned" line.
  const rows = await db
    .select({
      saleItemId: saleItems.id,
      quantity: saleItems.quantity,
      total: saleItems.total,
      taxAmount: saleItems.taxAmount,
      taxBreakdown: saleItems.taxBreakdown,
      // The amounts of the sale the line belongs to: they say whether the tax
      // of the sale was inside the price of its lines.
      saleSubtotal: sales.subtotal,
      saleDiscount: sales.discountAmount,
      saleTotal: sales.total,
      isReturn: sales.isReturn,
      performerUserId: saleItemPerformers.userId,
      performerShareBps: saleItemPerformers.shareBps,
    })
    .from(saleItems)
    .innerJoin(sales, eq(saleItems.saleId, sales.id))
    .leftJoin(
      saleItemPerformers,
      and(
        eq(saleItemPerformers.tenantId, saleItems.tenantId),
        eq(saleItemPerformers.saleItemId, saleItems.id),
      ),
    )
    .where(and(...conditions))

  // The lines, with their performers.
  const lines = new Map<string, {
    quantity: number
    netMinor: bigint
    isReturn: boolean
    performers: PerformerShare[]
  }>()

  for (const row of rows as Array<Record<string, unknown>>) {
    const saleItemId = String(row.saleItemId)
    let line = lines.get(saleItemId)

    if (!line) {
      // The net of the line, without its tax.
      //
      // The tax that is inside the price is the tax of the line itself: the
      // components of its breakdown say which part of the tax was already in
      // the price. A line written before the breakdown was stored is read with
      // the tax of its own sale: the setting of the company is not the answer
      // for a sale of the past. It is never used to override what the line
      // says.
      //
      // The sign follows the total of the line: a return stores a negative
      // total and a positive tax, so the tax of a return is taken out of the
      // total of the return (net = total - sign(total) * tax).
      const totalMinor = toMinor(moneyText(row.total as string, currency), currency)
      const taxMinor = inclusiveTaxMinor(row, currency, saleTaxIsInclusive(row, currency))

      line = {
        quantity: Number(row.quantity),
        netMinor: netMinorOf(totalMinor, taxMinor),
        isReturn: Boolean(row.isReturn),
        performers: [],
      }
      lines.set(saleItemId, line)
    }

    if (row.performerUserId) {
      line.performers.push({
        userId: String(row.performerUserId),
        shareBps: Number(row.performerShareBps),
      })
    }
  }

  // The people of the report, and the lines that are not assigned.
  interface Bucket {
    userId: string | null
    lines: number
    quantity: number
    soldLines: number
    returnedLines: number
    soldQuantity: number
    returnedQuantity: number
    netSalesMinor: bigint
    returnsMinor: bigint
  }

  const buckets = new Map<string, Bucket>()
  const notAssigned: Bucket = {
    userId: null,
    lines: 0,
    quantity: 0,
    soldLines: 0,
    returnedLines: 0,
    soldQuantity: 0,
    returnedQuantity: 0,
    netSalesMinor: BigInt(0),
    returnsMinor: BigInt(0),
  }

  for (const line of lines.values()) {
    if (line.performers.length === 0) {
      // A line without a performer is not assigned: it goes to the row of the
      // report that says so.
      notAssigned.lines += 1
      notAssigned.quantity += line.quantity
      if (line.isReturn) {
        notAssigned.returnsMinor += line.netMinor
        notAssigned.returnedLines += 1
        notAssigned.returnedQuantity += line.quantity
      } else {
        notAssigned.netSalesMinor += line.netMinor
        notAssigned.soldLines += 1
        notAssigned.soldQuantity += line.quantity
      }
      continue
    }

    const parts = allocatePerformerShares(line.netMinor, line.performers)
    for (const part of parts) {
      const key = part.userId
      let bucket = buckets.get(key)
      if (!bucket) {
        bucket = {
          userId: key,
          lines: 0,
          quantity: 0,
          soldLines: 0,
          returnedLines: 0,
          soldQuantity: 0,
          returnedQuantity: 0,
          netSalesMinor: BigInt(0),
          returnsMinor: BigInt(0),
        }
        buckets.set(key, bucket)
      }
      bucket.lines += 1
      bucket.quantity += line.quantity
      if (line.isReturn) {
        bucket.returnsMinor += part.amountMinor
        bucket.returnedLines += 1
        bucket.returnedQuantity += line.quantity
      } else {
        bucket.netSalesMinor += part.amountMinor
        bucket.soldLines += 1
        bucket.soldQuantity += line.quantity
      }
    }
  }

  // The names of the people (the name comes from the join to the user, so a
  // renamed person shows the new name).
  const performerIds = Array.from(buckets.keys())
  const nameRows = performerIds.length > 0
    ? await db
        .select({ id: users.id, fullName: users.fullName })
        .from(users)
        .where(and(
          eq(users.tenantId, tenantId),
          inArray(users.id, performerIds),
        ))
    : []
  const names = new Map<string, string>(
    nameRows.map((row: { id: string; fullName: string }) => [row.id, row.fullName]),
  )

  const toRow = (bucket: Bucket): SalesByStaffRow => {
    const netSalesMinor = bucket.netSalesMinor
    const returnsMinor = bucket.returnsMinor
    return {
      userId: bucket.userId,
      staffName: bucket.userId ? (names.get(bucket.userId) ?? null) : null,
      lines: bucket.lines,
      // A quantity, not money: it keeps its own scale.
      quantity: Math.round(bucket.quantity * 1000) / 1000,
      // The sold lines and the return lines are counted apart, so a reader
      // sees what was sold and what came back without reading the sign.
      soldLines: bucket.soldLines,
      returnedLines: bucket.returnedLines,
      soldQuantity: Math.round(bucket.soldQuantity * 1000) / 1000,
      // The returned quantity keeps the sign of the line: it is negative.
      returnedQuantity: Math.round(bucket.returnedQuantity * 1000) / 1000,
      // Money: decimal text at the decimals of the currency.
      netSales: fromMinor(netSalesMinor, currency),
      returns: fromMinor(returnsMinor, currency),
      netAfterReturns: fromMinor(netSalesMinor + returnsMinor, currency),
    }
  }

  // The rows come sorted by the net money, from the biggest to the
  // smallest. The order is taken in minor units, so no float decides it.
  const data = Array.from(buckets.values())
    .sort((a, b) => {
      const netA = a.netSalesMinor + a.returnsMinor
      const netB = b.netSalesMinor + b.returnsMinor
      if (netA > netB) return -1
      if (netA < netB) return 1
      return 0
    })
    .map(toRow)

  if (notAssigned.lines > 0) {
    data.push(toRow(notAssigned))
  }

  // The totals of the report. The money is added in minor units, so the
  // total is the same number as the sum of the lines. The lines and the
  // quantity are counted once per line: a line shared by two people is one
  // line, not two.
  let totalNetSalesMinor = BigInt(0)
  let totalReturnsMinor = BigInt(0)
  for (const bucket of buckets.values()) {
    totalNetSalesMinor += bucket.netSalesMinor
    totalReturnsMinor += bucket.returnsMinor
  }
  totalNetSalesMinor += notAssigned.netSalesMinor
  totalReturnsMinor += notAssigned.returnsMinor

  let totalQuantity = 0
  let totalSoldLines = 0
  let totalReturnedLines = 0
  let totalSoldQuantity = 0
  let totalReturnedQuantity = 0
  for (const line of lines.values()) {
    totalQuantity += line.quantity
    if (line.isReturn) {
      totalReturnedLines += 1
      totalReturnedQuantity += line.quantity
    } else {
      totalSoldLines += 1
      totalSoldQuantity += line.quantity
    }
  }

  const totals = {
    lines: lines.size,
    quantity: Math.round(totalQuantity * 1000) / 1000,
    // The sold lines and the return lines are counted once per line, like
    // the lines of the totals.
    soldLines: totalSoldLines,
    returnedLines: totalReturnedLines,
    soldQuantity: Math.round(totalSoldQuantity * 1000) / 1000,
    returnedQuantity: Math.round(totalReturnedQuantity * 1000) / 1000,
    netSales: fromMinor(totalNetSalesMinor, currency),
    returns: fromMinor(totalReturnsMinor, currency),
    netAfterReturns: fromMinor(totalNetSalesMinor + totalReturnsMinor, currency),
  }

  return { data, totals }
}
