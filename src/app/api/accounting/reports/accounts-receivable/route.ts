import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { sales, customers, journalEntryItems, journalEntries, paymentEntryReferences, paymentEntries } from '@/lib/db/schema'
import { and, sql, ne, eq, lte, or, isNotNull, isNull } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import { validateSearchParams } from '@/lib/validation/helpers'
import { agingReportQuerySchema } from '@/lib/validation/schemas/accounting'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { moneyNumber, moneyText, toAmountText } from '@/lib/utils/money-values'
import { addMoney, compareMoney, subMoney, sumMoney } from '@/lib/money'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { COMPANY_SCOPE, requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { readSalePaymentAllocationsBatch, saleOutstanding, startOfNextDay, wallClockColumn } from '@/lib/sales/outstanding'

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

      // The end of the reading of the report: the start of the next day,
      // exclusive. The money of that day itself still counts, and the money
      // of the next day does not (fix round 2, R2-05).
      const asOfEnd = startOfNextDay(asOfDate)

      // The sales of the company that can still owe something on the day of
      // the report.
      //
      // The header of the sale is NOT the filter (QA-046, fix round 8): it
      // carries the money of today. A sale that was paid after the day of
      // the report was still open on that day, and a sale whose money was
      // voided after it was still settled on it. The report therefore reads
      // every sale of the company that existed on that day and decides with
      // the money of that day, which is what the reading of a sale does.
      const candidateSales = await db.select({
        saleId: sales.id,
        invoiceNo: sales.invoiceNo,
        saleDate: sales.createdAt,
        // The day of the sale, as the wall clock of the database holds it
        // (fix round 3, P1-NEW-2): the filter of the report compares that
        // wall clock, so the day the report shows is the same day.
        saleDay: sql<string>`to_char(${sales.createdAt}, 'YYYY-MM-DD')`,
        // The moments of the sale, as the wall clock the database holds
        // (fix round 4, P1-B): the reading of the money of a sale compares
        // the very same text the filters above compare in SQL.
        createdAtWallClock: wallClockColumn(sales.createdAt),
        voidedAtWallClock: wallClockColumn(sales.voidedAt),
        customerId: sales.customerId,
        customerName: sales.customerName,
        total: sales.total,
        paidAmount: sales.paidAmount,
        status: sales.status,
        voidedAt: sales.voidedAt,
      })
        .from(sales)
        .where(and(
          eq(sales.tenantId, session.user.tenantId),
          // A sale that was voided after the day of the report was still a
          // sale on that day.
          // The border of the day goes into the query as a wall clock:
          // the columns hold the wall clock of the moment, and an instant
          // would be sent as the UTC time of the server.
          or(ne(sales.status, 'void'), sql`${sales.voidedAt} >= ${asOfEnd}`),
          eq(sales.isReturn, false),
          sql`${sales.createdAt} < ${asOfEnd}`,
        ))

      // The names of the customers of the company, read once: the list of
      // the customers of a company can be longer than the parameters one
      // query may carry.
      const customerMap: Record<string, string> = {}
      const customerList = await db.select({ id: customers.id, name: customers.name })
        .from(customers)
        .where(eq(customers.tenantId, session.user.tenantId))
      for (const c of customerList) {
        customerMap[c.id] = c.name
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

      // Station 3.4 (decision D4), QA-046, fix round 8: the money of every
      // sale of the report is read in four queries and not in five queries
      // per sale: the report of a company with thousands of sales does not
      // run thousands of queries.
      const allocationsBySale = await readSalePaymentAllocationsBatch(
        // The scope comes first (station 1.9b): this report has no branch
        // dimension, so the scope of the company is the scope of the read.
        COMPANY_SCOPE,
        db,
        session.user.tenantId,
        candidateSales.map((sale) => ({
          id: sale.saleId,
          paidAmount: sale.paidAmount,
          status: sale.status,
          voidedAt: sale.voidedAtWallClock,
          createdAt: sale.createdAtWallClock,
        })),
        currency,
        { asOfDate },
      )

      for (const sale of candidateSales) {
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
        const allocations = allocationsBySale.get(sale.saleId)
        if (!allocations) continue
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
          date: sale.saleDay,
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
          // A journal entry that was cancelled after the day of the
          // report was still submitted on that day.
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

      // The money that settled the journal entry invoices, read once, grouped
      // by invoice, and not once per invoice. A receipt that is still a draft,
      // or whose posting day is after the day of the report, had not reached
      // the invoice on that day; a receipt cancelled after the day of the
      // report was still submitted on it — the reading the free credits of
      // receipts take below. A customer credit journal entry allocated
      // against an invoice is a source of its own, with the same eligibility
      // its free credit has below.
      const receiptAllocatedByJeItem = new Map<string, string>()
      const creditJeAllocatedByInvoice = new Map<string, string>()
      if (jeReceivables.length > 0) {
        const receiptAllocations = await db
          .select({
            referenceId: paymentEntryReferences.referenceId,
            total: sql<string>`COALESCE(SUM(CAST(${paymentEntryReferences.allocatedAmount} AS numeric)), 0)`,
          })
          .from(paymentEntryReferences)
          .innerJoin(
            paymentEntries,
            and(
              eq(paymentEntryReferences.paymentEntryId, paymentEntries.id),
              eq(paymentEntries.tenantId, session.user.tenantId),
            ),
          )
          .where(and(
            eq(paymentEntryReferences.tenantId, session.user.tenantId),
            eq(paymentEntryReferences.referenceType, 'journal_entry'),
            // Only the customer receipts posted on or before the day of the
            // report.
            eq(paymentEntries.paymentType, 'receive'),
            eq(paymentEntries.partyType, 'customer'),
            or(
              eq(paymentEntries.status, 'submitted'),
              and(
                eq(paymentEntries.status, 'cancelled'),
                sql`${paymentEntries.cancelledAt} >= ${asOfEnd}`,
              ),
            ),
            sql`${paymentEntries.postingDate} <= ${asOfDate}`,
            // Only the allocations that were made on the day of the report.
            sql`${paymentEntryReferences.createdAt} < ${asOfEnd}`,
          ))
          .groupBy(paymentEntryReferences.referenceId)
        for (const row of receiptAllocations) {
          receiptAllocatedByJeItem.set(row.referenceId, row.total)
        }

        const creditJeAllocations = await db
          .select({
            referenceId: paymentEntryReferences.referenceId,
            total: sql<string>`COALESCE(SUM(CAST(${paymentEntryReferences.allocatedAmount} AS numeric)), 0)`,
          })
          .from(paymentEntryReferences)
          .innerJoin(
            journalEntryItems,
            and(
              eq(paymentEntryReferences.sourceJeItemId, journalEntryItems.id),
              eq(journalEntryItems.tenantId, session.user.tenantId),
            ),
          )
          .innerJoin(
            journalEntries,
            and(
              eq(journalEntryItems.journalEntryId, journalEntries.id),
              eq(journalEntries.tenantId, session.user.tenantId),
            ),
          )
          .where(and(
            eq(paymentEntryReferences.tenantId, session.user.tenantId),
            eq(paymentEntryReferences.referenceType, 'journal_entry'),
            isNull(paymentEntryReferences.paymentEntryId),
            eq(journalEntryItems.partyType, 'customer'),
            sql`CAST(${journalEntryItems.credit} AS numeric) > 0`,
            or(
              eq(journalEntries.status, 'submitted'),
              and(
                eq(journalEntries.status, 'cancelled'),
                sql`${journalEntries.cancelledAt} >= ${asOfEnd}`,
              ),
            ),
            sql`${journalEntries.postingDate} <= ${asOfDate}`,
            sql`${paymentEntryReferences.createdAt} < ${asOfEnd}`,
          ))
          .groupBy(paymentEntryReferences.referenceId)
        for (const row of creditJeAllocations) {
          creditJeAllocatedByInvoice.set(row.referenceId, row.total)
        }
      }

      for (const je of jeReceivables) {
        if (!je.partyId) continue
        const debitAmount = moneyText(je.debit ?? 0, currency)

        // Sum already-allocated (reconciled) amounts for this JE invoice item.
        // The two subtotals are added at their own scales and rounded once,
        // at the currency's decimals, after the sum.
        const allocatedAmount = addMoney(
          receiptAllocatedByJeItem.get(je.jeItemId) ?? '0',
          creditJeAllocatedByInvoice.get(je.jeItemId) ?? '0',
          currency,
        )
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
      //
      // The allocations of the entries are aggregated IN the database (fix
      // round 3, P1-NEW-4): a list of every eligible entry in one inArray
      // grows with the size of the company, and a company with many entries
      // breaks the limit of the parameters of PostgreSQL (65.536), so the
      // report fails as a whole even when the free balance of the entries is
      // small.
      //
      // The free balance starts at the PAID amount of the entry, the same
      // basis the entry itself was created with (fix round 3, P1-NEW-3:
      // paid - allocated - deductions): the received amount is the money of
      // the bank, and the difference between the two is a deduction, which
      // the free balance already carries. An entry of 10.000 that received
      // 8.000 in the bank, allocated 5.000 and deducted 1.000, has 4.000
      // free and not 2.000.
      //
      // The limit of this reading: the reversal of a reconciliation DELETES
      // the reference of the allocation, so the moment of the reversal is
      // lost. A report of a day that is older than the reversal therefore
      // shows the money of the entry as unallocated, even when it was
      // allocated on that day.
      const unallocatedPEs = await db
        .select({
          id: paymentEntries.id,
          entryNumber: paymentEntries.entryNumber,
          postingDate: paymentEntries.postingDate,
          partyId: paymentEntries.partyId,
          partyName: paymentEntries.partyName,
          paidAmount: paymentEntries.paidAmount,
          writeOffAmount: paymentEntries.writeOffAmount,
          // The money of the entry that was allocated on the day of the
          // report.
          allocated: sql<string>`COALESCE(SUM(CAST(${paymentEntryReferences.allocatedAmount} AS numeric)), 0)`,
        })
        .from(paymentEntries)
        .leftJoin(
          paymentEntryReferences,
          and(
            eq(paymentEntryReferences.paymentEntryId, paymentEntries.id),
            eq(paymentEntryReferences.tenantId, session.user.tenantId),
            // Only the allocations that were made on the day of the report.
            sql`${paymentEntryReferences.createdAt} < ${asOfEnd}`,
          ),
        )
        .where(and(
          eq(paymentEntries.tenantId, session.user.tenantId),
          eq(paymentEntries.partyType, 'customer'),
          eq(paymentEntries.paymentType, 'receive'),
          // A payment entry that was cancelled after the day of the
          // report was still submitted on that day.
          or(
            eq(paymentEntries.status, 'submitted'),
            and(
              eq(paymentEntries.status, 'cancelled'),
              sql`${paymentEntries.cancelledAt} >= ${asOfEnd}`,
            ),
          ),
          sql`${paymentEntries.postingDate} <= ${asOfDate}`,
        ))
        .groupBy(paymentEntries.id)

      for (const pe of unallocatedPEs) {
        // The money of the entry that was paid, the money of it that was
        // allocated on the day of the report, and the money that was still
        // free on that day.
        const paidAmount = moneyText(pe.paidAmount ?? 0, currency)
        const allocatedAmount = moneyText(pe.allocated ?? 0, currency)
        const writeOff = moneyText(pe.writeOffAmount ?? 0, currency)
        const unallocatedRaw = subMoney(
          subMoney(paidAmount, allocatedAmount, currency),
          writeOff,
          currency,
        )
        const unallocated = compareMoney(unallocatedRaw, 0, currency) > 0 ? unallocatedRaw : '0'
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

        customerAging[key].payments.push({
          id: pe.id,
          entryNumber: pe.entryNumber,
          sourceType: 'payment_entry',
          date: pe.postingDate,
          // The paid amount of the entry: it is the base of the free
          // balance of the row (fix round 3, P1-NEW-3), so the row adds up
          // (total - allocated - deductions = free).
          totalAmount: paidAmount,
          allocatedAmount,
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
          // A journal entry that was cancelled after the day of the
          // report was still submitted on that day.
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

      // The allocations made from the customer credit journal entries, read
      // once, grouped by the credit item, within the tenant of the report.
      const creditJeAllocated = new Map<string, string>()
      if (jePayments.length > 0) {
        const creditAllocations = await db
          .select({
            sourceJeItemId: paymentEntryReferences.sourceJeItemId,
            total: sql<string>`COALESCE(SUM(CAST(${paymentEntryReferences.allocatedAmount} AS numeric)), 0)`,
          })
          .from(paymentEntryReferences)
          .where(and(
            eq(paymentEntryReferences.tenantId, session.user.tenantId),
            isNotNull(paymentEntryReferences.sourceJeItemId),
            // Only the allocations that were made on the day of the report.
            sql`${paymentEntryReferences.createdAt} < ${asOfEnd}`,
          ))
          .groupBy(paymentEntryReferences.sourceJeItemId)
        for (const row of creditAllocations) {
          if (row.sourceJeItemId) creditJeAllocated.set(row.sourceJeItemId, row.total)
        }
      }

      for (const je of jePayments) {
        if (!je.partyId) continue
        const creditAmount = moneyText(je.credit ?? 0, currency)

        const allocatedAmount = moneyText(creditJeAllocated.get(je.jeItemId) ?? 0, currency)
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
