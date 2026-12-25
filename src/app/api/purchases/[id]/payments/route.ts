import { NextRequest, NextResponse } from 'next/server'
import { db as rawDb, withAuthTenant, withAuthTenantTransaction } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { purchases, purchasePayments, suppliers, users, supplierBalanceAudit, paymentEntryReferences, paymentEntries, journalEntryItems, journalEntries, costCenters, accountingSettings } from '@/lib/db/schema'
import { eq, desc, and, isNotNull } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { postPaymentToGL } from '@/lib/accounting/auto-post'
import { isKnet } from '@/lib/accounting/knet-method'
import { requireAccountingConfig } from '@/lib/accounting/validate-config'
import { glRefusal, logGLRefusal } from '@/lib/accounting/gl-refusal'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { authWithCompany } from '@/lib/auth'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { addPurchasePaymentSchema } from '@/lib/validation/schemas/purchases'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { assertRowFoundInScope, scopeOf, visibleRow } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { addMoney, compareMoney, isZeroMoney, parseMoneyInput, roundMoney, subMoney, toDbAmount } from '@/lib/money'
import { purchaseBalanceDue, purchaseOverpayment } from '@/lib/purchases/balance'
import { moneyNumber } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'

// GET payments for a purchase
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

  const result = await withAuthTenant(async (session, db) => {
    // QA-022/035: the payments of an invoice and the vouchers behind them are
    // a purchasing read like the invoice itself.
    const permError = requirePermission(session, 'managePurchases')
    if (permError) return { error: permError }

    // Verify purchase exists (RLS filters by tenant)
    const [purchase] = await db
      .select({ id: purchases.id, branchId: purchases.branchId })
      .from(purchases)
      .where(and(eq(purchases.id, id), eq(purchases.tenantId, session.user.tenantId)))

    // Station 1.9b, disposition P: the payments are the children of the
    // invoice, so the parent is checked first and a hidden parent answers like
    // a missing one.
    const scope = scopeOf(session)
    if (!visibleRow(scope, purchase)) {
      return { error: NextResponse.json({ error: 'Purchase not found' }, { status: 404 }) }
    }

    // Get payments
    const payments = await db
      .select({
        id: purchasePayments.id,
        amount: purchasePayments.amount,
        paymentMethod: purchasePayments.paymentMethod,
        paymentReference: purchasePayments.paymentReference,
        notes: purchasePayments.notes,
        paidAt: purchasePayments.paidAt,
        createdBy: purchasePayments.createdBy,
        createdByName: users.fullName,
        createdAt: purchasePayments.createdAt,
      })
      .from(purchasePayments)
      .leftJoin(users, and(eq(purchasePayments.createdBy, users.id), eq(users.tenantId, session.user.tenantId)))
      .where(and(eq(purchasePayments.purchaseId, id), eq(purchasePayments.tenantId, session.user.tenantId)))
      .orderBy(desc(purchasePayments.createdAt))

    // Fetch PE-based payment entry references for this purchase
    const peRefs = await db
      .select({
        id: paymentEntryReferences.id,
        paymentEntryId: paymentEntryReferences.paymentEntryId,
        allocatedAmount: paymentEntryReferences.allocatedAmount,
        createdAt: paymentEntryReferences.createdAt,
        entryNumber: paymentEntries.entryNumber,
        paymentType: paymentEntries.paymentType,
        postingDate: paymentEntries.postingDate,
        status: paymentEntries.status,
        paidAmount: paymentEntries.paidAmount,
      })
      .from(paymentEntryReferences)
      .innerJoin(paymentEntries, and(eq(paymentEntryReferences.paymentEntryId, paymentEntries.id), eq(paymentEntries.tenantId, session.user.tenantId)))
      .where(
        and(
          eq(paymentEntryReferences.referenceType, 'purchase'),
          eq(paymentEntryReferences.referenceId, id),
          eq(paymentEntryReferences.tenantId, session.user.tenantId),
          eq(paymentEntries.status, 'submitted')
        )
      )

    // Fetch JE-based payment references (from journal entry reconciliation)
    const jeRefs = await db
      .select({
        id: paymentEntryReferences.id,
        sourceJeItemId: paymentEntryReferences.sourceJeItemId,
        allocatedAmount: paymentEntryReferences.allocatedAmount,
        createdAt: paymentEntryReferences.createdAt,
        entryNumber: journalEntries.entryNumber,
        postingDate: journalEntries.postingDate,
      })
      .from(paymentEntryReferences)
      .innerJoin(journalEntryItems, and(eq(paymentEntryReferences.sourceJeItemId, journalEntryItems.id), eq(journalEntryItems.tenantId, session.user.tenantId)))
      .innerJoin(journalEntries, and(eq(journalEntryItems.journalEntryId, journalEntries.id), eq(journalEntries.tenantId, session.user.tenantId)))
      .where(
        and(
          eq(paymentEntryReferences.referenceType, 'purchase'),
          eq(paymentEntryReferences.referenceId, id),
          eq(paymentEntryReferences.tenantId, session.user.tenantId),
          isNotNull(paymentEntryReferences.sourceJeItemId)
        )
      )

    // Station 1.9c.ii (R-B6): the payments of an invoice are children of
    // that invoice, so a scoped person reads them unchanged. The total of a
    // voucher is dropped: a voucher is a company accounting row that may
    // cover invoices of other branches.
    const isScoped = scope.mode === 'scoped'

    return {
      data: {
        payments,
        paymentEntries: peRefs.map(pe => (isScoped
          ? {
              id: pe.id,
              paymentEntryId: pe.paymentEntryId,
              entryNumber: pe.entryNumber,
              paymentType: pe.paymentType,
              postingDate: pe.postingDate,
              status: pe.status,
              allocatedAmount: pe.allocatedAmount,
              createdAt: pe.createdAt,
            }
          : {
              id: pe.id,
              paymentEntryId: pe.paymentEntryId,
              entryNumber: pe.entryNumber,
              paymentType: pe.paymentType,
              postingDate: pe.postingDate,
              status: pe.status,
              allocatedAmount: pe.allocatedAmount,
              paidAmount: pe.paidAmount,
              createdAt: pe.createdAt,
            })),
        journalEntryAllocations: jeRefs.map(je => ({
          id: je.id,
          sourceJeItemId: je.sourceJeItemId,
          entryNumber: je.entryNumber,
          postingDate: je.postingDate,
          allocatedAmount: je.allocatedAmount,
          createdAt: je.createdAt,
        })),
        ...(isScoped ? { scope: { mode: 'scoped', partial: true } } : {}),
      },
    }
  })

  if (!result) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if ('error' in result) {
    return result.error
  }
  return NextResponse.json(result.data)
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }
}

// POST record a payment
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

  const parsed = await validateBody(request, addPurchasePaymentSchema)
  if (!parsed.success) return parsed.response
  const { amount, paymentMethod, paymentReference, notes } = parsed.data

  const preSession = await authWithCompany()
  if (!preSession) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const quotaError = await requireQuota(preSession.user.tenantId, 'essential')
  if (quotaError) return quotaError

  // Pre-validate accounting config before starting transaction
  const acctError = await requireAccountingConfig(rawDb, preSession.user.tenantId, 'payment', {
    skipAccounts: isKnet(paymentMethod) ? ['defaultCashAccountId'] : [],
  })
  if (acctError) return acctError

  let result
  try {
  result = await withAuthTenantTransaction(async (session, tx) => {
    const permError = requirePermission(session, 'managePurchases')
    if (permError) return { error: permError }

    // The currency of the tenant decides the number of decimals of every amount.
    const currency = await getTenantCurrency(tx, session.user.tenantId)

    // Get purchase with lock to prevent concurrent payment race conditions (RLS filters by tenant)
    const [purchase] = await tx
      .select()
      .from(purchases)
      .where(and(eq(purchases.id, id), eq(purchases.tenantId, session.user.tenantId)))
      .for('update')

    // Station 1.9, K6: the invoice is a row of a branch, so the branch it
    // carries has to be inside the scope of the person before it is written.
    assertRowFoundInScope(scopeOf(session), purchase)

    if (!purchase) {
      return { error: NextResponse.json({ error: 'Purchase not found' }, { status: 404 }) }
    }

    // Issue #40: Block payments on draft purchases
    if (purchase.status === 'draft') {
      return { error: NextResponse.json({ error: 'Cannot add payments to draft purchases. Submit the purchase first.' }, { status: 400 }) }
    }

    if (purchase.status === 'cancelled') {
      return { error: NextResponse.json({ error: 'Cannot add payment to cancelled purchase' }, { status: 400 }) }
    }

    if (purchase.isReturn && purchase.status === 'paid') {
      return { error: NextResponse.json({ error: 'Purchase is already fully paid' }, { status: 400 }) }
    }

    // The supplier of the invoice must belong to the company: a reference to
    // a supplier of another company would skip the balance and still record
    // the payment (T105 batch A review). Checked before any write.
    if (purchase.supplierId) {
      const [ownSupplier] = await tx.select({ id: suppliers.id }).from(suppliers)
        .where(and(eq(suppliers.id, purchase.supplierId), eq(suppliers.tenantId, session.user.tenantId)))
      if (!ownSupplier) {
        return { error: NextResponse.json({ error: 'The supplier of this purchase was not found' }, { status: 409 }) }
      }
    }

    const parsedAmount = parseMoneyInput(amount, currency)
    if (!parsedAmount.ok || compareMoney(parsedAmount.value, '0', currency) <= 0) {
      return { error: NextResponse.json({ error: 'Payment amount must be a positive amount valid for the tenant currency', code: 'INVALID_PAYMENT_AMOUNT' }, { status: 400 }) }
    }

    const overpayment = purchaseOverpayment(purchase, parsedAmount.value, currency)
    if (overpayment) {
      return { error: NextResponse.json(overpayment, { status: 400 }) }
    }

    const effectiveAmountStr = parsedAmount.value
    const effectiveMethod = paymentMethod
    const effectiveReference = effectiveMethod === 'cash' ? null : (paymentReference || null)

    // Station 0189: follow accounting_settings -> cost_centers -> tenant_usage
    // (slot 12) before the receipt row goes, protecting defaultCostCenterId
    // fallback in postPaymentToGL.
    await tx.select({ id: accountingSettings.id }).from(accountingSettings)
      .where(eq(accountingSettings.tenantId, session.user.tenantId))
      .for('share')
      .limit(1)
    // Station 0189: follow cost_centers -> tenant_usage (slot 12) before the
    // receipt row goes. The cost center of the purchase is locked FOR KEY
    // SHARE, so the receipt cannot race the RI_FKey_noaction_del check of
    // DELETE cost-centers/[id].
    if (purchase.costCenterId) {
      await tx.select({ id: costCenters.id }).from(costCenters)
        .where(and(
          eq(costCenters.tenantId, session.user.tenantId),
          eq(costCenters.id, purchase.costCenterId),
        ))
        .for('key share')
        .limit(1)
    }

    const [payment] = await tx.insert(purchasePayments).values({
      tenantId: session.user.tenantId,
      purchaseId: id,
      amount: toDbAmount(effectiveAmountStr, currency, { integerDigits: 11 }),
      paymentMethod: effectiveMethod,
      paymentReference: effectiveReference,
      notes: notes || null,
      createdBy: session.user.id,
    }).returning()

    // Round the historic paid column independently before adding the exact payment.
    const currentPaidStr = roundMoney(purchase.paidAmount, currency)
    const newPaidAmountStr = addMoney(currentPaidStr, effectiveAmountStr, currency)
    const remainingAfterPaymentStr = purchaseBalanceDue({ total: purchase.total, paidAmount: newPaidAmountStr }, currency)
    const newStatus: 'partial' | 'paid' = isZeroMoney(remainingAfterPaymentStr, currency) ? 'paid' : 'partial'

    await tx.update(purchases)
      .set({
        paidAmount: toDbAmount(newPaidAmountStr, currency, { integerDigits: 11 }),
        status: newStatus,
        updatedAt: new Date(),
      })
      .where(and(eq(purchases.id, id), eq(purchases.tenantId, session.user.tenantId)))

    // Update supplier balance with audit trail (reduce what we owe them)
    if (purchase.supplierId) {
      // Get current supplier balance BEFORE update
      const [currentSupplier] = await tx
        .select({ balance: suppliers.balance })
        .from(suppliers)
        .where(and(eq(suppliers.id, purchase.supplierId), eq(suppliers.tenantId, session.user.tenantId)))
        .for('update')

      const previousBalanceStr = currentSupplier?.balance || '0'
      const newBalanceStr = subMoney(previousBalanceStr, effectiveAmountStr, currency)

      await tx.update(suppliers)
        .set({ balance: toDbAmount(newBalanceStr, currency, { integerDigits: 11 }) })
        .where(and(eq(suppliers.id, purchase.supplierId), eq(suppliers.tenantId, session.user.tenantId)))

      // Create audit record
      await tx.insert(supplierBalanceAudit).values({
        tenantId: session.user.tenantId,
        supplierId: purchase.supplierId,
        type: 'payment',
        amount: toDbAmount(subMoney('0', effectiveAmountStr, currency), currency, { integerDigits: 11 }),
        previousBalance: toDbAmount(previousBalanceStr, currency, { integerDigits: 11 }),
        newBalance: toDbAmount(newBalanceStr, currency, { integerDigits: 11 }),
        referenceType: 'purchase_payment',
        referenceId: payment.id,
        notes: `Payment for purchase ${purchase.purchaseNo} via ${effectiveMethod}`,
        createdBy: session.user.id,
      })
    }

    // Auto-post payment to General Ledger
    await postPaymentToGL(tx, session.user.tenantId, {
      paymentId: payment.id,
      paymentDate: new Date().toISOString().split('T')[0],
      amount: moneyNumber(effectiveAmountStr, currency),
      paymentMethod: effectiveMethod,
      partyType: 'supplier',
      partyId: purchase.supplierId || '',
      referenceNumber: purchase.purchaseNo,
      costCenterId: purchase.costCenterId,
    })

    return {
      data: {
        payment,
        purchaseStatus: newStatus,
        newPaidAmount: moneyNumber(newPaidAmountStr, currency),
        remaining: moneyNumber(remainingAfterPaymentStr, currency),
      },
      tenantId: session.user.tenantId,
      supplierId: purchase.supplierId,
      branchId: purchase.branchId,
    }
  })
  } catch (error) {
    // Station R36: the ledger refused the posting of the money (a KNET amount
    // needs a bank account of the company, and a mode of payment that points
    // at an account that cannot carry the voucher is refused). The refusal
    // leaves the transaction, the transaction rolls back and nothing of the
    // payment is kept: the answer is built here, outside the transaction.
    const glRefusalAnswer = glRefusal(error)
    if (glRefusalAnswer) {
      logGLRefusal('api/purchases/[id]/payments', error, preSession.user.tenantId)
      return NextResponse.json(glRefusalAnswer.body, { status: glRefusalAnswer.status })
    }

    // Station 1.9: a branch outside the scope of the person is a 403, not a
    // server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }

  if (!result) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if ('error' in result) {
    return result.error
  }

  // Broadcast changes after transaction commits
  logAndBroadcast(result.tenantId, 'purchase', 'updated', id, { branchIds: [result.branchId] })
  if (result.supplierId) {
    logAndBroadcast(result.tenantId, 'supplier', 'updated', result.supplierId)
  }

  return NextResponse.json(result.data)
}
