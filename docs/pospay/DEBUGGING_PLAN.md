# POSPAY_NEW — Debugging & Hardening Plan
> Archived diagnostic at its original path. Reproduction notes and results describe the recorded baseline. Use [current findings](../ISSUES.md) before acting. Historical instructions are not a live queue.
**Refreshed 2026-12-06** against `pospay/main` at `5c06a85` (merged PRs up to #97): every finding still open on 2026-12-01, the owner decisions D2, D6 and D7, and the Railway-only deploy notes were re-checked against the code, the migrations and the merged PRs. Re-checked rows carry a line starting "Status 2026-12-06". Counts and gate figures not marked with that date are from 2026-12-01 and were not re-measured. PR #96 (security B2) was still open when this was written and is not counted as fixed.

Status date of the original pass: 2026-12-01. Scope: the fork of Retail Smart ERP checked out in this repository.

This plan records what was **found**, what was **fixed** in this pass, and what is **still open**.
It does not claim the code base is bug-free. "Fixed" means changed in the working tree and checked
by the gates listed in §1. Nothing here was run against a real or external database. One unit-test
suite runs the journaled migrations in in-process PGlite, as superuser, with no `DATABASE_URL` and no
network (§2.2); every other statement about database behaviour is from reading the SQL and the code
("static"), and is marked so where it matters.

## 1. Gate results (this pass)

| Gate | Command | Result |
|---|---|---|
| Type check | `npx tsc --noEmit --incremental false -p .` | 0 errors |
| Lint | `npx eslint .` | 0 errors, 140 warnings (warnings are not gated) |
| Migration numbering | `npm run validate:migrations` | pass (0000–0126, 127 files, no duplicates) |
| Unit tests | `npx jest --ci` | pass: 65 suites, 532 tests, no `test.failing` markers left (see §1.1) |
| Build | `npx next build` | pass (exit 0), 384 static pages generated |
| Dependency audit | `npm audit --omit=dev` | pass (0 vulnerabilities); the full `npm audit` still reports dev-only advisories (see §1.1) |

Measured 2026-12-01, with no `DATABASE_URL` set. Type check, migration numbering and unit tests
were re-measured after the SC2 and PB6 fixes; lint was last run on the whole tree after migration 0125
and on the changed files since. The build and dependency audit rows were not rerun.

Status 2026-12-06: not re-run in this refresh (no dependencies are installed in the docs worktree). PR #94's description reports for its own head: type check clean, `validate:migrations` 0000–0139, a second `drizzle-kit generate` empty, and the full Jest run at 244 suites / 2,769 tests (implementer-reported). CI (`.github/workflows/ci.yml`, PRs #1–#3, 2026-12-02) now runs the project gates on every pull request; it has no `npm audit` step.

### 1.1 Gate notes

- **Lint.** `npm run lint` was failing with 47 errors when this pass started, so `npm run ci` could
  not pass (F28). The errors are fixed; the warnings that remain are mostly unused variables, `<img>`
  instead of `next/image`, and stale `eslint-disable` directives, and are not gated.
- **Unit tests.** No test is marked `test.failing`. The F20 and F22 markers went when those code
  defects were fixed. The F21 marker went because the test's expectation was wrong, not because
  the code changed (§2, F21). The owner can reverse that.
- **Dependency audit.** `npm audit --omit=dev` passes after three manifest changes, none of which
  installs a release newer than what the lockfile already held except `uuid` 11.1.1:
  - `@react-three/drei` removed from `dependencies`; nothing in the code base imports it. It was the
    only production path to `cross-env` → `cross-spawn`. `@react-three/fiber` and `three` are also
    unused but carry no advisory and were left in place.
  - `patch-package` moved to `devDependencies`. `postinstall` still runs it; this is safe because
    every install path used here installs dev dependencies (`nixpacks.toml` runs
    `npm ci --include=dev`). A host that installs with `--omit=dev`, or runs a plain `npm ci` with
    `NODE_ENV=production` set at install time, would fail at `postinstall`.
  - `overrides.exceljs.uuid` pinned to `11.1.1` (fixes GHSA-w5hq-g745-h8pq). `exceljs` only calls
    `v4()`; a workbook with a data-bar conditional format, which is the code path that calls it, was
    written and read back successfully with the override in place.
  - The full `npm audit` still reports 1 critical and 18 moderate advisories, all in dev tooling:
    `cross-spawn` 7.0.6 (GHSA-ghv9-86vm-4v8m, through `eslint`, `jest`, `ts-jest` and
    `patch-package`) and `glob`/`minimatch`. Dev dependencies are installed in the deploy image, so
    they are present there, but no request path runs them. The fixed `cross-spawn` releases
    (7.1.0–7.1.2) were two to three days old on 2026-12-01; re-check and update once they have aged.
- **Coverage is thin.** 21 unit-test files covered a code base of about 1,390 source files on 2026-12-01; on 2026-12-06 `src` holds 243 test files, 77 of them in-process PGlite suites (counted by file name). The 70 %
  coverage threshold in `jest.config.js` is only applied with `--coverage`, and that run is not a
  gate yet. The 43 Playwright specs were not run: they need a seeded database and the `E2E_*`
  variables.
- **Build warnings.** Next.js reports the `middleware` file convention as deprecated in favour of
  `proxy`, and warns about two lockfiles. The lockfile warning comes from building inside a git
  worktree below the main checkout and will not appear in a normal clone.
- **Type check in a sandbox.** `tsc` writes `tsconfig.tsbuildinfo`; where that file is read-only, use
  `--incremental false`.

## 2. Fixed in this pass

| ID | Finding | Fix |
|---|---|---|
| F1 | Upstream secrets committed in `railway.json`, DB maintenance scripts and `apply_rls_fix.sh` (auth secret, DB credentials and host). | All values moved to env vars (`DATABASE_URL`, `DATABASE_URL_ADMIN`, `NEXTAUTH_SECRET`). Scripts refuse to run without them. `.env.example` documents every variable. |
| F2 | Migration `0029_seed_super_admin.sql` created an upstream super-admin with a known password hash on every new database. | Body replaced with a no-op (`SELECT 1;`); journal entry kept so ordering is unchanged. Super admins are now created only by `npm run db:seed-admin` with `SUPER_ADMIN_EMAIL` / `SUPER_ADMIN_PASSWORD`. |
| F3 | `0119_label_templates.sql` and `0120_label_shape.sql` were missing from `drizzle/meta/_journal.json`, so `db:migrate` never created `label_templates`; `/api/label-templates/*` would fail on a fresh database. | Journal entries 119 and 120 added (strictly later timestamps). `0120` made idempotent (`ADD COLUMN IF NOT EXISTS`) for databases where it was applied by hand. **Not exercised against a database.** |
| F4 | Upstream owner identity in code and docs: personal bootstrap script, funding file, sponsor badges, author/support links, hard-coded `@retailsmarterp.com` contact addresses, a personal Navbar link, uploaded customer images in `public/uploads`, and README screenshots showing a real person's name and a customer's business name and logo. | Screenshots and their README section deleted (retake them from a demo tenant). The rest removed or replaced with `src/lib/config/contact.ts` (env-driven, `example.com` fallback). `public/uploads/` is now git-ignored. The GPL-3.0 `LICENSE` and upstream copyright notice are kept, as the licence requires. |
| F5 | E2E fixtures contained real-looking user passwords. | `e2e/fixtures/auth.ts` reads `E2E_*` env vars and throws a clear error when one is missing. |
| F16 | Unit-test infrastructure was not installed: `jest`, `ts-jest`, `jest-environment-jsdom` and `identity-obj-proxy` were referenced by `jest.config.js` but missing, and there was no `test` script. | Packages installed as devDependencies, `test` and `test:watch` scripts added, Playwright specs excluded from Jest. Five new test files cover migration/journal integrity, RLS coverage, contact config, the E2E fixture and tenant context. |
| F19 | Payroll: `NaN` and `Infinity` were accepted as salary-component abbreviations. The reserved-name set stored them in mixed case while the lookup lowercases the candidate (`src/lib/payroll/formula-engine.ts`). | Set entries are now all lowercase; the existing test passes again. |
| F24 | `server.ts` fell back to a constant, source-visible `NEXTAUTH_SECRET` whenever the variable was unset and `NODE_ENV` was not `production`. A staging host without the variable would sign sessions with a public key. | The fallback is now a random per-process value. Production still refuses to start without the variable. |
| F25 | The "add category" and "remove category" buttons in the setup wizard's retail step had no accessible name (icon only). | `aria-label` added; tests query the buttons by role again. Other icon-only buttons were not audited. |
| F27 | `scripts/migrate-files-to-unified.ts` silently fell back to a local default connection string. | `DATABASE_URL` is now required. |
| F28 | `npm run lint` failed with 47 errors: `require()` flagged in CommonJS Node scripts (24), Playwright's `use` fixture callback flagged as a React hook (2), `any` in e2e specs, one script and one page (12), `prefer-const` (5), and impure calls during render (4, see F29). | `eslint.config.mjs` now treats root and `scripts/` `.js` files as CommonJS and switches the hooks rule off for `e2e/`; the remaining errors were fixed in the code, with no `eslint-disable` added. |
| F29 | Both "new label template" pages (`barcode/label-templates/new`, `settings/label-templates/new`) built element ids with `Date.now()` and `Math.random()` during render, so the preset data handed to the designer changed on every re-render. | The preset data is computed once per mount. The two pages are duplicates of each other; merging them is refactor work. |
| F6 (part) | Tenant isolation silently fell back to application filters when `DATABASE_APP_ROLE` was unset. | `withTenant` and `withTenantTransaction` now throw before taking a pool client when `NODE_ENV=production` and `DATABASE_APP_ROLE` is unset or empty (`src/lib/db/tenant-context.ts`). The check runs at call time, not module load, because `next build` runs with `NODE_ENV=production`. Behaviour outside production is unchanged. In production, after `SET LOCAL ROLE`, the first call also reads `rolsuper` and `rolbypassrls` for `current_user` from `pg_roles` and refuses (rolling back, callback never run) when the role is missing, a superuser, or has `BYPASSRLS`. Only a passing check is cached, per process. Covered by mocked-client tests in `src/lib/db/__tests__/tenant-context.test.ts`; not exercised against a real database. What stays open is in §3, F6. |
| F12 | `npm start` ran `db:migrate` and continued on failure; `railway.json` used keys that are not Railway config (`postdeploy`, `variables`). | `npm start` is now `node server.js` and never migrates. `railway.json` adds `$schema` and runs `npm run db:migrate` as `deploy.preDeployCommand`, so a failed migration stops the deploy. `SKIP_MIGRATIONS` and `REQUIRE_MIGRATIONS` are gone. `nixpacks.toml` installs dev dependencies, so `drizzle-kit` is available at pre-deploy. Hosts other than Railway must run `npm run db:migrate` themselves (README, "Production deployment"). **Not exercised on Railway.** Status 2026-12-06: Railway is no longer the deploy target. Production is set up on Dokploy with `/bin/sh -c "npm run db:migrate && npm start"` as the run command (owner decision 2026-12-05; `DEPLOY_DOKPLOY.md` §1, PRs #93 and #95); `npm start` itself still never migrates. `railway.json` and the README lines on Railway (README.md:72, 144) remain in the tree and are stale for hosting; `nixpacks.toml` is still the Dokploy builder. The Dokploy path was not exercised by this refresh. |
| F13 | `drizzle/meta/_journal.json.bak` and `.bak2` were tracked. | Deleted. |
| F18 | The sys-control dashboard queried the database while the build generated pages. | `export const dynamic = 'force-dynamic'` on `src/app/sys-control/(protected)/page.tsx`. |
| F20 | `validateFormula` never parsed, so `base *` and `(base + gross` passed validation. | A syntax-only parser (`SyntaxChecker` in `src/lib/payroll/formula-engine.ts`) now runs during validation; unknown identifiers are still allowed. The `test.failing` marker is removed. |
| F22 | Employer-payable deductions were subtracted from net pay but left out of `totalDeductions`. | Owner decision, 2026-12-01: `totalDeductions` includes them, so gross − deductions = net on the slip. The `test.failing` marker is removed. |
| F21 (test) | A payroll test expected gross pay to include the base salary (more than 50,000; the code returns 35,000). | The test was wrong. Two other tests in the same file, unchanged from upstream, expect gross to exclude base: 0 with no components, 25,000 from a single "Basic Pay" component. The salary-slip submit route posts `grossPay` to the ledger, and nothing adds base on top. The test now asserts the exact values (gross 35,000, deductions 8,000, net 27,000) and the `test.failing` marker is removed. This was a test correction made under the owner's delegated approval, not a code fix; the owner can reverse it. The payroll gap behind it is handled in the next row (F21). |
| F21 | New tenants had no earning component that pays the base salary, and an employee with no active salary structure got a slip with gross 0 (commission aside) and no warning. | Owner decision, 2026-12-01: "default Basic + warning". Gross is still earning components plus commission (adding base would pay it twice where a base-derived component exists). `createSeedData` (`src/lib/setup/create-seed-data.ts`, `seedSalaryComponents`) inserts an earning component `Basic` (abbreviation `BASIC`, formula `base`) for every new tenant; no salary structure is created or assigned. `POST /api/salary-slips` and `POST /api/payroll-runs` still create the slip but return `warnings: string[]` (always present) naming each employee with no active salary structure; the pages that call those endpoints (`(dashboard)/hr/salary-slips`, `(dashboard)/hr/payroll-runs`, `c/[slug]/hr/payroll-runs`) show them as warning toasts. The seed and both warnings have PGlite tests (`create-seed-data.pglite.test.ts`, `salary-slips-warnings.pglite.test.ts`, `payroll-runs-warnings.pglite.test.ts`). Not done: no backfill for existing tenants, one toast per employee in a payroll run, and no unique index on `salary_components (tenant_id, abbreviation)`. |
| F23 | Runtime dependencies had 29 published advisories (5 critical). | Upgraded `next` 16.4.6, `next-auth` 5.0.0-beta.32 (patch re-applied as `patches/next-auth+5.0.0-beta.32.patch`), `drizzle-orm` 0.45.4, `ws` 8.23.1, `zod` 4.6.7, `sharp` 0.35.6. `eslint-plugin-react-hooks` is pinned to 7.0.1 through `overrides`: the newer version brought in with the upgrade reported 257 new lint errors. `xlsx` 0.18.5 (high, no fixed release on npm) is uninstalled: spreadsheet import (`src/lib/import-export/import-utils.ts`) and the viewer (`src/components/viewers/ExcelViewer.tsx`) now use `exceljs`. Behaviour changes: legacy `.xls` uploads are rejected with a message; import files are capped at 10 MB (CSV included) and 50,000 rows (more rows is an error, not a silent truncation); dates are read as `YYYY-MM-DD`; cells holding a formula error become empty. What remains is in §3, F23. |
| WSR-007 | `NEXTAUTH_SECRET` doubled as the shared secret for internal calls and was compared with `!==`. | New `INTERNAL_API_SECRET`, compared in constant time (`src/lib/security/internal-secret.ts`), used by the edge tenant lookup and the WebSocket broadcast. `server.ts` exits at startup in production without it and uses a random per-process value in development. |
| WSR-009 | `GET /api/tenants/[tenantId]/currency` and `GET /api/accounts/[accountId]/currency` read through `withoutTenant` for any signed-in caller and any id. | Both return 403 unless the caller belongs to that tenant or owns that account, or is a super admin. Staff sessions without an `accountId` now get 403 on the account route. `useAccountCurrency` would fall back to LKR on that 403, but nothing in `src` calls it today; the LKR default goes with D2/F15c. |
| WSR-010 | Vehicle makes and models are shared across tenants, yet any tenant user could create, change or delete them. | Mutations are limited to super admins. This removes a feature: tenants can no longer add their own makes and models. |
| F10 | `rebuild-migration-table.js` and `update-drizzle-migrations.js` rewrite `drizzle.__drizzle_migrations` and break later migrations. | Both refuse to run without an explicit `--i-know` flag. They still do what they did before when the flag is given; delete them after the baseline (F9). |
| Schema drift | A database built only by `db:migrate` lacked `saved_reports` (no migration created it) and `insurance_estimate_attachments.file_hash` (its only `ADD` sat in a `CREATE TABLE` that a fresh database skips). | `drizzle/0121_fresh_db_schema_drift.sql`, idempotent: creates `saved_reports` with RLS and a tenant policy, adds the column. `0093` and `0099` skip `saved_reports` when it does not exist yet. Found by replaying every migration into an empty in-process PostgreSQL (PGlite, test-only, no network, no `DATABASE_URL`). |
| F8b (batch A) | Over-fetching and race conditions on account, sys-control and payment routes. | User relations in API responses return only `{id, fullName, email, role}` (68 call sites). Sys-control list routes select an explicit column list. R2 cleanup builds its keep-set from every file-reference column found in `information_schema`, refuses with 409 when that set is empty, and only lists objects (no age filter). Approving a subscription payment runs in a transaction with `FOR UPDATE` and a conditional update; a second approval gets 409. Recording a payment on a void sale returns 400. |
| F8b (batch B) | PayHere amounts, wallet credit and tier came from the client; payment notifications, OTP attempts and reset tokens were open to replay or races; AI chat tools ignored the caller's permissions. | Checkout computes amount, tier and wallet credit on the server and ignores the client amount; a pending company is priced from its own `tierId` and `billingCycle`. The notify callback marks the transaction `success` with a conditional update, and only that winner applies side effects; company activation is retried on a later notify if it failed. Wallet credit is debited only when payment succeeds. OTP attempts increment atomically. Signing in with Google to an account whose email was never verified clears its password and revokes its sessions. Account and staff reset tokens are single-use (`iat` checked against `passwordChangedAt`, plus a conditional update). Each AI chat tool declares a `requiredPermission`; the tool catalog and tool execution are both filtered by `hasPermission`. |

**Behaviour changes from the F8b batches that users will notice:**
- Cashiers and waiters no longer get AI chat answers about sales totals, item search or module
  information; those tools need permissions their roles do not hold.
- Wallet credit is reserved at checkout and debited only by the notify callback. The checkout and
  the wallet-paid upgrade now count as spendable only the balance minus the credit held by other
  pending PayHere transactions of the same account created in the last 24 hours
  (`src/lib/billing/wallet-reservations.ts`, computed under the account row lock).
- **WSR-013, duplicate payment for one plan change: fixed (owner decision 2026-12-01, "prevent at
  source").** A PayHere page created before a plan change was applied could still be paid afterwards,
  and the notify callback then applied the change a second time. Now:
  - `hasPendingCheckout` in `wallet-reservations.ts` is the one definition of a pending checkout
    (`status = 'pending'` and `created_at` inside the 24 h reservation window, the same predicate
    the free-wallet query uses); the remaining time is computed in SQL on the database clock.
  - `POST /api/payhere/checkout` locks the account row for every checkout that has a subscription,
    then refuses with 409 `{ code: 'PAYMENT_IN_PROGRESS', retryAfterSeconds }` while another
    checkout for that subscription is pending. The checkout parameters are generated inside the
    transaction, so a failure there rolls the pending row back instead of blocking the
    subscription for 24 h. Checkouts for a pending company (no subscription) are unchanged.
  - The upgrade route (`account/subscriptions/[tenantId]/upgrade`) runs the same check after the
    account lock and before any write on all three mutating paths: zero amount due (now a
    transaction with the stale-subscription guard), wallet payment, and downgrade. The preview stays
    read-only.
  - A payment that still arrives as a duplicate is credited to the account wallet (a `credit` row
    in `credit_transactions`, description `Duplicate payment credited to wallet (order …)`) and
    leaves the subscription, tenant and wallet reservation untouched (`notify/route.ts`,
    `isDuplicatePayment`). A payment counts as a duplicate when its upgrade target is already the
    subscription's tier and billing cycle on a non-trial subscription, or when a newer `success`
    payment exists for the same subscription (compared on `created_at` in SQL).
  - What remains: a checkout abandoned without paying blocks plan changes for that subscription
    until its 24 h window ends; pending rows created before this change are caught only by the
    "newer successful payment" rule; the reservation window was not matched to how long a PayHere
    page can still be paid.
  - **Lost credit: fixed (owner decision 2026-12-01).** When a card payment for an upgrade arrives
    after its wallet reservation lapsed and the balance no longer covers the reserved credit, the
    upgrade is not applied. The full card amount is credited to the wallet (a `credit` row,
    description `Late upgrade payment credited to wallet; reserved wallet credit no longer
    available (order …)`), an error is logged, and the subscription and tenant are left as they
    were, so a locked tenant stays locked until the customer pays again (`debitReservedWalletCredit`
    and `creditPaymentToWallet` in `notify/route.ts`). Covered by the PGlite route test
    `payhere-notify.pglite.test.ts`.
- A trial company's first paid plan is charged in full by card; wallet credit is not used for it.
  The server-side wallet credit added to the checkout in batch B had also applied to trials, and
  when the wallet covered the whole price the checkout refused with "Wallet covers this change"
  while the upgrade route still required a card payment, so the upgrade could not be completed.
  Checkout now skips wallet credit for a trial subscription, matching the upgrade route and the
  "Full payment required" modal, and the wallet balance is left untouched. Owner decision,
  2026-12-01: keep this behaviour; whether a trial's first payment may use wallet credit is
  revisited with the billing-provider rework (D6). This path is covered by the type check, lint and
  build only; there is no test.
- The paid-plan preview of the same route also returns `spendableWallet` (balance minus credit held
  by other pending checkouts, via `getFreeWalletAmount`), and the change-plan modal splits wallet and
  card using it instead of the raw balance. It is an estimate, not a reservation; computing it takes
  a short lock on the account row.
- `.xls` files can no longer be chosen in the import wizard or the bank-statement import.
- A checkout request that sends its own amount is charged the server-computed amount instead.
- The PayHere currency is still hard-coded to LKR (see F15c).
- `setup/complete` filters the existing-user lookup by `tenant_id` (`users.email` has no unique
  constraint, so the filter cannot collide across tenants) and checks the owner before telling the
  caller that setup is already complete. The unused `createCompanySafely` in
  `src/lib/setup/transaction-safety.ts` was deleted. Covered by the type check, lint and build only.
- The cron routes (`src/app/api/cron/*`, six checks in four files) compare the bearer secret in
  constant time through `isValidCronAuthorization` in `src/lib/security/internal-secret.ts`, which
  also refuses an unset or empty `CRON_SECRET`. The helper has unit tests; the routes do not.

**Covered by a test:** the free-wallet query (`src/lib/billing/__tests__/wallet-reservations.pglite.test.ts`,
in-process PGlite: other subscription, same subscription, outside the window, non-pending, null
subscription, another account, clamping at 0, exact cents).

**Not covered by a test:** the notify path that retries a failed company activation; the R2 keep-set
query (not run against a database); concurrent checkouts and the account/subscription lock order
(no test drives two transactions at once); the batch A changes are reviewed but have no route tests;
`isDuplicatePayment` on its own (the WSR-013 guard and duplicate credit are covered by PGlite route
tests of checkout and notify; the test of two deliveries sent together runs on PGlite's single
connection, so it does not exercise row locks).

### 2.1 Actions outside the code (owner decisions)

- **Git history still contains the removed secrets and seed hash.** Status 2026-12-06: `lolotam/POSPAY_NEW` starts at one commit, `a806427 PosPay: initial import` (439 commits on `main` now), so the new repository does not carry the old history; the secrets are still in the upstream history. Treat them as public. The upstream
  owner must rotate them; for POSPAY_NEW, start the new GitHub repository from a fresh history
  (squashed import) rather than pushing this history.
- **Any database already migrated from upstream contains the seeded super-admin row** from `0029`.
  Delete it manually; the migration change does not remove existing rows.

### 2.2 Security review of tenant, invite and sales paths

A static security review of this working tree found the issues below; all are fixed in the working
tree. Their IDs carry an `SR-` prefix because the review numbered them independently of the F-numbers
above (SR-F1 is not F1).

| ID | Finding | Fix |
|---|---|---|
| SR-F1 | `GET /api/company/subscription` read `subscriptions` with no `where`; the table has no RLS (F7), so it could return another tenant's subscription. | Filtered by `subscriptions.tenantId = session.user.tenantId`. |
| SR-S4 | Six `c/[slug]` routes (`info`, `setup-status`, `setup/ai-suggest`, `setup/progress`, `setup/reset`, `setup/step/[stepIndex]`) looked up the current user by id only and relied on RLS. | Each also filters on `users.tenantId`, as `setup/complete` already did. |
| SR-H1 | `GET /api/users/invites` loaded every tenant's pending invites, token column included, and filtered by tenant in JS. | The tenant filter is in SQL (`tenant_assignments @> [{tenantId}]` on the `jsonb` column) and only the columns the response needs are selected. Response shape unchanged. |
| SR-S3 | The staff forgot-password email put `tenant.name` unescaped into the HTML body and into the subject. | The name is HTML-escaped in the body (`escapeHtml` in the route) and CR/LF are replaced with a space in the subject. |
| SR-C-1 | Any manager could add an existing account to their tenant by email: `POST /api/users` and `setup/complete` inserted a `users` row copying the account's name and password hash, without the account holder's consent, and the response told the caller whether the account existed. | Both routes now send an invite for every email that is not already a user of this tenant, with the same response either way. Accepting an invite as an existing account requires that account's password (`bcrypt.compare`); a missing password returns 400 `Password is required`, and a missing hash, a wrong password or no account all return the same generic 400 (see "Closed since the review" below). The invite page asks for that password. `setupUserSchema.role` only accepts the non-owner roles of `userRoleSchema`; the route still defaults a missing role to `cashier`. |
| SR-I-1 | `POST /api/users` returned `inviteUrl`, and `POST /api/account/invites` returned `token` and `inviteUrl`, to the inviter. | Removed from both responses; the URL is still emailed. |
| SR-I-2 | The "already invited" check in `POST /api/users` read the first pending invite for the email and could miss this tenant's. | The query filters on this tenant (containment), unaccepted and unexpired. |
| SR-I-3 | `setup/complete` appended the tenant to a pending invite of another tenant, so one token spanned tenants, and its email loop could send another tenant's token. | Invites are per tenant: an existing invite is reused only if it already names this tenant, otherwise a new row is inserted; the email loop filters by tenant. |
| SR-I-4 | `acceptInviteSchema.password` applied the new-password strength rules, so a valid old password of an existing account was rejected. | The schema accepts 1–128 characters; the new-account branch of the accept route still runs `validatePasswordStrength`. |
| SR-E-1 | `POST /api/sales/[id]/payments` recorded store credit as paid on a sale with no customer without debiting anyone, and dropped overpayment-to-credit. | 400 `A customer is required to use or add store credit`. |
| SR-E-2 | `POST /api/sales` had the same gap. | Same 400, checked before the transaction. |
| SR-E-3 | `POST /api/sales` checked the credit balance before the transaction only, on an unlocked read, so two concurrent sales could overdraw it. | The customer row is re-read with `FOR UPDATE` inside the transaction and the balance re-checked; a shortfall rolls back with 400 `Insufficient customer credit balance`. The pre-transaction check stays as the fast path. |
| SR-C-3 | Document-number generation took `pg_advisory_xact_lock(<integer>)`, one lock shared by every tenant, and most sites computed the next number with no tenant filter. | Done in three batches. Batch 1: each lock is per tenant (`hashtext('<series>_' \|\| tenantId)`) and the number queries filter by tenant. Batches 2a and 2b: a shared helper, `nextDocumentNumber(tx, tenantId, series, prefix?)` in `src/lib/db/document-number.ts`, takes the per-tenant lock, filters by tenant and the exact prefix, and computes the next number as a numeric maximum plus one (not a text sort or a row count). It serves 17 series in `DOCUMENT_SERIES`: work orders, purchase orders, POS closing entries, vehicle sale invoices (sharing the `sales_invoice_` lock), sales orders, purchase invoices and purchase returns (sharing the `purchase_invoice_` lock), purchase requisitions, purchase receipts, employee advances, layaways, commission payouts, supplier quotations, vehicle imports, dealer payments, payroll runs and salary slips. Batch 2b also fixed `my/advances` and `payroll-runs`, which counted other tenants' rows, and `vehicle-imports`, which used a row count, and removed nested `db.transaction()` calls in `work-orders`, `employee-advances` and `salary-slips`. Still on inline per-tenant locks (not moved to the helper, and their number queries not re-reviewed): `sales_invoice_` (`sales`, `layaways/[id]/complete`, `restaurant-orders/[id]`, `sales-orders/[id]/create-invoice`, `work-orders/[id]/invoice`), `sales_return_`, `stock_transfer_`, `restaurant_order_`, `held_sale_`, `pos_opening_entry_`, `stock_take_`, `insurance_estimate_`, `dunning_`, `journal_entry_`, `payment_request_`, `payment_entry_`. No integer advisory lock is left under `src/`. |

**Behaviour changes users will notice:**
- Adding a staff member whose email already has an account sends an invite instead of adding them
  at once; they accept with their existing password. `warehouseIds` sent with `POST /api/users` is
  still accepted but no longer applied (it was only used by the removed branch).
- Inviters no longer receive the invite link in the API response.
- Setup cannot assign the `owner` role to staff.
- Store credit, and overpayment kept as credit, need a customer on the sale.
- Sequential document numbers are counted per tenant; tenants no longer wait on each other's locks.

**Covered by a test** (all mock the database at the route boundary unless stated):
`src/app/api/__tests__/invite-security.test.ts` (SR-I-1; SR-C-1 for `POST /api/users` and for the
password check on accept),
`src/app/api/__tests__/sales-credit-guards.test.ts` (SR-E-1, SR-E-2, SR-E-3 on both routes),
`src/lib/validation/schemas/__tests__/invite-and-setup-schemas.test.ts` (SR-I-4, SR-C-1 role rule),
`src/app/api/__tests__/tenant-scoping.pglite.test.ts` (in-process PGlite with the journaled
migrations: the SR-F1, SR-H1 and SR-I-2 filters return only the caller's tenant rows; PGlite runs as
superuser, so this proves the route filters, not RLS).

**Not covered by a test:** SR-S3, SR-S4, SR-I-3, the `setup/complete` half of SR-C-1, the invite
page, overpayment-to-credit without a customer on the payments route, and SR-C-3 (no test of
`nextDocumentNumber` or of any numbering route, no test drives two transactions at once, and none of
it has run on a real PostgreSQL server).

**Closed since the review:** `GET /api/invites/[token]` no longer looks up the account and no
longer returns `hasExistingAccount`; the invite page asks the invitee to choose "I'm new here" or
"I already have an account" (default: new). A test in `invite-security.test.ts` checks that the
response is the same whether or not an account exists. `POST /api/invites/[token]/accept` no
longer reveals it either: the mode comes from the body (`fullName` present means "I'm new here"),
not from the account lookup. In existing mode the route always runs one `bcrypt.compare`, against a
dummy cost-12 hash when there is no account or no hash; in new mode it checks password strength and
runs `bcrypt.hash` before looking up the account. A wrong password, an existing-mode submit with no
account, and a new-mode submit for an email that already has an account all return the same 400
body (`GENERIC_ACCEPT_ERROR` in the route), with no write. Input errors (`Password is required`,
`Full name and password are required for new staff members`, the strength error) depend only on
the body. Tests in `invite-security.test.ts` cover these cases. A user who picks "I'm new here"
with an email that already has an account now gets that 400 and must choose "I already have an
account". Timing is equalised by bcrypt work only, not measured. The numbering items raised here are closed: `vehicle-sales` and
`pos-opening-entries/[id]/close` now use `nextDocumentNumber`, and `sales/[id]` (the route and its
`payments` route) generates no document number.

## 3. Open findings (prioritised)

### P0 — security / data isolation

**F23. What remains after the dependency fixes (§1.1, §2).**
`npm audit --omit=dev` on 2026-12-01: 0 vulnerabilities. Still open:
- Dev tooling carries `cross-spawn` 7.0.6 (critical) and `glob`/`minimatch` (moderate); see §1.1.
- The `uuid` override must be dropped once `exceljs` ships a release that depends on a fixed `uuid`.
- Imports have no protection against decompression bombs: the 10 MB cap applies to the uploaded
  file, not to its expanded size. The cap is also checked after the request body is buffered.

*Plan:* add `npm audit --omit=dev` to CI; update `cross-spawn` in dev tooling once the fixed release
has aged.

*Status 2026-12-06: Still open, unchanged.* `package.json` still pins `overrides.exceljs.uuid` to 11.1.1 (lines 81–82), and `ci.yml` has no `npm audit` step, so the plan item is not done. The audit itself was not re-run (no dependencies installed here), so the 0-vulnerability figure is from 2026-12-01.

**F6. Tenant isolation: what is still open after the production guard (§2).**
*Status 2026-12-06: Partly fixed.* Fixed 2026-12-05 by PR #89 (WSR-004, owner decision "two logins"): `withTenant` and `withTenantTransaction` use `DATABASE_URL`, the `pospay_tenant` login (migration 0138); the raw `db` client and `withoutTenant` use `DATABASE_PRIVILEGED_URL` (`src/lib/db/pool.ts`). The tenant login is refused when it can become a superuser, has `BYPASSRLS`, or is a member of a role that owns a table in `public` (`src/lib/db/login-checks.ts` lines 5–14 and 36–41), and `server.ts` runs that check before it listens. That closes the two items below ("the role owns no tenant table" and the `RESET ROLE` back to a privileged login) for tenant traffic. Still open: no two-tenant test on a real PostgreSQL (PGlite only); the routes on the raw privileged client (F8b) are outside RLS; an injected `set_config('app.tenant_id', …)` can still select another tenant inside RLS. The counts in the original text below are from 2026-12-01.
The application's login must itself be able to bypass RLS: `withoutTenant` runs `RESET ROLE`, 107 API
route files use the raw `db` client, and 106 of the 185 tenant tables use `FORCE ROW LEVEL SECURITY`,
which binds even the table owner (static; counted as `pgTable`s in `schema.ts` with a `tenant_id`
column that a journaled migration forces; `saved_reports` is forced by `0122`). In production a
missing `DATABASE_APP_ROLE` throws, and a role that is missing from `pg_roles`, a superuser or has
`BYPASSRLS` is refused (§2, F6 part). That check proves the role's attributes only: it does not
prove the role owns no tenant table (an owner bypasses RLS on the 79 tenant tables without
`FORCE`), and its per-process cache will not notice an `ALTER ROLE` made after the first call.
A login that cannot `SET ROLE` to the app role fails on the `SET LOCAL ROLE` statement itself.
*Done:* `src/lib/db/__tests__/tenant-isolation.pglite.test.ts` replays every journaled migration
into an in-process PGlite (test only: no network, no `DATABASE_URL`) and drives the real
`withTenant` / `withTenantTransaction` with two tenants. Under `app_user`, tenant A sees only its
own `categories` rows; an insert with tenant B's id fails with `42501`; an update or delete of B's
row touches 0 rows; `SET LOCAL` does not leak past the call; a throwing transaction rolls back.
The same file records the dev fallback: with `DATABASE_APP_ROLE` unset outside production,
`withTenant` keeps the superuser login and sees all tenants' rows.
*Plan:* check at deploy time that the app role owns no tenant table. Longer term, give tenant traffic its
own pool that logs in directly as a role without bypass, so that a SQL injection inside a tenant
query cannot `RESET ROLE` back to the privileged login.

**F7. RLS coverage of tenant tables.** *Status 2026-12-06: Partly fixed.* Migration 0138 (PR #89, 2026-12-05) revokes `INSERT/UPDATE/DELETE` from `app_user` on the platform tables and the RLS-exempt tenant tables, except the writes tenant routes make (`tenants` UPDATE, `collection_files` INSERT/DELETE, `account_tenants` UPDATE), and revokes `TRUNCATE`, `TRIGGER` and `REFERENCES` on every table; `app-user-grants.pglite.test.ts` pins the exact sets. Still open: `SELECT` is unchanged, so `app_user` can still read platform tables such as `accounts`, and the three kept writes have no RLS. The 180 of 185 count below was not re-measured. A unit test now checks, from the journaled migrations only,
that every `pgTable` with a `tenant_id` column has RLS enabled and a policy. Result: 180 of 185
tenant tables are covered. Five are exempt on purpose, as the header of
`drizzle/0099_missing_rls_policies.sql` states: `account_sessions`, `account_tenants`,
`subscription_payments`, `subscriptions`, `tenant_usage`. The test fails when a new tenant table
ships without RLS, and when an exempt table gains RLS without the list being updated.
*Open:* the app role holds `SELECT/INSERT/UPDATE/DELETE` on all tables (`0073_rls_app_role.sql`),
including the five exempt ones and the system tables without `tenant_id` (`accounts`,
`super_admins`, `admin_sessions`, …). Review whether the app role needs them at all, and add
read policies where it does. The test is static and checks that a policy exists, not what it
says; the F6 PGlite test exercises one table (`categories`) end to end. A separate scan of the journaled migrations
found no `DISABLE ROW LEVEL SECURITY` on a non-exempt tenant table and no surviving policy on a
tenant table that omits `app.tenant_id`.

**F8. `withoutTenant` is the escape hatch for cross-tenant access.** It runs `RESET ROLE`, so it bypasses
RLS. Five files outside `src/lib/db/` call it today (four until `client-errors/route.ts` started
writing anonymous error rows through it for A5); they are listed in
`src/__tests__/fixtures/tenant-isolation-allowlist.json` (`withoutTenantCallers`), and
`src/__tests__/tenant-isolation-inventory.test.ts` fails when a new caller appears without an entry.
*Plan:* audit the five call sites and keep new uses to `sys-control`, auth and cron paths.
*Status 2026-12-06: Partly fixed.* The allowlist (`withoutTenantCallers`) now lists six callers outside `src/lib/db/`: the two currency routes (WSR-009), `client-errors/route.ts`, `lib/ai/error-logger.ts`, `lib/auth/resolve-user.ts` and `lib/auth/sync-account-password.ts` (AC6). Each has a stated reason and the ratchet test still guards the list. Since 0138 `withoutTenant` runs on the privileged pool. The sixth caller is why the count above (five) is out of date.

**F8b. 130 API route files bypass the tenant wrapper or use the raw `db` client** (132 until
`vehicle-types/route.ts` dropped the raw client and `client-errors/route.ts` moved to
`withTenant`/`withoutTenant`, both on 2026-12-01), which runs on the
privileged login with no role switch. Each one is classified in the same allowlist: account 37,
sys-control 22, wrapped-plus-raw-db 19, tenant-session-no-db 11, public 11, auth-flow 8,
auth-or-internal 7, tenant-raw-db 7, cron 4, payment-callback 3, static-file 1.
26 non-route modules use the raw client as well (`rawDbModules`). The categories come from a
file-level scan and a read of each route; they are not a security review of each route.
The inventory test is a ratchet: it fails when a new route or module bypasses isolation without an
allowlist entry, and when an entry goes stale because the route was fixed, so the list can only
shrink. It checks imports and calls, not what each query does.
*Progress (2026-12-01):* the 27 routes in `tenant-raw-db` and `wrapped-plus-raw-db` were read
handler by handler; the results are in [F8B_ROUTE_AUDIT.md](F8B_ROUTE_AUDIT.md). No cross-tenant read
was found. The pass found A1 (the usage breakdown counted `subscriptions` across all tenants), A2
(`auth/validate` answered `valid: true` for an invalidated session) and A3 (the shared-row
policies on `vehicle_types` and four related tables let a tenant session change rows with
`tenant_id` NULL; `PUT /api/vehicle-types/{id}` with `{"isActive": false}` deactivated a
system-default type for every tenant). Found by reading the code; none was run on a database.
*Progress (2026-12-01, later):* A1 and A2 are fixed, and A3 is fixed at route level: the vehicle-type
`PUT` and the diagram `POST`/`DELETE` no longer write shared rows. Regression tests run on PGlite,
which does not enforce RLS. A second static pass (2026-12-01) covered 93 of the other 104 routes
(`account`, `sys-control`, auth, public, cron and payment routes) and found no cross-tenant read,
but billing, session and audit-trail defects (AC1-AC11, SC1-SC8, PB1-PB10 in
`F8B_ROUTE_AUDIT.md`). AC1 (free plan upgraded at a prorated price, keeping its 2099 end date) and
SC1 (admin audit trail never written; migration 0126) were fixed later that day with regression
tests. So were AC5 (a deactivated account kept signing in), AC6 with PB3 (an account password change
or reset left the old password working on company login; the owner chose to sync the copies), PB4
(`account-auth/validate` answered valid for a session with no account) and SC7 (a deactivated or
locked super admin kept an open session); the NextAuth callbacks for AC5 have no test. AC7 (a
company owner could set the password of a staff login linked to its own account) was fixed after
that: every company-side password route refuses linked users, and the account password and its
copies are written in one transaction. The others were fixed by 2026-12-02 (dated in
`F8B_ROUTE_AUDIT.md`), except PB9, which the owner accepted as is. A third static pass the same day covered the last 11
(`tenant-session-no-db`): no cross-tenant read; findings TS1 (item import adds rows to the shared
vehicle catalog, which only platform admins may change) and TS2-TS5 (AI routes and input handling).
TS1 was fixed later that day with a regression test: the import skips an unknown make or model and
adds a warning. TS2, TS4 and TS5 were fixed on 2026-12-02 (AI switch on two more routes, hex-only
colours, escaped letterhead fallback, URL check; recommended options chosen while the owner was
away). TS3 was fixed the same day: `ai/status` returns only the AI on/off flags, and `ai/chat` no
longer puts the process-wide provider error into its reply. AC8 was fixed the same day (recommended
option, chosen while the owner was away): the account invite check for a pending invite to the
same email now looks only at the companies in the request, so it no longer reveals or blocks
another company's invites. AC10 was fixed the same day (recommended option, chosen while the
owner was away): pending companies now use the same business-code rule as companies (3-25
characters, no leading or trailing hyphen). SC5 was fixed the same day (recommended option, chosen
while the owner was away): `validateBody` refuses any request whose Content-Type is not
`application/json` with 415, so a cross-site form or `text/plain` post can no longer reach a JSON
route without a CORS preflight. SC3 was fixed the same day (owner decision "hash the token and
revoke the grant"): admin session tokens are stored as sha256 hashes, and migration 0127 ends the
existing admin sessions once and revokes `app_user` access to `admin_sessions`,
`admin_audit_logs`, `admin_rate_limits` and `super_admins`. AC2 was fixed the same day (owner
decision "switch at renewal"): a yearly to monthly change on the same paid tier is stored in
`subscriptions.pending_billing_cycle` (migration 0128) and applied at the next renewal payment,
with no wallet credit and no refund. SC8 was fixed the same day (owner decision "per-account and
per-IP limit"): admin login attempts are counted per email and IP (migration 0129 renames
`admin_rate_limits.ip_address` to `bucket_key`), and the other rate-limited `sys-control` routes check the
session first and count per admin. A follow-up the same day (owner decision "slow down instead of lock" and "one message +
constant time"): wrong admin passwords no longer lock the account, a second limit of 20 login
attempts per email per hour applies from any IP, every refused login returns the same message with
the real reason in the server log, and bcrypt runs even for an unknown email.
*Progress (2026-12-01, policy split):* migration `0123_shared_row_write_policies.sql` gives the five
shared-row tables a tenant-only `FOR ALL` policy plus a `FOR SELECT` policy for `tenant_id IS NULL`,
so a tenant session can read shared rows but not write them. G1 is closed: the tenant-facing
`seed-defaults` action is removed, and the global seed runs only from
`npm run db:seed-system-defaults`, which refuses a role that is neither superuser nor `BYPASSRLS`.
Tested on PGlite with the `app_user` role, so RLS is enforced in those tests
(`src/lib/db/__tests__/shared-row-policies.pglite.test.ts`). Still open: the inspection category
and checklist item routes answer 200 instead of 404 for a row they cannot change.
*Progress (2026-12-01, `settings`):* the `settings` table had the same permissive shared-row policy
(A4). Migration `0124_settings_shared_row_policies.sql` applies the same split, and the print and
label settings `PUT` routes now update or insert the tenant's own row instead of the shared one.
Tested on PGlite with the `app_user` role (`src/app/api/__tests__/settings-routes.pglite.test.ts`).
*Progress (2026-12-01, `ai_error_logs`):* its policy also accepted `tenant_id IS NULL` for reads and
writes (A5), so any tenant session could read and edit system error logs. Migration
`0125_ai_error_logs_strict_isolation.sql` makes the policy tenant-only, with no shared read (owner
decision). The `client-errors` route and `error-logger.ts` now dedup within the caller's own rows;
before, a report from one tenant raised another tenant's occurrence count. `PUT /api/ai/error-logs`
answers 404 for a row it cannot see. Tested on PGlite with the `app_user` role
(`src/app/api/__tests__/ai-error-logs-routes.pglite.test.ts`). System rows are now written only on
the privileged login, which must be superuser or `BYPASSRLS`; not verified in any deployment.
*Plan:* audit the remaining categories, largest first (`account`, `sys-control`).
*Status 2026-12-06: Partly fixed.* The allowlist now lists 127 route files (was 130): account 35, sys-control 22, wrapped-plus-raw-db 18, tenant-session-no-db 11, public 11, auth-flow 8, auth-or-internal 7, tenant-raw-db 7, cron 4, payment-callback 3, static-file 1, plus 32 `rawDbModules` entries (26 still marked `unreviewed`, 6 with a stated reason). The drop from 130 was not diffed route by route. Every listed route has had one static review (`F8B_ROUTE_AUDIT.md`), and the AC, SC, PB and TS findings are fixed except PB9, which the owner accepted as is (2026-12-02). What remains: the routes still run on the raw privileged client rather than `withTenant` (a SQL injection there leaves RLS, F6); the SC8 leftovers (admin device cookie, read limits on the coupon and price GETs) are in PR #96, open and not merged; the inspection category and checklist item routes answering 200 for a row they cannot change was not re-checked.

**F8c. `drizzle/rls_comprehensive.sql` and `drizzle/triggers.sql` sit outside the journal** and are
applied by hand (`apply_rls_fix.sh`). The journaled migrations already enable RLS on the same tenant
tables (F7), so the file is mostly a duplicate, but the two disagree: `rls_comprehensive.sql` enables
RLS on `subscription_payments`, which `0099` lists as intentionally exempt, and it recreates the
`pos_profile_users` policy for all roles (line 446) where `0099` limits it to `app_user` (see WSR-012
in `CODE_STATUS_REVIEW.md`). A database that had the file applied behaves differently from one built
with `db:migrate` alone.
*Plan:* decide the intended state, fold it into the baseline migration (F9), delete the loose files.
*Status 2026-12-06: Still open.* `drizzle/rls_comprehensive.sql` and `drizzle/triggers.sql` are still in the tree, with `apply_rls_fix.sh` and `add-indexes.sql` at the root, and the two files still disagree with the journal as described. Owner decision 2026-12-05: neither file is applied on the Dokploy production database, which is built from `db:migrate` alone (`DEPLOY_DOKPLOY.md` §7 item 4).

### P1 — migrations and deploy

**F17. A new database cannot be migrated without a manual step (static).** `0027_workspace_configs.sql`
and later migrations run `GRANT … TO app_user` unguarded, but the role is first created in
`0073_rls_app_role.sql`. On an empty database `db:migrate` stops at 0027 with "role does not exist"
unless `app_user` was created beforehand. `0073` also runs `GRANT app_user TO postgres`, which
assumes a role named `postgres` exists: where it does not, migration 0073 itself fails, and where
the login has another name the app cannot `SET LOCAL ROLE app_user`.
*Status 2026-12-06: Fixed in the migrations (static; not run on a real PostgreSQL server).* `0026_unified_file_system.sql` lines 5–10 create `app_user` (guarded) before `0027` runs, and `0073_rls_app_role.sql` lines 29–36 grant it to `CURRENT_USER`, and to `postgres` only if that role exists. So the failure described above does not reproduce on this tree by reading the SQL. Both files are unchanged since the initial import (`a806427`), so no later PR fixed it; the 2026-12-01 text was wrong or stale. README.md:102 already says the migrations create the role. The Dokploy runbook (§5) still creates `app_user` and `pospay_tenant` by hand before the first deploy, for the two-login setup (PR #89; migration 0138 creates `pospay_tenant` NOLOGIN only if it is absent). Original text: *Workaround, now in the README:* `CREATE ROLE app_user NOLOGIN;` before the first migration, and
grant the role to your login. *Plan:* fix in the baseline migration (F9): create the role first, grant
to `CURRENT_USER`.

**F9. Tied journal timestamps.** 37 entries (idx 20–56) share one `when`, 46 entries (idx 63–108)
share another, and three pairs also tie. Drizzle applies a migration only when
`last_applied.created_at < migration.when` (strict). A database whose last applied migration sits
inside a tied run silently skips the rest of that run. A database migrated from empty in one run is
not affected by the ties (but see F17).
*Plan:* do **not** restamp history while any database migrated from this repo exists. For POSPAY_NEW,
the cleanest path is a **baseline**: squash 0000–0122 into one baseline migration for new
installations. The owner confirmed on 2026-12-01 that no existing database is carried over (spec
D7). The squash itself is not started and waits for the owner's explicit go-ahead.
*Status 2026-12-06: Still open; D7 still waits for the owner's go-ahead.* The journal now has 140 entries (0000–0139), so the squash range quoted above (0000–0122) is out of date. The ties are unchanged: `when` 1770622548063 on 37 entries (idx 20–56), 1771446336993 on 46 entries (idx 63–108), and three pairs (idx 57–58, 59–60, 61–62). No baseline migration exists in `drizzle/`. The Dokploy production database starts empty and is built in one `db:migrate` run, which the ties do not affect.

**F10** is guarded behind `--i-know` (§2); delete both scripts after the baseline. *Status 2026-12-06: Still open as written.* Both scripts are still in the repository root and still refuse to run without the flag (`rebuild-migration-table.js:85`, `update-drizzle-migrations.js:130`).

**F11. Snapshots are sparse.** Fixed 2026-12-04 (`specs/drizzle-snapshot-repair.md`). The broken stubs
0109–0117 are replaced by one `0131_snapshot.json` built from `schema.ts`, and `npm run db:generate` now
gives an empty diff. The 427 differences between `schema.ts` and the migrated database were closed in three stages on 2026-12-05: stage A, PR #74 (database-only indexes declared in `schema.ts`); stage B, PR #83 (migration 0135, database `NOT NULL` matches `schema.ts`); stage C, PR #85 (`schema.ts` follows the database; migration 0136). `src/lib/db/__tests__/schema-catalog.pglite.test.ts` now fails when `schema.ts` and the migrated catalog differ on tables, columns, types, defaults, enums or foreign keys. PR #94 reports a second `drizzle-kit generate` empty after migration 0139 (implementer-reported; not re-run here), and the newest snapshot is `drizzle/meta/0139_snapshot.json`. *Status 2026-12-06: Fixed.* Reading each generated migration before committing it is still good practice.

F12 and F13 are fixed (§2).

### P2 — correctness / UX

F21 is decided and implemented (§2).

**F14. `CONTACT_EMAILS.noreply` on the client.** It prefers the server-only `SYSTEM_EMAIL_FROM`.
Client components (e.g. the sys-control send-email page) will show the `NEXT_PUBLIC_SYSTEM_EMAIL_FROM`
value or the `noreply@<domain>` fallback, which may differ from the address the server sends from.
*Plan:* set both variables to the same value, or render the address from a server component.
*Status 2026-12-06: Still open.* `src/lib/config/contact.ts` lines 11–14 are unchanged in logic: `SYSTEM_EMAIL_FROM`, then `NEXT_PUBLIC_SYSTEM_EMAIL_FROM`, then `noreply@<PLATFORM_DOMAIN>`, where `PLATFORM_DOMAIN` falls back to `example.com` when `NEXT_PUBLIC_BASE_DOMAIN` is unset (line 6). The Dokploy runbook sets `NEXT_PUBLIC_BASE_DOMAIN` to `pospay.systems` and `SYSTEM_EMAIL_FROM` to the sender (the owner supplies it, e.g. `PosPay <noreply@pospay.systems>`), and leaves `NEXT_PUBLIC_SYSTEM_EMAIL_FROM` at its default (`DEPLOY_DOKPLOY.md` §6), so client screens would show `noreply@pospay.systems` while the server sends from `SYSTEM_EMAIL_FROM`.

**F15. Upstream market defaults.** Sri Lanka defaults remain: LKR currency, PayHere payments,
`+94` phone numbers in seeds/e2e data, insurer e-mails in seeds, `retailsmarterp.com` fallbacks in
`src/middleware.ts` and 40 `src/` files in total, package name `retail-smart-pos-web`.
*Plan:* covered by the rebrand and localisation phases of the spec.
*Status 2026-12-06: Partly fixed.* Fixed: upstream branding replaced with PosPay (PR #55) and the upstream fallback domain with `pospay.systems` (PR #57), both 2026-12-05; the platform currency is KWD and the company default is KWD (PRs #13, #69, #80; see F15c); `src/` has one `retailsmarterp` mention left outside tests, a comment (`lib/files/r2.ts:179`); the rest is in `next.config.ts` (F15b). Still open: PayHere code (37 files under `src/` mention it, tests included; the checkout route fails closed for KWD, F15c); LKR in 8 non-test `src` files (exchange-rate table, country data, currency display symbols, PayHere config, the dealership import pages and tax model, the money module's description); `+94` in 15 non-test files and "Sri Lanka" in 26 (counted by text search, not judged one by one); package name `retail-smart-pos-web` (`package.json:2`). Insurer e-mails in seeds were not re-checked.

**F15b. Hard-coded domains beyond env vars:** CSP in `next.config.ts`, the cookie domain in
`src/lib/auth/account-auth.ts`, middleware fallbacks and the host allow-list reference
`retailsmarterp.com`. Setting env vars alone will not rebrand the deployment.
*Status 2026-12-06: Partly fixed.* The middleware fallbacks (`src/middleware.ts` lines 9–10) and the cookie domain (`src/lib/auth/account-auth.ts:18`) now name `pospay.systems` (PR #57, 2026-12-05). Still open: `next.config.ts` lists `cdn.retailsmarterp.com` in `images.remotePatterns` (line 22) and `*.retailsmarterp.com` plus `cdn.retailsmarterp.com` in the CSP `img-src`, `media-src`, `connect-src` (including `wss://`) and `frame-src` (lines 79–82), next to PayHere hosts. No `retailsmarterp` host allow-list was found elsewhere in `src/`.
*Status 2026-12-15: Fixed (CSP-CDN).* `next.config.ts` names no `retailsmarterp` host any more. The CSP is built in `src/lib/security/content-security-policy.ts`:
- `img-src`, `media-src` and `frame-src` allow the origin of `R2_PUBLIC_URL`, by default `https://cdn.pospay.systems`.
- `connect-src` allows `https://*.pospay.systems` and `wss://*.pospay.systems`.
- `images.remotePatterns` allows the same CDN host.
- `*.r2.cloudflarestorage.com` was dropped: every public file URL is built from `R2_PUBLIC_URL` (`src/lib/files/r2.ts`), and the R2 API host needs signed requests, which the browser never makes.
- Test: `src/__tests__/csp-cdn.test.ts`.

**F15c. Money precision is fixed at 2 decimals** (282 schema columns with scale 2, and
`src/lib/utils/currency.ts`). 3-decimal currencies (KWD, BHD, OMR) are unsupported, and the
currency list and defaults are not Gulf currencies. The owner decided on 2026-12-01 to replace
them; the scope is in §5 of the specification. PayHere checkout sends `currency: 'LKR'` with a
2-decimal amount (`src/app/api/payhere/checkout/route.ts`, marked `TODO(gulf-currencies)`); PayHere
itself may need replacing with a Gulf payment provider.
*Status 2026-12-06: Partly fixed.* Money precision: money columns moved to scale 3 by migration 0131 (Task-1 PR 4, #20, 2026-12-03) with a shared money module (#19) and exact server maths; `src/lib/db/schema.ts` now has 278 `scale: 3` and 35 `scale: 2` numeric lines (the 35 were not judged one by one). Currencies: the supported list is the six GCC currencies with KWD as default (`src/lib/money/currencies.ts` lines 13–51; #13, 2026-12-03). Platform billing moved from LKR to KWD (D6 PR 1, #80, migration 0134). Still open: PayHere cannot charge KWD, so `POST /api/payhere/checkout` answers 503 `CARD_PAYMENT_UNAVAILABLE` before any write (`route.ts` lines 26–32); no screen calls it any more, and the PayHere code is gone: the replacement is the gateway layer of D6 PR 3a (`src/lib/payments/gateways/`, the MyFatoorah connector and the connector visibility switch) with the card routes `POST /api/billing/checkout`, `POST /api/billing/webhook/[provider]` and `GET /api/billing/return`. The connector runs in test mode only and the keys come from the environment (`MYFATOORAH_API_KEY`, `MYFATOORAH_WEBHOOK_SECRET`, `MYFATOORAH_MODE`); the Tap and UPayments connectors are still to come (D6 PR 3b). The follow-up list `specs/money-3dp/follow-ups.md` still names F4–F6 (commission threshold column, relational reads of `numeric` columns, and screens that round with `Math.round(x * 100) / 100`); `Math.round(… * 100) / 100` appears in 21 non-test files today (not judged money versus non-money). F1 and F3 of that list were fixed by PRs #50 and #66.

**F15d. Legacy route tree** `src/app/(dashboard)` (51 pages) duplicates `src/app/c/[slug]` (207 pages).
Remove once confirmed unused.
*Status 2026-12-06: Still open.* Counted today: 51 `page.tsx` files under `src/app/(dashboard)` and 207 under `src/app/c/[slug]`, the same as on 2026-12-01. Nothing in the merged PRs removed the tree.

### Owner decisions D2, D6, D7 (status 2026-12-06)

| ID | Decision | Status | Evidence |
|---|---|---|---|
| D2 | Gulf currencies only, KWD default, one currency per tenant, exact 3-decimal money (owner, 2026-12-01 and 2026-12-03) | Implemented for the currency list, defaults and exact money; leftovers in F15 and F15c; "one currency per tenant" not re-verified | `src/lib/money/currencies.ts` lines 13–51 (six GCC codes, default `KWD`); migrations 0130 and 0131; PRs #13, #19, #20, #69 |
| D6 | SaaS billing: KWD, one yearly plan, Gulf connectors (Tap, MyFatoorah, UPayments) instead of PayHere (owner, 2026-12-05) | Partly done | Done: KWD platform billing (#80, migration 0134), one yearly plan with file-storage cap and plan admin (#91, migration 0137), pricing tiers removed (#94, migration 0139), wallet top-ups paused (#94). Done: the gateway layer with the MyFatoorah connector (`src/lib/payments/gateways/`), the `gateway_transactions` table (migration 0141) and the card routes `POST /api/billing/checkout`, `POST /api/billing/webhook/[provider]` and `GET /api/billing/return`; the PayHere code is removed and `payhere_transactions` stays as read-only history (D6 PR 3a, 2026-12-06). Not done: the Tap and UPayments connectors (D6 PR 3b), so card payment runs through MyFatoorah only, in test mode |
| D7 | No existing database is carried over; new installations start from a baseline (owner, 2026-12-01) | Decided; baseline not started, waiting for the owner's go-ahead | No baseline migration in `drizzle/`; journal ties unchanged (F9) |

## 4. Debugging workflow going forward

1. Reproduce with a failing test first (unit for pure logic, Playwright for flows).
2. Use the knowledge graph (`graphify-out/`) to find callers and affected modules before editing.
3. Fix, then run `npx tsc --noEmit`, `npm run lint`, `npm test`, `npm run validate:migrations`.
4. Any schema change ships as a new numbered migration with a journal entry and snapshot.
5. Never point local tools at a production database. Use a disposable Postgres for integration tests.

See [CODE_STATUS_REVIEW.md](CODE_STATUS_REVIEW.md) for the overall code-status assessment.
