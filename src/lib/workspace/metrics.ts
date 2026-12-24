// Server-side metric/chart/list registry for workspace blocks
// Each key maps to a validated DB query - prevents arbitrary queries

import { TenantDb } from '@/lib/db/tenant-context'
import {
  appointments, workOrders, insuranceEstimates, warehouseStock,
  items, customers, suppliers, purchaseOrders, sales,
  vehicles, warehouses, payments, saleItems, stockMovements,
} from '@/lib/db/schema'
import { eq, and, or, sql, desc } from 'drizzle-orm'
import { branchFilter, warehouseBranchFilter, type BranchScope } from '@/lib/branches/scope'
import { addMoney, compareMoney, roundMoney, subMoney } from '@/lib/money'
import { moneyText } from '@/lib/utils/money-values'
import { getChangeByDay } from '@/lib/reports/tender-amounts'
import {
  notLayawaySummaryRow,
  oneSummaryRowPerSale,
  readLayawaySummaryRows,
  readLayawaySummaryTenders,
} from '@/lib/layaways/summary-payment'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import type { Formatting } from '@/i18n/formatting'

// ==================== NUMBER CARD METRICS ====================

type MetricFn = (scope: BranchScope, db: TenantDb, tenantId: string) => Promise<number>

const METRICS: Record<string, MetricFn> = {
  today_appointments: async (scope, db, tenantId) => {
    const today = new Date().toISOString().split('T')[0]
    const [result] = await db
      .select({ count: sql<number>`COUNT(*)` })
      .from(appointments)
      .where(and(
        eq(appointments.tenantId, tenantId),
        eq(appointments.scheduledDate, today),
        or(
          eq(appointments.status, 'scheduled'),
          eq(appointments.status, 'confirmed'),
          eq(appointments.status, 'arrived'),
        ),
        branchFilter(scope, appointments.branchId),
      ))
    return Number(result?.count || 0)
  },

  draft_work_orders: async (scope, db, tenantId) => {
    const [result] = await db
      .select({ count: sql<number>`COUNT(*)` })
      .from(workOrders)
      .where(and(
        eq(workOrders.tenantId, tenantId),
        eq(workOrders.status, 'draft'),
        branchFilter(scope, workOrders.branchId),
      ))
    return Number(result?.count || 0)
  },

  pending_work_orders: async (scope, db, tenantId) => {
    const [result] = await db
      .select({ count: sql<number>`COUNT(*)` })
      .from(workOrders)
      .where(and(
        eq(workOrders.tenantId, tenantId),
        or(
          eq(workOrders.status, 'in_progress'),
          eq(workOrders.status, 'confirmed'),
        ),
        branchFilter(scope, workOrders.branchId),
      ))
    return Number(result?.count || 0)
  },

  pending_estimates: async (scope, db, tenantId) => {
    const [result] = await db
      .select({ count: sql<number>`COUNT(*)` })
      .from(insuranceEstimates)
      .leftJoin(warehouses, and(eq(insuranceEstimates.warehouseId, warehouses.id), eq(warehouses.tenantId, tenantId)))
      .where(and(
        eq(insuranceEstimates.tenantId, tenantId),
        or(
          eq(insuranceEstimates.status, 'submitted'),
          eq(insuranceEstimates.status, 'under_review'),
        ),
        warehouseBranchFilter(scope, warehouses.branchId),
      ))
    return Number(result?.count || 0)
  },

  low_stock_items: async (scope, db, tenantId) => {
    try {
      const [result] = await db
        .select({ count: sql<number>`COUNT(DISTINCT ${warehouseStock.itemId})` })
        .from(warehouseStock)
        .innerJoin(items, and(eq(items.id, warehouseStock.itemId), eq(items.tenantId, tenantId)))
        .leftJoin(warehouses, and(eq(warehouseStock.warehouseId, warehouses.id), eq(warehouses.tenantId, tenantId)))
        .where(and(
          eq(warehouseStock.tenantId, tenantId),
          eq(items.isActive, true),
          eq(items.trackStock, true),
          sql`CAST(${warehouseStock.currentStock} AS DECIMAL) <= CAST(${warehouseStock.minStock} AS DECIMAL)`,
          warehouseBranchFilter(scope, warehouses.branchId),
        ))
      return Number(result?.count || 0)
    } catch {
      return 0
    }
  },

  total_items: async (_scope, db, tenantId) => {
    const [result] = await db
      .select({ count: sql<number>`COUNT(*)` })
      .from(items)
      .where(and(eq(items.tenantId, tenantId), eq(items.isActive, true)))
    return Number(result?.count || 0)
  },

  total_customers: async (_scope, db, tenantId) => {
    const [result] = await db
      .select({ count: sql<number>`COUNT(*)` })
      .from(customers)
      .where(eq(customers.tenantId, tenantId))
    return Number(result?.count || 0)
  },

  today_sales_count: async (scope, db, tenantId) => {
    const today = new Date().toISOString().split('T')[0]
    const [result] = await db
      .select({ count: sql<number>`COUNT(*)` })
      .from(sales)
      .where(and(
        eq(sales.tenantId, tenantId),
        sql`DATE(${sales.createdAt}) = ${today}`,
        eq(sales.status, 'completed'),
        branchFilter(scope, sales.branchId),
      ))
    return Number(result?.count || 0)
  },

  today_sales_total: async (scope, db, tenantId) => {
    const today = new Date().toISOString().split('T')[0]
    const [result] = await db
      .select({ total: sql<number>`COALESCE(SUM(CAST(${sales.total} AS DECIMAL)), 0)` })
      .from(sales)
      .where(and(
        eq(sales.tenantId, tenantId),
        sql`DATE(${sales.createdAt}) = ${today}`,
        eq(sales.status, 'completed'),
        branchFilter(scope, sales.branchId),
      ))
    return Number(result?.total || 0)
  },

  month_sales_total: async (scope, db, tenantId) => {
    const now = new Date()
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).toISOString().split('T')[0]
    const [result] = await db
      .select({ total: sql<number>`COALESCE(SUM(CAST(${sales.total} AS DECIMAL)), 0)` })
      .from(sales)
      .where(and(
        eq(sales.tenantId, tenantId),
        sql`DATE(${sales.createdAt}) >= ${startOfMonth}`,
        eq(sales.status, 'completed'),
        branchFilter(scope, sales.branchId),
      ))
    return Number(result?.total || 0)
  },

  total_suppliers: async (_scope, db, tenantId) => {
    const [result] = await db
      .select({ count: sql<number>`COUNT(*)` })
      .from(suppliers)
      .where(and(eq(suppliers.tenantId, tenantId), eq(suppliers.isActive, true)))
    return Number(result?.count || 0)
  },

  pending_purchase_orders: async (scope, db, tenantId) => {
    const [result] = await db
      .select({ count: sql<number>`COUNT(*)` })
      .from(purchaseOrders)
      .where(and(
        eq(purchaseOrders.tenantId, tenantId),
        or(
          eq(purchaseOrders.status, 'draft'),
          eq(purchaseOrders.status, 'submitted'),
          eq(purchaseOrders.status, 'confirmed'),
        ),
        branchFilter(scope, purchaseOrders.branchId),
      ))
    return Number(result?.count || 0)
  },

  total_vehicles: async (_scope, db, tenantId) => {
    const [result] = await db
      .select({ count: sql<number>`COUNT(*)` })
      .from(vehicles)
      .where(eq(vehicles.tenantId, tenantId))
    return Number(result?.count || 0)
  },

  total_warehouses: async (scope, db, tenantId) => {
    const [result] = await db
      .select({ count: sql<number>`COUNT(*)` })
      .from(warehouses)
      .where(and(
        eq(warehouses.tenantId, tenantId),
        eq(warehouses.isActive, true),
        branchFilter(scope, warehouses.branchId),
      ))
    return Number(result?.count || 0)
  },
}

export function getMetricKeys(): string[] {
  return Object.keys(METRICS)
}

export async function fetchMetric(scope: BranchScope, db: TenantDb, key: string, tenantId: string): Promise<number | null> {
  const fn = METRICS[key]
  if (!fn) return null
  return fn(scope, db, tenantId)
}

export async function fetchMetrics(scope: BranchScope, db: TenantDb, keys: string[], tenantId: string): Promise<Record<string, { value: number }>> {
  const results: Record<string, { value: number }> = {}
  await Promise.all(
    keys.map(async (key) => {
      const value = await fetchMetric(scope, db, key, tenantId)
      if (value !== null) {
        results[key] = { value }
      }
    }),
  )
  return results
}

// ==================== CHART DATA ====================

interface ChartResult {
  labels: string[]
  datasets: Array<{
    label: string
    data: number[]
    colors?: string[]
  }>
}

/**
 * The presentation of a chart.
 *
 * The chart builds its own labels: the names of the days and of the months
 * come from the shared formatting layer, and the words of the first party
 * (the name of a dataset, the name of a status, the name of a payment
 * method) come from the workspace namespace of the language of the screen.
 *
 * A caller without a presentation keeps the labels it always had: the
 * English names of the days and of the months, and the English words of the
 * first party. The values themselves never change: the chart draws the raw
 * points it was given.
 */
export interface ChartPresentation {
  /** The formatting of the screen: the names of the days and of the months. */
  readonly formatting?: Formatting
  /**
   * A word of the workspace namespace, by its path.
   *
   * The word of a path the language does not name is the path itself, so
   * the caller can tell a missing word from a real one.
   */
  readonly t?: (path: string) => string
}

/**
 * The word of the first party, or the legacy word when the language does not
 * name it.
 */
function word(
  presentation: ChartPresentation | undefined,
  path: string,
  legacy: string,
): string {
  const named = presentation?.t?.(path)
  if (!named || named === path) return legacy
  return named
}

// The scope narrows the branches of the chart (station 1.9b) and the
// tenant id decides the currency of the amounts (station 3.4).
type ChartFn = (
  scope: BranchScope,
  db: TenantDb,
  tenantId: string,
  presentation?: ChartPresentation,
) => Promise<ChartResult>

const CHARTS: Record<string, ChartFn> = {
  sales_last_7_days: async (scope, db, tenantId, presentation) => {
    const labels: string[] = []
    const data: number[] = []

    for (let i = 6; i >= 0; i--) {
      const d = new Date()
      d.setDate(d.getDate() - i)
      const dateStr = d.toISOString().split('T')[0]
      // The name of the day is the name of the day the query asks for: the
      // name is read from the business day itself, so it never moves with
      // the zone of the reader.
      const dayLabel = presentation?.formatting
        ? presentation.formatting.formatWeekday(dateStr, { style: 'short' })
        : d.toLocaleDateString('en', { weekday: 'short' })
      labels.push(dayLabel)

      const [result] = await db
        .select({ total: sql<number>`COALESCE(SUM(CAST(${sales.total} AS DECIMAL)), 0)` })
        .from(sales)
        .where(and(
          eq(sales.tenantId, tenantId),
          sql`DATE(${sales.createdAt}) = ${dateStr}`,
          eq(sales.status, 'completed'),
          branchFilter(scope, sales.branchId),
        ))
      data.push(Number(result?.total || 0))
    }

    return {
      labels,
      datasets: [{ label: word(presentation, 'charts.datasets.sales', 'Sales'), data }],
    }
  },

  sales_by_payment_method: async (scope, db, tenantId, presentation) => {
    // Station 3.4: the currency of the tenant decides the decimals of every
    // amount of the chart. The default currency is only the fallback of a
    // tenant row that has none.
    const currency = presentation?.formatting?.context.currency ?? await getTenantCurrency(db, tenantId)

    const rows = await db
      .select({
        method: payments.method,
        total: sql<number>`COALESCE(SUM(CAST(${payments.amount} AS DECIMAL)), 0)`,
      })
      .from(payments)
      .innerJoin(sales, and(eq(payments.saleId, sales.id), eq(sales.tenantId, tenantId)))
      .where(and(
        eq(payments.tenantId, tenantId),
        sql`${payments.voidedAt} IS NULL`,
        // A summary of a layaway is not a tender: the money of the layaway
        // came in through its receipts, and the summary stands for them
        // (R06, R08).
        notLayawaySummaryRow(),
        branchFilter(scope, payments.branchId),
        branchFilter(scope, sales.branchId),
      ))
      .groupBy(payments.method)

    // The summaries of the layaways: the breakdown shows the receipts they
    // stand for, so the money of a layaway is counted once, by the receipt
    // that brought it in (R08).
    const summaryRows = await readLayawaySummaryRows(
      db,
      tenantId,
      {},
      [branchFilter(scope, payments.branchId), branchFilter(scope, sales.branchId)],
    )
    const summaryTenders = await readLayawaySummaryTenders(db, tenantId, summaryRows, currency)

    const totalsByMethod = new Map<string, string>()
    for (const row of rows) {
      totalsByMethod.set(row.method, moneyText(row.total, currency))
    }
    // The money of an invoice is added once: two rows of the same invoice
    // stand for the same money (fix round 3, P2-1).
    for (const summaryRow of oneSummaryRowPerSale(summaryRows)) {
      const tenders = summaryTenders.get(summaryRow.saleId)
      if (!tenders) continue
      for (const tender of tenders) {
        const current = totalsByMethod.get(tender.method) ?? moneyText('0', currency)
        totalsByMethod.set(tender.method, addMoney(current, tender.amount, currency))
      }
    }
    const mergedRows = [...totalsByMethod.entries()].map(([method, total]) => ({ method, total }))

    // Station 3.4: the cash is counted without the change the sales gave
    // back, with the rule of the shift engine.
    const changeByDay = await getChangeByDay(db, tenantId, {}, currency)
    let totalChange = roundMoney('0', currency)
    for (const change of changeByDay.values()) {
      totalChange = addMoney(totalChange, change, currency)
    }

    const labels = mergedRows.map((r) => {
      const m = r.method as string
      // The name of the payment method is a word of the first party: the
      // language of the screen names it when it knows the name.
      return word(
        presentation,
        `charts.paymentMethods.${m}`,
        m.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
      )
    })
    const data = mergedRows.map((r) => {
      const total = moneyText(r.total, currency)
      if (r.method !== 'cash' || compareMoney(totalChange, '0', currency) <= 0) {
        return Number(total)
      }
      const net = subMoney(total, totalChange, currency)
      return Number(compareMoney(net, '0', currency) < 0 ? 0 : net)
    })

    return {
      labels,
      datasets: [{
        label: word(presentation, 'charts.datasets.paymentMethods', 'Payment Methods'),
        data,
        colors: ['#3b82f6', '#22c55e', '#f59e0b', '#a855f7', '#ef4444'],
      }],
    }
  },

  work_orders_by_status: async (scope, db, tenantId, presentation) => {
    const rows = await db
      .select({
        status: workOrders.status,
        count: sql<number>`COUNT(*)`,
      })
      .from(workOrders)
      .where(and(eq(workOrders.tenantId, tenantId), branchFilter(scope, workOrders.branchId)))
      .groupBy(workOrders.status)

    const statusLabels: Record<string, string> = {
      draft: 'Draft',
      confirmed: 'Confirmed',
      in_progress: 'In Progress',
      completed: 'Completed',
      invoiced: 'Invoiced',
      cancelled: 'Cancelled',
    }
    const statusColors: Record<string, string> = {
      draft: '#94a3b8',
      confirmed: '#3b82f6',
      in_progress: '#f59e0b',
      completed: '#22c55e',
      invoiced: '#a855f7',
      cancelled: '#ef4444',
    }

    const labels = rows.map((r) => word(presentation, `blocks.status.${r.status}`, statusLabels[r.status] || r.status))
    const data = rows.map((r) => Number(r.count))
    const colors = rows.map((r) => statusColors[r.status] || '#94a3b8')

    return {
      labels,
      datasets: [{
        label: word(presentation, 'charts.datasets.workOrders', 'Work Orders'),
        data,
        colors,
      }],
    }
  },

  top_selling_items: async (scope, db, tenantId, presentation) => {
    const now = new Date()
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).toISOString().split('T')[0]

    const rows = await db
      .select({
        name: saleItems.itemName,
        qty: sql<number>`COALESCE(SUM(CAST(${saleItems.quantity} AS DECIMAL)), 0)`,
      })
      .from(saleItems)
      // P2 (1.9b regression): the join on the item dropped every sale line
      // without an item (the labour and service lines of a work order). The
      // join is not used by the query: the branch scope comes from the sale.
      .innerJoin(sales, and(eq(saleItems.saleId, sales.id), eq(sales.tenantId, tenantId)))
      .where(and(
        eq(saleItems.tenantId, tenantId),
        // Station 5.2: a dedicated service_charge line is not merchandise.
        sql`(${saleItems.lineKind} IS NULL OR ${saleItems.lineKind} <> 'service_charge')`,
        sql`DATE(${sales.createdAt}) >= ${startOfMonth}`,
        eq(sales.status, 'completed'),
        branchFilter(scope, sales.branchId),
      ))
      .groupBy(saleItems.itemName)
      .orderBy(sql`SUM(CAST(${saleItems.quantity} AS DECIMAL)) DESC`)
      .limit(10)

    return {
      labels: rows.map((r) => (r.name as string) || word(presentation, 'charts.unknown', 'Unknown')),
      datasets: [{
        label: word(presentation, 'charts.datasets.qtySold', 'Qty Sold'),
        data: rows.map((r) => Number(r.qty)),
      }],
    }
  },

  monthly_revenue: async (scope, db, tenantId, presentation) => {
    const labels: string[] = []
    const data: number[] = []

    for (let i = 5; i >= 0; i--) {
      const d = new Date()
      d.setMonth(d.getMonth() - i)
      const year = d.getFullYear()
      const month = d.getMonth() + 1

      const startDate = `${year}-${String(month).padStart(2, '0')}-01`
      // The name of the month is the name of the month the query asks for.
      const monthLabel = presentation?.formatting
        ? presentation.formatting.formatMonth(startDate, { style: 'short' })
        : d.toLocaleDateString('en', { month: 'short' })
      labels.push(monthLabel)
      const endD = new Date(year, month, 0) // last day of month
      const endDate = endD.toISOString().split('T')[0]

      const [result] = await db
        .select({ total: sql<number>`COALESCE(SUM(CAST(${sales.total} AS DECIMAL)), 0)` })
        .from(sales)
        .where(and(
          eq(sales.tenantId, tenantId),
          sql`DATE(${sales.createdAt}) >= ${startDate}`,
          sql`DATE(${sales.createdAt}) <= ${endDate}`,
          eq(sales.status, 'completed'),
          branchFilter(scope, sales.branchId),
        ))
      data.push(Number(result?.total || 0))
    }

    return {
      labels,
      datasets: [{ label: word(presentation, 'charts.datasets.revenue', 'Revenue'), data }],
    }
  },

  purchase_orders_by_status: async (scope, db, tenantId, presentation) => {
    const rows = await db
      .select({
        status: purchaseOrders.status,
        count: sql<number>`COUNT(*)`,
      })
      .from(purchaseOrders)
      .where(and(eq(purchaseOrders.tenantId, tenantId), branchFilter(scope, purchaseOrders.branchId)))
      .groupBy(purchaseOrders.status)

    const statusLabels: Record<string, string> = {
      draft: 'Draft',
      submitted: 'Submitted',
      confirmed: 'Confirmed',
      invoice_created: 'Invoice Created',
      cancelled: 'Cancelled',
    }
    const statusColors: Record<string, string> = {
      draft: '#94a3b8',
      submitted: '#3b82f6',
      confirmed: '#22c55e',
      invoice_created: '#a855f7',
      cancelled: '#ef4444',
    }

    return {
      labels: rows.map((r) => word(presentation, `blocks.status.${r.status}`, statusLabels[r.status] || r.status)),
      datasets: [{
        label: word(presentation, 'charts.datasets.purchaseOrders', 'Purchase Orders'),
        data: rows.map((r) => Number(r.count)),
        colors: rows.map((r) => statusColors[r.status] || '#94a3b8'),
      }],
    }
  },

  stock_value_by_warehouse: async (scope, db, tenantId, presentation) => {
    const rows = await db
      .select({
        warehouseName: warehouses.name,
        value: sql<number>`COALESCE(SUM(CAST(${warehouseStock.currentStock} AS DECIMAL) * CAST(${items.costPrice} AS DECIMAL)), 0)`,
      })
      .from(warehouseStock)
      .innerJoin(warehouses, and(
        eq(warehouses.id, warehouseStock.warehouseId),
        eq(warehouses.tenantId, tenantId),
      ))
      .innerJoin(items, and(eq(items.id, warehouseStock.itemId), eq(items.tenantId, tenantId)))
      .where(and(
        eq(warehouseStock.tenantId, tenantId),
        eq(items.isActive, true),
        eq(warehouses.isActive, true),
        warehouseBranchFilter(scope, warehouses.branchId),
      ))
      .groupBy(warehouses.name)

    return {
      labels: rows.map((r) => r.warehouseName),
      datasets: [{
        label: word(presentation, 'charts.datasets.stockValue', 'Stock Value'),
        data: rows.map((r) => Number(r.value)),
      }],
    }
  },
}

export function getChartKeys(): string[] {
  return Object.keys(CHARTS)
}

export async function fetchChartData(
  scope: BranchScope,
  db: TenantDb,
  key: string,
  tenantId: string,
  presentation?: ChartPresentation,
): Promise<ChartResult | null> {
  const fn = CHARTS[key]
  if (!fn) return null
  return fn(scope, db, tenantId, presentation)
}

// ==================== QUICK LISTS ====================

interface QuickListResult {
  title: string
  columns: Array<{ key: string; label: string; type?: string }>
  rows: Array<Record<string, unknown>>
  totalCount: number
}

type QuickListFn = (scope: BranchScope, db: TenantDb, limit: number, tenantId: string) => Promise<QuickListResult>

const QUICK_LISTS: Record<string, QuickListFn> = {
  recent_sales: async (scope, db, limit, tenantId) => {
    const rows = await db
      .select({
        id: sales.id,
        invoiceNo: sales.invoiceNo,
        customerName: sales.customerName,
        total: sales.total,
        status: sales.status,
        createdAt: sales.createdAt,
      })
      .from(sales)
      .where(and(eq(sales.tenantId, tenantId), branchFilter(scope, sales.branchId)))
      .orderBy(desc(sales.createdAt))
      .limit(limit)

    const [countResult] = await db
      .select({ count: sql<number>`COUNT(*)` })
      .from(sales)
      .where(and(eq(sales.tenantId, tenantId), branchFilter(scope, sales.branchId)))

    return {
      title: 'Recent Sales',
      columns: [
        { key: 'invoiceNo', label: 'Invoice #', type: 'text' },
        { key: 'customerName', label: 'Customer', type: 'text' },
        { key: 'total', label: 'Total', type: 'currency' },
        { key: 'status', label: 'Status', type: 'status' },
        { key: 'createdAt', label: 'Date', type: 'date' },
      ],
      rows: rows as unknown as Record<string, unknown>[],
      totalCount: Number(countResult?.count || 0),
    }
  },

  recent_work_orders: async (scope, db, limit, tenantId) => {
    const rows = await db
      .select({
        id: workOrders.id,
        orderNo: workOrders.orderNo,
        customerName: sql<string>`COALESCE(${workOrders.customerName}, ${customers.name}, 'Walk-in')`,
        vehiclePlate: sql<string>`COALESCE(${workOrders.vehiclePlate}, CONCAT(${vehicles.licensePlate}, ' ', ${vehicles.year}, ' ', ${vehicles.make}, ' ', ${vehicles.model}), '')`,
        status: workOrders.status,
        createdAt: workOrders.createdAt,
      })
      .from(workOrders)
      .leftJoin(customers, and(eq(workOrders.customerId, customers.id), eq(customers.tenantId, tenantId)))
      .leftJoin(vehicles, and(eq(workOrders.vehicleId, vehicles.id), eq(vehicles.tenantId, tenantId)))
      .where(and(eq(workOrders.tenantId, tenantId), branchFilter(scope, workOrders.branchId)))
      .orderBy(desc(workOrders.createdAt))
      .limit(limit)

    const [countResult] = await db
      .select({ count: sql<number>`COUNT(*)` })
      .from(workOrders)
      .where(and(eq(workOrders.tenantId, tenantId), branchFilter(scope, workOrders.branchId)))

    return {
      title: 'Recent Work Orders',
      columns: [
        { key: 'orderNo', label: 'Order #', type: 'text' },
        { key: 'customerName', label: 'Customer', type: 'text' },
        { key: 'vehiclePlate', label: 'Vehicle', type: 'text' },
        { key: 'status', label: 'Status', type: 'status' },
        { key: 'createdAt', label: 'Date', type: 'date' },
      ],
      rows: rows as unknown as Record<string, unknown>[],
      totalCount: Number(countResult?.count || 0),
    }
  },

  recent_customers: async (_scope, db, limit, tenantId) => {
    const rows = await db
      .select({
        id: customers.id,
        name: customers.name,
        phone: customers.phone,
        email: customers.email,
        createdAt: customers.createdAt,
      })
      .from(customers)
      .where(eq(customers.tenantId, tenantId))
      .orderBy(desc(customers.createdAt))
      .limit(limit)

    const [countResult] = await db.select({ count: sql<number>`COUNT(*)` }).from(customers)
      .where(eq(customers.tenantId, tenantId))

    return {
      title: 'Recent Customers',
      columns: [
        { key: 'name', label: 'Name', type: 'text' },
        { key: 'phone', label: 'Phone', type: 'text' },
        { key: 'email', label: 'Email', type: 'text' },
        { key: 'createdAt', label: 'Date', type: 'date' },
      ],
      rows: rows as unknown as Record<string, unknown>[],
      totalCount: Number(countResult?.count || 0),
    }
  },

  recent_purchase_orders: async (scope, db, limit, tenantId) => {
    const rows = await db
      .select({
        id: purchaseOrders.id,
        orderNo: purchaseOrders.orderNo,
        total: purchaseOrders.total,
        status: purchaseOrders.status,
        createdAt: purchaseOrders.createdAt,
      })
      .from(purchaseOrders)
      .where(and(eq(purchaseOrders.tenantId, tenantId), branchFilter(scope, purchaseOrders.branchId)))
      .orderBy(desc(purchaseOrders.createdAt))
      .limit(limit)

    const [countResult] = await db
      .select({ count: sql<number>`COUNT(*)` })
      .from(purchaseOrders)
      .where(and(eq(purchaseOrders.tenantId, tenantId), branchFilter(scope, purchaseOrders.branchId)))

    return {
      title: 'Recent Purchase Orders',
      columns: [
        { key: 'orderNo', label: 'PO #', type: 'text' },
        { key: 'total', label: 'Total', type: 'currency' },
        { key: 'status', label: 'Status', type: 'status' },
        { key: 'createdAt', label: 'Date', type: 'date' },
      ],
      rows: rows as unknown as Record<string, unknown>[],
      totalCount: Number(countResult?.count || 0),
    }
  },

  recent_estimates: async (scope, db, limit, tenantId) => {
    const rows = await db
      .select({
        id: insuranceEstimates.id,
        estimateNo: insuranceEstimates.estimateNo,
        status: insuranceEstimates.status,
        originalTotal: insuranceEstimates.originalTotal,
        createdAt: insuranceEstimates.createdAt,
      })
      .from(insuranceEstimates)
      .leftJoin(warehouses, and(eq(insuranceEstimates.warehouseId, warehouses.id), eq(warehouses.tenantId, tenantId)))
      .where(and(eq(insuranceEstimates.tenantId, tenantId), warehouseBranchFilter(scope, warehouses.branchId)))
      .orderBy(desc(insuranceEstimates.createdAt))
      .limit(limit)

    const [countResult] = await db
      .select({ count: sql<number>`COUNT(*)` })
      .from(insuranceEstimates)
      .leftJoin(warehouses, and(eq(insuranceEstimates.warehouseId, warehouses.id), eq(warehouses.tenantId, tenantId)))
      .where(and(eq(insuranceEstimates.tenantId, tenantId), warehouseBranchFilter(scope, warehouses.branchId)))

    return {
      title: 'Recent Estimates',
      columns: [
        { key: 'estimateNo', label: 'Estimate #', type: 'text' },
        { key: 'originalTotal', label: 'Total', type: 'currency' },
        { key: 'status', label: 'Status', type: 'status' },
        { key: 'createdAt', label: 'Date', type: 'date' },
      ],
      rows: rows as unknown as Record<string, unknown>[],
      totalCount: Number(countResult?.count || 0),
    }
  },

  recent_appointments: async (scope, db, limit, tenantId) => {
    const rows = await db
      .select({
        id: appointments.id,
        customerName: appointments.customerName,
        vehiclePlate: appointments.vehiclePlate,
        serviceName: appointments.serviceName,
        scheduledDate: appointments.scheduledDate,
        status: appointments.status,
      })
      .from(appointments)
      .where(and(eq(appointments.tenantId, tenantId), branchFilter(scope, appointments.branchId)))
      .orderBy(desc(appointments.scheduledDate))
      .limit(limit)

    const [countResult] = await db
      .select({ count: sql<number>`COUNT(*)` })
      .from(appointments)
      .where(and(eq(appointments.tenantId, tenantId), branchFilter(scope, appointments.branchId)))

    return {
      title: 'Recent Appointments',
      columns: [
        { key: 'customerName', label: 'Customer', type: 'text' },
        { key: 'vehiclePlate', label: 'Vehicle', type: 'text' },
        { key: 'serviceName', label: 'Service', type: 'text' },
        { key: 'scheduledDate', label: 'Date', type: 'date' },
        { key: 'status', label: 'Status', type: 'status' },
      ],
      rows: rows as unknown as Record<string, unknown>[],
      totalCount: Number(countResult?.count || 0),
    }
  },

  low_stock_items: async (scope, db, limit, tenantId) => {
    try {
      const rows = await db
        .select({
          id: items.id,
          name: items.name,
          currentStock: warehouseStock.currentStock,
          minStock: warehouseStock.minStock,
          warehouseName: warehouses.name,
        })
        .from(warehouseStock)
        .innerJoin(items, and(eq(items.id, warehouseStock.itemId), eq(items.tenantId, tenantId)))
        .innerJoin(warehouses, and(eq(warehouses.id, warehouseStock.warehouseId), eq(warehouses.tenantId, tenantId)))
        .where(and(
          eq(warehouseStock.tenantId, tenantId),
          eq(items.isActive, true),
          eq(items.trackStock, true),
          sql`CAST(${warehouseStock.minStock} AS DECIMAL) > 0`,
          sql`CAST(${warehouseStock.currentStock} AS DECIMAL) <= CAST(${warehouseStock.minStock} AS DECIMAL)`,
          sql`EXISTS (SELECT 1 FROM ${stockMovements} sm WHERE sm.item_id = ${items.id})`,
          warehouseBranchFilter(scope, warehouses.branchId),
        ))
        .limit(limit)

      return {
        title: 'Low Stock Items',
        columns: [
          { key: 'name', label: 'Item', type: 'text' },
          { key: 'currentStock', label: 'Stock', type: 'number' },
          { key: 'minStock', label: 'Min', type: 'number' },
          { key: 'warehouseName', label: 'Warehouse', type: 'text' },
        ],
        rows: rows as unknown as Record<string, unknown>[],
        totalCount: rows.length,
      }
    } catch {
      return { title: 'Low Stock Items', columns: [], rows: [], totalCount: 0 }
    }
  },
}

export function getQuickListKeys(): string[] {
  return Object.keys(QUICK_LISTS)
}

export async function fetchQuickListData(
  scope: BranchScope,
  db: TenantDb,
  key: string,
  limit: number,
  tenantId: string,
): Promise<QuickListResult | null> {
  const fn = QUICK_LISTS[key]
  if (!fn) return null
  return fn(scope, db, limit, tenantId)
}
