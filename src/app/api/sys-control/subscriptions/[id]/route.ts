import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { subscriptions, tenants, lockoutEvents } from '@/lib/db/schema'
import { eq, sql } from 'drizzle-orm'
import { adminAudit, withRateLimit, adminRateLimitKey, STRICT_LIMIT, validateAdminSession } from '@/lib/admin'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { sysUpdateSubscriptionSchema } from '@/lib/validation/schemas/sys-control'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { planExpiresAtFor } from '@/lib/billing/plan-expiry'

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
    const rateLimited = await withRateLimit(adminRateLimitKey(session.superAdminId), '/api/sys-control/subscriptions', STRICT_LIMIT)
    if (rateLimited) return rateLimited

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data
    const parsed = await validateBody(request, sysUpdateSubscriptionSchema)
    if (!parsed.success) return parsed.response
    const { extendMonths, adjustMonths, setEndDate, reason, status, lock, unlock, lockReason } = parsed.data

    // Get the subscription
    const subscription = await db.query.subscriptions.findFirst({
      where: eq(subscriptions.id, id),
      with: { tenant: true },
    })

    if (!subscription) {
      return NextResponse.json({ error: 'Subscription not found', code: 'SUBSCRIPTION_NOT_FOUND' }, { status: 404 })
    }

    const updateData: Record<string, unknown> = {
      updatedAt: new Date(),
    }

    const tenant = Array.isArray(subscription.tenant) ? subscription.tenant[0] : subscription.tenant
    const auditDetails: Record<string, unknown> = {
      tenantId: subscription.tenantId,
      tenantName: tenant?.name,
    }

    // Use a transaction for lock/unlock to ensure atomicity
    // and set tenant context for RLS on lockout_events table
    if (unlock) {
      updateData.status = 'active'
      updateData.currentPeriodStart = new Date()
      const newEnd = new Date()
      newEnd.setMonth(newEnd.getMonth() + 1)
      updateData.currentPeriodEnd = newEnd
      auditDetails.action = 'unlock'
      auditDetails.statusChange = { from: subscription.status, to: 'active' }

      await db.transaction(async (tx) => {
        // The lock order of the billing paths is
        //   accounts -> subscriptions -> tenants -> pending_companies ->
        //   gateway_transactions -> payment_deposits
        // The subscription row comes first, then the tenant (the same order as
        // the cron and the confirmation of a payment).
        await tx.select({ id: subscriptions.id }).from(subscriptions).where(eq(subscriptions.id, id)).for('update')
        // Set tenant context for RLS on lockout_events
        await tx.execute(sql`SELECT set_config('app.tenant_id', ${subscription.tenantId}, true)`)
        // K2: the branch scope of the transaction, next to the tenant scope.
        await tx.execute(sql`SELECT set_config('app.branch_ids', '*', true)`)

        // Clear lockout fields on tenant
        await tx.update(tenants)
          .set({
            status: 'active',
            lockedAt: null,
            lockedReason: null,
            deletionScheduledAt: null,
            // The reactivated plan runs to the new period end; a stale expiry would keep
            // the company login refusing an unlocked company.
            planExpiresAt: newEnd,
          })
          .where(eq(tenants.id, subscription.tenantId))

        // Log the unlock event
        await tx.insert(lockoutEvents).values({
          tenantId: subscription.tenantId,
          eventType: 'unlocked',
          details: { unlockedBy: 'admin', adminId: session.superAdminId },
          notificationSent: false,
        })

        // Update subscription status within the same transaction
        await tx.update(subscriptions)
          .set(updateData)
          .where(eq(subscriptions.id, id))
      })
    } else if (lock || status === 'locked' || status === 'cancelled') {
      // Setting the status to locked or cancelled locks the company too: a subscription
      // marked locked/cancelled on an active tenant matches no cron step and would stay open.
      const newStatus = status === 'cancelled' ? 'cancelled' : 'locked'
      const effectiveLockReason = lockReason || (newStatus === 'cancelled' ? 'subscription_cancelled' : 'admin_action')
      updateData.status = newStatus
      auditDetails.action = 'lock'
      auditDetails.lockReason = effectiveLockReason
      auditDetails.statusChange = { from: subscription.status, to: newStatus }

      await db.transaction(async (tx) => {
        // Lock order: subscription row first, then tenant (same as extend and the cron)
        await tx.select({ id: subscriptions.id }).from(subscriptions).where(eq(subscriptions.id, id)).for('update')
        // Set tenant context for RLS on lockout_events
        await tx.execute(sql`SELECT set_config('app.tenant_id', ${subscription.tenantId}, true)`)
        // K2: the branch scope of the transaction, next to the tenant scope.
        await tx.execute(sql`SELECT set_config('app.branch_ids', '*', true)`)

        await tx.update(tenants)
          .set({
            status: 'locked',
            lockedAt: new Date(),
            lockedReason: effectiveLockReason,
            deletionScheduledAt: null,
          })
          .where(eq(tenants.id, subscription.tenantId))

        await tx.insert(lockoutEvents).values({
          tenantId: subscription.tenantId,
          eventType: 'locked',
          details: { lockedBy: 'admin', adminId: session.superAdminId, reason: effectiveLockReason },
          notificationSent: false,
        })

        // Update subscription status within the same transaction
        await tx.update(subscriptions)
          .set(updateData)
          .where(eq(subscriptions.id, id))
      })
    } else {
      // Non-lock/unlock operations (extend, status change)

      // Extend subscription period (legacy: extendMonths)
      const monthsToAdjust = adjustMonths ?? (extendMonths && extendMonths > 0 ? extendMonths : null)

      let clearTenantLock = false
      let statusOnlyPlanExpiry: Date | null | undefined

      if (setEndDate) {
        // Set exact end date
        const newEnd = new Date(setEndDate)
        const now = new Date()

        if (newEnd.getTime() < now.getTime()) {
          return NextResponse.json({ error: 'End date cannot be in the past', code: 'END_DATE_IN_PAST' }, { status: 400 })
        }

        updateData.currentPeriodEnd = newEnd
        auditDetails.setEndDate = newEnd.toISOString()
        auditDetails.previousEndDate = subscription.currentPeriodEnd
        if (reason) auditDetails.reason = reason

        // If in trial, also update trial end
        if (subscription.status === 'trial') {
          updateData.trialEndsAt = newEnd
        }

        // Reactivate if inactive
        if (['past_due', 'cancelled', 'locked'].includes(subscription.status)) {
          updateData.status = 'active'
          updateData.currentPeriodStart = now
          auditDetails.reactivated = true

          clearTenantLock = ['locked', 'cancelled'].includes(subscription.status)
        }
      } else if (monthsToAdjust !== null && monthsToAdjust !== undefined && monthsToAdjust !== 0) {
        const now = new Date()
        const currentEnd = subscription.currentPeriodEnd
          ? new Date(subscription.currentPeriodEnd)
          : now

        const newEnd = new Date(Math.max(currentEnd.getTime(), now.getTime()))
        newEnd.setMonth(newEnd.getMonth() + monthsToAdjust)

        // Validate the new end date is not in the past
        if (newEnd.getTime() < now.getTime()) {
          return NextResponse.json({ error: 'Resulting end date would be in the past', code: 'RESULTING_END_DATE_IN_PAST' }, { status: 400 })
        }

        updateData.currentPeriodEnd = newEnd
        auditDetails.adjustMonths = monthsToAdjust
        auditDetails.previousEndDate = subscription.currentPeriodEnd
        auditDetails.newEndDate = newEnd.toISOString()
        if (reason) auditDetails.reason = reason

        // If in trial, also adjust trial end
        if (subscription.status === 'trial' && subscription.trialEndsAt) {
          const trialEnd = new Date(subscription.trialEndsAt)
          trialEnd.setMonth(trialEnd.getMonth() + monthsToAdjust)
          updateData.trialEndsAt = trialEnd
        }

        // If subscription was past_due, cancelled, or locked, reactivate it
        if (['past_due', 'cancelled', 'locked'].includes(subscription.status) && monthsToAdjust > 0) {
          updateData.status = 'active'
          updateData.currentPeriodStart = now
          auditDetails.reactivated = true

          // A locked or cancelled subscription locked the tenant too; reactivating clears it
          clearTenantLock = ['locked', 'cancelled'].includes(subscription.status)
        }
      }

      // Update status if provided
      if (status) {
        auditDetails.statusChange = { from: subscription.status, to: status }
        updateData.status = status
        // Status alone keeps the company in step: active/trial reopen a locked or cancelled
        // one, and the plan expiry follows the status (a trial carries none).
        if (['locked', 'cancelled'].includes(subscription.status)) clearTenantLock = true
        if (!updateData.currentPeriodEnd) {
          statusOnlyPlanExpiry = planExpiresAtFor(status, subscription.currentPeriodEnd)
        }
      }

      // One transaction: the subscription, the tenant's plan expiry and its lock move together.
      // The row is locked and re-checked first, so a renewal that landed after the read above
      // is never overwritten with an end computed from the old period.
      const stale = await db.transaction(async (tx) => {
        const [current] = await tx.select({
          status: subscriptions.status,
          currentPeriodEnd: subscriptions.currentPeriodEnd,
        }).from(subscriptions).where(eq(subscriptions.id, id)).for('update')
        if (
          !current ||
          current.status !== subscription.status ||
          (current.currentPeriodEnd?.getTime() ?? null) !== (subscription.currentPeriodEnd?.getTime() ?? null)
        ) {
          return true
        }

        await tx.update(subscriptions)
          .set(updateData)
          .where(eq(subscriptions.id, id))

        const tenantUpdate: Partial<typeof tenants.$inferInsert> = {}
        // A new period end moves the tenant's plan expiry with it (the company login checks it)
        if (updateData.currentPeriodEnd) {
          tenantUpdate.planExpiresAt = planExpiresAtFor(
            (updateData.status as string | undefined) ?? subscription.status,
            updateData.currentPeriodEnd as Date,
          )
        }
        if (statusOnlyPlanExpiry !== undefined) {
          tenantUpdate.planExpiresAt = statusOnlyPlanExpiry
        }
        if (clearTenantLock) {
          Object.assign(tenantUpdate, { status: 'active', lockedAt: null, lockedReason: null, deletionScheduledAt: null })
        }
        if (Object.keys(tenantUpdate).length > 0) {
          await tx.update(tenants).set(tenantUpdate).where(eq(tenants.id, subscription.tenantId))
        }
        return false
      })
      if (stale) {
        return NextResponse.json({ error: 'Subscription changed meanwhile; reload and try again', code: 'SUBSCRIPTION_CHANGED' }, { status: 409 })
      }
    }

    // Audit log
    if (unlock || lock || status === 'locked' || status === 'cancelled') {
      await adminAudit.update(session.superAdminId, 'subscription', id, auditDetails)
    } else if (adjustMonths || setEndDate || extendMonths) {
      await adminAudit.extend(session.superAdminId, 'subscription', id, auditDetails)
    } else if (status) {
      await adminAudit.update(session.superAdminId, 'subscription', id, auditDetails)
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    logError('api/sys-control/subscriptions/[id]', error)
    return NextResponse.json({ error: 'Failed to update subscription', code: 'SUBSCRIPTION_UPDATE_FAILED' }, { status: 500 })
  }
}
