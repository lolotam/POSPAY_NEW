import { NextRequest, NextResponse } from 'next/server'
import { accountAuth as auth } from '@/lib/auth/account-auth'
import { db } from '@/lib/db'
import {
  accounts, tenants, accountTenants, subscriptions, pricingTiers, users, tenantUsage, accountSubscriptionCredits,
  pendingCompanies,
} from '@/lib/db/schema'
import { eq, and, sql, gt, isNull, desc } from 'drizzle-orm'
import { Pool } from 'pg'
import bcrypt from 'bcryptjs'
import { getCountryByCode, getCurrencyByCountry } from '@/lib/utils/countries'
import { logError } from '@/lib/ai/error-logger'
import { broadcastAccountChange } from '@/lib/websocket/broadcast'
import { detachBillingHistory } from '@/lib/billing/detach-billing-history'
import { deleteTenantFiles } from '@/lib/files/storage'
import { validateBody } from '@/lib/validation/helpers'
import { createCompanySchema, deleteCompanySchema } from '@/lib/validation/schemas/account'
import { RESERVED_SLUGS } from '@/lib/utils/reserved-slugs'
import { computeDeletionCredit, isUsableCredit } from '@/lib/billing/deletion-credit'
import { isFreeSubscription } from '@/lib/billing/pricing'
import { tierNameToPlan } from '@/lib/billing/activate-company'
import { hasUsableCredit } from '@/lib/billing/usable-credit'
import { getCurrentPlan } from '@/lib/billing/plan'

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
      connectionString: adminUrl,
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
          tenant: tenants,
          subscription: subscriptions,
          tier: pricingTiers,
          usage: tenantUsage,
        })
        .from(accountTenants)
        .innerJoin(tenants, eq(accountTenants.tenantId, tenants.id))
        .leftJoin(subscriptions, eq(subscriptions.tenantId, tenants.id))
        .leftJoin(pricingTiers, eq(pricingTiers.id, subscriptions.tierId))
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
          maxDatabaseBytes: null,
          maxFileStorageBytes: null,
        },
      }))

      return NextResponse.json(companies)
    }

    // Map memberships to company objects with storage data
    const companies = memberships.map((m) => {
      return {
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
        subscription: m.subscription ? {
          status: m.subscription.status,
          tierName: m.tier?.displayName || m.tier?.name || null,
          trialEndsAt: m.subscription.trialEndsAt,
          currentPeriodEnd: m.subscription.currentPeriodEnd,
        } : null,
        // Storage usage (in bytes)
        usage: m.usage ? {
          databaseBytes: m.usage.storageBytes || 0,
          fileStorageBytes: m.usage.fileStorageBytes || 0,
          updatedAt: m.usage.updatedAt,
        } : null,
        // Storage limits from pricing tier columns (in bytes)
        limits: {
          maxDatabaseBytes: m.tier?.maxDatabaseBytes || null,
          maxFileStorageBytes: m.tier?.maxFileStorageBytes || null,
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
    const { name, slug, businessType, email, phone, address, country, dateFormat, timeFormat, tierId, aiEnabled } = parsed.data

    // Validate country
    const countryData = getCountryByCode(country)
    if (!countryData) {
      return NextResponse.json({ error: 'Invalid country selected' }, { status: 400 })
    }

    // Check if slug is reserved
    if (RESERVED_SLUGS.has(slug)) {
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

    // Flow B: User already has companies, or has used its free trial, holds no usable
    // credit and chose a paid plan → require payment (create pending company). A usable
    // credit is always spent first (Flow A), whatever tier the form sent.
    const accountHasUsableCredit = !hasExistingCompanies && account.trialUsedAt
      ? await hasUsableCredit(accountId, new Date())
      : false
    if (hasExistingCompanies || (account.trialUsedAt && tierId && !accountHasUsableCredit)) {
      if (!tierId) {
        return NextResponse.json({ error: 'Pricing tier is required for additional companies' }, { status: 400 })
      }

      // Validate tier exists and is not trial/free
      const tier = await db.query.pricingTiers.findFirst({
        where: and(eq(pricingTiers.id, tierId), eq(pricingTiers.isActive, true)),
      })
      if (!tier) {
        return NextResponse.json({ error: 'Invalid pricing tier' }, { status: 400 })
      }
      if (tier.name === 'trial' || tier.name === 'free') {
        return NextResponse.json({ error: 'Cannot select trial or free tier for additional companies' }, { status: 400 })
      }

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
        tierId,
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

    // Pre-fetch trial tier outside transaction (read-only, immutable)
    const trialTier = await db.query.pricingTiers.findFirst({
      where: eq(pricingTiers.name, 'trial'),
    })
    if (!trialTier) {
      return NextResponse.json({ error: 'System configuration error: trial tier not found. Please contact support.' }, { status: 500 })
    }

    const result = await db.transaction(async (tx) => {
      // AC3: lock the account row first. FOR UPDATE on account_tenants locks nothing
      // when the account has no memberships yet, so parallel first-company requests
      // would both pass the check below; the accounts row always exists and serialises them.
      const [lockedAccount] = await tx
        .select({ id: accounts.id, trialUsedAt: accounts.trialUsedAt })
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
      let subscriptionTierId: string
      let subscriptionStatus: 'trial' | 'active'
      let subscriptionBillingCycle: string
      let periodEnd: Date
      let tenantPlan: 'trial' | 'basic' | 'standard' | 'premium'
      let trialEndsAt: Date | null = null
      let periodStart = now
      let consumesTrial = false

      if (unusedCredit) {
        subscriptionTierId = unusedCredit.tierId
        subscriptionBillingCycle = unusedCredit.billingCycle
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
          const creditTier = await tx.query.pricingTiers.findFirst({
            where: eq(pricingTiers.id, unusedCredit.tierId),
          })
          subscriptionStatus = 'active'
          // Tier names (starter, professional, ...) are not plan enum values: map them
          tenantPlan = tierNameToPlan(creditTier?.name)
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
        subscriptionBillingCycle = 'monthly'
        subscriptionTierId = trialTier.id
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

      // Create subscription
      const currentPlan = await getCurrentPlan(tx)
      await tx.insert(subscriptions).values({
        tenantId: tenant.id,
        billingAccountId: accountId,
        tierId: subscriptionTierId,
        planId: currentPlan.id,
        status: subscriptionStatus,
        trialEndsAt,
        currentPeriodStart: periodStart,
        currentPeriodEnd: periodEnd,
        billingCycle: subscriptionBillingCycle,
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
        passwordHash: account.passwordHash,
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

    // Clean up R2 storage BEFORE deleting DB records (need tenant slug for key prefix)
    try {
      const deletedCount = await deleteTenantFiles(tenant.slug, tenantId)
      if (deletedCount > 0) {
        console.log(`[DELETE company] Cleaned up ${deletedCount} R2 files for tenant ${tenant.slug}`)
      }
    } catch (r2Error) {
      console.error(`[DELETE company] R2 cleanup failed for tenant ${tenant.slug}:`, r2Error)
      // Continue with DB deletion even if R2 cleanup fails
    }

    // Use admin connection with FK constraint bypass for reliable deletion
    const adminClient = await getAdminPool().connect()
    try {
      await adminClient.query('BEGIN')

      // Bypass ALL FK constraint triggers (superuser only, transaction-scoped)
      await adminClient.query("SET LOCAL session_replication_role = 'replica'")

      // AC4: serialise concurrent deletes of the same company. The loser blocks here until the
      // winner commits, then finds no tenant row and gets a 404 instead of minting a second credit.
      const lockedTenant = await adminClient.query('SELECT id FROM tenants WHERE id = $1 FOR UPDATE', [tenantId])
      if (lockedTenant.rowCount === 0) {
        await adminClient.query('ROLLBACK')
        return NextResponse.json({ error: 'Company not found', code: 'COMPANY_NOT_FOUND' }, { status: 404 })
      }

      // AC4: read the subscription and write the credit in the same transaction as the deletes,
      // so a failed delete rolls the credit back and the credit is computed from the locked row.
      const subRes = await adminClient.query(
        `SELECT s.id, s.status, s.tier_id, s.billing_cycle,
                s.subscribed_price_monthly, s.subscribed_price_yearly,
                t.price_monthly AS tier_price_monthly, t.price_yearly AS tier_price_yearly,
                s.trial_ends_at AT TIME ZONE 'UTC' AS trial_ends_at,
                s.current_period_end AT TIME ZONE 'UTC' AS current_period_end
         FROM subscriptions s
         LEFT JOIN pricing_tiers t ON t.id = s.tier_id
         WHERE s.tenant_id = $1 FOR UPDATE OF s`,
        [tenantId]
      )
      const subscriptionRow = subRes.rows[0] as {
        id: string
        status: string
        tier_id: string | null
        billing_cycle: string | null
        subscribed_price_monthly: string | null
        subscribed_price_yearly: string | null
        tier_price_monthly: string | null
        tier_price_yearly: string | null
        trial_ends_at: Date | null
        current_period_end: Date | null
      } | undefined

      if (subscriptionRow) {
        const credit = computeDeletionCredit({
          status: subscriptionRow.status,
          tierId: subscriptionRow.tier_id,
          billingCycle: subscriptionRow.billing_cycle,
          trialEndsAt: subscriptionRow.trial_ends_at,
          currentPeriodEnd: subscriptionRow.current_period_end,
          isFree: isFreeSubscription(
            {
              status: subscriptionRow.status,
              subscribedPriceMonthly: subscriptionRow.subscribed_price_monthly,
              subscribedPriceYearly: subscriptionRow.subscribed_price_yearly,
            },
            subscriptionRow.tier_price_monthly === null && subscriptionRow.tier_price_yearly === null
              ? null
              : { priceMonthly: subscriptionRow.tier_price_monthly, priceYearly: subscriptionRow.tier_price_yearly },
            subscriptionRow.billing_cycle === 'yearly' ? 'yearly' : 'monthly',
          ),
        }, new Date())

        if (credit) {
          // originalEnd goes in as an ISO string: node-pg would serialise a Date in server-local
          // time, which a timestamp-without-tz column would store shifted off UTC.
          await adminClient.query(
            `INSERT INTO account_subscription_credits (account_id, tier_id, billing_cycle, type, remaining_days, original_end)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [accountId, credit.tierId, credit.billingCycle, credit.type, credit.remainingDays, credit.originalEnd.toISOString()]
          )
        }
      }

      // ── Step 1: Detach account-level money records from the subscription ──
      // The wallet ledger, deposits and card payments belong to the account and must outlive the
      // company: deleting them would leave the wallet balance out of step with its ledger.
      if (subscriptionRow) {
        await detachBillingHistory(adminClient, subscriptionRow.id)
      }

      // ── Step 2: Remove account-tenant memberships and subscriptions ──
      await adminClient.query('DELETE FROM account_tenants WHERE tenant_id = $1', [tenantId])
      await adminClient.query('DELETE FROM subscriptions WHERE tenant_id = $1', [tenantId])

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
        ORDER BY c.table_name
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

    broadcastAccountChange(accountId, 'account-site', 'deleted', tenantId)

    return NextResponse.json({ success: true })
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error)
    logError('api/account/companies DELETE', error)
    console.error('[DELETE /api/account/companies] Error:', errorMessage)
    if (error instanceof Error && error.stack) {
      console.error('[DELETE /api/account/companies] Stack:', error.stack)
    }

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
