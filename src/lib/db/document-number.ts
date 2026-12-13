import { and, eq, sql } from 'drizzle-orm'
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core'
import {
  commissionPayouts, dealerPayments, employeeAdvances, layaways, payrollRuns,
  purchaseReceipts, purchaseRequisitions, salarySlips, salesOrders, supplierQuotations,
  vehicleImports,
} from './schema'
import type { TenantDb } from './tenant-context'

// A tenant-scoped db or a transaction handle (db.transaction callbacks give the latter).
type DocumentNumberDb = Pick<TenantDb, 'select' | 'execute'>

interface DocumentSeries {
  lockKey: string
  table: PgTable
  numberColumn: PgColumn
  tenantColumn: PgColumn
  pad: number
  /** Fixed prefix. Date-based series omit it and receive the prefix per call. */
  prefix?: string
}

// Writers of the same column and prefix MUST share one entry (same lock key, same formula).
// Series on tables with branch RLS (WO, PO, PI, PR, HOLD, RO, ST, POS, CLOSE) are not here:
// they use document_counters via nextCounterNumber / nextDailyCounterNumber / nextYearlyCounterNumber (B26).
export const DOCUMENT_SERIES = {
  // Caller passes `SO-YYYYMMDD-`
  salesOrder: {
    lockKey: 'sales_order_',
    table: salesOrders,
    numberColumn: salesOrders.orderNo,
    tenantColumn: salesOrders.tenantId,
    pad: 3,
  },
  // Caller passes `PR-YYYYMMDD-`
  purchaseRequisition: {
    lockKey: 'purchase_requisition_',
    table: purchaseRequisitions,
    numberColumn: purchaseRequisitions.requisitionNo,
    tenantColumn: purchaseRequisitions.tenantId,
    pad: 3,
  },
  // Caller passes `GRN-YYYYMMDD-`
  purchaseReceipt: {
    lockKey: 'purchase_receipt_',
    table: purchaseReceipts,
    numberColumn: purchaseReceipts.receiptNo,
    tenantColumn: purchaseReceipts.tenantId,
    pad: 3,
  },
  employeeAdvance: {
    lockKey: 'employee_advance_',
    table: employeeAdvances,
    numberColumn: employeeAdvances.advanceNo,
    tenantColumn: employeeAdvances.tenantId,
    pad: 5,
    prefix: 'ADV-',
  },
  layaway: {
    lockKey: 'layaway_',
    table: layaways,
    numberColumn: layaways.layawayNo,
    tenantColumn: layaways.tenantId,
    pad: 6,
    prefix: 'LAY-',
  },
  commissionPayout: {
    lockKey: 'commission_payout_',
    table: commissionPayouts,
    numberColumn: commissionPayouts.payoutNo,
    tenantColumn: commissionPayouts.tenantId,
    pad: 6,
    prefix: 'PAY-',
  },
  // Caller passes `SQ-YYYYMMDD-`
  supplierQuotation: {
    lockKey: 'supplier_quotation_',
    table: supplierQuotations,
    numberColumn: supplierQuotations.quotationNo,
    tenantColumn: supplierQuotations.tenantId,
    pad: 3,
  },
  // Caller passes `IM-YYYYMMDD-`
  vehicleImport: {
    lockKey: 'vehicle_import_',
    table: vehicleImports,
    numberColumn: vehicleImports.importNo,
    tenantColumn: vehicleImports.tenantId,
    pad: 3,
  },
  // Caller passes `DP-YYYYMMDD-`
  dealerPayment: {
    lockKey: 'dealer_payment_',
    table: dealerPayments,
    numberColumn: dealerPayments.paymentNo,
    tenantColumn: dealerPayments.tenantId,
    pad: 3,
  },
  // Caller passes `PR-YYYY-MM-`
  payrollRun: {
    lockKey: 'payroll_run_',
    table: payrollRuns,
    numberColumn: payrollRuns.runNo,
    tenantColumn: payrollRuns.tenantId,
    pad: 2,
  },
  // Caller passes `SAL-YYYY-MM-`. Shared by the salary-slips and payroll-runs writers.
  salarySlip: {
    lockKey: 'salary_slip_',
    table: salarySlips,
    numberColumn: salarySlips.slipNo,
    tenantColumn: salarySlips.tenantId,
    pad: 3,
  },
} satisfies Record<string, DocumentSeries>

/**
 * Next per-tenant document number: `prefix` + zero-padded (highest numeric suffix + 1).
 *
 * The advisory lock serialises concurrent writers (SELECT ... FOR UPDATE locks nothing when no row
 * matches, and cannot be combined with an aggregate). The suffix is compared as a number, since
 * text MAX sticks at 999, and only digits after the exact prefix count (no LIKE: `_` is a wildcard).
 *
 * Pass the handle of the enclosing transaction and call this right before the INSERT, so the lock,
 * the read and the insert run on the same transaction.
 */
export async function nextDocumentNumber(
  tx: DocumentNumberDb,
  tenantId: string,
  series: DocumentSeries,
  prefix?: string
): Promise<string> {
  const numberPrefix = series.prefix ?? prefix
  if (!numberPrefix) throw new Error('Document series needs a prefix')

  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${series.lockKey}::text || ${tenantId}))`)

  const suffix = sql`substr(${series.numberColumn}, ${numberPrefix.length + 1}::int)`
  const [result] = await tx
    .select({ maxNum: sql<string>`COALESCE(MAX(CAST(${suffix} AS bigint)), 0)` })
    .from(series.table)
    .where(and(
      eq(series.tenantColumn, tenantId),
      sql`left(${series.numberColumn}, ${numberPrefix.length}::int) = ${numberPrefix}`,
      sql`${suffix} ~ '^[0-9]+$'`
    ))

  return `${numberPrefix}${String(Number(result?.maxNum ?? 0) + 1).padStart(series.pad, '0')}`
}

/**
 * Series that take their number from a per-tenant counter row instead of a MAX() over the
 * documents themselves (station 1.10, station 1.9b B26).
 */
export type CounterSeries = 'INV' | 'RTN' | 'VS' | 'WO' | 'HOLD' | 'RO' | 'STK'

interface CounterSeriesConfig {
  lockKey: string
  prefix: string
  pad: number
}

/**
 * INV and VS share the `sales_invoice_` lock on purpose: both write sales.invoice_no. RTN has
 * its own lock, like the old numbering did. WO, HOLD and RO keep the lock keys their old
 * MAX() numbering used.
 */
const COUNTER_SERIES: Record<CounterSeries, CounterSeriesConfig> = {
  INV: { lockKey: 'sales_invoice_', prefix: 'INV-', pad: 6 },
  RTN: { lockKey: 'sales_return_', prefix: 'RTN-', pad: 6 },
  VS: { lockKey: 'sales_invoice_', prefix: 'VS-', pad: 6 },
  WO: { lockKey: 'work_order_', prefix: 'WO-', pad: 6 },
  HOLD: { lockKey: 'held_sale_', prefix: 'HOLD-', pad: 4 },
  RO: { lockKey: 'restaurant_order_', prefix: 'RO-', pad: 6 },
  // The stock number of a vehicle. The inventory table carries branch RLS, so
  // the number comes from a counter row per company and not from a MAX() over
  // the rows of the table (B26).
  STK: { lockKey: 'vehicle_stock_', prefix: 'STK-', pad: 6 },
}

/**
 * Daily series that take their number from a counter row per tenant and day instead of
 * MAX() over branch-RLS-protected rows (station 1.9 K5, station 1.9b B26).
 */
export type DailyCounterSeries = 'POS' | 'CLOSE' | 'PO' | 'PI' | 'PR'

interface DailyCounterSeriesConfig extends CounterSeriesConfig {
  dayMode: 'local' | 'utc'
}

/**
 * POS and CLOSE keep local server calendar day (K5); PO, PI and PR keep UTC YYYYMMDD
 * matching their existing callers. PI and PR share `purchase_invoice_` lock on purchases.purchaseNo.
 */
const DAILY_COUNTER_SERIES: Record<DailyCounterSeries, DailyCounterSeriesConfig> = {
  POS: { lockKey: 'pos_opening_entry_', prefix: 'POS-', pad: 3, dayMode: 'local' },
  CLOSE: { lockKey: 'pos_closing_entry_', prefix: 'CLOSE-', pad: 3, dayMode: 'local' },
  PO: { lockKey: 'purchase_order_', prefix: 'PO-', pad: 3, dayMode: 'utc' },
  PI: { lockKey: 'purchase_invoice_', prefix: 'PI-', pad: 3, dayMode: 'utc' },
  PR: { lockKey: 'purchase_invoice_', prefix: 'PR-', pad: 3, dayMode: 'utc' },
}

/**
 * Yearly series that take their number from a counter row per tenant and year (B26).
 */
export type YearlyCounterSeries = 'ST'

const YEARLY_COUNTER_SERIES: Record<YearlyCounterSeries, CounterSeriesConfig> = {
  ST: { lockKey: 'stock_transfer_', prefix: 'ST', pad: 5 },
}

/** The day of a date as YYYYMMDD, in the local time of the server (the format of today). */
export function counterDayStamp(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}${month}${day}`
}

async function incrementCounter(
  tx: Pick<TenantDb, 'execute'>,
  tenantId: string,
  lockKey: string,
  counterSeries: string,
  label: string
): Promise<string> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}::text || ${tenantId}))`)

  const result = await tx.execute(sql`
    INSERT INTO document_counters (tenant_id, series, last_value)
    VALUES (${tenantId}, ${counterSeries}, 1)
    ON CONFLICT (tenant_id, series) DO UPDATE SET last_value = document_counters.last_value + 1
    RETURNING last_value::text
  `)

  const rows = (result as { rows?: Array<Record<string, unknown>> } | undefined)?.rows ?? []
  const value = rows[0]?.last_value
  if (value === undefined || value === null) {
    throw new Error(`Could not take the next ${label} number`)
  }
  return String(value)
}

export async function nextDailyCounterNumber(
  tx: Pick<TenantDb, 'execute'>,
  tenantId: string,
  series: DailyCounterSeries,
  date: Date
): Promise<string> {
  const config = DAILY_COUNTER_SERIES[series]
  if (!config) throw new Error('Unknown counter series')

  const day =
    config.dayMode === 'utc'
      ? date.toISOString().slice(0, 10).replace(/-/g, '')
      : counterDayStamp(date)
  const counterSeries = `${series}-${day}`
  const value = await incrementCounter(tx, tenantId, config.lockKey, counterSeries, series)

  return `${config.prefix}${day}-${value.padStart(config.pad, '0')}`
}

export async function nextYearlyCounterNumber(
  tx: Pick<TenantDb, 'execute'>,
  tenantId: string,
  series: YearlyCounterSeries,
  date: Date
): Promise<string> {
  const config = YEARLY_COUNTER_SERIES[series]
  if (!config) throw new Error('Unknown counter series')

  const year = String(date.getFullYear())
  const counterSeries = `${config.prefix}${year}`
  const value = await incrementCounter(tx, tenantId, config.lockKey, counterSeries, series)

  return `${config.prefix}${year}${value.padStart(config.pad, '0')}`
}

export async function nextCounterNumber(
  tx: DocumentNumberDb,
  tenantId: string,
  series: CounterSeries
): Promise<string> {
  const config = COUNTER_SERIES[series]
  if (!config) throw new Error('Unknown counter series')

  const value = await incrementCounter(tx, tenantId, config.lockKey, series, series)

  return `${config.prefix}${value.padStart(config.pad, '0')}`
}
