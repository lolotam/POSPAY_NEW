# Feature Specification: Owner companies and branches (retained delivery slot 036)

**Feature branch**: `T3-CODE/owner-companies-and-branches-trial`
**Created**: 2026-12-27
**Status**: T001–T004 verified on 2026-12-27. The [adjudication record](analysis.md) releases T010–T013 only. All writes, pending history and UI remain gated.
**Input**: Owner decisions of 2026-12-27, summarized below. Baseline code was read at `4d9e419c311712199808fca6b221a3ca5fecbfa8` at intake; the implementation baseline is `e1abd3478` (same relevant code as the Stage-1/Stage-2 review evidence `b7fbcb639`).

The business need: a PosPay owner runs several businesses and must keep each one as its own isolated company, while the platform keeps one honest money story per company. Today an account's first company is free for one trial month (`FREE_TRIAL_MONTHS = 1`, `src/app/api/account/companies/route.ts`), any further company is created only as a hidden `pending_companies` row the moment the owner submits the form — before the owner has agreed to any price — and the branch-count hook `checkBranchAllowance` is an uncapped stub (`src/lib/branches/service.ts:298`). This spec turns those behaviors into the owner's 2026-12-27 rules: one owned company with one branch during the trial month, a localized upgrade dialog *before* any details are entered or any hidden record is written, an upgraded first company before a second company may start, a distinct yearly subscription per company, both real current costs shown with their currency before any payment, free unlimited branches for paid companies, and company-first branch management on `/account`.

## Product decisions and engineering constraints (2026-12-27)

OD-1 through OD-10 summarize the owner requirements. OD-11 through OD-16 are PM integration constraints. D-03 below records the later explicit exception for a previously paid company.

| ID | Decision |
| --- | --- |
| OD-1 | The first trial month allows ONE owned company with ONE branch. |
| OD-2 | Clicking "add company" before upgrading shows the localized upgrade dialog BEFORE entering details or creating a hidden pending record. |
| OD-3 | The first company MUST be upgraded before starting the second. |
| OD-4 | The second company requires its own distinct annual subscription. |
| OD-5 | Show both real current costs, with currency, separately, BEFORE payment. No invented pricing. No double charging. No automatic new subscription. |
| OD-6 | Paid companies get branches without additional fees. |
| OD-7 | Adding a branch during the trial shows the relevant upgrade dialog. |
| OD-8 | Company cards come first on `/account`; clicking a card reveals that company's branch cards and branch creation. |
| OD-9 | The owner can create branches from `/account` and from the company dashboard. |
| OD-10 | Ordinary users see authorized branches only. |
| OD-11 | Preserve current admin permissions and read-only/support scopes. Never grant a new sys-control override. |
| OD-12 | Cover all server paths and aliases: account companies POST and pending-companies POST, account payments, billing checkout, old pending checkout, status recheck, settled callbacks/retries, branch service `checkBranchAllowance`, default bootstrap, activation, imports if any. |
| OD-13 | Preserve credits, invited vs owned memberships, expiry, existing paid accounts and historical pending data. Make previous hidden requests visibly recoverable with accurate state. |
| OD-14 | Specify transactional concurrency serialization across simultaneous creation and plan changes. Keep money, idempotency, authorization and tenant isolation safe; never lose funds. |
| OD-15 | Include negative examples, mobile ar/en, no log/PII leakage, and a test matrix. |
| OD-16 | Stay compatible with the parallel UI PR #524 (`owner-ui-register-settings`) and the deployed `0192` migration. Claim no migration slot. |

## User Scenarios & Testing *(mandatory)*

### User Story 1 - US1 A trial owner is told the price before anything happens (Priority: P1)

As a trial owner, I want the platform to tell me — in my language — what the yearly plan costs before I type any company detail, so that no hidden request is ever created for a plan I did not agree to buy.

**Why this priority**: This is the trust boundary of the whole feature: today the form silently writes a `pending_companies` row (`status: 'pending_payment'`, `src/app/api/account/companies/route.ts` Flow B) before any consent. Owner decisions OD-2 and OD-3 forbid that.

**Independent Test**: Register a fresh account, create the trial company, then click every "add company" affordance on `/account` in ar and en. Verify a localized dialog with the real plan price and currency appears before any navigation to the form, that no `pending_companies` row exists afterwards, and that a direct API call and a deep link to the form produce the same refusal and the same dialog — with zero rows written and zero provider calls made.

**Acceptance Scenarios**:

1. **Given** an account with one trial company, **When** the owner clicks "Add Company" on `/account`, **Then** a localized (ar/en) upgrade dialog opens on `/account` itself, before any navigation to `/account/companies/new`, before any form field is shown and before any request that writes. **When** the owner confirms they want to proceed, **Then** and only then the form opens.
2. **Given** the same trial account, **When** the owner deep-links to `/account/companies/new` directly, **Then** the page renders the same localized blocked state instead of the form, and submitting is impossible client-side and refused server-side.
3. **Given** the same trial account, **When** `POST /api/account/companies` is called directly with a valid body, **Then** the server refuses with HTTP 403 and stable code `COMPANY_UPGRADE_REQUIRED` before any write: no `tenants` row, no `pending_companies` row, no `account_subscription_credits` consumption, no provider call.
4. **Given** the same trial account, **When** `POST /api/account/pending-companies` is called directly with a valid body, **Then** the server refuses with HTTP 403 and code `COMPANY_UPGRADE_REQUIRED`, and the pending count stays unchanged.
5. **Given** a fresh account that owns no company and has not used its trial, **When** the owner clicks "Add Company", **Then** the form opens directly with no upgrade dialog (OD-2 blocks only *before upgrading*).

### User Story 2 - US2 The second company starts only after the first is upgraded, on its own subscription (Priority: P1)

As an owner whose first company is upgraded, I want to start a second company with its own distinct yearly subscription, seeing both companies' real current costs with their currencies separately before I pay, so that I am never charged twice and nothing is ever subscribed automatically.

**Why this priority**: OD-3, OD-4 and OD-5 are the money rules of the feature. The existing checkout/deposit/activation money paths (verified at the base commit) must keep their single-target, idempotent behavior while the new gate sits in front of them.

**Independent Test**: Take an account with one upgraded (paid) company. Start the second company, inspect the pre-payment screen (both costs, both currencies), complete a card checkout and separately complete a bank-deposit activation for a third setup. Assert each payment targets exactly one pending company, that the activated second company carries its own subscription (`isPaid = true`, yearly), that the first company's subscription row is untouched, and that a replayed webhook and a repeated checkout change nothing a second time.

**Acceptance Scenarios**:

1. **Given** an account whose only owned company is paid (`isPaid = true`), **When** the owner starts a second company, **Then** the pre-payment view shows two costs, each with its own currency label: the first company's historical yearly price and the second company's current plan price — both read from the server (plan table and subscription snapshot), never invented client-side.
2. **Given** the second company's pending row in `pending_payment`, **When** the owner pays by card, **Then** `POST /api/billing/checkout` creates exactly one `gateway_transactions` row targeting that `pendingCompanyId` alone, in the platform billing currency (`KWD`, 3 decimals), and activation creates the second company with its own subscription row (`billingCycle: 'yearly'`, `isPaid: true`) — the first company's subscription is never renewed, extended or re-priced by this payment.
3. **Given** the same pending row, **When** the owner pays by bank deposit instead, **Then** `POST /api/account/payments` records one deposit targeting that pending company alone, and the sys-control approval activates it through the same `activateCompanyFromPending` transaction — one company, one subscription, once.
4. **Given** a checkout already in progress for a pending company, **When** the owner (or a second tab) starts another checkout for the same target, **Then** the existing pending-checkout guard answers with its existing 409 bodies (`paymentInProgressBody`, `paymentAlreadyReceivedBody`, `paymentReceivedNotAppliedBody`) and no second order row is written.
5. **Given** a webhook that arrives twice for the same settled payment, **When** both deliveries are processed, **Then** the company is activated exactly once and the second delivery changes nothing (settled rows never move again).

### User Story 3 - US3 A paid company grows branches for free, a trial company sees the upgrade dialog (Priority: P1)

As an owner, I want branches of a paid company to be free and unlimited, and a trial company's second-branch attempt to show the upgrade dialog, so that the branch count always follows the money state of the company.

**Why this priority**: OD-1, OD-6 and OD-7 decide where the trial cap lives: `checkBranchAllowance` (`src/lib/branches/service.ts:298`) is the existing, already-called hook on every branch write (`src/app/api/branches/route.ts:196`).

**Independent Test**: For a trial company, count active branches (exactly 1, the default `MAIN` branch from `createCompanyHierarchy`), attempt a second branch from both `/account` and the company dashboard, and assert the localized upgrade dialog with refusal code `BRANCH_UPGRADE_REQUIRED` and no inserted row. Then upgrade the company, add branches from both surfaces, and assert every creation succeeds with no fee, no dialog and no new charge.

**Acceptance Scenarios**:

1. **Given** a trial company with its default branch, **When** the owner adds a second branch from the company dashboard (`/c/[slug]/settings/branches`), **Then** `POST /api/branches` refuses with HTTP 403 and code `BRANCH_UPGRADE_REQUIRED`, and the UI shows the localized upgrade dialog for that company. No `branches` row is inserted.
2. **Given** the same trial company, **When** the owner adds a branch from the new `/account` company card, **Then** the new account-scoped branch endpoint refuses with the same stable code and the same dialog.
3. **Given** a paid company, **When** the owner adds any number of branches from either surface, **Then** every creation succeeds, the paid company is charged nothing extra, no dialog appears, and no new subscription, invoice or pending row is created (OD-6).
4. **Given** two concurrent branch creations on a trial company that has exactly one active branch, **When** both requests run inside separate transactions, **Then** both are refused with `BRANCH_UPGRADE_REQUIRED` and the original branch is unchanged — the count is read under the tenant hierarchy advisory lock, so the check and the insert are serialized (OD-14).
5. **Given** a company whose subscription row cannot be read at allowance time, **Then** the check fails closed with code `SUBSCRIPTION_UNRESOLVED` and no branch is created.

### User Story 4 - US4 /account puts companies first and branches one click away (Priority: P1)

As an owner with several companies, I want `/account` to lead with my company cards, and each card to open its branch cards and branch creation, so that I manage every business from one screen on my phone.

**Why this priority**: OD-8 and OD-9 define the new information architecture of `/account`. The data already exists (`GET /api/account/companies` returns memberships with subscription and usage; `GET /api/branches` exists behind a company session), so the work is presentation plus one new account-scoped branch surface.

**Independent Test**: Render `/account` at 390, 820, 1024 and 1440 px in ar (RTL) and en (LTR) for an owner with two companies and multiple branches. Verify company cards lead, each expands to its own branch cards, creation works from the card and from the dashboard, and nothing of another company leaks into an expanded card.

**Acceptance Scenarios**:

1. **Given** an owner with two companies, **When** `/account` loads, **Then** company cards are the first content (above any other sections), each showing the company name, business type, plan state (trial/paid/locked) and — expanded — that company's branch cards with a branch creation affordance (OD-8).
2. **Given** an expanded company card, **When** the owner adds a branch inline, **Then** the branch appears under that company only, and the same rule set (OD-1/OD-6/OD-7) applies as on the dashboard.
3. **Given** a phone width of 390 px in Arabic, **When** the cards and the upgrade dialog render, **Then** there is no horizontal page scroll, touch targets are at least 44 px, and every string comes from `messages/ar/account.json` (no hard-coded text, Latin digits, Gregorian dates).
4. **Given** a non-owner (invited) member, **When** they open `/account`, **Then** company cards render as today (they see the company they belong to), branch management affordances are not shown to them, and inside the company dashboard they keep seeing exactly their authorized branches (OD-10) — no new permission is granted anywhere (OD-11).

### User Story 5 - US5 Previous hidden requests become visible with accurate state (Priority: P2)

As an owner who clicked through the old flow, I want the pending company requests the old UI hid to be visible on `/account` with their true state, so that I can pay, wait, or start again without losing anything I already asked for.

**Why this priority**: OD-13 requires visible recovery of historical `pending_companies` rows. The data and the read API already exist (`GET /api/account/pending-companies`, `GET /api/account/pending-companies/[id]`); today `/account` does not present them.

**Independent Test**: Seed an account with one pending request in each state (`pending_payment`, `pending_approval`, `rejected` with reason, `expired`). Open `/account` in ar and en. Verify each request renders with its accurate state and the correct action, that no state lies (an expired request never offers "pay"), and that paying a `pending_payment` request goes through the unchanged, gated payment paths.

**Acceptance Scenarios**:

1. **Given** a `pending_payment` request, **When** it renders on `/account`, **Then** it shows the company name, business code, the real plan price with currency, the expiry date, and a "complete payment" action that uses the existing checkout/deposit paths for that pending company alone.
2. **Given** a `pending_approval` request (bank deposit submitted), **Then** it renders "waiting for review" with no payment button — including after its creation window has elapsed. **Given** a `rejected` request, **Then** it renders the stored customer-safe rejection reason (`rejectionReason`) with no payment button. **Given** an `expired` request **without** linked money, **Then** it renders "expired" with a "start again" action that is itself subject to the US1 gate. **Given** an expired request **with** in-flight, needs-review or deposited money, **Then** it renders the accurate reconciliation state (`reconciliationState`, plus `recheckOrderRef` for in-flight money) and never offers a second payment — the existing recovery and support surfaces stay reachable, with no expiry extension, no auto-settlement and no additional charge (P0-5).
3. **Given** an account with a trial first company and a historical `pending_payment` request for a second company, **When** the owner tries to complete that payment, **Then** the payment paths refuse with `COMPANY_UPGRADE_REQUIRED` (OD-3 applies to completing a second company's start), the request stays visible with an accurate "blocked: upgrade the first company first" state, and no money is taken. *(See decision D-02.)*
4. **Given** the same account, **When** the first company is upgraded, **Then** the historical request becomes payable again with its original details — it is never deleted or silently re-created.
5. **Given** any expired pending, **When** a new checkout or deposit targets it, **Then** the server refuses `400 PENDING_COMPANY_EXPIRED` after allowing prior open transactions to reconcile: no row, no charge, no date change (P0-5).

### User Story 6 - US6 Money and isolation hold under simultaneous creation and plan changes (Priority: P1)

As the platform, I need simultaneous company creations, upgrades, renewals and admin approvals to serialize safely, so that money is taken at most once per plan, no funds are lost, and no tenant's data crosses another's.

**Why this priority**: OD-14. The billing lock order exists and is test-enforced (`BILLING_LOCK_ORDER`, `src/lib/billing/lock-order.ts`, read by `src/lib/billing/__tests__/lock-order.test.ts`); the new gates must join it, not fight it.

**Independent Test**: Run the concurrent pairs — two second-company creations, create-vs-upgrade webhook, branch-cap race, checkout-vs-sys-control approval on the same pending company — on a real local Postgres (`.pg.test.ts` per constitution K2) and on PGlite where the race is reproducible. Assert the permitted outcomes for each fixture (zero winners at the trial cap, at most one writer per payment), zero deadlocks, zero double charges, zero lost activations, and no cross-tenant read or write in two-tenant fixtures.

**Acceptance Scenarios**:

1. **Given** two simultaneous `POST /api/account/companies` calls from an account whose first company is paid, **When** both pass validation, **Then** both create pending rows (cap 5) or one refuses on the cap — and neither bypasses the gate; with the first company still trial, exactly zero pending rows are created and both calls refuse `COMPANY_UPGRADE_REQUIRED`.
2. **Given** a webhook applying a first-company upgrade while a second-company creation runs, **Then** both serialize on the account row (`accounts` first in `BILLING_LOCK_ORDER`): the creation either sees the pre-upgrade state and refuses, or the post-upgrade state and proceeds — never a torn read, never a lost activation.
3. **Given** simultaneous checkout and sys-control approval for the same pending company, **Then** the existing guards hold: the payment is applied exactly once, the loser sees `already_received`/`payment_received_unapplied` semantics, and no second subscription is minted (`activateCompanyFromPending` locks the pending row `FOR UPDATE` and refuses `ALREADY_PROCESSED`).
4. **Given** any new or changed path, **Then** every read it depends on for money or gating happens under the lock that `BILLING_LOCK_ORDER` prescribes (`accounts` → `subscriptions` → `tenants` → `pending_companies` → `gateway_transactions` → `payment_deposits`), and the source-reading lock-order test still passes.
5. **Given** a simultaneous card checkout and bank deposit on the same pending company — and two concurrent deposits — **Then** at most one funding artifact is created in every ordering and direction, with zero deadlocks (P0-2).

### Edge Cases

- **EC-1 Super admin**: an account with `isSuperAdmin = true` can never create companies (existing 403 preserved) — the gate must not turn that refusal into an upgrade dialog.
- **EC-2 Trial used, no usable credit, no company** (deleted company, trial credit exhausted): the account is routed to Flow B (pending) exactly as today; the gate does not change first-company eligibility rules, it only adds the owned-trial blocker on top.
- **EC-3 Usable deletion credit**: an account with `trialUsedAt` and a usable credit rebuilds a company through Flow A and spends the credit (`trial` or `paid` type) exactly as today; the gate never consumes or blocks the credit itself. A credit-built company that is `trial` counts as an unpaid trial company for the OD-3 gate afterwards.
- **EC-4 Legacy multi-company accounts**: accounts that already own several paid companies (grandfathered) keep them untouched; the gate evaluates future creations only.
- **EC-5 Previously paid company lapses**: An expired or past-due company with confirmed prior payment does not require renewal before opening a new company. Keep all restrictions and dates on the old tenant. Only the new annual subscription is payable. A never-paid trial remains subject to OD-3.
- **EC-6 Trial expiry mid-flow**: a trial company that expires while its owner is filling the second-company form gets the gate result recomputed server-side at submit time; a dialog shown earlier never grants a pass the server refuses.
- **EC-7 Pending row expires (7 days)**: the historical `expiresAt` semantics are preserved; a gate refusal does not extend or refresh any expiry.
- **EC-8 Branch deactivation**. Count active branches only. This feature provides no reactivation endpoint. A future reactivation path must enforce the same allowance under the hierarchy lock.
- **EC-9 Reserved business codes**: the existing reserved-slug and slug-taken refusals (on both creation paths and on checkout/deposit) keep their codes and precede the upgrade gate only in evaluation order where the gate must not leak state; both run before any write.
- **EC-10 Gateway unavailable**: the card-payment-unavailable 503 path (`CARD_PAYMENT_UNAVAILABLE`) is unchanged; the gate refusal happens before any connector resolution order decision is surfaced to the user.
- **EC-11 Locked company sessions**: a locked tenant cannot log in, so branch creation from the company dashboard is unreachable; branch creation from `/account` for a locked tenant is refused with the tenant-lock state, not with an upgrade dialog that would promise a fix it cannot deliver.
- **EC-12 Imports**: verified at the base commit — the only import surfaces are generic row imports (`src/app/api/import/*`), vehicle imports and bank-statement imports; none create companies or branches. No import path needs a gate. (OD-12 answered: none.)

## Requirements *(mandatory)*

### Functional Requirements

**Gate (server authority — the dialog is UX, the server is law)**

- **FR-001** `POST /api/account/companies` MUST refuse with HTTP 403 and stable code `COMPANY_UPGRADE_REQUIRED` — before any row is written and before any provider or connector call — when the account owns at least one company whose subscription is unpaid (`isPaid = false`, i.e. `status = 'trial'` or a trial-credit-built company). Ownership counts `isOwner = true AND isActive = true` memberships only — invitations never count as ownership and never confer or block trial/credit eligibility beyond the account's own anti-abuse state (D-04). An owned company with no subscription row, or an unreadable plan/currency, refuses `403 SUBSCRIPTION_UNRESOLVED` instead of qualifying as free or paid (fail closed, P0-6). (OD-1, OD-2, OD-3)
- **FR-002** `POST /api/account/pending-companies` MUST enforce the same refusal under the same conditions, before inserting any `pending_companies` row, and its count cap (5) and 7-day expiry are preserved. (OD-2, OD-3, OD-13)
- **FR-003** A new eligibility read (`GET /api/account/companies/eligibility`) MUST return, for the signed-in account: whether a company may be created now, the machine reason when not (`none`, `upgrade_required`, `superadmin`, `subscription_unresolved`), per owned company its literal historical paid snapshot (`historicalPaidAmount`/`historicalCurrency` — `null` when `subscribedPriceYearly` is null, never fabricated) and, only for unpaid companies, the current `upgradeQuote` from the plan table, plus the next company's authoritative quote with `planVersion` (`nextCompanyCost`, `null` when unresolved) and the derived `nextCompanyFlow` (`trial`/`credit`/`paid`/`null` — covering D-04 and EC-2/EC-3) — every amount and currency read server-side via a `LEFT JOIN subscriptions` that fails closed on missing rows, never computed or invented by the client. Historical values are informational only, never payment instructions. (OD-5, P0-3, P0-6)
- **FR-004** The payment entry paths MUST refuse a second-company target that fails the gate before any **new** money commitment, without ever stranding money a provider already took (P0-1): target and ownership validation precedes connector resolution; with no open or unapplied money on the target, `POST /api/billing/checkout` and `POST /api/account/payments` refuse `COMPANY_UPGRADE_REQUIRED` (checkout additionally `409 PRICE_CHANGED` on a stale quote confirmation) **before** connector resolution; with open or unapplied money, the existing guard recovery (`already_received` / `payment_received_unapplied`) runs first and the gate applies only to new commitments inside the locked creation branches. A new payment on an expired pending is refused `400 PENDING_COMPANY_EXPIRED` after recovery (P0-5). Pending-target deposits run in one account-locked transaction that refuses a second funding artifact (P0-2). `subscriptionId` targets are never gated — that is the upgrade itself. (OD-3, OD-5)
- **FR-005** `checkBranchAllowance(tx, tenantId)` MUST refuse a second active branch while the tenant's subscription is unpaid (`isPaid = false`) with stable code `BRANCH_UPGRADE_REQUIRED`, MUST allow unlimited branches with no additional fee when `isPaid = true`, and MUST fail closed with `SUBSCRIPTION_UNRESOLVED` when the subscription state cannot be read. The count is read under the tenant hierarchy advisory lock, after `lockHierarchy` and before any insert, with a mandatory explicit `eq(subscriptions.tenantId, tenantId)` predicate. The refusal is a dedicated allowance error mapped to HTTP 403 with `{ error, code, reason }` on both surfaces; existing hierarchy conflicts keep HTTP 409 (P0-4). (OD-1, OD-6, OD-7, OD-14)

**Presentation (localized, mobile-first)**

- **FR-006** Every "Add Company" affordance on `/account` MUST evaluate eligibility first and open the localized upgrade dialog before navigating to `/account/companies/new`, before any form field renders and before any request that writes. The form page itself MUST render the same localized blocked state when deep-linked while gated. No hidden pending record is ever created by the dialog or the form while gated. (OD-2)
- **FR-007** Before collecting details or requesting payment for a second company, show both yearly costs separately with server-provided currency. Label the amount due now, and the new annual charge due separately. For an already paid company label its snapshot as historical, never as a renewal invoice. An expired paid company owes nothing as a condition of opening the new company. For a new online company checkout, refuse an unverifiable or changed price and request fresh confirmation. Preserve the existing historical price window for manual deposits.
- **FR-008** The second company's payment MUST go through the existing pending→activation money paths unchanged, producing its own distinct yearly subscription (`billingCycle: 'yearly'`, `isPaid: true`); no path may combine, renew, extend or re-price any other company's subscription as a side effect. (OD-4, OD-5)
- **FR-009** `/account` MUST present company cards as the first content; expanding a company card reveals that company's branch cards and its branch creation affordance (owner-only). Branch creation works from `/account` and from the company dashboard (`/c/[slug]/settings/branches`, unchanged behavior). (OD-8, OD-9)
- **FR-010** Ordinary (non-owner) users see only their authorized branches, exactly as scoped today; `/account` branch management is owner-only; no new permission is introduced and no sys-control capability is added or widened. Read-only/support scopes keep working unchanged. (OD-10, OD-11)

**Recovery and preservation**

- **FR-011** `/account` MUST render the account's historical pending company requests with accurate state and actions, classified server-side (FR-020): `pending_payment` → pay (subject to FR-004), `pending_approval` → waiting for review even after expiry, `rejected` → stored customer-safe reason, `expired` without linked money → expired with a re-start that re-runs the gate, and an expired request **with** in-flight, needs-review or deposited money → the accurate reconciliation state (`reconciliationState`, `recheckOrderRef` for in-flight) with no second-payment offer. Expiry is never extended, nothing is auto-settled, and no additional charge is ever requested for money already linked to a request (P0-5). (OD-13)
- **FR-012** The following are preserved bit-for-bit in behavior: deletion credits and the Flow A credit path (never consumed by the gate), invited vs owned membership semantics (`isOwner`, `invitedBy`), the expiry cron (trial lock `trial_expired`, paid grace/past-due/lock), existing paid accounts including grandfathered multi-company ones, the wallet top-up pause, the pending cap and expiry, the reserved-slug contract, and the super-admin refusal. (OD-13, OD-11)

**Money, concurrency, isolation**

- **FR-013** Every gate read that decides money outcomes MUST run inside the transactional discipline of `BILLING_LOCK_ORDER`: gating on company/pending creation serializes on the account row (`FOR UPDATE` on `accounts` first), and the branch allowance serializes on the tenant hierarchy advisory lock. No new lock order is introduced. (OD-14)
- **FR-014** Money invariants hold: amounts stored at scale 3 in the platform billing currency (`KWD`), server-computed totals, webhook/return idempotency unchanged, settled rows never move, no double charging, no automatic new subscription, and a gate refusal never takes, holds or reserves money. (OD-5, OD-14)
- **FR-015** Authorization and tenant isolation hold: the new account-scoped branch surface verifies owner membership and tenant identity on both sides of every read and write, keeps explicit tenant predicates under RLS-scoped transactions, and ships two-tenant PGlite tests proving no data crosses tenants. (OD-14)
- **FR-016** All new user-facing strings exist in both `messages/ar/account.json` and `messages/en/account.json` (and shared namespaces where the dialog is reused), render correctly in RTL and LTR, and the screens pass at 390, 820, 1024 and 1440 px with ≥44 px touch targets below 1024 px. (OD-15, constitution V)
- **FR-017** Error responses keep stable machine codes; server logs and error trails must not contain PII (account emails, tokens, provider addresses, bank references). Dialogs and cards show no personal data beyond the owner's own company names and states. (OD-15)
- **FR-018** The feature is zero-migration: no new or changed column, enum or table is required by this spec, no `drizzle/` file is added, and no migration slot is claimed. Compatibility with PR #524 (`owner-ui-register-settings`) is maintained by not touching register/settings screens that PR owns; any conflict discovered at implementation is escalated to the PM before code is written. (OD-16)

**Adjudication additions (2026-12-27, CD-4)**

- **FR-019** A new online company checkout MUST accept optional `confirmedAmount`/`confirmedCurrency`, validate them against the authoritative server quote before the account lock and again inside the locked creation branches, and refuse a stale quote with `409 PRICE_CHANGED` (body carries `currentPrice`) before initiating payment — zero rows written. The existing `matchAcceptableYearlyAmount` window and historical deposit evidence for offline transfers are preserved; no duplicate transfer is ever requested. (OD-5, D-05, P0-3)
- **FR-020** A read-only owner-scoped history mode (`GET /api/account/pending-companies?history=1` on the existing pending-companies GET; default response unchanged) MUST return a bounded page (`limit` ≤ 50) of account-owned non-approved requests with server-derived `displayStatus` and `reconciliationState` (`none|in_flight|needs_review|pending_deposit`), `recheckOrderRef` for in-flight money only, customer-safe refusal reasons only, and `Cache-Control: private, no-store` — merging the latest linked gateway/deposit state so an expired request with linked money never presents a second payment. (OD-13, P0-5)

### Key Entities

- **Account** (`accounts`) — the person who owns companies. Carries `trialUsedAt`, `isSuperAdmin`, wallet and credits. Unchanged.
- **Membership** (`account_tenants`) — the account↔company link with `role`, `isOwner`, `isActive`, `invitedBy`. The gate reads owned (`isOwner = true`, `isActive = true`) memberships; invited memberships never count as owned companies. Unchanged.
- **Company/Tenant** (`tenants`) — `plan` (`trial`/`basic`/`standard`/`premium`), `planExpiresAt`, `status`, `lockedAt`/`lockedReason`, `primaryOwnerId`, unique `slug`. Created by Flow A (trial/credit) or by activation. Unchanged.
- **Subscription** (`subscriptions`) — one per tenant: `status` (`trial`/`active`/`past_due`/`cancelled`/`locked`), `isPaid`, `subscribedPriceYearly`, `priceLockedAt`, `currentPeriodEnd`, `trialEndsAt`, `billingAccountId`. The single source of "paid vs unpaid" for the gate and the allowance. Unchanged.
- **Pending company** (`pending_companies`) — the hidden second-company request: `status` (`pending_payment`/`pending_approval`/`approved`/`rejected`/`expired`), `expiresAt` (7 days), `billingCycle` (`yearly`), slug and company details. Its *creation* becomes consent-gated; its lifecycle is unchanged.
- **Branch** (`branches`) — a site of a company: `code` unique per tenant, one default per tenant, `isActive`. Counted by the allowance; created via the shared hierarchy service. Unchanged schema.
- **Plan** (`subscription_plans`) — the single `standard` plan with `priceYearly` and `currency` (`KWD`). The source of "the second company's cost" and of every upgrade price shown. Unchanged.
- **Money rows** (`gateway_transactions`, `payment_deposits`, `account_subscription_credits`, `credit_transactions`) — untouched; the gate only refuses to let new ones be created while blocked.

### Clarified Decisions (recorded, with dates)

- **CD-1 (2026-12-27)**: OD-1 through OD-10 summarize product decisions. OD-11 through OD-16 specify implementation safeguards. D-03 supersedes any general renewal assumption.
- **CD-2 (PM, 2026-12-27)**: this slot is Heavy tier: full Spec Kit, rollout and recovery plan, cross-family plan debate before implementation, independent test author, dual independent cross-family `--read-only` review (docs/delivery-pipeline.md).
- **CD-3 (PM, 2026-12-27)**: base of record for this phase is commit `4d9e419c311712199808fca6b221a3ca5fecbfa8`; code references were verified there at intake.
- **CD-4 (PM adjudication, 2026-12-27)**: Stage-1/Stage-2 review items P0-1…P0-6 and P1-1…P1-5 accepted and resolved across these documents (disposition matrix in [analysis.md](analysis.md)); implementation baseline `e1abd3478` (parity `b7fbcb639`). Per the adjudication, S1 — the read-only eligibility endpoint with its bounded, independently startable tests — may start once its three contract points are locked (they are, by this documentation round); S2–S5 stay reserved until the PM confirms this round closes the remaining items. Gates T001–T004 in [tasks.md](tasks.md) still govern every slice; no implementation approval is claimed by the documents themselves.

### Recorded decisions (2026-12-27)

- **D-02 (OD-3)** Hold new payment attempts against an old unpaid pending request until the first trial is upgraded. Keep the request visible. Preserve expiry and all in-flight or settled reconciliation, including callbacks and retries.
- **D-03 (explicit owner decision)** A previously paid company may remain expired. Starting a separate company requires only its own annual subscription. Never renew, unlock, extend or charge the expired company as a side effect. This does not grant rights to a locked company or bypass a separate unpaid trial.
- **D-04 (preserve eligibility)** An invited membership is not ownership. Preserve existing first-company trial and credit eligibility. Invitation alone neither confers a new trial nor obliges a member to pay for the inviting company.
- **D-05 (billing contract)** A paid snapshot describes the old subscription only. For an upgrade or a new payment, use the current authoritative server quote for its specific target. Never use historical prices as payment instructions. Missing billing data cannot authorize a payment.
- **D-06 (OD-9, OD-10)** Owner management on /account only. Existing authorized company-dashboard roles retain their current permissions. Ordinary users see only branches in their existing authorized scope.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-1**: A trial account can hold exactly one owned company and exactly one active branch; every second-branch and second-company attempt is refused server-side with stable codes, zero rows written, zero provider calls, and a localized dialog in ar and en.
- **SC-2**: A paid account can create additional companies only through the existing pending→payment→activation money path, each with its own yearly subscription, and can add unlimited branches to paid companies with no additional fee and no dialog.
- **SC-3**: For every gated refusal, zero `pending_companies`, `gateway_transactions` and `payment_deposits` rows are created and zero credits are consumed; for every allowed payment, exactly one target is charged once, and replays (webhook ×2, checkout retry, sys-control re-approval) are no-ops after the first success.
- **SC-4**: All concurrent pairs in US6 produce the permitted outcomes for each fixture (zero winners at the trial cap, at most one writer per payment) with zero deadlocks on the K2 race suites and zero double effects on PGlite suites.
- **SC-5**: `/account` renders company cards first with per-company branch cards on owner memberships, pending requests with accurate states, in ar/en at 390/820/1024/1440 with no horizontal scroll and ≥44 px targets.
- **SC-6**: The four project gates pass: `npx tsc --noEmit --incremental false -p .`, `npx eslint .` (0 errors), `npm run validate:migrations` (chain unchanged — no migration added), `npx jest --ci`.
- **SC-7**: The source-reading lock-order test (`src/lib/billing/__tests__/lock-order.test.ts`) passes with the new gating code in place.

## Assumptions

- **A-1**: "Upgraded" means the company's subscription carries `isPaid = true` (the flag every payment path sets; `isFreeSubscription` reads exactly this flag — `src/lib/billing/pricing.ts`). Status alone is not trusted: an `active` row that was never paid for stays unpaid (the deletion-credit discipline already treats it so).
- **A-2**: The trial branch cap counts *active* branches (`isActive = true`), matching `countActiveBranches` (`src/lib/branches/service.ts`); the default `MAIN` branch created by `createCompanyHierarchy` is the trial company's one branch.
- **A-3**: The upgrade of the first company uses the existing per-company subscription surface (`/account/subscription/[tenantId]` → checkout/deposit with `subscriptionId`); no new payment flow is introduced.
- **A-4**: A previously paid account with an expired company and no other unpaid trial has no renewal prerequisite for a new company. Treat missing or inconsistent subscription evidence as unresolved, not as eligibility.
