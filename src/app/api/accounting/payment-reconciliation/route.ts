import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenant } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { paymentEntries, sales, purchases, journalEntries, journalEntryItems, paymentEntryReferences } from '@/lib/db/schema'
import { eq, and, sql, ne } from 'drizzle-orm'
import { subMoney } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { moneyNumber, moneyText } from '@/lib/utils/money-values'
import { validateSearchParams } from '@/lib/validation/helpers'
import { paymentReconciliationQuerySchema } from '@/lib/validation/schemas/accounting'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'

// GET: Fetch unreconciled data for a party
export async function GET(request: NextRequest) {
  try {
    const result = await withAuthTenant(async (session, db) => {
      // Station 1.9b, disposition C (B7): the reconciliation screen has no
      // branch dimension, so a scoped person is refused before any read.
      requireCompanyScreen(scopeOf(session))

      const permError = requirePermission(session, 'viewAccounting')
      if (permError) return permError

      const parsed = validateSearchParams(request, paymentReconciliationQuerySchema)
      if (!parsed.success) return parsed.response
      const { partyType, partyId } = parsed.data

      // The currency of the tenant decides the decimals of every amount.
      const currency = await getTenantCurrency(db, session.user.tenantId)

      // Fetch unallocated payments from payment_entries
      const pePayments = await db.select({
        id: paymentEntries.id,
        entryNumber: paymentEntries.entryNumber,
        postingDate: paymentEntries.postingDate,
        paidAmount: paymentEntries.paidAmount,
        unallocatedAmount: paymentEntries.unallocatedAmount,
        referenceNo: paymentEntries.referenceNo,
      })
        .from(paymentEntries)
        .where(and(
          eq(paymentEntries.partyType, partyType as 'customer' | 'supplier'),
          eq(paymentEntries.partyId, partyId),
          eq(paymentEntries.status, 'submitted'),
          sql`CAST(${paymentEntries.unallocatedAmount} AS numeric) > 0`,
        ))

      const unallocatedPayments: Array<{
        id: string
        sourceType: 'payment_entry' | 'journal_entry_item'
        entryNumber: string
        postingDate: string
        paidAmount: string
        unallocatedAmount: string
        referenceNo: string | null
      }> = pePayments.map(p => ({ ...p, sourceType: 'payment_entry' as const }))

      // Fetch JE-based payments (payment direction)
      // For customers: credit > 0 means payment received from customer via JE
      // For suppliers: debit > 0 means payment made to supplier via JE
      const jePaymentItems = await db.select({
        id: journalEntryItems.id,
        journalEntryId: journalEntryItems.journalEntryId,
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
            ? sql`CAST(${journalEntryItems.credit} AS numeric) > 0`
            : sql`CAST(${journalEntryItems.debit} AS numeric) > 0`,
        ))

      for (const jeItem of jePaymentItems) {
        const amount = partyType === 'customer' ? jeItem.credit : jeItem.debit
        if (Number(amount) <= 0) continue

        // Sum already-allocated amounts for this JE payment item
        const [allocated] = await db.select({
          total: sql<string>`COALESCE(SUM(CAST(${paymentEntryReferences.allocatedAmount} AS numeric)), 0)`,
        })
          .from(paymentEntryReferences)
          .where(eq(paymentEntryReferences.sourceJeItemId, jeItem.id))

        const allocatedAmount = allocated?.total || '0'
        const unallocated = subMoney(amount, allocatedAmount, currency)

        if (Number(unallocated) > 0) {
          unallocatedPayments.push({
            id: jeItem.id,
            sourceType: 'journal_entry_item',
            entryNumber: jeItem.entryNumber,
            postingDate: jeItem.postingDate,
            paidAmount: moneyText(amount, currency),
            unallocatedAmount: moneyText(unallocated, currency),
            referenceNo: null,
          })
        }
      }

      // Fetch outstanding invoices
      const invoices: Array<{
        referenceType: string
        referenceId: string
        referenceNumber: string
        postingDate: string
        totalAmount: number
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
        }).from(sales).where(and(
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
            outstandingAmount: moneyNumber(subMoney(sale.total, sale.paidAmount, currency), currency),
          })
        }

        // Sales returns (credit notes) - unrefunded returns show as negative outstanding
        const salesReturns = await db.select({
          id: sales.id,
          invoiceNo: sales.invoiceNo,
          createdAt: sales.createdAt,
          total: sales.total,
          paidAmount: sales.paidAmount,
        }).from(sales).where(and(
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
              outstandingAmount: moneyNumber(subMoney('0', unrefunded, currency), currency),
            })
          }
        }
      } else {
        // Outstanding purchase invoices
        const outstandingPurchases = await db.select({
          id: purchases.id,
          purchaseNo: purchases.purchaseNo,
          createdAt: purchases.createdAt,
          total: purchases.total,
          paidAmount: purchases.paidAmount,
        }).from(purchases).where(and(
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
            outstandingAmount: moneyNumber(subMoney(purchase.total, purchase.paidAmount, currency), currency),
          })
        }

        // Purchase returns (debit notes) - unrefunded returns show as negative outstanding
        const purchaseReturns = await db.select({
          id: purchases.id,
          purchaseNo: purchases.purchaseNo,
          createdAt: purchases.createdAt,
          total: purchases.total,
          paidAmount: purchases.paidAmount,
        }).from(purchases).where(and(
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
              outstandingAmount: moneyNumber(subMoney('0', unrefunded, currency), currency),
            })
          }
        }
      }

      // Fetch outstanding journal entries with party
      // For customers: debit entries create receivables
      // For suppliers: credit entries create payables
      const jeItems = await db.select({
        id: journalEntryItems.id,
        journalEntryId: journalEntryItems.journalEntryId,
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

      // For each JE item, calculate already-allocated amount from paymentEntryReferences
      for (const jeItem of jeItems) {
        const amount = partyType === 'customer' ? jeItem.debit : jeItem.credit
        if (Number(amount) <= 0) continue

        // Sum already-allocated amounts for this JE item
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
            outstandingAmount: moneyNumber(outstanding, currency),
          })
        }
      }

      return NextResponse.json({ payments: unallocatedPayments, invoices })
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
