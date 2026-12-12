import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenant, withAuthTenantTransaction } from '@/lib/db'
import { layaways, layawayPayments, users } from '@/lib/db/schema'
import { and, eq } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { postIfEnabled, PostingRequiredError } from '@/lib/accounting/post-if-enabled'
import {
  postLayawayReceiptToGL,
  readPostingSettings,
  type ReceiptAccounts,
} from '@/lib/accounting/layaway-gl'
import { addMoney, compareMoney, parseMoneyInput, subMoney, sumMoney, toDbAmount } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { requireQuota } from '@/lib/db/storage-quota'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { validateBody } from '@/lib/validation'
import { layawayPaymentSchema } from '@/lib/validation/schemas/layaways'
import { validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'

/** The tenders a layaway receipt can be taken in (station layaway-cash, R03). */
const LAYAWAY_METHODS = ['cash', 'card', 'bank_transfer', 'knet'] as const

/** The refusal of an amount that is not exact for the currency of the tenant. */
function amountsInvalid(): NextResponse {
  return NextResponse.json(
    {
      error: 'Check the amounts, deductions and allocations.',
      code: 'PAYMENT_AMOUNTS_INVALID',
    },
    { status: 400 }
  )
}

// GET payments for a layaway
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const result = await withAuthTenant(async (session, db) => {
    // Station 1.9b: a screen with no branch dimension is a company screen:
    // a scoped person is refused before any read (B7, OD-3).
    try {
      requireCompanyScreen(scopeOf(session))
    } catch (error) {
      const refusal = hierarchyErrorResponse(error)
      if (refusal) return { error: refusal }
      throw error
    }

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return { error: paramsParsed.response }
    const { id } = paramsParsed.data

    // Verify layaway exists (RLS filters by tenant)
    const [layaway] = await db
      .select({
        id: layaways.id,
        layawayNo: layaways.layawayNo,
        total: layaways.total,
        paidAmount: layaways.paidAmount,
        balanceDue: layaways.balanceDue,
        status: layaways.status,
      })
      .from(layaways)
      .where(eq(layaways.id, id))

    if (!layaway) {
      return { error: NextResponse.json({ error: 'Layaway not found' }, { status: 404 }) }
    }

    // Get payments
    const payments = await db
      .select({
        id: layawayPayments.id,
        amount: layawayPayments.amount,
        paymentMethod: layawayPayments.paymentMethod,
        reference: layawayPayments.reference,
        receivedBy: layawayPayments.receivedBy,
        receivedByName: users.fullName,
        autoPostSales: layawayPayments.autoPostSales,
        createdAt: layawayPayments.createdAt,
      })
      .from(layawayPayments)
      .leftJoin(users, eq(layawayPayments.receivedBy, users.id))
      .where(eq(layawayPayments.layawayId, id))

    return {
      data: {
        layaway: {
          id: layaway.id,
          layawayNo: layaway.layawayNo,
          total: layaway.total,
          paidAmount: layaway.paidAmount,
          balanceDue: layaway.balanceDue,
          status: layaway.status,
        },
        payments,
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
}

// POST record a payment
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const preSession = await authWithCompany()
  if (!preSession) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const permError = requirePermission(preSession, 'createSales')
  if (permError) return permError

  const result = await withAuthTenantTransaction(async (session, tx) => {
    // Station 1.9b: a screen with no branch dimension is a company screen:
    // a scoped person is refused before any read (B7, OD-3).
    try {
      requireCompanyScreen(scopeOf(session))
    } catch (error) {
      const refusal = hierarchyErrorResponse(error)
      if (refusal) return { error: refusal }
      throw error
    }

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return { error: paramsParsed.response }
    const { id } = paramsParsed.data

    // Station layaway-cash (R02/P8): the amount is checked on the raw body,
    // before the schema strips, trims or coerces anything.
    const parsed = await validateBody(request, layawayPaymentSchema, {
      moneyFields: ['amount'],
    })
    if (!parsed.success) return { error: parsed.response }

    const { amount, paymentMethod, reference } = parsed.data

    const quotaError = await requireQuota(session.user.tenantId, 'essential')
    if (quotaError) return { error: quotaError }

    // The currency of the tenant decides the decimals of every amount below.
    const currency = await getTenantCurrency(tx, session.user.tenantId)

    // The amount is converted from the text the request sent; it is never
    // rounded, and a value the currency cannot hold is refused.
    const amountParsed = parseMoneyInput(
      typeof amount === 'string' ? amount : String(amount),
      currency
    )
    if (!amountParsed.ok) return { error: amountsInvalid() }
    const paymentAmount = amountParsed.value

    const method = paymentMethod || 'cash'
    if (!(LAYAWAY_METHODS as readonly string[]).includes(method)) {
      return {
        error: NextResponse.json(
          {
            error: 'Choose cash, card, bank transfer or KNET.',
            code: 'LAYAWAY_METHOD_UNSUPPORTED',
          },
          { status: 400 }
        ),
      }
    }

    // Station layaway-cash (R01/R05): the posting settings are read once for
    // this operation and locked when the row exists; the lock is held to the
    // commit. A missing row is OFF. The settings come before the document.
    const settings = await readPostingSettings(tx, session.user.tenantId)

    // Get layaway with lock to prevent concurrent payment race conditions
    const [layaway] = await tx
      .select()
      .from(layaways)
      .where(and(eq(layaways.id, id), eq(layaways.tenantId, session.user.tenantId)))
      .for('update')

    if (!layaway) {
      return { error: NextResponse.json({ error: 'Layaway not found' }, { status: 404 }) }
    }

    // The receipts are locked with the contract, so the sum read here is the
    // sum the write below adds to.
    const receiptRows = await tx
      .select({ id: layawayPayments.id, amount: layawayPayments.amount })
      .from(layawayPayments)
      .where(
        and(
          eq(layawayPayments.layawayId, id),
          eq(layawayPayments.tenantId, session.user.tenantId),
        )
      )
      .for('update')

    const total = parseMoneyInput(String(layaway.total), currency)
    const paidStored = parseMoneyInput(String(layaway.paidAmount), currency)
    const dueStored = parseMoneyInput(String(layaway.balanceDue), currency)
    if (!total.ok || !paidStored.ok || !dueStored.ok) {
      return {
        error: NextResponse.json(
          { error: 'The layaway balance requires reconciliation.', code: 'LAYAWAY_BALANCE_MISMATCH' },
          { status: 409 }
        ),
      }
    }

    // R02: the receipt sum, the paid amount and the stored due have to agree,
    // otherwise the contract is drifted and no money is taken on it.
    const receiptSum = sumMoney(
      receiptRows.map((row: { amount: string }) => String(row.amount)),
      currency
    )
    const liveDue = subMoney(total.value, receiptSum, currency)
    if (
      compareMoney(receiptSum, paidStored.value, currency) !== 0 ||
      compareMoney(liveDue, dueStored.value, currency) !== 0
    ) {
      return {
        error: NextResponse.json(
          { error: 'The layaway balance requires reconciliation.', code: 'LAYAWAY_BALANCE_MISMATCH' },
          { status: 409 }
        ),
      }
    }

    // A contract that is marked fully paid but still carries a consistent
    // positive residual can be collected on (legacy residual); a contract with
    // nothing left cannot.
    if (
      layaway.status !== 'active' &&
      !(layaway.status === 'fully_paid' && compareMoney(dueStored.value, '0', currency) > 0)
    ) {
      return { error: NextResponse.json({ error: 'Layaway is not active' }, { status: 400 }) }
    }

    if (compareMoney(paymentAmount, '0', currency) <= 0) {
      return { error: amountsInvalid() }
    }

    // No tolerance and no clamping: an instalment is at most the exact live due.
    if (compareMoney(paymentAmount, dueStored.value, currency) > 0) {
      return {
        error: NextResponse.json(
          {
            error: 'Maximum payment is ' + dueStored.value + '.',
            code: 'AMOUNT_OVER_OUTSTANDING',
            amount: dueStored.value,
          },
          { status: 400 }
        ),
      }
    }

    // Create payment record
    const [payment] = await tx
      .insert(layawayPayments)
      .values({
        tenantId: session.user.tenantId,
        layawayId: id,
        amount: toDbAmount(paymentAmount, currency, { integerDigits: 11 }),
        paymentMethod: method as 'cash' | 'card' | 'bank_transfer' | 'knet',
        reference: reference || null,
        receivedBy: session.user.id,
      })
      .returning()

    // Station layaway-cash (R05): the decision of this receipt is the decision
    // of the locked snapshot. OFF (including a missing row) skips the posting
    // callback entirely; ON requires one balanced journal in this transaction,
    // or the whole operation rolls back. A posting failure is never swallowed.
    let accounts: ReceiptAccounts | null = null
    const outcome = await postIfEnabled(settings, async () => {
      // The helper only calls this callback when the snapshot requires posting.
      if (!settings) throw new PostingRequiredError('No posting snapshot for a required posting')
      const posted = await postLayawayReceiptToGL(tx, session.user.tenantId, {
        receiptId: payment.id,
        layawayId: id,
        layawayNo: layaway.layawayNo,
        customerId: layaway.customerId,
        paymentDate: new Date().toISOString().split('T')[0],
        amount: paymentAmount,
        method,
        currency,
        settings,
      })
      accounts = posted.accounts
      return posted.entryIds
    })

    // The posting decision and the accounts of the journal are stored with the
    // receipt, where they stay immutable; an OFF receipt stores no account.
    await tx
      .update(layawayPayments)
      .set({
        autoPostSales: outcome.autoPostSales,
        tenderAccountId: accounts ? (accounts as ReceiptAccounts).tenderAccountId : null,
        advanceAccountId: accounts ? (accounts as ReceiptAccounts).advanceAccountId : null,
      })
      .where(
        and(
          eq(layawayPayments.id, payment.id),
          eq(layawayPayments.tenantId, session.user.tenantId),
        )
      )

    // Update layaway paidAmount, balanceDue, and status
    const newPaidAmount = addMoney(paidStored.value, paymentAmount, currency)
    const newBalanceDue = subMoney(total.value, newPaidAmount, currency)

    // Only an exact zero due gives fully_paid.
    const isFullyPaid = compareMoney(newBalanceDue, '0', currency) === 0
    const newStatus = isFullyPaid ? 'fully_paid' : 'active'

    await tx
      .update(layaways)
      .set({
        paidAmount: toDbAmount(newPaidAmount, currency, { integerDigits: 11 }),
        balanceDue: toDbAmount(newBalanceDue, currency, { integerDigits: 11 }),
        status: newStatus,
        updatedAt: new Date(),
      })
      .where(and(eq(layaways.id, id), eq(layaways.tenantId, session.user.tenantId)))

    return {
      data: {
        payment,
        layawayStatus: newStatus,
        newPaidAmount,
        remaining: newBalanceDue,
        autoCompleted: isFullyPaid,
        autoPostSales: outcome.autoPostSales,
      },
      tenantId: session.user.tenantId,
      id,
    }
  })

  if (!result) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if ('error' in result) {
    return result.error
  }

  logAndBroadcast(result.tenantId, 'layaway', 'updated', result.id)
  return NextResponse.json(result.data)
}
