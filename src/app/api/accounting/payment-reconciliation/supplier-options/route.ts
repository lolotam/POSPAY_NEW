import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenant } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import {
  journalEntries,
  journalEntryItems,
  paymentEntries,
  paymentEntryReferences,
  purchases,
  suppliers,
} from '@/lib/db/schema'
import { and, asc, eq, gt, ilike, inArray, ne, or, sql } from 'drizzle-orm'
import { escapeLikePattern } from '@/lib/utils/sql'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { logError } from '@/lib/ai/error-logger'
import { compareMoney, subMoney } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { activeAllocationReferenceCondition } from '@/lib/accounting/journal-allocations'

/**
 * GET /api/accounting/payment-reconciliation/supplier-options — the supplier
 * picker of the payment reconciliation screen.
 *
 * The supplier options route answers the ACTIVE suppliers only, so a supplier
 * that was deactivated while invoices were still open could never be
 * reconciled. This route answers the suppliers the screen can work on: every
 * supplier of the company, active or not, that holds at least one transaction
 * the reconciliation can still allocate — an unallocated payment, an open
 * purchase invoice, an unrefunded purchase return, an open journal entry item
 * or an unallocated journal entry payment.
 *
 * The answer carries the id and the name, and nothing else. The permission is
 * the one of the reconciliation screen itself: View Accounting.
 *
 * The read belongs to the tenant of the session: every query filters on that
 * tenant and runs inside the tenant transaction.
 *
 * Query params:
 * - search: only the suppliers whose name contains it.
 */
export async function GET(request: NextRequest) {
  try {
    const result = await withAuthTenant(async (session, db) => {
      // Station 1.9b, disposition C (B7): the reconciliation screen has no
      // branch dimension, so a scoped person is refused before any read.
      requireCompanyScreen(scopeOf(session))

      const permError = requirePermission(session, 'viewAccounting')
      if (permError) return permError

      const tenantId = session.user.tenantId
      const currency = await getTenantCurrency(db, tenantId)
      const search = new URL(request.url).searchParams.get('search')?.trim() || ''
      const partyIds = new Set<string>()

      // Unallocated payments of a supplier.
      const payments = await db
        .select({ partyId: paymentEntries.partyId })
        .from(paymentEntries)
        .where(
          and(
            eq(paymentEntries.tenantId, tenantId),
            eq(paymentEntries.partyType, 'supplier'),
            eq(paymentEntries.paymentType, 'pay'),
            eq(paymentEntries.status, 'submitted'),
            gt(paymentEntries.unallocatedAmount, '0')
          )
        )
      for (const row of payments) if (row.partyId) partyIds.add(row.partyId)

      // Open purchase invoices.
      const openInvoices = await db
        .select({ supplierId: purchases.supplierId })
        .from(purchases)
        .where(
          and(
            eq(purchases.tenantId, tenantId),
            ne(purchases.status, 'cancelled'),
            ne(purchases.status, 'draft'),
            eq(purchases.isReturn, false),
            gt(purchases.total, purchases.paidAmount)
          )
        )
      for (const row of openInvoices) if (row.supplierId) partyIds.add(row.supplierId)

      // Purchase returns that are not refunded yet.
      const openReturns = await db
        .select({ supplierId: purchases.supplierId })
        .from(purchases)
        .where(
          and(
            eq(purchases.tenantId, tenantId),
            ne(purchases.status, 'cancelled'),
            eq(purchases.isReturn, true),
            gt(purchases.total, purchases.paidAmount)
          )
        )
      for (const row of openReturns) if (row.supplierId) partyIds.add(row.supplierId)

      // Journal entry items of a supplier on a submitted entry: a credit is an
      // invoice the supplier is owed, a debit is a payment made to them.
      const jeItems = await db
        .select({
          id: journalEntryItems.id,
          partyId: journalEntryItems.partyId,
          debit: journalEntryItems.debit,
          credit: journalEntryItems.credit,
        })
        .from(journalEntryItems)
        .innerJoin(
          journalEntries,
          and(
            eq(journalEntryItems.journalEntryId, journalEntries.id),
            eq(journalEntries.tenantId, tenantId),
          ),
        )
        .where(
          and(
            eq(journalEntryItems.tenantId, tenantId),
            eq(journalEntryItems.partyType, 'supplier'),
            eq(journalEntries.status, 'submitted'),
            or(gt(journalEntryItems.debit, '0'), gt(journalEntryItems.credit, '0'))
          )
        )

      if (jeItems.length > 0) {
        // What the active payment entries already allocated to those items.
        const allocatedToInvoice = await db
          .select({
            referenceId: paymentEntryReferences.referenceId,
            total: sql<string>`COALESCE(SUM(CAST(${paymentEntryReferences.allocatedAmount} AS numeric)), 0)`,
          })
          .from(paymentEntryReferences)
          .where(
            and(
              activeAllocationReferenceCondition(tenantId),
              eq(paymentEntryReferences.referenceType, 'journal_entry')
            )
          )
          .groupBy(paymentEntryReferences.referenceId)

        const allocatedToPayment = await db
          .select({
            sourceJeItemId: paymentEntryReferences.sourceJeItemId,
            total: sql<string>`COALESCE(SUM(CAST(${paymentEntryReferences.allocatedAmount} AS numeric)), 0)`,
          })
          .from(paymentEntryReferences)
          .where(activeAllocationReferenceCondition(tenantId))
          .groupBy(paymentEntryReferences.sourceJeItemId)

        const invoiceAllocated = new Map(
          allocatedToInvoice.map((row) => [row.referenceId.toLowerCase(), row.total || '0'] as const)
        )
        const paymentAllocated = new Map(
          allocatedToPayment.flatMap((row) => row.sourceJeItemId
            ? [[row.sourceJeItemId.toLowerCase(), row.total || '0'] as const]
            : [])
        )

        for (const item of jeItems) {
          if (!item.partyId) continue
          const itemKey = item.id.toLowerCase()
          const creditRemaining = subMoney(item.credit, invoiceAllocated.get(itemKey) ?? '0', currency)
          if (compareMoney(item.credit, '0', currency) > 0 && compareMoney(creditRemaining, '0', currency) > 0) {
            partyIds.add(item.partyId)
          }
          const debitRemaining = subMoney(item.debit, paymentAllocated.get(itemKey) ?? '0', currency)
          if (compareMoney(item.debit, '0', currency) > 0 && compareMoney(debitRemaining, '0', currency) > 0) {
            partyIds.add(item.partyId)
          }
        }
      }

      const ids = [...partyIds]
      if (ids.length === 0) return NextResponse.json([])

      const conditions = [eq(suppliers.tenantId, tenantId), inArray(suppliers.id, ids)]
      if (search) {
        conditions.push(ilike(suppliers.name, `%${escapeLikePattern(search)}%`))
      }

      const rows = await db
        .select({ id: suppliers.id, name: suppliers.name })
        .from(suppliers)
        .where(and(...conditions))
        .orderBy(asc(suppliers.name))
        .limit(50)

      return NextResponse.json(rows)
    })

    if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    return result
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/accounting/payment-reconciliation/supplier-options', error)
    return NextResponse.json({ error: 'Failed to fetch supplier options' }, { status: 500 })
  }
}
