import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenant } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { requireQuota } from '@/lib/db/storage-quota'
import { authWithCompany } from '@/lib/auth'
import { fromMinor, toMinor } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { moneyNumber } from '@/lib/utils/money-values'
import { readMoneyAmount } from '@/lib/accounting/gl'
import { validateBody } from '@/lib/validation/helpers'
import { paymentReconciliationAllocateSchema } from '@/lib/validation/schemas/accounting'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'

// POST: Auto-allocate payments to invoices using FIFO
export async function POST(request: NextRequest) {
  try {
    const preSession = await authWithCompany()
    if (!preSession) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const permError = requirePermission(preSession, 'manageAccounting')
    if (permError) return permError

    const quotaError = await requireQuota(preSession.user.tenantId, 'essential')
    if (quotaError) return quotaError

    const result = await withAuthTenant(async (session, db) => {
      // Station 1.9b, disposition C (B7): the reconciliation screen has no
      // branch dimension, so a scoped person is refused before any read.
      requireCompanyScreen(scopeOf(session))
      const parsed = await validateBody(request, paymentReconciliationAllocateSchema)
      if (!parsed.success) return parsed.response

      const { payments, invoices } = parsed.data

      // The currency of the tenant decides how many decimals an amount may carry.
      const currency = await getTenantCurrency(db, session.user.tenantId)

      // The amounts arrive as decimal text; an amount with more decimals than the
      // currency has is refused instead of being rounded.
      const paymentAmounts = new Map<string, string>()
      for (const payment of payments) {
        const amount = readMoneyAmount(payment.unallocatedAmount, currency)
        if (amount === null) {
          return NextResponse.json({
            error: 'Each payment needs an amount with at most the decimals of the currency',
          }, { status: 400 })
        }
        paymentAmounts.set(payment.id, amount)
      }

      const invoiceAmounts = new Map<string, string>()
      for (const invoice of invoices) {
        const amount = readMoneyAmount(invoice.outstandingAmount, currency)
        if (amount === null) {
          return NextResponse.json({
            error: 'Each invoice needs an amount with at most the decimals of the currency',
          }, { status: 400 })
        }
        invoiceAmounts.set(invoice.referenceId, amount)
      }

      // Sort by posting date (FIFO)
      const sortedPayments = [...payments].sort((a: { postingDate: string }, b: { postingDate: string }) =>
        new Date(a.postingDate).getTime() - new Date(b.postingDate).getTime()
      )
      const sortedInvoices = [...invoices].sort((a: { postingDate: string }, b: { postingDate: string }) =>
        new Date(a.postingDate).getTime() - new Date(b.postingDate).getTime()
      )

      const allocations: Array<{
        paymentEntryId: string | null
        sourceJeItemId: string | null
        referenceType: string
        referenceId: string
        referenceNumber?: string
        allocatedAmount: number
      }> = []

      // Track the remaining amounts in minor units, so the FIFO split is exact.
      const paymentRemaining = new Map<string, bigint>()
      for (const p of sortedPayments) {
        paymentRemaining.set(p.id, toMinor(paymentAmounts.get(p.id) || '0', currency))
      }

      const invoiceRemaining = new Map<string, bigint>()
      for (const inv of sortedInvoices) {
        invoiceRemaining.set(inv.referenceId, toMinor(invoiceAmounts.get(inv.referenceId) || '0', currency))
      }

      // FIFO allocation
      for (const payment of sortedPayments) {
        let remaining = paymentRemaining.get(payment.id) || BigInt(0)
        if (remaining <= BigInt(0)) continue

        for (const invoice of sortedInvoices) {
          const invRemaining = invoiceRemaining.get(invoice.referenceId) || BigInt(0)
          if (invRemaining <= BigInt(0)) continue

          const allocateUnits = remaining < invRemaining ? remaining : invRemaining
          if (allocateUnits <= BigInt(0)) continue

          allocations.push({
            paymentEntryId: payment.sourceType === 'payment_entry' ? payment.id : null,
            sourceJeItemId: payment.sourceType === 'journal_entry_item' ? payment.id : null,
            referenceType: invoice.referenceType,
            referenceId: invoice.referenceId,
            referenceNumber: invoice.referenceNumber,
            allocatedAmount: moneyNumber(fromMinor(allocateUnits, currency), currency),
          })

          remaining -= allocateUnits
          invoiceRemaining.set(invoice.referenceId, invRemaining - allocateUnits)
          paymentRemaining.set(payment.id, remaining)

          if (remaining <= BigInt(0)) break
        }
      }

      return NextResponse.json({ allocations })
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
