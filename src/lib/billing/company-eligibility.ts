import { compareMoneyExact } from '@/lib/money'
import { PLATFORM_BILLING_CURRENCY } from '@/lib/money/currencies'

/**
 * The read-only eligibility facts of one account, and the single derivation every
 * consumer of `GET /api/account/companies/eligibility` shares (station 036, S1).
 *
 * The module is pure: it reads no database, holds no state and mutates nothing.
 * The route assembles the facts from fresh server reads (the account row, the
 * active owned memberships LEFT JOINed to their subscriptions, the current
 * `standard` plan row and the existing usable-credit reader) and this module
 * derives the answer. Every rule below is fail-closed: missing or malformed
 * money evidence never becomes an eligibility grant, a fabricated price or a
 * synthesized zero (P0-3, P0-6, D-05).
 *
 * Ownership is `isOwner = true AND isActive = true` only — an invitation is not
 * ownership and never confers or blocks trial/credit eligibility (D-04). The
 * trial/credit anti-abuse state of the account itself (`trialUsedAt`, the usable
 * credit) decides the first-owned-company flow, exactly as the creation path's
 * Flow A does today.
 */

/** Why creation is allowed or refused. `subscription_unresolved` fails the whole answer closed. */
export type EligibilityReason =
  | 'none'
  | 'upgrade_required'
  | 'superadmin'
  | 'subscription_unresolved'

/** The next company's funding flow, when creation is allowed at all. */
export type NextCompanyFlow = 'trial' | 'credit' | 'paid'

/** The account-level facts the derivation needs. Read fresh by the route, never cached. */
export interface EligibilityAccountFact {
  id: string
  isSuperAdmin: boolean
  /** Null while the account still holds its one free trial. */
  trialUsedAt: Date | null
  /** Fresh result of the existing usable-credit reader (`hasUsableCredit`). */
  hasUsableCredit: boolean
}

/** The subscription evidence of one owned company, or null when the row is missing. */
export interface EligibilitySubscriptionFact {
  status: string
  isPaid: boolean
  /** The literal paid snapshot. Informational only — never a payment instruction (D-05). */
  subscribedPriceYearly: string | null
}

/**
 * One membership of the account with its tenant and subscription evidence.
 * Only `isOwner = true AND isActive = true` rows are eligible for this list.
 */
export interface EligibilityMembershipFact {
  tenantId: string
  name: string
  slug: string
  tenantStatus: string
  tenantCreatedAt: Date
  isOwner: boolean
  isActive: boolean
  subscription: EligibilitySubscriptionFact | null
}

/** The current `standard` plan row, or null when it is missing or unreadable. */
export interface EligibilityPlanFact {
  priceYearly: string
  currency: string
  version: number
}

/** Everything the derivation reads. No database, no clock, no state. */
export interface CompanyEligibilityFacts {
  account: EligibilityAccountFact
  memberships: EligibilityMembershipFact[]
  plan: EligibilityPlanFact | null
}

/** One owned company as the `/account` dialog renders it. */
export interface EligibilityCompanyView {
  tenantId: string
  name: string
  slug: string
  subscriptionStatus: string
  isPaid: boolean
  locked: boolean
  /** The literal snapshot when `isPaid` and the row records one; otherwise null. Never synthesized. */
  historicalPaidAmount: string | null
  /** The verified plan currency (KWD) for a literal snapshot; otherwise null. */
  historicalCurrency: string | null
  /** The current authoritative quote, only for an unpaid company's upgrade. */
  upgradeQuote: { amount: string; currency: string } | null
}

/** The full answer of the eligibility read (FR-003, contracts/api.md). */
export interface CompanyEligibility {
  canCreateCompany: boolean
  reason: EligibilityReason
  existingCompanies: EligibilityCompanyView[]
  nextCompanyCost: { amount: string; currency: string; planVersion: number } | null
  nextCompanyFlow: NextCompanyFlow | null
  upgradeTargetTenantId: string | null
}

/**
 * A nonnegative exact decimal string: whole units with an optional fraction of at
 * most three decimals — '0' and '0.000' included, never negative. Nonnegativity
 * alone does not make an amount payable: the current plan price must additionally
 * be strictly positive, while a recorded history may legitimately be zero.
 */
function isNonNegativeDecimalAmount(value: unknown): value is string {
  return typeof value === 'string' && /^\d+(\.\d{1,3})?$/.test(value)
}

/** A positive amount: the current plan price must buy something (the table's own check). */
function isPositiveAmount(value: string): boolean {
  return compareMoneyExact(value, '0') > 0
}

/**
 * The exact shape a paid snapshot takes out of `numeric(14,3)`: 1–11 integer
 * digits and exactly 3 decimals, nonnegative — the literal '0.000' included.
 * The snapshot is passed through verbatim: '0.000' and null are preserved as
 * they are, never quoted, re-formed or synthesized.
 */
const PAID_SNAPSHOT_PATTERN = /^\d{1,11}\.\d{3}$/

/**
 * The plan is usable only when it is present, priced in the platform billing
 * currency (KWD) with a positive, well-formed amount and a real version.
 * Anything else fails the whole answer closed — a price that cannot be trusted
 * never becomes a quote.
 */
function isVerifiedPlan(plan: EligibilityPlanFact | null): plan is EligibilityPlanFact {
  if (!plan) return false
  if (plan.currency !== PLATFORM_BILLING_CURRENCY) return false
  // The current price is a quote: nonnegative shape, then strictly positive.
  if (!isNonNegativeDecimalAmount(plan.priceYearly) || !isPositiveAmount(plan.priceYearly)) {
    return false
  }
  if (!Number.isSafeInteger(plan.version) || plan.version < 1) return false
  return true
}

/**
 * The subscription statuses this read trusts: exactly the five values
 * `subscriptionStatusEnum` defines in `src/lib/db/schema.ts`. Anything else is
 * evidence the row is not what this derivation assumes, and fails it closed.
 */
const TRUSTED_SUBSCRIPTION_STATUSES: readonly string[] = [
  'trial',
  'active',
  'past_due',
  'cancelled',
  'locked',
]

/**
 * Dates cross realms: PGlite is loaded through Node's native loader outside
 * Jest's VM (`src/lib/db/test-support/replay-pglite.ts`), so a timestamp can
 * arrive as a genuine `Date` of another realm that `instanceof Date` rejects in
 * this one. The intrinsic `Date.prototype.getTime` of this realm reads the
 * `[[DateValue]]` internal slot directly: a genuine Date of any realm answers,
 * a forged object without the slot throws, and an overridden `getTime` is never
 * trusted. No coercion (Number, valueOf chains) is involved anywhere.
 */

/** Whether a value is a genuine, finite Date of any realm. Malformed dates and forged objects fail closed. */
function isGenuineFiniteDate(value: unknown): value is Date {
  if (value === null || typeof value !== 'object') return false
  try {
    return Number.isFinite(Date.prototype.getTime.call(value as Date))
  } catch {
    return false
  }
}

/** The time of a validated date, read through the intrinsic — an overridden `getTime` is never called. */
function intrinsicTimeOf(date: Date): number {
  return Date.prototype.getTime.call(date)
}

/**
 * The subscription evidence of an owned company must be complete and well-formed:
 * a missing row is unresolved (never a free company), a non-boolean paid flag or a
 * malformed snapshot literal is unresolved too. A paid company with no recorded
 * snapshot is legitimate (an old credit that does not know the amount) and stays
 * null — it is never synthesized into a number.
 */
function hasTrustworthySubscription(subscription: EligibilitySubscriptionFact | null): boolean {
  if (!subscription) return false
  if (typeof subscription.status !== 'string' || subscription.status.length === 0) return false
  if (typeof subscription.isPaid !== 'boolean') return false
  if (
    subscription.isPaid &&
    subscription.subscribedPriceYearly !== null &&
    !PAID_SNAPSHOT_PATTERN.test(subscription.subscribedPriceYearly)
  ) {
    return false
  }
  return true
}

/**
 * A whole membership record must be trustworthy before it is counted (S1 R1):
 * a real creation date — the deterministic order and the upgrade target are read
 * from it — and a subscription status exactly one of the five the schema defines,
 * on top of the well-formed subscription evidence above.
 */
function hasTrustworthyRecord(membership: EligibilityMembershipFact): boolean {
  if (!isGenuineFiniteDate(membership.tenantCreatedAt)) return false
  if (!TRUSTED_SUBSCRIPTION_STATUSES.includes(membership.subscription?.status ?? '')) return false
  return hasTrustworthySubscription(membership.subscription)
}

/**
 * Whether two active owner links to the same company carry the same facts: the
 * company identity (name, slug, status, creation date) and its money state
 * (subscription status, paid flag, snapshot literal). Only identical links may
 * collapse into one; anything that disagrees is a conflict.
 */
function isSameMembershipRecord(a: EligibilityMembershipFact, b: EligibilityMembershipFact): boolean {
  if (a.name !== b.name) return false
  if (a.slug !== b.slug) return false
  if (a.tenantStatus !== b.tenantStatus) return false
  if (intrinsicTimeOf(a.tenantCreatedAt) !== intrinsicTimeOf(b.tenantCreatedAt)) return false
  if ((a.subscription === null) !== (b.subscription === null)) return false
  if (a.subscription && b.subscription) {
    if (a.subscription.status !== b.subscription.status) return false
    if (a.subscription.isPaid !== b.subscription.isPaid) return false
    if (a.subscription.subscribedPriceYearly !== b.subscription.subscribedPriceYearly) return false
  }
  return true
}

/**
 * Collapse repeated active owner links to the same tenant id — but only identical
 * ones. Two links that disagree on the company or its money state are a conflict
 * no read may silently resolve: the caller fails the answer closed (S1 R1).
 */
function deduplicateIdenticalLinks(
  sorted: EligibilityMembershipFact[],
): EligibilityMembershipFact[] | null {
  const kept: EligibilityMembershipFact[] = []
  const seen = new Map<string, EligibilityMembershipFact>()
  for (const membership of sorted) {
    const previous = seen.get(membership.tenantId)
    if (previous === undefined) {
      seen.set(membership.tenantId, membership)
      kept.push(membership)
      continue
    }
    if (!isSameMembershipRecord(previous, membership)) return null
  }
  return kept
}

/**
 * Deterministic order: company creation date ascending, then tenant id ascending.
 * The earliest unpaid company in this order is the upgrade target, so two reads
 * of the same data always answer the same target.
 */
function byCreationThenTenantId(a: EligibilityMembershipFact, b: EligibilityMembershipFact): number {
  const at = intrinsicTimeOf(a.tenantCreatedAt)
  const bt = intrinsicTimeOf(b.tenantCreatedAt)
  if (at !== bt) return at - bt
  if (a.tenantId !== b.tenantId) return a.tenantId < b.tenantId ? -1 : 1
  return 0
}

/** The one fail-closed answer: nothing is claimed, nothing is quoted. */
function unresolved(): CompanyEligibility {
  return {
    canCreateCompany: false,
    reason: 'subscription_unresolved',
    existingCompanies: [],
    nextCompanyCost: null,
    nextCompanyFlow: null,
    upgradeTargetTenantId: null,
  }
}

/**
 * Derive the eligibility answer from fresh, verified facts.
 *
 * Read-only by construction: the caller has already read every fact; this function
 * computes and returns. It never writes, never consumes a credit, never touches
 * `trialUsedAt`, and never grants a trial or credit the account has not earned.
 */
export function deriveCompanyEligibility(facts: CompanyEligibilityFacts): CompanyEligibility {
  // The plan is the price authority of the whole answer. Unreadable → nothing is quotable.
  const plan = isVerifiedPlan(facts.plan) ? facts.plan : null
  if (!plan) return unresolved()

  // Ownership: active owned memberships only (D-04, P0-6). Every record is
  // validated before it is counted — a real creation date, a subscription status
  // from the exact five the schema defines and well-formed subscription evidence;
  // one untrustworthy record fails the whole answer closed (S1 R1, P0-6).
  const activeOwned = facts.memberships.filter(
    (membership) => membership.isOwner && membership.isActive,
  )
  for (const membership of activeOwned) {
    if (!hasTrustworthyRecord(membership)) return unresolved()
  }

  // Repeated active owner links to the same company collapse only when they are
  // identical; two links that disagree are a conflict, also fail-closed (S1 R1).
  // The sort runs on the fresh filtered array, in the deterministic order.
  const owned = deduplicateIdenticalLinks(activeOwned.sort(byCreationThenTenantId))
  if (!owned) return unresolved()

  const currentQuote = { amount: plan.priceYearly, currency: plan.currency }
  const nextCompanyCost = {
    amount: plan.priceYearly,
    currency: plan.currency,
    planVersion: plan.version,
  }

  // A super admin can never create companies (the existing refusal preserved).
  // Neither this role refusal nor the upgrade refusal below grants a next-company
  // flow — the flow stays null on every refusal. The role refusal is only reached
  // for resolved data: the plan and every owned record have already passed the
  // fail-closed checks above (P0-6), so the current plan price quoted here is real.
  if (facts.account.isSuperAdmin) {
    return {
      canCreateCompany: false,
      reason: 'superadmin',
      existingCompanies: [],
      nextCompanyCost,
      nextCompanyFlow: null,
      upgradeTargetTenantId: null,
    }
  }

  // The literal paid history: only when this subscription was actually paid for AND
  // the row records a snapshot. A stray snapshot on an unpaid (trial or credit-built)
  // subscription is not paid history; a paid company without a snapshot stays null.
  const existingCompanies: EligibilityCompanyView[] = owned.map((membership) => {
    const subscription = membership.subscription as EligibilitySubscriptionFact
    const literal =
      subscription.isPaid && subscription.subscribedPriceYearly !== null
        ? subscription.subscribedPriceYearly
        : null
    return {
      tenantId: membership.tenantId,
      name: membership.name,
      slug: membership.slug,
      subscriptionStatus: subscription.status,
      isPaid: subscription.isPaid,
      locked: membership.tenantStatus === 'locked',
      historicalPaidAmount: literal,
      historicalCurrency: literal !== null ? plan.currency : null,
      upgradeQuote: subscription.isPaid ? null : currentQuote,
    }
  })

  // The earliest unpaid owned company is the upgrade target: the first company MUST
  // be upgraded before a second starts (OD-3), whatever its lock state is.
  const upgradeTarget = existingCompanies.find((company) => !company.isPaid)
  if (upgradeTarget) {
    return {
      canCreateCompany: false,
      reason: 'upgrade_required',
      existingCompanies,
      nextCompanyCost,
      nextCompanyFlow: null,
      upgradeTargetTenantId: upgradeTarget.tenantId,
    }
  }

  // Creation is allowed. The flow follows the account's own state: an owned company
  // (paid) always means the next company funds its own independent subscription; a
  // company-less account uses its unused trial first, then a usable deletion credit,
  // then pays. Credits are only ever reported, never spent here (deletion-credit
  // eligibility stays restricted to the first-company flow).
  let nextCompanyFlow: NextCompanyFlow
  if (owned.length > 0) {
    nextCompanyFlow = 'paid'
  } else if (!facts.account.trialUsedAt) {
    nextCompanyFlow = 'trial'
  } else if (facts.account.hasUsableCredit) {
    nextCompanyFlow = 'credit'
  } else {
    nextCompanyFlow = 'paid'
  }

  return {
    canCreateCompany: true,
    reason: 'none',
    existingCompanies,
    nextCompanyCost,
    nextCompanyFlow,
    upgradeTargetTenantId: null,
  }
}
