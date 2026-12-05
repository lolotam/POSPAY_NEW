import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { payhereTransactions, subscriptions, tenants, pendingCompanies, pricingTiers, accounts, creditTransactions } from '@/lib/db/schema'
import { eq, and, notInArray, gte, sql } from 'drizzle-orm'
import { verifyNotificationHash, getPayhereStatusFromCode, isPayhereConfigured, isExactPaidAmount } from '@/lib/payhere'
import { getNextPeriodDates } from '@/lib/billing/proration'
import { isFreeSubscription } from '@/lib/billing/pricing'
import { logError } from '@/lib/ai/error-logger'
import { activateCompanyFromPending } from '@/lib/billing/activate-company'
import { broadcastAccountChange } from '@/lib/websocket/broadcast'
import { planExpiresAtFor } from '@/lib/billing/plan-expiry'

// POST /api/payhere/notify - PayHere webhook (server-to-server)
// This is called by PayHere's servers, not by the user's browser
export async function POST(request: NextRequest) {
  try {
    // Without the merchant secret no signature can be trusted, so refuse before reading the body
    if (!isPayhereConfigured()) {
      logError('api/payhere/notify', new Error('PayHere is not configured'))
      return NextResponse.json({ error: 'Payment provider not configured' }, { status: 503 })
    }

    const formData = await request.formData()

    const orderId = formData.get('order_id') as string
    const payhereAmount = formData.get('payhere_amount') as string
    const payhereCurrency = formData.get('payhere_currency') as string
    const statusCode = formData.get('status_code') as string
    const md5sig = formData.get('md5sig') as string
    const payherePaymentId = formData.get('payment_id') as string
    const paymentMethod = formData.get('method') as string
    const statusMessage = formData.get('status_message') as string
    const cardHolderName = formData.get('card_holder_name') as string
    const cardNo = formData.get('card_no') as string

    if (!orderId || !statusCode || !md5sig) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 })
    }

    // Verify MD5 signature
    const isValid = verifyNotificationHash(orderId, payhereAmount, payhereCurrency, statusCode, md5sig)
    if (!isValid) {
      logError('api/payhere/notify', new Error(`Invalid MD5 signature for order ${orderId}`))
      return NextResponse.json({ error: 'Invalid signature' }, { status: 403 })
    }

    // Find the transaction
    const transaction = await db.query.payhereTransactions.findFirst({
      where: eq(payhereTransactions.orderId, orderId),
    })
    if (!transaction) {
      logError('api/payhere/notify', new Error(`Transaction not found for order ${orderId}`))
      return NextResponse.json({ error: 'Transaction not found' }, { status: 404 })
    }

    const status = getPayhereStatusFromCode(statusCode)

    // A row that already left the pending flow is never moved again by a later message, so a replayed
    // old success cannot re-apply a payment that was charged back or refunded in the meantime.
    if (transaction.status === 'charged_back' || transaction.status === 'refunded') {
      return NextResponse.json({ status: 'ok' })
    }
    if (transaction.status === 'success') {
      if (status === 'charged_back') {
        await recordChargeback(transaction.id, orderId, { statusCode, statusMessage, md5sig })
      } else if (status === 'success') {
        // A retry: the payment itself is already applied, but activation may have failed on the
        // winning delivery, so it is attempted again (it is idempotent)
        await activatePendingCompany(transaction)
      }
      return NextResponse.json({ status: 'ok' })
    }

    // A cancelled checkout (by the customer, or by migration 0134 when billing moved to KWD)
    // is final: reopening it would bring back its wallet reservation. A success that still
    // arrives for one is logged for manual review and changes nothing.
    // A checkout detached from a deleted company (no subscription, no pending company) is final
    // too: there is nothing left to apply a payment to.
    if (transaction.status === 'cancelled' || (!transaction.subscriptionId && !transaction.pendingCompanyId)) {
      if (status === 'success') {
        logError('api/payhere/notify', new Error(`success notification for cancelled or detached order ${orderId}: manual review`))
      }
      return NextResponse.json({ status: 'ok' })
    }

    if (status === 'success') {
      const mismatch = findPaymentMismatch(transaction, payhereAmount, payhereCurrency)
      if (mismatch) {
        logError('api/payhere/notify', new Error(`${mismatch} for order ${orderId}`))
        // Flag the row so it is visible for review, but do NOT activate anything
        await db.update(payhereTransactions)
          .set({
            payherePaymentId: payherePaymentId || null,
            status: 'failed',
            paymentMethod: paymentMethod || null,
            statusCode,
            statusMessage: mismatch,
            md5sig,
            updatedAt: new Date(),
          })
          .where(and(
            eq(payhereTransactions.id, transaction.id),
            notInArray(payhereTransactions.status, [...TERMINAL_STATUSES]),
            // Same attachment check as the main transition: a checkout detached in between stays as it is
            sql`(${payhereTransactions.subscriptionId} IS NOT NULL OR ${payhereTransactions.pendingCompanyId} IS NOT NULL)`,
          ))
        return NextResponse.json({ status: 'ok' })
      }
    }

    // Atomic status transition: only the delivery that moves the row out of a non-terminal state
    // wins and may run side effects. Concurrent/retried webhooks match zero rows and exit.
    const outcome = await db.transaction(async (tx) => {
      const [won] = await tx.update(payhereTransactions)
        .set({
          payherePaymentId: payherePaymentId || null,
          status,
          paymentMethod: paymentMethod || null,
          statusCode,
          statusMessage: statusMessage || null,
          md5sig,
          cardHolderName: cardHolderName || null,
          cardNo: cardNo || null,
          paidAt: status === 'success' ? new Date() : null,
          updatedAt: new Date(),
        })
        .where(and(
          eq(payhereTransactions.id, transaction.id),
          // Re-checked here, not only on the earlier read: a checkout cancelled in between
          // (by migration 0134, say) stays cancelled.
          notInArray(payhereTransactions.status, [...TERMINAL_STATUSES]),
          // ...and a checkout detached in between (its company was deleted) is left alone
          sql`(${payhereTransactions.subscriptionId} IS NOT NULL OR ${payhereTransactions.pendingCompanyId} IS NOT NULL)`,
        ))
        .returning({ id: payhereTransactions.id })

      if (!won) {
        // The row moved under us. If its company was deleted in between, a success still has to
        // reach manual review rather than vanish behind the 200 below.
        if (status === 'success') {
          const [current] = await tx.select({ status: payhereTransactions.status, subscriptionId: payhereTransactions.subscriptionId, pendingCompanyId: payhereTransactions.pendingCompanyId })
            .from(payhereTransactions).where(eq(payhereTransactions.id, transaction.id))
          // 'success', 'charged_back' and 'refunded' mean a concurrent delivery already applied the
          // payment: nothing to review. A cancelled or detached row means the payment was never applied.
          const alreadyApplied = current && ['success', 'charged_back', 'refunded'].includes(current.status)
          if (current && !alreadyApplied
            && (current.status === 'cancelled' || (!current.subscriptionId && !current.pendingCompanyId))) {
            logError('api/payhere/notify', new Error(`success notification for cancelled or detached order ${orderId}: manual review`))
          }
        }
        return null
      }
      if (status !== 'success') return { subscriptionId: null }
      return applySubscriptionPayment(tx, transaction)
    })

    // outcome is null when a concurrent delivery already moved the row to a terminal status. Side
    // effects of the winning delivery (broadcasts) are skipped, but pending-company activation below
    // is still attempted so a retry can recover if activation threw on the winning delivery.
    if (outcome?.subscriptionId) {
      broadcastAccountChange(transaction.accountId, 'account-subscription', 'updated', outcome.subscriptionId)
      broadcastAccountChange(transaction.accountId, 'account-wallet', 'updated', transaction.accountId)
    }

    // Activate only from a payment the database records as successful: a checkout cancelled
    // between the read above and the transition (by migration 0134, say) must not activate.
    if (status === 'success') {
      const [current] = await db.select({ status: payhereTransactions.status })
        .from(payhereTransactions)
        .where(eq(payhereTransactions.id, transaction.id))
      if (current?.status === 'success') await activatePendingCompany(transaction)
    }

    return NextResponse.json({ status: 'ok' })
  } catch (error) {
    logError('api/payhere/notify', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// Statuses a notification must never move a row out of
const TERMINAL_STATUSES = ['success', 'charged_back', 'refunded', 'cancelled'] as const

// A success message only counts when it carries exactly what the order was created for. A missing
// amount is a mismatch too: without it nothing shows what was actually paid.
function findPaymentMismatch(
  transaction: { amount: string; currency: string },
  payhereAmount: string | null,
  payhereCurrency: string | null
): string | null {
  if (payhereCurrency !== transaction.currency) {
    return `Currency mismatch: expected ${transaction.currency}, got ${payhereCurrency}`
  }
  if (!payhereAmount || !isExactPaidAmount(payhereAmount, transaction.amount)) {
    return `Amount mismatch: expected ${transaction.amount}, got ${payhereAmount || 'none'}`
  }
  return null
}

// Chargebacks are reviewed by hand: the row is marked so old success messages cannot re-apply it,
// but subscription, tenant and wallet stay as they are until someone decides what to do.
async function recordChargeback(
  transactionId: string,
  orderId: string,
  message: { statusCode: string; statusMessage: string | null; md5sig: string }
): Promise<void> {
  const [recorded] = await db.update(payhereTransactions)
    .set({
      status: 'charged_back',
      statusCode: message.statusCode,
      statusMessage: message.statusMessage || null,
      md5sig: message.md5sig,
      updatedAt: new Date(),
    })
    .where(and(eq(payhereTransactions.id, transactionId), eq(payhereTransactions.status, 'success')))
    .returning({ id: payhereTransactions.id })

  if (recorded) {
    logError('api/payhere/notify', new Error(
      `Chargeback after success for order ${orderId}: subscription left unchanged for manual review`
    ))
  }
}

// Pending company activation has its own transaction (FOR UPDATE on the pending row and a status
// re-check), so it is safe and idempotent to attempt on every success delivery, winner or retry
async function activatePendingCompany(transaction: { pendingCompanyId: string | null; billingCycle: string | null }): Promise<void> {
  if (!transaction.pendingCompanyId) return
  const pending = await db.query.pendingCompanies.findFirst({
    where: eq(pendingCompanies.id, transaction.pendingCompanyId),
  })
  if (pending && pending.status === 'pending_payment') {
    await activateCompanyFromPending(pending, (transaction.billingCycle || 'monthly') as 'monthly' | 'yearly')
  }
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

// A payment is a duplicate when its change is already in place: an upgrade whose target plan and
// cycle the subscription is already on (not a trial, which a first payment legitimately converts),
// or any payment that a newer successful payment for the same subscription has already superseded.
// Checkout refuses an upgrade to the current plan, so (a) cannot match a first payment.
function isDuplicatePayment(input: {
  subscription: { status: string; tierId: string; billingCycle: string | null }
  transaction: { newTierId: string | null; billingCycle: string | null }
  newerPaidSibling: boolean
}): boolean {
  const { subscription, transaction, newerPaidSibling } = input
  if (newerPaidSibling) return true
  if (!transaction.newTierId) return false
  return subscription.status !== 'trial'
    && subscription.tierId === transaction.newTierId
    && (subscription.billingCycle || 'monthly') === (transaction.billingCycle || 'monthly')
}

// Column-to-column on created_at (both DB-clock) so app/DB clock skew cannot matter.
async function hasNewerPaidPayment(tx: Tx, transactionId: string, subscriptionId: string): Promise<boolean> {
  const [newer] = await tx.select({ id: payhereTransactions.id }).from(payhereTransactions)
    .where(and(
      eq(payhereTransactions.subscriptionId, subscriptionId),
      eq(payhereTransactions.status, 'success'),
      sql`${payhereTransactions.createdAt} > (select ${payhereTransactions.createdAt} from ${payhereTransactions} where ${payhereTransactions.id} = ${transactionId})`,
    ))
    .limit(1)
  return !!newer
}

// Used when a card payment must not apply its change: either the change is already in place
// (duplicate) or the wallet portion it relied on is gone. The card amount is already net of the
// wallet portion (set at checkout), so the customer is made whole by crediting the whole amount
// back to the wallet; the subscription and tenant stay untouched.
async function creditPaymentToWallet(
  tx: Tx,
  transaction: { orderId: string; accountId: string; amount: string },
  subscriptionId: string,
  reason: { description: string; logMessage: (creditStr: string) => string }
): Promise<void> {
  const creditStr = Number(transaction.amount).toFixed(2)
  const [credited] = await tx.update(accounts)
    .set({ walletBalance: sql`${accounts.walletBalance} + ${creditStr}::numeric`, updatedAt: new Date() })
    .where(eq(accounts.id, transaction.accountId))
    .returning({ walletBalance: accounts.walletBalance })
  if (!credited) throw new Error(`Account ${transaction.accountId} not found for order ${transaction.orderId}`)

  await tx.insert(creditTransactions).values({
    accountId: transaction.accountId,
    type: 'credit',
    amount: creditStr,
    description: reason.description,
    balanceAfter: credited.walletBalance,
    subscriptionId,
  })
  logError('api/payhere/notify', new Error(reason.logMessage(creditStr)))
}

// Debits the wallet portion reserved at checkout, atomically (no lost updates / no overdraft).
// Returns false only when the balance no longer covers it, which happens once the reservation
// window (WALLET_RESERVATION_WINDOW_HOURS) has lapsed and the wallet was spent; nothing is written then.
async function debitReservedWalletCredit(
  tx: Tx,
  transaction: { orderId: string; accountId: string; walletCreditApplied: string | null },
  subscriptionId: string,
  now: Date
): Promise<boolean> {
  const walletCredit = Number(transaction.walletCreditApplied || 0)
  if (walletCredit <= 0) return true

  const creditStr = walletCredit.toFixed(2)
  const [debited] = await tx.update(accounts)
    .set({ walletBalance: sql`${accounts.walletBalance} - ${creditStr}::numeric`, updatedAt: now })
    .where(and(eq(accounts.id, transaction.accountId), gte(accounts.walletBalance, creditStr)))
    .returning({ walletBalance: accounts.walletBalance })
  if (!debited) return false

  await tx.insert(creditTransactions).values({
    accountId: transaction.accountId,
    type: 'debit',
    amount: creditStr,
    description: `Partial wallet deduction for plan upgrade (order ${transaction.orderId})`,
    balanceAfter: debited.walletBalance,
    subscriptionId,
  })
  return true
}

// Applies subscription/tenant/wallet changes for a successful payment inside the caller's transaction.
async function applySubscriptionPayment(tx: Tx, transaction: {
  id: string
  orderId: string
  accountId: string
  subscriptionId: string | null
  amount: string
  billingCycle: string | null
  newTierId: string | null
  walletCreditApplied: string | null
}): Promise<{ subscriptionId: string | null }> {
  if (!transaction.subscriptionId) return { subscriptionId: null }

  const billingCycle = (transaction.billingCycle || 'monthly') as 'monthly' | 'yearly'

  // Lock order is account, then subscription everywhere; the wallet debit below needs the account
  // anyway and the checkout/upgrade paths lock it first, so taking it second could deadlock.
  await tx.select({ id: accounts.id }).from(accounts)
    .where(eq(accounts.id, transaction.accountId))
    .for('update')

  const [subscription] = await tx.select().from(subscriptions)
    .where(eq(subscriptions.id, transaction.subscriptionId))
    .for('update')
  if (!subscription) return { subscriptionId: null }

  const newerPaidSibling = await hasNewerPaidPayment(tx, transaction.id, subscription.id)
  if (isDuplicatePayment({ subscription, transaction, newerPaidSibling })) {
    await creditPaymentToWallet(tx, transaction, subscription.id, {
      description: `Duplicate payment credited to wallet (order ${transaction.orderId})`,
      logMessage: (creditStr) =>
        `Duplicate payment for order ${transaction.orderId}: ${creditStr} credited to wallet instead of re-applying the change`,
    })
    return { subscriptionId: subscription.id }
  }

  const now = new Date()
  const updateData: Partial<typeof subscriptions.$inferInsert> = {
    status: 'active',
    billingCycle,
    // AC2: a scheduled cycle switch is consumed here. A renewal applies it (checkout priced the
    // transaction on the pending cycle) and an upgrade replaces the plan, so either way it is cleared.
    pendingBillingCycle: null,
    lastPaymentAt: now,
    updatedAt: now,
  }

  if (transaction.newTierId) {
    // Upgrade: apply the new tier and lock its prices (same as the wallet-paid upgrade path)
    const newTier = await tx.query.pricingTiers.findFirst({
      where: eq(pricingTiers.id, transaction.newTierId),
    })
    if (!newTier) throw new Error(`New tier ${transaction.newTierId} not found for order ${transaction.orderId}`)

    // Evaluated against the plan the subscription is on now, before the new tier overwrites it
    const currentTier = await tx.query.pricingTiers.findFirst({
      where: eq(pricingTiers.id, subscription.tierId),
    })
    const currentCycle = (subscription.billingCycle || 'monthly') as 'monthly' | 'yearly'
    const wasFree = isFreeSubscription(subscription, currentTier, currentCycle)

    updateData.tierId = newTier.id
    updateData.subscribedPriceMonthly = newTier.priceMonthly
    updateData.subscribedPriceYearly = newTier.priceYearly
    updateData.priceLockedAt = now

    if (wasFree) {
      // Trial or free -> paid: nothing was paid for before, so start a fresh billing period
      const { periodStart, periodEnd } = getNextPeriodDates(now, billingCycle)
      updateData.currentPeriodStart = periodStart
      updateData.currentPeriodEnd = periodEnd
    }
    // Paid -> paid (prorated): the customer already paid for the current period, keep its dates

    // Without the reserved wallet portion the card amount alone does not cover the upgrade, so the
    // plan is not granted and the card payment is returned to the wallet instead. The tenant stays
    // as it was (a locked tenant must not be unlocked by an underpaid upgrade).
    const debited = await debitReservedWalletCredit(tx, transaction, subscription.id, now)
    if (!debited) {
      await creditPaymentToWallet(tx, transaction, subscription.id, {
        description: `Late upgrade payment credited to wallet; reserved wallet credit no longer available (order ${transaction.orderId})`,
        logMessage: (creditStr) =>
          `Reserved wallet credit ${transaction.walletCreditApplied} could not be debited for order ${transaction.orderId} (insufficient balance): ${creditStr} credited to wallet instead of applying the upgrade`,
      })
      return { subscriptionId: subscription.id }
    }
  } else {
    // Renewal: start new billing period
    const { periodStart, periodEnd } = getNextPeriodDates(now, billingCycle)
    updateData.currentPeriodStart = periodStart
    updateData.currentPeriodEnd = periodEnd
  }

  await tx.update(subscriptions)
    .set(updateData)
    .where(eq(subscriptions.id, subscription.id))

  // Unlock tenant if locked, and move its plan expiry to the new period end
  await tx.update(tenants)
    .set({
      status: 'active',
      lockedAt: null,
      lockedReason: null,
      deletionScheduledAt: null,
      planExpiresAt: planExpiresAtFor('active', updateData.currentPeriodEnd ?? subscription.currentPeriodEnd),
      updatedAt: now,
    })
    .where(eq(tenants.id, subscription.tenantId))

  return { subscriptionId: subscription.id }
}
