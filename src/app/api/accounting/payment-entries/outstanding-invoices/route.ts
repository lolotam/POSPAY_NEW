import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenant } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { sales, purchases, journalEntries, journalEntryItems, paymentEntryReferences } from '@/lib/db/schema'
import { eq, and, sql, ne } from 'drizzle-orm'
import { subMoney } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { moneyNumber } from '@/lib/utils/money-values'
import { validateSearchParams } from '@/lib/validation/helpers'
import { outstandingInvoicesQuerySchema } from '@/lib/validation/schemas/accounting'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'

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
        // Outstanding sales invoices
        const outstandingSales = await db.select({
          id: sales.id,
          invoiceNo: sales.invoiceNo,
          createdAt: sales.createdAt,
          total: sales.total,
          paidAmount: sales.paidAmount,
        })
          .from(sales)
          .where(and(
            eq(sales.customerId, partyId),
            ne(sales.status, 'void'),
            sql`CAST(${sales.total} AS numeric) > CAST(${sales.paidAmount} AS numeric)`,
            eq(sales.isReturn, false),
          ))

        for (const sale of outstandingSales) {
          invoices.push({
            referenceType: 'sale',
            referenceId: sale.id,
            referenceNumber: sale.invoiceNo,
            postingDate: new Date(sale.createdAt).toISOString().split('T')[0],
            totalAmount: moneyNumber(sale.total, currency),
            paidAmount: moneyNumber(sale.paidAmount, currency),
            outstandingAmount: moneyNumber(subMoney(sale.total, sale.paidAmount, currency), currency),
          })
        }

        // Sales returns (credit notes) - unrefunded returns as negative
        const salesReturns = await db.select({
          id: sales.id,
          invoiceNo: sales.invoiceNo,
          createdAt: sales.createdAt,
          total: sales.total,
          paidAmount: sales.paidAmount,
        })
          .from(sales)
          .where(and(
            eq(sales.customerId, partyId),
            ne(sales.status, 'void'),
            eq(sales.isReturn, true),
            sql`CAST(${sales.paidAmount} AS numeric) < CAST(${sales.total} AS numeric)`,
          ))

        for (const ret of salesReturns) {
          const unrefunded = subMoney(ret.total, ret.paidAmount, currency)
          if (Number(unrefunded) > 0) {
            invoices.push({
              referenceType: 'sale',
              referenceId: ret.id,
              referenceNumber: `${ret.invoiceNo} (Return)`,
              postingDate: new Date(ret.createdAt).toISOString().split('T')[0],
              totalAmount: moneyNumber(subMoney('0', ret.total, currency), currency),
              paidAmount: moneyNumber(subMoney('0', ret.paidAmount, currency), currency),
              outstandingAmount: moneyNumber(subMoney('0', unrefunded, currency), currency),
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
