import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { db, withoutTenant } from '@/lib/db'
import { accounts, accountSubscriptionCredits, accountTenants, pendingCompanies, subscriptions, tenants, tenantUsage, users } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { getCurrencyByCountry, isGccCountry } from '@/lib/utils/countries'
import { isReservedSlug } from '@/lib/utils/reserved-slugs'
import { isUsableCredit } from '@/lib/billing/deletion-credit'
import { hasUsableCredit } from '@/lib/billing/usable-credit'
import { getCurrentPlan } from '@/lib/billing/plan'
import { readCompanyEligibility } from '@/lib/billing/read-company-eligibility'
import { createCompanyHierarchy } from '@/lib/branches'
import { initializeSalonActivation } from '@/lib/commissions/activation'
import { broadcastAccountChange } from '@/lib/websocket/broadcast'
import type { createCompanySchema } from '@/lib/validation/schemas/account'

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

function companyResult<T, S extends number>(body: T, { status }: { status: S }) {
  return { body, status }
}

type CreateCompanyInput = z.output<typeof createCompanySchema>

async function createForAccount(reader: TenantDb, accountId: string, input: CreateCompanyInput, requireEligibility: boolean) {
  try {
    // Super admins cannot create companies
    const account = await reader.query.accounts.findFirst({
      where: eq(accounts.id, accountId),
    })
    if (!account) {
      return companyResult({ error: 'Account not found' }, { status: 404 })
    }
    if (account.isSuperAdmin) {
      return companyResult(
        { error: 'Super admins cannot create companies. Use a regular account.' },
        { status: 403 }
      )
    }

    const { name, slug, businessType, email, phone, address, country, dateFormat, timeFormat, aiEnabled } = input

    // Only the six GCC countries are accepted
    if (!isGccCountry(country)) {
      return companyResult(
        { error: 'This country is not supported', code: 'COUNTRY_NOT_SUPPORTED' },
        { status: 400 }
      )
    }

    // Check if slug is reserved
    if (isReservedSlug(slug)) {
      return companyResult({ error: 'This business code is reserved' }, { status: 400 })
    }

    // Check if slug is already taken
    const existingTenant = await reader.query.tenants.findFirst({
      where: eq(tenants.slug, slug),
    })
    if (existingTenant) {
      return companyResult({ error: 'Business code is already taken' }, { status: 400 })
    }

    // Check if slug is reserved by a pending company
    const existingPending = await reader.query.pendingCompanies.findFirst({
      where: and(
        eq(pendingCompanies.slug, slug),
        gt(pendingCompanies.expiresAt, new Date()),
        sql`${pendingCompanies.status} NOT IN ('approved', 'rejected', 'expired')`
      ),
    })
    if (existingPending) {
      return companyResult({ error: 'Business code is reserved by a pending company' }, { status: 400 })
    }

    let mobileFlow: 'trial' | 'credit' | 'paid' | null = null
    if (requireEligibility) {
      const answer = await readCompanyEligibility(accountId, reader)
      if (answer.status !== 200 || !answer.eligibility.canCreateCompany || !answer.eligibility.nextCompanyFlow) {
        return companyResult({ error: 'Company creation is not available', code: 'COMPANY_CREATION_DENIED' }, { status: 403 })
      }
      mobileFlow = answer.eligibility.nextCompanyFlow
    }

    // Check if user has existing companies
    const existingMemberships = await reader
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
      ? await hasUsableCredit(accountId, new Date(), reader)
      : false
    if (mobileFlow ? mobileFlow === 'paid' : hasExistingCompanies || (account.trialUsedAt && !accountHasUsableCredit)) {
      // Create pending company
      const expiresAt = new Date()
      expiresAt.setDate(expiresAt.getDate() + 7)

      const [pending] = await reader.insert(pendingCompanies).values({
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

      return companyResult({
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

    const result = await reader.transaction(async (tx) => {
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
            eq(accountTenants.isActive, true),
            requireEligibility ? eq(accountTenants.isOwner, true) : undefined,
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

    return companyResult({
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
      return companyResult({ error: 'You already have a company. Additional companies require a paid plan.' }, { status: 400 })
    }
    if (message === 'TRIAL_ALREADY_USED') {
      return companyResult({ error: 'This account has already used its free trial. Choose a paid plan to create a company.', code: 'TRIAL_ALREADY_USED' }, { status: 403 })
    }
    if (message === 'SLUG_TAKEN') {
      return companyResult({ error: 'Business code is already taken' }, { status: 400 })
    }
    throw error
  }
}

export async function createCompanyForAccount(
  accountId: string,
  input: CreateCompanyInput,
  authorizeMobile?: (tx: TenantDb) => Promise<boolean>,
) {
  const result = authorizeMobile
    ? await withoutTenant(async (tx) => {
      if (!(await authorizeMobile(tx))) return companyResult({ error: 'Unauthorized' }, { status: 401 })
      return createForAccount(tx, accountId, input, true)
    })
    : await createForAccount(db, accountId, input, false)

  if (result.status === 201 && !result.body.isPending) {
    broadcastAccountChange(accountId, 'account-site', 'created', result.body.id)
  }
  return result
}
