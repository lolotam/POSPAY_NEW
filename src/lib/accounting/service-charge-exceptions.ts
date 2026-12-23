// Station 5.2 (T079): the accountant-visible reconciliation report of the
// returns whose original service posting is missing or unusable.
//
// The source of truth is the return itself: a linked return with a stored
// servicePostingException marker is an exception whether or not a historical
// or current GL voucher exists. The GL refund voucher is read only as an
// optional reference, never as a join that could hide a row.

import { and, desc, eq, gte, inArray, isNotNull, lte, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { branches, glEntries, sales } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { isValidTimeZone } from '@/lib/branches/timezone'
import { FALLBACK_TIME_ZONE } from '@/i18n/formatting'
import { roundMoney, sumMoney } from '@/lib/money'
import { zonedDayBounds } from '@/lib/time/zoned-day-bounds'

/** One return that reverted service without usable original posting evidence. */
export interface ServiceChargeExceptionRow {
  /** The invoice the return answers. */
  originalSaleId: string | null
  originalInvoiceNumber: string | null
  /** The return that carried the exception marker. */
  returnId: string
  returnInvoiceNumber: string
  /** The civil day of the return in the timezone of the tenant. */
  returnDate: string
  branchId: string
  branchName: string | null
  currency: string
  /** The service stored on the original invoice. */
  originalServiceAmount: string
  /** The service this return actually reverted. */
  refundedServiceAmount: string
  /** Whether the historical evidence of the original posting was missing or unusable. */
  evidenceStatus: string | null
  /** How the return posted (or did not post) the reversed service. */
  postingBasis: string | null
  /** The stable machine-readable marker of the exception. */
  exceptionMarker: string
  /** The refund GL voucher of the return, when one exists. */
  returnVoucherNumber: string | null
  /** The status of the return itself. */
  status: string
}

export interface ServiceChargeExceptionSummary {
  count: number
  voidedCount: number
  originalServiceTotal: string
  reversedServiceTotal: string
}

export interface ServiceChargeExceptionReport {
  /** Effective exceptions: the return is not voided. */
  data: ServiceChargeExceptionRow[]
  /** Reversed (voided) return history kept apart from the effective list. */
  voided: ServiceChargeExceptionRow[]
  summary: ServiceChargeExceptionSummary
}

export interface ServiceChargeExceptionFilters {
  fromDate?: string
  toDate?: string
  branchId?: string | null
  currency: string
  timeZone?: string | null
}

export async function getServiceChargeExceptions(
  db: TenantDb,
  tenantId: string,
  filters: ServiceChargeExceptionFilters
): Promise<ServiceChargeExceptionReport> {
  const currency = filters.currency
  const requestedZone = filters.timeZone ?? FALLBACK_TIME_ZONE
  const timeZone = isValidTimeZone(requestedZone) ? requestedZone : FALLBACK_TIME_ZONE
  // The zone literal is written into the statement, not bound, because the
  // same expression is used in the select list: two bound parameters would be
  // read as two different values. It is checked as an IANA name first.
  const zoneLiteral = sql.raw(`'${timeZone.replace(/'/g, "''")}'`)
  const localCreatedAt = sql`((${sales.createdAt} AT TIME ZONE 'UTC') AT TIME ZONE ${zoneLiteral})`
  const returnDate = sql<string>`TO_CHAR(${localCreatedAt}, 'YYYY-MM-DD')`

  const originalSales = alias(sales, 'original_sales')

  const conditions = [
    eq(sales.tenantId, tenantId),
    eq(sales.isReturn, true),
    isNotNull(sales.servicePostingException),
  ]

  if (filters.fromDate) {
    conditions.push(gte(sales.createdAt, zonedDayBounds(filters.fromDate, filters.fromDate, timeZone).start))
  }
  if (filters.toDate) {
    conditions.push(lte(sales.createdAt, zonedDayBounds(filters.toDate, filters.toDate, timeZone).end))
  }
  if (filters.branchId) {
    conditions.push(eq(sales.branchId, filters.branchId))
  }

  const rows = await db
    .select({
      returnId: sales.id,
      returnInvoiceNumber: sales.invoiceNo,
      returnDate,
      returnStatus: sales.status,
      branchId: sales.branchId,
      branchName: branches.name,
      originalSaleId: sales.returnAgainst,
      originalInvoiceNumber: originalSales.invoiceNo,
      originalServiceAmount: originalSales.serviceAmount,
      refundedServiceAmount: sales.serviceAmount,
      evidenceStatus: sales.servicePostingEvidenceStatus,
      postingBasis: sales.serviceReturnPostingBasis,
      exceptionMarker: sales.servicePostingException,
    })
    .from(sales)
    .leftJoin(
      originalSales,
      and(eq(originalSales.tenantId, sales.tenantId), eq(originalSales.id, sales.returnAgainst))
    )
    .leftJoin(
      branches,
      and(eq(branches.tenantId, sales.tenantId), eq(branches.id, sales.branchId))
    )
    .where(and(...conditions))
    .orderBy(desc(sales.createdAt), desc(sales.id))

  // The return GL voucher is an optional reference: a return whose posting is
  // absent or disabled still appears above, with no voucher number.
  const returnIds = rows.map((row) => row.returnId)
  const voucherByReturn = new Map<string, string>()
  if (returnIds.length > 0) {
    const vouchers = await db
      .select({
        voucherId: glEntries.voucherId,
        voucherNumber: glEntries.voucherNumber,
      })
      .from(glEntries)
      .where(
        and(
          eq(glEntries.tenantId, tenantId),
          eq(glEntries.voucherType, 'refund'),
          inArray(glEntries.voucherId, returnIds),
          isNotNull(glEntries.voucherNumber)
        )
      )
    for (const voucher of vouchers) {
      if (!voucher.voucherNumber) continue
      if (!voucherByReturn.has(voucher.voucherId)) {
        voucherByReturn.set(voucher.voucherId, voucher.voucherNumber)
      }
    }
  }

  const mapped: ServiceChargeExceptionRow[] = rows.map((row) => ({
    originalSaleId: row.originalSaleId,
    originalInvoiceNumber: row.originalInvoiceNumber ?? null,
    returnId: row.returnId,
    returnInvoiceNumber: row.returnInvoiceNumber,
    returnDate: row.returnDate,
    branchId: row.branchId,
    branchName: row.branchName ?? null,
    currency,
    originalServiceAmount: roundMoney(row.originalServiceAmount ?? '0', currency),
    refundedServiceAmount: roundMoney(row.refundedServiceAmount ?? '0', currency),
    evidenceStatus: row.evidenceStatus,
    postingBasis: row.postingBasis,
    exceptionMarker: row.exceptionMarker ?? '',
    returnVoucherNumber: voucherByReturn.get(row.returnId) ?? null,
    status: row.returnStatus,
  }))

  // Existing financial-report semantics: a voided document is history, not an
  // effective amount. Keep the two lists apart and total the effective one.
  const effective = mapped.filter((row) => row.status !== 'void')
  const voided = mapped.filter((row) => row.status === 'void')

  // Several returns can answer the same original invoice; the original service
  // is one amount per invoice, while every return contributes its own reversal.
  const seenOriginals = new Set<string>()
  const uniqueOriginalServiceAmounts: string[] = []
  for (const row of effective) {
    if (row.originalSaleId !== null) {
      if (seenOriginals.has(row.originalSaleId)) continue
      seenOriginals.add(row.originalSaleId)
    }
    uniqueOriginalServiceAmounts.push(row.originalServiceAmount)
  }

  return {
    data: effective,
    voided,
    summary: {
      count: effective.length,
      voidedCount: voided.length,
      originalServiceTotal: sumMoney(uniqueOriginalServiceAmounts, currency),
      reversedServiceTotal: sumMoney(effective.map((row) => row.refundedServiceAmount), currency),
    },
  }
}
