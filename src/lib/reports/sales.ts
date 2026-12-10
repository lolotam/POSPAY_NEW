// Sales report calculation logic
// All reports query from sales, sale_items, payments tables

import { eq, and, sql, gte, lte } from 'drizzle-orm'
import { sales, saleItems, payments, items, glEntries, chartOfAccounts, paymentEntryReferences } from '@/lib/db/schema'
import { branchFilter, type BranchScope } from '@/lib/branches/scope'
import { mulDivMoney, subMoney, sumMoney } from '@/lib/money'
import { moneyNumber, moneyText, toAmountText } from '@/lib/utils/money-values'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbInstance = any

export async function getSalesSummary(
  db: DbInstance,
  tenantId: string,
  filters: {
    fromDate: string
    toDate: string
    groupBy?: 'day' | 'week' | 'month' | 'customer' | 'salesperson' | 'payment_method'
  },
  currency: string,
  scope: BranchScope
) {
  const { fromDate, toDate, groupBy = 'day' } = filters

  // The branch of the sale itself, not the branch of the stock location of
  // today: a sale keeps the branch it was made at (station 1.8). The scope
  // of the person narrows that branch (station 1.9b, B2): the filter is
  // empty for a company-wide person, so their answer stays the same.
  const branchCondition = branchFilter(scope, sales.branchId)

  // Totals
  const [totals] = await db.select({
    totalSales: sql<string>`COALESCE(SUM(CASE WHEN ${sales.isReturn} = false THEN CAST(${sales.total} AS numeric) ELSE 0 END), 0)`,
    totalReturns: sql<string>`COALESCE(SUM(CASE WHEN ${sales.isReturn} = true THEN CAST(${sales.total} AS numeric) ELSE 0 END), 0)`,
    orderCount: sql<number>`COUNT(CASE WHEN ${sales.isReturn} = false THEN 1 END)::int`,
    returnCount: sql<number>`COUNT(CASE WHEN ${sales.isReturn} = true THEN 1 END)::int`,
  })
    .from(sales)
    .where(and(
      eq(sales.tenantId, tenantId),
      gte(sales.createdAt, new Date(fromDate)),
      lte(sales.createdAt, new Date(toDate + 'T23:59:59')),
      sql`${sales.status} != 'void'`,
      branchCondition,
    ))

  // Money: the net sales and the average order value are rounded at the tenant's
  // currency decimals.
  const totalSales = moneyNumber(totals.totalSales, currency)
  const totalReturns = moneyNumber(totals.totalReturns, currency)
  const netSales = moneyNumber(subMoney(totals.totalSales, totals.totalReturns, currency), currency)
  const avgOrderValue = totals.orderCount > 0
    ? moneyNumber(mulDivMoney(netSales, 1, totals.orderCount, currency), currency)
    : 0

  // Grouped data
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let groupExpr: any
  let groupLabel: string

  switch (groupBy) {
    case 'week':
      groupExpr = sql`TO_CHAR(DATE_TRUNC('week', ${sales.createdAt}), 'YYYY-"W"IW')`
      groupLabel = 'Week'
      break
    case 'month':
      groupExpr = sql`TO_CHAR(${sales.createdAt}, 'YYYY-MM')`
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
    case 'payment_method':
      groupExpr = sql`COALESCE(${sales.paymentMethod}, 'mixed')`
      groupLabel = 'Payment Method'
      break
    default:
      groupExpr = sql`TO_CHAR(${sales.createdAt}, 'YYYY-MM-DD')`
      groupLabel = 'Date'
  }

  const grouped = await db.select({
    group: groupExpr.as('group_key'),
    totalSales: sql<string>`COALESCE(SUM(CASE WHEN ${sales.isReturn} = false THEN CAST(${sales.total} AS numeric) ELSE 0 END), 0)`,
    totalReturns: sql<string>`COALESCE(SUM(CASE WHEN ${sales.isReturn} = true THEN CAST(${sales.total} AS numeric) ELSE 0 END), 0)`,
    orderCount: sql<number>`COUNT(CASE WHEN ${sales.isReturn} = false THEN 1 END)::int`,
  })
    .from(sales)
    .where(and(
      eq(sales.tenantId, tenantId),
      gte(sales.createdAt, new Date(fromDate)),
      lte(sales.createdAt, new Date(toDate + 'T23:59:59')),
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
      orderCount: row.orderCount,
    })),
  }
}

export async function getSalesByItem(
  db: DbInstance,
  tenantId: string,
  filters: { fromDate: string; toDate: string; categoryId?: string },
  currency: string,
  scope: BranchScope
) {
  const conditions = [
    eq(saleItems.tenantId, tenantId),
    gte(sales.createdAt, new Date(filters.fromDate)),
    lte(sales.createdAt, new Date(filters.toDate + 'T23:59:59')),
    sql`${sales.status} != 'void'`,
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
    qtySold: sql<string>`SUM(CASE WHEN ${sales.isReturn} = false THEN CAST(${saleItems.quantity} AS numeric) ELSE 0 END)`,
    qtyReturned: sql<string>`SUM(CASE WHEN ${sales.isReturn} = true THEN CAST(${saleItems.quantity} AS numeric) ELSE 0 END)`,
    revenue: sql<string>`SUM(CASE WHEN ${sales.isReturn} = false THEN CAST(${saleItems.total} AS numeric) ELSE 0 END)`,
    avgPrice: sql<string>`COALESCE(AVG(CASE WHEN ${sales.isReturn} = false THEN CAST(${saleItems.unitPrice} AS numeric) END), 0)`,
  })
    .from(saleItems)
    .innerJoin(sales, eq(saleItems.saleId, sales.id))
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
    qtySold: Math.round(Number(row.qtySold) * 1000) / 1000,
    qtyReturned: Math.round(Number(row.qtyReturned) * 1000) / 1000,
    // Money.
    revenue: moneyNumber(row.revenue, currency),
    avgPrice: moneyNumber(row.avgPrice, currency),
  }))
}

export async function getSalesByCustomer(
  db: DbInstance,
  tenantId: string,
  filters: { fromDate: string; toDate: string },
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
    lastOrderDate: row.lastOrderDate,
  }))
}

export async function getDailySales(
  db: DbInstance,
  tenantId: string,
  filters: { fromDate: string; toDate: string },
  currency: string,
  scope: BranchScope
) {
  const data = await db.select({
    date: sql<string>`TO_CHAR(${sales.createdAt}, 'YYYY-MM-DD')`,
    totalSales: sql<string>`COALESCE(SUM(CAST(${sales.total} AS numeric)), 0)`,
    orderCount: sql<number>`COUNT(*)::int`,
    avgOrder: sql<string>`CASE WHEN COUNT(*) > 0 THEN SUM(CAST(${sales.total} AS numeric)) / COUNT(*) ELSE 0 END`,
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
    .groupBy(sql`TO_CHAR(${sales.createdAt}, 'YYYY-MM-DD')`)
    .orderBy(sql`TO_CHAR(${sales.createdAt}, 'YYYY-MM-DD')`)

  // Get payment breakdown per day
  const paymentData = await db.select({
    date: sql<string>`TO_CHAR(${sales.createdAt}, 'YYYY-MM-DD')`,
    method: payments.method,
    amount: sql<string>`COALESCE(SUM(CAST(${payments.amount} AS numeric)), 0)`,
  })
    .from(payments)
    .innerJoin(sales, eq(payments.saleId, sales.id))
    .where(and(
      eq(payments.tenantId, tenantId),
      gte(sales.createdAt, new Date(filters.fromDate)),
      lte(sales.createdAt, new Date(filters.toDate + 'T23:59:59')),
      sql`${sales.status} != 'void'`,
      sql`${payments.voidedAt} IS NULL`,
      eq(sales.isReturn, false),
      // The branch the payment was taken at, which is the stamp of the
      // payment itself (station 1.8). The scope of the person narrows it
      // (station 1.9b, B2).
      branchFilter(scope, payments.branchId),
    ))
    .groupBy(sql`TO_CHAR(${sales.createdAt}, 'YYYY-MM-DD')`, payments.method)

  // Build payment map
  const paymentMap = new Map<string, Record<string, number>>()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const row of paymentData as any[]) {
    if (!paymentMap.has(row.date)) paymentMap.set(row.date, {})
    const map = paymentMap.get(row.date)!
    map[row.method] = moneyNumber(row.amount, currency)
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return data.map((row: any) => ({
    date: row.date,
    totalSales: moneyNumber(row.totalSales, currency),
    orderCount: row.orderCount,
    avgOrder: moneyNumber(row.avgOrder, currency),
    payments: paymentMap.get(row.date) || {},
  }))
}

export async function getPaymentCollection(
  db: DbInstance,
  tenantId: string,
  filters: { fromDate: string; toDate: string },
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

  // Station 1.9b, Codex final review P0 #2 (report part): a payment entry may
  // settle sales of several branches, and its ledger row carries the whole
  // amount of the entry. A branch-limited person counts the allocations of the
  // entry that settle a sale inside their scope, and never more than the
  // amount of the ledger row itself; a company-wide person keeps the whole
  // amount, as today.
  const amountExpression = saleBranch
    ? sql`CASE
        WHEN ${glEntries.voucherType} = 'payment_entry' THEN LEAST(
          CAST(${glEntries.debit} AS numeric),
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
        ELSE CAST(${glEntries.debit} AS numeric) END`
    : sql`CAST(${glEntries.debit} AS numeric)`

  const glData = await db.select({
    accountType: chartOfAccounts.accountType,
    totalAmount: sql<string>`COALESCE(SUM(${amountExpression}), 0)`,
    transactionCount: sql<number>`COUNT(*)::int`,
  })
    .from(glEntries)
    .innerJoin(chartOfAccounts, eq(glEntries.accountId, chartOfAccounts.id))
    .where(and(
      eq(glEntries.tenantId, tenantId),
      gte(glEntries.postingDate, filters.fromDate),
      lte(glEntries.postingDate, filters.toDate),
      sql`${chartOfAccounts.accountType} IN ('cash', 'bank')`,
      sql`CAST(${glEntries.debit} AS numeric) > 0`,
      sql`${glEntries.voucherType} IN ('sale', 'payment_entry')`,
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
