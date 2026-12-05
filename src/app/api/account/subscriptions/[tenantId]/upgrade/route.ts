import { NextRequest, NextResponse } from 'next/server'
import { accountAuth as auth } from '@/lib/auth/account-auth'
import { db } from '@/lib/db'
import { subscriptions, pricingTiers, accounts, creditTransactions } from '@/lib/db/schema'
import { eq, and, isNull, gte, sql } from 'drizzle-orm'
import { calculateProration, getPriceForCycle } from '@/lib/billing/proration'
import { getSubscriptionPrice, isFreeSubscription } from '@/lib/billing/pricing'
import {
  getFreeWalletAmount,
  hasPendingCheckout,
  lockAccount,
  paymentInProgressBody,
  type Tx,
} from '@/lib/billing/wallet-reservations'
import { logError } from '@/lib/ai/error-logger'
import { broadcastAccountChange } from '@/lib/websocket/broadcast'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { upgradeSubscriptionSchema } from '@/lib/validation/schemas/account'
import { z } from 'zod'
import { PLATFORM_BILLING_CURRENCY, currencyDecimals } from '@/lib/money/currencies'

// Wallet amounts are kept to the billing currency's decimals (3 for KWD)
const BILLING_DECIMALS = currencyDecimals(PLATFORM_BILLING_CURRENCY)

class WalletError extends Error {
  constructor(
    public code: 'INSUFFICIENT_WALLET' | 'STALE_SUBSCRIPTION' | 'PAYMENT_IN_PROGRESS',
    public retryAfterSeconds = 0
  ) {
    super(code)
  }
}

// Must run after the account lock and before any write: the lock is what makes the check race-free.
async function assertNoPendingCheckout(tx: Tx, subscriptionId: string): Promise<void> {
  const pending = await hasPendingCheckout(tx, subscriptionId)
  if (pending.pending) throw new WalletError('PAYMENT_IN_PROGRESS', pending.expiresInSeconds)
}

// POST /api/account/subscriptions/[tenantId]/upgrade - Calculate proration or execute upgrade/downgrade
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ tenantId: string }> }
) {
  try {
    const session = await auth()
    if (!session?.user?.accountId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const accountId = session.user.accountId

    const paramsParsed = validateParams(await params, z.object({ tenantId: z.string().uuid() }))
    if (!paramsParsed.success) return paramsParsed.response
    const { tenantId } = paramsParsed.data
    const parsed = await validateBody(request, upgradeSubscriptionSchema)
    if (!parsed.success) return parsed.response
    const { newTierId, billingCycle, action } = parsed.data

    // Verify user is the billing account
    const subscription = await db.query.subscriptions.findFirst({
      where: eq(subscriptions.tenantId, tenantId),
      with: { tier: true },
    })

    if (!subscription) {
      return NextResponse.json({ error: 'Subscription not found' }, { status: 404 })
    }

    if (subscription.billingAccountId !== accountId) {
      return NextResponse.json({ error: 'Not authorized' }, { status: 403 })
    }

    // Get new tier
    const newTier = await db.query.pricingTiers.findFirst({
      where: and(eq(pricingTiers.id, newTierId), eq(pricingTiers.isActive, true)),
    })
    if (!newTier) {
      return NextResponse.json({ error: 'Invalid tier' }, { status: 400 })
    }

    const currentTier = subscription.tier
    if (!currentTier) {
      return NextResponse.json({ error: 'Current tier not found' }, { status: 500 })
    }

    const currentBillingCycle = (subscription.billingCycle || 'monthly') as 'monthly' | 'yearly'
    const currentPrice = getSubscriptionPrice(subscription, currentTier, currentBillingCycle)
    const sameTier = currentTier.id === newTier.id
    const freeSubscription = isFreeSubscription(subscription, currentTier, currentBillingCycle)
    const sameTierCycleChange = sameTier && !freeSubscription

    // Trial/free subscriptions keep the original rule: only the exact same tier + cycle is refused
    if (sameTier && freeSubscription && currentBillingCycle === billingCycle) {
      return NextResponse.json({ error: 'Already on this plan and billing cycle' }, { status: 400 })
    }
    // Paid, same tier, same cycle: nothing to change unless a scheduled switch can be cancelled
    if (sameTierCycleChange && currentBillingCycle === billingCycle && !subscription.pendingBillingCycle) {
      return NextResponse.json({ error: 'Already on this plan and billing cycle' }, { status: 400 })
    }
    const newPrice = getPriceForCycle(
      Number(newTier.priceMonthly),
      Number(newTier.priceYearly),
      billingCycle as 'monthly' | 'yearly'
    )

    // Fetch wallet balance (needed for both preview and execute)
    const account = await db.query.accounts.findFirst({
      where: eq(accounts.id, accountId),
    })
    const walletBalance = Number(account?.walletBalance || 0)

    // The plan change only applies if the subscription is still in the state we priced against;
    // this stops a double-submit from charging twice for the same change.
    const subscriptionUnchanged = and(
      eq(subscriptions.id, subscription.id),
      eq(subscriptions.tierId, subscription.tierId),
      subscription.billingCycle
        ? eq(subscriptions.billingCycle, subscription.billingCycle)
        : isNull(subscriptions.billingCycle),
    )

    // AC2: a same-tier cycle request on a paid plan never prices or credits anything.
    // yearly -> monthly is scheduled for the end of the paid year; re-requesting the current cycle
    // cancels a scheduled switch. monthly -> yearly falls through to the normal proration path.
    if (sameTierCycleChange && (currentBillingCycle === 'yearly' || currentBillingCycle === billingCycle)) {
      const cancelling = currentBillingCycle === billingCycle
      const tierSummary = {
        currentTier: { id: currentTier.id, name: currentTier.displayName, price: currentPrice },
        newTier: { id: newTier.id, name: newTier.displayName, price: newPrice },
      }
      const scheduledChange = { billingCycle: 'monthly' as const, effectiveAt: subscription.currentPeriodEnd }

      if (action === 'preview') {
        return NextResponse.json({
          ...(cancelling ? { cancelScheduledChange: true } : { scheduledChange }),
          amountDue: 0,
          ...tierSummary,
          billingCycle,
          currentBillingCycle,
          walletBalance,
        })
      }

      await db.transaction(async (tx) => {
        // Lock order: account first, then subscription (same as checkout and the PayHere webhook)
        await lockAccount(tx, accountId)
        await assertNoPendingCheckout(tx, subscription.id)

        const [changed] = await tx.update(subscriptions)
          .set({ pendingBillingCycle: cancelling ? null : 'monthly', updatedAt: new Date() })
          .where(subscriptionUnchanged)
          .returning({ id: subscriptions.id })
        if (!changed) throw new WalletError('STALE_SUBSCRIPTION')
      })

      broadcastAccountChange(accountId, 'account-subscription', 'updated', subscription.id)

      return NextResponse.json(
        cancelling ? { success: true, scheduledChangeCancelled: true } : { success: true, scheduledChange }
      )
    }

    // For trial or free (zero-price) subscriptions, no proration needed - full price for new plan
    if (freeSubscription) {
      if (action === 'preview') {
        return NextResponse.json({
          currentTier: { id: currentTier.id, name: currentTier.displayName, price: currentPrice },
          newTier: { id: newTier.id, name: newTier.displayName, price: newPrice },
          amountDue: newPrice,
          isUpgrade: true,
          billingCycle,
          noProration: true,
          walletBalance,
        })
      }

      // For trial/free → paid, require PayHere payment (return info for checkout)
      return NextResponse.json({
        requiresPayment: true,
        newTierId,
        amount: newPrice,
        billingCycle,
        subscriptionId: subscription.id,
      })
    }

    // Calculate proration for paid plan changes
    if (!subscription.currentPeriodStart || !subscription.currentPeriodEnd) {
      return NextResponse.json({ error: 'Subscription period not set' }, { status: 400 })
    }

    const proration = calculateProration({
      currentPlanPrice: currentPrice,
      newPlanPrice: newPrice,
      currentPeriodStart: subscription.currentPeriodStart,
      currentPeriodEnd: subscription.currentPeriodEnd,
    })

    // Determine if billing cycle is changing
    const cycleChanging = currentBillingCycle !== billingCycle

    if (action === 'preview') {
      // Estimate only: execute re-checks under the account lock, and pending checkouts can change this.
      const spendableWallet = await db.transaction((tx) => getFreeWalletAmount(tx, accountId, subscription.id))
      return NextResponse.json({
        currentTier: { id: currentTier.id, name: currentTier.displayName, price: currentPrice },
        newTier: { id: newTier.id, name: newTier.displayName, price: newPrice },
        proration: {
          daysRemaining: proration.daysRemaining,
          totalDaysInPeriod: proration.totalDaysInPeriod,
          creditAmount: proration.creditAmount,
          newPlanCost: proration.newPlanCost,
        },
        amountDue: proration.amountDue,
        isUpgrade: proration.isUpgrade,
        billingCycle,
        currentBillingCycle,
        cycleChanging,
        walletBalance,
        spendableWallet,
      })
    }

    // === EXECUTE the upgrade/downgrade ===

    // A plan change replaces the plan, so it also drops any scheduled billing-cycle switch (AC2).
    const planChange = {
      tierId: newTierId,
      billingCycle,
      pendingBillingCycle: null,
      subscribedPriceMonthly: newTier.priceMonthly,
      subscribedPriceYearly: newTier.priceYearly,
      priceLockedAt: new Date(),
      updatedAt: new Date(),
    }
    // Edge case: amountDue is 0 (same effective price, e.g. billing cycle switch)
    if (proration.amountDue === 0) {
      await db.transaction(async (tx) => {
        // Lock order: account first, then subscription (same as checkout and the PayHere webhook)
        await lockAccount(tx, accountId)
        await assertNoPendingCheckout(tx, subscription.id)

        const [changed] = await tx.update(subscriptions)
          .set(planChange)
          .where(subscriptionUnchanged)
          .returning({ id: subscriptions.id })
        if (!changed) throw new WalletError('STALE_SUBSCRIPTION')
      })

      broadcastAccountChange(accountId, 'account-subscription', 'updated', subscription.id)

      return NextResponse.json({ success: true, amountDue: 0 })
    }

    // UPGRADE: amountDue > 0
    if (proration.amountDue > 0) {
      // getFreeWalletAmount locks the account row first (lock order: account, then subscription) and
      // excludes funds reserved by pending card checkouts of other subscriptions. A pending checkout
      // for this same subscription is refused instead (PAYMENT_IN_PROGRESS), under that same lock and
      // before either outcome, so the same change can never be paid by wallet and by card.
      const walletOutcome = await db.transaction(async (tx) => {
        const freeWallet = await getFreeWalletAmount(tx, accountId, subscription.id)
        await assertNoPendingCheckout(tx, subscription.id)
        if (freeWallet < proration.amountDue) return { paidFromWallet: false as const, freeWallet }

        // Wallet covers the full amount - debit atomically (balance check lives in the UPDATE) and apply the plan
        const debitStr = proration.amountDue.toFixed(BILLING_DECIMALS)

        const [debited] = await tx.update(accounts)
          .set({ walletBalance: sql`${accounts.walletBalance} - ${debitStr}::numeric`, updatedAt: new Date() })
          .where(and(eq(accounts.id, accountId), gte(accounts.walletBalance, debitStr)))
          .returning({ walletBalance: accounts.walletBalance })
        if (!debited) throw new WalletError('INSUFFICIENT_WALLET')

        const [changed] = await tx.update(subscriptions)
          .set(planChange)
          .where(subscriptionUnchanged)
          .returning({ id: subscriptions.id })
        if (!changed) throw new WalletError('STALE_SUBSCRIPTION')

        await tx.insert(creditTransactions).values({
          accountId: accountId,
          type: 'debit',
          amount: debitStr,
          description: `Plan upgrade: ${currentTier.displayName} → ${newTier.displayName} (prorated)`,
          balanceAfter: debited.walletBalance,
          subscriptionId: subscription.id,
        })

        return { paidFromWallet: true as const, newBalance: Number(debited.walletBalance) }
      })

      if (walletOutcome.paidFromWallet) {
        broadcastAccountChange(accountId, 'account-subscription', 'updated', subscription.id)
        broadcastAccountChange(accountId, 'account-wallet', 'updated', accountId)

        return NextResponse.json({
          success: true,
          paidFromWallet: true,
          amountCharged: proration.amountDue,
          newWalletBalance: walletOutcome.newBalance,
        })
      }

      // Free wallet insufficient - the wallet is NOT touched here. /api/payhere/checkout recomputes the
      // wallet credit server-side and the PayHere webhook debits it only once the card payment
      // succeeds, so an abandoned/failed payment can never lose wallet funds.
      const walletCredit = walletOutcome.freeWallet
      const paymentNeeded = Number((proration.amountDue - walletCredit).toFixed(BILLING_DECIMALS))

      // Return info for PayHere checkout (informational: checkout re-derives amount, tier and wallet credit)
      return NextResponse.json({
        requiresPayment: true,
        newTierId,
        amount: paymentNeeded,
        walletCredit,
        billingCycle,
        subscriptionId: subscription.id,
      })
    }

    // DOWNGRADE: amountDue < 0 - credit the difference to wallet atomically
    const creditAmount = Math.abs(proration.amountDue)
    const creditStr = creditAmount.toFixed(BILLING_DECIMALS)

    const newBalance = await db.transaction(async (tx) => {
      // Lock order: account first, then subscription (same as checkout and the PayHere webhook)
      await lockAccount(tx, accountId)
      await assertNoPendingCheckout(tx, subscription.id)

      const [changed] = await tx.update(subscriptions)
        .set(planChange)
        .where(subscriptionUnchanged)
        .returning({ id: subscriptions.id })
      if (!changed) throw new WalletError('STALE_SUBSCRIPTION')

      const [credited] = await tx.update(accounts)
        .set({ walletBalance: sql`${accounts.walletBalance} + ${creditStr}::numeric`, updatedAt: new Date() })
        .where(eq(accounts.id, accountId))
        .returning({ walletBalance: accounts.walletBalance })

      await tx.insert(creditTransactions).values({
        accountId: accountId,
        type: 'credit',
        amount: creditStr,
        description: `Plan downgrade credit: ${currentTier.displayName} → ${newTier.displayName} (prorated)`,
        balanceAfter: credited.walletBalance,
        subscriptionId: subscription.id,
      })

      return Number(credited.walletBalance)
    })

    broadcastAccountChange(accountId, 'account-subscription', 'updated', subscription.id)
    broadcastAccountChange(accountId, 'account-wallet', 'updated', accountId)

    return NextResponse.json({
      success: true,
      creditApplied: creditAmount,
      newWalletBalance: newBalance,
    })
  } catch (error) {
    if (error instanceof WalletError) {
      if (error.code === 'PAYMENT_IN_PROGRESS') {
        return NextResponse.json(paymentInProgressBody(error.retryAfterSeconds), { status: 409 })
      }
      return NextResponse.json(
        {
          error: error.code === 'INSUFFICIENT_WALLET'
            ? 'Insufficient wallet balance'
            : 'Subscription changed while processing. Please refresh and try again.',
        },
        { status: error.code === 'INSUFFICIENT_WALLET' ? 400 : 409 }
      )
    }
    logError('api/account/subscriptions/[tenantId]/upgrade', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
