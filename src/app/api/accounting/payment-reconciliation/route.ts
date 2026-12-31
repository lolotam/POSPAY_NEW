import { NextRequest, NextResponse } from 'next/server'
import { withTenantTransaction } from '@/lib/db'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { paymentEntries, sales, purchases, journalEntries, journalEntryItems, paymentEntryReferences, restaurantBillParts } from '@/lib/db/schema'
import { eq, and, sql, ne, inArray, isNull, isNotNull, or } from 'drizzle-orm'
import { compareMoney, subMoney } from '@/lib/money'
import { purchaseBalanceDue } from '@/lib/purchases/balance'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { moneyNumber, moneyText } from '@/lib/utils/money-values'
import { validateSearchParams } from '@/lib/validation/helpers'
import { paymentReconciliationQuerySchema } from '@/lib/validation/schemas/accounting'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { COMPANY_SCOPE, requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { readSalePaymentAllocationsBatch, saleOutstanding } from '@/lib/sales/outstanding'
import { activeAllocationReferenceCondition } from '@/lib/accounting/journal-allocations'

// GET: Fetch unreconciled data for a party
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    return await withTenantTransaction(session, async (db) => {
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
          eq(paymentEntries.tenantId, session.user.tenantId),
          eq(paymentEntries.partyType, partyType as 'customer' | 'supplier'),
          eq(paymentEntries.paymentType, partyType === 'customer' ? 'receive' : 'pay'),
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
          eq(journalEntryItems.tenantId, session.user.tenantId),
          eq(journalEntries.tenantId, session.user.tenantId),
          eq(journalEntryItems.partyType, partyType as 'customer' | 'supplier'),
          eq(journalEntryItems.partyId, partyId),
          eq(journalEntries.status, 'submitted'),
          partyType === 'customer'
            ? sql`CAST(${journalEntryItems.credit} AS numeric) > 0`
            : sql`CAST(${journalEntryItems.debit} AS numeric) > 0`,
        ))

      for (const jeItem of jePaymentItems) {
        const amount = partyType === 'customer' ? jeItem.credit : jeItem.debit
        if (compareMoney(amount, '0', currency) <= 0) continue

        // Sum already-allocated active amounts for this JE payment item
        const [allocated] = await db.select({
          total: sql<string>`COALESCE(SUM(CAST(${paymentEntryReferences.allocatedAmount} AS numeric)), 0)`,
        })
          .from(paymentEntryReferences)
          .where(and(
            activeAllocationReferenceCondition(session.user.tenantId),
            eq(paymentEntryReferences.sourceJeItemId, jeItem.id),
          ))

        const allocatedAmount = allocated?.total || '0'
        const unallocated = subMoney(amount, allocatedAmount, currency)

        if (compareMoney(unallocated, '0', currency) > 0) {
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
        // Outstanding sales invoices. The header of the sale may be stale and
        // the returns already took a part of the receivable down, so the live
        // money of the batch is read with saleOutstanding below. A split part
        // with a pending verification or without its exact part row is not
        // proposed.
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
          .leftJoin(restaurantBillParts, and(
            eq(restaurantBillParts.tenantId, sales.tenantId),
            eq(restaurantBillParts.branchId, sales.branchId),
            eq(restaurantBillParts.orderId, sales.restaurantOrderId),
            eq(restaurantBillParts.id, sales.restaurantBillPartId),
          ))
          .where(and(
            eq(sales.tenantId, session.user.tenantId),
            eq(sales.customerId, partyId),
            inArray(sales.status, ['pending', 'partial', 'completed']),
            eq(sales.isReturn, false),
            sql`CAST(${sales.total} AS numeric) > 0`,
            or(
              isNull(sales.restaurantBillPartId),
              and(isNotNull(restaurantBillParts.id), isNull(restaurantBillParts.pendingAttemptKey)),
            ),
          ))

        const allocationsBySale = await readSalePaymentAllocationsBatch(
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
          const allocations = allocationsBySale.get(sale.id)
          if (!allocations) continue
          const { outstanding } = saleOutstanding(moneyText(sale.total, currency), allocations, currency)
          if (compareMoney(outstanding, '0', currency) <= 0) continue
          invoices.push({
            referenceType: 'sale',
            referenceId: sale.id,
            referenceNumber: sale.invoiceNo,
            postingDate: new Date(sale.createdAt).toISOString().split('T')[0],
            totalAmount: moneyNumber(sale.total, currency),
            outstandingAmount: moneyNumber(outstanding, currency),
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
          eq(sales.tenantId, session.user.tenantId),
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
          eq(purchases.tenantId, session.user.tenantId),
          eq(purchases.supplierId, partyId),
          ne(purchases.status, 'cancelled'),
          ne(purchases.status, 'draft'),
          sql`CAST(${purchases.total} AS numeric) > CAST(${purchases.paidAmount} AS numeric)`,
          eq(purchases.isReturn, false),
        ))

        for (const purchase of outstandingPurchases) {
          const due = purchaseBalanceDue(purchase, currency)
          if (compareMoney(due, '0', currency) <= 0) continue
          invoices.push({
            referenceType: 'purchase',
            referenceId: purchase.id,
            referenceNumber: purchase.purchaseNo,
            postingDate: new Date(purchase.createdAt).toISOString().split('T')[0],
            totalAmount: moneyNumber(purchase.total, currency),
            outstandingAmount: moneyNumber(due, currency),
          })
        }

        // Purchase returns are debit notes (like sales returns) and cannot be
        // settled through supplier `pay` payment entries (which would post
        // `Dr Payable / Cr Bank`), so they are not listed as payable.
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
          eq(journalEntryItems.tenantId, session.user.tenantId),
          eq(journalEntries.tenantId, session.user.tenantId),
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
        if (compareMoney(amount, '0', currency) <= 0) continue

        // Sum already-allocated active amounts for this JE item
        const [allocated] = await db.select({
          total: sql<string>`COALESCE(SUM(CAST(${paymentEntryReferences.allocatedAmount} AS numeric)), 0)`,
        })
          .from(paymentEntryReferences)
          .where(and(
            activeAllocationReferenceCondition(session.user.tenantId),
            eq(paymentEntryReferences.referenceType, 'journal_entry'),
            eq(paymentEntryReferences.referenceId, jeItem.id),
          ))

        const allocatedAmount = allocated?.total || '0'
        const outstanding = subMoney(amount, allocatedAmount, currency)

        if (compareMoney(outstanding, '0', currency) > 0) {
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
    }, { readSnapshot: true })
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }
}
