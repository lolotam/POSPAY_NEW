// Business-type specific report logic

import { eq, and, sql, gte, lte, lt } from 'drizzle-orm'
import { workOrders, workOrderServices, workOrderParts, restaurantOrders, restaurantOrderItems, restaurantTables, sales, saleItems, items, categories, warehouses, serviceTypes } from '@/lib/db/schema'
import { branchFilter, warehouseBranchFilter, type BranchScope } from '@/lib/branches/scope'
import { addMoney, mulDivMoney, sumMoney } from '@/lib/money'
import { moneyNumber, moneyText, toAmountText } from '@/lib/utils/money-values'
import { salesPeriod, type SalesDates } from './sales-period'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbInstance = any

// ==================== AUTO SERVICE ====================

export async function getServiceRevenue(
  db: DbInstance,
  tenantId: string,
  filters: { fromDate: string; toDate: string },
  currency: string,
  scope: BranchScope
) {
  // Revenue by service (from work order services)
  //
  // The report groups the lines by the service type they carry: the lines
  // of the type "Oil Change" are one row, named after the type. A line
  // without a type is a row of its own, named after its own description:
  // a free-text line never joins the row of a type that carries the same
  // words.
  const serviceGroupKey = sql<string>`COALESCE('t:' || ${workOrderServices.serviceTypeId}::text, 'd:' || COALESCE(${workOrderServices.description}, ''))`
  const serviceGroupName = sql<string | null>`CASE WHEN ${workOrderServices.serviceTypeId} IS NOT NULL THEN COALESCE(${serviceTypes.name}, ${workOrderServices.description}) ELSE ${workOrderServices.description} END`

  const serviceData = await db.select({
    serviceName: serviceGroupName,
    // The key of the group tells a row of a service type from a row of a
    // free-text line: the first carries a type, the second a description.
    serviceKey: serviceGroupKey,
    jobCount: sql<number>`COUNT(DISTINCT ${workOrderServices.workOrderId})::int`,
    totalHours: sql<string>`COALESCE(SUM(CAST(${workOrderServices.hours} AS numeric)), 0)`,
    totalRevenue: sql<string>`COALESCE(SUM(CAST(${workOrderServices.amount} AS numeric)), 0)`,
  })
    .from(workOrderServices)
    .innerJoin(workOrders, eq(workOrderServices.workOrderId, workOrders.id))
    .leftJoin(
      serviceTypes,
      and(eq(workOrderServices.serviceTypeId, serviceTypes.id), eq(serviceTypes.tenantId, tenantId)),
    )
    .where(and(
      eq(workOrderServices.tenantId, tenantId),
      gte(workOrders.createdAt, new Date(filters.fromDate)),
      lte(workOrders.createdAt, new Date(filters.toDate + 'T23:59:59')),
      sql`${workOrders.status} NOT IN ('draft', 'cancelled')`,
      // The work order carries the branch it was made at, so the scope of the
      // person is the filter of the rows (station 1.9b, B2).
      branchFilter(scope, workOrders.branchId),
    ))
    .groupBy(serviceGroupKey, serviceGroupName)
    .orderBy(sql`SUM(CAST(${workOrderServices.amount} AS numeric)) DESC`)

  // Parts revenue
  const [partsTotal] = await db.select({
    totalRevenue: sql<string>`COALESCE(SUM(CAST(${workOrderParts.total} AS numeric)), 0)`,
  })
    .from(workOrderParts)
    .innerJoin(workOrders, eq(workOrderParts.workOrderId, workOrders.id))
    .where(and(
      eq(workOrderParts.tenantId, tenantId),
      gte(workOrders.createdAt, new Date(filters.fromDate)),
      lte(workOrders.createdAt, new Date(filters.toDate + 'T23:59:59')),
      sql`${workOrders.status} NOT IN ('draft', 'cancelled')`,
      // The work order carries the branch it was made at, so the scope of the
      // person is the filter of the rows (station 1.9b, B2).
      branchFilter(scope, workOrders.branchId),
    ))

  // Money: the service revenue is the exact sum of the service lines.
  const serviceRevenue = sumMoney(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (serviceData as any[]).map((r: any) => toAmountText(r.totalRevenue)),
    currency,
  )
  const partsRevenue = moneyText(partsTotal.totalRevenue, currency)

  return {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    services: serviceData.map((row: any) => ({
      description: row.serviceName || 'General Service',
      // A line without a service type is a free-text line, even when it
      // carries the name of a service type: the screen tells the two apart.
      isCustom: String(row.serviceKey ?? '').startsWith('d:'),
      jobCount: row.jobCount,
      // Labour hours, not money: they keep their own scale.
      totalHours: Math.round(Number(row.totalHours) * 100) / 100,
      totalRevenue: moneyNumber(row.totalRevenue, currency),
    })),
    totalServiceRevenue: moneyNumber(serviceRevenue, currency),
    totalPartsRevenue: moneyNumber(partsRevenue, currency),
    grandTotal: moneyNumber(addMoney(serviceRevenue, partsRevenue, currency), currency),
  }
}

export async function getTechnicianPerformance(
  db: DbInstance,
  tenantId: string,
  filters: { fromDate: string; toDate: string },
  currency: string,
  scope: BranchScope
) {
  const data = await db.select({
    technicianId: workOrders.assignedTo,
    technicianName: sql<string>`COALESCE(${workOrders.assignedToName}, 'Unassigned')`,
    jobsCompleted: sql<number>`COUNT(CASE WHEN ${workOrders.status} IN ('completed', 'invoiced') THEN 1 END)::int`,
    jobsTotal: sql<number>`COUNT(*)::int`,
    totalRevenue: sql<string>`COALESCE(SUM(CAST(${workOrders.total} AS numeric)), 0)`,
    avgJobValue: sql<string>`CASE WHEN COUNT(*) > 0 THEN SUM(CAST(${workOrders.total} AS numeric)) / COUNT(*) ELSE 0 END`,
  })
    .from(workOrders)
    .where(and(
      eq(workOrders.tenantId, tenantId),
      gte(workOrders.createdAt, new Date(filters.fromDate)),
      lte(workOrders.createdAt, new Date(filters.toDate + 'T23:59:59')),
      sql`${workOrders.status} NOT IN ('draft', 'cancelled')`,
      // The work order carries the branch it was made at, so the scope of the
      // person is the filter of the rows (station 1.9b, B2).
      branchFilter(scope, workOrders.branchId),
    ))
    .groupBy(workOrders.assignedTo, workOrders.assignedToName)
    .orderBy(sql`SUM(CAST(${workOrders.total} AS numeric)) DESC`)

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return data.map((row: any) => ({
    technicianId: row.technicianId,
    technicianName: row.technicianName,
    jobsCompleted: row.jobsCompleted,
    jobsTotal: row.jobsTotal,
    // A percentage, not money: it keeps its own scale.
    completionRate: row.jobsTotal > 0 ? Math.round((row.jobsCompleted / row.jobsTotal) * 100) : 0,
    totalRevenue: moneyNumber(row.totalRevenue, currency),
    avgJobValue: moneyNumber(row.avgJobValue, currency),
  }))
}

// ==================== RESTAURANT ====================

export async function getTableTurnover(
  db: DbInstance,
  tenantId: string,
  filters: { fromDate: string; toDate: string },
  currency: string,
  scope: BranchScope
) {
  const data = await db.select({
    tableId: restaurantOrders.tableId,
    splitOrderCount:sql<number>`count(*) filter(where ${restaurantOrders.splitMode} is not null)::int`,
    tableName: restaurantTables.name,
    tableCapacity: restaurantTables.capacity,
    orderCount: sql<number>`COUNT(*)::int`,
    totalRevenue: sql<string>`COALESCE(SUM(CAST(${restaurantOrders.total} AS numeric)), 0)`,
    avgOrderValue: sql<string>`CASE WHEN COUNT(*) > 0 THEN SUM(CAST(${restaurantOrders.total} AS numeric)) / COUNT(*) ELSE 0 END`,
    totalCustomers: sql<number>`COALESCE(SUM(${restaurantOrders.customerCount}), 0)::int`,
  })
    .from(restaurantOrders)
    .leftJoin(restaurantTables, eq(restaurantOrders.tableId, restaurantTables.id))
    .where(and(
      eq(restaurantOrders.tenantId, tenantId),
      gte(restaurantOrders.createdAt, new Date(filters.fromDate)),
      lte(restaurantOrders.createdAt, new Date(filters.toDate + 'T23:59:59')),
      sql`${restaurantOrders.status} != 'cancelled'`,
      eq(restaurantOrders.orderType, 'dine_in'),
      // The order carries the branch it was made at, so the scope of the
      // person is the filter of the rows (station 1.9b, B2).
      branchFilter(scope, restaurantOrders.branchId),
    ))
    .groupBy(restaurantOrders.tableId, restaurantTables.name, restaurantTables.capacity)
    .orderBy(sql`SUM(CAST(${restaurantOrders.total} AS numeric)) DESC`)

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return data.map((row: any) => ({
    tableId: row.tableId,
    splitOrderCount:row.splitOrderCount,
    tableName: row.tableName || 'Unknown',
    capacity: row.tableCapacity || 0,
    orderCount: row.orderCount,
    totalRevenue: moneyNumber(row.totalRevenue, currency),
    avgOrderValue: moneyNumber(row.avgOrderValue, currency),
    totalCustomers: row.totalCustomers,
    // Money: the revenue per seat is the revenue shared over the seats.
    revenuePerSeat: row.tableCapacity > 0
      ? moneyNumber(mulDivMoney(row.totalRevenue, 1, row.tableCapacity, currency), currency)
      : 0,
  }))
}

export async function getMenuPerformance(
  db: DbInstance,
  tenantId: string,
  filters: { fromDate: string; toDate: string },
  currency: string,
  scope: BranchScope
) {
  const data = await db.select({
    itemId: restaurantOrderItems.itemId,
    itemName: restaurantOrderItems.itemName,
    categoryName: categories.name,
    timesOrdered: sql<number>`SUM(${restaurantOrderItems.quantity})::int`,
    totalRevenue: sql<string>`COALESCE(SUM(${restaurantOrderItems.quantity} * CAST(${restaurantOrderItems.unitPrice} AS numeric)), 0)`,
    orderCount: sql<number>`COUNT(DISTINCT ${restaurantOrderItems.orderId})::int`,
  })
    .from(restaurantOrderItems)
    .innerJoin(restaurantOrders, eq(restaurantOrderItems.orderId, restaurantOrders.id))
    .leftJoin(items, and(eq(items.tenantId, tenantId),eq(restaurantOrderItems.itemId, items.id)))
    .leftJoin(categories, and(eq(categories.tenantId, tenantId), eq(items.categoryId, categories.id)))
    .where(and(
      eq(restaurantOrderItems.tenantId, tenantId),
      eq(restaurantOrders.tenantId, tenantId),
      sql`${restaurantOrderItems.quantity} > 0`,
      gte(restaurantOrders.createdAt, new Date(filters.fromDate)),
      lte(restaurantOrders.createdAt, new Date(filters.toDate + 'T23:59:59')),
      sql`${restaurantOrders.status} != 'cancelled'`,
      // The order carries the branch it was made at, so the scope of the
      // person is the filter of the rows (station 1.9b, B2).
      branchFilter(scope, restaurantOrders.branchId),
    ))
    .groupBy(restaurantOrderItems.itemId, restaurantOrderItems.itemName, categories.name)
    .orderBy(sql`SUM(${restaurantOrderItems.quantity} * CAST(${restaurantOrderItems.unitPrice} AS numeric)) DESC`)

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return data.map((row: any) => ({
    itemId: row.itemId,
    itemName: row.itemName,
    categoryName: row.categoryName || 'Uncategorized',
    timesOrdered: row.timesOrdered,
    totalRevenue: moneyNumber(row.totalRevenue, currency),
    orderCount: row.orderCount,
  }))
}

// ==================== SUPERMARKET ====================

export async function getCategorySales(
  db: DbInstance,
  tenantId: string,
  filters: SalesDates,
  currency: string,
  scope: BranchScope
) {
  const { start, endExclusive } = salesPeriod(filters)
  const data = await db.select({
    categoryId: categories.id,
    categoryName: sql<string>`COALESCE(${categories.name}, 'Uncategorized')`,
    itemCount: sql<number>`COUNT(DISTINCT ${saleItems.itemId})::int`,
    qtySold: sql<string>`COALESCE(SUM(CAST(${saleItems.quantity} AS numeric)), 0)`,
    totalRevenue: sql<string>`COALESCE(SUM(CAST(${saleItems.total} AS numeric)), 0)`,
  })
    .from(saleItems)
    .innerJoin(sales, and(eq(saleItems.saleId, sales.id), eq(sales.tenantId, tenantId)))
    .leftJoin(items, and(eq(saleItems.itemId, items.id), eq(items.tenantId, tenantId)))
    .leftJoin(categories, and(eq(items.categoryId, categories.id), eq(categories.tenantId, tenantId)))
    .where(and(
      eq(saleItems.tenantId, tenantId),
      // Station 5.2: a dedicated service_charge line is not merchandise.
      sql`(${saleItems.lineKind} IS NULL OR ${saleItems.lineKind} <> 'service_charge')`,
      gte(sales.createdAt, start),
      lt(sales.createdAt, endExclusive),
      sql`${sales.status} != 'void'`,
      eq(sales.isReturn, false),
      // The sale carries the branch it was made at, so the scope of the person
      // is the filter of the rows (station 1.9b, B2).
      branchFilter(scope, sales.branchId),
    ))
    .groupBy(categories.id, categories.name)
    .orderBy(sql`SUM(CAST(${saleItems.total} AS numeric)) DESC`)

  // Money: the grand total is the exact sum of the category revenues.
  const grandTotal = moneyNumber(
    sumMoney(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (data as any[]).map((r: any) => toAmountText(r.totalRevenue)),
      currency,
    ),
    currency,
  )

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return data.map((row: any) => {
    const totalRevenue = moneyNumber(row.totalRevenue, currency)

    return {
      categoryId: row.categoryId,
      categoryName: row.categoryName,
      itemCount: row.itemCount,
      // A quantity, not money.
      qtySold: Math.round(Number(row.qtySold) * 1000) / 1000,
      totalRevenue,
      // A percentage, not money: it keeps two decimals and is never rounded at the
      // currency's decimals.
      contribution: grandTotal > 0 ? Math.round((totalRevenue / grandTotal) * 10000) / 100 : 0,
    }
  })
}

export async function getItemVelocity(
  db: DbInstance,
  tenantId: string,
  filters: SalesDates,
  currency: string,
  scope: BranchScope
) {
  const { start, endExclusive } = salesPeriod(filters)
  // The stock of the item in the stock locations of the scope: the stock
  // of the whole company would tell a scoped person about the stock of the
  // other branches (station 1.9b, B2 and B1a).
  const stockScope = warehouseBranchFilter(scope, warehouses.branchId)

  // Get all items with their sales in the period
  const data = await db.select({
    itemId: items.id,
    itemName: items.name,
    sku: items.sku,
    categoryName: categories.name,
    currentStock: stockScope
      ? sql<string>`COALESCE((SELECT SUM(CAST(ws.current_stock AS numeric)) FROM warehouse_stock ws JOIN warehouses ON warehouses.id = ws.warehouse_id AND warehouses.tenant_id = ${tenantId} WHERE ws.item_id = ${items.id} AND ws.tenant_id = ${tenantId} AND ${stockScope}), 0)`
      : sql<string>`COALESCE((SELECT SUM(CAST(ws.current_stock AS numeric)) FROM warehouse_stock ws WHERE ws.item_id = ${items.id} AND ws.tenant_id = ${tenantId}), 0)`,
    qtySold: sql<string>`COALESCE(SUM(CASE WHEN ${sales.id} IS NOT NULL THEN CAST(${saleItems.quantity} AS numeric) ELSE 0 END), 0)`,
    totalRevenue: sql<string>`COALESCE(SUM(CASE WHEN ${sales.id} IS NOT NULL THEN CAST(${saleItems.total} AS numeric) ELSE 0 END), 0)`,
    daysSinceLastSale: sql<string>`EXTRACT(EPOCH FROM (NOW() - MAX(${sales.createdAt}))) / 86400`,
  })
    .from(items)
    .leftJoin(saleItems, and(eq(saleItems.itemId, items.id), eq(saleItems.tenantId, tenantId)))
    .leftJoin(sales, and(
      eq(saleItems.saleId, sales.id),
      eq(sales.tenantId, tenantId),
      gte(sales.createdAt, start),
      lt(sales.createdAt, endExclusive),
      sql`${sales.status} != 'void'`,
      eq(sales.isReturn, false),
      // The sale carries the branch it was made at, so the scope of the person
      // is the filter of the rows (station 1.9b, B2).
      branchFilter(scope, sales.branchId),
    ))
    .leftJoin(categories, and(eq(items.categoryId, categories.id), eq(categories.tenantId, tenantId)))
    .where(and(
      eq(items.tenantId, tenantId),
      eq(items.trackStock, true),
    ))
    .groupBy(items.id, items.name, items.sku, categories.name)
    .orderBy(sql`COALESCE(SUM(CAST(${saleItems.quantity} AS numeric)), 0) DESC`)
    .limit(200)

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return data.map((row: any) => {
    const qtySold = Number(row.qtySold)
    const currentStock = Number(row.currentStock)
    const rawDays = Number(row.daysSinceLastSale)
    // A day count, not money.
    const daysSinceLastSale = isNaN(rawDays) ? null : Math.floor(rawDays)

    let velocity: 'fast' | 'normal' | 'slow' | 'dead'
    if (qtySold > 50) velocity = 'fast'
    else if (qtySold > 10) velocity = 'normal'
    else if (qtySold > 0) velocity = 'slow'
    else velocity = 'dead'

    return {
      itemId: row.itemId,
      itemName: row.itemName,
      sku: row.sku || '-',
      categoryName: row.categoryName || 'Uncategorized',
      // Quantities, not money.
      currentStock: Math.round(currentStock * 1000) / 1000,
      qtySold: Math.round(qtySold * 1000) / 1000,
      totalRevenue: moneyNumber(row.totalRevenue, currency),
      daysSinceLastSale,
      velocity,
    }
  })
}
