import { db } from '@/lib/db'
import {
  tenants,
  subscriptions,
  accountTenants,
  users,
  tenantUsage,
  pendingCompanies,
  accounts,
  accountNotifications,
} from '@/lib/db/schema'
import { eq, sql } from 'drizzle-orm'
import { getCurrencyByCountry } from '@/lib/utils/countries'
import { getCurrentPlan, getCurrentPlanPrice, getNextPeriodDates, getPeriodDates } from '@/lib/billing/plan'
import { broadcastAccountChange } from '@/lib/websocket/broadcast'
import { createCompanyHierarchy } from '@/lib/branches'
import { initializeSalonActivation } from '@/lib/commissions/activation'
import type { TenantDb } from '@/lib/db/tenant-context'
import { businessTypeValues } from '@/lib/validation/schemas/common'
import { isReservedSlug } from '@/lib/utils/reserved-slugs'

export interface PendingCompanyData {
  id: string
  accountId: string
  name: string
  slug: string
  email: string | null
  phone: string | null
  address: string | null
  businessType: (typeof businessTypeValues)[number]
  country: string
  dateFormat: string
  timeFormat: string
  expiresAt?: Date | null
}

export interface ActivationResult {
  tenantId: string
  tenantSlug: string
  tenantName: string
}

export class ActivationError extends Error {
  public code: string
  constructor(message: string, code: string) {
    super(message)
    this.name = 'ActivationError'
    this.code = code
  }
}

/** The transaction the activation runs in. */
export type ActivationTx = Parameters<Parameters<typeof db.transaction>[0]>[0]

/**
 * Activate a pending company: create the tenant, subscription, user, etc.
 *
 * Uses FOR UPDATE lock on the pending company row to prevent double activation
 * from concurrent payment webhooks or admin approval racing each other.
 *
 * Throws ActivationError with a specific code on failure.
 *
 * The activation runs in its own transaction, unless the caller already holds one. The
 * payment pipeline holds one, so the payment and the company it pays for are committed
 * together: a payment is never a success without the company behind it.
 */
export async function activateCompanyFromPending(
  pending: PendingCompanyData,
  paidYearlyAmount?: string,
  /**
   * The months the payment buys. One year is the norm; a legacy monthly checkout that is
   * notified again buys the one month it paid for.
   */
  periodMonths: number = 12,
  existingTx?: ActivationTx,
): Promise<ActivationResult> {
  const now = new Date()
  const currency = getCurrencyByCountry(pending.country)

  const run = async (tx: ActivationTx): Promise<ActivationResult> => {
    // The business code of a company is the name of its folder in the bucket.
    // A code that is the name of a top-level folder of the bucket is refused
    // here, before any row is read: the company would list the folder of every
    // company when it deletes its own files.
    if (isReservedSlug(pending.slug)) {
      throw new ActivationError(
        `Business code "${pending.slug}" is reserved`,
        'SLUG_RESERVED',
      )
    }

    // The lock order of the billing paths is
    //   accounts -> subscriptions -> tenants -> pending_companies ->
    //   gateway_transactions -> payment_deposits
    // The account comes first, so the activation never holds the pending
    // company while it waits for a row another path holds.
    await tx
      .select({ id: accounts.id })
      .from(accounts)
      .where(eq(accounts.id, pending.accountId))
      .for('update')

    // 1. Lock the pending company row and re-check status (prevents double activation)
    // The tenant and the subscription that are created below are brand new
    // rows: nobody else can hold them, so they never break the order.
    const [lockedPending] = await tx
      .select()
      .from(pendingCompanies)
      .where(eq(pendingCompanies.id, pending.id))
      .for('update')

    if (!lockedPending) {
      throw new ActivationError('Pending company not found', 'NOT_FOUND')
    }

    // Only activate from valid pre-activation statuses
    if (lockedPending.status !== 'pending_payment' && lockedPending.status !== 'pending_approval') {
      throw new ActivationError(
        `Pending company already processed (status: ${lockedPending.status})`,
        'ALREADY_PROCESSED',
      )
    }

    // Check expiration
    if (lockedPending.expiresAt && lockedPending.expiresAt < now) {
      // Mark as expired inside transaction
      await tx.update(pendingCompanies)
        .set({ status: 'expired', updatedAt: now })
        .where(eq(pendingCompanies.id, pending.id))
      throw new ActivationError('Pending company has expired', 'EXPIRED')
    }

    // Re-validate slug availability (TOCTOU protection)
    const existingTenant = await tx.query.tenants.findFirst({
      where: eq(tenants.slug, pending.slug),
      columns: { id: true },
    })
    if (existingTenant) {
      throw new ActivationError(
        `Slug "${pending.slug}" is already taken by another company`,
        'SLUG_TAKEN',
      )
    }

    const currentPlan = await getCurrentPlan(tx)
    const yearlyAmount = paidYearlyAmount ?? (await getCurrentPlanPrice(tx)).amount

    const effectiveCycle = 'yearly' as const
    const { periodStart, periodEnd } = periodMonths === 12
      ? getNextPeriodDates(now)
      : getPeriodDates(now, periodMonths)

    // Create tenant with correct plan and planExpiresAt
    const [tenant] = await tx.insert(tenants).values({
      name: pending.name,
      slug: pending.slug,
      email: pending.email || '',
      phone: pending.phone,
      address: pending.address,
      businessType: pending.businessType,
      country: pending.country,
      currency,
      dateFormat: pending.dateFormat,
      timeFormat: pending.timeFormat,
      primaryOwnerId: pending.accountId,
      plan: 'standard',
      planExpiresAt: periodEnd,
      status: 'active',
    }).returning()

    // Set RLS context (required for users table insert)
    await tx.execute(sql`SELECT set_config('app.tenant_id', ${tenant.id}, true)`)
    // K2: the branch scope of the transaction, next to the tenant scope.
    await tx.execute(sql`SELECT set_config('app.branch_ids', '*', true)`)

    // Create default activity and branch (station 1.7, K5)
    await createCompanyHierarchy(tx, {
      tenantId: tenant.id,
      tenantName: tenant.name,
      businessType: tenant.businessType,
    })

    // Station 4.5 (section 2.4, item 4): the activation record of the salon
    // commission is provisioned in the same transaction as the company, in
    // the transaction of the caller when it owns one. A failure rolls the
    // company and the enclosing payment activation back together.
    await initializeSalonActivation(tx as unknown as TenantDb, tenant.id)

    // Create subscription with proper period dates + yearly plan snapshot
    await tx.insert(subscriptions).values({
      tenantId: tenant.id,
      billingAccountId: pending.accountId,
      planId: currentPlan.id,
      status: 'active',
      currentPeriodStart: periodStart,
      currentPeriodEnd: periodEnd,
      billingCycle: effectiveCycle,
      lastPaymentAt: now,
      subscribedPriceYearly: yearlyAmount,
      priceLockedAt: now,
      // The company is activated by a payment, so it was paid for.
      isPaid: true,
    })

    // Create account-tenant membership
    await tx.insert(accountTenants).values({
      accountId: pending.accountId,
      tenantId: tenant.id,
      role: 'owner',
      isOwner: true,
      acceptedAt: now,
    })

    // Get account details for user creation
    const account = await tx.query.accounts.findFirst({
      where: eq(accounts.id, pending.accountId),
    })

    if (account) {
      await tx.insert(users).values({
        tenantId: tenant.id,
        accountId: pending.accountId,
        email: account.email,
        fullName: account.fullName,
        passwordHash: account.passwordHash,
        role: 'owner',
      })
    }

    // Initialize tenant usage
    await tx.insert(tenantUsage).values({
      tenantId: tenant.id,
    }).onConflictDoNothing()

    // Mark pending company as approved
    await tx.update(pendingCompanies)
      .set({ status: 'approved', updatedAt: now })
      .where(eq(pendingCompanies.id, pending.id))

    // Send approval notification
    await tx.insert(accountNotifications).values({
      accountId: pending.accountId,
      type: 'subscription',
      title: 'Company Activated',
      message: `Your company "${pending.name}" has been activated on the Standard plan.`,
      link: `/account`,
      metadata: { tenantId: tenant.id },
    })

    return { tenantId: tenant.id, tenantSlug: tenant.slug, tenantName: tenant.name }
  }

  const result = existingTx ? await run(existingTx) : await db.transaction(run)

  // Broadcast outside transaction (fire-and-forget)
  broadcastAccountChange(pending.accountId, 'account-site', 'created', result.tenantId)
  broadcastAccountChange(pending.accountId, 'account-notification', 'created', result.tenantId)

  return result
}

/**
 * Send a rejection notification for a pending company.
 */
export async function notifyPendingCompanyRejected(
  accountId: string,
  companyName: string,
  reason: string,
) {
  await db.insert(accountNotifications).values({
    accountId,
    type: 'billing',
    title: 'Company Application Rejected',
    message: `Your company "${companyName}" was not approved. Reason: ${reason}`,
    link: `/account`,
    metadata: { reason },
  })

  broadcastAccountChange(accountId, 'account-notification', 'created', accountId)
  broadcastAccountChange(accountId, 'account-site', 'updated', accountId)
}
