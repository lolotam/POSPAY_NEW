import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import {
  paymentDeposits,
  subscriptions,
  pendingCompanies,
  tenants,
  accounts,
  creditTransactions,
} from '@/lib/db/schema'
import { and, eq, sql } from 'drizzle-orm'
import { PLATFORM_BILLING_CURRENCY } from '@/lib/money/currencies'
import { compareMoneyExact } from '@/lib/money'
import { adminAudit, withRateLimit, adminRateLimitKey, STRICT_LIMIT, validateAdminSession } from '@/lib/admin'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { sysUpdatePaymentSchema } from '@/lib/validation/schemas/sys-control'
import { activateCompanyFromPending, notifyPendingCompanyRejected, ActivationError } from '@/lib/billing/activate-company'
import { findCompetingGatewayPayment } from '@/lib/billing/payment-crossing'
import { getCurrentPlan } from '@/lib/billing/plan'
import { broadcastAccountChange } from '@/lib/websocket/broadcast'
import { idParamSchema } from '@/lib/validation/schemas/common'

function isLegacyOrInvalidYearlyDeposit(payment: {
  periodMonths: number
  currency: string
  amount: string
}): boolean {
  if (payment.periodMonths !== 12 || payment.currency !== PLATFORM_BILLING_CURRENCY) {
    return true
  }
  try {
    return compareMoneyExact(payment.amount, '0') <= 0
  } catch {
    return true
  }
}

class PaymentAlreadyProcessedError extends Error {
  constructor() {
    super('Payment already processed')
    this.name = 'PaymentAlreadyProcessedError'
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await validateAdminSession()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 })
    }

    // Rate limiting
    const rateLimited = await withRateLimit(adminRateLimitKey(session.superAdminId), '/api/sys-control/payments', STRICT_LIMIT)
    if (rateLimited) return rateLimited

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data
    const parsed = await validateBody(request, sysUpdatePaymentSchema)
    if (!parsed.success) return parsed.response
    const { status, reviewNotes } = parsed.data

    // Claim the deposit atomically: lock the row, re-check it is still pending, run activation, then
    // flip the status with a conditional update. Concurrent approvals serialize on the row lock, so the
    // second request sees a non-pending row and is rejected instead of activating twice.
    //
    // The lock order of the billing paths is
    //   accounts -> subscriptions -> tenants -> pending_companies ->
    //   gateway_transactions -> payment_deposits
    // The rows the deposit touches are locked before the deposit itself, so the approval of a
    // deposit and the confirmation of a card payment of the same plan cannot cross each other.
    const outcome = await db.transaction(async (tx) => {
      const [peek] = await tx
        .select({
          accountId: paymentDeposits.accountId,
          subscriptionId: paymentDeposits.subscriptionId,
          pendingCompanyId: paymentDeposits.pendingCompanyId,
        })
        .from(paymentDeposits)
        .where(eq(paymentDeposits.id, id))
      if (!peek) {
        return { error: NextResponse.json({ error: 'Payment not found', code: 'PAYMENT_NOT_FOUND' }, { status: 404 }) }
      }

      await tx.select({ id: accounts.id }).from(accounts)
        .where(eq(accounts.id, peek.accountId))
        .for('update')

      let subscriptionTenantId: string | null = null
      if (peek.subscriptionId) {
        const [lockedSubscription] = await tx
          .select({ id: subscriptions.id, tenantId: subscriptions.tenantId })
          .from(subscriptions)
          .where(eq(subscriptions.id, peek.subscriptionId))
          .for('update')
        subscriptionTenantId = lockedSubscription?.tenantId ?? null
      }

      if (subscriptionTenantId) {
        await tx.select({ id: tenants.id }).from(tenants)
          .where(eq(tenants.id, subscriptionTenantId))
          .for('update')
      }

      if (peek.pendingCompanyId) {
        await tx.select({ id: pendingCompanies.id }).from(pendingCompanies)
          .where(eq(pendingCompanies.id, peek.pendingCompanyId))
          .for('update')
      }

      const [payment] = await tx
        .select()
        .from(paymentDeposits)
        .where(eq(paymentDeposits.id, id))
        .for('update')

      if (!payment) {
        return { error: NextResponse.json({ error: 'Payment not found', code: 'PAYMENT_NOT_FOUND' }, { status: 404 }) }
      }

      if (payment.status !== 'pending') {
        return { error: NextResponse.json({ error: 'Payment already processed', code: 'PAYMENT_ALREADY_PROCESSED' }, { status: 400 }) }
      }

      let renewedSubscriptionId: string | null = null
      let walletCredited = false

      // Handle approval — perform activation BEFORE marking payment as approved
      if (status === 'approved') {
        // A card payment of the same plan in the same window: approving this deposit
        // would grant a second year for one payment.
        const crossing = await findCompetingGatewayPayment(tx, {
          subscriptionId: payment.subscriptionId,
          pendingCompanyId: payment.pendingCompanyId,
        })
        if (crossing) {
          return {
            error: NextResponse.json({
              error:
                'A card payment of the same plan was already taken in this window (order ' +
                crossing.orderRef +
                '); settle this deposit manually',
              code: 'GATEWAY_PAYMENT_EXISTS',
              orderRef: crossing.orderRef,
            }, { status: 409 }),
          }
        }

        // Case 1: Pending company payment - create the company
        if (payment.pendingCompanyId) {
          if (isLegacyOrInvalidYearlyDeposit(payment)) {
            return {
              error: NextResponse.json({
                code: 'LEGACY_DEPOSIT',
                error: 'Settle this deposit manually',
              }, { status: 409 }),
            }
          }

          const pending = await tx.query.pendingCompanies.findFirst({
            where: eq(pendingCompanies.id, payment.pendingCompanyId),
          })

          if (!pending || (pending.status !== 'pending_approval' && pending.status !== 'pending_payment')) {
            return {
              error: NextResponse.json({
                error: 'Pending company is not in a valid state for activation', code: 'PENDING_COMPANY_INVALID',
              }, { status: 400 }),
            }
          }

          try {
            // Runs in the transaction of the approval: the company is created only when the
            // deposit is approved, and the pending company is already locked here, so the
            // activation never waits for a row this transaction holds.
            await activateCompanyFromPending(pending, payment.amount, 12, tx)
          } catch (err) {
            if (err instanceof ActivationError) {
              return { error: NextResponse.json({ error: err.message, code: err.code }, { status: 400 }) }
            }
            throw err
          }
        }
        // Case 2: Existing subscription payment - extend the subscription
        else if (payment.subscriptionId) {
          if (isLegacyOrInvalidYearlyDeposit(payment)) {
            return {
              error: NextResponse.json({
                code: 'LEGACY_DEPOSIT',
                error: 'Settle this deposit manually',
              }, { status: 409 }),
            }
          }

          const subscription = await tx.query.subscriptions.findFirst({
            where: eq(subscriptions.id, payment.subscriptionId),
          })

          if (subscription) {
            const currentPlan = await getCurrentPlan(tx)
            const now = new Date()
            const currentEnd = subscription.currentPeriodEnd ? new Date(subscription.currentPeriodEnd) : now
            const newEnd = new Date(Math.max(currentEnd.getTime(), now.getTime()))
            newEnd.setMonth(newEnd.getMonth() + payment.periodMonths)

            await tx.update(subscriptions)
              .set({
                status: 'active',
                planId: currentPlan.id,
                billingCycle: 'yearly',
                subscribedPriceYearly: payment.amount,
                priceLockedAt: now,
                // The deposit was paid for, so the subscription is paid for.
                isPaid: true,
                currentPeriodStart: subscription.currentPeriodStart || now,
                currentPeriodEnd: newEnd,
                lastPaymentAt: now,
                updatedAt: new Date(),
              })
              .where(eq(subscriptions.id, payment.subscriptionId))

            // Unlock tenant if locked and move it to the paid plan
            if (subscription.tenantId) {
              await tx.update(tenants)
                .set({
                  status: 'active',
                  plan: 'standard',
                  lockedAt: null,
                  lockedReason: null,
                  deletionScheduledAt: null,
                  planExpiresAt: newEnd,
                  updatedAt: now,
                })
                .where(eq(tenants.id, subscription.tenantId))
            }

            renewedSubscriptionId = subscription.id
          }
        }
        // Case 3: Wallet top-up - credit the wallet and record it in the ledger
        else if (payment.isWalletDeposit) {
          if (payment.currency !== PLATFORM_BILLING_CURRENCY) {
            return {
              error: NextResponse.json({
                code: 'WALLET_CURRENCY_MISMATCH',
                error: `Wallet deposits are credited in ${PLATFORM_BILLING_CURRENCY}; this deposit is in ${payment.currency}`,
              }, { status: 400 }),
            }
          }
          if (!(Number(payment.amount) > 0)) {
            return { error: NextResponse.json({ error: 'Wallet deposit amount must be greater than zero', code: 'INVALID_WALLET_AMOUNT' }, { status: 400 }) }
          }
          const [credited] = await tx.update(accounts)
            .set({ walletBalance: sql`${accounts.walletBalance} + ${payment.amount}::numeric`, updatedAt: new Date() })
            .where(eq(accounts.id, payment.accountId))
            .returning({ walletBalance: accounts.walletBalance })
          if (!credited) {
            return { error: NextResponse.json({ error: 'Account not found', code: 'ACCOUNT_NOT_FOUND' }, { status: 404 }) }
          }
          await tx.insert(creditTransactions).values({
            accountId: payment.accountId,
            type: 'credit',
            amount: payment.amount,
            currency: PLATFORM_BILLING_CURRENCY,
            description: 'Wallet top-up by bank deposit',
            balanceAfter: credited.walletBalance,
            paymentDepositId: payment.id,
          })
          walletCredited = true
        }
        // Case 4: no longer linked to anything (its company was deleted): approving it would
        // record money with no effect, so it is left for manual settlement
        else {
          return {
            error: NextResponse.json({
              error: 'This deposit is no longer linked to a subscription or a pending company; settle it manually',
              code: 'DEPOSIT_DETACHED',
            }, { status: 409 }),
          }
        }
      }

      // Now mark payment as approved/rejected (after activation succeeded); conditional on still pending
      const updated = await tx.update(paymentDeposits)
        .set({
          status,
          reviewNotes: reviewNotes ? `[Admin Review] ${reviewNotes}` : '[Admin Review]',
          reviewedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(and(eq(paymentDeposits.id, id), eq(paymentDeposits.status, 'pending')))
        .returning({ id: paymentDeposits.id })

      if (updated.length === 0) {
        // Roll back everything done in this transaction
        throw new PaymentAlreadyProcessedError()
      }

      return { payment, renewedSubscriptionId, walletCredited }
    })

    if ('error' in outcome) return outcome.error
    const { payment, renewedSubscriptionId, walletCredited } = outcome

    if (walletCredited && payment.accountId) {
      broadcastAccountChange(payment.accountId, 'account-wallet', 'updated', payment.accountId)
    }

    // Broadcast subscription renewal (after commit)
    if (renewedSubscriptionId && payment.accountId) {
      broadcastAccountChange(payment.accountId, 'account-subscription', 'updated', renewedSubscriptionId)
    }

    // Handle rejection for pending company
    if (status === 'rejected' && payment.pendingCompanyId) {
      const pending = await db.query.pendingCompanies.findFirst({
        where: eq(pendingCompanies.id, payment.pendingCompanyId),
      })

      await db.update(pendingCompanies)
        .set({
          status: 'rejected',
          rejectionReason: reviewNotes || 'Payment rejected by admin',
          updatedAt: new Date(),
        })
        .where(eq(pendingCompanies.id, payment.pendingCompanyId))

      // Send rejection notification
      if (pending) {
        await notifyPendingCompanyRejected(
          pending.accountId,
          pending.name,
          reviewNotes || 'Payment rejected by admin',
        )
      }
    }

    // Audit log
    const auditAction = status === 'approved' ? adminAudit.approve : adminAudit.reject
    await auditAction(session.superAdminId, 'payment', id, {
      amount: payment.amount,
      reviewNotes,
      subscriptionId: payment.subscriptionId,
      pendingCompanyId: payment.pendingCompanyId,
    })

    return NextResponse.json({ success: true })
  } catch (error) {
    if (error instanceof PaymentAlreadyProcessedError) {
      return NextResponse.json({ error: 'Payment already processed', code: 'PAYMENT_ALREADY_PROCESSED' }, { status: 409 })
    }
    logError('api/sys-control/payments/[id]', error)
    return NextResponse.json({ error: 'Failed to update payment', code: 'PAYMENT_UPDATE_FAILED' }, { status: 500 })
  }
}
