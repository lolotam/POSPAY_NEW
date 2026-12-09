import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { purchases, suppliers, journalEntryItems, journalEntries, paymentEntryReferences, paymentEntries } from '@/lib/db/schema'
import { and, sql, ne, eq } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import { validateSearchParams } from '@/lib/validation/helpers'
import { agingReportQuerySchema } from '@/lib/validation/schemas/accounting'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { moneyNumber, moneyText, toAmountText } from '@/lib/utils/money-values'
import { addMoney, compareMoney, subMoney, sumMoney } from '@/lib/money'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'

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

      // Get all unpaid/partially paid purchases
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
          ne(purchases.status, 'cancelled'),
          ne(purchases.status, 'paid'),
          ne(purchases.status, 'draft'),
          eq(purchases.isReturn, false),
          sql`CAST(${purchases.total} AS numeric) > CAST(${purchases.paidAmount} AS numeric)`,
          sql`${purchases.createdAt} <= ${new Date(asOfDate + 'T23:59:59')}`,
        ))

      // Get supplier names
      const supplierIds = [...new Set(unpaidPurchases.filter(p => p.supplierId).map(p => p.supplierId!))]
      const supplierMap: Record<string, string> = {}

      if (supplierIds.length > 0) {
        const supplierList = await db.select({ id: suppliers.id, name: suppliers.name })
          .from(suppliers)
          .where(sql`${suppliers.id} IN (${sql.join(supplierIds.map(id => sql`${id}`), sql`,`)})`)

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
        const purchaseTotal = moneyText(purchase.total ?? 0, currency)
        const purchasePaid = moneyText(purchase.paidAmount ?? 0, currency)
        const outstanding = subMoney(purchaseTotal, purchasePaid, currency)

        if (compareMoney(outstanding, 0, currency) <= 0) continue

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
          status: purchase.status,
          agingBucket,
        })
      }

      // Include JE-based payables (credit to AP for suppliers)
      const jePayables = await db.select({
        jeItemId: journalEntryItems.id,
        credit: journalEntryItems.credit,
        partyId: journalEntryItems.partyId,
        entryNumber: journalEntries.entryNumber,
        postingDate: journalEntries.postingDate,
      })
        .from(journalEntryItems)
        .innerJoin(journalEntries, eq(journalEntryItems.journalEntryId, journalEntries.id))
        .where(and(
          eq(journalEntryItems.tenantId, session.user.tenantId),
          eq(journalEntryItems.partyType, 'supplier'),
          eq(journalEntries.status, 'submitted'),
          sql`CAST(${journalEntryItems.credit} AS numeric) > 0`,
          sql`${journalEntries.postingDate} <= ${new Date(asOfDate + 'T23:59:59')}`,
        ))

      for (const je of jePayables) {
        if (!je.partyId) continue
        const creditAmount = moneyText(je.credit ?? 0, currency)

        // Sum already-allocated (reconciled) amounts for this JE invoice item
        const [allocated] = await db.select({
          total: sql<string>`COALESCE(SUM(CAST(${paymentEntryReferences.allocatedAmount} AS numeric)), 0)`,
        })
          .from(paymentEntryReferences)
          .where(and(
            eq(paymentEntryReferences.referenceType, 'journal_entry'),
            eq(paymentEntryReferences.referenceId, je.jeItemId),
          ))

        const allocatedAmount = moneyText(allocated?.total ?? 0, currency)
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

      // 1. Payment entries with unallocated amounts for suppliers
      const unallocatedPEs = await db.select({
        id: paymentEntries.id,
        entryNumber: paymentEntries.entryNumber,
        postingDate: paymentEntries.postingDate,
        partyId: paymentEntries.partyId,
        partyName: paymentEntries.partyName,
        paidAmount: paymentEntries.paidAmount,
        unallocatedAmount: paymentEntries.unallocatedAmount,
      })
        .from(paymentEntries)
        .where(and(
          eq(paymentEntries.tenantId, session.user.tenantId),
          eq(paymentEntries.partyType, 'supplier'),
          eq(paymentEntries.status, 'submitted'),
          sql`CAST(${paymentEntries.unallocatedAmount} AS numeric) > 0`,
          sql`${paymentEntries.postingDate} <= ${asOfDate}`,
        ))

      for (const pe of unallocatedPEs) {
        const unallocated = moneyText(pe.unallocatedAmount ?? 0, currency)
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
      const jePayments = await db.select({
        jeItemId: journalEntryItems.id,
        debit: journalEntryItems.debit,
        partyId: journalEntryItems.partyId,
        entryNumber: journalEntries.entryNumber,
        postingDate: journalEntries.postingDate,
      })
        .from(journalEntryItems)
        .innerJoin(journalEntries, eq(journalEntryItems.journalEntryId, journalEntries.id))
        .where(and(
          eq(journalEntryItems.tenantId, session.user.tenantId),
          eq(journalEntryItems.partyType, 'supplier'),
          eq(journalEntries.status, 'submitted'),
          sql`CAST(${journalEntryItems.debit} AS numeric) > 0`,
          sql`${journalEntries.postingDate} <= ${new Date(asOfDate + 'T23:59:59')}`,
        ))

      for (const je of jePayments) {
        if (!je.partyId) continue
        const debitAmount = moneyText(je.debit ?? 0, currency)

        const [allocated] = await db.select({
          total: sql<string>`COALESCE(SUM(CAST(${paymentEntryReferences.allocatedAmount} AS numeric)), 0)`,
        })
          .from(paymentEntryReferences)
          .where(eq(paymentEntryReferences.sourceJeItemId, je.jeItemId))

        const allocatedAmount = moneyText(allocated?.total ?? 0, currency)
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
