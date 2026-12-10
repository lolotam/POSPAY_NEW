import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { db as rawDb, withTenantTransaction } from '@/lib/db'
import { requireQuota } from '@/lib/db/storage-quota'
import { nextDailyCounterNumber } from '@/lib/db/document-number'
import {
  posOpeningEntries,
  posClosingEntries,
  posClosingReconciliation,
  refunds,
  customerCreditTransactions,
} from '@/lib/db/schema'
import { eq, and, inArray } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { postPosShiftVarianceToGL } from '@/lib/accounting/auto-post'
import { requireAccountingConfig } from '@/lib/accounting/validate-config'
import type { PaymentMethod } from '@/lib/db/schema'
import {
  computeShiftKeptByMethod,
  getPaymentMethodLabel,
  groupRefundsBySaleId,
  resolveShiftOpeningBalances,
  sumCreditedOverpaymentsBySaleId,
} from '@/lib/utils/pos-calculations'
import { requirePermission } from '@/lib/auth/roles'
import { validateBody } from '@/lib/validation'
import { closePosShiftSchema } from '@/lib/validation/schemas/pos'
import { validateParams } from '@/lib/validation/helpers'
import { requireBranchAccess, scopeOf, visibleRow } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { absMoney, addMoney, compareMoneyExact, isZeroMoney, parseMoneyInput, roundMoney, subMoney, sumMoney, toDbAmount, toMinor } from '@/lib/money'
import { toAmountText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { posClosingEntryInsert } from '@/lib/branches/inserts'

// POST close a shift with enhanced payment method validation and optimistic locking
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'createSales')
    if (permError) return permError

    const quotaError = await requireQuota(session.user.tenantId, 'essential')
    if (quotaError) return quotaError

    // Pre-validate accounting config before starting transaction
    //
    // Station 1.9b (B6): this is the only use of the privileged handle in
    // this route. The check reads the tenant-wide `accounting_settings` row
    // (a table without a branch dimension), so no branch data is read
    // through it. Every read and every write of the shift below runs on the
    // tenant handle of the request.
    const acctError = await requireAccountingConfig(rawDb, session.user.tenantId, 'pos_shift_close')
    if (acctError) return acctError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data
    const parsed = await validateBody(request, closePosShiftSchema)
    if (!parsed.success) return parsed.response
    const { actualAmounts, notes, version: _version, posProfileId } = parsed.data

    return await withTenantTransaction(session, async (db) => {
      const currency = await getTenantCurrency(db, session.user.tenantId)

      // Station 1.8, K2: the shift row is locked FOR UPDATE BEFORE the sales
      // of the shift are read and counted, so a checkout cannot slip in
      // between the read and the close.
      const [lockedOpening] = await db
        .select({
          id: posOpeningEntries.id,
          status: posOpeningEntries.status,
          posProfileId: posOpeningEntries.posProfileId,
          branchId: posOpeningEntries.branchId,
        })
        .from(posOpeningEntries)
        .where(
          and(
            eq(posOpeningEntries.id, id),
            eq(posOpeningEntries.tenantId, session.user.tenantId),
          )
        )
        .for('update')

      if (!lockedOpening) {
        return NextResponse.json({
          error: 'Opening entry not found or already closed'
        }, { status: 404 })
      }

      // Station 1.8: the register of the closing has to be the register of
      // the shift that is closed. The closing never infers a register from
      // the latest assignment of the register.
      if (posProfileId && posProfileId !== lockedOpening.posProfileId) {
        return NextResponse.json({
          error: 'This shift was opened on another register.',
          reason: 'PROFILE_MISMATCH',
        }, { status: 409 })
      }

      // Get the opening entry with optimistic locking check
      const openingEntry = await db.query.posOpeningEntries.findFirst({
        where: and(
          eq(posOpeningEntries.id, id),
          eq(posOpeningEntries.status, 'open') // Ensure it's still open
        ),
        with: {
          posProfile: true,
          warehouse: true,
          balances: true,
          sales: {
            with: {
              payments: true,
            },
          },
        },
      })

      if (!openingEntry) {
        return NextResponse.json({ 
          error: 'Opening entry not found or already closed' 
        }, { status: 404 })
      }

      // Station 1.9, K6: a shift of another branch is invisible to a scoped
      // person, so it is answered like a shift that does not exist.
      if (!visibleRow(scopeOf(session), openingEntry)) {
        return NextResponse.json({ error: 'Opening entry not found or already closed' }, { status: 404 })
      }

      // Only the owner of the shift or manager/owner can close
      if (openingEntry.userId !== session.user.id && !['owner', 'manager'].includes(session.user.role)) {
        return NextResponse.json({ error: 'You can only close your own shifts' }, { status: 403 })
      }

      // Load opening balances in exact decimal text (summing duplicate rows of the same method);
      // shifts with no opening balances reconcile cash alone with opening 0.
      const {
        methods: openingPaymentMethods,
        textMap: openingBalanceTextMap,
        numberMap: openingBalanceMap,
      } = resolveShiftOpeningBalances(openingEntry.balances, currency)

      // Validate actual amounts: reject duplicates, unsafe minor units / non-round-tripping floats,
      // and inputs with more decimals than the currency.
      const actualAmountsTextMap: Record<string, string> = {}
      const closingPaymentMethods: PaymentMethod[] = []

      for (const item of actualAmounts) {
        const method = item.paymentMethod as PaymentMethod
        if (method) {
          if (method in actualAmountsTextMap) {
            return NextResponse.json({
              error: `Duplicate payment method in actualAmounts: ${method}`,
            }, { status: 400 })
          }

          const rawAmountText = toAmountText(item.amount)
          const numericAmount = Number(rawAmountText)
          let minorUnits: bigint
          try {
            minorUnits = toMinor(rawAmountText, currency)
          } catch {
            return NextResponse.json({
              error: `Actual amount for ${method} is not valid for ${currency}`,
            }, { status: 400 })
          }

          let roundTripsExactly = false
          try {
            roundTripsExactly =
              Number.isFinite(numericAmount) &&
              compareMoneyExact(rawAmountText, numericAmount) === 0
          } catch {
            roundTripsExactly = false
          }

          if (
            minorUnits < BigInt(0) ||
            minorUnits > BigInt(Number.MAX_SAFE_INTEGER) ||
            !roundTripsExactly
          ) {
            return NextResponse.json({
              error: `Actual amount for ${method} exceeds safe exact precision for ${currency}`,
            }, { status: 400 })
          }

          const parsedAmount = parseMoneyInput(rawAmountText, currency)
          if (!parsedAmount.ok) {
            return NextResponse.json({
              error: `Actual amount for ${method} is not valid for ${currency}: ${parsedAmount.reason}`,
            }, { status: 400 })
          }
          actualAmountsTextMap[method] = parsedAmount.value
          closingPaymentMethods.push(method)
        }
      }

      // Check for missing payment methods
      const missingMethods = openingPaymentMethods.filter(method => !closingPaymentMethods.includes(method))
      if (missingMethods.length > 0) {
        return NextResponse.json({
          error: `Missing actual amounts for payment methods: ${missingMethods.join(', ')}`,
          missingMethods: missingMethods.map(method => ({
            paymentMethod: method,
            label: getPaymentMethodLabel(method as PaymentMethod),
          })),
        }, { status: 400 })
      }

      // Load refunds and credited overpayments for this shift's sales (tenant-scoped, same transaction)
      const saleIds = openingEntry.sales.map((s) => s.id)
      const returnSaleIds = openingEntry.sales
        .filter((s) => s.isReturn && s.status !== 'void')
        .map((s) => s.id)

      const [refundRows, overpaymentRows] = await Promise.all([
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
              ))
          : Promise.resolve([]),
      ])

      const refundsBySaleId = groupRefundsBySaleId(refundRows)
      const saleCustomerById = new Map(openingEntry.sales.map((s) => [s.id, s.customerId ?? null]))
      const overpaymentBySaleId = sumCreditedOverpaymentsBySaleId(
        overpaymentRows,
        currency,
        saleCustomerById,
      )

      const shiftResult = computeShiftKeptByMethod({
        currency,
        sales: openingEntry.sales.map((sale) => ({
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
          refunds: refundsBySaleId.get(sale.id) ?? [],
          creditedOverpayment: overpaymentBySaleId.get(sale.id) ?? null,
        })),
      })

      const salesByPaymentMethod = Object.fromEntries(
        Object.entries(shiftResult.methodTotals).map(([method, data]) => [
          method,
          {
            totalSales: Number(data.sales),
            totalReturns: Number(data.returns),
            netSales: Number(data.netSales),
            transactionCount: data.transactionCount,
          },
        ])
      ) as Record<PaymentMethod, {
        totalSales: number
        totalReturns: number
        netSales: number
        transactionCount: number
      }>

      const totalSales = Number(shiftResult.totalSales)
      const totalReturns = Number(shiftResult.totalReturns)
      const netSales = Number(shiftResult.netSales)
      const totalTransactions = shiftResult.transactionCount

      // Calculate expected amounts and variances for opening payment methods
      const zeroText = roundMoney('0', currency)
      const reconciliationValues = openingPaymentMethods.map(method => {
        const openingText = openingBalanceTextMap[method] ?? zeroText
        const keptText = shiftResult.keptByMethod[method] ?? zeroText
        const expectedText = addMoney(openingText, keptText, currency)
        const actualText = actualAmountsTextMap[method] ?? zeroText

        return {
          tenantId: session.user.tenantId,
          closingEntryId: '', // Will be set after closing entry is created
          paymentMethod: method,
          openingAmount: toDbAmount(openingText, currency, { integerDigits: 13 }),
          expectedAmount: toDbAmount(expectedText, currency, { integerDigits: 13 }),
          actualAmount: toDbAmount(actualText, currency, { integerDigits: 13 }),
        }
      })

      // Calculate total variance
      const totalVarianceStr = sumMoney(
        reconciliationValues.map((item) => subMoney(item.actualAmount, item.expectedAmount, currency)),
        currency,
      )
      const totalVariance = Number(totalVarianceStr)

      // Generate the closing entry number (station 1.9, K5): the number comes from the
      // counter of the day, not from the rows the session can see.
      // (no nested db.transaction(): nested transactions reset SET LOCAL RLS context on commit).
      const entryNumber = await nextDailyCounterNumber(db, session.user.tenantId, 'CLOSE', new Date())

      // Station 1.9, K6: the closing lands in the branch of the shift it
      // closes, so that branch has to be inside the scope of the person.
      requireBranchAccess(scopeOf(session), openingEntry.branchId)

      // Create closing entry
      const [closingEntry] = await db.insert(posClosingEntries).values(posClosingEntryInsert({
        tenantId: session.user.tenantId,
        entryNumber,
        openingEntryId: id,
        posProfileId: openingEntry.posProfileId,
        // Station 1.8: the closing carries the branch of the shift it closes.
        branchId: openingEntry.branchId,
        userId: session.user.id,
        openingTime: openingEntry.openingTime,
        closingTime: new Date(),
        totalSales: toDbAmount(shiftResult.totalSales, currency, { integerDigits: 13 }),
        totalReturns: toDbAmount(shiftResult.totalReturns, currency, { integerDigits: 13 }),
        netSales: toDbAmount(shiftResult.netSales, currency, { integerDigits: 13 }),
        totalTransactions,
        status: 'submitted', // Use submitted instead of draft for completed closures
        submittedAt: new Date(),
        submittedBy: session.user.id,
        notes: notes || null,
      })).returning()

      // Update reconciliation values with closing entry ID
      const finalReconciliationValues = reconciliationValues.map(item => ({
        ...item,
        closingEntryId: closingEntry.id,
      }))

      // Insert reconciliation records
      if (finalReconciliationValues.length > 0) {
        await db.insert(posClosingReconciliation).values(finalReconciliationValues)
      }

      // Post cash over/short to GL if there's a variance
      if (!isZeroMoney(totalVarianceStr, currency)) {
        const absVarianceStr = absMoney(totalVarianceStr, currency)
        await postPosShiftVarianceToGL(db, session.user.tenantId, {
          closingEntryId: closingEntry.id,
          postingDate: new Date().toISOString().split('T')[0],
          totalVariance,
          notes: `POS shift ${entryNumber}: cash ${totalVariance > 0 ? 'overage' : 'shortage'} of ${absVarianceStr}`,
        })
      }

      // Update opening entry status with optimistic locking
      const updateResult = await db.update(posOpeningEntries)
        .set({ 
          status: 'closed',
        })
        .where(and(
          eq(posOpeningEntries.id, id),
          eq(posOpeningEntries.status, 'open') // Optimistic lock: ensure it's still open
        ))
        .returning({ updatedId: posOpeningEntries.id })

      if (updateResult.length === 0) {
        throw new Error('Shift was modified concurrently. Please refresh and try again.')
      }

      // Fetch complete closing entry with reconciliation
      const completeClosing = await db.query.posClosingEntries.findFirst({
        where: eq(posClosingEntries.id, closingEntry.id),
        with: {
          openingEntry: {
            with: {
              balances: true,
              sales: {
                with: {
                  payments: true,
                },
              },
            },
          },
          posProfile: true,
          user: { columns: { id: true, fullName: true, email: true, role: true } },
          reconciliation: true,
        },
      })

      // Calculate variances for response. The difference is exact: the counted cash
      // and the expected cash are compared at the currency's decimals, not as floats.
      const reconciliationWithVariance = completeClosing?.reconciliation.map(rec => {
        const openingAmount = roundMoney(toAmountText(rec.openingAmount), currency)
        const expectedAmount = roundMoney(toAmountText(rec.expectedAmount), currency)
        const actualAmount = roundMoney(toAmountText(rec.actualAmount), currency)
        const diff = Number(subMoney(actualAmount, expectedAmount, currency))
        return {
          ...rec,
          openingAmount,
          expectedAmount,
          actualAmount,
          difference: diff,
          variance: diff,
        }
      })

      logAndBroadcast(session.user.tenantId, 'pos-shift', 'updated', id, { branchIds: [openingEntry.branchId] })
      logAndBroadcast(session.user.tenantId, 'pos-closing', 'created', closingEntry.id, { branchIds: [closingEntry.branchId] })

      return NextResponse.json({
        success: true,
        closingEntry: completeClosing,
        reconciliation: reconciliationWithVariance,
        summary: {
          totalSales,
          totalReturns,
          netSales,
          totalTransactions,
          totalVariance,
        },
        paymentMethodBreakdown: {
          openingBalances: openingBalanceMap,
          salesByMethod: salesByPaymentMethod,
          expectedAmounts: finalReconciliationValues.reduce((acc, item) => {
            acc[item.paymentMethod] = Number(roundMoney(item.expectedAmount, currency))
            return acc
          }, {} as Record<string, number>),
          varianceByMethod: finalReconciliationValues.reduce((acc, item) => {
            acc[item.paymentMethod] = Number(subMoney(item.actualAmount, item.expectedAmount, currency))
            return acc
          }, {} as Record<string, number>),
          totalVariance,
        },
      })
    })
  } catch (error) {
    // Station 1.9: a branch outside the scope of the person is a 403, not a
    // server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/pos-opening-entries/[id]/close', error)
    const message = error instanceof Error ? error.message : 'Unknown error'
    return NextResponse.json({ 
      error: `Failed to close shift: ${message}`,
      code: error instanceof Error && error.message.includes('concurrently') ? 'CONCURRENT_MODIFICATION' : 'UNKNOWN_ERROR'
    }, { status: 500 })
  }
}
