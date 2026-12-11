import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenant } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { sales, purchases, journalEntries, journalEntryItems, paymentEntryReferences, refunds } from '@/lib/db/schema'
import { eq, and, inArray, sql, ne } from 'drizzle-orm'
import { absMoney, compareMoney, subMoney, sumMoney } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { moneyNumber, moneyText } from '@/lib/utils/money-values'
import { readSalePaymentAllocationsBatch, saleOutstanding } from '@/lib/sales/outstanding'
import { validateSearchParams } from '@/lib/validation/helpers'
import { outstandingInvoicesQuerySchema } from '@/lib/validation/schemas/accounting'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { COMPANY_SCOPE, requireCompanyScreen, scopeOf } from '@/lib/branches/scope'

export async function GET(request: NextRequest) {
  try {
    const result = await withAuthTenant(async (session, db) => {
      // Station 1.9b, disposition C (B7): the outstanding invoices screen has no
      // branch dimension, so a scoped person is refused before any read.
      requireCompanyScreen(scopeOf(session))

      const permError = requirePermission(session, 'viewAccounting')
      if (permError) return permError

      const parsed = validateSearchParams(request, outstandingInvoicesQuerySchema)
      if (!parsed.success) return parsed.response
      const { partyType, partyId } = parsed.data

      // The currency of the tenant decides the decimals of every outstanding amount.
      const currency = await getTenantCurrency(db, session.user.tenantId)

      const invoices: Array<{
        referenceType: string
        referenceId: string
        referenceNumber: string
        postingDate: string
        totalAmount: number
        paidAmount: number
        outstandingAmount: number
      }> = []

      if (partyType === 'customer') {
        // Outstanding sales invoices.
        //
        // The header of the sale is NOT the filter (fix round 2, the item 2
        // of the review of the section 6): it carries the money of today, and
        // it may be stale. A sale whose money was voided, or whose payment
        // entry was cancelled, still carries the old figure on its header,
        // and the list of the outstanding invoices must not drop it: the
        // customer still owes it. The money of the sale decides, and it is
        // read below with the one definition of the money of a sale.
        const outstandingSales = await db.select({
          id: sales.id,
          invoiceNo: sales.invoiceNo,
          createdAt: sales.createdAt,
          total: sales.total,
          paidAmount: sales.paidAmount,
          status: sales.status,
          voidedAt: sales.voidedAt,
        })
          .from(sales)
          .where(and(
            eq(sales.customerId, partyId),
            ne(sales.status, 'void'),
            // A sale that costs nothing is never outstanding.
            sql`CAST(${sales.total} AS numeric) > 0`,
            eq(sales.isReturn, false),
          ))

        // The money of every sale of the customer is read in one reading and
        // not in five readings per sale: the list of the outstanding
        // invoices of a customer with a long history does not run thousands
        // of queries.
        const allocationsBySale = await readSalePaymentAllocationsBatch(
          // The scope comes first (station 1.9b): this screen has no branch
          // dimension, so the scope is the company scope.
          COMPANY_SCOPE,
          db,
          session.user.tenantId,
          outstandingSales.map((sale) => ({
            id: sale.id,
            paidAmount: sale.paidAmount,
            status: sale.status,
            voidedAt: sale.voidedAt,
            createdAt: sale.createdAt,
          })),
          currency,
        )

        for (const sale of outstandingSales) {
          // Station 3.4 (decision D4): one definition decides what is still
          // due: the payments of the sale, the payment entries that were
          // allocated to it, the journal entries that were reconciled with it
          // and the receivable that the returns already took down. A sale
          // whose returns already settled it is not outstanding any more.
          // The screen is company-only (`requireCompanyScreen` above), so
          // the one batch read above is the elevated read of every branch:
          // the money of a sale is read from the whole company, as before.
          const allocations = allocationsBySale.get(sale.id)
          if (!allocations) continue
          const { totalPaid, outstanding } = saleOutstanding(
            moneyText(sale.total, currency),
            allocations,
            currency,
          )

          if (compareMoney(outstanding, '0', currency) <= 0) continue

          invoices.push({
            referenceType: 'sale',
            referenceId: sale.id,
            referenceNumber: sale.invoiceNo,
            postingDate: new Date(sale.createdAt).toISOString().split('T')[0],
            totalAmount: moneyNumber(sale.total, currency),
            paidAmount: moneyNumber(totalPaid, currency),
            outstandingAmount: moneyNumber(outstanding, currency),
          })
        }

        // Sales returns (credit notes) - unrefunded returns as negative
        const salesReturns = await db.select({
          id: sales.id,
          invoiceNo: sales.invoiceNo,
          createdAt: sales.createdAt,
          total: sales.total,
          paidAmount: sales.paidAmount,
          returnAgainst: sales.returnAgainst,
        })
          .from(sales)
          .where(and(
            eq(sales.customerId, partyId),
            ne(sales.status, 'void'),
            eq(sales.isReturn, true),
            sql`CAST(${sales.paidAmount} AS numeric) < CAST(${sales.total} AS numeric)`,
          ))

        // Station 3.4 (decision D4, fix round 6): the refunds that were made
        // for every return. They say how much of the return was paid back, and
        // how much of it was applied against the original invoice.
        const returnIds = salesReturns.map((row) => row.id)
        const returnRefunds = returnIds.length > 0
          ? await db
              .select({
                saleId: refunds.saleId,
                method: refunds.method,
                amount: refunds.amount,
              })
              .from(refunds)
              .where(and(
                eq(refunds.tenantId, session.user.tenantId),
                inArray(refunds.saleId, returnIds),
              ))
          : []

        for (const ret of salesReturns) {
          const totalAbs = absMoney(ret.total, currency)
          // What was paid back for this return: the money that went out of the
          // drawer and the part that went to the store credit of the customer.
          const settledByRefund = sumMoney(
            returnRefunds
              .filter((row) => row.saleId === ret.id)
              .map((row) => moneyText(row.amount, currency)),
            currency,
          )
          // The part of the return that was applied against its original
          // invoice: it already took the receivable of that invoice down, so
          // the outstanding of the invoice carries it. It must not be counted
          // a second time as a credit note balance of the customer.
          const appliedRaw = ret.returnAgainst
            ? subMoney(totalAbs, settledByRefund, currency)
            : '0'
          const appliedToOriginal = compareMoney(appliedRaw, '0', currency) > 0 ? appliedRaw : '0'
          // What is left of the return that was neither paid back nor applied
          // against the original invoice.
          const headerPaid = moneyText(ret.paidAmount, currency)
          const settledTotal = compareMoney(headerPaid, settledByRefund, currency) > 0
            ? headerPaid
            : settledByRefund
          const unrefundedRaw = subMoney(totalAbs, settledTotal, currency)
          const unrefunded = compareMoney(unrefundedRaw, '0', currency) > 0 ? unrefundedRaw : '0'
          const balanceRaw = subMoney(unrefunded, appliedToOriginal, currency)
          const balance = compareMoney(balanceRaw, '0', currency) > 0 ? balanceRaw : '0'

          if (compareMoney(balance, '0', currency) > 0) {
            invoices.push({
              referenceType: 'sale',
              referenceId: ret.id,
              referenceNumber: `${ret.invoiceNo} (Return)`,
              postingDate: new Date(ret.createdAt).toISOString().split('T')[0],
              totalAmount: moneyNumber(subMoney('0', totalAbs, currency), currency),
              paidAmount: moneyNumber(subMoney('0', settledTotal, currency), currency),
              outstandingAmount: moneyNumber(subMoney('0', balance, currency), currency),
            })
          }
        }
      } else if (partyType === 'supplier') {
        // Outstanding purchase invoices
        const outstandingPurchases = await db.select({
          id: purchases.id,
          purchaseNo: purchases.purchaseNo,
          createdAt: purchases.createdAt,
          total: purchases.total,
          paidAmount: purchases.paidAmount,
        })
          .from(purchases)
          .where(and(
            eq(purchases.supplierId, partyId),
            ne(purchases.status, 'cancelled'),
            ne(purchases.status, 'draft'),
            sql`CAST(${purchases.total} AS numeric) > CAST(${purchases.paidAmount} AS numeric)`,
            eq(purchases.isReturn, false),
          ))

        for (const purchase of outstandingPurchases) {
          invoices.push({
            referenceType: 'purchase',
            referenceId: purchase.id,
            referenceNumber: purchase.purchaseNo,
            postingDate: new Date(purchase.createdAt).toISOString().split('T')[0],
            totalAmount: moneyNumber(purchase.total, currency),
            paidAmount: moneyNumber(purchase.paidAmount, currency),
            outstandingAmount: moneyNumber(subMoney(purchase.total, purchase.paidAmount, currency), currency),
          })
        }

        // Purchase returns (debit notes) - unrefunded returns as negative
        const purchaseReturns = await db.select({
          id: purchases.id,
          purchaseNo: purchases.purchaseNo,
          createdAt: purchases.createdAt,
          total: purchases.total,
          paidAmount: purchases.paidAmount,
        })
          .from(purchases)
          .where(and(
            eq(purchases.supplierId, partyId),
            ne(purchases.status, 'cancelled'),
            eq(purchases.isReturn, true),
            sql`CAST(${purchases.paidAmount} AS numeric) < CAST(${purchases.total} AS numeric)`,
          ))

        for (const ret of purchaseReturns) {
          const unrefunded = subMoney(ret.total, ret.paidAmount, currency)
          if (Number(unrefunded) > 0) {
            invoices.push({
              referenceType: 'purchase',
              referenceId: ret.id,
              referenceNumber: `${ret.purchaseNo} (Return)`,
              postingDate: new Date(ret.createdAt).toISOString().split('T')[0],
              totalAmount: moneyNumber(subMoney('0', ret.total, currency), currency),
              paidAmount: moneyNumber(subMoney('0', ret.paidAmount, currency), currency),
              outstandingAmount: moneyNumber(subMoney('0', unrefunded, currency), currency),
            })
          }
        }
      }

      // Journal entries with party (receivables/payables)
      const jeItems = await db.select({
        id: journalEntryItems.id,
        debit: journalEntryItems.debit,
        credit: journalEntryItems.credit,
        entryNumber: journalEntries.entryNumber,
        postingDate: journalEntries.postingDate,
      })
        .from(journalEntryItems)
        .innerJoin(journalEntries, eq(journalEntryItems.journalEntryId, journalEntries.id))
        .where(and(
          eq(journalEntryItems.partyType, partyType as 'customer' | 'supplier'),
          eq(journalEntryItems.partyId, partyId),
          eq(journalEntries.status, 'submitted'),
          partyType === 'customer'
            ? sql`CAST(${journalEntryItems.debit} AS numeric) > 0`
            : sql`CAST(${journalEntryItems.credit} AS numeric) > 0`,
        ))

      for (const jeItem of jeItems) {
        const amount = partyType === 'customer' ? jeItem.debit : jeItem.credit
        if (Number(amount) <= 0) continue

        const [allocated] = await db.select({
          total: sql<string>`COALESCE(SUM(CAST(${paymentEntryReferences.allocatedAmount} AS numeric)), 0)`,
        })
          .from(paymentEntryReferences)
          .where(and(
            eq(paymentEntryReferences.referenceType, 'journal_entry'),
            eq(paymentEntryReferences.referenceId, jeItem.id),
          ))

        const allocatedAmount = allocated?.total || '0'
        const outstanding = subMoney(amount, allocatedAmount, currency)

        if (Number(outstanding) > 0) {
          invoices.push({
            referenceType: 'journal_entry',
            referenceId: jeItem.id,
            referenceNumber: jeItem.entryNumber,
            postingDate: jeItem.postingDate,
            totalAmount: moneyNumber(amount, currency),
            paidAmount: moneyNumber(allocatedAmount, currency),
            outstandingAmount: moneyNumber(outstanding, currency),
          })
        }
      }

      return NextResponse.json(invoices)
    })

    if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    return result
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }
}
