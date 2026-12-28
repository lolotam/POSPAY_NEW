import { db } from '@/lib/db'
import type { TenantDb } from '@/lib/db/tenant-context'
import { accounts, accountTenants, subscriptionPlans, subscriptions, tenants } from '@/lib/db/schema'
import { and, asc, eq } from 'drizzle-orm'
import { STANDARD_PLAN_CODE } from '@/lib/billing/plan'
import { hasUsableCredit } from '@/lib/billing/usable-credit'
import {
  deriveCompanyEligibility,
  type CompanyEligibilityFacts,
  type EligibilityMembershipFact,
  type EligibilityPlanFact,
} from '@/lib/billing/company-eligibility'

/** The current `standard` plan row, read fresh; null when it is missing or unreadable. */
async function readPlanFact(reader: TenantDb): Promise<EligibilityPlanFact | null> {
  // `getCurrentPlan` is the canonical reader; this is the same single `standard`
  // row read directly so a missing row is a null fact (the module fails closed)
  // instead of an exception path.
  const [plan] = await reader
    .select({
      priceYearly: subscriptionPlans.priceYearly,
      currency: subscriptionPlans.currency,
      version: subscriptionPlans.version,
    })
    .from(subscriptionPlans)
    .where(eq(subscriptionPlans.code, STANDARD_PLAN_CODE))
    .limit(1)

  return plan ?? null
}

/** The active owned memberships of the account, LEFT JOINed to their subscriptions. */
async function readOwnedMembershipFacts(accountId: string, reader: TenantDb): Promise<EligibilityMembershipFact[]> {
  // Ownership is the membership flag, never the role and never an invitation
  // (D-04). Both join predicates carry the tenant on both sides — the inner join
  // binds every returned row to its own tenant and the LEFT JOIN binds each
  // subscription to that tenant — so the WHERE stays account-scoped (account +
  // owner + active) with no loss of SQL tenant safety. The subscription is a
  // LEFT JOIN: an owned company without a subscription row arrives as a null
  // fact and fails the answer closed in the derivation (P0-6).
  const rows = await reader
    .select({
      tenantId: tenants.id,
      name: tenants.name,
      slug: tenants.slug,
      tenantStatus: tenants.status,
      tenantCreatedAt: tenants.createdAt,
      isOwner: accountTenants.isOwner,
      isActive: accountTenants.isActive,
      subscriptionStatus: subscriptions.status,
      subscriptionIsPaid: subscriptions.isPaid,
      subscribedPriceYearly: subscriptions.subscribedPriceYearly,
    })
    .from(accountTenants)
    .innerJoin(tenants, eq(accountTenants.tenantId, tenants.id))
    .leftJoin(subscriptions, eq(subscriptions.tenantId, tenants.id))
    .where(
      and(
        eq(accountTenants.accountId, accountId),
        eq(accountTenants.isOwner, true),
        eq(accountTenants.isActive, true),
      ),
    )
    .orderBy(asc(tenants.createdAt), asc(tenants.id))

  return rows.map((row) => {
    // A subscription fact exists only when the joined row is complete. A missing
    // row (or an impossible null paid flag beside a live status) stays null and
    // the derivation refuses — nothing is inferred from missing evidence.
    const subscription =
      row.subscriptionStatus === null || row.subscriptionIsPaid === null
        ? null
        : {
            status: row.subscriptionStatus,
            isPaid: row.subscriptionIsPaid,
            subscribedPriceYearly: row.subscribedPriceYearly,
          }

    return {
      tenantId: row.tenantId,
      name: row.name,
      slug: row.slug,
      tenantStatus: row.tenantStatus,
      tenantCreatedAt: row.tenantCreatedAt,
      isOwner: row.isOwner,
      isActive: row.isActive,
      subscription,
    }
  })
}

export async function readCompanyEligibility(accountId: string, reader: TenantDb = db) {
  const account = await reader.query.accounts.findFirst({
    where: eq(accounts.id, accountId),
    columns: { id: true, isActive: true, isSuperAdmin: true, trialUsedAt: true },
  })
  if (!account) return { status: 404 } as const
  if (!account.isActive) return { status: 401 } as const

  // Fresh server reads only — the client supplies nothing. The credit reader is
  // the existing `hasUsableCredit`: it answers whether an unspent credit still
  // carries time, and it never spends one.
  const [ownedMembershipFacts, planFact, hasUsableCreditFlag] = await Promise.all([
    readOwnedMembershipFacts(accountId, reader),
    readPlanFact(reader),
    hasUsableCredit(accountId, new Date(), reader),
  ])

  const facts: CompanyEligibilityFacts = {
    account: {
      id: accountId,
      isSuperAdmin: account.isSuperAdmin,
      trialUsedAt: account.trialUsedAt,
      hasUsableCredit: hasUsableCreditFlag,
    },
    memberships: ownedMembershipFacts,
    plan: planFact,
  }

  return { status: 200, eligibility: deriveCompanyEligibility(facts) } as const
}
