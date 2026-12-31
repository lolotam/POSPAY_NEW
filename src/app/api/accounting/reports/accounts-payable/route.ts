import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { purchases, purchasePayments, suppliers, journalEntryItems, journalEntries, paymentEntryReferences, paymentEntries } from '@/lib/db/schema'
import { and, sql, ne, eq, or, lte, isNotNull, isNull } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import { validateSearchParams } from '@/lib/validation/helpers'
import { agingReportQuerySchema } from '@/lib/validation/schemas/accounting'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { moneyNumber, moneyText, toAmountText } from '@/lib/utils/money-values'
import { addMoney, compareMoney, compareMoneyExact, subMoney, sumDecimals, sumMoney } from '@/lib/money'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { startOfNextDay } from '@/lib/sales/outstanding'

export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'viewAccounting')
    if (permError) return permError

    const parsed = validateSearchParams(request, agingReportQuerySchema)
    if (!parsed.success) return parsed.response
    const asOfDate = parsed.data.asOfDate || new Date().toISOString().split('T')[0]

    return await withTenant(session, async (db) => {
      // Station 1.9b, disposition C (B7): the accounts payable report has no
      // branch dimension, so a scoped person is refused before any read.
      requireCompanyScreen(scopeOf(session))

      const currency = await getTenantCurrency(db, session.user.tenantId)

      // The end of the reading of the report: the start of the next day,
      // exclusive, as a wall clock, the same border the receivable report uses.
      const asOfEnd = startOfNextDay(asOfDate)
      const negate = (value: string) => {
        const text = String(value).trim()
        return text.startsWith('-') ? text.slice(1) : `-${text}`
      }

      // Every purchase invoice of the company that existed on the day of the
      // report. The header of the invoice is not the filter: paidAmount and
      // status carry the money of today, and a payment that arrived after the
      // day of the report did not settle the invoice on that day.
      const unpaidPurchases = await db.select({
        purchaseId: purchases.id,
        purchaseNo: purchases.purchaseNo,
        purchaseDate: purchases.createdAt,
        supplierId: purchases.supplierId,
        supplierInvoiceNo: purchases.supplierInvoiceNo,
        total: purchases.total,
        paidAmount: purchases.paidAmount,
        status: purchases.status,
      })
        .from(purchases)
        .where(and(
          eq(purchases.tenantId, session.user.tenantId),
          ne(purchases.status, 'draft'),
          // A purchase that was cancelled after the day of the report was still
          // an open invoice on that day.
          or(ne(purchases.status, 'cancelled'), sql`${purchases.cancelledAt} >= ${asOfEnd}`),
          eq(purchases.isReturn, false),
          sql`${purchases.createdAt} < ${asOfEnd}`,
        ))

      // Direct supplier payments, summed per invoice in one tenant-scoped
      // query: the money that reached the invoice after the day of the report
      // (paidAt is a wall clock, and the border is the start of the next day,
      // exclusive).
      const directPaymentRows = await db.select({
        purchaseId: purchasePayments.purchaseId,
        laterTotal: sql<string>`COALESCE(SUM(CASE WHEN ${purchasePayments.paidAt} >= ${asOfEnd} THEN CAST(${purchasePayments.amount} AS numeric) ELSE 0 END), 0)`,
      })
        .from(purchasePayments)
        .innerJoin(purchases, and(
          eq(purchasePayments.purchaseId, purchases.id),
          eq(purchases.tenantId, session.user.tenantId),
        ))
        .where(eq(purchasePayments.tenantId, session.user.tenantId))
        .groupBy(purchasePayments.purchaseId)

      const laterDirectByPurchase = new Map<string, string>()
      for (const row of directPaymentRows) {
        laterDirectByPurchase.set(row.purchaseId, String(row.laterTotal))
      }

      // Supplier payment-entry allocations to purchase invoices, summed per
      // invoice in one tenant-scoped query: what the current header paid
      // amount carries today, and what it carried on the day of the report.
      const pePurchaseRefs = await db.select({
        purchaseId: paymentEntryReferences.referenceId,
        currentAllocated: sql<string>`COALESCE(SUM(CASE WHEN ${paymentEntries.status} = 'submitted' THEN CAST(${paymentEntryReferences.allocatedAmount} AS numeric) ELSE 0 END), 0)`,
        asOfAllocated: sql<string>`COALESCE(SUM(CASE WHEN ${paymentEntryReferences.createdAt} < ${asOfEnd} AND ${paymentEntries.postingDate} <= ${asOfDate} AND (${paymentEntries.status} = 'submitted' OR (${paymentEntries.status} = 'cancelled' AND ${paymentEntries.cancelledAt} >= ${asOfEnd})) THEN CAST(${paymentEntryReferences.allocatedAmount} AS numeric) ELSE 0 END), 0)`,
      })
        .from(paymentEntryReferences)
        .innerJoin(paymentEntries, and(
          eq(paymentEntryReferences.paymentEntryId, paymentEntries.id),
          eq(paymentEntries.tenantId, session.user.tenantId),
        ))
        .where(and(
          eq(paymentEntryReferences.tenantId, session.user.tenantId),
          eq(paymentEntryReferences.referenceType, 'purchase'),
          isNotNull(paymentEntryReferences.paymentEntryId),
          isNull(paymentEntryReferences.sourceJeItemId),
          ne(paymentEntries.status, 'draft'),
          eq(paymentEntries.paymentType, 'pay'),
          eq(paymentEntries.partyType, 'supplier'),
        ))
        .groupBy(paymentEntryReferences.referenceId)

      // Journal-entry allocations to purchase invoices, summed per invoice in
      // one tenant-scoped query. The purchase header keeps an allocation of a
      // journal entry after that journal is cancelled (no writer reverses it),
      // so the current contribution is every retained reference; the day of
      // the report counts it from the moment the reference was written, when
      // the source journal had been posted and was not cancelled before the
      // cutoff.
      const jePurchaseRefs = await db.select({
        purchaseId: paymentEntryReferences.referenceId,
        currentAllocated: sql<string>`COALESCE(SUM(CAST(${paymentEntryReferences.allocatedAmount} AS numeric)), 0)`,
        asOfAllocated: sql<string>`COALESCE(SUM(CASE WHEN ${paymentEntryReferences.createdAt} < ${asOfEnd} AND ${journalEntries.postingDate} <= ${asOfDate} AND (${journalEntries.status} = 'submitted' OR (${journalEntries.status} = 'cancelled' AND ${journalEntries.cancelledAt} >= ${asOfEnd})) THEN CAST(${paymentEntryReferences.allocatedAmount} AS numeric) ELSE 0 END), 0)`,
      })
        .from(paymentEntryReferences)
        .innerJoin(journalEntryItems, and(
          eq(paymentEntryReferences.sourceJeItemId, journalEntryItems.id),
          eq(journalEntryItems.tenantId, session.user.tenantId),
        ))
        .innerJoin(journalEntries, and(
          eq(journalEntryItems.journalEntryId, journalEntries.id),
          eq(journalEntries.tenantId, session.user.tenantId),
        ))
        .where(and(
          eq(paymentEntryReferences.tenantId, session.user.tenantId),
          eq(paymentEntryReferences.referenceType, 'purchase'),
          isNotNull(paymentEntryReferences.sourceJeItemId),
          isNull(paymentEntryReferences.paymentEntryId),
        ))
        .groupBy(paymentEntryReferences.referenceId)

      const peRefsByPurchase = new Map<string, { current: string; asOf: string }>()
      for (const row of pePurchaseRefs) {
        peRefsByPurchase.set(row.purchaseId, { current: String(row.currentAllocated), asOf: String(row.asOfAllocated) })
      }
      const jeRefsByPurchase = new Map<string, { current: string; asOf: string }>()
      for (const row of jePurchaseRefs) {
        jeRefsByPurchase.set(row.purchaseId, { current: String(row.currentAllocated), asOf: String(row.asOfAllocated) })
      }

      // Get supplier names
      const supplierIds = [...new Set(unpaidPurchases.filter(p => p.supplierId).map(p => p.supplierId!))]
      const supplierMap: Record<string, string> = {}

      if (supplierIds.length > 0) {
        const supplierList = await db.select({ id: suppliers.id, name: suppliers.name })
          .from(suppliers)
          .where(and(
            eq(suppliers.tenantId, session.user.tenantId),
            sql`${suppliers.id} IN (${sql.join(supplierIds.map(id => sql`${id}`), sql`,`)})`,
          ))

        for (const s of supplierList) {
          supplierMap[s.id] = s.name
        }
      }

      // Group by supplier and bucket by aging (NET: invoices minus unallocated payments).
      // The buckets hold money as decimal text, so every aging sum stays exact and is
      // rounded once, at the tenant's currency decimals.
      const supplierAging: Record<string, {
        supplierId: string | null
        supplierName: string
        current: string
        days31to60: string
        days61to90: string
        over90: string
        total: string
        invoices: {
          id: string
          purchaseNo: string | null
          supplierInvoiceNo: string | null
          date: string
          total: string
          paidAmount: string
          outstanding: string
          status: string | null
          agingBucket: string
        }[]
        payments: {
          id: string
          entryNumber: string
          sourceType: 'payment_entry' | 'journal_entry'
          date: string
          totalAmount: string
          allocatedAmount: string
          unallocated: string
          agingBucket: string
        }[]
      }> = {}

      const today = new Date(asOfDate)

      for (const purchase of unpaidPurchases) {
        const purchaseDate = new Date(purchase.purchaseDate)
        const daysDiff = Math.floor((today.getTime() - purchaseDate.getTime()) / (1000 * 60 * 60 * 24))
        const rawTotal = String(purchase.total ?? '0').trim()
        const rawPaid = String(purchase.paidAmount ?? '0').trim()

        // The current header carries what was paid after the day of the
        // report. Reverse out the later direct payments, the purchase-entry
        // allocations that reached the invoice after the cutoff and the
        // journal-entry allocations that were written after it, then add the
        // allocations the invoice carried on the day of the report. A purchase
        // without dated evidence keeps its current balance, and the
        // arithmetic stays exact until the money is formatted.
        let datedPaid = rawPaid
        const laterDirect = laterDirectByPurchase.get(purchase.purchaseId)
        if (laterDirect !== undefined) {
          datedPaid = sumDecimals([datedPaid, negate(laterDirect)])
        }
        const peRefs = peRefsByPurchase.get(purchase.purchaseId)
        if (peRefs !== undefined) {
          datedPaid = sumDecimals([datedPaid, negate(peRefs.current), peRefs.asOf])
        }
        const jeRefs = jeRefsByPurchase.get(purchase.purchaseId)
        if (jeRefs !== undefined) {
          datedPaid = sumDecimals([datedPaid, negate(jeRefs.current), jeRefs.asOf])
        }
        // A purchase the header already marked paid on the day of the report
        // keeps today's reading: the report has never listed it.
        if (purchase.status === 'paid' && compareMoneyExact(datedPaid, rawPaid) === 0) continue
        if (compareMoneyExact(datedPaid, 0) < 0) datedPaid = '0'
        const outstandingRaw = sumDecimals([rawTotal, negate(datedPaid)])

        if (compareMoneyExact(outstandingRaw, 0) <= 0) continue

        const purchaseTotal = moneyText(rawTotal, currency)
        const purchasePaid = moneyText(datedPaid, currency)
        const outstanding = subMoney(rawTotal, datedPaid, currency)
        if (compareMoney(outstanding, 0, currency) <= 0) continue

        // The status the invoice had on the day of the report, derived from
        // the dated balance.
        const datedStatus = compareMoneyExact(datedPaid, 0) <= 0 ? 'pending' : 'partial'

        const key = purchase.supplierId || 'unknown'
        if (!supplierAging[key]) {
          supplierAging[key] = {
            supplierId: purchase.supplierId,
            supplierName: purchase.supplierId ? (supplierMap[purchase.supplierId] || 'Unknown Supplier') : 'Unknown Supplier',
            current: '0',
            days31to60: '0',
            days61to90: '0',
            over90: '0',
            total: '0',
            invoices: [],
            payments: [],
          }
        }

        let agingBucket: string
        if (daysDiff <= 30) {
          supplierAging[key].current = addMoney(supplierAging[key].current, outstanding, currency)
          agingBucket = 'current'
        } else if (daysDiff <= 60) {
          supplierAging[key].days31to60 = addMoney(supplierAging[key].days31to60, outstanding, currency)
          agingBucket = '31-60'
        } else if (daysDiff <= 90) {
          supplierAging[key].days61to90 = addMoney(supplierAging[key].days61to90, outstanding, currency)
          agingBucket = '61-90'
        } else {
          supplierAging[key].over90 = addMoney(supplierAging[key].over90, outstanding, currency)
          agingBucket = 'over90'
        }
        supplierAging[key].total = addMoney(supplierAging[key].total, outstanding, currency)

        supplierAging[key].invoices.push({
          id: purchase.purchaseId,
          purchaseNo: purchase.purchaseNo,
          supplierInvoiceNo: purchase.supplierInvoiceNo,
          date: purchaseDate.toISOString().split('T')[0],
          total: purchaseTotal,
          paidAmount: purchasePaid,
          outstanding,
          status: datedStatus,
          agingBucket,
        })
      }

      // Allocations to supplier journal invoices, summed per target item in
      // grouped tenant-scoped queries. A retained reference counts only when
      // its source is valid on the day of the report and its own link is a
      // single source direction:
      // - a payment entry that is a supplier pay, posted by the report day,
      //   submitted or cancelled after the cutoff;
      // - a journal entry item that is a supplier debit of a posted journal
      //   with the same eligibility.
      const jeInvoicePeAllocatedRows = await db.select({
        targetItemId: paymentEntryReferences.referenceId,
        total: sql<string>`COALESCE(SUM(CAST(${paymentEntryReferences.allocatedAmount} AS numeric)), 0)`,
      })
        .from(paymentEntryReferences)
        .innerJoin(paymentEntries, and(
          eq(paymentEntryReferences.paymentEntryId, paymentEntries.id),
          eq(paymentEntries.tenantId, session.user.tenantId),
        ))
        .where(and(
          eq(paymentEntryReferences.tenantId, session.user.tenantId),
          eq(paymentEntryReferences.referenceType, 'journal_entry'),
          isNotNull(paymentEntryReferences.paymentEntryId),
          isNull(paymentEntryReferences.sourceJeItemId),
          sql`${paymentEntryReferences.createdAt} < ${asOfEnd}`,
          eq(paymentEntries.paymentType, 'pay'),
          eq(paymentEntries.partyType, 'supplier'),
          lte(paymentEntries.postingDate, asOfDate),
          or(
            eq(paymentEntries.status, 'submitted'),
            and(
              eq(paymentEntries.status, 'cancelled'),
              sql`${paymentEntries.cancelledAt} >= ${asOfEnd}`,
            ),
          ),
        ))
        .groupBy(paymentEntryReferences.referenceId)

      const jeInvoiceJeAllocatedRows = await db.select({
        targetItemId: paymentEntryReferences.referenceId,
        total: sql<string>`COALESCE(SUM(CAST(${paymentEntryReferences.allocatedAmount} AS numeric)), 0)`,
      })
        .from(paymentEntryReferences)
        .innerJoin(journalEntryItems, and(
          eq(paymentEntryReferences.sourceJeItemId, journalEntryItems.id),
          eq(journalEntryItems.tenantId, session.user.tenantId),
        ))
        .innerJoin(journalEntries, and(
          eq(journalEntryItems.journalEntryId, journalEntries.id),
          eq(journalEntries.tenantId, session.user.tenantId),
        ))
        .where(and(
          eq(paymentEntryReferences.tenantId, session.user.tenantId),
          eq(paymentEntryReferences.referenceType, 'journal_entry'),
          isNull(paymentEntryReferences.paymentEntryId),
          isNotNull(paymentEntryReferences.sourceJeItemId),
          sql`${paymentEntryReferences.createdAt} < ${asOfEnd}`,
          eq(journalEntryItems.partyType, 'supplier'),
          sql`CAST(${journalEntryItems.debit} AS numeric) > 0`,
          lte(journalEntries.postingDate, asOfDate),
          or(
            eq(journalEntries.status, 'submitted'),
            and(
              eq(journalEntries.status, 'cancelled'),
              sql`${journalEntries.cancelledAt} >= ${asOfEnd}`,
            ),
          ),
        ))
        .groupBy(paymentEntryReferences.referenceId)

      const jeInvoiceAllocated = new Map<string, string>()
      for (const row of jeInvoicePeAllocatedRows) {
        jeInvoiceAllocated.set(row.targetItemId, String(row.total))
      }
      for (const row of jeInvoiceJeAllocatedRows) {
        const previous = jeInvoiceAllocated.get(row.targetItemId)
        jeInvoiceAllocated.set(
          row.targetItemId,
          previous === undefined ? String(row.total) : sumDecimals([previous, String(row.total)]),
        )
      }

      // Include JE-based payables (credit to AP for suppliers)
      //
      // A journal entry that was cancelled after the day of the report was
      // still submitted on that day, so it is included here; its allocation
      // is only the money that reached the entry item by the cutoff.
      const jePayables = await db.select({
        jeItemId: journalEntryItems.id,
        credit: journalEntryItems.credit,
        partyId: journalEntryItems.partyId,
        entryNumber: journalEntries.entryNumber,
        postingDate: journalEntries.postingDate,
      })
        .from(journalEntryItems)
        .innerJoin(journalEntries, and(
          eq(journalEntryItems.journalEntryId, journalEntries.id),
          eq(journalEntries.tenantId, session.user.tenantId),
        ))
        .where(and(
          eq(journalEntryItems.tenantId, session.user.tenantId),
          eq(journalEntryItems.partyType, 'supplier'),
          or(
            eq(journalEntries.status, 'submitted'),
            and(
              eq(journalEntries.status, 'cancelled'),
              sql`${journalEntries.cancelledAt} >= ${asOfEnd}`,
            ),
          ),
          sql`CAST(${journalEntryItems.credit} AS numeric) > 0`,
          lte(journalEntries.postingDate, asOfDate),
        ))

      for (const je of jePayables) {
        if (!je.partyId) continue
        const creditAmount = moneyText(je.credit ?? 0, currency)

        // Already-allocated (reconciled) amounts for this JE invoice item:
        // only eligible sources on that day, read from the grouped sums.
        const allocatedAmount = moneyText(jeInvoiceAllocated.get(je.jeItemId) ?? '0', currency)
        const outstanding = subMoney(creditAmount, allocatedAmount, currency)
        if (compareMoney(outstanding, 0, currency) <= 0) continue

        const jeDate = new Date(je.postingDate)
        const daysDiff = Math.floor((today.getTime() - jeDate.getTime()) / (1000 * 60 * 60 * 24))

        const key = je.partyId
        if (!supplierAging[key]) {
          supplierAging[key] = {
            supplierId: je.partyId,
            supplierName: supplierMap[je.partyId] || 'Unknown Supplier',
            current: '0',
            days31to60: '0',
            days61to90: '0',
            over90: '0',
            total: '0',
            invoices: [],
            payments: [],
          }
          // Fetch supplier name if not in map yet
          if (!supplierMap[je.partyId]) {
            const [sup] = await db.select({ name: suppliers.name }).from(suppliers).where(eq(suppliers.id, je.partyId))
            if (sup) {
              supplierMap[je.partyId] = sup.name
              supplierAging[key].supplierName = sup.name
            }
          }
        }

        let agingBucket: string
        if (daysDiff <= 30) {
          supplierAging[key].current = addMoney(supplierAging[key].current, outstanding, currency)
          agingBucket = 'current'
        } else if (daysDiff <= 60) {
          supplierAging[key].days31to60 = addMoney(supplierAging[key].days31to60, outstanding, currency)
          agingBucket = '31-60'
        } else if (daysDiff <= 90) {
          supplierAging[key].days61to90 = addMoney(supplierAging[key].days61to90, outstanding, currency)
          agingBucket = '61-90'
        } else {
          supplierAging[key].over90 = addMoney(supplierAging[key].over90, outstanding, currency)
          agingBucket = 'over90'
        }
        supplierAging[key].total = addMoney(supplierAging[key].total, outstanding, currency)

        supplierAging[key].invoices.push({
          id: je.jeItemId,
          purchaseNo: je.entryNumber + ' (JE)',
          supplierInvoiceNo: null,
          date: jeDate.toISOString().split('T')[0],
          total: creditAmount,
          paidAmount: allocatedAmount,
          outstanding,
          status: 'submitted',
          agingBucket,
        })
      }

      // --- Merge Unallocated Payments into supplier rows (as credits) ---

      // The allocations each supplier payment entry carries on the day of the
      // report: the references that already existed by the cutoff.
      const peAllocatedAsOfRows = await db.select({
        paymentEntryId: paymentEntryReferences.paymentEntryId,
        asOfTotal: sql<string>`COALESCE(SUM(CAST(${paymentEntryReferences.allocatedAmount} AS numeric)), 0)`,
      })
        .from(paymentEntryReferences)
        .where(and(
          eq(paymentEntryReferences.tenantId, session.user.tenantId),
          isNotNull(paymentEntryReferences.paymentEntryId),
          sql`${paymentEntryReferences.createdAt} < ${asOfEnd}`,
        ))
        .groupBy(paymentEntryReferences.paymentEntryId)

      const peRefsAsOf = new Map<string, string>()
      for (const row of peAllocatedAsOfRows) {
        if (row.paymentEntryId) peRefsAsOf.set(row.paymentEntryId, String(row.asOfTotal))
      }

      // 1. Payment entries with unallocated amounts for suppliers
      //
      // A payment entry that was cancelled after the day of the report was
      // still submitted on that day, and its free balance is the balance of
      // that day: the free balance it holds today plus the money it has
      // allocated today, less the allocations that were made by the cutoff.
      const unallocatedPEs = await db.select({
        id: paymentEntries.id,
        entryNumber: paymentEntries.entryNumber,
        postingDate: paymentEntries.postingDate,
        partyId: paymentEntries.partyId,
        partyName: paymentEntries.partyName,
        paidAmount: paymentEntries.paidAmount,
        totalAllocatedAmount: paymentEntries.totalAllocatedAmount,
        unallocatedAmount: paymentEntries.unallocatedAmount,
      })
        .from(paymentEntries)
        .where(and(
          eq(paymentEntries.tenantId, session.user.tenantId),
          eq(paymentEntries.partyType, 'supplier'),
          eq(paymentEntries.paymentType, 'pay'),
          or(
            eq(paymentEntries.status, 'submitted'),
            and(
              eq(paymentEntries.status, 'cancelled'),
              sql`${paymentEntries.cancelledAt} >= ${asOfEnd}`,
            ),
          ),
          sql`${paymentEntries.postingDate} <= ${asOfDate}`,
        ))

      for (const pe of unallocatedPEs) {
        const unallocatedRaw = sumDecimals([
          String(pe.unallocatedAmount ?? '0').trim(),
          String(pe.totalAllocatedAmount ?? '0').trim(),
          negate(peRefsAsOf.get(pe.id) ?? '0'),
        ])
        if (compareMoneyExact(unallocatedRaw, 0) <= 0) continue
        const unallocated = moneyText(unallocatedRaw, currency)
        if (compareMoney(unallocated, 0, currency) <= 0) continue
        const peDate = new Date(pe.postingDate)
        const daysDiff = Math.floor((today.getTime() - peDate.getTime()) / (1000 * 60 * 60 * 24))

        const key = pe.partyId || 'unknown'
        if (!supplierAging[key]) {
          supplierAging[key] = {
            supplierId: pe.partyId,
            supplierName: pe.partyId ? (supplierMap[pe.partyId] || pe.partyName || 'Unknown Supplier') : 'Unknown Supplier',
            current: '0', days31to60: '0', days61to90: '0', over90: '0', total: '0',
            invoices: [],
            payments: [],
          }
          if (pe.partyId && !supplierMap[pe.partyId]) {
            const [sup] = await db.select({ name: suppliers.name }).from(suppliers).where(eq(suppliers.id, pe.partyId))
            if (sup) {
              supplierMap[pe.partyId] = sup.name
              supplierAging[key].supplierName = sup.name
            }
          }
        }

        let agingBucket: string
        if (daysDiff <= 30) { supplierAging[key].current = subMoney(supplierAging[key].current, unallocated, currency); agingBucket = 'current' }
        else if (daysDiff <= 60) { supplierAging[key].days31to60 = subMoney(supplierAging[key].days31to60, unallocated, currency); agingBucket = '31-60' }
        else if (daysDiff <= 90) { supplierAging[key].days61to90 = subMoney(supplierAging[key].days61to90, unallocated, currency); agingBucket = '61-90' }
        else { supplierAging[key].over90 = subMoney(supplierAging[key].over90, unallocated, currency); agingBucket = 'over90' }
        supplierAging[key].total = subMoney(supplierAging[key].total, unallocated, currency)

        const paidAmount = moneyText(pe.paidAmount ?? 0, currency)
        supplierAging[key].payments.push({
          id: pe.id,
          entryNumber: pe.entryNumber,
          sourceType: 'payment_entry',
          date: pe.postingDate,
          totalAmount: paidAmount,
          allocatedAmount: subMoney(paidAmount, unallocated, currency),
          unallocated,
          agingBucket,
        })
      }

      // 2. JE-based payments to suppliers (debit AP)
      //
      // The money a supplier debit already carries on the day of the report:
      // the references whose source is this debit item, written before the
      // cutoff and valid only while the source is an eligible supplier debit
      // of a posted journal. A reference that also names a payment entry is
      // no valid source link and does not count.
      const jeSourceAllocatedRows = await db.select({
        sourceItemId: paymentEntryReferences.sourceJeItemId,
        total: sql<string>`COALESCE(SUM(CAST(${paymentEntryReferences.allocatedAmount} AS numeric)), 0)`,
      })
        .from(paymentEntryReferences)
        .innerJoin(journalEntryItems, and(
          eq(paymentEntryReferences.sourceJeItemId, journalEntryItems.id),
          eq(journalEntryItems.tenantId, session.user.tenantId),
        ))
        .innerJoin(journalEntries, and(
          eq(journalEntryItems.journalEntryId, journalEntries.id),
          eq(journalEntries.tenantId, session.user.tenantId),
        ))
        .where(and(
          eq(paymentEntryReferences.tenantId, session.user.tenantId),
          isNull(paymentEntryReferences.paymentEntryId),
          isNotNull(paymentEntryReferences.sourceJeItemId),
          sql`${paymentEntryReferences.createdAt} < ${asOfEnd}`,
          eq(journalEntryItems.partyType, 'supplier'),
          sql`CAST(${journalEntryItems.debit} AS numeric) > 0`,
          lte(journalEntries.postingDate, asOfDate),
          or(
            eq(journalEntries.status, 'submitted'),
            and(
              eq(journalEntries.status, 'cancelled'),
              sql`${journalEntries.cancelledAt} >= ${asOfEnd}`,
            ),
          ),
        ))
        .groupBy(paymentEntryReferences.sourceJeItemId)

      const jeSourceAllocated = new Map<string, string>()
      for (const row of jeSourceAllocatedRows) {
        if (row.sourceItemId) jeSourceAllocated.set(row.sourceItemId, String(row.total))
      }

      const jePayments = await db.select({
        jeItemId: journalEntryItems.id,
        debit: journalEntryItems.debit,
        partyId: journalEntryItems.partyId,
        entryNumber: journalEntries.entryNumber,
        postingDate: journalEntries.postingDate,
      })
        .from(journalEntryItems)
        .innerJoin(journalEntries, and(
          eq(journalEntryItems.journalEntryId, journalEntries.id),
          eq(journalEntries.tenantId, session.user.tenantId),
        ))
        .where(and(
          eq(journalEntryItems.tenantId, session.user.tenantId),
          eq(journalEntryItems.partyType, 'supplier'),
          or(
            eq(journalEntries.status, 'submitted'),
            and(
              eq(journalEntries.status, 'cancelled'),
              sql`${journalEntries.cancelledAt} >= ${asOfEnd}`,
            ),
          ),
          sql`CAST(${journalEntryItems.debit} AS numeric) > 0`,
          lte(journalEntries.postingDate, asOfDate),
        ))

      for (const je of jePayments) {
        if (!je.partyId) continue
        const debitAmount = moneyText(je.debit ?? 0, currency)

        // The money the source debit carries that was allocated by the day of
        // the report: eligible source references written before the cutoff,
        // read from the grouped sums.
        const allocatedAmount = moneyText(jeSourceAllocated.get(je.jeItemId) ?? '0', currency)
        const unallocated = subMoney(debitAmount, allocatedAmount, currency)
        if (compareMoney(unallocated, 0, currency) <= 0) continue

        const jeDate = new Date(je.postingDate)
        const daysDiff = Math.floor((today.getTime() - jeDate.getTime()) / (1000 * 60 * 60 * 24))

        const key = je.partyId
        if (!supplierAging[key]) {
          supplierAging[key] = {
            supplierId: je.partyId,
            supplierName: supplierMap[je.partyId] || 'Unknown Supplier',
            current: '0',
            days31to60: '0',
            days61to90: '0',
            over90: '0',
            total: '0',
            invoices: [],
            payments: [],
          }
          if (!supplierMap[je.partyId]) {
            const [sup] = await db.select({ name: suppliers.name }).from(suppliers).where(eq(suppliers.id, je.partyId))
            if (sup) {
              supplierMap[je.partyId] = sup.name
              supplierAging[key].supplierName = sup.name
            }
          }
        }

        let agingBucket: string
        if (daysDiff <= 30) { supplierAging[key].current = subMoney(supplierAging[key].current, unallocated, currency); agingBucket = 'current' }
        else if (daysDiff <= 60) { supplierAging[key].days31to60 = subMoney(supplierAging[key].days31to60, unallocated, currency); agingBucket = '31-60' }
        else if (daysDiff <= 90) { supplierAging[key].days61to90 = subMoney(supplierAging[key].days61to90, unallocated, currency); agingBucket = '61-90' }
        else { supplierAging[key].over90 = subMoney(supplierAging[key].over90, unallocated, currency); agingBucket = 'over90' }
        supplierAging[key].total = subMoney(supplierAging[key].total, unallocated, currency)

        supplierAging[key].payments.push({
          id: je.jeItemId,
          entryNumber: je.entryNumber + ' (JE)',
          sourceType: 'journal_entry',
          date: je.postingDate,
          totalAmount: debitAmount,
          allocatedAmount,
          unallocated,
          agingBucket,
        })
      }

      // Build final data and totals AFTER payments have been merged
      const data = Object.values(supplierAging)
        .filter(row => row.invoices.length > 0 || row.payments.length > 0)
        .map(row => ({
          supplierId: row.supplierId,
          supplierName: row.supplierName,
          current: moneyNumber(row.current, currency),
          days31to60: moneyNumber(row.days31to60, currency),
          days61to90: moneyNumber(row.days61to90, currency),
          over90: moneyNumber(row.over90, currency),
          total: moneyNumber(row.total, currency),
          invoices: row.invoices
            .map(invoice => ({
              ...invoice,
              total: moneyNumber(invoice.total, currency),
              paidAmount: moneyNumber(invoice.paidAmount, currency),
              outstanding: moneyNumber(invoice.outstanding, currency),
            }))
            .sort((a, b) => b.date.localeCompare(a.date)),
          payments: row.payments
            .map(payment => ({
              ...payment,
              totalAmount: moneyNumber(payment.totalAmount, currency),
              allocatedAmount: moneyNumber(payment.allocatedAmount, currency),
              unallocated: moneyNumber(payment.unallocated, currency),
            }))
            .sort((a, b) => b.date.localeCompare(a.date)),
        }))
        .sort((a, b) => b.total - a.total)

      // Money: the totals are exact sums of the buckets, at the tenant's currency
      // decimals.
      const totals = {
        current: moneyNumber(sumMoney(data.map((row) => toAmountText(row.current)), currency), currency),
        days31to60: moneyNumber(sumMoney(data.map((row) => toAmountText(row.days31to60)), currency), currency),
        days61to90: moneyNumber(sumMoney(data.map((row) => toAmountText(row.days61to90)), currency), currency),
        over90: moneyNumber(sumMoney(data.map((row) => toAmountText(row.over90)), currency), currency),
        total: moneyNumber(sumMoney(data.map((row) => toAmountText(row.total)), currency), currency),
      }

      return NextResponse.json({
        data,
        totals,
        filters: { asOfDate },
      })
    })
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/accounting/reports/accounts-payable', error)
    return NextResponse.json({ error: 'Failed to generate accounts payable report' }, { status: 500 })
  }
}
