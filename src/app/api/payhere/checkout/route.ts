import { NextRequest, NextResponse } from 'next/server'
import { accountAuth as auth } from '@/lib/auth/account-auth'
import { db } from '@/lib/db'
import { accounts, subscriptions, payhereTransactions, pendingCompanies } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { AMOUNT_INTEGER_DIGITS, getCurrentPlanPrice } from '@/lib/billing/plan'
import { toDbAmount } from '@/lib/money'
import {
  getFreeWalletAmount,
  hasPendingCheckout,
  lockAccount,
  paymentInProgressBody,
} from '@/lib/billing/wallet-reservations'
import { generateOrderId, generateCheckoutParams, isPayhereConfigured, canPayhereCharge } from '@/lib/payhere'
import { PLATFORM_BILLING_CURRENCY } from '@/lib/money/currencies'
import { logError } from '@/lib/ai/error-logger'
import { validateBody } from '@/lib/validation/helpers'
import { payhereCheckoutSchema } from '@/lib/validation/schemas/public'

// POST /api/payhere/checkout - Generate PayHere checkout params
export async function POST(request: NextRequest) {
  try {
    if (!isPayhereConfigured()) {
      return NextResponse.json({ error: 'Payment gateway not configured' }, { status: 503 })
    }
    // Fail closed: PayHere cannot charge the platform billing currency, and sending a KWD
    // amount under another currency's label would charge the wrong sum.
    if (!canPayhereCharge(PLATFORM_BILLING_CURRENCY)) {
      return NextResponse.json(
        { error: 'Card payment is not available yet. Pay from your wallet or by bank deposit.', code: 'CARD_PAYMENT_UNAVAILABLE' },
        { status: 503 }
      )
    }

    const session = await auth()
    if (!session?.user?.accountId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const parsed = await validateBody(request, payhereCheckoutSchema)
    if (!parsed.success) return parsed.response
    // Money-affecting values (amount, wallet credit) are derived server-side below;
    // the client only identifies WHAT is being paid for.
    const {
      subscriptionId,
      pendingCompanyId,
      newTierId,
    } = parsed.data

    if (!!subscriptionId === !!pendingCompanyId) {
      return NextResponse.json(
        { error: 'Provide either subscriptionId or pendingCompanyId' },
        { status: 400 }
      )
    }
    // There is one plan only: an upgrade request is refused.
    if (newTierId) {
      return NextResponse.json(
        { error: 'Plan upgrades are not available: there is one yearly plan' },
        { status: 400 }
      )
    }

    // Get account details
    const account = await db.query.accounts.findFirst({
      where: eq(accounts.id, session.user.accountId),
    })
    if (!account) {
      return NextResponse.json({ error: 'Account not found' }, { status: 404 })
    }

    let price: number
    let planAmountStr: string | null = null
    const billingCycle = 'yearly' as const
    const planName = 'Standard'

    if (pendingCompanyId) {
      // New company: the pending record must belong to this account and await payment
      const pending = await db.query.pendingCompanies.findFirst({
        where: eq(pendingCompanies.id, pendingCompanyId),
        columns: { accountId: true, status: true },
      })
      if (!pending || pending.accountId !== session.user.accountId) {
        return NextResponse.json({ error: 'Pending company not found' }, { status: 404 })
      }
      if (pending.status !== 'pending_payment') {
        return NextResponse.json({ error: 'Pending company is not awaiting payment' }, { status: 400 })
      }
      const planPrice = await getCurrentPlanPrice()
      if (planPrice.currency !== PLATFORM_BILLING_CURRENCY) {
        return NextResponse.json(
          { error: `Plan currency ${planPrice.currency} does not match platform billing currency ${PLATFORM_BILLING_CURRENCY}` },
          { status: 500 }
        )
      }
      planAmountStr = toDbAmount(planPrice.amount, PLATFORM_BILLING_CURRENCY, AMOUNT_INTEGER_DIGITS)
      price = Number(planAmountStr)
    } else {
      // Existing subscription: verify ownership
      const sub = await db.query.subscriptions.findFirst({
        where: eq(subscriptions.id, subscriptionId!),
        columns: { id: true, billingAccountId: true },
      })
      if (!sub || sub.billingAccountId !== session.user.accountId) {
        return NextResponse.json({ error: 'Subscription not found' }, { status: 404 })
      }

      const planPrice = await getCurrentPlanPrice()
      if (planPrice.currency !== PLATFORM_BILLING_CURRENCY) {
        return NextResponse.json(
          { error: `Plan currency ${planPrice.currency} does not match platform billing currency ${PLATFORM_BILLING_CURRENCY}` },
          { status: 500 }
        )
      }
      planAmountStr = toDbAmount(planPrice.amount, PLATFORM_BILLING_CURRENCY, AMOUNT_INTEGER_DIGITS)
      price = Number(planAmountStr)
    }

    if (!(price > 0)) {
      return NextResponse.json({ error: 'Cannot checkout for free tier' }, { status: 400 })
    }

    const periodMonths = 12
    const orderId = generateOrderId()
    const baseUrl = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'

    const description = `${planName} Plan - Annual`

    // Create pending transaction record. Every subscription checkout takes the account lock, then
    // refuses while another checkout for the same subscription is pending: the check and the insert
    // share the lock, so two concurrent checkouts cannot both pass. For paid upgrades the wallet
    // credit is derived from the free balance under the same lock, so the reservation is visible to
    // the next checkout or wallet-paid upgrade. A trial or free -> paid upgrade is always charged in
    // full by card and takes no wallet credit. The checkout params are built inside the transaction so a
    // hash/config error rolls the pending row back instead of blocking the subscription for 24 h.
    const outcome = await db.transaction(async (tx) => {
      const accountId = session.user.accountId!
      if (subscriptionId) {
        await lockAccount(tx, accountId)

        const pending = await hasPendingCheckout(tx, subscriptionId)
        if (pending.pending) return { kind: 'in_progress' as const, retryAfterSeconds: pending.expiresInSeconds }
      }

      await tx.insert(payhereTransactions).values({
        accountId,
        subscriptionId: subscriptionId || null,
        pendingCompanyId: pendingCompanyId || null,
        orderId,
        amount: planAmountStr ?? price.toFixed(2),
        currency: PLATFORM_BILLING_CURRENCY,
        status: 'pending',
        description,
        periodMonths,
        billingCycle,
        newTierId: null,
        walletCreditApplied: '0',
      })

      const params = generateCheckoutParams({
        orderId,
        amount: price,
        currency: PLATFORM_BILLING_CURRENCY,
        itemDescription: description,
        customerName: account.fullName,
        customerEmail: account.email,
        customerPhone: account.phone || '',
        returnUrl: `${baseUrl}/api/payhere/return?order_id=${orderId}`,
        cancelUrl: `${baseUrl}/api/payhere/cancel?order_id=${orderId}`,
        notifyUrl: `${baseUrl}/api/payhere/notify`,
      })
      return { kind: 'created' as const, params }
    })

    if (outcome.kind === 'in_progress') {
      return NextResponse.json(paymentInProgressBody(outcome.retryAfterSeconds), { status: 409 })
    }

    return NextResponse.json({
      orderId,
      params: outcome.params,
      checkoutUrl: outcome.params.checkout_url,
    })
  } catch (error) {
    logError('api/payhere/checkout', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
