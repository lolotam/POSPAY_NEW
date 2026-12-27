---
description: "Owner companies and branches — future execution backlog (implementation NOT authorized yet)"
---

# Tasks: Owner companies and branches (036)

**Input**: [spec.md](spec.md), [plan.md](plan.md), [data-model.md](data-model.md), [contracts/api.md](contracts/api.md).
**Prerequisites**: This is a future execution backlog. **No task authorizes implementation.** Phase 0 gates (T001–T004) must close first: decision record D-02 through D-06, `/speckit-analyze`, the cross-family plan debate, the independent test author assignment and PM integration (Heavy tier per [docs/delivery-pipeline.md](../../docs/delivery-pipeline.md) and the 2026-12-27 PM instruction).
**Tests**: Reproduce every refusal before it is implemented (constitution III). PGlite by default; `.pg.test.ts` on local disposable PostgreSQL 18 only for the US6 races (K2). The independent test author — a model family distinct from the implementer, separate session — owns all test files, regressions and the failure/success proof; the implementer owns production code only.
**Organization**: [P] = parallelizable within its phase after prerequisites. [US#] = the user story the task serves. File paths are repository-relative. Every task ends with an explicit verification command or observable.
**Baseline**: commit `4d9e419c311712199808fca6b221a3ca5fecbfa8` (verified evidence base; the worktree was stale at phase start).

## Phase 0 — Gates (nothing else may start)

- [x] **T001** [US1] Product decisions and preserved policies recorded on 2026-12-27 in spec.md D-02 through D-06. The owner explicitly permits a separate new subscription without renewing an expired paid company.
- [ ] **T002** Run `/speckit-analyze` on this package; resolve every inconsistency it reports against [spec.md](spec.md). *Verify: analysis report stored beside this tasks file with zero unresolved blockers.*
- [ ] **T003** Cross-family plan debate on this plan (Heavy): implementer-family-independent reviewers debate D4 serialization, R-1 (RLS readability inside `checkBranchAllowance`) and slice boundaries; objections resolved before S1. *Verify: debate record with each objection and its resolution.*
- [ ] **T004** PM integration: name the implementer, the independent test author (different family, separate session) and the review pair (both outside the implementer's family); record them here. *Verify: names/IDs present in this file or the PR description.*

## Phase 1 — Server eligibility (S1)

- [ ] **T010** [US1] Red tests first (test author): for a trial-owned account, `POST /api/account/companies`, `POST /api/account/pending-companies`, checkout and deposit with a pending target, and a second-branch POST each fail with the contract refusal of [contracts/api.md](contracts/api.md) and assert **zero rows written** (pending_companies, gateway_transactions, payment_deposits) and zero credits consumed. *Verify: `npx jest` red on the unmodified code.*
- [ ] **T011** [P] [US2] Eligibility module under `src/lib/billing/` per plan D1: `ownedCompanies`, `unpaidTrialExists`, `mayStartCompany`, `currentCosts` — reading `account_tenants`/`subscriptions`/`subscription_plans` only; `isPaid` decides paid-ness (A-1); costs per data-model derived table (snapshot vs plan price). *Verify: unit tests cover snapshot-paid, trial, credit-built-trial, locked, and zero-company accounts.* Include D-03 and unresolved subscription tests.
- [ ] **T012** [P] [US1] `GET /api/account/companies/eligibility` route implementing the [contract](contracts/api.md) shape, superadmin reason included. *Verify: request tests for each `reason`; two-tenant fixture proves company B never appears.* Fail closed for unresolved subscriptions. See data-model.md fields subscriptions.isPaid, subscriptions.subscribedPriceYearly, accountTenants.accountId and accountTenants.isOwner.
- [ ] **T013** [P] [US1] Green tests for T010 refusals (test author) once T011/T012 land. *Verify: `npx jest` green; zero-row assertions unchanged.*

## Phase 2 — Creation and payment gates (S2, S3)

- [ ] **T020** [US1] `POST /api/account/companies`: wrap Flow B in a transaction that locks `accounts` `FOR UPDATE` first, evaluates the gate inside, refuses `403 COMPANY_UPGRADE_REQUIRED` before the pending insert; Flow A checks untouched. *Verify: contract tests US1-3, EC-1, EC-2, EC-3; race test US6-1 (two simultaneous second-company creations — one outcome, no deadlock, `.pg.test.ts`).*
- [ ] **T021** [US3] Verify R-1 first: prove the subscription read works under `withTenantTransaction` for the allowance; if RLS blocks it, take the debated privileged-reader route from T003 before writing the body. *Verify: a small PGlite probe committed with its result recorded in the PR.* No unlocked privileged fallback and no widening tenant privileges.
- [ ] **T022** [P] [US1] `POST /api/account/pending-companies`: same account-locked gate before insert; cap 5 and 7-day expiry preserved. *Verify: contract test US1-4; cap test with 5 seeded pendings.*
- [ ] **T023** [P] [US2] `POST /api/billing/checkout`: gate on `pendingCompanyId` targets only, positioned after target-ownership validation and before `guardPendingCheckout`; `subscriptionId` targets never gated. *Verify: contract tests N-4/N-5 order checks; regression: `billing-gateway.pglite.test.ts`, `d6-yearly-plan-billing.pglite.test.ts`, `reserved-slug-checkout.test.ts` all green.* Require a confirmed server quote for new online company purchases and test PRICE_CHANGED. Revalidate in each locked creation branch of the guard before reserving money.
- [ ] **T024** [P] [US2] `POST /api/account/payments`: gate on `pendingCompanyId` targets only, before the deposit insert; `subscriptionId` targets never gated. *Verify: contract test N-5; regression: `reserved-slug-deposit.test.ts`, `deposit-expectation.pglite.test.ts` green.* Preserve historical manual deposit acceptance and use an account-locked transaction, including the insert.
- [ ] **T025** [US6] Race suite `.pg.test.ts`: create-vs-upgrade webhook (US6-2) and checkout-vs-sys-control approval (US6-3) on one pending company — one winner, no deadlocks, no double activation, no lost funds. *Verify: both orders run green; `lock-order.test.ts` still passes (SC-7).* Include simultaneous account creation and pending payments during upgrade or expiry, with two PostgreSQL sessions.

## Phase 3 — Branch allowance and account-scoped branches (S4)

- [ ] **T030** [US3] Red tests: trial company second-branch refusals on both surfaces, `SUBSCRIPTION_UNRESOLVED` fail-closed, race pair on the advisory lock (US3-4, `.pg.test.ts`). *Verify: red.*
- [ ] **T031** [US3] Implement `checkBranchAllowance` per plan D3 (count under `lockHierarchy`; unpaid → `BRANCH_UPGRADE_REQUIRED`; paid → uncapped; unreadable → fail closed). *Verify: T030 green; `operations.pglite.test.ts` and `handler-enumeration.test.ts` regressions green.*
- [ ] **T032** [P] [US4] `GET /api/account/companies/[id]/branches` per [contract](contracts/api.md): owner-membership verification both sides, `allowance` state, no scope widening. *Verify: contract tests incl. N-11 (non-owner 403/404) and a two-tenant fixture.*
- [ ] **T033** [P] [US4] `POST /api/account/companies/[id]/branches` per [contract](contracts/api.md): same schema, `lockHierarchy` first, allowance, code uniqueness, broadcast; `TENANT_LOCKED` for locked tenants. *Verify: contract tests N-7, N-14, `BRANCH_CODE_TAKEN` 409, success 201; isolation fixture.*
- [ ] **T034** [US6] Branch-cap race suite (two concurrent creations on a one-branch trial company): exactly one success, one `BRANCH_UPGRADE_REQUIRED`, zero deadlocks. *Verify: green in both acquisition orders.*

## Phase 4 — `/account` presentation (S5)

- [ ] **T040** [US1] "Add Company" affordances in `src/app/account/page.tsx` (four verified link sites) become eligibility-checking buttons: allowed → `/account/companies/new`; gated → localized dialog before navigation, before form fields, before any write request. *Verify: component tests ar/en; no POST fired from the dialog (US1-1, N-1).*
- [ ] **T041** [P] [US1] Blocked state on `/account/companies/new` when deep-linked while gated (FR-006); form unchanged when allowed. *Verify: component tests US1-2/N-2.*
- [ ] **T042** [P] [US2] Upgrade dialog rendering `currentCosts` (both costs, each with currency, separately, before payment; FR-007) with CTA to `/account/subscription/[tenantId]`; no client-side amounts, no invented numbers. *Verify: component tests assert rendered values equal the server payload.*
- [ ] **T043** [P] [US3] Branch dialog variant for `BRANCH_UPGRADE_REQUIRED` wired into both the `/account` card flow and the dashboard refusal path (`src/app/c/[slug]/settings/branches/page.tsx` behavior otherwise unchanged). *Verify: component tests US3-1/US3-2.*
- [ ] **T044** [US4] `/account` company cards first; expanding a card reveals its branch cards (owner memberships only) via T032 endpoint; inline creation via T033. *Verify: component tests US4-1/US4-2; 390/820/1024/1440 × ar/en screenshot pass, no horizontal scroll, ≥44 px targets.*
- [ ] **T045** [P] [US5] Pending-request cards on `/account` per US5 and the [contract](contracts/api.md) i18n block: accurate states, per-state actions, gated pending shows blocked state (D-02), nothing deleted or re-created (FR-011). *Verify: component tests for all four states + blocked state (US5-1…US5-4).* Implement and test the opt-in owner history read, preserving the default active-only response. Derive display status on the server from pendingCompanies.status and pendingCompanies.expiresAt, and whitelist public fields.
- [ ] **T046** [P] [US4/OD-15] i18n: all new keys in `messages/ar/account.json` + `messages/en/account.json`; key-parity test; RTL/LTR checks. *Verify: parity test green; locale tests in `src/app/account/**/__tests__` green.*

## Phase 5 — Verification and review readiness (S6)

- [ ] **T050** [US6] Full negative matrix of [contracts/api.md](contracts/api.md) (N-1…N-14) executed and green (test author owns these files). *Verify: jest run listing every N-id.*
- [ ] **T051** [US2] Money regression sweep: `billing-gateway`, `d6-yearly-plan-billing`, `wallet-reservations`, `deposit-expectation`, `plan-expiry`, `sys-control-gateway-transactions` suites green unmodified. *Verify: jest output recorded in the PR.* Verify D-03 with an expired paid first company and one new target. Confirm no lock, date, balance or billing changes to the old tenant.
- [ ] **T052** Four gates on the combined revision: `npx tsc --noEmit --incremental false -p .`, `npx eslint .` (0 errors), `npm run validate:migrations` (chain untouched — zero-migration proof), `npx jest --ci`. *Verify: actual outputs in the PR, failures named, `Not verified:` omissions listed.*
- [ ] **T053** [P] [US4/OD-15] Privacy sweep: refusals carry only stable codes; logs contain no emails/tokens/provider references; eligibility payload contains no foreign-company data. *Verify: targeted tests + code review note.*
- [ ] **T054** Traceability review against [acceptance.md](acceptance.md): every OD/FR maps to a closed task and a passing test; gaps reopen tasks instead of being waived. *Verify: matrix fully ticked with test IDs.*
- [ ] **T055** Dual independent cross-family `--read-only` review on the combined revision (both reviewers outside the implementer's family), one shared round, findings merged and fixed together; implementer never commits (lead commits; PM numbers any future migration and merges). *Verify: review dispositions recorded per pipeline.*

## Out of scope (explicit non-goals)

- No schema migration, no `drizzle/` change, no slot claim during `0192` (OD-16).
- No new pricing fields, no plan tiers, no wallet changes, no sys-control capability change (OD-5, OD-11).
- No change to register/settings files owned by PR #524; conflicts escalate to the PM before code (FR-018).
- No import-path changes: verified none create companies or branches (EC-12).
- No auto-cleanup of branches created under the uncapped stub before deploy (plan recovery section).
