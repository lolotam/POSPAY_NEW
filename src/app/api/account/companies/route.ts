import { deleteServiceAppointments, UnresolvedServiceDeposits } from '@/lib/appointments/booking/cleanup'
import { NextRequest, NextResponse } from 'next/server'
import { accountAuth as auth } from '@/lib/auth/account-auth'
import { db } from '@/lib/db'
import {
  accounts, tenants, accountTenants, subscriptions, users, tenantUsage, accountSubscriptionCredits,
  pendingCompanies,
} from '@/lib/db/schema'
import { eq, and, sql, gt, isNull, desc } from 'drizzle-orm'
import { Pool } from 'pg'
import { utcPostgresConfig } from '@/lib/db/utc-postgres.cjs'
import { deleteLeave } from '@/lib/leave/cleanup'
import { deleteAttendance } from '@/lib/attendance/cleanup'
import bcrypt from 'bcryptjs'
import { getCurrencyByCountry, isGccCountry } from '@/lib/utils/countries'
import { logError } from '@/lib/ai/error-logger'
import { broadcastAccountChange } from '@/lib/websocket/broadcast'
import { detachBillingHistory } from '@/lib/billing/detach-billing-history'
import { collectTenantFileKeys, deleteTenantFileKeys } from '@/lib/files/storage'
import { validateBody } from '@/lib/validation/helpers'
import { createCompanySchema, deleteCompanySchema } from '@/lib/validation/schemas/account'
import { isReservedSlug } from '@/lib/utils/reserved-slugs'
import { computeDeletionCredit, isUsableCredit } from '@/lib/billing/deletion-credit'
import { isFreeSubscription } from '@/lib/billing/pricing'
import { hasUsableCredit } from '@/lib/billing/usable-credit'
import { getCurrentPlan } from '@/lib/billing/plan'
import { createCompanyHierarchy } from '@/lib/branches'
import { initializeSalonActivation } from '@/lib/commissions/activation'
import type { TenantDb } from '@/lib/db/tenant-context'
import { setTenantContextOnClient } from '@/lib/db/tenant-context'
import {
  UNSETTLED_ONLINE_PAYMENT_SQL,
  countUnsettledOnlinePayments,
} from '@/lib/payments/gateways/tenant-online-payments'

// Length of the one free trial a new account's first company gets.
const FREE_TRIAL_MONTHS = 1

/** Adds calendar months, clamping to the last day of a shorter month (31 Jan + 1 = 28/29 Feb). */
function addCalendarMonths(from: Date, months: number): Date {
  const result = new Date(from)
  const day = result.getUTCDate()
  result.setUTCDate(1)
  result.setUTCMonth(result.getUTCMonth() + months)
  const lastDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate()
  result.setUTCDate(Math.min(day, lastDay))
  return result
}

// Admin pool for destructive operations (needs superuser for FK bypass)
let adminPool: Pool | null = null
function getAdminPool(): Pool {
  if (!adminPool) {
    const adminUrl = process.env.DATABASE_URL_ADMIN || process.env.DATABASE_PRIVILEGED_URL || process.env.DATABASE_URL
    if (!adminUrl) throw new Error('DATABASE_URL_ADMIN not configured')
    adminPool = new Pool({
      ...utcPostgresConfig(adminUrl),
      max: 2,
      idleTimeoutMillis: 10000, // Close idle connections faster (10s)
      connectionTimeoutMillis: 10000,
    })
    // Auto-close pool when all clients are released and idle timeout expires
    adminPool.on('error', (err) => {
      console.error('[AdminPool] Unexpected error:', err.message)
    })
  }
  return adminPool
}

// GET /api/account/companies - List user's companies with usage data
export async function GET() {
  try {
    const session = await auth()
    if (!session?.user?.accountId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Get all tenant memberships for this account with usage data
    // Using a try-catch to handle potential missing tables gracefully
    let memberships
    try {
      memberships = await db
        .select({
          membership: accountTenants,
          tenant: {
            id: tenants.id,
            name: tenants.name,
            slug: tenants.slug,
            businessType: tenants.businessType,
            logoUrl: tenants.logoUrl,
            status: tenants.status,
            planExpiresAt: tenants.planExpiresAt,
            phone: tenants.phone,
            address: tenants.address,
            email: tenants.email,
            currency: tenants.currency,
            createdAt: tenants.createdAt,
            setupCompletedAt: tenants.setupCompletedAt,
            fileStorageCapOverrideBytes: tenants.fileStorageCapOverrideBytes,
          },
          subscription: subscriptions,
          usage: tenantUsage,
        })
        .from(accountTenants)
        .innerJoin(tenants, eq(accountTenants.tenantId, tenants.id))
        .leftJoin(subscriptions, eq(subscriptions.tenantId, tenants.id))
        .leftJoin(tenantUsage, eq(tenantUsage.tenantId, tenants.id))
        .where(
          and(
            eq(accountTenants.accountId, session.user.accountId),
            eq(accountTenants.isActive, true)
          )
        )
    } catch (dbError) {
      // If tables don't exist, try a simpler query without usage/subscription data
      logError('api/account/companies', dbError)
      const simpleMemberships = await db
        .select({
          membership: accountTenants,
          tenant: tenants,
        })
        .from(accountTenants)
        .innerJoin(tenants, eq(accountTenants.tenantId, tenants.id))
        .where(
          and(
            eq(accountTenants.accountId, session.user.accountId),
            eq(accountTenants.isActive, true)
          )
        )

      // Return simplified data
      const companies = simpleMemberships.map((m) => ({
        id: m.tenant.id,
        name: m.tenant.name,
        slug: m.tenant.slug,
        businessType: m.tenant.businessType,
        logoUrl: m.tenant.logoUrl,
        status: m.tenant.status,
        phone: m.tenant.phone,
        address: m.tenant.address,
        email: m.tenant.email,
        currency: m.tenant.currency,
        role: m.membership.role,
        isOwner: m.membership.isOwner,
        createdAt: m.tenant.createdAt,
        setupCompletedAt: m.tenant.setupCompletedAt,
        subscription: null,
        usage: null,
        limits: {
          maxFileStorageBytes: null,
        },
      }))

      return NextResponse.json(companies)
    }

    // The file storage cap: the tenant override if set, otherwise the standard plan's default
    const planFileStorageCapBytes = (await getCurrentPlan()).fileStorageCapBytes

    // Map memberships to company objects with storage data
    const companies = memberships.map((m) => {
      const fileStorageCapBytes = m.tenant.fileStorageCapOverrideBytes ?? planFileStorageCapBytes
      return {
        id: m.tenant.id,
        name: m.tenant.name,
        slug: m.tenant.slug,
        businessType: m.tenant.businessType,
        logoUrl: m.tenant.logoUrl,
        status: m.tenant.status,
        // The plan end the company login checks; the site list filters on it.
        planExpiresAt: m.tenant.planExpiresAt,
        phone: m.tenant.phone,
        address: m.tenant.address,
        email: m.tenant.email,
        currency: m.tenant.currency,
        role: m.membership.role,
        isOwner: m.membership.isOwner,
        createdAt: m.tenant.createdAt,
        setupCompletedAt: m.tenant.setupCompletedAt,
        subscription: m.subscription ? {
          status: m.subscription.status,
          trialEndsAt: m.subscription.trialEndsAt,
          currentPeriodEnd: m.subscription.currentPeriodEnd,
        } : null,
        // Storage usage (in bytes)
        usage: m.usage ? {
          databaseBytes: m.usage.storageBytes || 0,
          fileStorageBytes: m.usage.fileStorageBytes || 0,
          updatedAt: m.usage.updatedAt,
        } : null,
        // Storage limit: the tenant's file storage cap (in bytes)
        limits: {
          maxFileStorageBytes: fileStorageCapBytes,
        },
      }
    })

    return NextResponse.json(companies)
  } catch (error) {
    logError('api/account/companies', error)
    return NextResponse.json({ error: 'Failed to fetch companies' }, { status: 500 })
  }
}

// POST /api/account/companies - Create a new company
export async function POST(request: NextRequest) {
  try {
    const session = await auth()
    if (!session?.user?.accountId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const accountId = session.user.accountId!

    // Super admins cannot create companies
    const account = await db.query.accounts.findFirst({
      where: eq(accounts.id, accountId),
    })
    if (!account) {
      return NextResponse.json({ error: 'Account not found' }, { status: 404 })
    }
    if (account.isSuperAdmin) {
      return NextResponse.json(
        { error: 'Super admins cannot create companies. Use a regular account.' },
        { status: 403 }
      )
    }

    const parsed = await validateBody(request, createCompanySchema)
    if (!parsed.success) return parsed.response
    const { name, slug, businessType, email, phone, address, country, dateFormat, timeFormat, aiEnabled } = parsed.data

    // Only the six GCC countries are accepted
    if (!isGccCountry(country)) {
      return NextResponse.json(
        { error: 'This country is not supported', code: 'COUNTRY_NOT_SUPPORTED' },
        { status: 400 }
      )
    }

    // Check if slug is reserved
    if (isReservedSlug(slug)) {
      return NextResponse.json({ error: 'This business code is reserved' }, { status: 400 })
    }

    // Check if slug is already taken
    const existingTenant = await db.query.tenants.findFirst({
      where: eq(tenants.slug, slug),
    })
    if (existingTenant) {
      return NextResponse.json({ error: 'Business code is already taken' }, { status: 400 })
    }

    // Check if slug is reserved by a pending company
    const existingPending = await db.query.pendingCompanies.findFirst({
      where: and(
        eq(pendingCompanies.slug, slug),
        gt(pendingCompanies.expiresAt, new Date()),
        sql`${pendingCompanies.status} NOT IN ('approved', 'rejected', 'expired')`
      ),
    })
    if (existingPending) {
      return NextResponse.json({ error: 'Business code is reserved by a pending company' }, { status: 400 })
    }

    // Check if user has existing companies
    const existingMemberships = await db
      .select({ id: accountTenants.id })
      .from(accountTenants)
      .where(
        and(
          eq(accountTenants.accountId, accountId),
          eq(accountTenants.isActive, true)
        )
      )
      .limit(1)

    const hasExistingCompanies = existingMemberships.length > 0

    // Flow B: User already has companies, or has used its free trial and holds no
    // usable credit → require payment (create pending company). A usable credit is always
    // spent first (Flow A).
    const accountHasUsableCredit = !hasExistingCompanies && account.trialUsedAt
      ? await hasUsableCredit(accountId, new Date())
      : false
    if (hasExistingCompanies || (account.trialUsedAt && !accountHasUsableCredit)) {
      // Create pending company
      const expiresAt = new Date()
      expiresAt.setDate(expiresAt.getDate() + 7)

      const [pending] = await db.insert(pendingCompanies).values({
        accountId,
        name: name.trim(),
        slug: slug.toLowerCase(),
        email: email?.trim() || account.email,
        phone: phone?.trim() || null,
        address: address?.trim() || null,
        businessType,
        country,
        dateFormat,
        timeFormat,
        billingCycle: 'yearly',
        status: 'pending_payment',
        expiresAt,
      }).returning()

      return NextResponse.json({
        id: pending.id,
        slug: pending.slug,
        isPending: true,
      }, { status: 201 })
    }

    // Flow A: First company → create immediately (one-month free trial, or apply credit)
    // All critical checks (membership re-check, credit locking, slug uniqueness)
    // are performed inside the transaction to prevent race conditions.
    // The country decides the currency: a Gulf country gets its own currency, every other
    // country gets the default one (owner decision 1.5). A currency named in the request is
    // validated by the schema but never overrides the derivation, so this path and the
    // pending-company activation path always agree.
    const currency = getCurrencyByCountry(country)
    const now = new Date()

    const result = await db.transaction(async (tx) => {
      // AC3: lock the account row first. FOR UPDATE on account_tenants locks nothing
      // when the account has no memberships yet, so parallel first-company requests
      // would both pass the check below; the accounts row always exists and serialises them.
      const [lockedAccount] = await tx
        .select({
          id: accounts.id,
          trialUsedAt: accounts.trialUsedAt,
          // The hash the users row below copies, read under this lock (S-02).
          passwordHash: accounts.passwordHash,
        })
        .from(accounts)
        .where(eq(accounts.id, accountId))
        .for('update')

      // Re-check membership inside transaction with FOR UPDATE to prevent
      // concurrent requests from both creating free first companies
      const membershipCheck = await tx
        .select({ id: accountTenants.id })
        .from(accountTenants)
        .where(
          and(
            eq(accountTenants.accountId, accountId),
            eq(accountTenants.isActive, true)
          )
        )
        .for('update')
        .limit(1)

      if (membershipCheck.length > 0) {
        throw new Error('ALREADY_HAS_COMPANY')
      }

      // Re-validate slug uniqueness inside transaction (TOCTOU protection)
      const existingSlug = await tx.query.tenants.findFirst({
        where: eq(tenants.slug, slug.toLowerCase()),
        columns: { id: true },
      })
      if (existingSlug) {
        throw new Error('SLUG_TAKEN')
      }

      // Lock and check for unused subscription credits (FOR UPDATE prevents double-spend)
      const unspentCredits = await tx
        .select()
        .from(accountSubscriptionCredits)
        .where(
          and(
            eq(accountSubscriptionCredits.accountId, accountId),
            isNull(accountSubscriptionCredits.usedAt)
          )
        )
        .orderBy(desc(accountSubscriptionCredits.createdAt))
        .for('update')

      // The newest credit that still carries time. One whose original end has passed carries
      // nothing, so with none left the request falls through to the one-trial check.
      const unusedCredit = unspentCredits.find((credit) => isUsableCredit(credit, now))

      // Determine subscription parameters based on credit or default free plan
      let subscriptionStatus: 'trial' | 'active'
      let subscriptionBillingCycle = 'yearly'
      let periodEnd: Date
      let tenantPlan: 'trial' | 'standard'
      let trialEndsAt: Date | null = null
      let periodStart = now
      let consumesTrial = false

      if (unusedCredit) {
        subscriptionBillingCycle = 'yearly'
        periodEnd = new Date()
        periodEnd.setDate(periodEnd.getDate() + unusedCredit.remainingDays)
        // The credit ends where the deleted plan ended: remainingDays is rounded up to whole
        // days, so rebuilding from it would add up to a day on every delete and recreate.
        if (unusedCredit.originalEnd) {
          periodEnd = new Date(unusedCredit.originalEnd)
        }
        if (unusedCredit.type === 'paid') {
          // The period keeps its full length (one billing cycle before its end), so a later plan
          // change prorates the days left against the whole cycle, not against those days alone.
          periodStart = new Date(periodEnd)
          if (subscriptionBillingCycle === 'yearly') periodStart.setFullYear(periodStart.getFullYear() - 1)
          else periodStart.setMonth(periodStart.getMonth() - 1)
          if (periodStart.getTime() > now.getTime()) periodStart = now
        }
        // A company built from a credit has had its free company already.
        consumesTrial = true

        if (unusedCredit.type === 'paid') {
          subscriptionStatus = 'active'
          tenantPlan = 'standard'
        } else {
          // Time left on a deleted company's free trial: the new company carries on the
          // same trial clock and locks when it runs out.
          subscriptionStatus = 'trial'
          tenantPlan = 'trial'
          trialEndsAt = periodEnd
        }
      } else {
        // One free trial per account (owner decision 2026-12-05): a month, then the
        // company locks until a super admin reactivates it or the owner pays.
        if (lockedAccount?.trialUsedAt) {
          throw new Error('TRIAL_ALREADY_USED')
        }
        consumesTrial = true
        periodEnd = addCalendarMonths(now, FREE_TRIAL_MONTHS)
        trialEndsAt = periodEnd
        subscriptionStatus = 'trial'
        tenantPlan = 'trial'
      }

      // Create tenant
      const [tenant] = await tx.insert(tenants).values({
        name: name.trim(),
        slug: slug.toLowerCase(),
        email: email?.trim() || account.email,
        phone: phone?.trim() || null,
        address: address?.trim() || null,
        businessType,
        country,
        currency,
        dateFormat,
        timeFormat,
        primaryOwnerId: accountId,
        plan: tenantPlan,
        // A trial's end lives on the subscription only: the session check blocks on
        // planExpiresAt, and an admin reactivation does not move it.
        planExpiresAt: subscriptionStatus === 'trial' ? null : periodEnd,
        status: 'active',
        aiEnabled: !!aiEnabled,
        aiConsentAcceptedAt: aiEnabled ? new Date() : null,
      }).returning()

      // Set tenant context for RLS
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
      // commission is provisioned inside the transaction that creates the
      // company, once the tenant and its default branch exist. A failure of
      // the initializer rolls the whole creation back: a company never exists
      // without the calendar of its pooled month.
      await initializeSalonActivation(tx as unknown as TenantDb, tenant.id)

      // Create subscription
      const currentPlan = await getCurrentPlan(tx)
      await tx.insert(subscriptions).values({
        tenantId: tenant.id,
        billingAccountId: accountId,
        planId: currentPlan.id,
        status: subscriptionStatus,
        trialEndsAt,
        currentPeriodStart: periodStart,
        currentPeriodEnd: periodEnd,
        billingCycle: subscriptionBillingCycle,
        // A paid credit carries a year that was paid for, so the price is snapshotted:
        // it is the amount the deleted company was paid for, never today's plan price.
        // A free trial carries none.
        subscribedPriceYearly: subscriptionStatus === 'active'
          ? (unusedCredit?.paidPriceYearly ?? null)
          : null,
        priceLockedAt: subscriptionStatus === 'active' ? now : null,
        // A company built from a paid credit was paid for, even when the credit does not
        // know the amount that was paid. A free trial was not.
        isPaid: subscriptionStatus === 'active',
      })

      if (consumesTrial && !lockedAccount?.trialUsedAt) {
        await tx.update(accounts).set({ trialUsedAt: now }).where(eq(accounts.id, accountId))
      }

      // Mark credit as used
      if (unusedCredit) {
        await tx.update(accountSubscriptionCredits)
          .set({ usedAt: now, usedTenantId: tenant.id })
          .where(eq(accountSubscriptionCredits.id, unusedCredit.id))
      }

      // Create account-tenant membership
      await tx.insert(accountTenants).values({
        accountId,
        tenantId: tenant.id,
        role: 'owner',
        isOwner: true,
        acceptedAt: now,
      })

      // Create user in tenant
      await tx.insert(users).values({
        tenantId: tenant.id,
        accountId,
        email: account.email,
        fullName: account.fullName,
        // The hash of the locked account row, so a password sync that committed
        // after the read above can never leave a stale copy on the new row.
        passwordHash: lockedAccount?.passwordHash ?? account.passwordHash,
        role: 'owner',
      })

      // Initialize tenant usage
      await tx.insert(tenantUsage).values({
        tenantId: tenant.id,
      }).onConflictDoNothing()

      return { tenant, unusedCredit }
    })

    broadcastAccountChange(accountId, 'account-site', 'created', result.tenant.id)

    return NextResponse.json({
      id: result.tenant.id,
      slug: result.tenant.slug,
      name: result.tenant.name,
      isPending: false,
      creditApplied: result.unusedCredit ? {
        type: result.unusedCredit.type,
        remainingDays: result.unusedCredit.remainingDays,
      } : null,
    }, { status: 201 })
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    if (message === 'ALREADY_HAS_COMPANY') {
      return NextResponse.json({ error: 'You already have a company. Additional companies require a paid plan.' }, { status: 400 })
    }
    if (message === 'TRIAL_ALREADY_USED') {
      return NextResponse.json({ error: 'This account has already used its free trial. Choose a paid plan to create a company.', code: 'TRIAL_ALREADY_USED' }, { status: 403 })
    }
    if (message === 'SLUG_TAKEN') {
      return NextResponse.json({ error: 'Business code is already taken' }, { status: 400 })
    }
    logError('api/account/companies', error)
    return NextResponse.json({ error: 'Failed to create company. Please try again.' }, { status: 500 })
  }
}

// DELETE /api/account/companies - Delete a company (owner only)
export async function DELETE(request: NextRequest) {
  try {
    const session = await auth()
    if (!session?.user?.accountId) {
      return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 })
    }

    const accountId = session.user.accountId!

    const parsed = await validateBody(request, deleteCompanySchema)
    if (!parsed.success) return parsed.response
    const { tenantId, password } = parsed.data

    // Verify password
    const account = await db.query.accounts.findFirst({
      where: eq(accounts.id, accountId),
    })
    if (!account) {
      return NextResponse.json({ error: 'Account not found', code: 'ACCOUNT_NOT_FOUND' }, { status: 404 })
    }

    const passwordValid = await bcrypt.compare(password, account.passwordHash)
    if (!passwordValid) {
      return NextResponse.json({ error: 'Incorrect password', code: 'INCORRECT_PASSWORD' }, { status: 403 })
    }

    // Verify the user is the owner of this tenant
    const membership = await db.query.accountTenants.findFirst({
      where: and(
        eq(accountTenants.accountId, accountId),
        eq(accountTenants.tenantId, tenantId),
        eq(accountTenants.isOwner, true),
        eq(accountTenants.isActive, true)
      ),
    })

    if (!membership) {
      return NextResponse.json({ error: 'Only the owner can delete a company', code: 'NOT_OWNER' }, { status: 403 })
    }

    // Verify the tenant exists
    const tenant = await db.query.tenants.findFirst({
      where: eq(tenants.id, tenantId),
    })
    if (!tenant) {
      return NextResponse.json({ error: 'Company not found', code: 'COMPANY_NOT_FOUND' }, { status: 404 })
    }

    // A company that took money on the page of a provider and that could not
    // apply it to a sale is not deleted: the money of the customer would
    // disappear with the company.
    const unsettled = await countUnsettledOnlinePayments(db, tenantId)
    if (unsettled > 0) {
      return NextResponse.json(
        {
          error:
            'This company has online payments that are not settled yet. Settle them before deleting the company.',
          code: 'UNSETTLED_ONLINE_PAYMENTS',
          count: unsettled,
        },
        { status: 409 },
      )
    }

    // ── The files of the company are listed while it still holds its business code ──
    // The business code of a company is the name of its folder in the bucket,
    // and the code is freed when the transaction below commits. The listing is
    // made before that commit: a company that takes the code in between writes
    // its files under keys this listing never returns, and those files are
    // never removed.
    let tenantFileKeys: string[] = []
    try {
      tenantFileKeys = await collectTenantFileKeys(tenant.slug, tenantId)
    } catch (listError) {
      // The files of the company could not be listed (the private bucket is
      // not configured, its token is refused, or the bucket did not answer).
      // The company is not deleted: its private files would be left with
      // nothing naming them, and the admin cleanup of the bucket never plans
      // a private key. The owner can try again once storage answers.
      logError('api/account/companies DELETE', listError, { tenantId })
      return NextResponse.json(
        { error: 'File storage is not available. Please try again later.' },
        { status: 503 },
      )
    }

    // Use admin connection with FK constraint bypass for reliable deletion
    const adminClient = await getAdminPool().connect()
    try {
      await adminClient.query('BEGIN')
      await adminClient.query("SET LOCAL TIME ZONE 'UTC'")

      // Bypass ALL FK constraint triggers (superuser only, transaction-scoped)
      await adminClient.query("SET LOCAL session_replication_role = 'replica'")

      // The lock order of the billing paths is
      //   accounts -> subscriptions -> tenants -> pending_companies ->
      //   gateway_transactions -> payment_deposits
      // The subscription comes before the tenant, so the detach of the money
      // records below (the card payments and the deposits) cannot cross the
      // confirmation of a payment or the approval of a deposit.
      //
      // AC4: read the subscription and write the credit in the same transaction as the deletes,
      // so a failed delete rolls the credit back and the credit is computed from the locked row.
      const subRes = await adminClient.query(
        `SELECT s.id, s.status, s.billing_cycle,
                s.subscribed_price_yearly,
                s.is_paid,
                s.trial_ends_at AT TIME ZONE 'UTC' AS trial_ends_at,
                s.current_period_end AT TIME ZONE 'UTC' AS current_period_end
         FROM subscriptions s
         WHERE s.tenant_id = $1 FOR UPDATE OF s`,
        [tenantId]
      )

      // AC4: serialise concurrent deletes of the same company. The loser blocks here until the
      // winner commits, then finds no tenant row and gets a 404 instead of minting a second credit.
      const lockedTenant = await adminClient.query('SELECT id FROM tenants WHERE id = $1 FOR UPDATE', [tenantId])
      if (lockedTenant.rowCount === 0) {
        await adminClient.query('ROLLBACK')
        return NextResponse.json({ error: 'Company not found', code: 'COMPANY_NOT_FOUND' }, { status: 404 })
      }

      // The rows of the gateway of the company are locked before they are
      // counted: a payment that is applied while the company is being
      // deleted waits for this lock, and the count below is made on rows
      // that cannot change under it.
      await adminClient.query(
        `SELECT id FROM gateway_transactions WHERE tenant_id = $1 AND owner_scope = 'tenant' FOR UPDATE`,
        [tenantId],
      )

      // The rows that wait for a person block the deletion: the money of the
      // customer would disappear with the company.
      const unsettledRes = await adminClient.query(
        `SELECT count(*)::int AS count FROM gateway_transactions WHERE tenant_id = $1 AND owner_scope = 'tenant' AND (${UNSETTLED_ONLINE_PAYMENT_SQL})`,
        [tenantId],
      )
      const unsettledCount = Number(unsettledRes.rows[0]?.count ?? 0)
      if (unsettledCount > 0) {
        await adminClient.query('ROLLBACK')
        return NextResponse.json(
          {
            error:
              'This company has online payments that are not settled yet. Settle them before deleting the company.',
            code: 'UNSETTLED_ONLINE_PAYMENTS',
            count: unsettledCount,
          },
          { status: 409 },
        )
      }
      const subscriptionRow = subRes.rows[0] as {
        id: string
        status: string
        billing_cycle: string | null
        subscribed_price_yearly: string | null
        is_paid: boolean
        trial_ends_at: Date | null
        current_period_end: Date | null
      } | undefined

      if (subscriptionRow) {
        const credit = computeDeletionCredit({
          status: subscriptionRow.status,
          trialEndsAt: subscriptionRow.trial_ends_at,
          currentPeriodEnd: subscriptionRow.current_period_end,
          // Free means nothing was paid for this subscription: the paid flag decides
          // it, not the status alone.
          isFree: isFreeSubscription({
            status: subscriptionRow.status,
            isPaid: subscriptionRow.is_paid,
          }),
        }, new Date())

        if (credit) {
          // originalEnd goes in as an ISO string: node-pg would serialise a Date in server-local
          // time, which a timestamp-without-tz column would store shifted off UTC.
          await adminClient.query(
            `INSERT INTO account_subscription_credits (account_id, billing_cycle, type, remaining_days, original_end, paid_price_yearly)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [
              accountId,
              'yearly',
              credit.type,
              credit.remainingDays,
              credit.originalEnd.toISOString(),
              // The amount that was paid for the deleted company: a company rebuilt from
              // this credit keeps that price, not the plan price of the day.
              credit.type === 'paid' ? subscriptionRow.subscribed_price_yearly : null,
            ]
          )
        }
      }

      // ── Step 1: Detach account-level money records from the subscription ──
      // The wallet ledger, deposits and card payments belong to the account and must outlive the
      // company: deleting them would leave the wallet balance out of step with its ledger.
      if (subscriptionRow) {
        await detachBillingHistory(adminClient, subscriptionRow.id)
      }

      // ── Step 2: The staff file of the company (station 4.13, T073) ──
      //
      // The rows of the staff file are removed here, before the generic sweep,
      // and the inbox records of their reminders are removed with them: the
      // sweep of the next step switches the triggers of the database off, so
      // the cleanup trigger of the station would never run.
      //
      // The context of the company is set inside the transaction that is
      // already open, and the guard of the individual removal is never called:
      // the erasure of a company is not the removal of a document.
      await setTenantContextOnClient(adminClient, tenantId)

      // Enforce attendance constraints only for this cleanup, then resume the legacy sweep.
      await adminClient.query("SET LOCAL session_replication_role = 'origin'")
      for (const table of [
        'customer_source_reviews', 'customer_order_operations', 'pos_offline_policy_receipts',
        'customer_tag_links', 'customer_tags', 'customer_policy_events',
      ]) {
        const found = await adminClient.query('SELECT to_regclass($1) AS name', ['public.' + table])
        if (found.rows[0]?.name) await adminClient.query(`DELETE FROM public."${table}" WHERE tenant_id = $1`, [tenantId])
      }
      await deleteServiceAppointments(adminClient, tenantId)
      await deleteLeave(adminClient, tenantId)
      await deleteAttendance(adminClient, tenantId)
      await adminClient.query("SET LOCAL session_replication_role = 'replica'")

      // ── Step 2b: Remove account-tenant memberships and subscriptions ──
      await adminClient.query('DELETE FROM account_tenants WHERE tenant_id = $1', [tenantId])
      await adminClient.query('DELETE FROM subscriptions WHERE tenant_id = $1', [tenantId])

      const staffRemindersRes = await adminClient.query(
        'SELECT notification_id FROM public.staff_document_reminders WHERE tenant_id = $1',
        [tenantId],
      )

      const staffNotificationIds = staffRemindersRes.rows
        .map((row) => row.notification_id as string)
        .filter((id) => typeof id === 'string')

      if (staffNotificationIds.length > 0) {
        await adminClient.query(
          "DELETE FROM public.account_notifications WHERE id = ANY($1::uuid[]) AND type = 'staff_document_expiry'",
          [staffNotificationIds],
        )
      }

      await adminClient.query('DELETE FROM public.staff_document_reminders WHERE tenant_id = $1', [tenantId])
      await adminClient.query('DELETE FROM public.staff_documents WHERE tenant_id = $1', [tenantId])

      // ── Step 3: Delete non-tenant child tables that FK-reference tenant parents ──
      const childFKRes = await adminClient.query(`
        SELECT DISTINCT kcu.table_name AS child_table, kcu.column_name AS child_column, ccu.table_name AS parent_table
        FROM information_schema.table_constraints tc
        JOIN information_schema.key_column_usage kcu ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
        JOIN information_schema.constraint_column_usage ccu ON tc.constraint_name = ccu.constraint_name AND tc.table_schema = ccu.table_schema
        WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema = 'public'
          AND kcu.table_name NOT IN (
            SELECT c2.table_name FROM information_schema.columns c2 WHERE c2.column_name = 'tenant_id' AND c2.table_schema = 'public'
          )
          AND ccu.table_name IN (
            SELECT c2.table_name FROM information_schema.columns c2 WHERE c2.column_name = 'tenant_id' AND c2.table_schema = 'public'
          )
          AND kcu.table_name NOT IN ('account_tenants', 'subscriptions')
      `)
      for (const child of childFKRes.rows) {
        await adminClient.query(
          `DELETE FROM "${child.child_table}" WHERE "${child.child_column}" IN (SELECT id FROM "${child.parent_table}" WHERE tenant_id = $1)`,
          [tenantId]
        )
      }

      // ── Step 4: Delete all tenant-scoped tables ──
      const tablesRes = await adminClient.query(`
        SELECT c.table_name FROM information_schema.columns c
        JOIN information_schema.tables t ON c.table_name = t.table_name AND c.table_schema = t.table_schema
        WHERE c.column_name = 'tenant_id' AND c.table_schema = 'public' AND t.table_type = 'BASE TABLE'
          AND c.table_name NOT IN ('tenants', 'account_tenants', 'subscriptions')
        ORDER BY CASE c.table_name
          WHEN 'salon_payroll_allocations' THEN 1
          WHEN 'advance_recovery_records' THEN 2
          WHEN 'payroll_runs' THEN 3
          WHEN 'employee_profiles' THEN 5
          WHEN 'users' THEN 6
          ELSE 4
        END, c.table_name
      `)
      for (const row of tablesRes.rows) {
        await adminClient.query(`DELETE FROM "${row.table_name}" WHERE tenant_id = $1`, [tenantId])
      }

      // ── Step 5: Delete tenant_usage (triggers may have recreated rows) ──
      await adminClient.query('DELETE FROM tenant_usage WHERE tenant_id = $1', [tenantId])

      // ── Step 6: Delete the tenant record itself ──
      await adminClient.query('DELETE FROM tenants WHERE id = $1', [tenantId])

      await adminClient.query('COMMIT')
    } catch (txError) {
      await adminClient.query('ROLLBACK')
      throw txError
    } finally {
      adminClient.release()
    }

    // Clean up R2 storage AFTER the company is gone from the database: the
    // files of a company that still exists are never removed, and a company
    // that was refused keeps its files.
    //
    // Exactly the keys of the listing above are removed: a key written under
    // the business code after the listing (by a company that took the code in
    // the meantime) is not one of them, and stays in the bucket.
    //
    // Station 4.13: the objects of the staff file of the company are part of
    // that listing: they live under the identifier of the company
    // ('private/staff-documents/{tenantId}/'), and the listing takes only the
    // objects of THIS company. The removal of the objects of the staff file
    // is therefore the one of the platform, and no second path of the station
    // removes them.
    try {
      const deletedCount = await deleteTenantFileKeys(tenantFileKeys)
      if (deletedCount > 0) {
        console.log(`[DELETE company] Cleaned up ${deletedCount} R2 files for tenant ${tenant.slug}`)
      }
    } catch (r2Error) {
      console.error(`[DELETE company] R2 cleanup failed for tenant ${tenant.slug}:`, r2Error)
      // The company is already gone: the files are cleaned up later.
    }

    broadcastAccountChange(accountId, 'account-site', 'deleted', tenantId)

    return NextResponse.json({ success: true })
  } catch (error) {
    if (error instanceof UnresolvedServiceDeposits) {
      return NextResponse.json({ code: error.message, error: 'Resolve outstanding service deposits before deleting the company.' },
        { status: 409 })
    }
    const errorMessage = error instanceof Error ? error.message : String(error)
    logError('api/account/companies DELETE', error)

    // Handle FK violations with a user-friendly message (no raw DB details)
    if (errorMessage.includes('foreign_key_violation') || errorMessage.includes('violates foreign key')) {
      return NextResponse.json({
        error: 'Failed to delete company: related data could not be removed. Please contact support.',
        code: 'FK_VIOLATION',
      }, { status: 500 })
    }

    return NextResponse.json({ error: 'Failed to delete company. Please try again.', code: 'INTERNAL_ERROR' }, { status: 500 })
  }
}
