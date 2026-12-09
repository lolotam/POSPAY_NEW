import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenantTransaction } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { paymentEntries, paymentEntryReferences, sales, purchases, paymentLedger, accountingSettings, journalEntryItems, journalEntries } from '@/lib/db/schema'
import { eq, and, sql } from 'drizzle-orm'
import { compareMoney, subMoney, toDbAmount } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { readMoneyAmount } from '@/lib/accounting/gl'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { requireQuota } from '@/lib/db/storage-quota'
import { authWithCompany } from '@/lib/auth'
import { validateBody } from '@/lib/validation/helpers'
import { paymentReconciliationReconcileSchema } from '@/lib/validation/schemas/accounting'
import { assertRowInScope, scopeOf, visibleRow } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'

// POST: Execute reconciliation - allocate payments to invoices
export async function POST(request: NextRequest) {

  const preSession = await authWithCompany()
  if (!preSession) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const permError = requirePermission(preSession, 'manageAccounting')
  if (permError) return permError

  const quotaError = await requireQuota(preSession.user.tenantId, 'essential')
  if (quotaError) return quotaError

  const parsed = await validateBody(request, paymentReconciliationReconcileSchema)
  if (!parsed.success) return parsed.response

  let result
  try {
    result = await withAuthTenantTransaction(async (session, tx) => {
      const tenantId = session.user.tenantId
      const { allocations } = parsed.data

      // The currency of the tenant decides how many decimals an amount may carry.
      const currency = await getTenantCurrency(tx, tenantId)

      const [settings] = await tx.select().from(accountingSettings).where(eq(accountingSettings.tenantId, tenantId)).limit(1)

      for (const alloc of allocations) {
        const { paymentEntryId, sourceJeItemId, referenceType, referenceId, referenceNumber, allocatedAmount } = alloc
        if ((!paymentEntryId && !sourceJeItemId) || !referenceType || !referenceId || !allocatedAmount) continue

        // The amount arrives as decimal text; an amount with more decimals than the
        // currency has is refused instead of being rounded.
        const allocatedText = readMoneyAmount(allocatedAmount, currency)
        if (allocatedText === null) {
          throw new Error('MONEY_INPUT: The allocated amount must have at most the decimals of the currency')
        }
        const allocated = toDbAmount(allocatedText, currency, { integerDigits: 13 })

        // Variables for payment ledger entry
        let partyType: 'customer' | 'supplier' | null = null
        let partyId: string | null = null
        let postingDate: string = new Date().toISOString().split('T')[0]
        let voucherType: string
        let voucherId: string

        if (paymentEntryId) {
          // === Payment Entry-based allocation (existing flow) ===
          const [pe] = await tx.select().from(paymentEntries).where(eq(paymentEntries.id, paymentEntryId))
          if (!pe || pe.status !== 'submitted') continue
          if (compareMoney(pe.unallocatedAmount, allocatedText, currency) < 0) continue

          partyType = pe.partyType as 'customer' | 'supplier'
          partyId = pe.partyId
          postingDate = pe.postingDate
          voucherType = 'payment_entry'
          voucherId = pe.id

          // Get invoice total for reference
          let totalAmount = '0'
          let outstandingAmount = '0'
          if (referenceType === 'sale') {
            const [sale] = await tx.select().from(sales).where(eq(sales.id, referenceId))
            if (!sale) continue
            totalAmount = sale.total
            outstandingAmount = subMoney(sale.total, sale.paidAmount, currency)
          } else if (referenceType === 'purchase') {
            const [purchase] = await tx.select().from(purchases).where(eq(purchases.id, referenceId))
            if (!purchase) continue
            totalAmount = purchase.total
            outstandingAmount = subMoney(purchase.total, purchase.paidAmount, currency)
          } else if (referenceType === 'journal_entry') {
            const [jeItem] = await tx.select().from(journalEntryItems).where(eq(journalEntryItems.id, referenceId))
            if (!jeItem) continue
            const jeAmount = pe.partyType === 'customer' ? jeItem.debit : jeItem.credit
            const [allocatedRow] = await tx.select({
              total: sql<string>`COALESCE(SUM(CAST(${paymentEntryReferences.allocatedAmount} AS numeric)), 0)`,
            })
              .from(paymentEntryReferences)
              .where(and(
                eq(paymentEntryReferences.referenceType, 'journal_entry'),
                eq(paymentEntryReferences.referenceId, referenceId),
              ))
            const alreadyAllocated = allocatedRow?.total || '0'
            totalAmount = jeAmount
            outstandingAmount = subMoney(jeAmount, alreadyAllocated, currency)
          }

          // Create payment entry reference
          await tx.insert(paymentEntryReferences).values({
            tenantId,
            paymentEntryId,
            sourceJeItemId: null,
            referenceType,
            referenceId,
            referenceNumber: referenceNumber || null,
            totalAmount: toDbAmount(totalAmount, currency, { integerDigits: 13 }),
            outstandingAmount: toDbAmount(outstandingAmount, currency, { integerDigits: 13 }),
            allocatedAmount: allocated,
          })

          // Update payment entry amounts
          await tx.update(paymentEntries).set({
            totalAllocatedAmount: sql`CAST(CAST(${paymentEntries.totalAllocatedAmount} AS numeric) + ${allocated} AS numeric(16,3))`,
            unallocatedAmount: sql`CAST(CAST(${paymentEntries.unallocatedAmount} AS numeric) - ${allocated} AS numeric(16,3))`,
            updatedAt: new Date(),
          }).where(eq(paymentEntries.id, paymentEntryId))

          logAndBroadcast(tenantId, 'payment-entry', 'updated', paymentEntryId)
        } else if (sourceJeItemId) {
          // === JE-based payment allocation (new flow) ===
          const [jeItem] = await tx.select({
            id: journalEntryItems.id,
            debit: journalEntryItems.debit,
            credit: journalEntryItems.credit,
            partyType: journalEntryItems.partyType,
            partyId: journalEntryItems.partyId,
            accountId: journalEntryItems.accountId,
            jeStatus: journalEntries.status,
            jePostingDate: journalEntries.postingDate,
            journalEntryId: journalEntryItems.journalEntryId,
          })
            .from(journalEntryItems)
            .innerJoin(journalEntries, eq(journalEntryItems.journalEntryId, journalEntries.id))
            .where(eq(journalEntryItems.id, sourceJeItemId))

          if (!jeItem || jeItem.jeStatus !== 'submitted') continue

          partyType = jeItem.partyType as 'customer' | 'supplier'
          partyId = jeItem.partyId
          postingDate = jeItem.jePostingDate
          voucherType = 'journal_entry'
          voucherId = jeItem.journalEntryId

          // Payment amount: credit for customers, debit for suppliers
          const jePaymentAmount = partyType === 'customer' ? jeItem.credit : jeItem.debit

          // Check already-allocated from existing references
          const [allocatedRow] = await tx.select({
            total: sql<string>`COALESCE(SUM(CAST(${paymentEntryReferences.allocatedAmount} AS numeric)), 0)`,
          })
            .from(paymentEntryReferences)
            .where(eq(paymentEntryReferences.sourceJeItemId, sourceJeItemId))

          const alreadyAllocated = allocatedRow?.total || '0'
          const remaining = subMoney(jePaymentAmount, alreadyAllocated, currency)
          if (compareMoney(remaining, allocatedText, currency) < 0) continue

          // Get invoice total for reference
          let totalAmount = '0'
          let outstandingAmount = '0'
          if (referenceType === 'sale') {
            const [sale] = await tx.select().from(sales).where(eq(sales.id, referenceId))
            if (!sale) continue
            totalAmount = sale.total
            outstandingAmount = subMoney(sale.total, sale.paidAmount, currency)
          } else if (referenceType === 'purchase') {
            const [purchase] = await tx.select().from(purchases).where(eq(purchases.id, referenceId))
            if (!purchase) continue
            totalAmount = purchase.total
            outstandingAmount = subMoney(purchase.total, purchase.paidAmount, currency)
          } else if (referenceType === 'journal_entry') {
            const [invJeItem] = await tx.select().from(journalEntryItems).where(eq(journalEntryItems.id, referenceId))
            if (!invJeItem) continue
            const jeAmount = partyType === 'customer' ? invJeItem.debit : invJeItem.credit
            const [invAllocated] = await tx.select({
              total: sql<string>`COALESCE(SUM(CAST(${paymentEntryReferences.allocatedAmount} AS numeric)), 0)`,
            })
              .from(paymentEntryReferences)
              .where(and(
                eq(paymentEntryReferences.referenceType, 'journal_entry'),
                eq(paymentEntryReferences.referenceId, referenceId),
              ))
            totalAmount = jeAmount
            outstandingAmount = subMoney(jeAmount, invAllocated?.total || '0', currency)
          }

          // Create payment entry reference with sourceJeItemId
          await tx.insert(paymentEntryReferences).values({
            tenantId,
            paymentEntryId: null,
            sourceJeItemId,
            referenceType,
            referenceId,
            referenceNumber: referenceNumber || null,
            totalAmount: toDbAmount(totalAmount, currency, { integerDigits: 13 }),
            outstandingAmount: toDbAmount(outstandingAmount, currency, { integerDigits: 13 }),
            allocatedAmount: allocated,
          })

          logAndBroadcast(tenantId, 'journal-entry', 'updated', jeItem.journalEntryId)
        } else {
          continue
        }

        // Update invoice outstanding (same for both PE and JE-based)
        //
        // Station 1.9, K6: the branch of every invoice the payment is
        // allocated to is read in this transaction and checked, so a scoped
        // person never writes an invoice of a branch outside their scope. An
        // invoice of another branch is invisible on the money tables, so it is
        // answered like an invoice that does not exist.
        const branchScope = scopeOf(session)
        if (referenceType === 'sale') {
          const [targetSale] = await tx
            .select({ id: sales.id, branchId: sales.branchId })
            .from(sales)
            .where(and(
              eq(sales.id, referenceId),
              eq(sales.tenantId, tenantId),
            ))
            .limit(1)

          if (!visibleRow(branchScope, targetSale)) {
            return NextResponse.json({ error: 'Invoice not found' }, { status: 404 })
          }

          await tx.update(sales).set({
            paidAmount: sql`CAST(CAST(${sales.paidAmount} AS numeric) + ${allocated} AS numeric(14,3))`,
            status: sql`CASE
              WHEN CAST(CAST(${sales.paidAmount} AS numeric) + ${allocated} AS numeric(14,3)) >= CAST(${sales.total} AS numeric) THEN 'completed'
              WHEN CAST(CAST(${sales.paidAmount} AS numeric) + ${allocated} AS numeric(14,3)) > 0 THEN 'partial'
              ELSE ${sales.status}
            END`,
          }).where(eq(sales.id, referenceId))
          logAndBroadcast(tenantId, 'sale', 'updated', referenceId)
        } else if (referenceType === 'purchase') {
          const [targetPurchase] = await tx
            .select({ id: purchases.id, branchId: purchases.branchId })
            .from(purchases)
            .where(and(
              eq(purchases.id, referenceId),
              eq(purchases.tenantId, tenantId),
            ))
            .limit(1)

          if (targetPurchase) {
            try {
              assertRowInScope(branchScope, targetPurchase)
            } catch (error) {
              const refusal = hierarchyErrorResponse(error)
              if (refusal) return refusal
              throw error
            }
          }

          await tx.update(purchases).set({
            paidAmount: sql`CAST(CAST(${purchases.paidAmount} AS numeric) + ${allocated} AS numeric(14,3))`,
            status: sql`CASE
              WHEN CAST(CAST(${purchases.paidAmount} AS numeric) + ${allocated} AS numeric(14,3)) >= CAST(${purchases.total} AS numeric) THEN 'paid'
              WHEN CAST(CAST(${purchases.paidAmount} AS numeric) + ${allocated} AS numeric(14,3)) > 0 THEN 'partial'
              ELSE ${purchases.status}
            END`,
          }).where(eq(purchases.id, referenceId))
          logAndBroadcast(tenantId, 'purchase', 'updated', referenceId)
        } else if (referenceType === 'journal_entry') {
          logAndBroadcast(tenantId, 'journal-entry', 'updated', referenceId)
        }

        // Create payment ledger entry
        if (partyType && partyId) {
          const accountType = partyType === 'customer' ? 'receivable' : 'payable'
          const accountId = partyType === 'customer'
            ? settings?.defaultReceivableAccountId
            : settings?.defaultPayableAccountId

          if (accountId) {
            await tx.insert(paymentLedger).values({
              tenantId,
              postingDate,
              accountType,
              accountId,
              partyType,
              partyId,
              voucherType: voucherType!,
              voucherId: voucherId!,
              againstVoucherType: referenceType,
              againstVoucherId: referenceId,
              // Negative = reduces the outstanding balance.
              amount: toDbAmount(subMoney('0', allocatedText, currency), currency, { integerDigits: 13 }),
            })
          }
        }
      }

      return NextResponse.json({ success: true, reconciled: allocations.length })
    })
  } catch (error) {
    // Station 1.9: a branch outside the scope of the person is a 403.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    // The transaction rolled back; the request only carries a bad money amount.
    if ((error as Error).message?.startsWith('MONEY_INPUT:')) {
      return NextResponse.json(
        { error: (error as Error).message.replace('MONEY_INPUT: ', '') },
        { status: 400 }
      )
    }
    throw error
  }

  if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return result
}
