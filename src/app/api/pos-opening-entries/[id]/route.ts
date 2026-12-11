import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import {
  posOpeningEntries,
  posClosingEntries,
  posClosingReconciliation,
  sales,
  payments,
  refunds,
  customerCreditTransactions,
} from '@/lib/db/schema'
import { eq, and, ne, desc, gt, lte, sql, inArray } from 'drizzle-orm'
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
  lockHierarchy,
} from '@/lib/branches'
import { scopeOf, visibleRow } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import {
  computeShiftKeptByMethod,
  groupPaymentsBySaleId,
  groupRefundsBySaleId,
  resolveShiftBreakdownMethods,
  resolveShiftOpeningBalances,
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

    return await withTenant(session, async (db) => {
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
          sales: {
            orderBy: (sales, { desc }) => [desc(sales.createdAt)],
          },
        },
      })

      if (!entry) {
        return NextResponse.json({ error: 'Opening entry not found' }, { status: 404 })
      }

      // Station 1.9b (D): a shift of another branch is invisible to a scoped
      // person, so it is answered like a shift that does not exist: the same
      // body as a missing id.
      const visible = visibleRow(scopeOf(session), entry)
      if (!visible) {
        return NextResponse.json({ error: 'Opening entry not found' }, { status: 404 })
      }

      // Load the active (non-cancelled) closing entry explicitly so cancel-and-reclose
      // always picks the latest active closing entry without leaking reconciliation rows.
      const [activeClosingEntry] = await db
        .select()
        .from(posClosingEntries)
        .where(and(
          eq(posClosingEntries.tenantId, session.user.tenantId),
          eq(posClosingEntries.openingEntryId, id),
          ne(posClosingEntries.status, 'cancelled'),
        ))
        .orderBy(desc(posClosingEntries.closingTime), desc(posClosingEntries.createdAt))
        .limit(1)

      const zeroText = roundMoney('0', currency)

      // Get opening balances by payment method (summing duplicate rows of the same method);
      // shifts with no opening balances reconcile cash alone with opening 0.
      const { textMap: openingBalanceTextMap, numberMap: openingBalances } =
        resolveShiftOpeningBalances(visible.balances, currency)

      const paymentMethodBreakdown: Record<string, {
        sales: number
        returns: number
        netSales: number
        transactionCount: number
      }> = {}

      const expectedAmounts: Record<string, number> = {}
      const variances: Record<string, number> = {}
      const varianceTexts: string[] = []

      // Already closed shifts keep their stored expected/total figures and compute the
      // per-method breakdown using only rows created at or before the active closingTime.
      const closedSnapshot =
        visible.status === 'closed' && activeClosingEntry
          ? activeClosingEntry
          : null

      // Compare timestamps directly in SQL against the active closing entry's closing_time
      // so timestamp-without-timezone values are never shifted by JS Date timezone parsing.
      const closingTimeExpr = closedSnapshot
        ? sql<Date>`(SELECT ${posClosingEntries.closingTime} FROM ${posClosingEntries} WHERE ${posClosingEntries.id} = ${closedSnapshot.id})`
        : null

      const snapshotSaleIdRows = closingTimeExpr && visible.sales.length > 0
        ? await db
            .select({ id: sales.id })
            .from(sales)
            .where(and(
              eq(sales.tenantId, session.user.tenantId),
              eq(sales.posOpeningEntryId, id),
              lte(sales.createdAt, closingTimeExpr),
            ))
        : null

      const snapshotSaleIds = snapshotSaleIdRows
        ? new Set(snapshotSaleIdRows.map((r) => r.id))
        : null
      const scopedSales = snapshotSaleIds
        ? visible.sales.filter((s) => snapshotSaleIds.has(s.id))
        : visible.sales

      const saleIds = scopedSales.map((s) => s.id)
      const returnSaleIds = scopedSales
        .filter((s) => s.isReturn && s.status !== 'void')
        .map((s) => s.id)

      const [paymentRows, postCutoffPaymentRows, refundRows, overpaymentRows] = await Promise.all([
        saleIds.length > 0
          ? db
              .select({
                saleId: payments.saleId,
                method: payments.method,
                amount: payments.amount,
                voidedAt: payments.voidedAt,
                // The reference of the row: the engine of the shift leaves
                // a legacy row that pins the money of the header of a sale
                // that already carried rows (LEGACY_HEADER_PRIOR_ROWS) out
                // of the money of the drawer.
                reference: payments.reference,
              })
              .from(payments)
              .where(and(
                eq(payments.tenantId, session.user.tenantId),
                inArray(payments.saleId, saleIds),
                ...(closingTimeExpr ? [lte(payments.createdAt, closingTimeExpr)] : []),
              ))
          : Promise.resolve([]),
        closingTimeExpr && saleIds.length > 0
          ? db
              .select({ saleId: payments.saleId })
              .from(payments)
              .where(and(
                eq(payments.tenantId, session.user.tenantId),
                inArray(payments.saleId, saleIds),
                gt(payments.createdAt, closingTimeExpr),
              ))
          : Promise.resolve([]),
        returnSaleIds.length > 0
          ? db
              .select({
                saleId: refunds.saleId,
                method: refunds.method,
                amount: refunds.amount,
              })
              .from(refunds)
              .where(and(
                eq(refunds.tenantId, session.user.tenantId),
                inArray(refunds.saleId, returnSaleIds),
                ...(closingTimeExpr ? [lte(refunds.createdAt, closingTimeExpr)] : []),
              ))
          : Promise.resolve([]),
        saleIds.length > 0
          ? db
              .select({
                referenceId: customerCreditTransactions.referenceId,
                customerId: customerCreditTransactions.customerId,
                amount: customerCreditTransactions.amount,
              })
              .from(customerCreditTransactions)
              .where(and(
                eq(customerCreditTransactions.tenantId, session.user.tenantId),
                eq(customerCreditTransactions.type, 'overpayment'),
                eq(customerCreditTransactions.referenceType, 'sale'),
                inArray(customerCreditTransactions.referenceId, saleIds),
                ...(closingTimeExpr ? [lte(customerCreditTransactions.createdAt, closingTimeExpr)] : []),
              ))
          : Promise.resolve([]),
      ])

      const paymentsBySaleId = groupPaymentsBySaleId(paymentRows)
      const postCutoffPaymentSaleIds = new Set(postCutoffPaymentRows.map((p) => p.saleId))
      const refundsBySaleId = groupRefundsBySaleId(refundRows)
      const saleCustomerById = new Map(scopedSales.map((s) => [s.id, s.customerId ?? null]))
      const overpaymentBySaleId = sumCreditedOverpaymentsBySaleId(
        overpaymentRows,
        currency,
        saleCustomerById,
      )

      const shiftResult = computeShiftKeptByMethod({
        currency,
        sales: scopedSales.map((sale) => {
          const salePayments = paymentsBySaleId.get(sale.id) ?? []
          // If a sale has no payment rows at/before cutoff only because its payments arrived
          // after cutoff, do not fall back to the mutated sale.paidAmount header.
          const effectivePaidAmount =
            closingTimeExpr && salePayments.length === 0 && postCutoffPaymentSaleIds.has(sale.id)
              ? zeroText
              : toAmountText(sale.paidAmount)
          return {
            status: sale.status,
            isReturn: sale.isReturn,
            total: toAmountText(sale.total),
            paidAmount: effectivePaidAmount,
            paymentMethod: sale.paymentMethod,
            payments: salePayments,
            refunds: refundsBySaleId.get(sale.id) ?? [],
            creditedOverpayment: overpaymentBySaleId.get(sale.id) ?? null,
          }
        }),
      })

      // The reconciliation of a closed shift: the methods the cashier
      // counted are part of what the shift knows.
      const reconciliationRows = closedSnapshot
        ? await db
            .select()
            .from(posClosingReconciliation)
            .where(and(
              eq(posClosingReconciliation.tenantId, session.user.tenantId),
              eq(posClosingReconciliation.closingEntryId, closedSnapshot.id),
            ))
        : []

      // Every payment method a shift knows (station 3.4, decision D1): the
      // methods of the drawer, and the methods the shift was actually paid
      // with (KNET, for example).
      const allPaymentMethods: PaymentMethod[] = resolveShiftBreakdownMethods([
        ...entry.balances.map((balance) => balance.paymentMethod),
        ...paymentRows.map((row) => row.method),
        ...refundRows.map((row) => row.method),
        ...reconciliationRows.map((row) => row.paymentMethod),
      ])

      allPaymentMethods.forEach((method) => {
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

      let calculatedTotals: {
        totalSales: number
        totalReturns: number
        netSales: number
        totalTransactions: number
      }

      if (closedSnapshot) {
        const recByMethod = new Map(
          reconciliationRows.map((rec) => [rec.paymentMethod, rec])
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

        calculatedTotals = {
          totalSales: Number(roundMoney(toAmountText(closedSnapshot.totalSales), currency)),
          totalReturns: Number(roundMoney(toAmountText(closedSnapshot.totalReturns), currency)),
          netSales: Number(roundMoney(toAmountText(closedSnapshot.netSales), currency)),
          totalTransactions: closedSnapshot.totalTransactions,
        }
      } else {
        allPaymentMethods.forEach((method) => {
          const openingText = openingBalanceTextMap[method] ?? zeroText
          const keptText = shiftResult.keptByMethod[method] ?? zeroText
          expectedAmounts[method] = Number(addMoney(openingText, keptText, currency))
          variances[method] = 0
        })

        calculatedTotals = {
          totalSales: Number(shiftResult.totalSales),
          totalReturns: Number(shiftResult.totalReturns),
          netSales: Number(shiftResult.netSales),
          totalTransactions: shiftResult.transactionCount,
        }
      }

      return NextResponse.json({
        ...visible,
        closingEntry: activeClosingEntry ?? null,
        calculatedTotals,
        paymentMethodBreakdown: {
          openingBalances,
          salesByMethod: paymentMethodBreakdown,
          expectedAmounts,
          varianceByMethod: variances,
          totalVariance: closedSnapshot ? Number(sumMoney(varianceTexts, currency)) : 0,
        },
      })
    })
  } catch (error) {
    // Station 1.9: a branch outside the scope of the person is a 403, not a
    // server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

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

    return await withTenant(session, async (db) => {
      // The hierarchy lock comes first: the branch of the register and of its
      // stock location are read under it, so a move cannot slip in between
      // the check and the write.
      await lockHierarchy(db, session.user.tenantId)

      // Station 1.8, K2: the shift row is locked FOR UPDATE before the sales
      // of the shift are counted, so a checkout cannot slip in between the
      // count and the cancellation.
      const [existing] = await db
        .select()
        .from(posOpeningEntries)
        .where(
          and(
            eq(posOpeningEntries.id, id),
            eq(posOpeningEntries.tenantId, session.user.tenantId)
          )
        )
        .for('update')

      if (!existing) {
        return NextResponse.json({ error: 'Opening entry not found' }, { status: 404 })
      }

      // Station 1.9, K6: a shift of another branch is invisible to a scoped
      // person, so it is answered like a shift that does not exist.
      if (!visibleRow(scopeOf(session), existing)) {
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
            eq(sales.tenantId, session.user.tenantId),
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
          .where(
            and(
              eq(posOpeningEntries.id, id),
              eq(posOpeningEntries.tenantId, session.user.tenantId)
            )
          )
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

      // Station 1.9b, review round 2: the shift event is published only when
      // the branch of the shift is known, so no event of a branch-bound type
      // is ever sent with an empty branch list (B17).
      if (updated?.branchId) {
        logAndBroadcast(session.user.tenantId, 'pos-shift', 'updated', id, { branchIds: [updated.branchId] })
      }

      return NextResponse.json(updated)
    })
  } catch (error) {
    // Station 1.9: a branch outside the scope of the person is a 403, not a
    // server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/pos-opening-entries/[id]', error)
    return NextResponse.json({ error: 'Failed to update opening entry' }, { status: 500 })
  }
}
