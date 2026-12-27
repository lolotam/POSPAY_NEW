# API Contracts: Owner companies and branches

**Spec**: [036](spec.md) | **Date**: 2026-12-27 | **Base of record**: commit `4d9e419c311712199808fca6b221a3ca5fecbfa8`

Conventions already in force (verified): JSON bodies; errors as `{ "error": string, "code"?: string }`; auth via `accountAuth` (account session, `session.user.accountId`) on `/api/account/*` and `/api/billing/*`, and `authWithCompany` + `requirePermission` on tenant-scoped routes; Zod validation via `validateBody`/`validateParams`; money amounts as strings at scale 3 in the platform billing currency `KWD`.

Unchanged contracts (verified at the base commit, listed here as the frozen context the gates live beside): `POST /api/billing/checkout` success body `{ redirectUrl, orderRef }` and its existing 409 bodies (`paymentInProgressBody`, `paymentAlreadyReceivedBody`, `paymentReceivedNotAppliedBody`); `GET /api/billing/return` redirect semantics; `POST /api/billing/webhook/[provider]`; `GET/POST /api/account/payments` success shapes; `GET /api/account/companies` response shape (array — must not change; `src/app/account/sites/page.tsx` consumes it); pending-companies GET/DELETE shapes; `POST /api/branches` success shape.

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
      "locked": boolean,                       // tenant.status === 'locked'
      "cost": {
        "amount": "50.000",                    // scale-3 string, platform currency
        "currency": "KWD",
        "source": "subscription_snapshot" | "plan_price"
        // snapshot when isPaid (historical price only, D-05);
        // plan_price when unpaid trial (what the upgrade costs)
      }
    }
  ],
  "nextCompanyCost": { "amount": "50.000", "currency": "KWD", "source": "plan_price" },
  "upgradeTargetTenantId": "uuid | null"       // the unpaid trial company to upgrade first, if any
}
```

Rules: `existingCompanies` lists owned memberships only (`isOwner && isActive`), ordered by company creation date; `nextCompanyCost` is always present (the price of any new company); amounts come from `subscription_plans` / `subscriptions` server-side; no PII beyond names/slugs the account owns.

## Changed endpoint: `POST /api/account/companies`

Existing behavior preserved for allowed requests (Flow A / Flow B; validation schema `createCompanySchema`; GCC country; reserved/slug checks; superadmin 403). New gate (FR-001):

**Refusal — gated (OD-2, OD-3)**

```jsonc
// HTTP 403, before ANY write (no tenants row, no pending_companies row, no credit consumption)
{ "error": "Your first company must be upgraded before you can start another one.",
  "code": "COMPANY_UPGRADE_REQUIRED" }
```

Evaluation order (all pre-write): auth 401 → account 404 → superadmin 403 (unchanged message) → validation 400 → country 400 → reserved slug 400 → slug taken 400 → pending-reserved slug 400 → **gate 403 `COMPANY_UPGRADE_REQUIRED`** → Flow B / Flow A as today. Flow B moves inside a transaction that locks `accounts` `FOR UPDATE` first and re-evaluates the gate there (D4) — a concurrent upgrade completing between the pre-check and the insert is honored: the loser refuses with the same code rather than creating a stale pending row.

## Changed endpoint: `POST /api/account/pending-companies`

Same refusal, same evaluation position (after the existing reserved-slug/slug checks, before the insert), same code `COMPANY_UPGRADE_REQUIRED`, HTTP 403. Cap 5 (`MAX_PENDING_COMPANIES_PER_ACCOUNT`) and 7-day `expiresAt` unchanged. The gate runs inside the new account-locked transaction (FR-002, D4).

## Changed endpoints: payment entry gates (FR-004)

Both refusals happen **before** any money artifact and before any provider call, immediately after the corresponding reserved-slug refusal on pending targets:

- `POST /api/billing/checkout` with `pendingCompanyId`: `HTTP 403 { "error": …, "code": "COMPANY_UPGRADE_REQUIRED" }` — no `gateway_transactions` row, no connector resolution surfaced, no provider call.
- `POST /api/account/payments` with `pendingCompanyId`: same refusal — no `payment_deposits` row.

`subscriptionId` targets (the upgrade/renewal of an existing owned company) are **never** gated: that payment is the upgrade the dialog sends the owner to (A-3, R-6).

## Changed hook: `checkBranchAllowance` (surfaced through `POST /api/branches` and the new account-scoped endpoint)

The function keeps its signature `(tx, tenantId) => Promise<void>` and its position after `lockHierarchy` + activity checks. New failure modes, surfaced by both branch surfaces as HTTP 403:

```jsonc
{ "error": "Your company is on the trial plan: one branch is included. Upgrade to add branches.",
  "code": "BRANCH_UPGRADE_REQUIRED" }            // unpaid trial company, second active branch
{ "error": "The subscription state of this company could not be read. Try again later.",
  "code": "SUBSCRIPTION_UNRESOLVED" }            // fail closed (US3-5)
```

Paid companies: uncapped, no fee, no new artifact (OD-6). The existing `hierarchyConflictResponse` machinery carries the code to the UI.

## New endpoints: account-scoped branches for `/account` (FR-009, OD-9)

Pattern precedent (verified): `src/app/api/account/companies/[id]/admins/route.ts`, `[id]/switch/route.ts`.

### `GET /api/account/companies/[id]/branches`

Auth: account session; caller must hold an `isOwner && isActive` membership on `[id]` (else `404` — same not-found-vs-forbidden discipline as `[id]/admins`); tenant must exist.

**Response `200`**

```jsonc
{
  "companyId": "uuid",
  "branches": [
    { "id": "uuid", "name": "string", "nameAr": "string|null", "code": "MAIN",
      "isDefault": true, "isActive": true, "address": "string|null", "phone": "string|null" }
  ],
  "allowance": {
    "canAddBranch": boolean,
    "reason": "none" | "branch_upgrade_required" | "subscription_unresolved" | "tenant_locked",
    "isPaid": boolean
  }
}
```

Ordinary (non-owner) members: `403` with the existing generic unauthorized shape — no branch enumeration leaks (OD-10). Read-only/support scopes are untouched (OD-11): this endpoint grants nothing; it exposes to owners what they already manage in the dashboard.

### `POST /api/account/companies/[id]/branches`

Body: the same shape `POST /api/branches` validates (`createBranchSchema`: `activityId`, `name`, `nameAr?`, `code`, `address?`, `phone?`, `timezone?` — validated by the same schema module). Behavior: verify owner membership → tenant not locked (`403` with code `TENANT_LOCKED`) → `withTenantTransaction` → `lockHierarchy` FIRST → activity validation → `checkBranchAllowance` → per-tenant code uniqueness → insert → broadcast, mirroring `POST /api/branches` exactly (D2).

Refusals: `404` (not owner / unknown company), `403 TENANT_LOCKED`, `403 BRANCH_UPGRADE_REQUIRED`, `403 SUBSCRIPTION_UNRESOLVED`, `409 BRANCH_CODE_TAKEN` (existing code), `400` validation. Success: `201` with the created branch row (same shape as `POST /api/branches`).

Lock-order note: the owner-membership pre-check reads on the privileged connection without holding row locks into the tenant transaction (no `accounts` row lock is carried across the advisory-lock boundary — no new deadlock edge, D4).

## Error-code registry (new codes only)

| Code | HTTP | Where | Meaning |
| --- | --- | --- | --- |
| `COMPANY_UPGRADE_REQUIRED` | 403 | companies POST, pending-companies POST, checkout (pending target), payments (pending target) | An owned company is an unpaid trial; upgrade it first (OD-3). |
| `BRANCH_UPGRADE_REQUIRED` | 403 | branches POST (both surfaces) | Trial company already has its one branch (OD-1). |
| `SUBSCRIPTION_UNRESOLVED` | 403 | allowance check | Fail-closed read failure (US3-5). |
| `TENANT_LOCKED` | 403 | account-scoped branch POST | The old tenant stays locked. This does not prevent an independent purchase under D-03. |

Existing codes preserved verbatim: `TRIAL_ALREADY_USED`, `ALREADY_HAS_COMPANY` semantics (Flow A race), `COUNTRY_NOT_SUPPORTED`, reserved-slug codes, `WALLET_TOPUP_PAUSED`, `CARD_PAYMENT_UNAVAILABLE`, `UNSETTLED_ONLINE_PAYMENTS`, `SLUG_RESERVED`, hierarchy codes (`ACTIVITY_INACTIVE`, `BRANCH_CODE_TAKEN`, …).

## Negative examples (OD-15) — each is a required test case

| # | Attempt | Expected |
| --- | --- | --- |
| N-1 | Trial owner clicks "Add Company" on `/account` | Dialog on the spot; **no** navigation, **no** POST, zero rows (US1-1). |
| N-2 | Trial owner deep-links `/account/companies/new` and submits | Form blocked client-side; server refuses `COMPANY_UPGRADE_REQUIRED`; zero rows (US1-2, US1-3). |
| N-3 | Trial owner calls `POST /api/account/pending-companies` directly with a valid body | 403 `COMPANY_UPGRADE_REQUIRED`; pending count unchanged (US1-4). |
| N-4 | Trial owner starts checkout for a historical pending company | 403 `COMPANY_UPGRADE_REQUIRED` before any `gateway_transactions` row; pending stays visible with accurate blocked state (US5-3, D-02). |
| N-5 | Trial owner submits the same pending target as a bank deposit | 403 before any `payment_deposits` row (US5-3). |
| N-6 | Trial company with one branch: second branch via dashboard API | 403 `BRANCH_UPGRADE_REQUIRED`, no row (US3-1). |
| N-7 | Same via `/account` endpoint | 403 `BRANCH_UPGRADE_REQUIRED`, no row (US3-2). |
| N-8 | Two concurrent second-company creations while first is trial | Both refuse; zero pending rows; no deadlock (US6-1). |
| N-9 | Superadmin account calls companies POST | Existing 403 message preserved — never rewritten into an upgrade dialog (EC-1). |
| N-10 | Paid owner adds 10 branches from both surfaces | All succeed; zero fee artifacts, zero dialogs, zero new subscriptions (US3-3). |
| N-11 | Non-owner member calls account-scoped branches GET/POST | 403/404; no enumeration of any branch (US4-4, OD-10). |
| N-12 | Webhook replay after activation | Second delivery is a no-op; one company, one subscription (US2-5). |
| N-13 | Second checkout while first pending | Existing 409 bodies; no second order row (US2-4). |
| N-14 | Locked paid company: branch creation from `/account` | 403 `TENANT_LOCKED` (EC-11). |

## i18n contract

New keys land in `messages/en/account.json` and `messages/ar/account.json` under the existing namespaces (`newCompany`, dashboard, payments areas as applicable). Keys needed (names indicative; final names at implementation): dialog title/body for upgrade-required, both-costs block labels, CTA to `/account/subscription/[tenantId]`, branch dialog variants, pending-state labels (`pending_payment`/`pending_approval`/`rejected`/`expired`/blocked), `TENANT_LOCKED` message. No user-facing string outside the message files (constitution V).

### Eligibility, price confirmation and pending history

A paid expired company remains locked in its own scope. Its cost is historical only and does not contribute to the amount payable for another company. Use a fresh authoritative quote per target. For a new online company checkout, pass the displayed yearly amount and currency as confirmation only. The server computes its own price. If the quote changed, return HTTP 409 with PRICE_CHANGED before initiating payment and require reconfirmation. Preserve matchAcceptableYearlyAmount and historical deposit evidence for offline transfers. Never request a duplicate transfer. Never interrupt an existing provider settlement.

GET /api/account/pending-companies?history=1 uses the current account session and private no-store responses. Keep default GET unchanged. Return a bounded page of account-owned non-approved requests with display name, id, safe status, expiry and a customer-safe refusal reason when applicable. Determine expiry on the server. Keep in-flight or settled requests in reconciliation even if their creation window elapsed.
