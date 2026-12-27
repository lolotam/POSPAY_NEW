# POSPAY_NEW — Code Status Review
> Archived diagnostic at its original path. Reproduction notes and results describe the recorded baseline. Use [current findings](../ISSUES.md) before acting. Historical instructions are not a live queue.
**Refreshed 2026-12-06** against `pospay/main` at `5c06a85` (merged PRs up to #97): the security rows, the release conditions and the operations notes were re-checked against the code and the merged PRs; rows carry a "Status 2026-12-06" line where they changed. Gates, the size table and counts not marked with that date are from 2026-12-01 and were not re-measured. PR #96 (security B2) was open and is not counted as fixed.

Review date: 2026-12-01. Reviewed tree: the working tree of this repository after the clean-up pass
(uncommitted). Finding IDs (`F<n>`) refer to [DEBUGGING_PLAN.md](DEBUGGING_PLAN.md).

**How to read the evidence.** "Measured" means a command was run on this tree and the number is its
output. "Static" means the conclusion comes from reading code or SQL; nothing was run against a
database, and no Playwright test was run. Ratings are a judgement on that evidence, not a score from
a tool.

## 1. Verdict

The code base is a large, feature-rich, consistently structured application that now builds, lints,
type-checks and passes its unit tests. It is a workable starting point for POSPAY_NEW development.
It is **not ready for a production deployment**: tenant isolation has not been tested against a real
PostgreSQL with two tenants (F6), 130 API routes bypass the tenant wrapper and are listed, of which
27 are audited (F8b), a new database cannot be migrated without a manual step (F17), and automated test
coverage of business logic is close to zero.

*Status 2026-12-06:* tenant queries now run on a separate `pospay_tenant` login that cannot escalate or own tables (WSR-004, PR #89), but there is still no two-tenant test on a real PostgreSQL (F6); 127 routes remain on the bypass allowlist, each statically reviewed once (F8b); F17 does not reproduce by reading the migrations (`0026` creates `app_user`); and `src` holds 243 test files, 77 of them PGlite suites, not 16. The release conditions in §4 are restated there.

| Dimension | Rating | Main reason |
|---|---|---|
| Build health | Good | all six gates pass on this tree |
| Security | Fair | no runtime advisory left (dev tooling still has one critical); production refuses to run tenant queries without `DATABASE_APP_ROLE`; isolation not tested on a database |
| Tenant isolation design | Fair | RLS on 180 of 185 tenant tables; 130 routes that bypass the wrapper are listed by a ratchet test; 27 of them audited ([F8B_ROUTE_AUDIT.md](F8B_ROUTE_AUDIT.md)) |
| Correctness confidence | Weak | few unit tests for about 1,390 source files; the owner's billing (WSR-013) and payroll (F21) decisions are implemented and covered by in-process PGlite tests, not by tests on a real PostgreSQL server |
| Maintainability | Fair | consistent route pattern; very large files and a duplicated page tree |
| Scalability | Fair | fine for one instance; per-process state blocks horizontal scaling |
| Operability | Weak | CI runs the gates on every pull request since 2026-12-02 (#1–#3); a Dokploy production runbook exists (#93, #95) but its first deploy is not verified here; no container build; migrations reproduce from empty by reading the SQL (F17), not run on a real server |
| Documentation | Fair | setup now documented; architecture and runbooks missing |

## 2. Gates (measured)

| Gate | Result |
|---|---|
| `npx tsc --noEmit --incremental false -p .` | 0 errors |
| `npx eslint .` | 0 errors, 140 warnings (warnings are not gated) |
| `npm run validate:migrations` | pass (0000–0126, 127 files) |
| `npx jest --ci` | pass: 65 suites, 532 tests, no `test.failing` markers |
| `npx next build` | pass, 384 static pages |
| `npm audit --omit=dev` | pass, 0 vulnerabilities; the full `npm audit` still reports 1 critical and 18 moderate in dev tooling (see DEBUGGING_PLAN §1.1) |

Type check, migration numbering and unit tests were re-measured after the SC2 and PB6 fixes
(2026-12-01); lint was last run on the whole tree after migration 0125 and on the changed files
since. The build and audit rows are from the earlier pass and were not rerun.

"Pass" here means the commands exit 0. It does not mean the code is free of defects: §4 lists what
blocks a production release.

Not run: Playwright (43 specs, need a seeded database), any migration against a database, load tests.

Status 2026-12-06: not re-run in this refresh (no dependencies installed in the docs worktree). PR #94's description reports for its head: type check clean, `validate:migrations` 0000–0139, a second `drizzle-kit generate` empty, full Jest at 244 suites / 2,769 tests (implementer-reported). CI now runs the gates on every pull request (`.github/workflows/ci.yml`); it has no `npm audit` step.

## 3. Size and shape (measured)

| Metric | Value |
|---|---|
| Source files (`src`, `.ts`/`.tsx`) | 1,389 |
| Lines in `src` | about 342,000 |
| API route files | 545 |
| Pages | 306 (207 under `c/[slug]`, 51 under the legacy `(dashboard)` tree) |
| Database tables in `schema.ts` | 210 (185 with `tenant_id`) |
| Migrations | 123 (0000–0122) on 2026-12-01; 140 (0000–0139) on 2026-12-06 |
| Files over 500 lines / over 1,000 lines | 153 / 28 |
| Largest files | `schema.ts` 5,762; insurance-estimate detail page 3,564; work-order detail page 2,407; POS page 2,128 |
| Client components (`'use client'`) | 588 files |
| `any` usages | 208 |
| `eslint-disable` comments | 374 |
| `console.log` in `src` | 108 |
| Unit-test files / Playwright specs | 16 / 43 on 2026-12-01; 243 test files (77 PGlite) / 43 specs on 2026-12-06 |
| Runtime / dev dependencies | 29 / 28 |

## 4. Security review

Static review of the changed files and of the tenant-isolation design. Secret values are never
quoted here.

### Findings

| ID | Severity | Status | Finding | Plan ref |
|---|---|---|---|---|
| WSR-001 | Low (was Critical) | Fixed for runtime | Runtime dependencies with published advisories. After the upgrade, the `xlsx` removal, dropping the unused `@react-three/drei`, moving `patch-package` to dev dependencies and overriding `exceljs`'s `uuid` to 11.1.1, `npm audit --omit=dev` reports none (2026-12-01). Dev tooling, which is installed in the deploy image, still carries `cross-spawn` 7.0.6 (critical) and `glob`/`minimatch` (moderate); no request path runs them. | F23 |
| WSR-002 | Medium (was High) | Fixed for the role-owner check (2026-12-05, PR #89); real-PostgreSQL test open | Tenant isolation failed open when `DATABASE_APP_ROLE` was unset. Production now throws instead, and after `SET LOCAL ROLE` it refuses a role that is missing, a superuser or `BYPASSRLS` (mocked-client tests only). Still unchecked: that the role owns no tenant table (an owner bypasses RLS on the 79 tenant tables without `FORCE`), and isolation on a real PostgreSQL; the one two-tenant test runs on in-process PGlite. **Status 2026-12-06:** the owner check is done: the tenant login (`pospay_tenant`) is refused when it is a superuser, has `BYPASSRLS` or belongs to a role that owns a table in `public` (`src/lib/db/login-checks.ts` lines 5–14 and 36–41, PR #89). Still open: a two-tenant test on a real PostgreSQL. | F6 |
| WSR-003 | High | Open, ratcheted; every route statically reviewed once | 132 API route files bypass the tenant wrapper or use the raw privileged client. Each is now listed with a category in `src/__tests__/fixtures/tenant-isolation-allowlist.json`, and a test fails when a new one appears or a listed one is fixed without being removed. The categories were assigned by reading imports. The 27 routes in `tenant-raw-db` and `wrapped-plus-raw-db` were then audited handler by handler (2026-12-01, [F8B_ROUTE_AUDIT.md](F8B_ROUTE_AUDIT.md)): no cross-tenant read found; three defects (A1–A3), A3 being a cross-tenant write to shared system-default rows. All three are fixed, A3 including the policy split (migration 0123), and the tenant-triggered global seed (G1) is removed. The `settings` table had the same permissive shared-row policy (A4); migration 0124 splits it, and the print and label settings routes now save to the tenant's own row; `vehicle-types/route.ts` left the list. `ai_error_logs` let tenants read and edit system error rows (A5); migration 0125 makes it tenant-only and `client-errors/route.ts` left the list, which now has 130 routes. A second static pass covered 93 of the other 104 routes: no cross-tenant read, but billing, session and audit-trail defects (AC1-AC11, SC1-SC8, PB1-PB10); AC1 (a free plan upgraded at a prorated price kept its 2099 end date) and SC1 (the admin audit trail was never written) are fixed, and so are AC5 (deactivated accounts kept signing in), AC6/PB3 (account password changes now sync to the linked company users), PB4 and SC7 (deactivated or locked admins kept open sessions), and AC7 (a company owner could set the password of a staff login linked to its own account; company-side password routes now refuse linked users); AC2, AC3, AC4, AC8, AC9, AC10, AC11, PB1, PB2, PB5, PB6, PB7, PB8, PB10, SC2, SC3, SC4, SC5, SC6 and SC8 are fixed too (see the audit; for SC8 a follow-up on 2026-12-02 replaced the admin lockout with a per-email limit and one login error message); only PB9 remains, accepted as is by the owner (2026-12-02). A third pass covered the last 11 (`tenant-session-no-db`): no cross-tenant read; item import writes to the shared vehicle catalog that only platform admins may change (TS1, Medium), two AI routes skip the per-tenant AI switch and `ai/status` shows process-wide AI state (TS2, TS3, Low), and two input-handling issues (TS4, TS5); TS1 is fixed (the import skips unknown makes and models and warns); TS2, TS4 and TS5 are fixed (2026-12-02: AI switch on both routes, hex-only colours, escaped letterhead fallback, URL check), and so is TS3 (2026-12-02: `ai/status` returns only the AI on/off flags and `ai/chat` no longer echoes the shared provider error). Every route in the list has now had one static review; none was run. **Status 2026-12-06:** the allowlist now lists 127 route files (account 35, sys-control 22, wrapped-plus-raw-db 18, tenant-session-no-db 11, public 11, auth-flow 8, auth-or-internal 7, tenant-raw-db 7, cron 4, payment-callback 3, static-file 1) and 32 non-route modules (26 marked `unreviewed`); the drop from 130 was not diffed route by route. Still open: the routes run on the raw privileged client, outside RLS; PB9 is accepted as is by the owner; the SC8 leftovers (admin device cookie, read limits on the coupon and price GETs) are in PR #96, open and not merged. | F8, F8b |
| WSR-004 | Medium | Fixed (2026-12-05), residue below | Role switching by `SET LOCAL ROLE` on a privileged login: a SQL injection inside a tenant query could `RESET ROLE` and leave RLS. Owner decision: two logins. `withTenant` / `withTenantTransaction` now use `DATABASE_URL`, the `pospay_tenant` login (migration 0138, member of `app_user`); the raw `db` client and `withoutTenant` use `DATABASE_PRIVILEGED_URL` (`src/lib/db/pool.ts`). Production refuses a missing or identical privileged URL, and refuses tenant queries when the tenant login can become a superuser, a `BYPASSRLS` role or a table owner. In production `server.ts` also checks both logins against the database before it listens (`verifyDatabaseLogins` in `src/lib/db/login-checks.ts`: different `session_user`, privileged login is superuser or `BYPASSRLS`); the per-process login check is cached for 5 minutes. Tests: `tenant-login.pglite.test.ts` (RESET ROLE stays in tenant A, SET ROLE to the owner is refused, production check refuses the owner and accepts `pospay_tenant`), `login-checks.test.ts`, `pool.test.ts`, `tenant-context.test.ts`. **Residue:** an injected `set_config('app.tenant_id', …)` can still pick another tenant inside RLS; SQL injection in the ~107 route files on the raw `db` client still runs privileged (F6). | F6 |
| WSR-005 | Medium | Fixed (2026-12-05), residue below | The app role had write access to all tables, including five tenant tables exempt from RLS and system tables such as `super_admins`. Migration 0138 revokes `INSERT/UPDATE/DELETE` from `app_user` on every platform table and RLS-exempt tenant table except the writes tenant routes make (`tenants` UPDATE, `collection_files` INSERT/DELETE, `account_tenants` UPDATE). It also revokes `TRUNCATE`, `TRIGGER` and `REFERENCES` on every table (older `GRANT ALL`s left them on 9 tenant tables, and `TRUNCATE` ignores RLS), and `EXECUTE` from PUBLIC on the eight `SECURITY DEFINER` storage functions, whose `search_path` is now pinned. `app-user-grants.pglite.test.ts` checks the exact sets and fails when a new table or definer function needs a decision. **Residue:** `SELECT` is unchanged, so `app_user` can still read platform tables such as `accounts` (password hashes); the three kept writes have no RLS, so a tenant could still change another tenant's row through an injection. | F7 |
| WSR-006 | Medium | Fixed | A constant signing secret was used when `NEXTAUTH_SECRET` was unset outside production. | F24 |
| WSR-007 | Low | Fixed | `NEXTAUTH_SECRET` doubled as the shared secret for internal HTTP calls and was compared with `!==`. Now a separate `INTERNAL_API_SECRET`, compared in constant time. | DEBUGGING_PLAN §2 |
| WSR-008 | Info | Owner action | Removed secrets and the seeded super-admin hash remain in git history. | §2.1 |
| WSR-009 | Medium | Fixed | The tenant-currency and account-currency routes returned data for any id to any signed-in caller. | DEBUGGING_PLAN §2 |
| WSR-010 | Medium | Fixed (feature removed) | Any tenant user could create, change or delete the vehicle makes and models shared by all tenants. Now super admins only. | DEBUGGING_PLAN §2 |
| WSR-011 | Low | Fixed | `GET /api/payhere/return` needed no session and redirected with the stored status (`success`, `failed`, `processing`) of any PayHere order id it was given. Now it needs an account session and sends the status only for the account's own order; another account's order gets the same `transaction_not_found` as an unknown id, and no session redirects to `/account` with no status. Tests: `src/app/api/payhere/return/__tests__/route.test.ts`. | — |
| WSR-013 | Medium | Fixed (duplicate payment and lost credit) | Owner decision, 2026-12-01: "prevent at source". (1) Duplicate payment, fixed: a PayHere page created before a plan change was applied could still be paid afterwards, and the notify callback applied the change again. Checkout and the three mutating paths of the upgrade route now refuse with 409 `PAYMENT_IN_PROGRESS` while another checkout for the same subscription is pending (`hasPendingCheckout` in `src/lib/billing/wallet-reservations.ts`, checked after the account lock), and a duplicate that still arrives is credited to the account wallet without touching the subscription (`isDuplicatePayment` in `src/app/api/payhere/notify/route.ts`). Side effect: an abandoned checkout blocks plan changes for that subscription for up to 24 h. (2) Lost credit, fixed (owner decision 2026-12-01): when a reservation has expired (24 h) and the balance no longer covers the reserved credit, a late card payment for an upgrade no longer gets the upgrade; the full card amount is credited to the wallet and the subscription and tenant are left unchanged, so a locked tenant stays locked (`debitReservedWalletCredit` and `creditPaymentToWallet` in the notify route). Separately fixed: a trial company whose wallet covered the new plan price could not upgrade at all; checkout now charges a trial's first plan in full by card with no wallet credit, and the owner decided on 2026-12-01 to keep that until the billing rework (D6). Tests: PGlite route tests in `src/app/api/__tests__/payhere-notify.pglite.test.ts` cover duplicate and newer-sibling payments, trial and paid upgrades, redelivery, a bad signature and the lost-credit case, and `hasPendingCheckout` has unit tests. `src/app/api/__tests__/payhere-checkout.pglite.test.ts` covers the 409 `PAYMENT_IN_PROGRESS` refusal at the route level (one pending row after the refused second checkout) and a pending checkout older than 24 h not blocking a new one, and a trial subscription's upgrade (one pending row charged the full new-tier price, `walletCreditApplied` 0 although the account holds wallet balance), and the notify file has a test of two identical deliveries sent together that apply the payment once. PGlite runs every query on one connection, so that test proves the status transition processes the payment at most once, not row-lock behaviour under real concurrency. Still untested: concurrency on a real PostgreSQL server. **Status 2026-12-06:** these PayHere paths are dormant for now. `POST /api/payhere/checkout` answers 503 `CARD_PAYMENT_UNAVAILABLE` before any write because PayHere cannot charge KWD (PR #80, `route.ts` lines 26–32); no screen calls it; the upgrade route and the pricing tiers were removed (PR #94) and wallet top-ups are paused. The code and its tests remain until the D6 connectors replace them. **Status 2026-12-06 (D6 PR 3a): replaced.** The gateway layer (`src/lib/payments/gateways/`) and the card routes (`POST /api/billing/checkout`, `POST /api/billing/webhook/[provider]`, `GET /api/billing/return`) took over; the PayHere code and its tests are deleted, and `payhere_transactions` stays as read-only history. A duplicate successful payment is recorded as `duplicate` for the admin and never credits the wallet (owner decision 2026-12-06); the pending-checkout guard is `hasPendingGatewayCheckout` in `src/lib/billing/pending-checkout.ts`, and the webhook pipeline is `handleGatewayWebhook` in `src/lib/payments/gateways/webhook.ts`, which always reads the status from the provider again instead of trusting the body of the webhook. | DEBUGGING_PLAN §2 |
| WSR-012 | Low | Open; audited statically | 17 calls in 8 files outside `src/lib/db` set `app.tenant_id` by hand without `SET LOCAL ROLE`. One static pass over the call sites (by a subagent; only the lines cited here were re-checked) found every query scoped by the application itself (tenant id from the session, the route's own lookup or the cron loop; writes carry an explicit `tenant_id` or row id). Whether RLS adds anything depends on the login role. The documented setup (`.env.example`, lines 6–10) requires a login that bypasses RLS (superuser or BYPASSRLS); with it, RLS applies at none of these sites and the application scoping is the only protection. Only if the login is an ordinary role does each policy's `TO` clause matter: the `users` policy has none (`0017:86`, FORCE at `0017:356`, not recreated by any later migration), so the hand-set id binds there; `pos_profile_users` has FORCE RLS (`0039:137`) but its policy is recreated `TO app_user` only (`0099`, lines 45 and 64–89), so on a database built by `db:migrate` alone that login would be denied every row there and the `pos_profile_users` insert in `setup/complete` would fail. `drizzle/rls_comprehensive.sql:446` recreates that policy for all roles, but only where the file is applied by hand (F8c). None of this was run on a database. Fixed in this pass: `setup/complete` now filters the existing-user lookup by `tenant_id` instead of relying on RLS, and checks the owner before revealing whether setup is complete; the unused `createCompanySafely` was deleted. Also fixed: all six cron auth checks (four routes under `src/app/api/cron/`) compared the bearer secret with plain `===`/`!==`; they now call `isValidCronAuthorization` (`src/lib/security/internal-secret.ts`), a constant-time compare that refuses an unset or empty `CRON_SECRET`. Noted, left as is: `account/companies/route.ts:23` falls back to `DATABASE_URL` when `DATABASE_URL_ADMIN` is unset. The delete path then runs `SET LOCAL session_replication_role = 'replica'`, which PostgreSQL allows only for a superuser (or, from version 15, a role granted `SET` on that parameter), so on any other login the delete errors and rolls back rather than running with less privilege. This audit covered these call sites only; the routes of WSR-003 were reviewed separately, statically, in [F8B_ROUTE_AUDIT.md](F8B_ROUTE_AUDIT.md). **Status 2026-12-06: still open, not re-audited.** Today `set_config('app.tenant_id', …)` appears 15 times in the same 8 files outside `src/lib/db` (it was 17 calls in 8 files); `account/companies/route.ts:42` now reads `DATABASE_URL_ADMIN`, then `DATABASE_PRIVILEGED_URL`, and only then `DATABASE_URL`, which is now the non-superuser tenant login. `rls_comprehensive.sql` is still not part of the journal (F8c). | F8b, F8c |

A sweep of the whole tree (including `graphify-out/`, `e2e/`, `stress-tests/` and the journal backups)
found no remaining credentialed connection strings, upstream hosts, upstream owner names, or
password-hash literals. The only literal left is the placeholder test secret in `jest.setup.js`.

### Release decision

**CONDITIONAL** (was BLOCK). No confirmed critical finding remains, but a production deployment
should wait until all of the following hold:

1. A two-tenant integration test on a disposable PostgreSQL, using the real migrations and the
   configured `DATABASE_APP_ROLE`, reads zero rows of the other tenant, and the deploy checks that
   this role owns no tenant table (F6).
2. Migrating an empty database with `npm run db:migrate` succeeds (F17, F9), and the deploy step
   that runs it has been exercised once on the target host (F12).
3. `npm audit --omit=dev` stays at zero in CI (F23; it passes on this tree).

None of these was possible here: nothing was run against a database. This does not block creating
the new repository and starting development.

*Status 2026-12-06:* condition 1: the "role owns no tenant table" part is done (PR #89, `login-checks.ts`); the two-tenant test on a real PostgreSQL is still not done. Condition 2: the migrations no longer need the manual role by reading the SQL (F17: `0026` creates `app_user`); the Dokploy deploy step that runs them has not been verified by this refresh. Condition 3: not met in CI (`ci.yml` has no `npm audit` step); the 2026-12-01 audit figure was not re-run. The decision stays CONDITIONAL.

### Coverage and residual risk

- Reviewed: the files changed in this pass, `src/lib/db/tenant-context.ts`, the RLS statements of
  all journaled migrations, the app-role grants, the lockfile diff, `npm audit` output.
- Not reviewed: the 545 API routes individually, authentication and session code, file upload,
  payment webhooks, the `SECURITY DEFINER` functions (21 occurrences in the journaled migrations), WebSocket authorisation, CSP and headers.
- Checks not run: any test with two tenants on a real database; dynamic testing of any kind.
- Lockfile: adding the four test packages changed 35 existing lock entries, all in the Jest family or
  its resolver (`@jest/*`, `expect`, `pretty-format`, `unrs-resolver`, `@sinclair/typebox`,
  `napi-postinstall`). No runtime dependency version changed. All entries resolve to
  `registry.npmjs.org`.

## 5. Maintainability and refactoring

**What is good**

- One consistent API route pattern. The knowledge graph shows the most connected functions are
  `logError` (1,143 edges), `withTenant` (962), `authWithCompany` (944), `requirePermission` (940),
  `logAndBroadcast`, `validateBody` and `validateParams`: routes authenticate, check a permission,
  validate input, and log, in the same way.
- TypeScript strictness holds: 0 type errors, no `@ts-ignore`, only 2 `TODO` markers.
- Lint has no errors after this pass. It was failing with 47 errors before it, and the warnings
  that remain are not gated.

**What costs effort**

| # | Issue | Evidence | Refactor |
|---|---|---|---|
| R1 | Duplicated page tree | `(dashboard)` has 51 pages mirroring `c/[slug]`; the pairs are near-identical in size (insurance estimates 3,564 vs 3,529 lines) | confirm `(dashboard)` is unused, then delete it (F15d) |
| R2 | Very large page components | 28 files over 1,000 lines, mostly detail pages that hold data loading, state, modals and layout together | split per page into a data hook, section components and modal components; start with POS, work order, insurance estimate |
| R3 | Single 5,762-line `schema.ts` | 210 tables in one file | split by domain (`schema/sales.ts`, `schema/inventory.ts`, …) and re-export; no behaviour change |
| R4 | Lint suppressions | 374 `eslint-disable` comments, 208 `any` | list by rule, fix the cheap ones, and forbid new suppressions without a reason |
| R5 | Accounting and auto-posting code is loosely organised | the graph's accounting and auto-posting communities have very low cohesion (0.015–0.03), which suggests rules spread across route handlers; not confirmed file by file | move posting, stock and payroll rules into `src/lib/<domain>` services with unit tests, keep routes thin |
| R6 | Brand and market constants spread out | `retailsmarterp.com` in 40 files; LKR, PayHere, `+94` defaults | one brand/config module (spec Phase 3) |
| R7 | Money as `numeric(…,2)` (282 columns) and JS numbers; LKR defaults | payroll rounds with `Math.round(x * 100) / 100` | per-currency minor units and a decimal library (spec Phase 4, F15c) |
| R8 | Loose SQL and scripts at the repository root | `rls_comprehensive.sql`, `triggers.sql`, `add-indexes.sql`, two migration-table rewrite scripts | fold into the baseline migration or delete (F8c, F10) |
| R9 | Debug logging | 108 `console.log` calls in `src` | a small logger with levels; remove the rest |

## 6. Scalability

Assessed statically; no load test was run.

| Area | Status | Detail |
|---|---|---|
| Database access | Fair | one shared `pg` pool, `max: 20`, no statement timeout. Every tenant request opens a transaction (`BEGIN`, `set_config`, `SET LOCAL ROLE`), which is correct for RLS but holds a connection for the whole handler. Plan for a pooler in transaction mode and set a statement timeout. |
| Horizontal scaling | Weak | the WebSocket hub lives in the custom `server.ts` process, and 15 modules under `src/lib` and `src/app/api` keep state in module-level `Map`s (caches, rate limits). With two instances, a broadcast would reach only one instance's clients and limits would be per instance (static). There is no Redis or queue dependency. |
| Background work | Weak | no job-queue dependency; work that outlives a request can only run inside request handlers or cron endpoints. |
| Multi-tenant data growth | Unknown | RLS policies filter on `tenant_id`; whether every large table has a matching `(tenant_id, …)` index was not checked. `add-indexes.sql` exists outside the migration journal, which suggests indexes were added by hand. |
| Front end | Fair | 588 client components and several 2,000-line pages mean large bundles on the busiest screens; POS should be measured first. |
| Build | Good | production build completes; 384 static pages generated. |

Targets in the specification (POS search under 200 ms p95 at 50,000 items per tenant) are untested.

## 7. Reliability and operations

- **Migrations are not reproducible from empty** without a manual role (F17), and ties in the journal
  can skip migrations on partially migrated databases (F9). A baseline migration fixes both.
- **Migrations now run in one place** (F12, fixed): Railway's `preDeployCommand` runs
  `npm run db:migrate` and a failure stops the deploy; `npm start` no longer migrates. Not yet
  exercised on Railway. Status 2026-12-06: Railway is no longer the target. The Dokploy run command is
  `npm run db:migrate && npm start` (owner decision 2026-12-05; `DEPLOY_DOKPLOY.md` §1, PRs #93 and #95);
  `railway.json` and the README's Railway lines remain but are stale for hosting. Not exercised on Dokploy
  by this refresh.
- **Two production-only variables** must be set or the app refuses to work: `DATABASE_APP_ROLE`
  (tenant queries throw) and `INTERNAL_API_SECRET` (`server.ts` exits). Both are in `.env.example`
  and the README.
- **No CI.** There is no workflow under `.github/workflows`. The gates in §2 run only by hand.
  Status 2026-12-06: fixed. `.github/workflows/ci.yml` runs type check, lint, migration numbering
  and tests on every pull request (PRs #1–#3, 2026-12-02), with a fast path for docs-only changes.
- **No container build.** There is no `Dockerfile`; deployment is tied to `railway.json`.
  Status 2026-12-06: still no `Dockerfile`; Dokploy builds with Nixpacks from `nixpacks.toml`.
- **Error handling** is centralised through `logError`, which is good, but `package.json` has no error-tracking or
  structured-logging dependency.
- **Backups and restore** are not described anywhere in the repository. Status 2026-12-06: the Dokploy
  runbook has a backup section (`DEPLOY_DOKPLOY.md` §8, daily to Cloudflare R2) and a rollback section (§11);
  neither has been run by this refresh.

## 8. Testing

- Unit tests: 16 files on 2026-12-01 (243 test files on 2026-12-06, 77 of them PGlite suites). They cover payroll formulas and salary slips, two setup-wizard components,
  migration/journal integrity, RLS coverage, contact config, the E2E fixture, tenant context, the
  tenant-isolation inventory ratchet, the internal API secret check, shared-data authorization,
  spreadsheet import limits, AI chat tool permissions, and one tenant-isolation test on an
  in-process PGlite database (`src/lib/db/__tests__/tenant-isolation.pglite.test.ts`; no network,
  no `DATABASE_URL`), plus the free-wallet calculation on PGlite
  (`src/lib/billing/__tests__/wallet-reservations.pglite.test.ts`). PGlite has a single
  connection, so neither can test races or concurrent checkouts.
- No test is marked `test.failing`. The F20 and F22 markers went with code fixes. The F21 marker
  went because the test expected the wrong rule; the test was corrected, not the code
  (DEBUGGING_PLAN §2).
- Added in the fix pass: the production guard in `withTenant`/`withTenantTransaction` (rejects
  before opening a connection when `DATABASE_APP_ROLE` is unset), the tenant-isolation inventory
  ratchet (`src/__tests__/tenant-isolation-inventory.test.ts`), and division acceptance in the
  payroll formula checker. The ratchet reads imports and calls; it does not inspect queries.
- Shared-data authorization (`src/app/api/__tests__/shared-data-authorization.test.ts`): the tenant
  and account currency routes return 403 for another tenant's or account's ID (WSR-009), and a
  non-super-admin cannot create a vehicle make (WSR-010). Auth and DB are mocked at the module
  boundary. Side effect of the fix: a tenant staff session without an `accountId` now gets 403
  from `/api/accounts/[accountId]/currency`. The only client of that route, `useAccountCurrency`,
  falls back to LKR on a non-OK response, but nothing in `src` calls the hook today, so no screen
  changes. The LKR default goes away with the Gulf-currency work (D2/F15c).
- No unit tests exist for sales, stock, accounting postings, tax, discounts or permissions.
  PGlite tests cover `nextDocumentNumber` (`src/lib/db/__tests__/document-number.pglite.test.ts`),
  the free-wallet calculation and `hasPendingCheckout`, the PayHere notify route including
  duplicate and lost-credit payments, the checkout route's 409 `PAYMENT_IN_PROGRESS` refusal and
  its trial-upgrade path, the salary-slip warning, the payroll-run warnings
  (`src/app/api/__tests__/payroll-runs-warnings.pglite.test.ts`), and the F21 default `Basic` component seeded by both `createMinimalDefaults`
  and `createSeedData` (`src/lib/setup/__tests__/create-seed-data.pglite.test.ts`).
- The tenant-context tests assert the SQL sent to a fake client. They prove the code asks for the
  role switch; they do not prove PostgreSQL isolates tenants. That needs the integration suite on a
  real database (spec Phase 1, step 5).
- Review of the new tests found and corrected two weaknesses: the RLS test was wrapped in
  `it.failing` and would have accepted a new table without RLS, and one component test had replaced
  accessible role queries with DOM traversal.

## 9. Recommended order of work

1. New repository from a squashed history; CI running the six gates. (Status 2026-12-06: done — the repository
   starts at `a806427` and CI runs on every pull request, without an `npm audit` step.)
2. Update `cross-spawn` in dev tooling once a fixed release has aged; drop the `uuid` override when
   `exceljs` ships a fixed dependency (F23).
3. Two-tenant integration tests on a real PostgreSQL and a deploy-time check that the app role owns
   no tenant table (F6; the role-attribute check is done); work the route allowlist
   down (F8b): the `tenant-raw-db` and `wrapped-plus-raw-db` categories are audited; A1, A2 and
   A3 (route level and policy split, migration 0123), A4 (`settings` split, migration 0124), A5
   (`ai_error_logs` strict isolation, migration 0125) and G1 are fixed; a second pass audited 93
   of the remaining 104 routes (findings AC1-AC11, SC1-SC8, PB1-PB10; AC1, AC2, AC3, AC4, AC5, AC6/PB3, AC7, AC8, AC9, AC10, AC11, PB1, PB2, PB4, PB5, PB6, PB7, PB8, PB10, SC1, SC2, SC3, SC4, SC5, SC6, SC7 and SC8 fixed) and a third
   pass the last 11 (TS1-TS5, all fixed); fix the open findings.
4. Baseline migration (F9, F17, F8c, F10, F11), tested from an empty database. The owner decided
   on 2026-12-01 that no existing database is carried over (spec D7); writing the baseline waits
   for the owner's go-ahead.
5. Delete the legacy `(dashboard)` tree (R1), then split the largest pages (R2) as features touch them.
6. Rebrand and localisation (spec Phase 3), and the replacement of the shipped currencies with the
   Gulf currencies at exact 3-decimal precision (spec §5, decided by the owner on 2026-12-01).
7. Gap analysis against the PosPay PRD (spec §6), then a specification and plan for what is missing.
