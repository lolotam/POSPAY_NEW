import { NextRequest, NextResponse } from 'next/server'
import { accountAuth as auth } from '@/lib/auth/account-auth'
import { db } from '@/lib/db'
import { paymentDeposits, subscriptions, pendingCompanies } from '@/lib/db/schema'
import { eq, desc, and } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import { PLATFORM_BILLING_CURRENCY } from '@/lib/money/currencies'
import { toDbAmount } from '@/lib/money'
import { AMOUNT_INTEGER_DIGITS, getCurrentPlanPrice, matchAcceptableYearlyAmount } from '@/lib/billing/plan'
import { broadcastAccountChange } from '@/lib/websocket/broadcast'
import { validateBody } from '@/lib/validation/helpers'
import { createPaymentDepositSchema } from '@/lib/validation/schemas/account'
import { isReservedSlug } from '@/lib/utils/reserved-slugs'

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

    // Wallet top-ups are paused (owner decision 2026-12-05): wallet money cannot pay the
    // yearly plan yet, so no new top-up is accepted. Existing balances and top-ups that
    // were submitted before the pause stay untouched: an admin can still settle them.
    if (isWalletDeposit) {
      return NextResponse.json(
        {
          error: 'Wallet top-ups are paused. Pay for your plan by bank deposit.',
          code: 'WALLET_TOPUP_PAUSED',
        },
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

    // A deposit pays for a subscription or a pending company
    if (!subscriptionId && !pendingCompanyId) {
      return NextResponse.json(
        { error: 'Subscription or pending company is required' },
        { status: 400 }
      )
    }

    // Deposits are denominated in the platform billing currency, not in the account's
    // display currency (owner decision 1.4).
    const userCurrency = PLATFORM_BILLING_CURRENCY

    // For subscription payments, verify subscription belongs to user
    if (subscriptionId) {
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

      // The business code of a company is the name of its folder in the
      // bucket, and a business code that is the name of a top-level folder of
      // the bucket is reserved: the company would list the folder of every
      // company when it deletes its own files. The deposit of a company that
      // cannot be created is not accepted: the money of the customer would be
      // paid for a plan nobody gets.
      if (isReservedSlug(pending.slug)) {
        return NextResponse.json(
          { error: 'This business code is reserved', code: 'SLUG_RESERVED' },
          { status: 400 },
        )
      }
    }

    // Deposits (subscription renewal or pending company) are always yearly (12 months)
    // and must match the current yearly plan price or a price in effect during the last 14 days.
    // The price the deposit was accepted for is stored with it: the admin list keeps
    // showing that reference price, even after the 14-day window of the price history
    // has passed.
    const acceptedPrice = await matchAcceptableYearlyAmount(amount)
    if (!acceptedPrice) {
      const planPrice = await getCurrentPlanPrice()
      return NextResponse.json(
        {
          error: `Deposit amount must match the yearly plan price (${planPrice.amount} ${userCurrency})`,
          code: 'DEPOSIT_AMOUNT_MISMATCH',
          expectedAmount: planPrice.amount,
          currency: userCurrency,
        },
        { status: 400 }
      )
    }
    const depositAmount = toDbAmount(amount, userCurrency, AMOUNT_INTEGER_DIGITS)

    // Create payment deposit
    // Format depositDate as YYYY-MM-DD string for Drizzle date type
    const formattedDepositDate = new Date(depositDate).toISOString().split('T')[0]

    const [payment] = await db.insert(paymentDeposits)
      .values({
        accountId: session.user.accountId,
        subscriptionId: subscriptionId || null,
        pendingCompanyId: pendingCompanyId || null,
        amount: depositAmount,
        currency: userCurrency,
        bankReference: bankReference || null,
        depositDate: formattedDepositDate,
        notes: notes || null,
        periodMonths: 12,
        isWalletDeposit: false,
        status: 'pending',
        // What the deposit was accepted against, stored so the admin list never has to
        // recompute it from a price history that has moved on.
        expectedAmount: toDbAmount(acceptedPrice, userCurrency, AMOUNT_INTEGER_DIGITS),
        amountMatched: true,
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
