import { NextResponse } from 'next/server'
import { accountAuth } from '@/lib/auth/account-auth'
import { db } from '@/lib/db'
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

// GET /api/account/companies/eligibility - the read-only answer that drives the
// `/account` upgrade dialog, the blocked state of the new-company form and the
// pending-request cards (station 036, S1 — FR-003).
//
// The route reads fresh facts and derives; it writes nothing. No credit is spent,
// no trial is granted or recorded, no pending row is created, and no other
// endpoint or payment rule is touched. The session's account id is the only
// authority: nothing the client sends can widen the answer.

/** The current `standard` plan row, read fresh; null when it is missing or unreadable. */
async function readPlanFact(): Promise<EligibilityPlanFact | null> {
  // `getCurrentPlan` is the canonical reader; this is the same single `standard`
  // row read directly so a missing row is a null fact (the module fails closed)
  // instead of an exception path.
  const [plan] = await db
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
async function readOwnedMembershipFacts(accountId: string): Promise<EligibilityMembershipFact[]> {
  // Ownership is the membership flag, never the role and never an invitation
  // (D-04). Both join predicates carry the tenant on both sides — the inner join
  // binds every returned row to its own tenant and the LEFT JOIN binds each
  // subscription to that tenant — so the WHERE stays account-scoped (account +
  // owner + active) with no loss of SQL tenant safety. The subscription is a
  // LEFT JOIN: an owned company without a subscription row arrives as a null
  // fact and fails the answer closed in the derivation (P0-6).
  const rows = await db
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

export async function GET() {
  try {
    const session = await accountAuth()
    const accountId = session?.user?.accountId
    if (!accountId) {
      return NextResponse.json({ error: 'Unauthorized' }, {
        status: 401,
        headers: { 'Cache-Control': 'private, no-store' },
      })
    }

    // The session account must still exist, and the disabled state is re-checked
    // here: account-auth validates the session against its own reads, and a DB
    // error or a deactivation that lands after that validation must not let a
    // disabled account through (PM-verified, S1 R1). Deleted → 404; disabled → 401.
    const account = await db.query.accounts.findFirst({
      where: eq(accounts.id, accountId),
      columns: { id: true, isActive: true, isSuperAdmin: true, trialUsedAt: true },
    })
    if (!account) {
      return NextResponse.json({ error: 'Account not found' }, {
        status: 404,
        headers: { 'Cache-Control': 'private, no-store' },
      })
    }
    if (!account.isActive) {
      return NextResponse.json({ error: 'Unauthorized' }, {
        status: 401,
        headers: { 'Cache-Control': 'private, no-store' },
      })
    }

    // Fresh server reads only — the client supplies nothing. The credit reader is
    // the existing `hasUsableCredit`: it answers whether an unspent credit still
    // carries time, and it never spends one.
    const [ownedMembershipFacts, planFact, hasUsableCreditFlag] = await Promise.all([
      readOwnedMembershipFacts(accountId),
      readPlanFact(),
      hasUsableCredit(accountId, new Date()),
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

    const eligibility = deriveCompanyEligibility(facts)

    return NextResponse.json(eligibility, {
      headers: { 'Cache-Control': 'private, no-store' },
    })
  } catch {
    // FR-017 (P2): the eligibility read stays read-only even when it fails. A raw
    // exception can carry PII, and the shared logger persists to `ai_error_logs`,
    // so this route answers with a fixed diagnostic — no caught error, no extra
    // arguments, no persistence — and the generic private 500 below.
    console.error('[api/account/companies/eligibility] read failed')
    return NextResponse.json({ error: 'Failed to load eligibility. Please try again.' }, {
      status: 500,
      headers: { 'Cache-Control': 'private, no-store' },
    })
  }
}
