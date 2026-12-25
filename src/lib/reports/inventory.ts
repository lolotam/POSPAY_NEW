// Inventory report calculation logic
// Queries from items, warehouse_stock, stock_movements, purchases, sale_items tables

import { eq, and, sql, gte, lte, desc, ne, lt } from 'drizzle-orm'
import { items, warehouseStock, warehouses, stockMovements, purchases, sales, saleItems, categories, suppliers, journalEntryItems, journalEntries, paymentEntryReferences } from '@/lib/db/schema'
import { branchFilter, warehouseBranchFilter, type BranchScope } from '@/lib/branches/scope'
import { addMoney, compareMoney, currencyDecimals, mulMoney, subMoney, sumMoney } from '@/lib/money'
import { moneyNumber, toAmountText } from '@/lib/utils/money-values'
import { utcTimestampToIso } from '@/lib/db/utc-timestamp'
import { salesPeriod, type SalesDates } from './sales-period'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbInstance = any

export async function getStockBalance(
  db: DbInstance,
  tenantId: string,
  filters: { categoryId?: string; belowReorder?: boolean },
  currency: string,
  scope: BranchScope
) {
  const conditions = [eq(items.tenantId, tenantId), eq(items.trackStock, true)]

  // The current stock of a branch is the stock of its stock locations, so
  // the branch of the stock location is the filter here (station 1.8). The
  // scope of the person narrows it (station 1.9b, B2): the helper turns the
  // left join into an inner join for a scoped person.
  const scoped = warehouseBranchFilter(scope, warehouses.branchId)
  if (scoped) conditions.push(scoped)

  if (filters.categoryId) {
    conditions.push(eq(items.categoryId, filters.categoryId))
  }

  const data = await db.select({
    itemId: items.id,
    itemName: items.name,
    sku: items.sku,
    categoryName: categories.name,
    costPrice: items.costPrice,
    sellingPrice: items.sellingPrice,
    currentStock: sql<string>`COALESCE(SUM(CAST(${warehouseStock.currentStock} AS numeric)), 0)`,
    minStock: sql<string>`COALESCE(MAX(CAST(${warehouseStock.minStock} AS numeric)), 0)`,
  })
    .from(items)
    .leftJoin(warehouseStock, and(eq(warehouseStock.itemId, items.id), eq(warehouseStock.tenantId, tenantId)))
    // The current stock of a branch is the stock of its stock locations, so
    // the branch of the stock location is the filter here (station 1.8). The
    // join is a left join, so a company-wide person keeps every item; the
    // helper turns it into an inner join for a scoped person (B1a).
    .leftJoin(warehouses, and(eq(warehouseStock.warehouseId, warehouses.id), eq(warehouses.tenantId, tenantId)))
    .leftJoin(categories, and(eq(items.categoryId, categories.id), eq(categories.tenantId, tenantId)))
    .where(and(...conditions))
    .groupBy(items.id, items.name, items.sku, categories.name, items.costPrice, items.sellingPrice)
    .orderBy(items.name)

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let result = data.map((row: any) => {
    const currentStock = Number(row.currentStock)
    const minStock = Number(row.minStock)
    const costPrice = Number(row.costPrice)
    return {
      itemId: row.itemId,
      itemName: row.itemName,
      sku: row.sku || '-',
      categoryName: row.categoryName || 'Uncategorized',
      // Quantities, not money: a stock level keeps its own scale and is never
      // rounded at the currency's decimals.
      currentStock: Math.round(currentStock * 1000) / 1000,
      minStock: Math.round(minStock * 1000) / 1000,
      // Money: rounded at the tenant's currency decimals.
      costPrice: moneyNumber(costPrice, currency),
      sellingPrice: moneyNumber(row.sellingPrice ?? 0, currency),
      stockValue: moneyNumber(mulMoney(toAmountText(costPrice), toAmountText(currentStock), currency), currency),
      belowReorder: currentStock <= minStock && minStock > 0,
    }
  })

  if (filters.belowReorder) {
    result = result.filter((r: { belowReorder: boolean }) => r.belowReorder)
  }

  return result
}

export async function getStockMovement(
  db: DbInstance,
  tenantId: string,
  filters: { fromDate: string; toDate: string; itemId?: string; movementType?: string },
  scope: BranchScope
) {
  const conditions = [
    eq(stockMovements.tenantId, tenantId),
    gte(stockMovements.createdAt, new Date(filters.fromDate)),
    lte(stockMovements.createdAt, new Date(filters.toDate + 'T23:59:59')),
  ]

  // The branch the movement happened at, not the branch of the stock
  // location of today (station 1.8). The scope of the person narrows it
  // (station 1.9b, B2).
  const scoped = branchFilter(scope, stockMovements.branchId)
  if (scoped) conditions.push(scoped)

  if (filters.itemId) {
    conditions.push(eq(stockMovements.itemId, filters.itemId))
  }
  if (filters.movementType) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    conditions.push(eq(stockMovements.type, filters.movementType as any))
  }

  const data = await db.select({
    id: stockMovements.id,
    date: stockMovements.createdAt,
    itemId: stockMovements.itemId,
    itemName: items.name,
    sku: items.sku,
    type: stockMovements.type,
    quantity: stockMovements.quantity,
    referenceType: stockMovements.referenceType,
    referenceId: stockMovements.referenceId,
    notes: stockMovements.notes,
  })
    .from(stockMovements)
    .leftJoin(items, and(eq(stockMovements.itemId, items.id), eq(items.tenantId, tenantId)))
    .where(and(...conditions))
    .orderBy(desc(stockMovements.createdAt))
    .limit(500)

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return data.map((row: any) => ({
    id: row.id,
    date: row.date,
    itemName: row.itemName || 'Unknown',
    sku: row.sku || '-',
    type: row.type,
    qtyIn: row.type === 'in' ? Math.abs(Number(row.quantity)) : (row.type === 'adjustment' && Number(row.quantity) > 0 ? Number(row.quantity) : 0),
    qtyOut: row.type === 'out' ? Math.abs(Number(row.quantity)) : (row.type === 'adjustment' && Number(row.quantity) < 0 ? Math.abs(Number(row.quantity)) : 0),
    adjustment: row.type === 'adjustment' ? Number(row.quantity) : 0,
    referenceType: row.referenceType || '-',
    referenceId: row.referenceId,
    notes: row.notes,
  }))
}

export async function getPurchaseSummary(
  db: DbInstance,
  tenantId: string,
  filters: { fromDate: string; toDate: string; groupBy?: 'supplier' | 'month' },
  currency: string,
  scope: BranchScope
) {
  const { fromDate, toDate, groupBy = 'month' } = filters

  // Totals
  const [totals] = await db.select({
    totalPurchases: sql<string>`COALESCE(SUM(CASE WHEN ${purchases.isReturn} = false THEN CAST(${purchases.total} AS numeric) ELSE 0 END), 0)`,
    totalReturns: sql<string>`COALESCE(SUM(CASE WHEN ${purchases.isReturn} = true THEN CAST(${purchases.total} AS numeric) ELSE 0 END), 0)`,
    orderCount: sql<number>`COUNT(CASE WHEN ${purchases.isReturn} = false THEN 1 END)::int`,
  })
    .from(purchases)
    .where(and(
      eq(purchases.tenantId, tenantId),
      gte(purchases.createdAt, new Date(fromDate)),
      lte(purchases.createdAt, new Date(toDate + 'T23:59:59')),
      sql`${purchases.status} NOT IN ('cancelled', 'draft')`,
      // The purchase carries the branch it was made at, so the scope of the
      // person is the filter of the rows (station 1.9b, B2).
      branchFilter(scope, purchases.branchId),
    ))

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let groupExpr: any
  let groupLabel: string

  if (groupBy === 'supplier') {
    groupExpr = sql`COALESCE(${suppliers.name}, 'Unknown')`
    groupLabel = 'Supplier'
  } else {
    groupExpr = sql`TO_CHAR(${purchases.createdAt}, 'YYYY-MM')`
    groupLabel = 'Month'
  }

  const grouped = await db.select({
    group: groupExpr.as('group_key'),
    totalPurchases: sql<string>`COALESCE(SUM(CASE WHEN ${purchases.isReturn} = false THEN CAST(${purchases.total} AS numeric) ELSE 0 END), 0)`,
    totalReturns: sql<string>`COALESCE(SUM(CASE WHEN ${purchases.isReturn} = true THEN CAST(${purchases.total} AS numeric) ELSE 0 END), 0)`,
    orderCount: sql<number>`COUNT(CASE WHEN ${purchases.isReturn} = false THEN 1 END)::int`,
  })
    .from(purchases)
    .leftJoin(suppliers, and(eq(purchases.supplierId, suppliers.id), eq(suppliers.tenantId, tenantId)))
    .where(and(
      eq(purchases.tenantId, tenantId),
      gte(purchases.createdAt, new Date(fromDate)),
      lte(purchases.createdAt, new Date(toDate + 'T23:59:59')),
      sql`${purchases.status} NOT IN ('cancelled', 'draft')`,
      // The purchase carries the branch it was made at, so the scope of the
      // person is the filter of the rows (station 1.9b, B2).
      branchFilter(scope, purchases.branchId),
    ))
    .groupBy(groupExpr)
    .orderBy(groupExpr)

  return {
    summary: {
      totalPurchases: moneyNumber(totals.totalPurchases, currency),
      totalReturns: moneyNumber(totals.totalReturns, currency),
      netPurchases: moneyNumber(subMoney(totals.totalPurchases, totals.totalReturns, currency), currency),
      orderCount: totals.orderCount,
    },
    groupLabel,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    data: grouped.map((row: any) => ({
      group: row.group,
      totalPurchases: moneyNumber(row.totalPurchases, currency),
      totalReturns: moneyNumber(row.totalReturns, currency),
      netPurchases: moneyNumber(subMoney(row.totalPurchases, row.totalReturns, currency), currency),
      orderCount: row.orderCount,
    })),
  }
}

export async function getPurchaseBySupplier(
  db: DbInstance,
  tenantId: string,
  filters: { fromDate: string; toDate: string },
  currency: string,
  scope: BranchScope
) {
  // Round each purchase to the tenant's currency scale before subtracting, so
  // the report's outstanding matches purchaseBalanceDue (e.g. in SAR,
  // 10.006 - 10.004 computes 10.01 - 10.00 = 0.01, not 0.002).
  const scale = currencyDecimals(currency)
  const data = await db.select({
    supplierId: purchases.supplierId,
    supplierName: sql<string>`COALESCE(${suppliers.name}, 'Unknown')`,
    orderCount: sql<number>`COUNT(CASE WHEN ${purchases.isReturn} = false THEN 1 END)::int`,
    totalAmount: sql<string>`COALESCE(SUM(CASE WHEN ${purchases.isReturn} = false THEN CAST(${purchases.total} AS numeric) ELSE 0 END), 0)`,
    outstanding: sql<string>`COALESCE(SUM(GREATEST(ROUND(CAST(${purchases.total} AS numeric), ${sql.raw(String(scale))}) - ROUND(CAST(${purchases.paidAmount} AS numeric), ${sql.raw(String(scale))}), 0)) FILTER (WHERE NOT ${purchases.isReturn}), 0)`,
    lastPurchaseDate: sql<string>`MAX(${purchases.createdAt})`,
  })
    .from(purchases)
    .leftJoin(suppliers, and(eq(purchases.supplierId, suppliers.id), eq(suppliers.tenantId, tenantId)))
    .where(and(
      eq(purchases.tenantId, tenantId),
      gte(purchases.createdAt, new Date(filters.fromDate)),
      lte(purchases.createdAt, new Date(filters.toDate + 'T23:59:59')),
      sql`${purchases.status} NOT IN ('cancelled', 'draft')`,
      // The purchase carries the branch it was made at, so the scope of the
      // person is the filter of the rows (station 1.9b, B2).
      branchFilter(scope, purchases.branchId),
    ))
    .groupBy(purchases.supplierId, suppliers.name)
    .orderBy(sql`SUM(CASE WHEN ${purchases.isReturn} = false THEN CAST(${purchases.total} AS numeric) ELSE 0 END) DESC`)

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return data.map((row: any) => ({
    supplierId: row.supplierId,
    supplierName: row.supplierName,
    orderCount: row.orderCount,
    totalAmount: moneyNumber(row.totalAmount, currency),
    outstanding: moneyNumber(row.outstanding, currency),
    lastPurchaseDate: utcTimestampToIso(row.lastPurchaseDate),
  }))
}

export async function getItemProfitability(
  db: DbInstance,
  tenantId: string,
  filters: SalesDates & { categoryId?: string },
  currency: string,
  scope: BranchScope
) {
  const { start, endExclusive } = salesPeriod(filters)
  const conditions = [
    eq(saleItems.tenantId, tenantId),
    gte(sales.createdAt, start),
    lt(sales.createdAt, endExclusive),
    sql`${sales.status} != 'void'`,
    eq(sales.isReturn, false),
    // The sale carries the branch it was made at, so the scope of the person
    // is the filter of the rows (station 1.9b, B2).
    branchFilter(scope, sales.branchId),
  ]
  if (filters.categoryId) {
    conditions.push(eq(items.categoryId, filters.categoryId))
  }

  const data = await db.select({
    itemId: saleItems.itemId,
    itemName: saleItems.itemName,
    sku: items.sku,
    costPrice: items.costPrice,
    sellingPrice: items.sellingPrice,
    qtySold: sql<string>`SUM(CAST(${saleItems.quantity} AS numeric))`,
    totalRevenue: sql<string>`SUM(CAST(${saleItems.total} AS numeric))`,
  })
    .from(saleItems)
    .innerJoin(sales, and(eq(saleItems.saleId, sales.id), eq(sales.tenantId, tenantId)))
    .leftJoin(items, and(eq(saleItems.itemId, items.id), eq(items.tenantId, tenantId)))
    .where(and(...conditions,
      // Station 5.2: a dedicated service_charge line is not merchandise.
      sql`(${saleItems.lineKind} IS NULL OR ${saleItems.lineKind} <> 'service_charge')`))
    .groupBy(saleItems.itemId, saleItems.itemName, items.sku, items.costPrice, items.sellingPrice)
    .orderBy(sql`SUM(CAST(${saleItems.total} AS numeric)) DESC`)

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return data.map((row: any) => {
    const costPrice = Number(row.costPrice) || 0
    const sellingPrice = Number(row.sellingPrice) || 0
    const qtySold = Number(row.qtySold)
    const totalRevenue = Number(row.totalRevenue)
    // Money: the cost of the sold quantity and the profit on it are exact sums and
    // differences, rounded once at the tenant's currency decimals.
    const totalCost = mulMoney(toAmountText(costPrice), toAmountText(qtySold), currency)
    const totalProfit = subMoney(totalRevenue, totalCost, currency)
    const totalRevenueMoney = moneyNumber(totalRevenue, currency)
    const totalCostMoney = moneyNumber(totalCost, currency)
    const totalProfitMoney = moneyNumber(totalProfit, currency)
    // A percentage, not money: it keeps two decimals and is never rounded at the
    // currency's decimals.
    const marginPercent = totalRevenueMoney > 0 ? (totalProfitMoney / totalRevenueMoney) * 100 : 0

    return {
      itemId: row.itemId,
      itemName: row.itemName,
      sku: row.sku || '-',
      costPrice: moneyNumber(costPrice, currency),
      sellingPrice: moneyNumber(sellingPrice, currency),
      marginPercent: Math.round(marginPercent * 100) / 100,
      // A quantity, not money.
      qtySold: Math.round(qtySold * 1000) / 1000,
      totalRevenue: totalRevenueMoney,
      totalCost: totalCostMoney,
      totalProfit: totalProfitMoney,
    }
  })
}

/**
 * The aging buckets of one supplier. The amounts are decimal text, so every bucket
 * sum stays exact and is rounded once, at the tenant's currency decimals.
 */
interface AgedPayableBucket {
  supplierName: string
  current: string
  days30: string
  days60: string
  days90Plus: string
  total: string
}

export async function getAgedPayables(
  db: DbInstance,
  tenantId: string,
  filters: { asOfDate?: string },
  currency: string,
  scope: BranchScope
) {
  const asOf = filters.asOfDate ? new Date(filters.asOfDate) : new Date()
  const asOfStr = asOf.toISOString().slice(0, 10)

  // Get all unpaid/partially-paid purchase invoices (not returns, not cancelled)
  const data = await db.select({
    id: purchases.id,
    purchaseNo: purchases.purchaseNo,
    supplierId: purchases.supplierId,
    supplierName: suppliers.name,
    total: purchases.total,
    paidAmount: purchases.paidAmount,
    status: purchases.status,
    createdAt: purchases.createdAt,
  })
    .from(purchases)
    .leftJoin(suppliers, and(eq(purchases.supplierId, suppliers.id), eq(suppliers.tenantId, tenantId)))
    .where(and(
      eq(purchases.tenantId, tenantId),
      eq(purchases.isReturn, false),
      ne(purchases.status, 'cancelled'),
      ne(purchases.status, 'paid'),
      ne(purchases.status, 'draft'),
      lte(purchases.createdAt, new Date(asOfStr + 'T23:59:59')),
      // The purchase carries the branch it was made at, so the scope of the
      // person is the filter of the rows (station 1.9b, B2).
      branchFilter(scope, purchases.branchId),
    ))
    .orderBy(purchases.createdAt)

  // Bucket by age
  const supplierMap = new Map<string, AgedPayableBucket>()

  const emptyBucket = (supplierName: string): AgedPayableBucket => ({
    supplierName,
    current: '0',
    days30: '0',
    days60: '0',
    days90Plus: '0',
    total: '0',
  })

  for (const row of data) {
    const outstanding = subMoney(row.total ?? 0, row.paidAmount ?? 0, currency)
    if (compareMoney(outstanding, 0, currency) <= 0) continue

    const invoiceDate = new Date(row.createdAt)
    const daysDiff = Math.floor((asOf.getTime() - invoiceDate.getTime()) / (1000 * 60 * 60 * 24))

    const suppId = row.supplierId || 'unknown'
    if (!supplierMap.has(suppId)) {
      supplierMap.set(suppId, emptyBucket(row.supplierName || 'Unknown'))
    }

    const entry = supplierMap.get(suppId)!
    entry.total = addMoney(entry.total, outstanding, currency)

    if (daysDiff <= 30) {
      entry.current = addMoney(entry.current, outstanding, currency)
    } else if (daysDiff <= 60) {
      entry.days30 = addMoney(entry.days30, outstanding, currency)
    } else if (daysDiff <= 90) {
      entry.days60 = addMoney(entry.days60, outstanding, currency)
    } else {
      entry.days90Plus = addMoney(entry.days90Plus, outstanding, currency)
    }
  }

  // Include JE-based payables (credit to AP for suppliers). A journal entry
  // carries no branch, so a scoped person may not read it: it would tell
  // them about the payables of the other branches (fail closed, 1.9b).
  const jePayables = scope.mode === 'company'
    ? await db.select({
        jeItemId: journalEntryItems.id,
        credit: journalEntryItems.credit,
        partyId: journalEntryItems.partyId,
        entryNumber: journalEntries.entryNumber,
        postingDate: journalEntries.postingDate,
      })
      .from(journalEntryItems)
      .innerJoin(journalEntries, and(eq(journalEntryItems.journalEntryId, journalEntries.id), eq(journalEntries.tenantId, tenantId)))
      .where(and(
        eq(journalEntryItems.tenantId, tenantId),
        eq(journalEntryItems.partyType, 'supplier'),
        eq(journalEntries.status, 'submitted'),
        sql`CAST(${journalEntryItems.credit} AS numeric) > 0`,
        sql`${journalEntries.postingDate} <= ${asOfStr}`,
      ))
    : []

  for (const je of jePayables) {
    if (!je.partyId) continue
    const creditAmount = je.credit ?? 0

    const [allocated] = await db.select({
      total: sql<string>`COALESCE(SUM(CAST(${paymentEntryReferences.allocatedAmount} AS numeric)), 0)`,
    })
      .from(paymentEntryReferences)
      .where(and(
        eq(paymentEntryReferences.tenantId, tenantId),
        eq(paymentEntryReferences.referenceType, 'journal_entry'),
        eq(paymentEntryReferences.referenceId, je.jeItemId),
      ))

    const allocatedAmount = allocated?.total ?? 0
    const outstanding = subMoney(creditAmount, allocatedAmount, currency)
    if (compareMoney(outstanding, 0, currency) <= 0) continue

    const jeDate = new Date(je.postingDate)
    const daysDiff = Math.floor((asOf.getTime() - jeDate.getTime()) / (1000 * 60 * 60 * 24))

    const suppId = je.partyId
    if (!supplierMap.has(suppId)) {
      // Fetch supplier name
      const [sup] = await db.select({ name: suppliers.name }).from(suppliers).where(and(eq(suppliers.id, suppId), eq(suppliers.tenantId, tenantId)))
      supplierMap.set(suppId, emptyBucket(sup?.name || 'Unknown'))
    }

    const entry = supplierMap.get(suppId)!
    entry.total = addMoney(entry.total, outstanding, currency)

    if (daysDiff <= 30) {
      entry.current = addMoney(entry.current, outstanding, currency)
    } else if (daysDiff <= 60) {
      entry.days30 = addMoney(entry.days30, outstanding, currency)
    } else if (daysDiff <= 90) {
      entry.days60 = addMoney(entry.days60, outstanding, currency)
    } else {
      entry.days90Plus = addMoney(entry.days90Plus, outstanding, currency)
    }
  }

  const buckets = Array.from(supplierMap.entries())

  const results = buckets.map(([supplierId, data]) => ({
    supplierId,
    supplierName: data.supplierName,
    current: moneyNumber(data.current, currency),
    days30: moneyNumber(data.days30, currency),
    days60: moneyNumber(data.days60, currency),
    days90Plus: moneyNumber(data.days90Plus, currency),
    total: moneyNumber(data.total, currency),
  }))

  // Sort by total descending
  results.sort((a, b) => b.total - a.total)

  // Calculate summary
  const summary = {
    current: moneyNumber(sumMoney(buckets.map(([, b]) => b.current), currency), currency),
    days30: moneyNumber(sumMoney(buckets.map(([, b]) => b.days30), currency), currency),
    days60: moneyNumber(sumMoney(buckets.map(([, b]) => b.days60), currency), currency),
    days90Plus: moneyNumber(sumMoney(buckets.map(([, b]) => b.days90Plus), currency), currency),
    total: moneyNumber(sumMoney(buckets.map(([, b]) => b.total), currency), currency),
    supplierCount: results.length,
  }

  return { data: results, summary, asOfDate: asOfStr }
}

export async function getReorderSuggestions(
  db: DbInstance,
  tenantId: string,
  filters: { warehouseId?: string; supplierId?: string },
  currency: string,
  scope: BranchScope
) {
  const conditions = [
    eq(warehouseStock.tenantId, tenantId),
    sql`CAST(${warehouseStock.currentStock} AS numeric) <= CAST(${warehouseStock.minStock} AS numeric)`,
    sql`CAST(${warehouseStock.minStock} AS numeric) > 0`,
  ]

  // The stock row reaches its branch through its stock location, so the
  // branch of the stock location is the filter (station 1.9b, B2 and B1a).
  const scoped = warehouseBranchFilter(scope, warehouses.branchId)
  if (scoped) conditions.push(scoped)

  if (filters.warehouseId) {
    conditions.push(eq(warehouseStock.warehouseId, filters.warehouseId))
  }

  const data = await db.select({
    itemId: items.id,
    itemName: items.name,
    itemSku: items.sku,
    categoryName: categories.name,
    supplierId: items.supplierId,
    supplierName: suppliers.name,
    warehouseId: warehouseStock.warehouseId,
    currentStock: warehouseStock.currentStock,
    minStock: warehouseStock.minStock,
    reorderQty: warehouseStock.reorderQty,
    costPrice: items.costPrice,
    leadTimeDays: items.leadTimeDays,
  })
    .from(warehouseStock)
    .innerJoin(items, and(eq(warehouseStock.itemId, items.id), eq(items.tenantId, tenantId)))
    // The stock location of the stock row carries its branch, so the join is
    // the way to the branch of the row (station 1.9b, B1a).
    .leftJoin(warehouses, and(eq(warehouseStock.warehouseId, warehouses.id), eq(warehouses.tenantId, tenantId)))
    .leftJoin(categories, and(eq(items.categoryId, categories.id), eq(categories.tenantId, tenantId)))
    .leftJoin(suppliers, and(eq(items.supplierId, suppliers.id), eq(suppliers.tenantId, tenantId)))
    .where(and(...conditions))
    .orderBy(sql`CAST(${warehouseStock.currentStock} AS numeric) - CAST(${warehouseStock.minStock} AS numeric)`)

  // Filter by supplier if specified
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let filtered: any[] = data
  if (filters.supplierId) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    filtered = data.filter((d: any) => d.supplierId === filters.supplierId)
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const results = filtered.map((row: any) => {
    const currentStock = Number(row.currentStock)
    const minStock = Number(row.minStock)
    const reorderQty = Number(row.reorderQty || 0)
    const costPrice = Number(row.costPrice)
    const suggestedQty = reorderQty > 0 ? reorderQty : Math.max(1, minStock - currentStock)

    return {
      itemId: row.itemId,
      itemName: row.itemName,
      itemSku: row.itemSku || '-',
      categoryName: row.categoryName || 'Uncategorized',
      supplierId: row.supplierId,
      supplierName: row.supplierName || 'No Supplier',
      warehouseId: row.warehouseId,
      // Quantities, not money: a stock level keeps its own scale.
      currentStock: Math.round(currentStock * 1000) / 1000,
      minStock: Math.round(minStock * 1000) / 1000,
      suggestedQty: Math.round(suggestedQty * 1000) / 1000,
      // Money: the estimated cost of the suggested quantity.
      estimatedCost: moneyNumber(mulMoney(toAmountText(costPrice), toAmountText(suggestedQty), currency), currency),
      leadTimeDays: row.leadTimeDays,
    }
  })

  // Group by supplier
  const supplierGroups = new Map<string, { supplierName: string; items: typeof results; totalCost: string }>()
  for (const item of results) {
    const key = item.supplierId || 'no-supplier'
    if (!supplierGroups.has(key)) {
      supplierGroups.set(key, { supplierName: item.supplierName, items: [], totalCost: '0' })
    }
    const group = supplierGroups.get(key)!
    group.items.push(item)
    group.totalCost = addMoney(group.totalCost, toAmountText(item.estimatedCost), currency)
  }

  const summary = {
    totalItemsBelowReorder: results.length,
    suppliersAffected: supplierGroups.size,
    estimatedReorderValue: moneyNumber(sumMoney(results.map((r) => toAmountText(r.estimatedCost)), currency), currency),
  }

  return {
    data: results,
    supplierGroups: Array.from(supplierGroups.entries()).map(([id, g]) => ({
      supplierId: id,
      supplierName: g.supplierName,
      items: g.items,
      totalCost: moneyNumber(g.totalCost, currency),
    })),
    summary,
  }
}
