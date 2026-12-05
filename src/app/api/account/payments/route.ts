import { NextRequest, NextResponse } from 'next/server'
import { accountAuth as auth } from '@/lib/auth/account-auth'
import { db } from '@/lib/db'
import { paymentDeposits, subscriptions, pendingCompanies } from '@/lib/db/schema'
import { eq, desc, and } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import { PLATFORM_BILLING_CURRENCY } from '@/lib/money/currencies'
import { compareMoney, compareMoneyExact } from '@/lib/money'
import { getCurrentPlanPrice } from '@/lib/billing/plan'
import { broadcastAccountChange } from '@/lib/websocket/broadcast'
import { validateBody } from '@/lib/validation/helpers'
import { createPaymentDepositSchema } from '@/lib/validation/schemas/account'

// GET - List user's payment deposits
export async function GET() {
  try {
    const session = await auth()
    if (!session?.user?.accountId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const payments = await db.query.paymentDeposits.findMany({
      where: eq(paymentDeposits.accountId, session.user.accountId),
      with: {
        subscription: {
          with: {
            tenant: true,
            tier: true,
          },
        },
      },
      orderBy: [desc(paymentDeposits.createdAt)],
    })

    return NextResponse.json(payments)
  } catch (error) {
    logError('api/account/payments', error)
    return NextResponse.json({ error: 'Failed to fetch payments' }, { status: 500 })
  }
}

// POST - Submit a new payment deposit
export async function POST(request: NextRequest) {
  try {
    const session = await auth()
    if (!session?.user?.accountId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const parsed = await validateBody(request, createPaymentDepositSchema)
    if (!parsed.success) return parsed.response
    const {
      subscriptionId,
      pendingCompanyId,
      amount,
      bankReference,
      depositDate,
      notes,
      isWalletDeposit,
    } = parsed.data

    // A wallet top-up is paid into the wallet only: it cannot also pay a subscription or company
    if (isWalletDeposit && (subscriptionId || pendingCompanyId)) {
      return NextResponse.json(
        { error: 'A wallet deposit cannot also be for a subscription or a pending company' },
        { status: 400 }
      )
    }

    // One target only: deleting the subscription's company would otherwise leave a deposit that
    // approval still applies to the pending company
    if (subscriptionId && pendingCompanyId) {
      return NextResponse.json(
        { error: 'A deposit is for either a subscription or a pending company, not both' },
        { status: 400 }
      )
    }

    // For subscription payments (not wallet, not pending company), validate subscriptionId
    if (!isWalletDeposit && !subscriptionId && !pendingCompanyId) {
      return NextResponse.json(
        { error: 'Subscription or pending company is required' },
        { status: 400 }
      )
    }

    // Deposits are denominated in the platform billing currency, not in the account's
    // display currency (owner decision 1.4).
    const userCurrency = PLATFORM_BILLING_CURRENCY

    // For subscription payments, verify subscription belongs to user
    if (!isWalletDeposit && subscriptionId) {
      const subscription = await db.query.subscriptions.findFirst({
        where: and(
          eq(subscriptions.id, subscriptionId),
          eq(subscriptions.billingAccountId, session.user.accountId)
        ),
      })

      if (!subscription) {
        return NextResponse.json(
          { error: 'Subscription not found or access denied' },
          { status: 404 }
        )
      }
    }

    // For pending company payments, verify pending company belongs to user
    if (pendingCompanyId) {
      const pending = await db.query.pendingCompanies.findFirst({
        where: and(
          eq(pendingCompanies.id, pendingCompanyId),
          eq(pendingCompanies.accountId, session.user.accountId)
        ),
      })

      if (!pending) {
        return NextResponse.json(
          { error: 'Pending company not found or access denied' },
          { status: 404 }
        )
      }

      if (pending.status !== 'pending_payment') {
        return NextResponse.json(
          { error: 'Pending company is not awaiting payment' },
          { status: 400 }
        )
      }
    }

    // Non-wallet deposits (subscription renewal or pending company) are always yearly (12 months)
    // and must match the current yearly plan price in the platform billing currency.
    let depositAmount = String(amount)
    if (!isWalletDeposit) {
      const planPrice = await getCurrentPlanPrice()
      const expectedCurrency = PLATFORM_BILLING_CURRENCY
      if (
        planPrice.currency !== expectedCurrency ||
        compareMoney(amount, planPrice.amount, expectedCurrency) !== 0 ||
        compareMoneyExact(amount, planPrice.amount) !== 0
      ) {
        return NextResponse.json(
          {
            error: `Deposit amount must match the yearly plan price (${planPrice.amount} ${expectedCurrency})`,
            code: 'DEPOSIT_AMOUNT_MISMATCH',
            expectedAmount: planPrice.amount,
            currency: expectedCurrency,
          },
          { status: 400 }
        )
      }
      depositAmount = planPrice.amount
    }

    // Create payment deposit
    // Format depositDate as YYYY-MM-DD string for Drizzle date type
    const formattedDepositDate = new Date(depositDate).toISOString().split('T')[0]

    const [payment] = await db.insert(paymentDeposits)
      .values({
        accountId: session.user.accountId,
        subscriptionId: isWalletDeposit ? null : subscriptionId || null,
        pendingCompanyId: pendingCompanyId || null,
        amount: depositAmount,
        currency: userCurrency,
        bankReference: bankReference || null,
        depositDate: formattedDepositDate,
        notes: notes || null,
        periodMonths: isWalletDeposit ? 0 : 12,
        isWalletDeposit,
        status: 'pending',
      })
      .returning()

    // Update pending company status to pending_approval
    if (pendingCompanyId) {
      await db.update(pendingCompanies)
        .set({
          status: 'pending_approval',
          paymentDepositId: payment.id,
          updatedAt: new Date(),
        })
        .where(eq(pendingCompanies.id, pendingCompanyId))
    }

    broadcastAccountChange(session.user.accountId, 'account-wallet', 'updated', payment.id)

    return NextResponse.json(payment)
  } catch (error) {
    logError('api/account/payments', error)
    return NextResponse.json({ error: 'Failed to submit payment' }, { status: 500 })
  }
}
