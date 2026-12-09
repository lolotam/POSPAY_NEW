import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { tenants, subscriptions, lockoutEvents, accountNotifications } from '@/lib/db/schema'
import { eq, and, lt, isNull, isNotNull, sql, or, inArray } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import { SUBSCRIPTION_GRACE_DAYS } from '@/lib/billing/plan-expiry'
import { isValidCronAuthorization } from '@/lib/security/internal-secret'

// POST /api/cron/enforce-subscriptions
// Runs every 6 hours to enforce subscription limits and lockouts.
// A locked company is never deleted: it stays locked with its data kept until a super
// admin reactivates it or the owner pays (owner decision 2026-12-05).
export async function POST(request: NextRequest) {
  try {
    if (!isValidCronAuthorization(request.headers.get('authorization'))) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const now = new Date()
    const stats = {
      trialsExpired: 0,
      subscriptionsExpired: 0,
      storageLocked: 0,
      warningsSent: 0,
    }

    // 1. Expire trials: status='trial' AND trialEndsAt IS NOT NULL AND trialEndsAt < NOW()
    // Free companies have trialEndsAt=null and are never expired
    const expiredTrials = await db
      .select({
        id: subscriptions.id,
        tenantId: subscriptions.tenantId,
        billingAccountId: subscriptions.billingAccountId,
      })
      .from(subscriptions)
      .innerJoin(tenants, eq(tenants.id, subscriptions.tenantId))
      .where(and(
        eq(subscriptions.status, 'trial'),
        isNotNull(subscriptions.trialEndsAt),
        lt(subscriptions.trialEndsAt, now),
        eq(tenants.status, 'active'), // Only lock active tenants
      ))

    for (const trial of expiredTrials) {
      const locked = await db.transaction(async (tx) => {
        // The lock order of the billing paths is
        //   accounts -> subscriptions -> tenants -> pending_companies ->
        //   gateway_transactions -> payment_deposits
        // The subscription comes before the tenant, so the confirmation of a
        // payment (which locks the subscription and then the tenant) cannot
        // deadlock with this task.
        // Re-check under the row lock: a payment or an admin extension that landed after the
        // read above must not be overwritten with a lock.
        const [current] = await tx.select({ status: subscriptions.status, trialEndsAt: subscriptions.trialEndsAt })
          .from(subscriptions).where(eq(subscriptions.id, trial.id)).for('update')
        if (!current || current.status !== 'trial' || !current.trialEndsAt || current.trialEndsAt >= now) {
          return false
        }

        // Set tenant context for RLS on lockout_events
        await tx.execute(sql`SELECT set_config('app.tenant_id', ${trial.tenantId}, true)`)
        // K2: the branch scope of the transaction, next to the tenant scope.
        await tx.execute(sql`SELECT set_config('app.branch_ids', '*', true)`)

        await tx.update(tenants).set({
          status: 'locked',
          lockedAt: now,
          lockedReason: 'trial_expired',
          updatedAt: now,
        }).where(eq(tenants.id, trial.tenantId))

        await tx.update(subscriptions).set({
          status: 'locked',
          updatedAt: now,
        }).where(eq(subscriptions.id, trial.id))

        await tx.insert(lockoutEvents).values({
          tenantId: trial.tenantId,
          eventType: 'trial_expired',
          details: { trialEndedAt: now.toISOString() },
          notificationSent: true,
        })
        return true
      })
      if (!locked) continue

      await db.insert(accountNotifications).values({
        accountId: trial.billingAccountId,
        type: 'subscription',
        title: 'Free Trial Ended',
        message: 'Your free trial has ended and your company is locked. Your data is kept: upgrade to a paid plan to reactivate it.',
        link: `/account/subscription/${trial.tenantId}`,
      })

      stats.trialsExpired++
    }

    // 2. Expire paid subscriptions: currentPeriodEnd < NOW() - 3 days grace. Step 3 below moves
    // them to past_due when the period ends, so the lock must match past_due as well.
    // Same clock as the company login's grace check (plan-expiry), counted in exact days
    const threeDaysAgo = new Date(now.getTime() - SUBSCRIPTION_GRACE_DAYS * 24 * 60 * 60 * 1000)

    const expiredSubs = await db
      .select({
        id: subscriptions.id,
        tenantId: subscriptions.tenantId,
        billingAccountId: subscriptions.billingAccountId,
      })
      .from(subscriptions)
      .innerJoin(tenants, eq(tenants.id, subscriptions.tenantId))
      .where(and(
        inArray(subscriptions.status, ['active', 'past_due']),
        lt(subscriptions.currentPeriodEnd, threeDaysAgo),
        eq(tenants.status, 'active'),
      ))

    for (const sub of expiredSubs) {
      const locked = await db.transaction(async (tx) => {
        // Re-check under the row lock (see the trial step above)
        const [current] = await tx.select({ status: subscriptions.status, currentPeriodEnd: subscriptions.currentPeriodEnd })
          .from(subscriptions).where(eq(subscriptions.id, sub.id)).for('update')
        if (
          !current ||
          !['active', 'past_due'].includes(current.status) ||
          !current.currentPeriodEnd ||
          current.currentPeriodEnd >= threeDaysAgo
        ) {
          return false
        }

        // Set tenant context for RLS on lockout_events
        await tx.execute(sql`SELECT set_config('app.tenant_id', ${sub.tenantId}, true)`)
        // K2: the branch scope of the transaction, next to the tenant scope.
        await tx.execute(sql`SELECT set_config('app.branch_ids', '*', true)`)

        await tx.update(tenants).set({
          status: 'locked',
          lockedAt: now,
          lockedReason: 'subscription_expired',
          updatedAt: now,
        }).where(eq(tenants.id, sub.tenantId))

        await tx.update(subscriptions).set({
          status: 'locked',
          updatedAt: now,
        }).where(eq(subscriptions.id, sub.id))

        await tx.insert(lockoutEvents).values({
          tenantId: sub.tenantId,
          eventType: 'subscription_expired',
          details: { lockedAt: now.toISOString() },
          notificationSent: true,
        })
        return true
      })
      if (!locked) continue

      await db.insert(accountNotifications).values({
        accountId: sub.billingAccountId,
        type: 'subscription',
        title: 'Subscription Expired',
        message: 'Your subscription has expired after the grace period and your company is locked. Your data is kept: renew to restore access.',
        link: `/account/subscription/${sub.tenantId}`,
      })

      stats.subscriptionsExpired++
    }

    // 3. Set past_due for subscriptions just past their period end (within grace period)
    await db.update(subscriptions).set({
      status: 'past_due',
      updatedAt: now,
    }).where(and(
      eq(subscriptions.status, 'active'),
      lt(subscriptions.currentPeriodEnd, now),
    ))

    // 4. Send trial expiring warnings (2 days before expiry)
    // Only warn if trialEndsAt is set (free companies have null and never expire)
    const twoDaysFromNow = new Date(now)
    twoDaysFromNow.setDate(twoDaysFromNow.getDate() + 2)

    const expiringTrials = await db
      .select({
        tenantId: subscriptions.tenantId,
        billingAccountId: subscriptions.billingAccountId,
        trialEndsAt: subscriptions.trialEndsAt,
      })
      .from(subscriptions)
      .innerJoin(tenants, eq(tenants.id, subscriptions.tenantId))
      .where(and(
        eq(subscriptions.status, 'trial'),
        isNotNull(subscriptions.trialEndsAt),
        lt(subscriptions.trialEndsAt, twoDaysFromNow),
        eq(tenants.status, 'active'),
        or(
          isNull(tenants.lastWarningSentAt),
          lt(tenants.lastWarningSentAt, sql`NOW() - INTERVAL '1 day'`)
        ),
      ))

    for (const trial of expiringTrials) {
      await db.transaction(async (tx) => {
        // Set tenant context for RLS on lockout_events
        await tx.execute(sql`SELECT set_config('app.tenant_id', ${trial.tenantId}, true)`)
        // K2: the branch scope of the transaction, next to the tenant scope.
        await tx.execute(sql`SELECT set_config('app.branch_ids', '*', true)`)

        await tx.insert(lockoutEvents).values({
          tenantId: trial.tenantId,
          eventType: 'trial_expiring',
          details: { trialEndsAt: trial.trialEndsAt?.toISOString() },
          notificationSent: true,
        })
      })

      await db.insert(accountNotifications).values({
        accountId: trial.billingAccountId,
        type: 'subscription',
        title: 'Free Trial Ending Soon',
        message: 'Your free trial ends within 2 days. Upgrade to a paid plan to keep using your company without interruption.',
        link: `/account/subscription/${trial.tenantId}`,
      })

      await db.update(tenants).set({
        lastWarningSentAt: now,
      }).where(eq(tenants.id, trial.tenantId))

      stats.warningsSent++
    }

    return NextResponse.json({
      success: true,
      stats,
      executedAt: now.toISOString(),
    })
  } catch (error) {
    logError('api/cron/enforce-subscriptions', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
