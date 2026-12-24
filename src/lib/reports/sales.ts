// Sales report calculation logic
// All reports query from sales, sale_items, payments tables

import { eq, and, sql, gte, lte } from 'drizzle-orm'
import { zonedDayBounds } from '@/lib/time/zoned-day-bounds'
import { isValidTimeZone } from '@/lib/branches/timezone'
import { FALLBACK_TIME_ZONE } from '@/i18n/formatting'
import {readSalePaymentAllocationsBatch,saleOutstanding} from '@/lib/sales/outstanding'
import { restaurantBillParts as parts, restaurantBillPartLines, sales, saleItems, payments, refunds, items, glEntries, chartOfAccounts, paymentEntries, paymentEntryReferences } from '@/lib/db/schema'
import { branchFilter, type BranchScope } from '@/lib/branches/scope'
import { addMoney, compareMoney, mulDivMoney, roundMoney, subMoney, sumMoney } from '@/lib/money'
import { moneyNumber, moneyText, toAmountText } from '@/lib/utils/money-values'
import { getChangeByDay, getTenderAmountsByMethod, type TenderAmountsByMethod } from '@/lib/reports/tender-amounts'
import {
  notLayawaySummaryRow,
  oneSummaryRowPerSale,
  readLayawaySummaryRows,
  readLayawaySummaryTenders,
} from '@/lib/layaways/summary-payment'
import { utcTimestampToIso } from '@/lib/db/utc-timestamp'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbInstance = any

/**
 * The group of the report that carries the money that was not collected: the
 * part of the sales that is on the account of the customer and the part of
 * the returns that took the receivable down (station 3.4, decision D4).
 */
export const ON_ACCOUNT_GROUP = 'on_account'

/**
 * The money of the sales that was not collected, and the part of the returns
 * that took the receivable down (station 3.4, decision D4).
 *
 * A sale that carries a tender that puts it on the account of the customer
 * has no payment row for that part: the money was never handed over. The
 * report shows it in a row of its own, so the rows of the report add up to
 * the totals of the summary.
 *
 * A return that reduces what the customer still owes does not pay money back
 * and does not go to the store credit of the customer: it is the receivable
 * of the sale that goes down. It belongs to the same row.
 */
async function getUncollectedAmounts(
  db: DbInstance,
  tenantId: string,
  // The instants of the tenant's days, the bounds of every other row of the
  // summary (a server-time window left this row out of step with the totals).
  bounds: { start: Date; end: Date },
  currency: string,
  scope: BranchScope,
): Promise<{ salesAmount: string; returnsAmount: string; orderCount: number }> {
  const zero = roundMoney('0', currency)

  // The sales of the period and the part of every one of them that was not
  // collected.
  const saleRows = await db
    .select({
      amount: sql<string>`COALESCE(SUM(GREATEST(CAST(${sales.total} AS numeric) - CAST(${sales.paidAmount} AS numeric), 0)), 0)`,
      orderCount: sql<number>`CAST(COUNT(*) FILTER (WHERE CAST(${sales.total} AS numeric) > CAST(${sales.paidAmount} AS numeric)) AS int)`,
    })
    .from(sales)
    .where(and(
      eq(sales.tenantId, tenantId),
      gte(sales.createdAt, bounds.start),
      lte(sales.createdAt, bounds.end),
      sql`${sales.status} != 'void'`,
      eq(sales.isReturn, false),
      // The branch of the sale itself narrows the rows (station 1.9b, B2).
      branchFilter(scope, sales.branchId),
    ))

  // The returns of the period: the part of every one of them that reduced the
  // receivable of the sale it was posted against.
  const returnRows = await db
    .select({
      total: sql<string>`CAST(${sales.total} AS numeric)`,
      money: sql<string>`COALESCE(SUM(CASE WHEN ${refunds.method} <> 'credit' THEN CAST(${refunds.amount} AS numeric) ELSE 0 END), 0)`,
      credit: sql<string>`COALESCE(SUM(CASE WHEN ${refunds.method} = 'credit' THEN CAST(${refunds.amount} AS numeric) ELSE 0 END), 0)`,
    })
    .from(sales)
    .leftJoin(
      refunds,
      and(eq(refunds.saleId, sales.id), eq(refunds.tenantId, tenantId)),
    )
    .where(and(
      eq(sales.tenantId, tenantId),
      gte(sales.createdAt, bounds.start),
      lte(sales.createdAt, bounds.end),
      sql`${sales.status} != 'void'`,
      eq(sales.isReturn, true),
      // The branch of the sale itself narrows the rows (station 1.9b, B2).
      branchFilter(scope, sales.branchId),
    ))
    .groupBy(sales.id, sales.total)

  let returnsAmount = zero
  for (const row of returnRows) {
    const reduced = subMoney(
      subMoney(
        moneyText(row.total, currency),
        moneyText(row.money, currency),
        currency,
      ),
      moneyText(row.credit, currency),
      currency,
    )
    if (compareMoney(reduced, zero, currency) > 0) {
      returnsAmount = addMoney(returnsAmount, reduced, currency)
    }
  }

  return {
    salesAmount: moneyText(saleRows[0]?.amount ?? 0, currency),
    returnsAmount,
    orderCount: saleRows[0]?.orderCount ?? 0,
  }
}

/**
 * The money of the tenders of a period, per method, for the branches of the
 * scope of the person (station 1.9b and station 3.4).
 *
 * The helper of the tenders reads one branch at a time, so a scoped person
 * gets the tenders of every branch of their scope: the money of the branches
 * is added together and the change of every branch is taken off the cash of
 * that branch. A company-wide person gets the tenders of every branch at
 * once, as before.
 */
async function tenderAmountsByMethodForScope(
  db: DbInstance,
  tenantId: string,
  filters: { fromDate: string; toDate: string; timeZone?: string },
  currency: string,
  scope: BranchScope,
): Promise<TenderAmountsByMethod[]> {
  if (scope.mode === 'company') {
    return getTenderAmountsByMethod(db, tenantId, filters, currency)
  }

  const byDayAndMethod = new Map<string, TenderAmountsByMethod>()
  for (const branchId of scope.branchIds) {
    const rows = await getTenderAmountsByMethod(db, tenantId, { ...filters, branchId }, currency)
    for (const row of rows) {
      const key = `${row.date}|${row.method}`
      const current = byDayAndMethod.get(key)
      byDayAndMethod.set(key, current ? {
        ...current,
        amount: addMoney(current.amount, row.amount, currency),
        orderCount: current.orderCount + row.orderCount,
      } : row)
    }
  }
  return [...byDayAndMethod.values()]
}

// Aggregate once per invoice, before tender or item joins. Return fees store magnitudes.
const netDeliveryFees = () => sql<string>`coalesce(sum(case when ${sales.isReturn}
  then -${sales.deliveryFeeCharged} else ${sales.deliveryFeeCharged} end), 0)`

export async function getSalesSummary(
  db: DbInstance,
  tenantId: string,
  filters: {
    fromDate: string
    toDate: string
    groupBy?: 'day' | 'week' | 'month' | 'customer' | 'salesperson' | 'payment_method'
    /** The zone the days of the report are read in (the tenant zone). */
    timeZone?: string
  },
  currency: string,
  scope: BranchScope
) {
  const { fromDate, toDate, groupBy = 'day' } = filters
  // The days of the report start and end where the business is, not where
  // the server runs. created_at holds UTC, so a day is read in the zone.
  const requestedZone = filters.timeZone ?? FALLBACK_TIME_ZONE
  const timeZone = isValidTimeZone(requestedZone) ? requestedZone : FALLBACK_TIME_ZONE
  const { start: rangeStart, end: rangeEnd } = zonedDayBounds(fromDate, toDate, timeZone)
  // The zone is written into the statement, not bound: a bound value in the
  // select list and in GROUP BY are two different parameters to Postgres. It
  // is checked as an IANA name first, so nothing else can reach the text.
  const zoneLiteral = sql.raw(`'${timeZone.replace(/'/g, "''")}'`)
  const localCreatedAt = sql`((${sales.createdAt} AT TIME ZONE 'UTC') AT TIME ZONE ${zoneLiteral})`

  // The branch of the sale itself, not the branch of the stock location of
  // today: a sale keeps the branch it was made at (station 1.8). The scope
  // of the person narrows that branch (station 1.9b, B2): the filter is
  // empty for a company-wide person, so their answer stays the same.
  const branchCondition = branchFilter(scope, sales.branchId)

  // Totals
  const [totals] = await db.select({
    deliveryFees: netDeliveryFees(),
    splitIssued:sql<string>`coalesce(sum(${sales.total}) filter(where not ${sales.isReturn} and ${sales.restaurantBillPartId} is not null),0)`,
    splitReturned:sql<string>`coalesce(sum(${sales.total}) filter(where ${sales.isReturn} and ${sales.restaurantBillPartId} is not null),0)`,
    splitAllocated:sql<string>`coalesce(sum(${sales.restaurantAllocatedTotal}) filter(where not ${sales.isReturn}),0)`,
    splitAddedTips:sql<string>`coalesce(sum(${sales.restaurantAddedTip}) filter(where not ${sales.isReturn}),0)`,
    splitLoyalty:sql<string>`coalesce(sum(${sales.restaurantLoyaltyReduction}) filter(where not ${sales.isReturn}),0)`,
    totalSales: sql<string>`COALESCE(SUM(CASE WHEN ${sales.isReturn} = false THEN CAST(${sales.total} AS numeric) ELSE 0 END), 0)`,
    totalReturns: sql<string>`COALESCE(SUM(CASE WHEN ${sales.isReturn} = true THEN CAST(${sales.total} AS numeric) ELSE 0 END), 0)`,
    orderCount: sql<number>`COUNT(CASE WHEN ${sales.isReturn} = false THEN 1 END)::int`,
    returnCount: sql<number>`COUNT(CASE WHEN ${sales.isReturn} = true THEN 1 END)::int`,
    serviceGross: sql<string>`COALESCE(SUM(CASE WHEN ${sales.isReturn} = false THEN CAST(${sales.serviceAmount} AS numeric) ELSE 0 END), 0)`,
    serviceReversed: sql<string>`COALESCE(SUM(CASE WHEN ${sales.isReturn} = true THEN CAST(${sales.serviceAmount} AS numeric) ELSE 0 END), 0)`,
  })
    .from(sales)
    .where(and(
      eq(sales.tenantId, tenantId),
      gte(sales.createdAt, rangeStart),
      lte(sales.createdAt, rangeEnd),
      sql`${sales.status} != 'void'`,
      branchCondition,
    ))

  // Keep one row per invoice, then read settlements in a separate batch.
  const invoices:{id:string;total:string;paidAmount:string;status:string;createdAt:Date}[]=await db.select({
    id:sales.id,total:sales.total,paidAmount:sales.paidAmount,status:sales.status,createdAt:sales.createdAt,
  }).from(sales).where(and(eq(sales.tenantId,tenantId),branchCondition,eq(sales.isReturn,false),
    sql`${sales.restaurantBillPartId} is not null and ${sales.status}<>'void'`,
    gte(sales.createdAt,rangeStart),lte(sales.createdAt,rangeEnd)))
  const settled=await readSalePaymentAllocationsBatch(scope,db,tenantId,invoices,currency,{asOfDate:toDate})
  const splitReceivable=sumMoney(invoices.map(row=>saleOutstanding(row.total,settled.get(row.id)!,currency).outstanding),currency)
  const [open]=await db.select({amount:sql<string>`coalesce(sum(${parts.total}),0)`,count:sql<number>`count(*)::int`})
    .from(parts).leftJoin(sales,and(eq(sales.tenantId,tenantId),eq(sales.branchId,parts.branchId),
      eq(sales.restaurantBillPartId,parts.id),eq(sales.isReturn,false),lte(sales.createdAt,rangeEnd)))
    .where(and(eq(parts.tenantId,tenantId),branchFilter(scope,parts.branchId),gte(parts.createdAt,rangeStart),
      lte(parts.createdAt,rangeEnd),sql`${sales.id} is null`))
  const [refunded]=await db.select({amount:sql<string>`coalesce(sum(${refunds.amount}),0)`,count:sql<number>`count(*)::int`})
    .from(refunds).innerJoin(sales,and(eq(sales.tenantId,tenantId),eq(sales.id,refunds.saleId),branchCondition,
      eq(sales.isReturn,true),sql`${sales.restaurantBillPartId} is not null and ${sales.status}<>'void'`))
    .where(and(eq(refunds.tenantId,tenantId),branchFilter(scope,refunds.branchId),
      gte(refunds.createdAt,rangeStart),lte(refunds.createdAt,rangeEnd)))
  const splitBalances={splitReceivable,splitUnissued:open.amount,splitUnissuedCount:open.count,
    deliveryFees: moneyText(totals.deliveryFees, currency),
    splitRefunded:refunded.amount,splitRefundCount:refunded.count}

  // Money: the net sales and the average order value are rounded at the tenant's
  // currency decimals.
  const totalSales = moneyNumber(totals.totalSales, currency)
  const totalReturns = moneyNumber(totals.totalReturns, currency)
  const netSales = moneyNumber(subMoney(totals.totalSales, totals.totalReturns, currency), currency)
  // Station 5.2: service is read once per invoice from its stored header, never
  // joined to tenders or items. A linked return reverses service on its own date.
  const serviceGross = moneyNumber(totals.serviceGross, currency)
  const serviceReversed = moneyNumber(totals.serviceReversed, currency)
  const serviceNet = moneyNumber(subMoney(totals.serviceGross, totals.serviceReversed, currency), currency)
  const avgOrderValue = totals.orderCount > 0
    ? moneyNumber(mulDivMoney(netSales, 1, totals.orderCount, currency), currency)
    : 0

  // Station 3.4: the group of a sale that is paid with several tenders is the
  // method of its payment rows, not the method on the header of the sale: the
  // other tenders of the sale would be left out. The header carries the
  // method of its largest tender only.
  if (groupBy === 'payment_method') {
    const tenderAmounts = await tenderAmountsByMethodForScope(
      db,
      tenantId,
      { fromDate, toDate, timeZone },
      currency,
      scope,
    )

    const byMethod = new Map<string, { amount: string; orderCount: number }>()
    for (const row of tenderAmounts) {
      const current = byMethod.get(row.method) ?? {
        amount: roundMoney('0', currency),
        orderCount: 0,
      }
      byMethod.set(row.method, {
        amount: addMoney(current.amount, row.amount, currency),
        orderCount: current.orderCount + row.orderCount,
      })
    }

    // Station 3.4: the returns of the period are attributed to the method they
    // were paid back on, so the net of every row is the money the method
    // really kept.
    const returnRows = await db
      .select({
        method: refunds.method,
        amount: sql<string>`COALESCE(SUM(CAST(${refunds.amount} AS numeric)), 0)`,
      })
      .from(refunds)
      .innerJoin(sales, eq(refunds.saleId, sales.id))
      .where(and(
        eq(refunds.tenantId, tenantId),
        gte(refunds.createdAt, rangeStart),
        lte(refunds.createdAt, rangeEnd),
        // A return that was voided paid nothing back.
        sql`${sales.status} != 'void'`,
        // The branch the refund was paid at, which is the stamp of the refund
        // itself (station 1.8). The scope of the person narrows it
        // (station 1.9b, B2).
        branchFilter(scope, refunds.branchId),
      ))
      .groupBy(refunds.method)

    const returnsByMethod = new Map<string, string>()
    for (const row of returnRows) {
      returnsByMethod.set(
        row.method,
        addMoney(returnsByMethod.get(row.method) ?? roundMoney('0', currency), moneyText(row.amount, currency), currency),
      )
    }

    // Station 3.4 (decision D4): the part of the sales that was not
    // collected, and the part of the returns that took the receivable down,
    // are a row of their own. Without that row the rows of the report do not
    // add up to the totals of the summary: a sale that is put on the account
    // of the customer has no payment row for that part.
    const uncollected = await getUncollectedAmounts(
      db,
      tenantId,
      { start: rangeStart, end: rangeEnd },
      currency,
      scope,
    )

    // Station 5.2: service is attributed once per invoice through the method
    // stored on its header, so the rows add up to the summary figure.
    const serviceRows = await db
      .select({
        method: sales.paymentMethod,
        gross: sql<string>`COALESCE(SUM(CASE WHEN ${sales.isReturn} = false THEN CAST(${sales.serviceAmount} AS numeric) ELSE 0 END), 0)`,
        reversed: sql<string>`COALESCE(SUM(CASE WHEN ${sales.isReturn} = true THEN CAST(${sales.serviceAmount} AS numeric) ELSE 0 END), 0)`,
      })
      .from(sales)
      .where(and(
        eq(sales.tenantId, tenantId),
        gte(sales.createdAt, rangeStart),
        lte(sales.createdAt, rangeEnd),
        sql`${sales.status} != 'void'`,
        branchCondition,
      ))
      .groupBy(sales.paymentMethod)

    const serviceByMethod = new Map<string, { gross: string; reversed: string }>()
    for (const row of serviceRows) {
      const method = row.method ?? ''
      serviceByMethod.set(method, {
        gross: moneyText(row.gross, currency),
        reversed: moneyText(row.reversed, currency),
      })
    }

    const rows = [...new Set([...byMethod.keys(), ...returnsByMethod.keys(), ...serviceByMethod.keys()])].map((method) => {
      const value = byMethod.get(method) ?? { amount: roundMoney('0', currency), orderCount: 0 }
      const returnsAmount = returnsByMethod.get(method) ?? roundMoney('0', currency)
      const service = serviceByMethod.get(method) ?? { gross: '0', reversed: '0' }
      return {
        group: method,
        totalSales: moneyNumber(value.amount, currency),
        totalReturns: moneyNumber(returnsAmount, currency),
        netSales: moneyNumber(subMoney(value.amount, returnsAmount, currency), currency),
        serviceGross: moneyNumber(service.gross, currency),
        serviceReversed: moneyNumber(service.reversed, currency),
        serviceNet: moneyNumber(subMoney(service.gross, service.reversed, currency), currency),
        orderCount: value.orderCount,
      }
    })

    if (
      compareMoney(uncollected.salesAmount, '0', currency) > 0 ||
      compareMoney(uncollected.returnsAmount, '0', currency) > 0
    ) {
      rows.push({
        group: ON_ACCOUNT_GROUP,
        totalSales: moneyNumber(uncollected.salesAmount, currency),
        totalReturns: moneyNumber(uncollected.returnsAmount, currency),
        netSales: moneyNumber(
          subMoney(uncollected.salesAmount, uncollected.returnsAmount, currency),
          currency,
        ),
        serviceGross: 0,
        serviceReversed: 0,
        serviceNet: 0,
        orderCount: uncollected.orderCount,
      })
    }

    return {
      summary: {
        totalSales,
        totalReturns,
        netSales,
        avgOrderValue,
        ...splitBalances,splitIssued:totals.splitIssued,splitReturned:totals.splitReturned,splitAllocated:totals.splitAllocated,splitAddedTips:totals.splitAddedTips,splitLoyalty:totals.splitLoyalty,
        serviceGross,
        serviceReversed,
        serviceNet,
        orderCount: totals.orderCount,
        returnCount: totals.returnCount,
      },
      groupLabel: 'Payment Method',
      // Station 3.4: a method that only has returns in the period is a row
      // of its own: the net of the row is the money the method really kept,
      // and the sum of the rows has to agree with the totals of the summary.
      data: rows,
    }
  }

  // Grouped data
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let groupExpr: any
  let groupLabel: string

  switch (groupBy) {
    case 'week':
      groupExpr = sql`TO_CHAR(DATE_TRUNC('week', ${localCreatedAt}), 'YYYY-"W"IW')`
      groupLabel = 'Week'
      break
    case 'month':
      groupExpr = sql`TO_CHAR(${localCreatedAt}, 'YYYY-MM')`
      groupLabel = 'Month'
      break
    case 'customer':
      groupExpr = sql`COALESCE(${sales.customerName}, 'Walk-in')`
      groupLabel = 'Customer'
      break
    case 'salesperson':
      groupExpr = sql`COALESCE((SELECT full_name FROM users WHERE id = ${sales.createdBy}), 'Unknown')`
      groupLabel = 'Salesperson'
      break
    default:
      groupExpr = sql`TO_CHAR(${localCreatedAt}, 'YYYY-MM-DD')`
      groupLabel = 'Date'
  }

  const grouped = await db.select({
    group: groupExpr.as('group_key'),
    totalSales: sql<string>`COALESCE(SUM(CASE WHEN ${sales.isReturn} = false THEN CAST(${sales.total} AS numeric) ELSE 0 END), 0)`,
    totalReturns: sql<string>`COALESCE(SUM(CASE WHEN ${sales.isReturn} = true THEN CAST(${sales.total} AS numeric) ELSE 0 END), 0)`,
    serviceGross: sql<string>`COALESCE(SUM(CASE WHEN ${sales.isReturn} = false THEN CAST(${sales.serviceAmount} AS numeric) ELSE 0 END), 0)`,
    serviceReversed: sql<string>`COALESCE(SUM(CASE WHEN ${sales.isReturn} = true THEN CAST(${sales.serviceAmount} AS numeric) ELSE 0 END), 0)`,
    orderCount: sql<number>`COUNT(CASE WHEN ${sales.isReturn} = false THEN 1 END)::int`,
  })
    .from(sales)
    .where(and(
      eq(sales.tenantId, tenantId),
      gte(sales.createdAt, rangeStart),
      lte(sales.createdAt, rangeEnd),
      sql`${sales.status} != 'void'`,
      branchCondition,
    ))
    .groupBy(groupExpr)
    .orderBy(groupExpr)

  return {
    summary: {
      totalSales,
      totalReturns,
      netSales,
      avgOrderValue,
      ...splitBalances,splitIssued:totals.splitIssued,splitReturned:totals.splitReturned,splitAllocated:totals.splitAllocated,splitAddedTips:totals.splitAddedTips,splitLoyalty:totals.splitLoyalty,
        serviceGross,
        serviceReversed,
        serviceNet,
        orderCount: totals.orderCount,
      returnCount: totals.returnCount,
    },
    groupLabel,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    data: grouped.map((row: any) => ({
      group: row.group,
      totalSales: moneyNumber(row.totalSales, currency),
      totalReturns: moneyNumber(row.totalReturns, currency),
      netSales: moneyNumber(subMoney(row.totalSales, row.totalReturns, currency), currency),
      serviceGross: moneyNumber(row.serviceGross, currency),
      serviceReversed: moneyNumber(row.serviceReversed, currency),
      serviceNet: moneyNumber(subMoney(row.serviceGross, row.serviceReversed, currency), currency),
      orderCount: row.orderCount,
    })),
  }
}

// Aggregate financial shares before rounding at the display boundary. The
// thousandths posted to stock have a different residual distribution.
function financialQuantity(mills:string,shares:[string,string][]|null,exact:true):string
function financialQuantity(mills:string,shares:[string,string][]|null):number
function financialQuantity(mills:string,shares:[string,string][]|null,exact=false){
  let n=BigInt(mills),d=BigInt(1000)
  for(const [num,den] of shares??[]){
    const b=BigInt(den)
    n=n*b+BigInt(num)*d
    d*=b
    let a=n<BigInt(0)?-n:n,r=d
    while(r)[a,r]=[r,a%r]
    n/=a
    d/=a
  }
  if(exact){
    let a=n<BigInt(0)?-n:n,b=d
    while(b)[a,b]=[b,a%b]
    return String(n/a)+'/'+String(d/a)
  }
  const sign=n<BigInt(0)?-1:1
  const absolute=n*BigInt(sign)
  return sign*Number((absolute*BigInt(2000)+d)/(BigInt(2)*d))/1000
}

export interface SalesByItemRow {
  itemId: string | null
  itemName: string | null
  sku: string
  qtySoldExact: string
  qtyReturnedExact: string
  qtySold: number
  qtyReturned: number
  revenue: number
  avgPrice: number
}

export async function getSalesByItem(
  db: DbInstance,
  tenantId: string,
  filters: { fromDate: string; toDate: string; categoryId?: string },
  currency: string,
  scope: BranchScope
): Promise<SalesByItemRow[]> {
  const conditions = [
    eq(saleItems.tenantId, tenantId),
    gte(sales.createdAt, new Date(filters.fromDate)),
    lte(sales.createdAt, new Date(filters.toDate + 'T23:59:59')),
    sql`${sales.status} != 'void'`,
    // Station 5.2: a dedicated service line is not merchandise.
    sql`(${saleItems.lineKind} IS NULL OR ${saleItems.lineKind} <> 'service_charge')`,
  ]
  // The sale carries the branch it was made at, so the scope of the person
  // is the filter of the rows (station 1.9b, B2).
  const scoped = branchFilter(scope, sales.branchId)
  if (scoped) conditions.push(scoped)
  if (filters.categoryId) {
    conditions.push(eq(items.categoryId, filters.categoryId))
  }

  const data = await db.select({
    itemId: saleItems.itemId,
    itemName: saleItems.itemName,
    sku: items.sku,
    qtySold: sql<string>`sum(case when not ${sales.isReturn} and ${saleItems.restaurantBillPartId} is null then ${saleItems.quantity}*1000 else 0 end)::bigint`,
    qtyReturned: sql<string>`sum(case when ${sales.isReturn} and ${saleItems.restaurantBillPartId} is null then ${saleItems.quantity}*1000 else 0 end)::bigint`,
    soldShares:sql`jsonb_agg(jsonb_build_array(${restaurantBillPartLines.quantityNumerator}::text,
      ${restaurantBillPartLines.quantityDenominator}::text)) filter(where not ${sales.isReturn} and ${restaurantBillPartLines.id} is not null)`,
    returnedShares:sql`jsonb_agg(jsonb_build_array((-${saleItems.restaurantReturnQuantityNumerator})::text,
      ${saleItems.restaurantReturnQuantityDenominator}::text)) filter(where ${sales.isReturn} and ${saleItems.restaurantBillPartId} is not null)`,
    revenue: sql<string>`SUM(CASE WHEN ${sales.isReturn} = false THEN CAST(${saleItems.total} AS numeric) ELSE 0 END)`,
    avgPrice: sql<string>`COALESCE(AVG(CASE WHEN ${sales.isReturn} = false THEN CAST(${saleItems.unitPrice} AS numeric) END), 0)`,
  })
    .from(saleItems)
    .innerJoin(sales, and(eq(sales.tenantId,tenantId),eq(saleItems.saleId, sales.id)))
    .leftJoin(restaurantBillPartLines,and(eq(restaurantBillPartLines.tenantId,tenantId),
      eq(restaurantBillPartLines.branchId,sales.branchId),eq(restaurantBillPartLines.partId,sales.restaurantBillPartId),
      eq(restaurantBillPartLines.orderId,sales.restaurantOrderId),eq(restaurantBillPartLines.id,saleItems.restaurantBillPartLineId)))
    .leftJoin(items, eq(saleItems.itemId, items.id))
    .where(and(...conditions))
    .groupBy(saleItems.itemId, saleItems.itemName, items.sku)
    .orderBy(sql`SUM(CASE WHEN ${sales.isReturn} = false THEN CAST(${saleItems.total} AS numeric) ELSE 0 END) DESC`)

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return data.map((row: any) => ({
    itemId: row.itemId,
    itemName: row.itemName,
    sku: row.sku || '-',
    // Quantities, not money: they keep their own scale.
    qtySoldExact: financialQuantity(row.qtySold,row.soldShares,true),
    qtyReturnedExact: financialQuantity(row.qtyReturned,row.returnedShares,true),
    qtySold: financialQuantity(row.qtySold,row.soldShares),
    qtyReturned: financialQuantity(row.qtyReturned,row.returnedShares),
    // Money.
    revenue: moneyNumber(row.revenue, currency),
    avgPrice: moneyNumber(row.avgPrice, currency),
  }))
}

export async function getSalesByCustomer(
  db: DbInstance,
  tenantId: string,
  filters: { fromDate: string; toDate: string; timeZone?:string },
  currency: string,
  scope: BranchScope
) {
  const data = await db.select({
    customerId: sales.customerId,
    customerName: sql<string>`COALESCE(${sales.customerName}, 'Walk-in Customer')`,
    orderCount: sql<number>`COUNT(CASE WHEN ${sales.isReturn} = false THEN 1 END)::int`,
    totalSpent: sql<string>`COALESCE(SUM(CASE WHEN ${sales.isReturn} = false THEN CAST(${sales.total} AS numeric) ELSE 0 END), 0)`,
    avgOrderValue: sql<string>`CASE WHEN COUNT(CASE WHEN ${sales.isReturn} = false THEN 1 END) > 0 THEN SUM(CASE WHEN ${sales.isReturn} = false THEN CAST(${sales.total} AS numeric) ELSE 0 END) / COUNT(CASE WHEN ${sales.isReturn} = false THEN 1 END) ELSE 0 END`,
    lastOrderDate: sql<string>`MAX(${sales.createdAt})`,
  })
    .from(sales)
    .where(and(
      eq(sales.tenantId, tenantId),
      gte(sales.createdAt, new Date(filters.fromDate)),
      lte(sales.createdAt, new Date(filters.toDate + 'T23:59:59')),
      sql`${sales.status} != 'void'`,
      branchFilter(scope, sales.branchId),
    ))
    .groupBy(sales.customerId, sales.customerName)
    .orderBy(sql`SUM(CASE WHEN ${sales.isReturn} = false THEN CAST(${sales.total} AS numeric) ELSE 0 END) DESC`)

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return data.map((row: any) => ({
    customerId: row.customerId,
    customerName: row.customerName,
    orderCount: row.orderCount,
    totalSpent: moneyNumber(row.totalSpent, currency),
    avgOrderValue: moneyNumber(row.avgOrderValue, currency),
    lastOrderDate: utcTimestampToIso(row.lastOrderDate),
  }))
}

export async function getDailySales(
  db: DbInstance,
  tenantId: string,
  filters: { fromDate: string; toDate: string; timeZone?: string },
  currency: string,
  scope: BranchScope
) {
  // The days of the report are the days of the tenant, not of the server.
  const requestedZone = filters.timeZone ?? FALLBACK_TIME_ZONE
  const timeZone = isValidTimeZone(requestedZone) ? requestedZone : FALLBACK_TIME_ZONE
  const { start: rangeStart, end: rangeEnd } = zonedDayBounds(filters.fromDate, filters.toDate, timeZone)
  const zoneLiteral = sql.raw(`'${timeZone.replace(/'/g, "''")}'`)
  const localCreatedAt = sql`((${sales.createdAt} AT TIME ZONE 'UTC') AT TIME ZONE ${zoneLiteral})`
  const localDate = sql`TO_CHAR(${localCreatedAt}, 'YYYY-MM-DD')`

  const issuedTotal = sql`sum(${sales.total}) filter (where not ${sales.isReturn})`
  const issuedCount = sql`count(*) filter (where not ${sales.isReturn})`
  const data = await db.select({
    date: localDate,
    deliveryFees: netDeliveryFees(),
    totalSales: sql<string>`coalesce(${issuedTotal}, 0)`,
    orderCount: sql<number>`(${issuedCount})::int`,
    avgOrder: sql<string>`coalesce(${issuedTotal} / nullif(${issuedCount}, 0), 0)`,
  })
    .from(sales)
    .where(and(
      eq(sales.tenantId, tenantId),
      gte(sales.createdAt, rangeStart),
      lte(sales.createdAt, rangeEnd),
      sql`${sales.status} != 'void'`,
      sql`(not ${sales.isReturn} or ${sales.deliveryFeeCharged} > 0)`,
      branchFilter(scope, sales.branchId),
    ))
    .groupBy(localDate)
    .orderBy(localDate)

  // Station 5.2: gross service of the sales and the service reversed by the
  // linked returns of the same day, each read once from its invoice header.
  const serviceData = await db.select({
    date: localDate,
    gross: sql<string>`COALESCE(SUM(CASE WHEN ${sales.isReturn} = false THEN CAST(${sales.serviceAmount} AS numeric) ELSE 0 END), 0)`,
    reversed: sql<string>`COALESCE(SUM(CASE WHEN ${sales.isReturn} = true THEN CAST(${sales.serviceAmount} AS numeric) ELSE 0 END), 0)`,
  })
    .from(sales)
    .where(and(
      eq(sales.tenantId, tenantId),
      gte(sales.createdAt, rangeStart),
      lte(sales.createdAt, rangeEnd),
      sql`${sales.status} != 'void'`,
      // A day whose only invoices carry no service (ordinary zero-service
      // sales and zero-fee delivery returns) emits no empty zero row; a day
      // with positive service gross or reversal keeps its row.
      sql`CAST(${sales.serviceAmount} AS numeric) > 0`,
      branchFilter(scope, sales.branchId),
    ))
    .groupBy(localDate)

  // Get payment breakdown per day
  const paymentData = await db.select({
    date: localDate,
    method: payments.method,
    amount: sql<string>`COALESCE(SUM(CAST(${payments.amount} AS numeric)), 0)`,
  })
    .from(payments)
    .innerJoin(sales, eq(payments.saleId, sales.id))
    .where(and(
      eq(payments.tenantId, tenantId),
      gte(sales.createdAt, rangeStart),
      lte(sales.createdAt, rangeEnd),
      sql`${sales.status} != 'void'`,
      sql`${payments.voidedAt} IS NULL`,
      eq(sales.isReturn, false),
      // A summary of a layaway is not a tender: the money of the layaway came
      // in through its receipts, and the summary stands for them (R06, R08).
      notLayawaySummaryRow(),
      // The branch the payment was taken at, which is the stamp of the
      // payment itself (station 1.8). The scope of the person narrows it
      // (station 1.9b, B2).
      branchFilter(scope, payments.branchId),
    ))
    .groupBy(localDate, payments.method)

  // Build payment map
  const paymentMap = new Map<string, Record<string, number>>()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const row of paymentData as any[]) {
    if (!paymentMap.has(row.date)) paymentMap.set(row.date, {})
    const map = paymentMap.get(row.date)!
    map[row.method] = moneyNumber(row.amount, currency)
  }

  // The summaries of the layaways of the period: the breakdown shows the
  // receipts they stand for, so the money of a layaway is counted once, by
  // the receipt that brought it in, and the day of the sale is kept (R08).
  const summaryRows = await readLayawaySummaryRows(
    db,
    tenantId,
    { fromDate: filters.fromDate, toDate: filters.toDate },
    [sql`${sales.status} != 'void'`, eq(sales.isReturn, false), branchFilter(scope, payments.branchId)],
  )
  const summaryTenders = await readLayawaySummaryTenders(db, tenantId, summaryRows, currency)
  // The money of an invoice is added once: two rows of the same invoice
  // stand for the same money (fix round 3, P2-1).
  for (const summaryRow of oneSummaryRowPerSale(summaryRows)) {
    const tenders = summaryTenders.get(summaryRow.saleId)
    if (!tenders) continue
    if (!paymentMap.has(summaryRow.date)) paymentMap.set(summaryRow.date, {})
    const map = paymentMap.get(summaryRow.date)!
    for (const tender of tenders) {
      const current = moneyText(map[tender.method] ?? 0, currency)
      map[tender.method] = moneyNumber(addMoney(current, tender.amount, currency), currency)
    }
  }

  // Station 3.4: the cash of a day is counted without the change the sales of
  // that day gave back, with the rule of the shift engine.
  const changeByDay = await getChangeByDay(db, tenantId, { fromDate: filters.fromDate, toDate: filters.toDate, timeZone }, currency, scope)
  for (const [date, change] of changeByDay) {
    const map = paymentMap.get(date)
    if (!map) continue
    const net = subMoney(moneyText(map.cash ?? 0, currency), change, currency)
    map.cash = moneyNumber(compareMoney(net, '0', currency) < 0 ? 0 : net, currency)
  }

  // Station 5.2: a day that only carries service reversal still appears so the
  // signed return is shown on its own date.
  const serviceMap = new Map<string, { gross: string; reversed: string }>()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const row of serviceData as any[]) {
    serviceMap.set(row.date, {
      gross: moneyText(row.gross, currency),
      reversed: moneyText(row.reversed, currency),
    })
  }
  const saleRows = new Map<string, { totalSales: string; orderCount: number; avgOrder: string; deliveryFees: string }>()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const row of data as any[]) {
    saleRows.set(row.date, { totalSales: row.totalSales, orderCount: row.orderCount, avgOrder: row.avgOrder, deliveryFees: row.deliveryFees })
  }
  const dates = [...new Set([...saleRows.keys(), ...serviceMap.keys()])].sort()

  return dates.map((date) => {
    const row = saleRows.get(date)
    const service = serviceMap.get(date) ?? { gross: '0', reversed: '0' }
    return {
      date,
      totalSales: moneyNumber(row?.totalSales ?? '0', currency),
      orderCount: row?.orderCount ?? 0,
      avgOrder: moneyNumber(row?.avgOrder ?? '0', currency),
      deliveryFees: moneyText(row?.deliveryFees ?? '0', currency),
      serviceGross: moneyNumber(service.gross, currency),
      serviceReversed: moneyNumber(service.reversed, currency),
      serviceNet: moneyNumber(subMoney(service.gross, service.reversed, currency), currency),
      payments: paymentMap.get(date) || {},
    }
  })
}

export async function getPaymentCollection(
  db: DbInstance,
  tenantId: string,
  filters: { fromDate: string; toDate: string; timeZone?: string },
  currency: string,
  scope: BranchScope
) {
  // Use GL entries as the single source of truth for payment collections.
  // Debit entries on cash/bank accounts from sale or payment_entry vouchers
  // capture ALL collections regardless of how the payment was recorded.
  // The branch of the sale behind the ledger row and the branch of its
  // payments: the scope of the person narrows both (station 1.9b, B2). The
  // tables of the subqueries carry no alias, so the columns of the schema
  // can be used in them.
  const saleBranch = branchFilter(scope, sales.branchId)
  const paymentBranch = branchFilter(scope, payments.branchId)

  // Operational receipt totals are separate from the ledger account breakdown.
  const {start,end}=zonedDayBounds(filters.fromDate,filters.toDate,filters.timeZone??FALLBACK_TIME_ZONE)
  const [split]=await db.select({
    receipts:sql<string>`coalesce(sum(coalesce(${payments.appliedAmount},${payments.amount})) filter(where ${payments.method}<>'credit'),0)`,
    advances:sql<string>`coalesce(sum(${payments.amount}) filter(where ${payments.method}='credit'),0)`,
    unassigned:sql<string>`coalesce(sum(${payments.amount}) filter(where ${payments.splitCollectionUnassigned}),0)`,
    count:sql<number>`count(*)::int`,
  }).from(payments).innerJoin(sales,and(eq(sales.id,payments.saleId),eq(sales.tenantId,tenantId),saleBranch,
    eq(sales.isReturn,false),sql`${sales.restaurantBillPartId} is not null and ${sales.status}<>'void'`))
    .where(and(eq(payments.tenantId,tenantId),paymentBranch,gte(payments.createdAt,start),
      lte(payments.createdAt,end),sql`${payments.voidedAt} is null`))

  // The ledger row itself has no branch, so the branch is taken from the
  // operation behind it: the sale of the voucher, or the sale a payment
  // entry settles. A collection that belongs to no sale of the branch
  // (an advance, a purchase refund) is not part of the branch.
  const branchCondition = saleBranch
    ? sql`(
        (${glEntries.voucherType} = 'sale' AND EXISTS (
          SELECT 1 FROM ${sales}
          WHERE ${sales}.id = ${glEntries.voucherId}
            AND ${sales}.tenant_id = ${tenantId}
            AND (
              ${saleBranch}
              OR EXISTS (
                SELECT 1 FROM ${payments}
                WHERE ${payments}.sale_id = ${sales}.id
                  AND ${payments}.tenant_id = ${tenantId}
                  AND ${paymentBranch}
              )
            )
        ))
        OR (${glEntries.voucherType} = 'payment_entry' AND EXISTS (
          SELECT 1 FROM ${paymentEntryReferences} r
          JOIN ${sales} ON ${sales}.id = r.reference_id AND ${sales}.tenant_id = ${tenantId}
          WHERE r.payment_entry_id = ${glEntries.voucherId}
            AND r.tenant_id = ${tenantId}
            AND r.reference_type = 'sale'
            AND ${saleBranch}
        ))
      )`
    : undefined

  // Station 3.4: only the money the company collected counts. The sale
  // vouchers of the sales that were not voided, and the payment entries
  // that received money from a customer. A payment to a supplier ('pay')
  // and an internal transfer are not a collection: they must never take
  // the collection of the sales down. A payment entry that was cancelled
  // is not a collection either: the money it carried was never received.
  const collectionCondition = sql`(
    (${glEntries.voucherType} = 'sale' AND EXISTS (
      SELECT 1 FROM ${sales}
      WHERE ${sales}.id = ${glEntries.voucherId}
        AND ${sales}.tenant_id = ${tenantId}
        AND ${sales.status} != 'void'
    ))
    OR (${glEntries.voucherType} = 'payment_entry' AND EXISTS (
      SELECT 1 FROM ${paymentEntries}
      WHERE ${paymentEntries}.id = ${glEntries.voucherId}
        AND ${paymentEntries}.tenant_id = ${tenantId}
        AND ${paymentEntries.paymentType} = 'receive'
        AND ${paymentEntries.status} != 'cancelled'
    ))
  )`

  // Station 3.4: the collection is the NET of the lines of the voucher: the
  // cash the cashier handed over is debited and the change he gave back is
  // credited on the same voucher, so the money that stays in the drawer is
  // the difference. A void reverses the voucher, so a voided sale collects
  // nothing.
  const netAmount = sql`CAST(${glEntries.debit} AS numeric) - CAST(${glEntries.credit} AS numeric)`

  // Station 1.9b, Codex final review P0 #2 (report part): a payment entry may
  // settle sales of several branches, and its ledger row carries the whole
  // amount of the entry. A branch-limited person counts the allocations of the
  // entry that settle a sale inside their scope, and never more than the
  // amount of the ledger row itself; a company-wide person keeps the whole
  // amount, as today. The net of the lines is what the branch sees.
  const amountExpression = saleBranch
    ? sql`CASE
        WHEN ${glEntries.voucherType} = 'payment_entry' THEN LEAST(
          ${netAmount},
          COALESCE((
            SELECT SUM(CAST(r.allocated_amount AS numeric))
            FROM ${paymentEntryReferences} r
            JOIN ${sales} ON ${sales}.id = r.reference_id AND ${sales}.tenant_id = ${tenantId}
            WHERE r.payment_entry_id = ${glEntries.voucherId}
              AND r.tenant_id = ${tenantId}
              AND r.reference_type = 'sale'
              AND ${saleBranch}
          ), 0)
        )
        ELSE ${netAmount} END`
    : netAmount

  const glData = await db.select({
    accountType: chartOfAccounts.accountType,
    // The net of the lines of the vouchers, and the count of the lines that
    // carry a debit: a line that only carries the credit of the change is
    // not a collection of its own.
    totalAmount: sql<string>`COALESCE(SUM(${amountExpression}), 0)`,
    transactionCount: sql<number>`COUNT(*) FILTER (WHERE CAST(${glEntries.debit} AS numeric) > 0)::int`,
  })
    .from(glEntries)
    .innerJoin(chartOfAccounts, eq(glEntries.accountId, chartOfAccounts.id))
    .where(and(
      eq(glEntries.tenantId, tenantId),
      gte(glEntries.postingDate, filters.fromDate),
      lte(glEntries.postingDate, filters.toDate),
      sql`${chartOfAccounts.accountType} IN ('cash', 'bank')`,
      // A line that carries nothing is not a collection: the credit of the
      // change is the line that is read here.
      sql`(CAST(${glEntries.debit} AS numeric) <> 0 OR CAST(${glEntries.credit} AS numeric) <> 0)`,
      // Station 3.4: only the money the company collected counts.
      collectionCondition,
      sql`${glEntries.voucherType} IN ('sale', 'payment_entry')`,
      // Station 1.9b, B2: the branch of the scope of the person narrows the
      // rows of the report.
      branchCondition,
    ))
    .groupBy(chartOfAccounts.accountType)

  // Map account types to display-friendly method names
  const accountTypeToMethod: Record<string, string> = {
    cash: 'cash',
    bank: 'bank_transfer',
  }

  const data: { method: string; totalAmount: number; transactionCount: number; percentage: number }[] = []

  // Money: the grand total is the exact sum of the collected amounts.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const collectedAmounts = (glData as any[]).map((row: any) => toAmountText(row.totalAmount))
  const grandTotal = moneyNumber(sumMoney(collectedAmounts, currency), currency)

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const row of glData as any[]) {
    const amount = moneyNumber(row.totalAmount, currency)
    data.push({
      method: accountTypeToMethod[row.accountType] || row.accountType,
      totalAmount: amount,
      transactionCount: row.transactionCount,
      // A percentage, not money: it keeps two decimals and is never rounded at the
      // currency's decimals.
      percentage: grandTotal > 0 ? Math.round((amount / grandTotal) * 10000) / 100 : 0,
    })
  }

  data.sort((a, b) => b.totalAmount - a.totalAmount)

  return {
    data,
    split,
    grandTotal,
  }
}

export async function getTaxReport(
  db: DbInstance,
  tenantId: string,
  filters: { fromDate: string; toDate: string },
  currency: string,
  scope: BranchScope
) {
  // Tax collected on sales
  const salesTax = await db.select({
    month: sql<string>`TO_CHAR(${sales.createdAt}, 'YYYY-MM')`,
    taxCollected: sql<string>`COALESCE(SUM(CAST(${sales.taxAmount} AS numeric)), 0)`,
    salesTotal: sql<string>`COALESCE(SUM(CAST(${sales.total} AS numeric)), 0)`,
  })
    .from(sales)
    .where(and(
      eq(sales.tenantId, tenantId),
      gte(sales.createdAt, new Date(filters.fromDate)),
      lte(sales.createdAt, new Date(filters.toDate + 'T23:59:59')),
      sql`${sales.status} != 'void'`,
      eq(sales.isReturn, false),
      branchFilter(scope, sales.branchId),
    ))
    .groupBy(sql`TO_CHAR(${sales.createdAt}, 'YYYY-MM')`)
    .orderBy(sql`TO_CHAR(${sales.createdAt}, 'YYYY-MM')`)

  // Import purchases for tax paid
  const { purchases: purchasesTable } = await import('@/lib/db/schema')

  const purchaseTax = await db.select({
    month: sql<string>`TO_CHAR(${purchasesTable.createdAt}, 'YYYY-MM')`,
    taxPaid: sql<string>`COALESCE(SUM(CAST(${purchasesTable.taxAmount} AS numeric)), 0)`,
    purchaseTotal: sql<string>`COALESCE(SUM(CAST(${purchasesTable.total} AS numeric)), 0)`,
  })
    .from(purchasesTable)
    .where(and(
      eq(purchasesTable.tenantId, tenantId),
      eq(purchasesTable.isReturn, false),
      gte(purchasesTable.createdAt, new Date(filters.fromDate)),
      lte(purchasesTable.createdAt, new Date(filters.toDate + 'T23:59:59')),
      sql`${purchasesTable.status} NOT IN ('cancelled', 'draft')`,
      branchFilter(scope, purchasesTable.branchId),
    ))
    .groupBy(sql`TO_CHAR(${purchasesTable.createdAt}, 'YYYY-MM')`)

  // Merge by month — collect all months from BOTH sales and purchases.
  // The amounts are decimal text, so the monthly totals add up exactly.
  const salesMap = new Map<string, { taxCollected: string; salesTotal: string }>()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const row of salesTax as any[]) {
    salesMap.set(row.month, {
      taxCollected: moneyText(row.taxCollected, currency),
      salesTotal: moneyText(row.salesTotal, currency),
    })
  }

  const purchaseMap = new Map<string, { taxPaid: string; purchaseTotal: string }>()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const row of purchaseTax as any[]) {
    purchaseMap.set(row.month, {
      taxPaid: moneyText(row.taxPaid, currency),
      purchaseTotal: moneyText(row.purchaseTotal, currency),
    })
  }

  // Union of all months from both sources
  const allMonths = Array.from(new Set([...salesMap.keys(), ...purchaseMap.keys()])).sort()

  const collectedTaxes: string[] = []
  const paidTaxes: string[] = []

  const data = allMonths.map((month) => {
    const sale = salesMap.get(month)
    const purchase = purchaseMap.get(month)
    const taxCollected = sale?.taxCollected ?? '0'
    const taxPaid = purchase?.taxPaid ?? '0'
    collectedTaxes.push(taxCollected)
    paidTaxes.push(taxPaid)

    return {
      month,
      salesTotal: moneyNumber(sale?.salesTotal ?? '0', currency),
      taxCollected: moneyNumber(taxCollected, currency),
      purchaseTotal: moneyNumber(purchase?.purchaseTotal ?? '0', currency),
      taxPaid: moneyNumber(taxPaid, currency),
      netTax: moneyNumber(subMoney(taxCollected, taxPaid, currency), currency),
    }
  })

  const totalTaxCollected = sumMoney(collectedTaxes, currency)
  const totalTaxPaid = sumMoney(paidTaxes, currency)

  return {
    data,
    totals: {
      totalTaxCollected: moneyNumber(totalTaxCollected, currency),
      totalTaxPaid: moneyNumber(totalTaxPaid, currency),
      netTaxLiability: moneyNumber(subMoney(totalTaxCollected, totalTaxPaid, currency), currency),
    },
  }
}
