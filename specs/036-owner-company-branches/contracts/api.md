# API Contracts: Owner companies and branches

**Spec**: [036](../spec.md) | **Date**: 2026-12-27 | **Implementation baseline**: `e1abd3478` (pospay/main; same relevant code as the Stage-1/Stage-2 review evidence `b7fbcb639`). Intake evidence was read at `4d9e419c311712199808fca6b221a3ca5fecbfa8`.

Conventions already in force (verified): JSON bodies; errors as `{ "error": string, "code"?: string }`; auth via `accountAuth` (account session, `session.user.accountId`) on `/api/account/*` and `/api/billing/*`, and `authWithCompany` + `requirePermission` on tenant-scoped routes; Zod validation via `validateBody`/`validateParams`; money amounts as strings at scale 3 in the platform billing currency `KWD`.

Unchanged contracts (verified at intake, listed here as the frozen context the gates live beside): `POST /api/billing/checkout` success body `{ redirectUrl, orderRef }` and its existing 409 bodies (`paymentInProgressBody`, `paymentAlreadyReceivedBody`, `paymentReceivedNotAppliedBody`); `GET /api/billing/return` redirect semantics; `POST /api/billing/webhook/[provider]`; `GET/POST /api/account/payments` success shapes; `GET /api/account/companies` response shape (array — must not change; `src/app/account/sites/page.tsx` consumes it); pending-companies GET/DELETE shapes; `POST /api/branches` success shape.

## New endpoint: `GET /api/account/companies/eligibility`

Read-only. Auth: account session. Purpose: one server answer that drives the `/account` dialog, the form page's blocked state and the pending-request cards (FR-003, FR-006, FR-007). Never throws for gate reasons.

**Response `200`**

```jsonc
{
  "canCreateCompany": boolean,
  "reason": "none" | "upgrade_required" | "superadmin" | "subscription_unresolved",
  "existingCompanies": [
    {
      "tenantId": "uuid",
      "name": "string",
      "slug": "string",
      "subscriptionStatus": "trial|active|past_due|cancelled|locked",
      "isPaid": boolean,
      "locked": boolean,                        // tenant.status === 'locked'
      "historicalPaidAmount": "40.000" | null,  // the literal subscriptions.subscribedPriceYearly
                                                // when isPaid; null when that snapshot is null —
                                                // never a fabricated value (P0-3, D-05)
      "historicalCurrency": "KWD" | null,
      "upgradeQuote": { "amount": "50.000", "currency": "KWD" } | null
      // present only when !isPaid, from getCurrentPlanPrice(): what the upgrade costs now
    }
  ],
  "nextCompanyCost": { "amount": "50.000", "currency": "KWD", "planVersion": 1 } | null,
  "nextCompanyFlow": "trial" | "credit" | "paid" | null,
  "upgradeTargetTenantId": "uuid | null"        // the unpaid trial company to upgrade first, if any
}
```

Rules:

- **Ownership (D-04, P0-6)**: `existingCompanies` lists `isOwner = true AND isActive = true` memberships only, ordered by company creation date and then tenant ID. The earliest unpaid company is the upgrade target. Re-evaluate after each upgrade. Invited memberships never count as ownership — and never confer a trial or credit; the account's own trial/credit anti-abuse state decides eligibility.
- **Fail-closed reads (P0-6)**: the read is a `LEFT JOIN subscriptions` on those memberships. An owned company without a subscription row — or a failed plan/currency read — fails the whole answer closed: `canCreateCompany: false, reason: "subscription_unresolved", nextCompanyFlow: null, nextCompanyCost: null`. Return an empty existingCompanies list and a null upgradeTargetTenantId for that refusal. Never infer paid status or a zero cost from missing evidence.
- **`nextCompanyFlow` (P0-6)**: `"trial"` when the account holds no owned company and `accounts.trialUsedAt` is null; `"credit"` when there is no owned company, `trialUsedAt` is set and a usable deletion credit exists; `"paid"` otherwise (EC-2). `null` whenever `canCreateCompany` is false.
- **`nextCompanyCost`** is `null` exactly when `reason === "subscription_unresolved"`; otherwise `{ amount, currency, planVersion }` from `getCurrentPlan()`.
- **Historical vs payable (D-05, P0-3)**: `historicalPaidAmount`/`historicalCurrency` are informational only — never payment instructions. Every payable amount is a fresh authoritative quote per target (`upgradeQuote` for an upgrade, `nextCompanyCost` for a new company).
- Amounts come from `subscription_plans` / `subscriptions` server-side; no PII beyond names/slugs the account owns.

## Changed endpoint: `POST /api/account/companies`

Existing behavior preserved for allowed requests (Flow A / Flow B; validation schema `createCompanySchema`; GCC country; reserved/slug checks; superadmin 403). New gate (FR-001):

**Refusal — gated (OD-2, OD-3)**

```jsonc
// HTTP 403, before ANY write (no tenants row, no pending_companies row, no credit consumption)
{ "error": "Your first company must be upgraded before you can start another one.",
  "code": "COMPANY_UPGRADE_REQUIRED" }
```

Ownership is computed from `isOwner = true AND isActive = true` memberships only (D-04: invitations never count as ownership, and never block or confer eligibility). Evaluation order (all pre-write): auth 401 → account 404 → superadmin 403 (unchanged message) → validation 400 → country 400 → reserved slug 400 → slug taken 400 → pending-reserved slug 400 → **gate 403 `COMPANY_UPGRADE_REQUIRED`** (`403 SUBSCRIPTION_UNRESOLVED` when an owned company has no subscription row or the plan read fails — fail closed, P0-6) → Flow A / Flow B. The Flow A / Flow B routing decision itself runs inside one transaction that locks `accounts FOR UPDATE` first (P0-6): Flow A keeps its existing checks (membership re-check now `isOwner`-filtered, slug uniqueness, credits with `FOR UPDATE`, one-trial rule via `trialUsedAt` — anti-abuse untouched) and Flow B inserts the pending row in that same transaction, so the TOCTOU between routing and insert is gone and a concurrent upgrade completing in between re-routes the loser instead of writing a stale row.

## Changed endpoint: `POST /api/account/pending-companies`

Same refusal, same evaluation position (after the existing reserved-slug/slug checks, before the insert), same code `COMPANY_UPGRADE_REQUIRED`, HTTP 403. Cap 5 (`MAX_PENDING_COMPANIES_PER_ACCOUNT`) and 7-day `expiresAt` unchanged. The gate runs inside the new account-locked transaction (FR-002, D4).

## Changed endpoints: payment entry gates (FR-004, FR-019, FR-020)

The gates never strand money a provider already took and never interrupt an in-flight settlement (P0-1):

- **Target validation before connector checks**: pending-target ownership validation moves **before** `resolvePlatformGatewayWithDiagnostics()` in `POST /api/billing/checkout` (review evidence: `b7fbcb639:src/app/api/billing/checkout/route.ts:99-193` — today the connector diagnostics and base-currency 503 precede the pending lookup).
- **No open money on the target** → the gate fires `403 COMPANY_UPGRADE_REQUIRED` and the quote check fires `409 PRICE_CHANGED` **before** connector resolution: a gated account with a broken connector gets `403`, never `503` (EC-10, P0-1).
- **Open or unapplied money on the target** → it is passed to `guardPendingCheckout` **first**, so the existing recovery (`already_received` / `payment_received_unapplied`) runs unchanged; the gate applies only to **new** commitments via a `beforeCreate(tx)` check inside the two locked creation branches of the guard (Tx1/Tx2), after the settlement re-check and before `cancelSupersededCheckouts`/`insert` (P0-1).
- A **finally-failed** open request is closed by the gate: `403 COMPANY_UPGRADE_REQUIRED` without cancelling or inserting anything (P0-1).
- A **new** payment for a pending whose `expiresAt` has passed is refused `400 PENDING_COMPANY_EXPIRED` — after the guard has been allowed to settle any prior open transaction (P0-5). Expiry is never extended, nothing is auto-settled, and no additional charge is ever requested for money already linked to a request.

**Price confirmation (P0-3, D-05)**: `billingCheckoutSchema` gains optional `confirmedAmount` and `confirmedCurrency` (sent by the `/account` UI for a `pendingCompanyId` purchase). The server validates them against `getCurrentPlanPrice()` before the account lock and again inside the locked creation branches; a mismatch answers `409 { "error": …, "code": "PRICE_CHANGED", "currentPrice": { "amount", "currency" } }` with zero rows written. Historical prices and the `matchAcceptableYearlyAmount` window stay reserved for offline deposits — no duplicate transfer is ever requested.

**Deposits (`POST /api/account/payments`, P0-2)**: a `pendingCompanyId` deposit runs inside one transaction locked in the order `accounts FOR UPDATE → pending_companies FOR UPDATE → gateway_transactions → payment_deposits`: re-validate the gate, `status === 'pending_payment'` and `expiresAt > now` under the lock, refuse `409` when an open/unapplied gateway row or a pending deposit already targets it, then insert the deposit and update the pending row in the same transaction. A simultaneous card checkout and bank deposit — or two deposits — on one pending company produce at most one funding artifact (P0-2). `guardPendingCheckout` Tx1 additionally runs the target check and refuses when a pending deposit exists, before its insert.

`subscriptionId` targets (the upgrade of an existing owned company) are **never** gated: that payment is the upgrade the dialog sends the owner to (A-3, R-6).

## Changed hook: `checkBranchAllowance` (surfaced through `POST /api/branches` and the new account-scoped endpoint)

The function keeps its signature `(tx, tenantId) => Promise<void>` and its position after `lockHierarchy` + activity checks, reading the subscription with a mandatory explicit `eq(subscriptions.tenantId, tenantId)` predicate and failing closed on zero rows. Refusals throw a dedicated `BranchAllowanceError` (new, `src/lib/branches/errors.ts`), mapped in `hierarchyErrorResponse` (`src/lib/branches/http.ts`) — before the generic conflict handling — to HTTP 403 with `{ error, code, reason }` (both keys, for the 036 contract and the existing hierarchy UI); existing hierarchy conflicts keep their HTTP 409 `{ error, reason }` shape. No branch reactivation route is introduced (EC-8). New failure modes, surfaced by both branch surfaces:

```jsonc
{ "error": "Your company is on the trial plan: one branch is included. Upgrade to add branches.",
  "code": "BRANCH_UPGRADE_REQUIRED", "reason": "BRANCH_UPGRADE_REQUIRED" }
                                                 // unpaid trial company, second active branch
{ "error": "The subscription state of this company could not be read. Try again later.",
  "code": "SUBSCRIPTION_UNRESOLVED", "reason": "SUBSCRIPTION_UNRESOLVED" }
                                                 // fail closed (US3-5, P1-3)
```

Paid companies: uncapped, no fee, no new artifact (OD-6).

## New endpoints: account-scoped branches for `/account` (FR-009, OD-9)

Pattern precedent (verified): `src/app/api/account/companies/[id]/admins/route.ts`, `[id]/switch/route.ts`.

### `GET /api/account/companies/[id]/branches`

Auth: account session; caller must hold an `isOwner && isActive` membership on `[id]` (else `404` — unified not-found for non-owner **and** unknown company, so nothing can be enumerated, P1-2); tenant must exist. The route verifies `idParamSchema` and the ownership on the privileged connection, resolves the account's `users.id` inside that company, and opens `withTenantTransaction` with that user context — `loadScopeOfPerson` grants the active owner `COMPANY_SCOPE`, so no `systemTenant` is used and `eslint-rules/no-system-tenant-in-app.js` stays clean (P1-2).

**Response `200`**

```jsonc
{
  "companyId": "uuid",
  "branches": [
    { "id": "uuid", "name": "string", "nameAr": "string|null", "code": "MAIN",
      "isDefault": true, "isActive": true, "address": "string|null", "phone": "string|null" }
  ],
  "activities": [ { "id": "uuid", "name": "string", "isDefault": true } ],
  "defaultActivityId": "uuid",
  "allowance": {
    "canAddBranch": boolean,
    "reason": "none" | "branch_upgrade_required" | "subscription_unresolved" | "tenant_locked",
    "isPaid": boolean
  }
}
```

The active `activities` and `defaultActivityId` are returned because `/account` has no company session and cannot call `/api/activities`; `POST` accepts `activityId` optionally and falls back to the default activity (P1-2).

### `POST /api/account/companies/[id]/branches`

Body: the same shape `POST /api/branches` validates (`createBranchSchema`), with `activityId` optional here and defaulting to the company's default activity (P1-2). Behavior: verify owner membership (unified `404`) → `withTenantTransaction` (owner user context) → `lockHierarchy` FIRST → **re-check `tenants.status !== 'locked'` inside the transaction** (`403 TENANT_LOCKED`, P1-1) → activity validation → `checkBranchAllowance` → per-tenant code uniqueness → insert → broadcasts.

Allowance refusals use `{ error, code, reason: code }` on both creation surfaces. Existing hierarchy conflicts retain HTTP 409.

Refusals: `404` (not owner / unknown company — unified, anti-enumeration), `403 TENANT_LOCKED`, `403 BRANCH_UPGRADE_REQUIRED`, `403 SUBSCRIPTION_UNRESOLVED`, `409 BRANCH_CODE_TAKEN` (existing code), `400` validation. Success: `201` with the created branch row (same shape as `POST /api/branches`), then both broadcasts: `logAndBroadcast(tenantId, 'branch', 'created', created.id, { userId: tenantUserId })` and `broadcastAccountChange(accountId, 'account-site', 'updated', tenantId)` (P1-2 — `/account` listens on `account-site`, the dashboard on the branch event).

Lock-order note: the owner-membership pre-check reads on the privileged connection without holding row locks into the tenant transaction (no `accounts` row lock is carried across the advisory-lock boundary — no new deadlock edge, D4); the tenant-status re-check runs inside the transaction so a company locked mid-flight is refused, not written (P1-1). Read-only/support scopes are untouched (OD-11): this endpoint grants nothing; it exposes to owners what they already manage in the dashboard.

## Error-code registry (new codes only)

| Code | HTTP | Where | Meaning |
| --- | --- | --- | --- |
| `COMPANY_UPGRADE_REQUIRED` | 403 | companies POST, pending-companies POST, checkout (pending target, new commitments only), payments (pending target) | An owned company is an unpaid trial; upgrade it first (OD-3). |
| `BRANCH_UPGRADE_REQUIRED` | 403 | branches POST (both surfaces) | Trial company already has its one branch (OD-1). |
| `SUBSCRIPTION_UNRESOLVED` | 403 | eligibility read (`reason`), companies POST, pending-companies POST, checkout/payments (pending target), allowance check | Fail-closed missing/unreadable subscription evidence — never treated as free or paid (P0-6). |
| `TENANT_LOCKED` | 403 | account-scoped branch POST | The old tenant stays locked. This does not prevent an independent purchase under D-03. |
| `PRICE_CHANGED` | 409 | checkout (new online company purchase) | The authoritative quote changed between display and checkout; body carries `currentPrice`; fresh confirmation required before money moves (P0-3, D-05). |
| `PENDING_COMPANY_EXPIRED` | 400 | checkout, payments (pending target) | The pending company's creation window elapsed; no new payment. Prior in-flight money keeps its reconciliation — no expiry extension, no auto-settlement, no additional charge (P0-5). |

Existing codes preserved verbatim: `TRIAL_ALREADY_USED`, `ALREADY_HAS_COMPANY` semantics (Flow A race), `COUNTRY_NOT_SUPPORTED`, reserved-slug codes, `WALLET_TOPUP_PAUSED`, `CARD_PAYMENT_UNAVAILABLE`, `UNSETTLED_ONLINE_PAYMENTS`, `SLUG_RESERVED`, hierarchy codes (`ACTIVITY_INACTIVE`, `BRANCH_CODE_TAKEN`, …).

## Negative examples (OD-15) — each is a required test case

| # | Attempt | Expected |
| --- | --- | --- |
| N-1 | Trial owner clicks "Add Company" on `/account` | Dialog on the spot; **no** navigation, **no** POST, zero rows (US1-1). |
| N-2 | Trial owner deep-links `/account/companies/new` and submits | Form blocked client-side; server refuses `COMPANY_UPGRADE_REQUIRED`; zero rows (US1-2, US1-3). |
| N-3 | Trial owner calls `POST /api/account/pending-companies` directly with a valid body | 403 `COMPANY_UPGRADE_REQUIRED`; pending count unchanged (US1-4). |
| N-4 | Trial owner starts checkout for a historical pending company (no open money on it) | 403 `COMPANY_UPGRADE_REQUIRED` before connector resolution and before any **new** `gateway_transactions` row; pending stays visible with accurate blocked state (US5-3, D-02). With open/unapplied money, recovery runs first (N-16). |
| N-5 | Trial owner submits the same pending target as a bank deposit | 403 before any `payment_deposits` row (US5-3). |
| N-6 | Trial company with one branch: second branch via dashboard API | 403 `BRANCH_UPGRADE_REQUIRED`, no row (US3-1). |
| N-7 | Same via `/account` endpoint | 403 `BRANCH_UPGRADE_REQUIRED`, no row (US3-2). |
| N-8 | Two concurrent second-company creations while first is trial | Both refuse; zero pending rows; no deadlock (US6-1). |
| N-9 | Superadmin account calls companies POST | Existing 403 message preserved — never rewritten into an upgrade dialog (EC-1). |
| N-10 | Paid owner adds 10 branches from both surfaces | All succeed; zero fee artifacts, zero dialogs, zero new subscriptions (US3-3). |
| N-11 | Non-owner member calls account-scoped branches GET/POST | Unified `404` (anti-enumeration); no enumeration of any branch (US4-4, OD-10, P1-2). |
| N-12 | Webhook replay after activation | Second delivery is a no-op; one company, one subscription (US2-5). |
| N-13 | Second checkout while first pending | Existing 409 bodies; no second order row (US2-4). |
| N-14 | Locked paid company: branch creation from `/account` | 403 `TENANT_LOCKED` (EC-11). |
| N-15 | Gated trial account, broken connector, no prior order on the target | 403 `COMPANY_UPGRADE_REQUIRED` — never 503; the gate precedes connector resolution (P0-1, EC-10). |
| N-16 | Provider already took money on an open order of the target; the owner retries | 409 `already_received` / `payment_received_unapplied` recovery runs first — never 403. A finally-failed open request gets 403 with no cancel and no insert (P0-1). |
| N-17 | Concurrent card checkout and bank deposit on the same pending company (both orderings, plus two deposits) | At most one funding artifact; zero deadlocks; the loser sees the existing 409/refusal semantics (P0-2). |
| N-18 | `isPaid = true` with `subscribedPriceYearly = null`; displayed 40.000 vs current 50.000; price changes before checkout | Historical amount renders `null`, never a fabricated number; checkout with a stale confirmation → `409 PRICE_CHANGED` + `currentPrice`, zero rows (P0-3, D-05). |
| N-19 | Pending with `expiresAt < now` carrying `needs_review` / in-flight money / `pending_deposit` / `pending_approval` | History read shows the accurate `reconciliationState` (+ `recheckOrderRef` for in-flight); a new payment is refused `400 PENDING_COMPANY_EXPIRED`; expiry never extended, nothing auto-settled, no additional charge (P0-5, D-02). |

## i18n contract

New keys land in `messages/en/account.json` and `messages/ar/account.json` under the existing namespaces (`newCompany`, dashboard, payments areas as applicable). Keys needed (names indicative; final names at implementation): dialog title/body for upgrade-required, both-costs block labels, CTA to `/account/subscription/[tenantId]`, branch dialog variants, pending-state labels (`pending_payment`/`pending_approval`/`rejected`/`expired`/blocked), `TENANT_LOCKED` message. No user-facing string outside the message files (constitution V).

### Eligibility, price confirmation and pending history

A paid expired company remains locked in its own scope. Its cost is historical only and does not contribute to the amount payable for another company. Use a fresh authoritative quote per target. For a new online company checkout, pass the displayed yearly amount and currency as confirmation only. The server computes its own price. If the quote changed, return HTTP 409 with PRICE_CHANGED before initiating payment and require reconfirmation. Preserve matchAcceptableYearlyAmount and historical deposit evidence for offline transfers. Never request a duplicate transfer. Never interrupt an existing provider settlement.

GET /api/account/pending-companies?history=1 uses the current account session and private no-store responses. Keep default GET unchanged. Return a bounded page of account-owned non-approved requests with display name, id, safe status, expiry and a customer-safe refusal reason when applicable. Determine expiry on the server. Keep in-flight or settled requests in reconciliation even if their creation window elapsed.

**History response schema (P0-5, FR-020)**:

```jsonc
// GET /api/account/pending-companies?history=1  (bounded page; limit ≤ 50; default GET unchanged)
{
  "requests": [
    {
      "id": "uuid", "name": "string", "slug": "string", "businessType": "string",
      "status": "pending_payment|pending_approval|rejected|expired|approved",
      "displayStatus": "payable|blocked_upgrade|awaiting_review|rejected|expired|in_flight|needs_review",
      "reconciliationState": "none|in_flight|needs_review|pending_deposit",
      "recheckOrderRef": "PP-…" | null,     // in_flight only; verify via /api/billing/return?orderRef=…
      "expiresAt": "iso", "createdAt": "iso",
      "rejectionReason": "string | null"    // customer-safe only; never adminNotes or internal state
    }
  ],
  "nextCursor": "string | null"
}
```

Rules: `Cache-Control: private, no-store`; the server classifies expiry and merges the latest linked `gateway_transactions` / pending `payment_deposits` state into `reconciliationState`; `pending_approval` stays visible after `expiresAt`; approved rows are excluded; an expired request with linked money never presents a second payment — its card shows the reconciliation state and the support/recovery surfaces, with no expiry extension and no additional charge.
