import { and, eq, sql } from 'drizzle-orm'
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core'
import {
  commissionPayouts, dealerPayments, employeeAdvances, layaways, payrollRuns, posClosingEntries, purchaseOrders,
  purchaseReceipts, purchaseRequisitions, purchases, salarySlips, sales, salesOrders, supplierQuotations,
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
  // Caller passes `CLOSE-YYYYMMDD-`
  posClosingEntry: {
    lockKey: 'pos_closing_entry_',
    table: posClosingEntries,
    numberColumn: posClosingEntries.entryNumber,
    tenantColumn: posClosingEntries.tenantId,
    pad: 3,
  },
  // Same lock key as the other sales invoice writers on purpose: they all write sales.invoiceNo.
  vehicleSaleInvoice: {
    lockKey: 'sales_invoice_',
    table: sales,
    numberColumn: sales.invoiceNo,
    tenantColumn: sales.tenantId,
    pad: 6,
    prefix: 'VS-',
  },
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
