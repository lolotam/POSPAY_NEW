import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenantTransaction } from '@/lib/db'
import { layaways, customers, customerCreditTransactions, chartOfAccounts } from '@/lib/db/schema'
import { and, eq } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { addMoney, allocate, compareMoney, parseMoneyInput, percentOf, subMoney, toDbAmount } from '@/lib/money'
import { moneyText, toAmountText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { planLayawayForfeitPosting, postLayawayForfeitToGL } from '@/lib/accounting/auto-post'
import { GLAccountInvalidError } from '@/lib/accounting/gl'
import { readCustomerAdvancesAccount } from '@/lib/accounting/customer-advance'
import { readLayawayAdvanceBalances } from '@/lib/layaways/receipt-accounts'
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
    const forfeitedText = moneyText(forfeitedAmount, currency)

    // The ledger of the forfeiture.
    //
    // The money of a layaway entered the store through its instalments, and
    // every instalment credited the account of the advance that was configured
    // when it was collected. The setting may have changed between the
    // instalment and the forfeiture, so the accounts that carry the money are
    // the ones the ledger recorded and never the default of today (station
    // layaway cash, R07).
    //
    // The receipts of the layaway are NOT reversed: the money never left the
    // drawer, and the ledger of the receipts stays as it is. The forfeiture
    // posts the money the store keeps (F = paid - refunded) on top of them:
    // it debits the accounts the receipts credited and credits the income
    // account with it. The part that goes back to the customer stays in those
    // accounts, behind the store credit.
    //
    // The read runs UNDER the lock of the layaway and BEFORE the first write
    // of this route (the credit of the customer, the voucher, the status).
    const advances = await readCustomerAdvancesAccount(tx, session.user.tenantId)

    // THE PROOF OF THE ADVANCE (station layaway cash, R07).
    //
    // The forfeited money leaves the accounts the receipts of the layaway
    // credited. The proof runs UNDER the lock of the layaway and BEFORE the
    // first write of this route, and it runs whenever the company posts its
    // sales, even when there is nothing to post (F = 0): a forfeiture that
    // cannot be proven must not close the layaway, and it must not hand the
    // customer a store credit that no advance backs.
    //
    // The proof is exact: what the advance accounts carry has to be the money
    // the customer paid, no more and no less. More means the ledger was
    // written twice, less means a receipt was never posted, and a negative net
    // means a receipt was reversed.
    const advanceBalances = advances.autoPostSales
      ? await readLayawayAdvanceBalances(tx, session.user.tenantId, id, currency)
      : null

    if (advanceBalances) {
      const total = advanceBalances.total
      const proven = !advanceBalances.negative
        && compareMoney(total, paidAmount, currency) === 0
      if (!proven) {
        return {
          error: NextResponse.json({
            error: advanceBalances.negative
              ? 'The advance accounts of this layaway carry less than nothing: the receipts of the layaway were reversed. The money of the layaway cannot be posted to the ledger.'
              : `The advance accounts of this layaway carry ${moneyText(total, currency)}, which is not the ${moneyText(paidAmount, currency)} the customer paid. The money of the layaway cannot be posted to the ledger.`,
            code: 'LAYAWAY_ADVANCE_MISMATCH',
          }, { status: 409 }),
        }
      }
    }

    // The debit lines of the voucher: the accounts the receipts credited, and
    // the share of the forfeited money each of them carries.
    let debitLines: { accountId: string; amount: string }[] = []

    if (advanceBalances && compareMoney(forfeitedText, '0', currency) > 0) {
      // The income account is where the forfeited money lands. It has to be an
      // account of THIS company, active, postable, and it cannot be one of
      // the advance accounts the forfeiture debits: a voucher that debits and
      // credits the same account leaves the money of the layaway where it
      // was.
      //
      // The check runs UNDER the lock of the settings (the read of the
      // settings above) and BEFORE the first write of this route.
      const incomeAccountId = advances.incomeAccountId
      if (!incomeAccountId) {
        return {
          error: NextResponse.json({
            error: 'Accounting not configured: missing Sales Revenue account. Go to Settings → Accounting to configure default accounts.',
            code: 'GL_ACCOUNTS_MISSING',
          }, { status: 400 }),
        }
      }

      const [incomeAccount] = await tx
        .select({
          id: chartOfAccounts.id,
          isActive: chartOfAccounts.isActive,
          isGroup: chartOfAccounts.isGroup,
          rootType: chartOfAccounts.rootType,
        })
        .from(chartOfAccounts)
        .where(and(
          eq(chartOfAccounts.id, incomeAccountId),
          eq(chartOfAccounts.tenantId, session.user.tenantId),
        ))

      if (!incomeAccount) {
        return {
          error: NextResponse.json({
            error: 'The Sales Revenue account of this company does not exist. Go to Settings → Accounting to configure default accounts.',
            code: 'GL_ACCOUNTS_MISSING',
          }, { status: 400 }),
        }
      }

      if (!incomeAccount.isActive || incomeAccount.isGroup) {
        return {
          error: NextResponse.json({
            error: 'The Sales Revenue account of this company is not a usable account of the ledger: it is inactive or a group of accounts. Go to Settings → Accounting to configure default accounts.',
            code: 'GL_ACCOUNT_INVALID',
          }, { status: 400 }),
        }
      }

      // The money the store keeps is REVENUE: the income account has to be
      // an income account of the ledger. A liability or an asset account would
      // move the balance of the wrong side of the ledger, and the money of the
      // layaway would never be income at all.
      if (incomeAccount.rootType !== 'income') {
        return {
          error: NextResponse.json({
            error: 'The Sales Revenue account of this company is not an income account of the ledger. Go to Settings → Accounting to configure default accounts.',
            code: 'GL_ACCOUNT_INVALID',
          }, { status: 400 }),
        }
      }

      // The income account cannot be the account of the advance of today, and
      // it cannot be ANY account the advance legs of this layaway name: not
      // the ones that carry a positive amount, and not the ones whose net is
      // zero or negative either (a voucher that debits and credits the same
      // account leaves the money of the layaway where it was).
      if (
        advances.advanceAccountId === incomeAccountId
        || advanceBalances.advanceAccountIds.includes(incomeAccountId)
      ) {
        return {
          error: NextResponse.json({
            error: 'The Sales Revenue account of this company is an advance account of the layaway (the account of the advance of today, or an account the receipts of this layaway credited). The forfeiture cannot be posted to the ledger.',
            code: 'GL_ACCOUNT_INVALID',
          }, { status: 400 }),
        }
      }

      // The forfeited money leaves the accounts the receipts credited, in the
      // share of what each of them carries. The share that is a tie goes to the
      // account of the earlier receipt.
      const shares = allocate(
        forfeitedText,
        advanceBalances.accounts.map((account) => account.amount),
        currency,
      )
      debitLines = advanceBalances.accounts
        .map((account, index) => ({ accountId: account.accountId, amount: shares[index] }))
        .filter((line) => compareMoney(line.amount, '0', currency) > 0)

      // The accounts of the voucher are declared before the first write, so
      // the locks of the ledger are taken in one order.
      await planLayawayForfeitPosting(
        tx,
        session.user.tenantId,
        debitLines.map((line) => line.accountId),
      )
    }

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

    // The voucher of the forfeiture: the money the store keeps leaves the
    // accounts the receipts credited and lands on the income account.
    //
    // A failure of the ledger is NOT swallowed: the transaction of the
    // forfeiture rolls back and the route answers an error, so the ledger
    // never keeps a forfeiture that was not written.
    if (debitLines.length > 0) {
      await postLayawayForfeitToGL(tx, session.user.tenantId, {
        layawayId: id,
        layawayNo: layaway.layawayNo,
        debitLines,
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
    // The refusal of the account of the income is not a crash of the server:
    // the ledger refused the voucher because the account can no longer carry
    // it (it became a group, it was deactivated, or it is not an income
    // account), and the caller is told with the code of the refusal.
    if (error instanceof GLAccountInvalidError) {
      return {
        error: NextResponse.json(
          { error: error.message, code: error.code },
          { status: 400 },
        ),
      }
    }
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
