# Implementation Plan: Owner companies and branches

**Branch**: `docs/owner-company-branches-specs` (proposed) | **Date**: 2026-12-27 | **Spec**: [036](spec.md)
**Input**: `specs/036-owner-company-branches/spec.md` and the owner decision record (2026-12-27) inside it.
**Status**: Phase 1 — plan draft for the cross-family debate. No implementation is authorized. The plan debate, the independent test author assignment and PM integration precede any code (Heavy tier, [docs/delivery-pipeline.md](../../docs/delivery-pipeline.md)).
**Base of record**: commit `4d9e419c311712199808fca6b221a3ca5fecbfa8`. Every reference below was read at that commit (`git show` / `git ls-tree`); the local worktree was stale and was not used as evidence.

## Summary

Put the owner's 2026-12-27 money rules in front of the existing billing machine instead of inside it. One new read endpoint (eligibility), four gate insertions on existing write paths, one branch-cap body in the existing stub hook, two new account-scoped branch endpoints for `/account`, and a `/account` presentation layer (company cards first, branch cards per company, localized upgrade dialog, accurate pending-request recovery). Zero schema migration. All money continues to flow through the verified checkout / deposit / webhook / sys-control / activation paths untouched.

[Data model](data-model.md) records the derived state definitions on unchanged tables; [contracts/api.md](contracts/api.md) fixes the wire behavior of every touched path; [tasks.md](tasks.md) assigns the work; [acceptance.md](acceptance.md) traces every owner decision to a requirement, a task and a test.

## Technical Context

| Dimension | Selected approach |
| --- | --- |
| Language/version | TypeScript 5, Next.js 16 package range, React 19. Read the installed Next.js guides under `node_modules/next/dist/docs/` for touched paths before coding. |
| Primary dependencies | Drizzle ORM, Zod 4, next-intl 4, `@ui-sdk/react` (existing components; new components come from ui-sdk), existing auth (`accountAuth`, `authWithCompany`), existing billing and branch services. Repository lockfile only. |
| Storage | PostgreSQL 18 with journaled Drizzle SQL and forced tenant RLS — **unchanged**: this feature adds no column, enum, table or migration. |
| Money | Scale-3 decimal storage, `src/lib/money` helpers, `PLATFORM_BILLING_CURRENCY = 'KWD'` (`src/lib/money/currencies.ts:65`). Server-side prices only. |
| Testing | Jest 30 + PGlite (`*.pglite.test.ts`) by default; local disposable PostgreSQL 18 (`*.pg.test.ts`) only for the real races of US6 (constitution K2); component tests for ar/en; the four gates. |
| Constraints | Constitution, OD-1 through OD-16 and D-02 through D-06 in spec.md. No change to an expired company when opening a new one. |

## Constitution Check

[Constitution v1.1.1](../../.specify/memory/constitution.md).

| Principle | Application in this plan |
| --- | --- |
| I Tenant isolation | The two new account-scoped branch endpoints verify owner membership and tenant identity on both sides before any tenant-scoped transaction; all branch work stays inside `withTenantTransaction` with the hierarchy advisory lock; explicit tenant predicates everywhere; two-tenant PGlite tests are tasks, not hopes. |
| II Money correctness | No new money computation: prices are read from `subscription_plans` / `subscriptions` and rendered as-is; amounts stay scale-3 in `KWD`; the gate refuses *before* any money row is created; no double charging (existing guards unchanged); no automatic new subscription. |
| III Test-backed delivery | Every gate ships with its refusal test first (fails before the fix); races that PGlite cannot order use `.pg.test.ts` per K2; tests are never weakened; the four gates run in CI. |
| IV Migration discipline | Zero migration: nothing in `drizzle/` changes; `npm run validate:migrations` proves the chain untouched; no slot claimed during the `0192` window (OD-16). |
| V Arabic-first responsive UI | All copy via `messages/ar|en/account.json`; RTL/LTR verified at 390/820/1024/1440; ≥44 px targets; ui-sdk components. |
| VI Production and secret safety | Docs-only phase writes nothing outside `specs/036-owner-company-branches/`; implementation pushes only to `pospay`; no secrets, no production access. |
| VII Spec-driven delivery | This plan precedes `/speckit-analyze` and the cross-family debate; implementers never commit; reviewers outside the implementer's family. |

## Verified existing code references (base commit `4d9e419c`)

Read and cited as evidence — these are the exact surfaces OD-12 enumerates:

| Area | Verified reference | What it does today |
| --- | --- | --- |
| Account companies | `src/app/api/account/companies/route.ts` | GET memberships+usage+subscription; POST create: Flow A (first company: trial month `FREE_TRIAL_MONTHS = 1`, or usable deletion credit, under `FOR UPDATE` on `accounts`, membership/slug/credit re-checks) or Flow B (`pending_companies` row, `status: 'pending_payment'`, 7-day `expiresAt`) when memberships exist or trial used without credit; DELETE (owner-only, password) with deletion credit, `detachBillingHistory`, unsettled-online-payment protection, cascade erase. |
| Pending companies | `src/app/api/account/pending-companies/route.ts`, `[id]/route.ts` | GET list (non-expired, non-terminal), POST create (cap `MAX_PENDING_COMPANIES_PER_ACCOUNT = 5`, slug checks, GCC country), DELETE cancel (soft `expired`); `[id]` GET single incl. `rejectionReason`. |
| Account payments (deposits) | `src/app/api/account/payments/route.ts` | GET list; POST bank deposit — wallet top-ups paused (`WALLET_TOPUP_PAUSED`), XOR target `subscriptionId`/`pendingCompanyId`, price-acceptance window (14 days, `matchAcceptableYearlyAmount`), reserved-slug refusal on pending targets, `MAX_DEPOSIT_PERIOD_MONTHS = 12`. |
| Billing checkout (card) | `src/app/api/billing/checkout/route.ts` | POST card checkout — XOR target, server-side price from `getCurrentPlanPrice()`, connector resolution + base-currency checks (`PLATFORM_BILLING_CURRENCY`), `guardPendingCheckout` (rows written before provider call), provider call outside transaction, provider-reference persistence with fail-and-settle-by-person fallbacks, localized gateway language. |
| Old pending checkout | `src/lib/billing/pending-checkout.ts`, `src/lib/billing/pending-checkout-guard.ts` | 24 h pending window, 15 min unreferenced allowance, target-scoped conditions on `gateway_transactions` and legacy `payhereTransactions`, provider re-ask outside the transaction, conditional writes (`settledByUs`) so settled rows never move; `already_received` / `payment_received_unapplied` outcomes. |
| Status recheck | `src/app/api/billing/return/route.ts` | Owner-session return path: `OWNER_RECHECK_SECONDS = 5` throttle via `reserveProviderCheck`, `NO_RECHECK_GATEWAY_STATUSES` (`success`, `duplicate`, `refunded`, `charged_back`, `needs_review`), neutral redirect for sessionless visitors, provider asked server-to-server only. |
| Settled callbacks/retries | `src/app/api/billing/webhook/[provider]/route.ts`, `src/lib/payments/gateways/webhook.ts` | Signed webhook entry (platform scope, connection-scoped), `applyGatewayStatus` with conditional writes; settled/needs-review rows never re-processed; supersede events for closed orders. |
| Admin settle/review | `src/app/api/sys-control/payments/[id]/route.ts`, `subscriptions/[id]/route.ts`, `gateway-transactions/route.ts` | Atomic claim (lock, re-check, act), deposit approval → activation, subscription extension under row lock + re-check, rate-limited admin session. |
| Expiry enforcement | `src/app/api/cron/enforce-subscriptions/route.ts` | Trial expiry → tenant `locked` (`trial_expired`) + notification; paid expiry → 3-day grace, `past_due`, then `locked` (`subscription_expired`); trial-expiring warnings 2 days ahead. |
| Branch service | `src/lib/branches/service.ts` (`checkBranchAllowance:298`, `lockHierarchy`, `createCompanyHierarchy:67`, counts, guards) | One advisory lock per tenant (`pg_advisory_xact_lock(hashtext('branch_hierarchy_' \|\| tenantId))`) taken FIRST on every hierarchy write; `checkBranchAllowance` is the documented later-station hook, currently uncapped; `createCompanyHierarchy` creates the default activity + default `MAIN` branch (the trial company's one branch). |
| Branch API | `src/app/api/branches/route.ts` | GET (`manageTenant`, or `manageUsers` + company-wide scope, scope-filtered), POST (permission `manageTenant`, `lockHierarchy` first, activity checks, `checkBranchAllowance` at line 196, per-tenant code uniqueness, broadcast). |
| Activation | `src/lib/billing/activate-company.ts` | `activateCompanyFromPending`: accounts row first, pending row `FOR UPDATE`, status re-check (`ALREADY_PROCESSED`), expiry check, slug re-check, plan snapshot (`subscribedPriceYearly`, `priceLockedAt`, `isPaid: true`), tenant+subscription+membership+user+usage in one transaction, runs inside the caller's payment transaction when one exists. |
| Lock order | `src/lib/billing/lock-order.ts` (+ `src/lib/billing/__tests__/lock-order.test.ts`) | `accounts → subscriptions → tenants → pending_companies → gateway_transactions → payment_deposits → sales → customers → payments`; enforced by a source-reading test. |
| Pricing/plan | `src/lib/billing/plan.ts`, `src/lib/billing/pricing.ts` | Single `standard` plan (`subscription_plans.priceYearly`, `currency`), `getCurrentPlanPrice`, 14-day deposit price acceptance, `AMOUNT_INTEGER_DIGITS = 11`; `isFreeSubscription` = `!isPaid`. |
| Credits | `src/lib/billing/deletion-credit.ts`, `usable-credit.ts`, `src/lib/db/schema.ts` (`accountSubscriptionCredits`) | Trial/paid deletion credits with `originalEnd`, `paidPriceYearly`; Flow A spends the newest usable credit. |
| Validation | `src/lib/validation/schemas/account.ts`, `common.ts` | `createCompanySchema`, `createPendingCompanySchema`, `deletePendingCompanySchema`, shared `businessCodeSchema`, deposit bounds. |
| Schema | `src/lib/db/schema.ts` | `tenants:321`, `subscriptionPlans:376`, `accountTenants:404`, `subscriptions:430` (`isPaid`, `subscribedPriceYearly`, status enum), `accountSubscriptionCredits:461`, `paymentDeposits:530` (`pendingCompanyId` FK), `pendingCompanies:576` (status enum), `branches:915` (per-tenant unique code, one default), `gatewayTransactions:~7729`, legacy `payhereTransactions:~7675`. |
| UI — account | `src/app/account/page.tsx` (company cards; four links to `/account/companies/new` at lines 726/741/781/821), `src/app/account/companies/new/page.tsx` (+ `useGeoCountryPreselect.ts`), `src/app/account/sites/page.tsx`, `src/app/account/subscription/[tenantId]/page.tsx`, `src/app/account/payments/page.tsx` | Today's `/account` dashboard links straight to the form (no gate, no dialog); the form fetches the plan and submits to the two creation paths; pending requests are not presented on `/account`. |
| UI — company dashboard | `src/app/c/[slug]/settings/branches/page.tsx` (list :212, create/edit :377) | The existing branch manager behind a company session — the second of OD-9's two creation surfaces. |
| i18n | `messages/en/account.json` (`newCompany`, `addCompany`), `messages/ar/account.json` (mirror) | Where all new dialog/card strings go. |
| Imports | `src/app/api/import/*`, vehicle imports, bank-statement import | Verified: none create companies or branches → OD-12's "imports if any" is answered "none"; no gate needed. |
| Tests (adjacent, to extend not weaken) | `src/app/api/__tests__/d6-yearly-plan-billing.pglite.test.ts`, `billing-gateway.pglite.test.ts`, `src/app/api/account/__tests__/reserved-slug-*.test.ts`, `src/lib/billing/__tests__/lock-order.test.ts`, `plan-expiry.test.ts`, `deposit-expectation.pglite.test.ts`, `wallet-reservations.pglite.test.ts` | The money suites the new gates must not break, and the patterns to follow. |

## Design

### D1. Gate: server-side eligibility (OD-1, OD-2, OD-3)

Define once, in a small module under `src/lib/billing/` (name proposed: `company-eligibility.ts`), the single predicate both creation paths and the eligibility endpoint share:

```
ownedCompanies(accountId)       → memberships isOwner && isActive, joined to subscriptions
unpaidTrialExists(accountId)    → any owned company with subscription.isPaid === false
mayStartCompany(account, ...)   → false with reason when superadmin (existing refusal preserved),
                                  or unpaidTrialExists, else true
currentCosts(accountId)         → per owned company: { amount, currency, source } where source is
                                  'subscription_snapshot' (isPaid, read subscribedPriceYearly) or
                                  'plan_price'; plus next company: getCurrentPlanPrice()
```

- The predicate runs **inside** the transactional gate of each write path (D4), never as a trusted pre-check alone.
- D-03 separates payment history from current access. A previously paid expired company does not block a new purchase. Keep the expired tenant locked. Never treat an unresolved subscription as paid.

### D2. Insertion points per server path (OD-12)

| Path | Change | Behavior when gated |
| --- | --- | --- |
| `POST /api/account/companies` (Flow B entry) | Wrap Flow B in a transaction that locks `accounts` `FOR UPDATE` first, then evaluates the predicate; refuse `403 COMPANY_UPGRADE_REQUIRED` before the pending insert. Flow A keeps its existing transaction and checks (trial-used + credit semantics untouched). | No `pending_companies` row, no credit consumption, 403 + code. |
| `POST /api/account/pending-companies` | Same transactional gate before the insert; cap 5 and 7-day expiry unchanged. | No row, 403 + code. |
| `POST /api/billing/checkout` (pendingCompanyId target) | Predicate check after target ownership validation and before `guardPendingCheckout` (mirrors the reserved-slug refusal position). `subscriptionId` targets are never gated (A-3). | No `gateway_transactions` row, no provider call, 403 + code. |
| `POST /api/account/payments` (pendingCompanyId target) | Predicate check before the deposit insert (mirrors the reserved-slug refusal). `subscriptionId` targets never gated. | No `payment_deposits` row, 403 + code. |
| `GET /api/account/companies/eligibility` (new) | Read-only; returns gate state + `currentCosts` (D1). Shapes per [contracts/api.md](contracts/api.md). | Always answerable; never throws for gate reasons. |
| `src/lib/branches/service.ts` → `checkBranchAllowance` | Replace the stub body: inside the tenant transaction (callers already hold `lockHierarchy`), read the tenant's subscription `isPaid`; unpaid → `HierarchyConflictError('BRANCH_UPGRADE_REQUIRED', …)` after counting active branches; paid → uncapped; unreadable → `SUBSCRIPTION_UNRESOLVED` (fail closed). | 403 + stable code from both branch surfaces; no branch row. |
| `GET/POST /api/account/companies/[id]/branches` (new) | Account-scoped read/create for the `/account` cards (pattern precedent: `[id]/admins`, `[id]/switch`): verify owner membership + tenant identity, tenant not locked, then `withTenantTransaction` → `lockHierarchy` → allowance → write. GET returns branches + `allowance` state. | Same codes as `POST /api/branches`; no scope widening (OD-10/OD-11). |
| Webhook, return, sys-control, cron and activation | **Unchanged** (verified paths above). The only money-path touch is the two pre-money gate refusals on checkout/deposit entry. | Existing idempotency/recovery behavior intact. |

### D3. Branch allowance semantics (OD-1, OD-6, OD-7)

- Unpaid (trial) company → exactly one active branch (the default `MAIN` from `createCompanyHierarchy`; A-2). A second active branch is refused `BRANCH_UPGRADE_REQUIRED`.
- Paid company (`isPaid = true`) → uncapped, free, no dialog, no fee artifact of any kind.
- Count reads `countActiveBranches` under the tenant advisory lock; the insert follows in the same transaction, so two concurrent creations serialize (US6-4).
- Deactivated branches do not bank allowance (EC-8): the count is of active branches only.

### D4. Transactional serialization (OD-14)

- Company/pending creation gates: `SELECT … FROM accounts WHERE id = … FOR UPDATE` is the first lock of the transaction (first in `BILLING_LOCK_ORDER`); predicate reads join `subscriptions` after it. Two simultaneous creations serialize on the account row; the loser re-evaluates against committed state (US6-1, US6-2).
- Online checkout: preflight the owned target before provider I/O, then recheck under the account lock in both order-creation branches of the checkout guard, before locking later billing rows. Do not interrupt settlement of an existing order. Manual payment currently inserts directly. For pending targets add a transaction, lock the account first, then revalidate eligibility, quote and ownership before the deposit insert. Never hold database locks across provider calls.
- Branch allowance: the hierarchy advisory lock (transaction-scoped, per tenant) is already taken FIRST by every caller (`lockHierarchy` before eligibility reads — verified in `POST /api/branches` and to be reproduced in the new account-scoped POST).
- Respect BILLING_LOCK_ORDER and pre-existing writer order. Test against real renewal, expiry and activation paths before asserting compatibility. For branch writes serialize subscription checks against concurrent plan changes and recheck eligibility in the write transaction.
- Test lock ordering with two real PostgreSQL sessions. An unlocked check or a source-text assertion alone cannot establish serialization.

### D5. `/account` presentation (OD-8, OD-9, OD-13, OD-15)

- Company cards first: reuse the existing `GET /api/account/companies` payload (shape unchanged — `src/app/account/sites/page.tsx` and others consume it); cards are clickable and expand to that company's branch cards fed by `GET /api/account/companies/[id]/branches` (owner memberships only, D-06).
- "Add Company" affordances (all four verified link sites in `src/app/account/page.tsx`) become eligibility-checking buttons: allowed → navigate to `/account/companies/new`; gated → open the localized upgrade dialog (FR-006) before navigation, before any form field, before any write request.
- The dialog renders both separate annual prices and the current target from the eligibility endpoint (FR-007); its primary CTA routes to the first company's subscription page (`/account/subscription/[tenantId]`) for the upgrade; it never POSTs anything.
- Add an explicit owner-scoped history mode to GET /api/account/pending-companies for US5. Preserve the default active-only response used by existing consumers. The server classifies expiry, excludes approved requests, returns only safe display fields and never exposes another account’s data. Block only new payments where D-02 applies. In-flight transactions keep reconciliation actions.
- The form page (`/account/companies/new`) renders the blocked state when deep-linked while gated; its submit target behavior is unchanged when allowed.
- Branch creation inline on the card and from the dashboard both go through the same service rules (OD-9); the dashboard file's behavior is unchanged except that its refusal now surfaces the localized upgrade dialog for `BRANCH_UPGRADE_REQUIRED` (OD-7).
- All strings in `messages/ar/account.json` + `messages/en/account.json`; ui-sdk components; responsive at the four widths.

### D6. Privacy and leakage (OD-15)

- Refusals return `{ error, code }` with stable codes; no server internals (connector reasons, provider addresses, SQL state) leak — the existing patterns (`logError` + generic client messages) are reused.
- Logs: the gate logs at most account id and reason code; never emails, tokens, provider references or amounts beyond what the owner already sees.
- The eligibility payload contains only the account's own companies' names, states and costs.

## Rollout Plan

Sliced so each slice is independently mergeable, testable and revertible, and so the money paths are touched last-shallowest:

| Slice | Content | Gate to proceed |
| --- | --- | --- |
| S0 | D-02 through D-06 recorded. Complete consistency analysis, cross-family plan debate and independent test assignment. | PM integration before production code. |
| S1 | Eligibility module + `GET /api/account/companies/eligibility` + unit/PGlite tests (red first for gated states). | S0 closed; gates pass. |
| S2 | Creation gates on `POST /api/account/companies` (Flow B transactionalization) and `POST /api/account/pending-companies`; refusal tests + two-tenant isolation tests. | S1 merged. |
| S3 | Payment-entry gates on checkout/deposit (pending targets only); regression suites `billing-gateway`, `d6-yearly-plan-billing`, `reserved-slug-*` green. | S2 merged. |
| S4 | `checkBranchAllowance` body + new account-scoped branch endpoints + allowance race tests (`.pg.test.ts` for the advisory-lock race). | S2 merged (independent of S3). |
| S5 | `/account` presentation: cards, dialogs, pending recovery, ar/en, widths. | S1–S4 merged. |
| S6 | Full test matrix (independent test author owns test files; implementer owns production code), four gates, dual cross-family `--read-only` review on the combined revision. | Pipeline review/merge rules. |

Feature flag: none. The gates are small, pure and transactional; a flag would add a second code path to every money decision — rejected per "no option without a present-day caller" (constitution VII). Reversal is by revert (recovery below).

## Recovery / Rollback Plan

- **Schema**: nothing to roll back — zero migration (SC-6 proves the chain). Any future migration this feature might later need is a separate station with a PM-assigned number (OD-16: none claimed now).
- **Code revert**: each slice is 1–3 files plus tests; `git revert` of the slice's merge restores prior behavior with no data consequence (the gate only *refuses writes*; it never mutates or backfills). Revert order does not matter across slices except S5 after S1 (S5 renders what S1 answers; reverting S1 alone would make the dialog show unknown state → revert S5 with S1).
- **Stuck states after deploy** (all recoverable without data loss):
  - *Owner blocked but should not be* (e.g., a subscription that is paid but the gate misreads it): the gate reads `isPaid` only; the fix is data or code revert — the refused writes created nothing, so retrying after fix is clean.
  - *Historical pending requests*: never mutated by the gate; on revert they behave exactly as before.
  - *Mid-flight payments at deploy time*: unaffected — the gate sits before checkout/deposit creation; an in-progress order continues under the unchanged guard/webhook/activation machinery.
  - *Branches created just before deploy under the uncapped stub*: left as-is; no data fix removes branches. A trial company that ends up with >1 branch because of the deploy window is an accepted pre-existing state (recorded in the PR), not auto-cleaned.
- **Operational recovery hooks preserved**: sys-control review/settle paths, return-path re-check and the webhook's settled-row immobility remain the recovery surfaces for any money question (OD-12, unchanged).

## Compatibility

- **PR #524 (`owner-ui-register-settings`)**: touches register/settings UI in parallel. This plan's UI work is confined to `/account` surfaces listed in D5 and adds no register/settings files; if the debate or diff review finds overlap, the PM sequences the merges and this plan re-bases — escalated before code, not after (FR-018).
- **`0192` migration window**: zero-migration design; no `drizzle/` change and no slot claim; `npm run validate:migrations` must stay green with the in-flight chain.
- **Existing consumers**: `GET /api/account/companies` response shape unchanged (sites page and overview depend on it); the eligibility read is a new endpoint, not a shape change. `GET /api/branches` and `POST /api/branches` contracts unchanged except the new refusal code path on POST.

## Risks

| # | Risk | Mitigation |
| --- | --- | --- |
| R-1 | `subscriptions` readability inside the tenant-scoped transaction of `checkBranchAllowance` (RLS scoping of billing tables differs per table). | Task T021 verifies the read under `withTenantTransaction` first; if unreadable there, the allowance reads via the documented privileged reader inside the same transaction without breaking the lock order — decided at plan debate, before code. |
| R-2 | Race between webhook-applied upgrade and second-company creation produces a refused request the owner just saw pass in the UI. | Acceptable and specified (EC-6): the server recomputes at submit; the UI re-fetches eligibility on dialog action. |
| R-3 | Grandfathered multi-company accounts behave unexpectedly (e.g., one trial + one paid via older flows). | The gate is per-owned-company on `isPaid` (not "the first company" specifically); tests include the mixed portfolio fixture (EC-4). |
| R-4 | Dialog shown twice (card + form) feels redundant. | Specified deliberately (FR-006): the form page must render the same blocked state for deep links; the dialog is one component reused. |
| R-5 | PR #524 merge conflicts on `/account`. | FR-018 + PM sequencing; UI slice S5 starts last. |
| R-6 | Gate added to deposit path delays admin approval flows. | Deposits for `subscriptionId` (the upgrade itself) are never gated (FR-004); only pending-company deposits are. |
| R-7 | Trial-credit-built company classified wrongly by the gate. | A-1 fixes the source of truth to `isPaid`; EC-3 test covers the credit-built trial company. |

## Workload and contention checks

Small surface; the only load-bearing checks are the race pairs of US6 (`.pg.test.ts`, K2): two second-company creations; create-vs-upgrade webhook; branch-cap race on the advisory lock; checkout-vs-sys-control approval. Each runs with two writer sessions and one observer, both acquisition orders, zero deadlocks expected, and is documented in the tasks.
