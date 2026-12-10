import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { sales, customers, journalEntryItems, journalEntries, paymentEntryReferences, paymentEntries } from '@/lib/db/schema'
import { and, sql, ne, eq, lte } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import { validateSearchParams } from '@/lib/validation/helpers'
import { agingReportQuerySchema } from '@/lib/validation/schemas/accounting'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { moneyNumber, moneyText, toAmountText } from '@/lib/utils/money-values'
import { addMoney, compareMoney, subMoney, sumMoney } from '@/lib/money'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { COMPANY_SCOPE, requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { readSalePaymentAllocations, saleOutstanding } from '@/lib/sales/outstanding'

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
      // Station 1.9b, disposition C (B7): the accounts receivable report has no
      // branch dimension, so a scoped person is refused before any read.
      requireCompanyScreen(scopeOf(session))

      const currency = await getTenantCurrency(db, session.user.tenantId)

      // Get all unpaid/partially paid sales
      // Outstanding = total - paidAmount
      const unpaidSales = await db.select({
        saleId: sales.id,
        invoiceNo: sales.invoiceNo,
        saleDate: sales.createdAt,
        customerId: sales.customerId,
        customerName: sales.customerName,
        total: sales.total,
        paidAmount: sales.paidAmount,
        status: sales.status,
      })
        .from(sales)
        .where(and(
          eq(sales.tenantId, session.user.tenantId),
          ne(sales.status, 'void'),
          eq(sales.isReturn, false),
          sql`CAST(${sales.total} AS numeric) > CAST(${sales.paidAmount} AS numeric)`,
          lte(sales.createdAt, new Date(asOfDate + 'T23:59:59')),
        ))

      // Look up customer names from the customers table
      const customerIds = [...new Set(unpaidSales.filter(s => s.customerId).map(s => s.customerId!))]
      const customerMap: Record<string, string> = {}

      if (customerIds.length > 0) {
        const customerList = await db.select({ id: customers.id, name: customers.name })
          .from(customers)
          .where(sql`${customers.id} IN (${sql.join(customerIds.map(id => sql`${id}`), sql`,`)})`)

        for (const c of customerList) {
          customerMap[c.id] = c.name
        }
      }

      // Group by customer and bucket by aging (NET: invoices minus unallocated payments).
      // The buckets hold money as decimal text, so every aging sum stays exact and is
      // rounded once, at the tenant's currency decimals.
      const customerAging: Record<string, {
        customerId: string | null
        customerName: string
        current: string
        days31to60: string
        days61to90: string
        over90: string
        total: string
        invoices: {
          id: string
          invoiceNo: string | null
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

      for (const sale of unpaidSales) {
        const saleDate = new Date(sale.saleDate)
        const daysDiff = Math.floor((today.getTime() - saleDate.getTime()) / (1000 * 60 * 60 * 24))
        const saleTotal = moneyText(sale.total ?? 0, currency)

        // Station 3.4 (decision D4): one definition decides what is still due:
        // the payments of the sale, the payment entries that were allocated to
        // it, the journal entries that were reconciled with it and the
        // receivable that the returns already took down. The report used to
        // read the header of the sale alone, so an invoice whose money sits in
        // its payment rows looked unpaid, and an invoice that was returned in
        // full kept its outstanding (QA-046).
        //
        // The scope comes first (station 1.9b): this report has no branch
        // dimension, so the scope of the company is the scope of the read.
        const allocations = await readSalePaymentAllocations(
          COMPANY_SCOPE,
          db,
          session.user.tenantId,
          sale.saleId,
          currency,
        )
        const { outstanding } = saleOutstanding(saleTotal, allocations, currency)

        if (compareMoney(outstanding, 0, currency) <= 0) continue

        // What the invoice is settled with: the money that was paid for it and
        // the receivable that the returns already took down. The row adds up:
        // the amount of the invoice without what settled it is what is still
        // due.
        const salePaid = subMoney(saleTotal, outstanding, currency)

        const key = sale.customerId || 'walk-in'
        if (!customerAging[key]) {
          customerAging[key] = {
            customerId: sale.customerId,
            customerName: sale.customerId ? (customerMap[sale.customerId] || sale.customerName || 'Unknown Customer') : 'Walk-in Customer',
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
          customerAging[key].current = addMoney(customerAging[key].current, outstanding, currency)
          agingBucket = 'current'
        } else if (daysDiff <= 60) {
          customerAging[key].days31to60 = addMoney(customerAging[key].days31to60, outstanding, currency)
          agingBucket = '31-60'
        } else if (daysDiff <= 90) {
          customerAging[key].days61to90 = addMoney(customerAging[key].days61to90, outstanding, currency)
          agingBucket = '61-90'
        } else {
          customerAging[key].over90 = addMoney(customerAging[key].over90, outstanding, currency)
          agingBucket = 'over90'
        }
        customerAging[key].total = addMoney(customerAging[key].total, outstanding, currency)

        customerAging[key].invoices.push({
          id: sale.saleId,
          invoiceNo: sale.invoiceNo,
          date: saleDate.toISOString().split('T')[0],
          total: saleTotal,
          paidAmount: salePaid,
          outstanding,
          status: sale.status,
          agingBucket,
        })
      }

      // Include JE-based receivables (debit to AR for customers)
      const jeReceivables = await db.select({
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
          eq(journalEntryItems.partyType, 'customer'),
          eq(journalEntries.status, 'submitted'),
          sql`CAST(${journalEntryItems.debit} AS numeric) > 0`,
          lte(journalEntries.postingDate, asOfDate),
        ))

      for (const je of jeReceivables) {
        if (!je.partyId) continue
        const debitAmount = moneyText(je.debit ?? 0, currency)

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
        const outstanding = subMoney(debitAmount, allocatedAmount, currency)
        if (compareMoney(outstanding, 0, currency) <= 0) continue

        const jeDate = new Date(je.postingDate)
        const daysDiff = Math.floor((today.getTime() - jeDate.getTime()) / (1000 * 60 * 60 * 24))

        const key = je.partyId
        if (!customerAging[key]) {
          customerAging[key] = {
            customerId: je.partyId,
            customerName: 'Unknown Customer',
            current: '0',
            days31to60: '0',
            days61to90: '0',
            over90: '0',
            total: '0',
            invoices: [],
            payments: [],
          }
          // Fetch customer name if not in map yet
          if (!customerMap[je.partyId]) {
            const [cust] = await db.select({ name: customers.name }).from(customers).where(eq(customers.id, je.partyId))
            if (cust) {
              customerMap[je.partyId] = cust.name
              customerAging[key].customerName = cust.name
            }
          } else {
            customerAging[key].customerName = customerMap[je.partyId]
          }
        }

        let agingBucket: string
        if (daysDiff <= 30) {
          customerAging[key].current = addMoney(customerAging[key].current, outstanding, currency)
          agingBucket = 'current'
        } else if (daysDiff <= 60) {
          customerAging[key].days31to60 = addMoney(customerAging[key].days31to60, outstanding, currency)
          agingBucket = '31-60'
        } else if (daysDiff <= 90) {
          customerAging[key].days61to90 = addMoney(customerAging[key].days61to90, outstanding, currency)
          agingBucket = '61-90'
        } else {
          customerAging[key].over90 = addMoney(customerAging[key].over90, outstanding, currency)
          agingBucket = 'over90'
        }
        customerAging[key].total = addMoney(customerAging[key].total, outstanding, currency)

        customerAging[key].invoices.push({
          id: je.jeItemId,
          invoiceNo: je.entryNumber + ' (JE)',
          date: jeDate.toISOString().split('T')[0],
          total: debitAmount,
          paidAmount: allocatedAmount,
          outstanding,
          status: 'submitted',
          agingBucket,
        })
      }

      // --- Merge Unallocated Payments into customer rows (as credits) ---

      // 1. Payment entries with unallocated amounts for customers
      const unallocatedPEs = await db.select({
        id: paymentEntries.id,
        entryNumber: paymentEntries.entryNumber,
        postingDate: paymentEntries.postingDate,
        partyId: paymentEntries.partyId,
        partyName: paymentEntries.partyName,
        receivedAmount: paymentEntries.receivedAmount,
        unallocatedAmount: paymentEntries.unallocatedAmount,
      })
        .from(paymentEntries)
        .where(and(
          eq(paymentEntries.tenantId, session.user.tenantId),
          eq(paymentEntries.partyType, 'customer'),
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
        if (!customerAging[key]) {
          customerAging[key] = {
            customerId: pe.partyId,
            customerName: pe.partyId ? (customerMap[pe.partyId] || pe.partyName || 'Unknown Customer') : 'Unknown Customer',
            current: '0', days31to60: '0', days61to90: '0', over90: '0', total: '0',
            invoices: [],
            payments: [],
          }
          if (pe.partyId && !customerMap[pe.partyId]) {
            const [cust] = await db.select({ name: customers.name }).from(customers).where(eq(customers.id, pe.partyId))
            if (cust) {
              customerMap[pe.partyId] = cust.name
              customerAging[key].customerName = cust.name
            }
          }
        }

        let agingBucket: string
        if (daysDiff <= 30) { customerAging[key].current = subMoney(customerAging[key].current, unallocated, currency); agingBucket = 'current' }
        else if (daysDiff <= 60) { customerAging[key].days31to60 = subMoney(customerAging[key].days31to60, unallocated, currency); agingBucket = '31-60' }
        else if (daysDiff <= 90) { customerAging[key].days61to90 = subMoney(customerAging[key].days61to90, unallocated, currency); agingBucket = '61-90' }
        else { customerAging[key].over90 = subMoney(customerAging[key].over90, unallocated, currency); agingBucket = 'over90' }
        customerAging[key].total = subMoney(customerAging[key].total, unallocated, currency)

        const receivedAmount = moneyText(pe.receivedAmount ?? 0, currency)
        customerAging[key].payments.push({
          id: pe.id,
          entryNumber: pe.entryNumber,
          sourceType: 'payment_entry',
          date: pe.postingDate,
          totalAmount: receivedAmount,
          allocatedAmount: subMoney(receivedAmount, unallocated, currency),
          unallocated,
          agingBucket,
        })
      }

      // 2. JE-based payments from customers (credit AR)
      const jePayments = await db.select({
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
          eq(journalEntryItems.partyType, 'customer'),
          eq(journalEntries.status, 'submitted'),
          sql`CAST(${journalEntryItems.credit} AS numeric) > 0`,
          lte(journalEntries.postingDate, asOfDate),
        ))

      for (const je of jePayments) {
        if (!je.partyId) continue
        const creditAmount = moneyText(je.credit ?? 0, currency)

        const [allocated] = await db.select({
          total: sql<string>`COALESCE(SUM(CAST(${paymentEntryReferences.allocatedAmount} AS numeric)), 0)`,
        })
          .from(paymentEntryReferences)
          .where(eq(paymentEntryReferences.sourceJeItemId, je.jeItemId))

        const allocatedAmount = moneyText(allocated?.total ?? 0, currency)
        const unallocated = subMoney(creditAmount, allocatedAmount, currency)
        if (compareMoney(unallocated, 0, currency) <= 0) continue

        const jeDate = new Date(je.postingDate)
        const daysDiff = Math.floor((today.getTime() - jeDate.getTime()) / (1000 * 60 * 60 * 24))

        const key = je.partyId
        if (!customerAging[key]) {
          customerAging[key] = {
            customerId: je.partyId,
            customerName: customerMap[je.partyId] || 'Unknown Customer',
            current: '0',
            days31to60: '0',
            days61to90: '0',
            over90: '0',
            total: '0',
            invoices: [],
            payments: [],
          }
          if (!customerMap[je.partyId]) {
            const [cust] = await db.select({ name: customers.name }).from(customers).where(eq(customers.id, je.partyId))
            if (cust) {
              customerMap[je.partyId] = cust.name
              customerAging[key].customerName = cust.name
            }
          }
        }

        let agingBucket: string
        if (daysDiff <= 30) { customerAging[key].current = subMoney(customerAging[key].current, unallocated, currency); agingBucket = 'current' }
        else if (daysDiff <= 60) { customerAging[key].days31to60 = subMoney(customerAging[key].days31to60, unallocated, currency); agingBucket = '31-60' }
        else if (daysDiff <= 90) { customerAging[key].days61to90 = subMoney(customerAging[key].days61to90, unallocated, currency); agingBucket = '61-90' }
        else { customerAging[key].over90 = subMoney(customerAging[key].over90, unallocated, currency); agingBucket = 'over90' }
        customerAging[key].total = subMoney(customerAging[key].total, unallocated, currency)

        customerAging[key].payments.push({
          id: je.jeItemId,
          entryNumber: je.entryNumber + ' (JE)',
          sourceType: 'journal_entry',
          date: je.postingDate,
          totalAmount: creditAmount,
          allocatedAmount,
          unallocated,
          agingBucket,
        })
      }

      // Build final data and totals AFTER payments have been merged
      const data = Object.values(customerAging)
        .filter(row => row.invoices.length > 0 || row.payments.length > 0)
        .map(row => ({
          customerId: row.customerId,
          customerName: row.customerName,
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
    logError('api/accounting/reports/accounts-receivable', error)
    return NextResponse.json({ error: 'Failed to generate accounts receivable report' }, { status: 500 })
  }
}
