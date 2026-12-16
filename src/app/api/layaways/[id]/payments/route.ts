import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenant, withAuthTenantTransaction } from '@/lib/db'
import { layaways, layawayPayments, users } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { postLayawayPaymentToGL } from '@/lib/accounting/auto-post'
import { layawayPostingRefusal, logLayawayPostingRefusal } from '@/lib/accounting/layaway-posting'
import { addMoney, compareMoney, parseMoneyInput, subMoney, toDbAmount } from '@/lib/money'
import { moneyNumber, moneyText, toAmountText } from '@/lib/utils/money-values'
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
import { isLayawayPaidInFull, layawayBalanceDue } from '@/lib/layaways/paid-in-full'

/**
 * A money amount must fit the decimals of the currency of the tenant: a third decimal
 * is refused for a two-decimal company instead of being rounded away. The request
 * schema cannot know the currency, so the route checks the amount once it knows it.
 */
function moneyError(name: string, value: number | string, currency: string): string | null {
  const parsed = parseMoneyInput(toAmountText(value), currency)
  return parsed.ok ? null : `${name} is not valid for ${currency}: ${parsed.reason}`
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
      }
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

  // The company of the request, for the log of a refused posting (R34): the
  // refusal is logged outside the transaction, where the session is gone.
  let requestTenantId: string | undefined
  const result = await withAuthTenantTransaction(async (session, tx) => {
    requestTenantId = session.user.tenantId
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

    const parsed = await validateBody(request, layawayPaymentSchema)
    if (!parsed.success) return { error: parsed.response }

    const { amount, paymentMethod, reference } = parsed.data

    const quotaError = await requireQuota(session.user.tenantId, 'essential', undefined, tx)
    if (quotaError) return { error: quotaError }

    // Get layaway with lock to prevent concurrent payment race conditions (RLS filters by tenant)
    const [layaway] = await tx
      .select()
      .from(layaways)
      .where(eq(layaways.id, id))
      .for('update')

    if (!layaway) {
      return { error: NextResponse.json({ error: 'Layaway not found' }, { status: 404 }) }
    }

    // The currency of the tenant decides the decimals of every amount below.
    const currency = await getTenantCurrency(tx, session.user.tenantId)

    // Station QA (fix round 3, P1-1): a layaway that is still `active` takes
    // a payment, and so does a layaway whose row says `fully_paid` while the
    // customer still owes money: the row can be stale, the amounts are the
    // truth. A layaway that is paid in full owes nothing, and a layaway that
    // was cancelled, completed or forfeited takes no payment at all.
    const totalText = moneyText(layaway.total, currency)
    const paidText = moneyText(layaway.paidAmount, currency)
    // What is left to pay: the total minus the amount paid. The stored
    // balance can be out of step on an old row, so the amounts are the only
    // truth, the same rule the completion and the screens use.
    const currentBalanceDue = layawayBalanceDue(totalText, paidText, currency)
    const owesMoney = compareMoney(currentBalanceDue, '0', currency) > 0

    if (layaway.status !== 'active' && !(layaway.status === 'fully_paid' && owesMoney)) {
      return { error: NextResponse.json({ error: 'Layaway is not active' }, { status: 400 }) }
    }

    const amountError = moneyError('Payment amount', amount, currency)
    if (amountError) {
      return { error: NextResponse.json({ error: amountError }, { status: 400 }) }
    }

    const paymentAmount = moneyText(amount, currency)

    // Account for floating point precision with small tolerance.
    // The tolerance is a money amount, not a percentage.
    if (compareMoney(paymentAmount, addMoney(currentBalanceDue, '0.01', currency), currency) > 0) {
      return {
        error: NextResponse.json({
          error: `Payment amount exceeds remaining balance. Maximum payment: ${moneyText(currentBalanceDue, currency)}`
        }, { status: 400 })
      }
    }

    // Clamp to remaining if very close (due to floating point)
    const effectiveAmount = compareMoney(paymentAmount, currentBalanceDue, currency) > 0
      ? currentBalanceDue
      : paymentAmount
    const effectiveMethod = (paymentMethod || 'cash') as 'cash' | 'card' | 'bank_transfer' | 'credit' | 'gift_card' | 'knet'

    // Create payment record
    const [payment] = await tx.insert(layawayPayments).values({
      tenantId: session.user.tenantId,
      layawayId: id,
      amount: toDbAmount(effectiveAmount, currency, { integerDigits: 11 }),
      paymentMethod: effectiveMethod,
      reference: reference || null,
      receivedBy: session.user.id,
    }).returning()

    // Post payment to GL: Dr Cash/Bank, Cr Advance Received
    //
    // Station R34: with the automatic posting ON the voucher is mandatory. A
    // refusal of the ledger is not logged and forgotten: it leaves the
    // transaction, the transaction rolls back and the answer of the route is
    // the coded refusal (see the catch below). With the posting OFF nothing
    // is posted and the instalment is kept as it was.
    await postLayawayPaymentToGL(tx, session.user.tenantId, {
      layawayId: id,
      layawayNo: layaway.layawayNo,
      paymentDate: new Date().toISOString().split('T')[0],
      amount: moneyNumber(effectiveAmount, currency),
      paymentMethod: effectiveMethod,
      customerId: layaway.customerId,
      costCenterId: null,
    })

    // Update layaway paidAmount, balanceDue, and status
    const currentPaid = moneyText(layaway.paidAmount, currency)
    const newPaidAmount = addMoney(currentPaid, effectiveAmount, currency)
    const newBalanceDue = subMoney(totalText, newPaidAmount, currency)

    // Station QA (fix round 1, item 1): the layaway is paid in full when the
    // amount paid covers the whole total, and the rule is the one rule of the
    // layaways: no tolerance, no tenth of a dinar. A payment that leaves
    // 0.010 KWD due leaves the layaway `active`.
    const isFullyPaid = isLayawayPaidInFull(totalText, newPaidAmount, currency)
    const newStatus = isFullyPaid ? 'fully_paid' : 'active'
    const remainingBalance = compareMoney(newBalanceDue, '0', currency) > 0 ? newBalanceDue : '0'

    await tx.update(layaways)
      .set({
        paidAmount: toDbAmount(newPaidAmount, currency, { integerDigits: 11 }),
        balanceDue: toDbAmount(remainingBalance, currency, { integerDigits: 11 }),
        status: newStatus,
        updatedAt: new Date(),
      })
      .where(eq(layaways.id, id))

    return {
      data: {
        payment,
        layawayStatus: newStatus,
        newPaidAmount: moneyText(newPaidAmount, currency),
        remaining: moneyText(remainingBalance, currency),
        autoCompleted: isFullyPaid,
      },
      tenantId: session.user.tenantId,
      id,
    }
  }).catch((error: unknown) => {
    // Station R34: a refusal of the ledger leaves the transaction, so the
    // transaction rolls back and nothing of the instalment is kept (no
    // receipt, no paid amount, no ledger row). The answer of the route is
    // built here, outside the transaction: a missing account is a setting of
    // the company (400), any other refusal is a state of the books (409).
    const refusal = layawayPostingRefusal(error)
    if (!refusal) throw error

    // The reason of the refusal never leaves the server: the answer of the
    // route carries the fixed sentence of the code, and the error that caused
    // the refusal (the cause of the error) goes to the log of the server.
    logLayawayPostingRefusal('api/layaways/payments', error, requestTenantId)

    return { error: NextResponse.json(refusal.body, { status: refusal.status }) }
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
