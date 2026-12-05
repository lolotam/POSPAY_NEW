import { NextRequest, NextResponse } from 'next/server'
import { accountAuth as auth } from '@/lib/auth/account-auth'
import { db } from '@/lib/db'
import { accounts, subscriptions, payhereTransactions, pricingTiers, pendingCompanies } from '@/lib/db/schema'
import { eq, and } from 'drizzle-orm'
import { calculateProration, getPriceForCycle } from '@/lib/billing/proration'
import { getSubscriptionPrice, isFreeSubscription } from '@/lib/billing/pricing'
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
    // Money-affecting values (amount, tier, wallet credit) are derived server-side below;
    // the client only identifies WHAT is being paid for.
    const {
      subscriptionId,
      pendingCompanyId,
      billingCycle: requestedCycle,
      newTierId,             // For upgrades: the tier to apply after payment
    } = parsed.data

    if (!!subscriptionId === !!pendingCompanyId) {
      return NextResponse.json(
        { error: 'Provide either subscriptionId or pendingCompanyId' },
        { status: 400 }
      )
    }
    if (newTierId && !subscriptionId) {
      return NextResponse.json({ error: 'newTierId requires subscriptionId' }, { status: 400 })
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
    let walletCredit = 0
    let upgradeAmountDue = 0
    let isTrialUpgrade = false
    let billingCycle: 'monthly' | 'yearly' = requestedCycle
    let planName: string
    const isUpgrade = !!newTierId

    if (pendingCompanyId) {
      // New company: tier and cycle come ONLY from the pending record
      const pending = await db.query.pendingCompanies.findFirst({
        where: eq(pendingCompanies.id, pendingCompanyId),
        columns: { accountId: true, status: true, tierId: true, billingCycle: true },
      })
      if (!pending || pending.accountId !== session.user.accountId) {
        return NextResponse.json({ error: 'Pending company not found' }, { status: 404 })
      }
      if (pending.status !== 'pending_payment') {
        return NextResponse.json({ error: 'Pending company is not awaiting payment' }, { status: 400 })
      }
      const tier = await db.query.pricingTiers.findFirst({
        where: eq(pricingTiers.id, pending.tierId),
      })
      if (!tier) {
        return NextResponse.json({ error: 'Pricing tier not found' }, { status: 404 })
      }
      billingCycle = 'yearly'
      const planPrice = await getCurrentPlanPrice()
      if (planPrice.currency !== PLATFORM_BILLING_CURRENCY) {
        return NextResponse.json(
          { error: `Plan currency ${planPrice.currency} does not match platform billing currency ${PLATFORM_BILLING_CURRENCY}` },
          { status: 500 }
        )
      }
      planAmountStr = toDbAmount(planPrice.amount, PLATFORM_BILLING_CURRENCY, AMOUNT_INTEGER_DIGITS)
      price = Number(planAmountStr)
      planName = tier.displayName
    } else {
      // Existing subscription: verify ownership
      const sub = await db.query.subscriptions.findFirst({
        where: eq(subscriptions.id, subscriptionId!),
        with: { tier: true },
      })
      if (!sub || sub.billingAccountId !== session.user.accountId || !sub.tier) {
        return NextResponse.json({ error: 'Subscription not found' }, { status: 404 })
      }

      if (!newTierId) {
        billingCycle = 'yearly'
        const planPrice = await getCurrentPlanPrice()
        if (planPrice.currency !== PLATFORM_BILLING_CURRENCY) {
          return NextResponse.json(
            { error: `Plan currency ${planPrice.currency} does not match platform billing currency ${PLATFORM_BILLING_CURRENCY}` },
            { status: 500 }
          )
        }
        planAmountStr = toDbAmount(planPrice.amount, PLATFORM_BILLING_CURRENCY, AMOUNT_INTEGER_DIGITS)
        price = Number(planAmountStr)
        planName = sub.tier.displayName
      } else {
        // Upgrade: same pricing rules as /api/account/subscriptions/[tenantId]/upgrade
        const newTier = await db.query.pricingTiers.findFirst({
          where: and(eq(pricingTiers.id, newTierId), eq(pricingTiers.isActive, true)),
        })
        if (!newTier) {
          return NextResponse.json({ error: 'Invalid tier' }, { status: 400 })
        }
        if (sub.tier.id === newTier.id && (sub.billingCycle || 'monthly') === billingCycle) {
          return NextResponse.json({ error: 'Already on this plan and billing cycle' }, { status: 400 })
        }

        const newPrice = getPriceForCycle(Number(newTier.priceMonthly), Number(newTier.priceYearly), billingCycle)
        let amountDue: number
        const currentCycle = (sub.billingCycle || 'monthly') as 'monthly' | 'yearly'
        if (isFreeSubscription(sub, sub.tier, currentCycle)) {
          isTrialUpgrade = true
          amountDue = newPrice // trial or free -> paid: full price, no proration, no wallet credit
        } else {
          if (!sub.currentPeriodStart || !sub.currentPeriodEnd) {
            return NextResponse.json({ error: 'Subscription period not set' }, { status: 400 })
          }
          amountDue = calculateProration({
            currentPlanPrice: getSubscriptionPrice(sub, sub.tier, currentCycle),
            newPlanPrice: newPrice,
            currentPeriodStart: sub.currentPeriodStart,
            currentPeriodEnd: sub.currentPeriodEnd,
          }).amountDue
        }
        if (amountDue <= 0) {
          return NextResponse.json({ error: 'No payment is required for this plan change' }, { status: 400 })
        }

        // The wallet credit is computed under the account lock below, together with the insert of
        // the pending row that reserves it; this is only the pre-wallet amount.
        upgradeAmountDue = amountDue
        price = amountDue
        planName = newTier.displayName
      }
    }

    if (!(price > 0)) {
      return NextResponse.json({ error: 'Cannot checkout for free tier' }, { status: 400 })
    }

    const periodMonths = billingCycle === 'yearly' ? 12 : 1
    const orderId = generateOrderId()
    const baseUrl = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'

    const description = isUpgrade
      ? `Plan upgrade to ${planName} - ${billingCycle === 'yearly' ? 'Annual' : 'Monthly'} (prorated)`
      : `${planName} Plan - ${billingCycle === 'yearly' ? 'Annual' : 'Monthly'}`

    // Create pending transaction record. Every subscription checkout takes the account lock, then
    // refuses while another checkout for the same subscription is pending: the check and the insert
    // share the lock, so two concurrent checkouts cannot both pass. For paid upgrades the wallet
    // credit is derived from the free balance under the same lock, so the reservation is visible to
    // the next checkout or wallet-paid upgrade. A trial or free -> paid upgrade is always charged in
    // full by card and takes no wallet credit. The checkout params are built inside the transaction so a
    // hash/config error rolls the pending row back instead of blocking the subscription for 24 h.
    const outcome = await db.transaction(async (tx) => {
      const accountId = session.user.accountId!
      let freeWallet = 0
      if (isUpgrade && !isTrialUpgrade) {
        freeWallet = await getFreeWalletAmount(tx, accountId, subscriptionId!) // takes the account lock
      } else if (subscriptionId) {
        await lockAccount(tx, accountId)
      }

      if (subscriptionId) {
        const pending = await hasPendingCheckout(tx, subscriptionId)
        if (pending.pending) return { kind: 'in_progress' as const, retryAfterSeconds: pending.expiresInSeconds }
      }

      if (isUpgrade && !isTrialUpgrade) {
        walletCredit = Math.round(Math.min(freeWallet, upgradeAmountDue) * 100) / 100
        price = Math.round((upgradeAmountDue - walletCredit) * 100) / 100
        if (price <= 0) return { kind: 'wallet_covers' as const }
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
        newTierId: newTierId || null,
        walletCreditApplied: walletCredit.toFixed(2),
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
    if (outcome.kind === 'wallet_covers') {
      return NextResponse.json({ error: 'Wallet covers this change; no card payment needed' }, { status: 400 })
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
