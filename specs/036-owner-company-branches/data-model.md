# Data Model: Owner companies and branches

**Spec**: [036](spec.md) | **Date**: 2026-12-27 | **Base of record**: commit `4d9e419c311712199808fca6b221a3ca5fecbfa8`

## Result of this feature: zero schema change

No table, column, enum, index or constraint is added or altered. The feature is expressed entirely as (a) derived state read from existing columns, (b) new refusal codes on existing write paths, and (c) presentation. This is a design property, verified by `npm run validate:migrations` staying green with the in-flight `0192` chain (OD-16: no slot claimed).

Everything below documents the existing structures this feature reads — verified at the base commit in `src/lib/db/schema.ts` — and the exact derived definitions the implementation must use.

## Tables read (unchanged)

### `tenants` (companies) — `schema.ts:321`

Relevant columns: `id`, `name`, `slug` (unique business code), `businessType`, `country`, `currency`, `plan` (`trial|basic|standard|premium`), `planExpiresAt`, `status` (`tenantStatusEnum`), `lockedAt`, `lockedReason` (`trial_expired|storage_full|subscription_expired`), `primaryOwnerId`.

### `account_tenants` (memberships) — `schema.ts:404`

`accountId`, `tenantId`, `role` (`userRoleEnum`), `isOwner`, `isActive`, `invitedBy`, `acceptedAt`, `customRoleId`. Unique `(tenantId, id)`; FK to `customRoles`.

### `subscriptions` — `schema.ts:430`

One row per tenant (unique `tenantId`): `billingAccountId`, `planId`, `status` (`trial|active|past_due|cancelled|locked`), `currentPeriodStart/End`, `trialEndsAt`, `billingCycle`, `lastPaymentAt`, `subscribedPriceYearly numeric(14,3)`, `priceLockedAt`, `isPaid boolean not null default false`.

### `pending_companies` — `schema.ts:576`

`accountId`, company details (`name`, `slug`, `email`, `phone`, `address`, `businessType`, `country`, `dateFormat`, `timeFormat`), `billingCycle` (default `yearly`), `status` (`pending_payment|pending_approval|approved|rejected|expired`), `paymentDepositId`, `expiresAt` (7-day window from creation), `adminNotes`, `rejectionReason`, legacy admin columns (`adminEmail`, `adminFullName`, `adminPasswordHash`).

### `subscription_plans` — `schema.ts:376`

Single `standard` plan: `code`, `priceYearly numeric(14,3)` (check > 0), `currency` (`KWD`), `fileStorageCapBytes`, `version`, plus `plan_price_history` audit.

### `account_subscription_credits` — `schema.ts:461`

`accountId`, `billingCycle`, `type` (`trial|paid`), `remainingDays`, `originalEnd`, `paidPriceYearly`, `usedAt`, `usedTenantId`.

### Money tables (read-adjacent, untouched)

`payment_deposits` (`pendingCompanyId` FK at `schema.ts:530`, `expectedAmount`, `amountMatched`, `periodMonths`), `gateway_transactions` (`~7729`, `pendingCompanyId`, `subscriptionId`, `orderRef`, `providerRef`, `providerSessionId`, `status`, `events`), legacy `payhere_transactions` (`~7675`), `credit_transactions`, `account_notifications`.

### `branches` — `schema.ts:915`

`tenantId`, `activityId` (composite FK to activities), `name`/`nameAr`, `code` (unique per tenant), `isDefault` (unique partial index: one default per tenant), `isActive`. The default `MAIN` branch of a company is created by `createCompanyHierarchy` (`src/lib/branches/service.ts:67`) in the same transaction as the tenant.

## Derived state definitions (the contract every implementation and test uses)

| Derived state | Definition (single source of truth) |
| --- | --- |
| Owned company | Membership row with `isOwner = true AND isActive = true` for the account, joined to its tenant and subscription. Invited memberships (`isOwner = false`, regardless of `role`) never qualify. |
| Unpaid trial company | Owned company whose subscription has `isPaid = false`. Per A-1, `isPaid` decides alone: `status = 'trial'` implies unpaid; an `active` row that was never paid is unpaid (the `isFreeSubscription` discipline, `src/lib/billing/pricing.ts`). |
| Previously paid | An owned company with confirmed payment (`isPaid = true`) remains previously paid after subscription expiry. Its lock still prevents changes inside that tenant. No renewal is required to subscribe a different company (D-03). |
| May start another company | Preserve existing account restrictions and credit rules. Block if any owned company has an unpaid trial. Missing evidence fails closed. A previously paid but expired company alone does not block creation. |
| First company's real current cost | If `isPaid`: `subscriptions.subscribedPriceYearly` (the paid snapshot, `priceLockedAt` set). If unpaid trial: the current `subscription_plans.priceYearly` (what the upgrade costs). Each labeled with its currency (platform billing currency `KWD`). |
| Next company's cost | `getCurrentPlanPrice()` (`src/lib/billing/plan.ts`) — `subscription_plans.priceYearly`, currency `KWD`, scale 3. Never derived client-side (OD-5). |
| Trial branch allowance | Company with `isPaid = false`: exactly 1 active branch (`countActiveBranches`, `src/lib/branches/service.ts`). Company with `isPaid = true`: uncapped. Subscription unreadable at check time: refuse `SUBSCRIPTION_UNRESOLVED` (fail closed). |
| Pending request visible state | Classify expiry on the server from status and expiresAt. Preserve any in-flight settlement or review. Project a customer-safe refusal message only, never internal notes. |

## State lifecycles (unchanged, documented for the test matrix)

### Company creation

```
Fresh account, no memberships ──▶ Flow A: trial company (trialEndsAt = +1 month, trialUsedAt set)
                                ──▶ or credit-built company (spends newest usable credit)
Account with memberships, or trial used w/o credit ──▶ Flow B: pending_companies(pending_payment, 7d)
pending_payment ── card ──▶ gateway_transactions ── webhook/return settle ──▶ activateCompanyFromPending
                ── deposit ─▶ payment_deposits ── sys-control approval ──▶ activateCompanyFromPending
activateCompanyFromPending: pending row FOR UPDATE ─▶ tenants + subscriptions(isPaid=true, yearly)
                            + account_tenants(owner) + users + tenant_usage ─▶ pending → approved
```

The gate of this feature sits at the Flow B entry points and at the payment entries for `pendingCompanyId` targets. Flow A and everything after the gate are unchanged.

### Branch creation

```
any branch write ── lockHierarchy (advisory, per tenant, FIRST) ── checks ── checkBranchAllowance ── insert
checkBranchAllowance: isPaid=false → count(active) < 1 allowed, else BRANCH_UPGRADE_REQUIRED
                      isPaid=true  → uncapped
                      unreadable   → SUBSCRIPTION_UNRESOLVED (no insert)
```

### Expiry (context the gate must respect, unchanged)

Trial: `trialEndsAt < now` → tenant `locked` (`trial_expired`), data kept. Paid: `currentPeriodEnd + 3d grace` → `past_due` → `locked` (`subscription_expired`). Cron: `src/app/api/cron/enforce-subscriptions/route.ts`.

## Isolation notes (constitution I)

- Every new read/write joins and filters `tenant_id`/`accountId` explicitly on both sides; the account-scoped branch endpoints re-verify that the membership row itself binds the requesting account to the requested tenant before any tenant-scoped transaction opens.
- Two-tenant PGlite fixtures are part of the acceptance matrix: an owner of company A must get 404/403 (never data) for company B's branches, eligibility must never include company B, and RLS remains the second wall.
