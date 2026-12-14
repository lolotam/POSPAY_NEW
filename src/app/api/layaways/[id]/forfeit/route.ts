import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenantTransaction } from '@/lib/db'
import { layaways, customers, customerCreditTransactions } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { addMoney, compareMoney, parseMoneyInput, percentOf, subMoney, toDbAmount } from '@/lib/money'
import { moneyNumber, moneyText, toAmountText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { planLayawayForfeitPosting, postLayawayForfeitToGL } from '@/lib/accounting/auto-post'
import { planGLReversals, reverseGLEntries } from '@/lib/accounting/gl'
import { requireQuota } from '@/lib/db/storage-quota'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { validateBody } from '@/lib/validation'
import { layawayForfeitSchema } from '@/lib/validation/schemas/layaways'
import { validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { isLayawayPaidInFull } from '@/lib/layaways/paid-in-full'
import {
  LAYAWAY_FORFEIT_ALLOWED_KEYS,
  layawayPayoutRefusal,
  layawayPayoutRefusalFromRaw,
} from '@/lib/layaways/payout'
import { logError } from '@/lib/ai/error-logger'

/**
 * A money amount must fit the decimals of the currency of the tenant: a third decimal
 * is refused for a two-decimal company instead of being rounded away. The request
 * schema cannot know the currency, so the route checks the amount once it knows it.
 */
function moneyError(name: string, value: number | string, currency: string): string | null {
  const parsed = parseMoneyInput(toAmountText(value), currency)
  return parsed.ok ? null : `${name} is not valid for ${currency}: ${parsed.reason}`
}

// POST forfeit a layaway (customer doesn't complete)
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const preSession = await authWithCompany()
  if (!preSession) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const permError = requirePermission(preSession, 'createSales')
  if (permError) return permError

  const quotaError = await requireQuota(preSession.user.tenantId, 'essential')
  if (quotaError) return quotaError

  // A failure of the ledger is NOT swallowed: the transaction of the
  // forfeiture rolls back, and the caller is told (the style of the sibling
  // routes: a logged 500 with a plain message).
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

    // The RAW body of the request, read before the validation: the
    // validation strips the fields it does not know and drops the empty
    // values, so a field that asks for a payout can be gone by the time the
    // parsed body is read (fix round 1, item 5).
    const rawBody = await request.clone().json().catch(() => null)

    // A request that asks for a payout of the money of a forfeited layaway is
    // refused before the validation touches it. The amount of the refund is
    // allowed here: it names the share of the money that goes back to the
    // credit of the customer.
    // The request of a forfeit may only carry the keys the forfeit names: a
    // key that is not one of them asks for something the route does not do,
    // and it may be a payout of the money of the layaway (fix round 3,
    // P2-2).
    const rawPayoutRefusal = layawayPayoutRefusalFromRaw(rawBody, {
      allowRefundAmount: true,
      allowedKeys: LAYAWAY_FORFEIT_ALLOWED_KEYS,
    })
    if (rawPayoutRefusal) {
      return {
        error: NextResponse.json(
          { error: rawPayoutRefusal.error, code: rawPayoutRefusal.code },
          { status: 400 },
        ),
      }
    }

    const parsed = await validateBody(request, layawayForfeitSchema)
    if (!parsed.success) return { error: parsed.response }

    const { refundPercentage, refundAmount, refundToCredit, reason } = parsed.data

    // The money of a forfeited layaway goes back to the credit of the
    // customer and to nowhere else (owner decision C of 2026-12-11). A
    // request that asks for a payout of any kind is refused here, before
    // anything is written, and the refusal carries a code the screen can show
    // in the language of the cashier.
    //
    // The amount of the refund is allowed: the share of the money that goes
    // back to the credit of the customer is named by the request.
    const payoutRefusal = layawayPayoutRefusal(
      {
        refundToCredit,
        refundAmount,
        refundMethod: parsed.data.refundMethod,
      },
      { allowRefundAmount: true },
    )
    if (payoutRefusal) {
      return {
        error: NextResponse.json(
          { error: payoutRefusal.error, code: payoutRefusal.code },
          { status: 400 },
        ),
      }
    }

    // Get layaway with lock (RLS filters by tenant)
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

    const paidAmount = moneyText(layaway.paidAmount, currency)

    // Station QA (fix round 1, item 1): a layaway that is paid in full cannot
    // be forfeited: the customer has paid everything, so there is nothing left
    // for the store to keep. The rule is the one rule of the layaways and it
    // reads the amounts, not the status of the row: a row that was written
    // before the rule existed can still say `active` while the customer has
    // paid the whole total, and that layaway is refused too. The refusal
    // carries a code, so the screen can show it in the language of the cashier
    // instead of the sentence of the server.
    if (layaway.status === 'fully_paid' || isLayawayPaidInFull(layaway.total, paidAmount, currency)) {
      return {
        error: NextResponse.json({
          error: 'A fully paid layaway cannot be forfeited. Cancel it instead: the amount paid goes back to the credit of the customer.',
          code: 'LAYAWAY_FULLY_PAID_CANNOT_FORFEIT',
        }, { status: 400 })
      }
    }

    if (layaway.status !== 'active') {
      return {
        error: NextResponse.json({
          error: `Layaway cannot be forfeited. Current status: ${layaway.status}`,
        }, { status: 400 })
      }
    }

    // Calculate refund amount. The refund percentage is a percentage, not money.
    let calculatedRefund = '0'
    if (refundAmount !== undefined && refundAmount !== null) {
      // Use direct refund amount if provided
      const refundError = moneyError('Refund amount', refundAmount, currency)
      if (refundError) {
        return { error: NextResponse.json({ error: refundError }, { status: 400 }) }
      }
      calculatedRefund = moneyText(refundAmount, currency)
    } else if (refundPercentage > 0) {
      // Calculate from percentage
      calculatedRefund = percentOf(paidAmount, refundPercentage, currency)
    }

    // Validate refund amount
    if (compareMoney(calculatedRefund, '0', currency) < 0) {
      return {
        error: NextResponse.json({ error: 'Refund amount cannot be negative' }, { status: 400 })
      }
    }
    if (compareMoney(calculatedRefund, paidAmount, currency) > 0) {
      return {
        error: NextResponse.json({
          error: `Refund amount cannot exceed paid amount (${moneyText(paidAmount, currency)})`
        }, { status: 400 })
      }
    }

    const forfeitedAmount = subMoney(paidAmount, calculatedRefund, currency)

    // Handle refund if customer exists and refund is requested
    let refundProcessed = false
    if (compareMoney(calculatedRefund, '0', currency) > 0 && layaway.customerId && refundToCredit) {
      // Lock customer row and update credit balance
      const [customer] = await tx
        .select()
        .from(customers)
        .where(eq(customers.id, layaway.customerId))
        .for('update')

      if (customer) {
        const newBalance = addMoney(customer.balance, calculatedRefund, currency)

        // Create credit transaction
        await tx.insert(customerCreditTransactions).values({
          tenantId: session.user.tenantId,
          customerId: layaway.customerId,
          type: 'refund',
          amount: toDbAmount(calculatedRefund, currency, { integerDigits: 11 }),
          balanceAfter: toDbAmount(newBalance, currency, { integerDigits: 11 }),
          referenceType: 'layaway',
          referenceId: layaway.id,
          notes: `Refund from forfeited layaway ${layaway.layawayNo}${reason ? ` - ${reason}` : ''}`,
          createdBy: session.user.id,
        })

        // Update customer balance
        await tx.update(customers)
          .set({
            balance: toDbAmount(newBalance, currency, { integerDigits: 11 }),
            updatedAt: new Date(),
          })
          .where(eq(customers.id, layaway.customerId))

        refundProcessed = true
      }
    }

    // The ledger writes of this transaction span TWO fiscal years: the year
    // of the deposit that is reversed, and the year of the forfeit that is
    // posted (the current year of the company).
    //
    // The plan of the transaction collects them BEFORE the first write, so the
    // locks are taken in ONE order (the years by identifier, then the accounts
    // by identifier). A transaction that took an account and then the row of a
    // year would wait for the closing of that year while the closing waits
    // for the account (P1 of the review of PR 168).
    await planGLReversals(tx, session.user.tenantId, [
      { voucherType: 'layaway_payment', voucherId: id },
    ])
    await planLayawayForfeitPosting(tx, session.user.tenantId)

    // Reverse original layaway payment GL entries (Dr Cash, Cr Advance).
    //
    // A reversal that cannot be written is NOT swallowed: the transaction of
    // the forfeiture rolls back and the route answers an error, so the ledger
    // never keeps the movement of a deposit that was forfeited. Nothing to
    // reverse is not a failure: the writer answers an empty list when the
    // deposit never posted a voucher.
    await reverseGLEntries(tx, session.user.tenantId, 'layaway_payment', id)

    // Post GL for the forfeited portion (Dr Advance Received, Cr Revenue)
    if (compareMoney(forfeitedAmount, '0', currency) > 0) {
      await postLayawayForfeitToGL(tx, session.user.tenantId, {
        layawayId: id,
        layawayNo: layaway.layawayNo,
        forfeitedAmount: moneyNumber(forfeitedAmount, currency),
        customerId: layaway.customerId || '',
      })
    }

    // Update layaway status to forfeited
    await tx.update(layaways)
      .set({
        status: 'forfeited',
        cancellationReason: reason || `Forfeited. Paid: ${moneyText(paidAmount, currency)}, Refunded: ${moneyText(calculatedRefund, currency)}, Forfeited: ${moneyText(forfeitedAmount, currency)}`,
        cancelledAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(layaways.id, id))

    return {
      data: {
        layaway: {
          id: layaway.id,
          layawayNo: layaway.layawayNo,
          status: 'forfeited',
        },
        summary: {
          totalPaid: moneyText(paidAmount, currency),
          refundAmount: moneyText(calculatedRefund, currency),
          forfeitedAmount: moneyText(forfeitedAmount, currency),
          refundProcessed,
          refundToCredit: refundProcessed,
        },
      },
      tenantId: session.user.tenantId,
      customerId: layaway.customerId,
      id,
    }
  }).catch((error: unknown) => {
    // A failure of the ledger is NOT swallowed: the transaction of the
    // forfeiture rolled back, and the caller is told (the style of the sibling
    // routes: a logged 500 with a plain message).
    logError('api/layaways/[id]/forfeit', error)
    return { error: NextResponse.json({ error: 'Failed to forfeit layaway' }, { status: 500 }) }
  })

  if (!result) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if ('error' in result) {
    return result.error
  }

  // Broadcast changes
  logAndBroadcast(result.tenantId, 'layaway', 'updated', result.id)
  if (result.customerId) {
    logAndBroadcast(result.tenantId, 'customer', 'updated', result.customerId)
  }

  return NextResponse.json(result.data)
}
