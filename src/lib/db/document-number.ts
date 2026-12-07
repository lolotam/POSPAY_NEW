import { and, eq, sql } from 'drizzle-orm'
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core'
import {
  commissionPayouts, dealerPayments, employeeAdvances, layaways, payrollRuns, purchaseOrders,
  purchaseReceipts, purchaseRequisitions, purchases, salarySlips, salesOrders, supplierQuotations,
  vehicleImports, workOrders,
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
export const DOCUMENT_SERIES = {
  workOrder: {
    lockKey: 'work_order_',
    table: workOrders,
    numberColumn: workOrders.orderNo,
    tenantColumn: workOrders.tenantId,
    pad: 6,
    prefix: 'WO-',
  },
  // Caller passes `PO-YYYYMMDD-`
  purchaseOrder: {
    lockKey: 'purchase_order_',
    table: purchaseOrders,
    numberColumn: purchaseOrders.orderNo,
    tenantColumn: purchaseOrders.tenantId,
    pad: 3,
  },
  // The closing entries are not here: they take their number from the counter of the
  // day (station 1.9, K5), because a MAX() over the shifts depends on the rows the
  // session can see.
  // Caller passes `SO-YYYYMMDD-`
  salesOrder: {
    lockKey: 'sales_order_',
    table: salesOrders,
    numberColumn: salesOrders.orderNo,
    tenantColumn: salesOrders.tenantId,
    pad: 3,
  },
  // Caller passes `PI-YYYYMMDD-`
  purchaseInvoice: {
    lockKey: 'purchase_invoice_',
    table: purchases,
    numberColumn: purchases.purchaseNo,
    tenantColumn: purchases.tenantId,
    pad: 3,
  },
  // Caller passes `PR-YYYYMMDD-`. Same lock key as purchaseInvoice on purpose: both write purchases.purchaseNo.
  purchaseReturn: {
    lockKey: 'purchase_invoice_',
    table: purchases,
    numberColumn: purchases.purchaseNo,
    tenantColumn: purchases.tenantId,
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
 * The invoice series that take their number from a counter row instead of a MAX() over the
 * documents themselves (station 1.10).
 */
export type CounterSeries = 'INV' | 'RTN' | 'VS'

interface CounterSeriesConfig {
  lockKey: string
  prefix: string
  pad: number
}

/**
 * INV and VS share the `sales_invoice_` lock on purpose: both write sales.invoice_no. RTN has
 * its own lock, like the old numbering did.
 */
const COUNTER_SERIES: Record<CounterSeries, CounterSeriesConfig> = {
  INV: { lockKey: 'sales_invoice_', prefix: 'INV-', pad: 6 },
  RTN: { lockKey: 'sales_return_', prefix: 'RTN-', pad: 6 },
  VS: { lockKey: 'sales_invoice_', prefix: 'VS-', pad: 6 },
}

/**
 * Next invoice number of the series, taken from the per-tenant counter row.
 *
 * The advisory lock serialises the writers of the series (the same per-tenant key the old
 * MAX() based numbering used), then the counter row is bumped inside the same transaction:
 * `INSERT ... ON CONFLICT DO UPDATE SET last_value = document_counters.last_value + 1`.
 * The returned suffix is padded as text, so a number beyond the safe integer range stays
 * exact (no Number conversion).
 *
 * Pass the handle of the enclosing transaction and call this right before the INSERT of the
 * document, so a number is taken only when the write really happens.
 */
/**
 * The shift series that take their number from a counter row instead of a MAX() over
 * the shifts themselves (station 1.9, K5).
 *
 * The old numbering counted the rows the session could see, so a scoped session would
 * have counted only the shifts of its own branches and taken a number another branch
 * already has. The counter is taken per tenant and per day, and the number keeps the
 * format of today: the prefix, the day and the number.
 */
export type DailyCounterSeries = 'POS' | 'CLOSE'

interface DailyCounterSeriesConfig {
  lockKey: string
  prefix: string
  pad: number
}

/**
 * POS and CLOSE keep the lock key of the numbering they replace, so the writers of a
 * series stay serialised the same way.
 */
const DAILY_COUNTER_SERIES: Record<DailyCounterSeries, DailyCounterSeriesConfig> = {
  POS: { lockKey: 'pos_opening_entry_', prefix: 'POS-', pad: 3 },
  CLOSE: { lockKey: 'pos_closing_entry_', prefix: 'CLOSE-', pad: 3 },
}

/** The day of a date as YYYYMMDD, in the local time of the server (the format of today). */
export function counterDayStamp(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}${month}${day}`
}

/**
 * Next shift number of the series, taken from the per-tenant counter row of the day.
 *
 * The advisory lock serialises the writers of the series, then the counter row of the
 * day is bumped inside the same transaction: `INSERT ... ON CONFLICT DO UPDATE SET
 * last_value = document_counters.last_value + 1`. The returned suffix is padded as
 * text, so a number beyond the safe integer range stays exact.
 *
 * Pass the handle of the enclosing transaction and call this right before the INSERT
 * of the shift, so a number is taken only when the write really happens.
 */
export async function nextDailyCounterNumber(
  tx: Pick<TenantDb, 'execute'>,
  tenantId: string,
  series: DailyCounterSeries,
  date: Date
): Promise<string> {
  const config = DAILY_COUNTER_SERIES[series]
  if (!config) throw new Error('Unknown counter series')

  const day = counterDayStamp(date)
  const counterSeries = `${series}-${day}`

  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${config.lockKey}::text || ${tenantId}))`)

  const result = await tx.execute(sql`
    INSERT INTO document_counters (tenant_id, series, last_value)
    VALUES (${tenantId}, ${counterSeries}, 1)
    ON CONFLICT (tenant_id, series) DO UPDATE SET last_value = document_counters.last_value + 1
    RETURNING last_value::text
  `)

  const rows = (result as { rows?: Array<Record<string, unknown>> } | undefined)?.rows ?? []
  const value = rows[0]?.last_value
  if (value === undefined || value === null) {
    throw new Error(`Could not take the next ${series} number`)
  }

  return `${config.prefix}${day}-${String(value).padStart(config.pad, '0')}`
}

export async function nextCounterNumber(
  tx: DocumentNumberDb,
  tenantId: string,
  series: CounterSeries
): Promise<string> {
  const config = COUNTER_SERIES[series]
  if (!config) throw new Error('Unknown counter series')

  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${config.lockKey}::text || ${tenantId}))`)

  const result = await tx.execute(sql`
    INSERT INTO document_counters (tenant_id, series, last_value)
    VALUES (${tenantId}, ${series}, 1)
    ON CONFLICT (tenant_id, series) DO UPDATE SET last_value = document_counters.last_value + 1
    RETURNING last_value::text
  `)

  const rows = (result as { rows?: Array<Record<string, unknown>> } | undefined)?.rows ?? []
  const value = rows[0]?.last_value
  if (value === undefined || value === null) {
    throw new Error(`Could not take the next ${series} number`)
  }

  return `${config.prefix}${String(value).padStart(config.pad, '0')}`
}
