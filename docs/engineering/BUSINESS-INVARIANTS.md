# Business invariants · engineering standard

Non-negotiable rules verified against the working tree at `master` `b4dd35bfd3a7`. Sources: [Constitution v1.1.1](../../.specify/memory/constitution.md) (I–VII) and the enforcement code cited per invariant. Siblings: [ARCHITECTURE](ARCHITECTURE.md) · [FRONTEND](FRONTEND.md) · [TESTING](TESTING.md). Delivery tiers and review gates: [delivery-pipeline](../delivery-pipeline.md).

Every invariant below is MUST-level. A change that weakens one is `Heavy` under the delivery policy and needs the dual independent cross-family review plus the applicable owner decision.

## INV-1 Tenant isolation (Constitution I)

- Every tenant table carries `tenant_id` (1,724 `tenantId` occurrences in [schema.ts](../../src/lib/db/schema.ts)); RLS is enabled per table in migrations (from [drizzle/0017_row_level_security.sql](../../drizzle/0017_row_level_security.sql)).
- Tenant data is read/written only inside `withTenant` / `withTenantTransaction` / `withAuthTenant*` ([tenant-context.ts](../../src/lib/db/tenant-context.ts), [with-auth-tenant.ts](../../src/lib/db/with-auth-tenant.ts)). Queries STILL filter by `tenant_id` explicitly — RLS is the second wall, never the only one.
- `DATABASE_APP_ROLE` is mandatory in production and is verified not to be superuser/BYPASSRLS ([tenant-context.ts](../../src/lib/db/tenant-context.ts#L53)); `no-system-tenant-in-app` keeps `systemTenant` out of ordinary routes ([eslint-rules/](../../eslint-rules)).
- Client-supplied ids (customer, item, warehouse, branch, any FK) are re-checked against the current tenant and the user's branch scope before use. Branch scope is fail-closed ([tenant-context.ts](../../src/lib/db/tenant-context.ts#L180)).
- Every change touching tenant data ships a PGlite test with two tenants proving no data crosses.

## INV-2 Authentication and access

- Before any mutation: authenticated identity, effective company + branch, permission overrides and every reference are checked ([require-company.ts](../../src/lib/auth/require-company.ts), [require-fresh-permission.ts](../../src/lib/auth/require-fresh-permission.ts), [roles.ts](../../src/lib/auth/roles.ts)).
- Sessions are revocable via account session version ([account-session-version.ts](../../src/lib/auth/account-session-version.ts)); sensitive surfaces are rate-limited ([rate-limit.ts](../../src/lib/auth/rate-limit.ts), [public-read-limit.ts](../../src/lib/auth/public-read-limit.ts)).
- Scoped permissions and reads per specs [station-1.9-scoped-permissions](../pospay/specs/station-1.9-scoped-permissions.md) and [station-1.9b-scoped-reads](../pospay/specs/station-1.9b-scoped-reads.md). Negative access (revocation, denial, redaction) is part of required evidence (see [TESTING](TESTING.md) security family).

## INV-3 Money exactness (Constitution II)

- Money lives only in [src/lib/money](../../src/lib/money) (contract: [money-module.md](../pospay/specs/money-3dp/contracts/money-module.md)). Internal values are exact decimals (bigint units + scale); canonical input is a decimal string; a JS number is accepted only with ≤15 significant digits; nothing is ever a float ([money.ts](../../src/lib/money/money.ts)).
- Storage scale is 3 (`numeric(14,3)`/`numeric(16,3)`; `MONEY_STORAGE_SCALE = 3`); over/underflow raises `MoneyRangeError` / `MoneyScaleError` BEFORE any statement runs.
- Currency minor units from [currencies.ts](../../src/lib/money/currencies.ts): KWD, BHD, OMR = 3 decimals; SAR, AED, QAR = 2. Scoped exception: dealership import purchases may use the currencies listed in [src/lib/dealership/import-currencies.ts](../../src/lib/dealership/import-currencies.ts) only.
- Rounding is half-up, per line. The server computes every total and refuses a client total that does not match. Display goes through [format.ts](../../src/lib/money/format.ts) (`displayMoney`).
- A money fix ships with a test that reproduces the wrong amount on the old code.

### Gift-card issuance discounts · SAL-P06-GIFT (owner decision, 2026-12-28)

- Reject a discount on a gift-card issuance line. Classify the item from the tenant catalogue. A gift card used as payment is a separate operation.
- Exclude the full issuance amount from invoice discount eligibility. Compute percentages and limits on eligible ordinary lines after their line discounts. Refuse an amount over that base, including a positive discount on a gift-only cart. Allocate no discount or rounding remainder to a gift line.
- Preserve the face value and matching gift liability. Use the same eligible amounts for tax, commission and return calculations. Preserve currency precision, permissions, tender reconciliation and the normal tax rules. No historical journal rewrite.

## INV-4 Cash, shifts and refunds

- A cash movement is counted once in the drawer and posted at most once in the ledger — exactly once when the tenant's `autoPostSales` setting is on ([accounting/auto-post.ts](../../src/lib/accounting/auto-post.ts), [post-if-enabled.ts](../../src/lib/accounting/post-if-enabled.ts)).
- Cash requires an open shift ([open-shift.ts](../../src/lib/pos/open-shift.ts)); shift expected cash equals the money actually kept, per method ([shift-drawer-cash.ts](../../src/lib/pos/shift-drawer-cash.ts)).
- Refunds never exceed what was received for the tender being refunded; overpayment goes to Customer Advances, never to the receivable. Reversals respect source-line caps (money rule in the agent context).

## INV-5 Stock and inventory

- Quantity changes are recorded movements, not in-place edits: the inventory module exposes STOCK, LEDGER (movement lineage), BATCH, WASTE and STOREQA packages ([inventory module](../modules/inventory/README.md)); costing is FIFO ([costing module](../modules/costing/README.md)).
- Warehouse surfaces are tenant-RLS tables (`warehouses`, `user_warehouses`, `warehouse_stock`, `stock_transfers` in [drizzle/0017_row_level_security.sql](../../drizzle/0017_row_level_security.sql)).
- Required proof for stock changes (evidence family "Inventory"): opening/closing positions, factors, batches, movement lineage, availability races, cost tie-out. Financial stock tie-out follows INV-3 arithmetic.

## INV-6 Concurrency and locking

- Row contention uses `.for('update')` inside the tenant transaction (pattern in [with-auth-tenant.ts](../../src/lib/db/with-auth-tenant.ts#L45)).
- Account active-state checks use advisory xact locks, namespace 47 ([account-lock.ts](../../src/lib/db/account-lock.ts)).
- Document numbering is serialized per tenant series: `DOCUMENT_SERIES` advisory lock keys, or `document_counters` via `nextCounterNumber` / `nextDailyCounterNumber` / `nextYearlyCounterNumber` for branch-RLS tables (WO, PO, PI, PR, HOLD, RO, ST, POS, CLOSE) ([document-number.ts](../../src/lib/db/document-number.ts)).
- A real concurrency race that PGlite cannot reproduce is proven with a `*.pg.test.ts` against a local throwaway Postgres — nothing else (precedent: `src/lib/pos/__tests__/shift-cash-concurrency.pg.test.ts`).

## INV-7 Idempotency, offline and recovery

- Retries are idempotent per the retry contract [station-1.10-idempotency](../pospay/specs/station-1.10-idempotency.md), enforced by [src/lib/idempotency/server.ts](../../src/lib/idempotency/server.ts) (PGlite-tested).
- The offline POS is a versioned, hashed shell: [scripts/build-offline-pos-shell.mjs](../../scripts/build-offline-pos-shell.mjs) bundles [src/lib/pos/offline/entry.tsx](../../src/lib/pos/offline/entry.tsx) into `public/pos-shell.js` + `pos-register.html` and writes `POS_SHELL` manifest (format 1, sha256 asset digests).
- Server-side offline state lives in the `pos_offline_*` tables (actions, action_events, challenges, credentials, credit_allocations, credit_decisions, devices, grants, policy_receipts, reviews); client logic in [src/lib/pos/offline](../../src/lib/pos/offline) (queue, sync, replay, recovery, settlement, `sale-fingerprint`, signing, cash-guard).
- Offline contract ([offline module](../modules/offline/README.md)): recover a device action exactly once, preserve cashier evidence, distinguish handoff from physical printing. Acceptance: interrupt after payment, reconnect twice, verify ONE sale and a safe review. Offline evidence must show interruption point, persisted queue version, retry identity, reconnect, single effect and conflict review.

## INV-8 Audit and reversals

- Money-bearing documents write an audit record via [src/lib/audit](../../src/lib/audit) (per-domain writers + runner).
- Every refund/reversal traces to its source line; caps per the money rule; accounting posting is exactly-once (INV-4).

## INV-9 Migration discipline (Constitution IV)

- Migrations are numbered SQL files in [drizzle/](../../drizzle), contiguous, journal `when` strictly increasing ([meta/_journal.json](../../drizzle/meta/_journal.json)); the PM assigns numbers in merge order; applied migrations are never edited. Enforced by `npm run validate:migrations`.
- Retain single-transaction migration safety under Constitution IV. Verify the actual separate deploy step under G8. a migration therefore has NO `BEGIN`/`COMMIT` of its own and is idempotent where it moves data. Data-changing migrations are labeled "Data change" with scope in the PR; real purges need the owner's yes at that time. Production SQL is G8-gated.

## INV-10 Production and secret safety (Constitution VI, G8)

- Production is read-only for agents; any write, deploy setting, environment, data change, spend or irreversible action needs the owner's explicit yes at that time ([delivery-pipeline](../delivery-pipeline.md) §G8).
- Push only to the `pospay` remote; `.env*` and `graphify-out/` are never committed; no bare `git stash`; agents never echo or store secrets.

## Verification duty

Each invariant names its proof in [TESTING](TESTING.md) (two-tenant PGlite tests, failing-before money tests, `*.pg.test.ts` races, negative access cases, offline single-effect runs). Registry-level state at this pin: money MONEY has 0 unresolved tasks / 30 unresolved requirements (gate B6); offline OFF 7 / 24 (gate B8), HAND acceptance-only (B10) — per [docs/modules](../MODULES.md) pages.

## Coverage

Verified by direct read: constitution v1.1.1, tenant-context.ts, with-auth-tenant.ts, system-tenant.ts, account-lock.ts, document-number.ts, money.ts + currencies.ts, idempotency/index.ts, offline shell script, pos/offline listing, schema stats, RLS migration sample, delivery-pipeline.md, money/offline MODULE.md. Not audited line-by-line: every individual RLS policy body and all 289 tables — invariant wording follows the constitution as the binding source.
