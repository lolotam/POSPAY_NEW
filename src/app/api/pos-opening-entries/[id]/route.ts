import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { posOpeningEntries, sales, customerCreditTransactions } from '@/lib/db/schema'
import { eq, and, sql, inArray } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import type { PaymentMethod } from '@/lib/db/schema'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { updatePosOpeningEntrySchema } from '@/lib/validation/schemas/pos'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { addMoney, roundMoney, subMoney, sumMoney } from '@/lib/money'
import { toAmountText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import {
  computeShiftKeptByMethod,
  sumCreditedOverpaymentsBySaleId,
} from '@/lib/utils/pos-calculations'

// GET a single opening entry
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

    return await withTenant(session.user.tenantId, async (db) => {
      const currency = await getTenantCurrency(db, session.user.tenantId)
      const entry = await db.query.posOpeningEntries.findFirst({
        where: eq(posOpeningEntries.id, id),
        with: {
          posProfile: {
            with: {
              warehouse: true,
              paymentMethods: true,
            },
          },
          warehouse: true,
          balances: true,
          user: { columns: { id: true, fullName: true, email: true, role: true } },
          closingEntry: {
            with: {
              reconciliation: true,
            },
          },
          sales: {
            orderBy: (sales, { desc }) => [desc(sales.createdAt)],
            with: {
              payments: true,
            },
          },
        },
      })

      if (!entry) {
        return NextResponse.json({ error: 'Opening entry not found' }, { status: 404 })
      }

      const saleIds = entry.sales.map((s) => s.id)
      const overpaymentRows = saleIds.length > 0
        ? await db
            .select({
              referenceId: customerCreditTransactions.referenceId,
              amount: customerCreditTransactions.amount,
            })
            .from(customerCreditTransactions)
            .where(and(
              eq(customerCreditTransactions.tenantId, session.user.tenantId),
              eq(customerCreditTransactions.type, 'overpayment'),
              eq(customerCreditTransactions.referenceType, 'sale'),
              inArray(customerCreditTransactions.referenceId, saleIds),
            ))
        : []

      const overpaymentBySaleId = sumCreditedOverpaymentsBySaleId(overpaymentRows, currency)

      const shiftResult = computeShiftKeptByMethod({
        currency,
        sales: entry.sales.map((sale) => ({
          status: sale.status,
          isReturn: sale.isReturn,
          total: toAmountText(sale.total),
          paidAmount: toAmountText(sale.paidAmount),
          paymentMethod: sale.paymentMethod,
          payments: (sale.payments ?? []).map((payment) => ({
            method: payment.method,
            amount: toAmountText(payment.amount),
            voidedAt: payment.voidedAt,
          })),
          creditedOverpayment: overpaymentBySaleId.get(sale.id) ?? null,
        })),
      })

      // Aggregate sales by payment method
      const paymentMethodBreakdown: Record<string, {
        sales: number
        returns: number
        netSales: number
        transactionCount: number
      }> = {}

      // Initialize with all possible payment methods from the schema
      const allPaymentMethods: PaymentMethod[] = ['cash', 'card', 'bank_transfer', 'credit', 'gift_card']
      const zeroText = roundMoney('0', currency)

      allPaymentMethods.forEach(method => {
        const mt = shiftResult.methodTotals[method]
        paymentMethodBreakdown[method] = mt
          ? {
              sales: Number(mt.sales),
              returns: Number(mt.returns),
              netSales: Number(mt.netSales),
              transactionCount: mt.transactionCount,
            }
          : {
              sales: 0,
              returns: 0,
              netSales: 0,
              transactionCount: 0,
            }
      })

      // Get opening balances by payment method
      const openingBalanceTextMap: Record<string, string> = {}
      const openingBalances: Record<string, number> = {}
      entry.balances.forEach(balance => {
        const method = balance.paymentMethod as PaymentMethod
        if (method) {
          const openingText = roundMoney(toAmountText(balance.openingAmount), currency)
          openingBalanceTextMap[method] = openingText
          openingBalances[method] = Number(openingText)
        }
      })

      // Already closed shifts keep their stored figures; open shifts compute expected = opening + kept.
      const closedSnapshot =
        entry.status === 'closed' && entry.closingEntry && entry.closingEntry.status !== 'cancelled'
          ? entry.closingEntry
          : null

      const expectedAmounts: Record<string, number> = {}
      const variances: Record<string, number> = {}
      const varianceTexts: string[] = []

      if (closedSnapshot) {
        const recByMethod = new Map(
          closedSnapshot.reconciliation.map((rec) => [rec.paymentMethod, rec])
        )
        allPaymentMethods.forEach((method) => {
          const rec = recByMethod.get(method)
          if (rec) {
            const expText = roundMoney(toAmountText(rec.expectedAmount), currency)
            const actText = roundMoney(toAmountText(rec.actualAmount), currency)
            const diffText = subMoney(actText, expText, currency)
            expectedAmounts[method] = Number(expText)
            variances[method] = Number(diffText)
            varianceTexts.push(diffText)
          } else {
            expectedAmounts[method] = openingBalances[method] || 0
            variances[method] = 0
          }
        })
      } else {
        allPaymentMethods.forEach((method) => {
          const openingText = openingBalanceTextMap[method] ?? zeroText
          const keptText = shiftResult.keptByMethod[method] ?? zeroText
          expectedAmounts[method] = Number(addMoney(openingText, keptText, currency))
          variances[method] = 0
        })
      }

      const calculatedTotals = closedSnapshot
        ? {
            totalSales: Number(roundMoney(toAmountText(closedSnapshot.totalSales), currency)),
            totalReturns: Number(roundMoney(toAmountText(closedSnapshot.totalReturns), currency)),
            netSales: Number(roundMoney(toAmountText(closedSnapshot.netSales), currency)),
            totalTransactions: closedSnapshot.totalTransactions,
          }
        : {
            totalSales: Number(shiftResult.totalSales),
            totalReturns: Number(shiftResult.totalReturns),
            netSales: Number(shiftResult.netSales),
            totalTransactions: shiftResult.transactionCount,
          }

      return NextResponse.json({
        ...entry,
        calculatedTotals,
        paymentMethodBreakdown: {
          openingBalances,
          salesByMethod: paymentMethodBreakdown,
          expectedAmounts,
          varianceByMethod: variances,
          totalVariance: closedSnapshot ? Number(sumMoney(varianceTexts, currency)) : 0,
        }
      })
    })
  } catch (error) {
    logError('api/pos-opening-entries/[id]', error)
    return NextResponse.json({ error: 'Failed to fetch opening entry' }, { status: 500 })
  }
}

// PUT update an opening entry (e.g., add notes, cancel)
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const permError = requirePermission(session, 'managePOS')
    if (permError) return permError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data
    const parsed = await validateBody(request, updatePosOpeningEntrySchema)
    if (!parsed.success) return parsed.response
    const { notes, status, cancellationReason } = parsed.data

    return await withTenant(session.user.tenantId, async (db) => {
      const existing = await db.query.posOpeningEntries.findFirst({
        where: eq(posOpeningEntries.id, id),
      })

      if (!existing) {
        return NextResponse.json({ error: 'Opening entry not found' }, { status: 404 })
      }

      // Only the owner of the shift or manager/owner can modify
      if (existing.userId !== session.user.id && !['owner', 'manager'].includes(session.user.role)) {
        return NextResponse.json({ error: 'You can only modify your own shifts' }, { status: 403 })
      }

      // Cannot modify closed or already cancelled shifts
      if (existing.status === 'closed') {
        return NextResponse.json({ error: 'Cannot modify a closed shift. Cancel the closing entry first.' }, { status: 400 })
      }
      if (existing.status === 'cancelled') {
        return NextResponse.json({ error: 'Shift is already cancelled' }, { status: 400 })
      }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const updateData: any = {}
      if (notes !== undefined) updateData.notes = notes
      if (status === 'cancelled') {
        // Only owners/managers can cancel shifts
        if (!['owner', 'manager'].includes(session.user.role)) {
          return NextResponse.json({ error: 'Only owners and managers can cancel shifts' }, { status: 403 })
        }

        // Require cancellation reason
        if (!cancellationReason) {
          return NextResponse.json({ error: 'Cancellation reason is required' }, { status: 400 })
        }

        // Check if shift has any sales — cannot cancel if sales exist
        const [{ count: saleCount }] = await db
          .select({ count: sql<number>`count(*)::int` })
          .from(sales)
          .where(and(
            eq(sales.posOpeningEntryId, id),
            sql`${sales.status} != 'void'`
          ))

        if (saleCount > 0) {
          return NextResponse.json({
            error: `Cannot cancel shift with ${saleCount} sale(s). Void all sales first or close the shift normally.`,
          }, { status: 400 })
        }

        updateData.status = 'cancelled'
        updateData.cancellationReason = cancellationReason
        updateData.cancelledAt = new Date()
        updateData.cancelledBy = session.user.id
      }

      if (Object.keys(updateData).length > 0) {
        await db.update(posOpeningEntries)
          .set(updateData)
          .where(eq(posOpeningEntries.id, id))
      }

      const updated = await db.query.posOpeningEntries.findFirst({
        where: eq(posOpeningEntries.id, id),
        with: {
          posProfile: true,
          warehouse: true,
          balances: true,
          user: { columns: { id: true, fullName: true, email: true, role: true } },
        },
      })

      logAndBroadcast(session.user.tenantId, 'pos-shift', 'updated', id)

      return NextResponse.json(updated)
    })
  } catch (error) {
    logError('api/pos-opening-entries/[id]', error)
    return NextResponse.json({ error: 'Failed to update opening entry' }, { status: 500 })
  }
}
