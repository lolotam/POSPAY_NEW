# F8b route audit — raw `db` in tenant routes

Status: first pass, 2026-12-01. Static review only: no database, no requests sent. A1, A2 and the
route-level part of A3 were fixed later the same day, with regression tests (see each finding); the
A3 policy split (migration 0123) and G1 followed, tested on PGlite with RLS enforced. The same split
for the `settings` table (A4, migration 0124) came after, then strict isolation for `ai_error_logs`
(A5, migration 0125).
Scope: the 27 routes that the tenant-isolation inventory
(`src/__tests__/tenant-isolation-inventory.test.ts`, allowlist
`src/__tests__/fixtures/tenant-isolation-allowlist.json`) puts in the `tenant-raw-db` (7) and
`wrapped-plus-raw-db` (20) categories. These are the routes that serve tenant data and also query the
raw `db` export, which runs on the privileged login where RLS does not apply.

A second pass on 2026-12-01 covered 93 of the 104 routes that were left (105 before `client-errors`
left the allowlist): `account` (37), `sys-control` (22), and the 34 routes in `public`,
`auth-flow`, `auth-or-internal`, `cron`, `payment-callback` and `static-file`. See "Second pass"
below. A third pass the same day covered the last 11, the `tenant-session-no-db` routes (see
"Third pass"), so all 130 routes in the allowlist have now had one static review.

## Result in one paragraph

No route in scope lets a caller read another tenant's rows. Every raw-`db` query either filters by
the tenant id taken from the session, or touches a table with no `tenant_id` column (`tenants`,
`staff_invites`, `vehicle_makes`, `vehicle_models`, `pricing_tiers`), or one of the two tables with
RLS disabled (`subscriptions`, `tenant_usage`). The exception was the `vehicle-types` seed (G1), which
wrote shared rows into four tables that have forced RLS; it has since been removed. Tenant tables such as `users`, `files` and
`items` are read only inside `withTenant` in these routes. The audit found two confirmed defects
(A1, A2), one confirmed cross-tenant write through the shared-row RLS policies (A3), and several
smaller items listed below. None of them was fixed in this pass; A1, A2, A3 and G1 were fixed
afterwards.

## How the routes get their tenant

- `authWithCompany()` (`src/lib/auth/index.ts:607`) returns `null` when the session has no
  `tenantId`.
- When the JWT is marked invalid (inactive tenant, deactivated user, changed password), the session
  callback (`src/lib/auth/index.ts:472-486`) still returns a session, with `id`, `tenantId` and the
  other fields blanked.
- `withTenant` / `withTenantTransaction` (`src/lib/db/tenant-context.ts:116`, `:160`) run the
  callback under `SET LOCAL ROLE` with `app.tenant_id` set, so RLS filters rows.
- `requireAccountingConfig(_db, tenantId, op)` (`src/lib/accounting/validate-config.ts:97-109`)
  ignores its `db` argument and runs its own `withTenant`.
- `requireQuota` (`src/lib/db/storage-quota.ts:31-78`) reads `tenant_usage` and `subscriptions`
  on the raw `db`, filtered by the session tenant id. Both tables have RLS disabled
  (`drizzle/0041_fix_storage_calculation.sql:13`).

## Per-route verdicts

| Route (under `src/app/api/`) | Category | Raw-`db` target | Verdict |
|---|---|---|---|
| `tenants/[tenantId]/currency` | tenant-raw-db | `tenants` | Safe |
| `users/invites/[id]/resend` | tenant-raw-db | `staff_invites`, `tenants` | Safe; status oracle (see O2) |
| `users/invites` | tenant-raw-db | `staff_invites`, `tenants` | Safe; status oracle (O2); unvalidated `DELETE ?id=` (M1) |
| `vehicle-makes/[id]` | tenant-raw-db | `vehicle_makes` (global) | Safe |
| `vehicle-makes` | tenant-raw-db | `vehicle_makes` (global) | Safe |
| `vehicle-models/[id]` | tenant-raw-db | `vehicle_models` (global) | Safe |
| `vehicle-models` | tenant-raw-db | `vehicle_models` (global) | Safe |
| `account/usage/[tenantId]/breakdown` | wrapped-plus-raw-db | `tenants` (raw); table counts run in `withTenant` | **A1** (fixed) |
| `ai/chat` | wrapped-plus-raw-db | `tenants` by session tenant id (line 47-52); quota | Safe |
| `auth/staff-forgot-password` | wrapped-plus-raw-db | `tenants` by slug (line 61); `users` is read in `withTenant` | Safe; timing oracle (O3, unverified) |
| `auth/validate` | wrapped-plus-raw-db | `tenants`; `users` is read in `withTenant` | **A2** (fixed) |
| `c/[slug]/info` | wrapped-plus-raw-db | `tenants` by slug | Safe; slug oracle (O1) |
| `c/[slug]/setup-status` | wrapped-plus-raw-db | `tenants` by slug | Safe; slug oracle (O1) |
| `c/[slug]/setup/ai-suggest` | wrapped-plus-raw-db | `tenants` by slug | Safe; slug oracle (O1) |
| `c/[slug]/setup/progress` | wrapped-plus-raw-db | `tenants` by slug | Safe; slug oracle (O1) |
| `c/[slug]/setup/reset` | wrapped-plus-raw-db | `tenants` by slug | Safe; slug oracle (O1) |
| `c/[slug]/setup/step/[stepIndex]` | wrapped-plus-raw-db | `tenants` by slug | Safe; slug oracle (O1) |
| `company/subscription` | wrapped-plus-raw-db | `subscriptions`, `pricing_tiers` | Safe |
| `layaways/[id]/complete` | wrapped-plus-raw-db | via `requireAccountingConfig` only | Safe; R1, D1 |
| `pos-opening-entries/[id]/close` | wrapped-plus-raw-db | via `requireAccountingConfig` only | Safe; D1 |
| `purchases/[id]/payments` | wrapped-plus-raw-db | via `requireAccountingConfig` only | Safe; D2 |
| `purchases/[id]/return` | wrapped-plus-raw-db | via `requireAccountingConfig` only | Safe; D2 |
| `sales/[id]/payments` | wrapped-plus-raw-db | via `requireAccountingConfig` only | Safe; D2 |
| `sales` | wrapped-plus-raw-db | via `requireAccountingConfig`, `requireQuota` | Safe; R1, D2 |
| `users` | wrapped-plus-raw-db | `staff_invites`, `tenants`, quota (POST); GET runs in `withTenant` | Safe |
| `vehicle-types` | wrapped-plus-raw-db | seed writes shared rows to `vehicle_types`, `inspection_templates`, `inspection_categories`, `inspection_checklist_items` | Safe for reads; G1 (fixed: seed removed, route no longer uses the raw `db` and left the allowlist) |
| `warehouses/[id]/stock` | wrapped-plus-raw-db | via `requireAccountingConfig` only | Safe; D2 |

"Safe" means no cross-tenant read or write was found by reading the code. It is not a proof: no
route here has a two-tenant integration test yet (Phase 1 item 5 in
[MULTITENANT_POS_SPEC.md](MULTITENANT_POS_SPEC.md)).

## Findings

### A1 — usage breakdown counts `subscriptions` across all tenants (Low, confirmed)

`account/usage/[tenantId]/breakdown/route.ts:57-67` runs
`SELECT COUNT(*)::int AS cnt FROM "<table>"` inside `withTenant` for every table in
`TABLE_MODULES`, relying on RLS to scope the count. `src/lib/storage/table-modules.ts:261` lists
`subscriptions`, which has RLS disabled, so that one count is platform-wide.

- Effect: any account owner sees the total number of subscription rows on the platform, and their
  displayed usage is inflated by every other tenant's subscriptions.
- Fix: count `subscriptions` with an explicit `WHERE tenant_id = $1`, or drop it from
  `TABLE_MODULES`.
- Not checked: migrations `0097` and `0098` also name `subscriptions` in their storage SQL.
- **Status: fixed.** The route keeps a set of RLS-disabled tables (`RLS_DISABLED_TENANT_TABLES`,
  today only `subscriptions`) and counts them with a parameterized `WHERE tenant_id = $1`; other
  tables still rely on RLS. Regression test: `src/app/api/__tests__/shared-row-and-usage.pglite.test.ts`
  (two tenants with one subscription each; tenant A's breakdown counts 1). The per-table bare
  `catch {}` is unchanged (M2).

### A2 — `auth/validate` reports an invalidated session as valid (auth gap, confirmed)

`auth/validate/route.ts` returns 401 only when `session?.user` is missing (line 19), runs its
tenant and user checks only `if (tenantId)` (line 26), and otherwise returns `{ valid: true }`
(line 75). An invalidated token produces a session with `tenantId = ''` (see "How the routes get
their tenant"), so the route answers `valid: true` for a user whose tenant is inactive, whose
account was deactivated, or whose password changed.

- Effect: any client that trusts this endpoint keeps the user signed in. Other routes still refuse
  the request, because `authWithCompany()` returns `null` for an empty `tenantId`.
- Fix: return 401 when `session.user.tenantId` is empty.
- Not verified: how the client (`SessionValidator`) reacts to the current answer.
- **Status: fixed.** The route returns 401 `{ valid: false, reason: 'Session has no business context' }`
  when the session has no `tenantId` or no user id, and then always runs the tenant, user and
  inactivity checks. The only callers are `SessionValidator` and `ActivityTracker` in
  `src/app/c/[slug]/layout.tsx`; account-mode pages use `/api/account-auth/validate`. Regression
  test: `src/app/api/auth/__tests__/validate.test.ts`.

### A3 — a tenant can change system-default rows that every tenant shares (Medium, confirmed by reading; not run on a database)

The RLS policies on `vehicle_types`, `inspection_templates` (`drizzle/0017_row_level_security.sql:337-343`,
repeated in `drizzle/rls_comprehensive.sql:562-569`), `inspection_categories`,
`inspection_checklist_items` and `vehicle_type_diagram_views`
(`drizzle/0088_add_tenant_id_child_tables.sql:252-264`) use
`tenant_id IS NULL OR tenant_id = current_setting('app.tenant_id', true)::uuid` for both `USING` and
`WITH CHECK`. No later migration in `drizzle/` replaces them. Inside `withTenant`, the policies
therefore let a tenant session update or delete the system-default rows (`tenant_id IS NULL`) and
insert new ones.

- **Route that does it:** `PUT /api/vehicle-types/{id}` with the body `{"isActive": false}`
  (`vehicle-types/[id]/route.ts:91-100`, permission check at line 69). For a system-default type the
  route updates the shared row itself, so one tenant's user with the `manageVehicleTypes` permission
  deactivates that type for every tenant. The other changes to system defaults are refused
  (line 102), and `DELETE` refuses them (line 160-161).
- `vehicle-types/[id]/diagram/route.ts` (`POST` and `DELETE`) lets an owner or manager act on a
  system-default type (line 104 and 256). The `POST` updates the first diagram view it finds for the
  type (line 187-194). If that view is a shared row, every tenant's diagram changes to a file in the
  caller's storage. The seed does not create diagram views, so this needs a shared view row to exist.
- `inspection-templates/[id]` `PUT` and `DELETE` refuse rows the caller's tenant does not own
  (line 108, 167). The routes for inspection categories and checklist items were not checked.
- Effect: cross-tenant integrity and availability (a type disappears from other tenants' lists). No
  data from another tenant is read.
- Fix direction: keep per-tenant activation of system defaults in a tenant-owned table, and split the
  policies so `tenant_id IS NULL` passes `SELECT` only, while `INSERT`/`UPDATE`/`DELETE` require
  `tenant_id = current_setting(...)`. Write shared rows only from a privileged path (see G1).
- **Status: fixed at route and policy level (policy split 2026-12-01).**
  - Policies: `drizzle/0123_shared_row_write_policies.sql` drops every policy on the five tables and
    creates two per table. `tenant_isolation_policy` (`FOR ALL`) uses
    `tenant_id = current_setting('app.tenant_id', true)::uuid` for both `USING` and `WITH CHECK`.
    `shared_rows_read_policy` (`FOR SELECT`) uses `tenant_id IS NULL`. A tenant session reads shared
    rows and its own rows, and writes only its own rows; an insert or update that leaves
    `tenant_id` NULL is rejected by `WITH CHECK`, and an update or delete of a shared row matches no
    rows. `drizzle/rls_comprehensive.sql` has the same shape for `vehicle_types` and
    `inspection_templates`.
  - `inspection-templates/[id]` `PUT` returns 403 for every change to a shared template
    (`isActive` included). The settings pages hide the activate/deactivate toggle for shared
    templates.
  - Regression tests on real RLS (PGlite, `app_user` role):
    `src/lib/db/__tests__/shared-row-policies.pglite.test.ts`.
  - Route-level changes from the first pass, still in place:
  - `PUT /api/vehicle-types/{id}` returns 403 for any body on a shared row (`tenant_id IS NULL`),
    `isActive` included, and checks ownership before any write. Tenant-owned copies of the defaults
    (the seed's `isSystemDefault` rows with a tenant id) can still toggle `isActive` only.
  - Diagram `POST` looks up and updates only the session tenant's own view row; for a shared type it
    inserts a tenant-owned view instead of editing the shared one (`vehicle_type_diagram_views` has
    no unique constraint). Diagram `DELETE` removes only the tenant's own view rows and file
    records.
  - Regression tests: `src/app/api/__tests__/shared-row-and-usage.pglite.test.ts`. The PGlite mock
    does not enforce RLS, so these tests check the route logic only.
  - UI impact: the toggle in `src/app/(dashboard)/settings/vehicle-types/page.tsx:106` and
    `src/app/c/[slug]/settings/vehicle-types/page.tsx:168`, and the edit calls in
    `src/app/c/[slug]/settings/vehicle-types/page.tsx:145` and
    `src/components/modals/VehicleTypeFormModal.tsx:75`, now get 403 on shared rows. A tenant can
    no longer hide a shared default type. Per-tenant hiding of a shared default needs a
    tenant-owned activation table, which does not exist yet.
  - Still open:
    - The inspection category and checklist item routes update and delete by id without checking
      that the row belongs to the template in the URL. After 0123 a write to a shared or foreign
      row matches no rows, so nothing is changed, but the routes answer 200 with an empty result
      instead of 404, and an item's `categoryId` is not validated.
    - Diagram `GET` returns `diagramViews[0]` with no ordering, so for a shared type it may show
      the shared view instead of the tenant's own.

### `settings` shared rows (A3 follow-up)

- **A4.** The `settings` table has the same shared-row shape (`tenant_id` NULL means shared). Its
  policy from `drizzle/0017_row_level_security.sql:349-351` accepted `tenant_id IS NULL` in both
  `USING` and `WITH CHECK`, so any tenant session could insert, update or delete shared rows. Found
  while checking which other tables share the A3 policy; no tenant route was found that writes a
  shared `settings` row on purpose.
- Two routes depend on shared rows: `GET /api/print-settings` and `GET /api/label-settings` fall back
  to the shared row when the tenant has none. Their `PUT` looked up the existing row by `key` only.
  When the shared row came back first, the route updated it.
- **Status: fixed (2026-12-01).**
  - Policies: `drizzle/0124_settings_shared_row_policies.sql` gives `settings` the 0123 split:
    `tenant_isolation_policy` (`FOR ALL`, own rows only) and `shared_rows_read_policy`
    (`FOR SELECT`, `tenant_id IS NULL`). FORCE RLS on `settings` (since 0017) is re-asserted, not
    new. `drizzle/rls_comprehensive.sql` has the same shape.
  - Routes: both `PUT` handlers look the row up by `key` and the session tenant id, then update it
    or insert a tenant row. Before this change, under the new policy, the `UPDATE` of a shared row
    matched no rows and the route still answered 200, so the save was lost. Both `GET` handlers order
    by `tenant_id IS NULL`, so the tenant's own row wins over the shared one.
  - Tests (PGlite, `app_user` role, RLS enforced):
    `src/lib/db/__tests__/shared-row-policies.pglite.test.ts` now covers six tables, `settings`
    included, and checks `relforcerowsecurity` for all six;
    `src/app/api/__tests__/settings-routes.pglite.test.ts` covers both routes (save with only a
    shared row present, tenant row wins in either insert order, shared fallback, tenant B untouched).
  - Negative controls: with 0124 removed from the journal, the five `settings` policy tests fail;
    with the previous route code and 0124 in place, four route tests fail (shared-row save and
    shared-first read, for each route).
  - Not verified on a real PostgreSQL server.
  - `ai_error_logs` had the same permissive policy; see A5.

### `ai_error_logs` system rows (A4 follow-up)

- **A5.** `ai_error_logs` kept a `FOR ALL` policy that accepted `tenant_id IS NULL` in both `USING`
  and `WITH CHECK` (`drizzle/0058_fix_ai_error_logs_rls_policy.sql:13-27`). Rows with `tenant_id`
  NULL are system error logs: `logError` calls without a tenant and anonymous reports to
  `POST /api/client-errors`. Any tenant session could read them through `GET /api/ai/error-logs` and
  change their status and notes through `PUT /api/ai/error-logs`.
- A second defect sat in the 24-hour dedup in `client-errors/route.ts` and
  `src/lib/ai/error-logger.ts`: the `UPDATE` matched on `error_fingerprint` only, and the
  client-errors route ran it on the raw `db`. A report from tenant B (or an anonymous report) with
  the same message and stack as tenant A's row raised tenant A's `occurrence_count`, and tenant B's
  own row was never written.
- **Status: fixed (2026-12-01, owner chose strict isolation).**
  - Policy: `drizzle/0125_ai_error_logs_strict_isolation.sql` replaces the policy with a tenant-only
    `FOR ALL` policy. There is no shared read policy: tenants neither read nor write system rows.
    FORCE RLS (since 0057) is re-asserted, not new. `drizzle/rls_comprehensive.sql` has the same
    shape.
  - System rows are now written only through `withoutTenant`, which runs on the login role. This
    relies on that role being superuser or `BYPASSRLS` (`.env.example`); not verified in any
    deployment.
  - Routes: `client-errors` writes under `withTenant` when the session has a tenant and under
    `withoutTenant` otherwise. Both dedup queries also filter by `tenant_id` (equal to the session
    tenant, or `IS NULL`). `PUT /api/ai/error-logs` returns 404 when the row is not visible (another
    tenant's row or a system row) or the `UPDATE` matches nothing; before, it answered 200.
  - Allowlist: `client-errors` moved from `routes` (`session-only`) to `withoutTenantCallers`.
  - Tests (PGlite, `app_user` role, RLS enforced):
    `src/lib/db/__tests__/shared-row-policies.pglite.test.ts` (read, insert, update and delete of
    system and tenant B rows from a tenant session; policy shape; privileged path) and
    `src/app/api/__tests__/ai-error-logs-routes.pglite.test.ts` (dedup per tenant and for anonymous
    reports, GET scope, PUT 404 on system and tenant B rows, PUT on own row).
  - Negative controls: with 0125 removed from the journal, 7 tests fail (5 policy, plus GET and PUT
    on the system row); with the previous route code and 0125 in place, 4 of the 6 route tests fail
    (both dedup tests and both PUT 404 tests).
  - Not tested: the `error-logger.ts` dedup directly (`logError` is fire-and-forget and returns no
    promise). Not verified on a real PostgreSQL server.
  - The settings page (`src/app/c/[slug]/settings/ai-logs/page.tsx:121,141`) shows nothing when a
    `PUT` fails with 403 or 404; this was already true for 403.
  - A grep of the `drizzle/*.sql` policies found no other table that still accepts
    `tenant_id IS NULL` in `WITH CHECK`.

### Global write from tenant scope

- **G1.** Before 2026-12-01, `vehicle-types/route.ts` had an owner-only `seed-defaults` action that
  called `seedSystemDefaults()` on the raw `db` and inserted global rows (`tenant_id` NULL) into
  `vehicle_types`, `inspection_templates`, `inspection_categories` and
  `inspection_checklist_items`. Any tenant owner could trigger the one-time global seed.
- **Status: fixed.** The action, its request schema and the "seed defaults" buttons on both
  vehicle-type settings pages are removed. The global seed is now
  `seedSystemVehicleDefaults()` in `src/lib/setup/system-defaults.ts`, run by an operator with
  `npm run db:seed-system-defaults` (`scripts/seed-system-defaults.ts`). It first checks that the
  connection's role is a superuser or has `BYPASSRLS` and throws otherwise, because after 0123 the
  policies reject `tenant_id IS NULL` writes for every other role. It runs in one transaction and
  does nothing when a shared system default already exists; tenant-owned copies of the defaults do
  not count.
- Not verified: the role behind `DATABASE_URL` in any deployment. If it is neither superuser nor
  `BYPASSRLS`, the script refuses to run; it does not fall back to a partial seed.

### Cross-tenant references (unverified)

- **R1.** A body `warehouseId` in `layaways/[id]/complete:123-124`, and body ids in
  `sales/route.ts:735-763` (`customerId`, `vehicleId`, `costCenterId`, `posOpeningEntryId`,
  `workOrderId`, `restaurantOrderId`), are written without checking that they belong to the session
  tenant. Foreign-key checks ignore RLS, so a row can store an id that belongs to another tenant.
  Nothing from the other tenant is read or changed by these routes. Not confirmed with a test.

### Information oracles

- **O1.** `c/[slug]/*`: an unknown slug returns 404, a slug the caller cannot access returns 403
  (`c/[slug]/info/route.ts:19-51`), so a signed-in user can tell which slugs exist.
- **O2.** `users/invites/[id]/resend:39-41` and `users/invites:89-91` return the "already accepted"
  400 before the tenant check, so the caller learns an invite's state without owning it.
- **O3.** `auth/staff-forgot-password` sends e-mail only when the user exists; the response time may
  reveal that. Not measured. Its rate limit is kept in process memory, per server process.

### Defence in depth

- **D1.** `pos-opening-entries/[id]/close:59-63` and the layaway lookup in
  `layaways/[id]/complete` filter only by id and rely on RLS alone, with no explicit `tenantId`
  predicate.
- **D2.** Unused raw `db` arguments passed to `requireAccountingConfig`:
  `purchases/[id]/payments:153`, `purchases/[id]/return:45`, `sales/[id]/payments:170`,
  `sales:250`, `warehouses/[id]/stock:131`, `layaways/[id]/complete:76`,
  `pos-opening-entries/[id]/close:47`. Dropping the parameter would remove these routes from the
  raw-`db` inventory.

### Minor

- **M1.** `DELETE /api/users/invites?id=` does not validate the id as a UUID; a malformed id gives
  a 500.
- **M2.** The `breakdown` route catches per-table errors inside one transaction; in PostgreSQL a
  failed statement aborts the transaction, so later counts may fail too. Not tested.

## Second pass: account, sys-control, auth, public, cron and payment routes (93 routes)

Static review only, 2026-12-01: no database, no requests sent. Three read-only review agents each
took one group; their findings were then checked against the code. Each finding below says
**confirmed** when the code path was re-read end to end for this document, and **reported** when it
comes from an agent's reading and was not re-checked. Nothing in this pass was fixed.

### Result in one paragraph

No cross-tenant or cross-account read was found. In the 37 `account` routes every id taken from the
path, query or body is checked against the session account before use; the 22 `sys-control`
handlers (except login) call `validateAdminSession` before any database access; the four cron routes
refuse requests when `CRON_SECRET` is unset and compare it in constant time
(`src/lib/security/internal-secret.ts:34-38`). None of these routes uses `withTenant`: they run on
the raw `db`, so they rely on the privileged login bypassing RLS, and their safety comes only from
explicit filters. The serious problems are elsewhere: billing logic (AC1-AC4), the account and
session lifecycle (AC5, AC6, PB4, SC7), an identity pivot (AC7), the admin audit trail (SC1) and one
unauthenticated lookup (PB1).

### How these routes get their identity

- `account` routes use `accountAuth` (`src/lib/auth/account-auth.ts`, cookie `account-session`) and
  read `session.user.accountId`. An invalidated session keeps a user object with `id` blanked and
  `accountId` null (`account-auth.ts:293-306`), so the routes that test `accountId` return 401.
- `payhere/checkout`, `my-companies` and `accounts/[accountId]/currency` use the company `auth()`
  (`src/lib/auth/index.ts`); `c/[slug]/setup/complete` uses it for `user.id` only.
- `sys-control` routes use the admin session (`src/lib/admin/session.ts`), separate from both.
- `src/middleware.ts:338-341` excludes `/api`, so each handler is the only gate.

### Per-route verdicts: `account` (37 routes, under `src/app/api/`)

| Route | Raw-`db` target and filter | Verdict |
|---|---|---|
| `account/activity` | `account_tenants`, `users`, `activity_logs` (own user ids and own active tenants) | Safe |
| `account/avatar` | `accounts` only | AC9 |
| `account/bank-details` | `system_settings` (global, read) | Safe |
| `account/billing` | `subscriptions` (billing account = caller), `tenants`, `billing_invoices` | Safe |
| `account/companies/[id]/admins/[userId]` | owner proof `tenants.primaryOwnerId`, then `users` by tenant | AC7 |
| `account/companies/[id]/admins` | same owner proof, then `users` by tenant | Safe |
| `account/companies/[id]/switch` | `account_tenants` membership, then `tenants` | Safe |
| `account/companies/check-slug` | `tenants`, `pending_companies` by slug | Safe (slug oracle, see O1) |
| `account/companies` | GET by own memberships; POST creates tenant, subscription, owner user; DELETE needs owner membership and password | AC3, AC4 |
| `account/invites/[id]/resend` | `staff_invites` where `invitedBy` = caller | Safe |
| `account/invites` | GET by `invitedBy`; POST needs `primaryOwnerId` per tenant | AC8 (fixed) |
| `account/messages/[conversationId]`, `account/messages`, `account/messages/recent`, `account/messages/unread` | `conversations` by account, then `messages` | Safe |
| `account/notifications`, `account/notifications/count` | `account_notifications` by account | Safe |
| `account/password` | `accounts` | AC6 |
| `account/payments` | `payment_deposits`; subscription and pending company checked against the caller | AC11 |
| `account/pending-companies/[id]`, `account/pending-companies` | `pending_companies` by account | Safe; AC10 (fixed) |
| `account/preferences`, `account` | `accounts`, explicit field picks | Safe |
| `account/pricing-tiers` | `pricing_tiers` (global, read) | Safe |
| `account/sessions/[id]`, `account/sessions` | `account_sessions` by account; tokens stripped | Safe |
| `account/subscriptions/[tenantId]` | primary owner or billing account | Safe |
| `account/subscriptions/[tenantId]/upgrade` | `subscriptions` by tenant, then billing account = caller | AC1, AC2 |
| `account/subscriptions` | `subscriptions` by billing account | Safe |
| `account/team` | owned tenants, then their members | Safe |
| `account/usage/[tenantId]`, `account/usage` | owner or member tenants, then `tenant_usage`, `subscriptions` | Safe |
| `account/wallet` | `accounts`, `credit_transactions` | Safe |
| `accounts/[accountId]/currency` | `withoutTenant` on `accounts`; path id must equal the session account or the caller is super admin | Safe |
| `c/[slug]/setup/complete` | `tenants` by slug `FOR UPDATE`; caller must be the tenant's owner user | Safe for IDOR |
| `my-companies` | `account_tenants` joined to `tenants`, `subscriptions` | Safe; consumer of AC7 |
| `payhere/checkout` | pending company and subscription checked against the caller; amounts derived server-side | Safe for IDOR; AC1 path |

### Per-route verdicts: `sys-control` (22 routes)

All 22 routes (`audit-logs`, `auth/login`, `auth/logout`, `coupons`, `coupons/[id]`, `error-logs`,
`messages`, `messages/[conversationId]`, `notifications`, `payhere-transactions`, `payments`,
`payments/[id]`, `pricing-tiers`, `pricing-tiers/[id]`, `r2-cleanup`, `send-email`, `settings`,
`stats`, `subscriptions`, `subscriptions/[id]`, `users`, `users/[id]`) check the admin session before
any database access, except `auth/login`, which is the login itself. Verdict for the gate: Safe. The
findings are SC1-SC8.

### Per-route verdicts: auth, public, cron, payment and static routes (34 routes)

| Category | Routes | Verdict |
|---|---|---|
| `cron` (4) | `cron/calculate-storage`, `cron/cleanup-held-sales`, `cron/enforce-subscriptions`, `cron/refresh-exchange-rates` | Safe: fail closed without `CRON_SECRET`, constant-time compare |
| `auth-or-internal` (7) | `account-auth/transfer`, `auth/forgot-password`, `auth/reset-password`, `auth/ws-token`, `lookup-tenant`, `register`, `register/verify-otp` | PB1 (`lookup-tenant`), AC6/PB3 (`reset-password`), PB7, PB8, PB10 |
| `auth-flow` (8) | `account-auth/[...nextauth]`, `account-auth/heartbeat`, `account-auth/validate`, `auth/[...nextauth]`, `invites/[token]`, `invites/[token]/accept`, `register/check-email`, `register/send-otp` | PB4 (`account-auth/validate`), PB7, PB9 |
| `payment-callback` (3) | `payhere/cancel`, `payhere/notify`, `payhere/return` | PB2, PB5 |
| `public` (11) | `c/[slug]/manifest.json`, `c/[slug]/public-info`, `contact`, `exchange-rates`, `geoip`, `health`, `pricing`, `public/coupons/validate`, `public/pricing-tiers`, `public/settings`, `system/announcement` | No tenant data exposed; PB6 (rate limits) |
| `static-file` (1) | `accounting/bank-accounts/sample-template` | Safe |

### Findings: account routes

- **AC1 — one month's price buys a paid tier until 2099 (High, confirmed).** The free first company
  gets a subscription with `status: 'active'` and `currentPeriodEnd` 2099-12-31 on the trial tier
  (`account/companies/route.ts:356-363`, `:389-398`). The upgrade route treats only
  `status === 'trial'` as a full-price change (`account/subscriptions/[tenantId]/upgrade/route.ts:102`);
  every other change is prorated over the remaining period, and `planChange` (`:166-173`) changes the
  tier and prices but not the period. An owner who upgrades the free company pays roughly one cycle
  of the difference and keeps the paid tier until 2099. Reported by the agent and not re-checked:
  the card path (`payhere/checkout:117-131`, `payhere/notify:274-282`) keeps the dates the same way.
  The production price of the trial tier is not verified.
  *Fixed 2026-12-01:* `isFreeSubscription` (`src/lib/billing/pricing.ts`) treats a subscription as
  free when it is a trial or its current price is zero. The upgrade route, `payhere/checkout` and
  `payhere/notify` all use it, so a free plan follows the trial path: full price by card, no
  proration, no wallet credit, and notify starts a fresh period from the payment date. Paid-to-paid
  changes are unchanged. A change between two zero-price tiers now also asks for a card payment of
  0, which checkout refuses, as it already did for a trial. Regression tests:
  `subscription-upgrade.pglite.test.ts` and new cases in `payhere-checkout` and `payhere-notify`.
  These tests fail against the previous source files (9 failures) and pass after the fix.
  Open caveat: `pricing_tiers.price_monthly` and `price_yearly` are nullable (`schema.ts:257-258`),
  and `getSubscriptionPrice` turns a NULL price into 0, so a paid tier with no price for the
  current cycle also counts as free. Not changed here.
- **AC2 — yearly to monthly on the same tier credits the wallet and keeps the year (Medium,
  reported).** Only same tier and same cycle is blocked (`upgrade/route.ts:83`); proration credits
  the unused yearly fraction while the period end stays.
  *Owner decision 2026-12-02:* "switch at renewal". A yearly to monthly change on the same tier is
  scheduled for the end of the paid year; no wallet credit and no refund.
  *Fixed 2026-12-02:* migration 0128 adds `subscriptions.pending_billing_cycle` (NULL, `monthly` or
  `yearly`). On a paid subscription, a same-tier request for `monthly` while on `yearly` no longer
  prorates: preview returns `scheduledChange` (the cycle and `currentPeriodEnd`) with `amountDue` 0,
  and execute stores `pendingBillingCycle = 'monthly'` under the account lock, without touching the
  wallet, tier, cycle or period. Asking for the current cycle again cancels a scheduled switch, and
  is still a 400 when nothing is scheduled. The renewal checkout charges the scheduled cycle, and
  both payment paths (`payhere/notify` and the manual deposit approval in
  `sys-control/payments/[id]`) apply it and clear the column; any tier change clears it too. The
  subscription page shows the scheduled switch and its date. Regression tests: new cases in
  `subscription-upgrade`, `payhere-checkout` and `payhere-notify`.
  Residuals: the manual deposit approval applies the scheduled cycle but keeps the admin's
  `periodMonths` and amount, with no price check; a yearly to monthly change to a different tier
  still prorates and credits the wallet; a schedule and a cancel sent at the same time end as last
  writer wins, because the stale-subscription guard does not compare `pendingBillingCycle`; the
  checkout path that receives the current tier as `newTierId` was not changed.
- **AC3 — parallel requests can create several free-forever companies (Medium, confirmed by reading,
  not run).** The "re-check" `SELECT ... FOR UPDATE LIMIT 1` on `account_tenants`
  (`account/companies/route.ts:293-303`) locks nothing when the account has no rows yet, so two
  concurrent `POST`s both pass. No unique constraint stops it.
  *Fixed 2026-12-01:* the first-company transaction now starts by locking the caller's `accounts`
  row (`SELECT ... FOR UPDATE`), which always exists, so concurrent requests for the same account
  run one after the other and the second sees the first company. Not covered by a test: PGlite has
  a single connection, so the race cannot be reproduced in the unit tests.
- **AC4 — deleting a company can multiply subscription credit (Medium, reported).** The credit row is
  inserted outside the delete transaction, so parallel or failing deletes leave extra credits.
  *Fixed 2026-12-01:* the delete transaction now locks the tenant row first (`404 COMPANY_NOT_FOUND`
  if a concurrent delete already removed it), re-reads the subscription with `FOR UPDATE`, and writes
  the credit on the same connection before the deletes, so a failed delete rolls the credit back.
  The credit rule moved unchanged into `computeDeletionCredit` (`src/lib/billing/deletion-credit.ts`).
  Regression tests: `deletion-credit.test.ts` and `account-companies-delete.pglite.test.ts`; two of
  the three route tests fail against the previous route. The R2 file cleanup still runs before the
  transaction, so a losing concurrent delete repeats that cleanup before it gets its 404.
- **AC5 — `accounts.isActive` is never enforced (Medium, confirmed).** Neither `authorize()` nor the
  JWT callback in `account-auth.ts` reads it (the only `isActive` in the file is at `:203`, an
  insert). A deactivated account can still sign in and use every account route.
  *Fixed 2026-12-01 (owner decision: block everywhere):* account sign-in refuses a deactivated
  account, by password and by Google, and the account JWT callback invalidates an open session on its
  next refresh. The company transfer refuses a deactivated account. Direct company login refuses a
  user whose linked account is deactivated, and the company JWT callback invalidates that open
  session. Regression tests cover `isAccountActive` (`src/lib/auth/account-status.ts`) only; the
  NextAuth callbacks that call it are not tested. Still open: a WebSocket token already issued stays
  valid until it expires (1 hour, `auth/ws-token/route.ts:28`), and a refused sign-in by a
  deactivated account counts as a failed attempt for rate limiting.
- **AC6 (also PB3) — changing or resetting the account password leaves the old password working for
  company logins (Medium, confirmed).** `auth/reset-password/route.ts:94-95` updates only
  `accounts`; the agent reports the same for `account/password:44-50`. Company login checks the copy
  of the hash in `users.passwordHash`, made at company creation and invite acceptance.
  *Fixed 2026-12-01 (owner decision: sync the copies):* both routes now call
  `syncAccountPasswordToUsers` (`src/lib/auth/sync-account-password.ts`), which writes the new hash
  and `passwordChangedAt` to every `users` row with that `accountId`, one tenant at a time through
  `withTenant`, for each tenant in `account_tenants` (inactive memberships included). The old
  password stops working on company login, and the company JWT callback invalidates open company
  sessions because `passwordChangedAt` moved (`src/lib/auth/index.ts:455`). Staff rows with no
  `accountId` are not touched. Regression tests: `account-password-sync.pglite.test.ts` and
  `account-password-routes.pglite.test.ts` (including a replayed reset link, which changes nothing).
  *Follow-up 2026-12-01 (owner decision: one transaction):* `syncAccountPasswordToUsers` is replaced
  by `setAccountPassword`, which updates `accounts` and every `users` row with that `accountId` in one
  privileged `withoutTenant` transaction, so a failure rolls both back. On reset the `accounts` update
  is guarded by `passwordChangedAt < iat` of the reset token, so a link that is replayed after a
  password change changes nothing and returns 400. `account/password` returns 404 when no `accounts`
  row matched instead of reporting success. Linking Google to an unverified account now clears the
  `users` copies in the same transaction (`linkGoogleAndClearPassword`) and moves their
  `passwordChangedAt`, so open company sessions end; it leaves `accounts.passwordChangedAt` alone so
  the account session that the same sign-in creates stays valid (older account sessions are revoked
  separately). Company login refuses a `users` row whose hash is empty before comparing. Regression
  tests in `account-password-sync.pglite.test.ts` cover both transactions, including rollback; the
  empty-hash check in the company `authorize` callback is not tested.
- **AC7 — a tenant owner can take over a staff member's account identity (Medium, confirmed code
  path).** `account/companies/[id]/admins/[userId]` `PUT` (`route.ts:60-69`) can set the password of
  any user row in the tenant, including staff rows linked to their own account. Reported by the
  agent and not re-checked: company login returns `accountId: user.accountId`, and `my-companies`
  then lists that account's other companies.
  *Fixed 2026-12-01 (owner decision: refuse for linked users; siblings: refuse both):* the admins
  `PUT` returns 400 and writes nothing when the body sets a password on a `users` row with an
  `accountId`; name, role and active edits still work. The same refusal applies to `users/[id]` `PUT`
  and to `auth/staff-reset-password`, whose update also skips a row that became linked after the
  read. `auth/staff-forgot-password` no longer issues a staff reset token to a linked user: it emails
  a pointer to the account `/forgot-password` page and returns the same response as for any other
  email. Accepting an invite as "I'm new here" refuses, with the same generic error as other
  refusals and writing nothing, when the invited email already has a linked `users` row in one of
  the invite's companies (before, an inactive linked row was reactivated with the new password).
  Staff rows with no `accountId` keep per-company passwords. Regression tests:
  `company-admin-update.pglite.test.ts`, `users-update-linked.pglite.test.ts`,
  `staff-password-reset-linked.pglite.test.ts` and `invite-accept-linked.pglite.test.ts`. Not changed:
  the pointer email goes to `users.email`, which can differ from `accounts.email`; and
  `staff-forgot-password` still returns early, without sending, for an unknown or inactive email, so
  response time can hint whether an email exists (this predates AC7). The admins `PUT` reads the
  row and then updates it without re-checking `accountId` in the update; no current route links an
  existing `users` row, so this gap is theoretical.
- **AC8 — the invite pending-email check is global (Low, reported):** one owner learns that another
  has a pending invite for an email, and can block it for 7 days.
  *Fixed 2026-12-02 (recommended option, chosen while the owner was away):* the `POST` in
  `src/app/api/account/invites/route.ts` now refuses only when a pending, unexpired invite for the
  same email names at least one of the companies in the request (`tenant_assignments @>` per
  requested tenant, the same check `users` `POST` uses for its own company). Only a company's
  primary owner can invite to it, so the refusal no longer reveals or blocks another company's
  invites. The 400 status and error text are unchanged. Each invite is accepted by its own token,
  so several pending invites for one email from different companies can coexist. Regression test:
  `account-invites-scope.pglite.test.ts`.
- **AC9 — avatar keys are not scoped to the account (Low, reported):** identical images share one
  object, so one account's delete removes another's avatar.
  *Fixed 2026-12-02:* `src/app/api/account/avatar/route.ts` now stores avatars under
  `avatars/<accountId>/<hash>.<ext>`, and takes the extension from the validated MIME type
  (png, jpg, webp) instead of the client file name. `POST` uploads the new object and updates
  `accounts.avatar_url` before it deletes the old object; `DELETE` clears `avatar_url` before it
  deletes the object. Both delete only keys under the caller's own `avatars/<accountId>/` prefix, so
  a legacy unscoped key (`avatars/<hash>.<ext>`), which may be shared with another account, is never
  deleted; once unreferenced, the `sys-control/r2-cleanup` job can remove it. A failed upload or
  database update now leaves the old avatar in place, and a failed delete leaves an unreferenced
  object for the same cleanup job. The design was the recommended option, chosen while the owner
  was away (2026-12-02). Regression test: `account-avatar-keys.pglite.test.ts`.
- **Upload routes trust the MIME type and the file name the client sends (B3, reported).**
  *B3 fixed 2026-12-06:* every route that accepts an upload now detects the real type of the
  file from its magic bytes, in the new module `src/lib/uploads/file-signature.ts`, and refuses
  the upload with 400 when the content is not what the client said it was. The final rules:
  the detected type has to be in the allow list of the route, and the MIME type the client
  declared has to agree with it (a declared `application/octet-stream`, what a browser sends
  for an unknown file, counts as no declared type). The stored type and the stored extension
  come from the detected content, never from the client: `files.file_type`, the R2 key suffix,
  the thumbnail MIME type and the avatar key extension all follow the detection. The client
  file name stays a label (owner decision 2026-12-02); only the routes that dispatch on the
  extension (the import routes) require the extension to match the bytes, and there a file
  without an extension is refused as well.
  The detection itself: text has no signature, so the text rules cover what the text is
  not: the text path is only reached when the bytes carry no NUL and no known binary
  signature. The text check inspects the first 64 KiB of the upload only, and that is the
  window the rule covers: within it the upload is refused when the text starts with a markup
  tag (a `<` followed by a letter, `!`, `?` or `/`, after the leading whitespace) or when it
  carries `<script`, `<svg`, `<html` or `<?xml` anywhere in it. Every other text is stored as
  `text/plain`, or as `text/csv` when the extension is `csv` or the declared type normalises
  to `text/csv`. A cell that starts with a smaller-than sign followed by a space or a digit is
  ordinary text and stays allowed. A scriptable document whose markup starts after that
  window passes the check and is stored as plain text (a known residual, listed below).
  A ZIP scans backwards for the end-of-central-directory candidates and tries them in turn;
  the scan is bounded to the last 22 + 0xFFFF bytes of the file and every candidate in that
  window is walked. A candidate counts only when it declares at least one entry, its central
  directory fits before it (`cdOffset + cdSize <= eocd`), its comment reaches the buffer end,
  and that directory really parses: the walk reads exactly the declared number of entries,
  every entry header inside `[cdOffset, cdOffset + cdSize)` carries the central directory
  signature and fits in the directory, and the walk consumes exactly the declared central
  directory size. A plausible record inside the ZIP comment (including one that declares no
  entries at all) therefore cannot hide the real one; the ZIP is only an OOXML document when
  that directory carries `[Content_Types].xml` plus `word/document.xml`, `xl/workbook.xml` or
  `ppt/presentation.xml`, null when unreadable (an archive that declares no entries at all is
  not identified either), and otherwise a plain ZIP. An OLE2 container
  reads its directory sector chain (requiring `ENDOFCHAIN`, rejecting `FREESECT`) and walks
  the red-black tree of the root storage (entry 0) only: the entries it reaches are the direct
  children of the root storage, and the children of a nested storage are not walked. A
  document marker counts only when it is a stream (object type 2) among those direct children:
  `WordDocument` is Word, `Workbook`/`Book` is Excel, `PowerPoint Document` is PowerPoint,
  `EncryptedPackage`/`EncryptionInfo` is password-protected OOXML; a storage of the same name,
  or a stream that lives inside a nested storage, is not a marker, and anything else is an
  OLE storage (which no route accepts). An
  executable needs a PE header inside the uploaded bytes, and an ISO base media `ftyp` box
  needs `boxSize >= 16`, `buffer.length >= boxSize`, and an accepted brand (`qt  ` is
  QuickTime, the ISO brands are MP4; unsupported brands return null).
  A refused upload returns 400 with an i18n-ready code: `INVALID_FILE_TYPE` when the detected
  type is not allowed or cannot be identified, and `FILE_TYPE_MISMATCH` when it contradicts
  what the client declared. `validateFile` in `src/lib/files/storage.ts` now only checks the
  size: the type of a file belongs to the detection, never to the name the client sent.
  The check runs in `src/lib/api/attachment-handler.ts` (`api/purchases/[id]/attachments`,
  `api/purchase-orders/[id]/attachments`, `api/purchase-requisitions/[id]/attachments`,
  `api/supplier-quotations/[id]/attachments`), and in `api/files`, `api/files/[id]/versions`,
  `api/items/[id]/image`, `api/insurance-estimates/[id]/attachments`,
  `api/work-orders/[id]/inspections/[inspectionId]/photos`,
  `api/vehicle-types/[id]/diagram`, `api/settings/logo`, `api/account/avatar` and the three
  `api/import` routes (through `checkImportFileType`). Each route checks session/auth,
  permissions (where applicable), route parameters (where applicable), and file size before
  reading bytes. Routes that store the file in tenant storage (`attachment-handler` routes,
  `api/files`, `api/files/[id]/versions`, `api/items/[id]/image`,
  `api/insurance-estimates/[id]/attachments`,
  `api/work-orders/[id]/inspections/[inspectionId]/photos`,
  `api/vehicle-types/[id]/diagram`, `api/settings/logo`) also check `requireQuota(..., 'file', file.size)`
  before reading bytes; `api/account/avatar`, `api/import/preview` and
  `api/import/parse-headers` do not call `requireQuota`, and `api/import/execute` calls
  `requireQuota(..., 'file')` without `file.size` because imports do not store the file.
  In `api/files/[id]/thumbnail`, CDN redirects for public files apply only when serving a
  safe inline image (`image/jpeg`, `image/png`, `image/gif`, `image/webp`); otherwise the
  route streams from R2 with `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff`.
  Regression tests: `src/lib/uploads/__tests__/file-signature.test.ts` (unit) and
  `src/app/api/__tests__/upload-file-signature.pglite.test.ts` (routes).
  Known residuals: the text check only inspects the first 64 KiB of the upload, so a
  scriptable document whose markup starts after that window passes the check and is stored as
  plain text; a PNG or JPEG that also carries a script (a polyglot) is not decoded, so it
  is stored with the detected image type; `X-Content-Type-Options: nosniff` applies to
  app-served responses (`api/files/[id]/view` and the direct-stream branches of
  `api/files/[id]/thumbnail`), while direct CDN links bypass app headers; replaced thumbnails
  of earlier file versions (`api/files/[id]/versions`) are not deleted from R2 (follow-up);
  the deduplication by content hash can reuse an object that was stored before B3, with the
  content type it had then; the bank statement is still parsed in the browser; and the
  `DocxViewer` still picks the viewer by the display name of the file.
- **AC10 — pending-company slugs are validated less strictly than company slugs (Low, suspected).**
  *Fixed 2026-12-02 (recommended option, chosen while the owner was away):*
  `src/lib/validation/schemas/account.ts` now exports one `businessCodeSchema` (3-25 characters,
  lowercase letters, digits and hyphens, no leading or trailing hyphen), and both
  `createCompanySchema` and `createPendingCompanySchema` use it. A pending company can no longer
  reserve a code such as `ab`, `-shop-` or a 26-50 character code that the company path refuses.
  The pending-company error messages now say "Business code" instead of "Slug". Regression test:
  `src/lib/validation/schemas/__tests__/business-code-schema.test.ts`. Not changed:
  `src/lib/billing/activate-company.ts` does not re-check the format after payment (a refusal there
  would strand a paying customer), so a pending row stored before this fix can still activate until
  it expires (7 days); `account/companies/check-slug/route.ts` keeps its own copy of the same rule.
- **AC11 — deposit amount and period are user-asserted with no upper bound (Low/Medium, suspected);
  impact depends on the human reviewer who approves deposits.**
  *Fixed 2026-12-02:* `createPaymentDepositSchema` in `src/lib/validation/schemas/account.ts` now
  caps `amount` at 99,999,999.99 (the `decimal(12,2)` column limit), caps `periodMonths` at
  `MAX_DEPOSIT_PERIOD_MONTHS` (12), limits `bankReference` to 100 characters (the column length),
  and rejects a `depositDate` that does not parse or lies more than one day in the future (one day of
  slack for clients ahead of the server's time zone). A garbage date now returns 400 instead of 500.
  `POST /api/account/payments` also refuses a subscription deposit with `periodMonths` below 1;
  wallet deposits still store 0. On approval, `PUT /api/sys-control/payments/[id]` refuses with 400
  a subscription deposit whose stored period is outside 1-12, so rows submitted before this fix
  cannot extend a subscription by years; the row stays `pending` for the reviewer to reject. The
  bounds were chosen as the recommended option while the owner was away (2026-12-02). Regression
  tests: `src/lib/validation/schemas/__tests__/payment-deposit-schema.test.ts`,
  `payment-deposit-bounds.pglite.test.ts`. Not changed: the server does not compare the amount with
  the plan price, so approval still relies on the reviewer, who sees the expected amount;
  `payment_deposits.amount` has scale 2, so a 3-decimal KWD amount is rounded (same residual as
  PB5); the deposit currency still falls back to `LKR` when the account has none.

### Findings: sys-control routes

- **SC1 — the admin audit trail is never written (High, confirmed).** `admin_audit_logs.account_id`
  references `accounts.id` (`drizzle/0011_tricky_hitman.sql:34`), but callers pass a `super_admins`
  id (for example `sys-control/coupons/route.ts:80`); the foreign-key error is caught and only logged
  (`src/lib/admin/audit.ts:41-43`). `adminAudit.login` and `adminAudit.logout` have no callers.
  *Fixed 2026-12-01:* migration `0126_admin_audit_logs_super_admin.sql` renames the column to
  `super_admin_id` and points its foreign key at `super_admins`; the schema, `audit.ts`, the
  audit-log list route and page follow. The bulk notification `POST` and `DELETE` now log without a
  `resource_id`, and `DELETE` is logged as `delete` (it was logged as `create`). Still open: the
  insert error is still caught and only logged, so a failed write is silent; `adminAudit.login` and
  `logout` still have no callers; the PGlite test does not prove the production grants on the table.
- **SC2 — admin login throttling is racy and trusts `X-Forwarded-For` (Medium, reported).**
  *Fixed 2026-12-01:* `checkRateLimit` in `src/lib/admin/rate-limit.ts` now runs its read, update
  and insert in one transaction that first takes `pg_advisory_xact_lock` on the IP and endpoint, so
  parallel requests from one IP are counted one at a time. The IP comes from the new helper
  `src/lib/http/client-ip.ts`, which takes the `X-Forwarded-For` entry `TRUSTED_PROXY_HOPS` places
  from the right (default 1) instead of the leftmost entry the client controls (see PB6). Regression
  test: `admin-login-rate-limit.pglite.test.ts`. Not tested: the race itself, because PGlite has a
  single connection. If `TRUSTED_PROXY_HOPS` does not match the real proxy chain, clients share one
  bucket or can still choose their IP.
- **SC3 — admin session tokens are stored in plaintext and `app_user` can read them (Medium,
  confirmed grant).** `drizzle/0073_rls_app_role.sql:20` grants `app_user` full DML on every table,
  and no migration revokes it on `admin_sessions`, `admin_*` or `super_admins`.
  *Owner decision 2026-12-02:* "hash the token and revoke the grant". Store only the sha256 of the
  admin session token, and add a migration that revokes `app_user` access to the `admin_*` tables
  and `super_admins`; existing admin sessions end once.
  *Fixed 2026-12-02:* `src/lib/admin/session.ts` stores `hashAdminSessionToken(token)` (sha256 hex)
  in `admin_sessions.session_token`; the cookie still carries the raw token, and validate, refresh
  and logout look the row up by its hash, so a copied row cannot be replayed as a cookie. Migration
  `drizzle/0127_admin_session_token_hash.sql` deletes all `admin_sessions` rows (every super admin
  signs in once more) and revokes all privileges on `admin_sessions`, `admin_audit_logs`,
  `admin_rate_limits` and `super_admins` from `app_user`. Admin code uses the login role (`db`), not
  `withTenant`, so it is not affected. Regression tests: `admin-session-token-hash.pglite.test.ts`
  (hash stored, raw token in the cookie, round trip, the stored hash used as a cookie is refused,
  logout deletes the row) and `migrations-from-empty.pglite.test.ts` (`app_user` has no SELECT on
  the four tables and keeps SELECT on `items`). Residuals: the revoke names the role `app_user`, so
  a deployment that sets `DATABASE_APP_ROLE` to another name is not covered; other platform tables
  (for example `account_sessions`) keep the 0073 grant.
- **SC4 — `r2-cleanup` can delete live objects when `R2_PUBLIC_URL` is wrong or changed, with no cap
  and no audit (Medium, reported).**
  *Fixed 2026-12-02:* `src/app/api/sys-control/r2-cleanup/route.ts` now keeps, for every referenced
  URL, the `keyFromUrl()` key plus every `/`-boundary path suffix, so a URL stored under an old CDN
  host still protects its object (`keyFromUrl()` itself is unchanged). `GET` is a dry run that
  returns the plan (orphans in the prefix, sorted, capped at 500) and its sha256 `digest`. `POST`
  needs that `digest` and returns 409 if the plan changed. It also refuses with 503 when
  `R2_PUBLIC_URL` is unset, and with 409 when there are no references or no bucket object matches
  any reference. Before deleting it writes an `admin_audit_logs` row (`action` `delete`, `details.event`
  `r2_cleanup_planned`, with the keys) and aborts with 500 if that write fails; the outcome is logged
  afterwards as `r2_cleanup_completed`, best-effort. Regression test: `r2-cleanup.pglite.test.ts`.
  Still open: the mapping check passes when at least one object matches, so a partly wrong mapping
  is caught only by the suffix keep-set; the keep-set may keep extra objects (bare file names); the
  audit uses the generic `delete` action because a dedicated enum value needs a migration; callers
  of `POST` must now send the digest.
- **SC5 — CSRF defence is only `SameSite=Lax`; `text/plain` POSTs are accepted (Low, reported).**
  *Fixed 2026-12-02 (recommended option, chosen while the owner was away):* `validateBody` in
  `src/lib/validation/helpers.ts` now returns 415 `Content-Type must be application/json` before
  reading the body unless the media type (parameters ignored, case-insensitive) is exactly
  `application/json`. A cross-site form or `text/plain` request is a "simple" request that needs no
  CORS preflight; a JSON content type forces one, so a sibling origin can no longer post JSON to a
  route that uses `validateBody`. Regression test: `src/lib/validation/__tests__/validate-body-content-type.test.ts`.
  Residuals: `layaways/[id]/complete` reads its optional body with `request.text()` and is not
  covered; POST routes that take no body still rely on `SameSite=Lax` alone; there is no `Origin`
  or `Sec-Fetch-Site` check, because the production domains are not decided yet.
- **SC6 — `send-email` relays any message with no rate limit or audit (Low, reported).**
  *Fixed 2026-12-02:* `src/app/api/sys-control/send-email/route.ts` now calls `withRateLimit` with
  `SEND_EMAIL_LIMIT` (30 requests per hour, `src/lib/admin/rate-limit.ts`; counted per IP at first,
  per admin since SC8) after the session check, so a request without a session gets 401
  and does not use up the admin's quota. After a successful send it writes an `admin_audit_logs` row
  (`action` `create`, `resource` `system_email`, `details.event` `system_email_sent` with `to` and
  `subject`; the message body is never stored). A failed send returns 500, is logged with
  `logError`, and writes no audit row. Regression test: `admin-send-email.pglite.test.ts`.
  Residuals: the audit uses the generic `create` action because a
  dedicated enum value would need a migration; `logAdminAction` swallows its own errors, so a failed
  audit insert does not stop the send.
- **SC7 — admin sessions do not re-check `isActive` or the lock (Low, confirmed).** Both are checked
  only at login (`src/lib/admin/session.ts:249`, `:255`); deactivating an admin revokes nothing.
  *Fixed 2026-12-01:* `validateAdminSession` and `validateAdminSessionWithRefresh` now load the admin
  and reject a session when the admin is missing, deactivated, or locked until a time still in the
  future; the refreshing validator also deletes the session row (the login checks cited above are
  now at `session.ts:281` and `:287`). Regression test:
  `admin-session-status.pglite.test.ts`. Each validation now runs one more `super_admins` query.
- **SC8 — the admin rate limiter runs before authentication and keys on a spoofable header, so an
  attacker can lock an admin out (Low, reported).**
  *Partly fixed 2026-12-01 by SC2:* the key is no longer a header the client chooses, so an attacker
  can no longer fill another IP's bucket by forging `X-Forwarded-For`. The limiter still runs before
  authentication, so anyone behind the same IP as an admin can still use up that IP's attempts.
  *Owner decision 2026-12-02:* "per-account and per-IP limit". Login attempts are counted on the
  email and the IP together, and requests after login on the admin, so another user of the same IP
  cannot lock an admin out.
  *Fixed 2026-12-02:* migration 0129 empties `admin_rate_limits` and renames `ip_address` to
  `bucket_key` (`varchar(255)`). `src/lib/admin/rate-limit.ts` no longer reads request headers:
  `checkRateLimit` and `withRateLimit` take the bucket key from the caller, built by
  `loginRateLimitKey(email, clientIp)` (`login:<sha256 of the trimmed, lower-cased email>:<ip>`, so
  the table never holds the email) or `adminRateLimitKey(superAdminId)` (`admin:<id>`). `auth/login`
  validates the body first and counts attempts on the email and the client IP together
  (`LOGIN_LIMIT`, 5 per 15 minutes). Every other `sys-control` handler that has a limiter now checks
  the admin session first and counts on the admin, so a request without a session gets 401 and
  writes no row, and another user of the same IP no longer uses up an admin's quota. Regression
  tests: `admin-rate-limit-keys.pglite.test.ts`, `admin-login-rate-limit.pglite.test.ts`.
  *Owner decision 2026-12-02 (follow-up):* "slow down instead of lock" and "one message + constant
  time".
  *Fixed 2026-12-02:* `authenticateSuperAdmin` (`src/lib/admin/session.ts`) no longer sets
  `super_admins.locked_until` on wrong passwords; `failed_login_attempts` is still counted, for
  information only. `auth/login` adds a second limit after the email and IP one: `LOGIN_EMAIL_LIMIT`,
  20 attempts per hour per email from any IP (bucket `login-email:<sha256 of the email>`), answered
  with 429. Every refusal (unknown email, locked, deactivated, wrong password) returns
  `Invalid email or password`; the real reason is written to the server log with `console.warn`,
  without the email or the password. bcrypt runs on every path, against a fixed dummy hash when the
  email is unknown. Failed logins never end an admin's open session. Regression tests:
  `admin-rate-limit-keys.pglite.test.ts`, `admin-login-rate-limit.pglite.test.ts`.
  *Fixed 2026-12-06:* a super-admin login from a device that already logged in successfully now
  carries a signed trusted-device cookie (`src/lib/admin/device-cookie.ts`, name
  `pospay_admin_device`, `httpOnly`, `SameSite=strict`, `Secure` in production, path
  `/api/sys-control/auth`, 30 days). The value holds the super admin id, the sha256 of the
  normalised email, the expiry, a nonce and an HMAC-SHA256 signature keyed with
  `NEXTAUTH_SECRET` under the label `admin-device-cookie-v1`, compared with
  `crypto.timingSafeEqual`. When the cookie is valid and its email hash matches the submitted
  email, `auth/login` skips `LOGIN_EMAIL_LIMIT`; `LOGIN_LIMIT` (email and IP) still applies, and an
  invalid, foreign or expired cookie is ignored. The read paths are limited as well: the admin
  `GET` on `sys-control/coupons` and `sys-control/plan` count on the admin with `READ_LIMIT`
  (60 per minute) after the session check, so a request without a session still gets 401 and
  writes no row, and the public `GET /api/plan` and `GET /api/pricing` count on the client IP
  with `PUBLIC_PRICE_READ_RATE_LIMIT` (120 per minute); both answer 429 with
  `Too many requests. Please try again later.`. The `pricing-tiers` routes are deleted by PR #94
  (not merged), so no limiter was added there. Regression tests:
  `admin-login-device-cookie.pglite.test.ts`, `device-cookie.test.ts`,
  `sys-control-read-rate-limit.pglite.test.ts`, `public-price-read-rate-limit.pglite.test.ts`.
  *Fixed 2026-12-06 (follow-up):* the read paths no longer share a quota with the write paths.
  `sys-control/coupons` GET counts on the endpoint key `/api/sys-control/coupons:read` and
  `sys-control/plan` GET counts on `/api/sys-control/plan:read`, so the reads (60 per minute)
  do not use up the write quota (10 per minute). The public price limiter is now one atomic
  statement (`src/lib/auth/public-read-limit.ts`): the counter is read and written in the same
  `INSERT ... ON CONFLICT (key, category) DO UPDATE ... RETURNING attempts`, so parallel requests
  cannot lose a count, and the row is never locked (`locked_until` stays NULL), which removes the
  lock-out the shared limiter set on a NAT address. A database error fails open: the request is
  served and the error is logged with `logError`. `src/lib/auth/rate-limit.ts` is unchanged.
  Regression tests: `sys-control-read-rate-limit.pglite.test.ts`,
  `public-price-read-rate-limit.pglite.test.ts`.
  Residuals: anyone who knows an admin's email can still block new logins for that admin with 429
  for up to one hour (20 requests) from any device without the trusted-device cookie, but cannot
  end an open session; a trusted-device cookie that is copied to another browser keeps skipping the
  per-email limit until it expires (30 days), and it keeps that skip after the admin logs out, since
  the cookie is not cleared on logout; all trusted-device cookies can be revoked at once by rotating
  `NEXTAUTH_SECRET`, which invalidates every signed cookie; a wrong password on an active
  admin runs one more `UPDATE` than an unknown email, a small timing difference; the failure counter
  is a read-then-write and can miss increments under concurrent requests; a `locked_until` set
  before this change is honoured until it expires (at most 30 minutes); successful logins also count
  toward both limits; one IP can try many emails; requests with no client IP share one `unknown`
  bucket per email; public price reads with no resolvable client IP are not counted at all, so they
  are never blocked; every counted public price read writes one row in `rate_limit_attempts`, so
  the table grows with the number of distinct client IPs (follow-up: use an in-memory or Redis
  limiter); the counters
  that existed before migration 0129 are dropped.
- Minor, reported: `payhere-transactions` returns `md5sig` and card fields; invalid query
  parameters give 500; the pricing currency default is `LKR`, which conflicts with the Gulf-only
  currency decision; a percentage coupon has no upper bound.

### Findings: auth, public, cron and payment routes

- **PB1 — anyone can list a person's companies by email (Medium, confirmed).** `lookup-tenant`
  `POST` (`route.ts:101-197`) needs no login or secret, reads `accounts`, `account_tenants` and
  `users` on the raw `db`, and returns `{ slug, name }` for every active company of that email. The
  only throttle is an in-memory per-email counter. The app itself only calls `GET`
  (`src/lib/edge-db.ts:21`), which requires a secret.
  *Fixed 2026-12-01:* the `POST` handler and `lookupTenantSchema` are removed, so `POST` now gets
  405 from Next.js; the internal `GET` is unchanged. Regression test:
  `lookup-tenant-post-removed.test.ts`.
- **PB2 — `payhere/notify` accepts a forged signature when the merchant secret is unset (Medium,
  reported).** The secret defaults to `''` and `notify` does not check that PayHere is configured.
  *Fixed 2026-12-01:* `notify` answers 503 before reading the body when `isPayhereConfigured()` is
  false, and `verifyNotificationHash` returns false when the merchant id or secret is empty.
  Regression tests: `payhere-notify.pglite.test.ts`, `src/lib/payhere/__tests__/hash.test.ts`.
- **PB4 — `account-auth/validate` returns `{ valid: true }` for an invalidated session (Medium/Low,
  confirmed).** The session callback blanks `id` and `accountId` (`account-auth.ts:293-306`);
  `validate` then skips both checks and answers valid. Same class as A2.
  *Fixed 2026-12-01:* `validate` answers 401 when the session has no account id, when the account
  no longer exists, and when it is deactivated; the inactivity check is unchanged. Regression test:
  `account-auth-validate.pglite.test.ts`.
- **PB5 — payment notification gaps (Low/Medium, reported):** unreachable recovery path, no currency
  comparison, chargebacks after success ignored, a 0.01 tolerance that is coarse for 3-decimal
  currencies.
  *Fixed 2026-12-02:* a success notification must match the order amount exactly in the currency's
  minor units (`isExactPaidAmount` in `src/lib/payhere/amount.ts`: 3 decimals for KWD, BHD and OMR,
  2 otherwise), and a missing amount counts as a mismatch. A currency that differs from the order's
  flags the row `failed` with `Currency mismatch` and activates nothing. Rows in `success`,
  `charged_back` or `refunded` are never moved by a later notification (`notInArray` guard on both
  writes), so a replayed old success cannot re-apply a charged-back payment. Owner decision
  2026-12-02: a chargeback after success is recorded and reviewed by hand. The row becomes
  `charged_back` in one guarded update and the route logs an error; subscription, tenant and wallet
  are not changed. A retried success on a `success` row now reaches the pending-company activation
  recovery path. Regression tests: `src/lib/payhere/__tests__/amount.test.ts`,
  `payhere-notify.pglite.test.ts`. Not changed: `payhere/checkout` still creates every order in
  `LKR` with 2 decimals, and `payhere_transactions.amount` has scale 2, so a 3-decimal KWD order
  cannot be stored exactly yet; nothing reverses a charged-back payment automatically, including
  wallet credit that a duplicate payment produced.
- **PB6 — IP rate limits trust the first `X-Forwarded-For` entry and live in process memory (Medium,
  suspected).**
  *Fixed 2026-12-01:* every site that read the leftmost `X-Forwarded-For` entry now calls
  `getClientIp` from `src/lib/http/client-ip.ts`, which reads `TRUSTED_PROXY_HOPS` (default 1; 0
  trusts no forwarded header), picks the entry that many places from the right, accepts only an
  IPv4 or IPv6 value of at most 45 characters, and otherwise falls back to `x-real-ip`. This covers
  the rate-limit keys, the WebSocket server, session metadata and the audit logs, which now record
  the rightmost entry. The in-memory counters in `public/coupons/validate`, `register/check-email`
  and `contact` are replaced by the database limiter in `src/lib/auth/rate-limit.ts` (new categories
  `coupon_validate`, `check_email` and `contact`, same limits as before). Regression tests:
  `src/lib/http/__tests__/client-ip.test.ts`, `check-email-rate-limit.pglite.test.ts`. Not changed:
  the database limiter checks and records in two steps, so a burst of parallel requests can pass the
  limit; it lets requests through when the database fails, which the old counters never did; and a
  limit now blocks for a full window counted from the attempt that reached it.
- **PB7 — `send-otp` sends mail to any address with no IP limit (Low/Medium, reported).**
  *Fixed 2026-12-02:* `src/app/api/register/send-otp/route.ts` now checks and records a DB
  rate-limit attempt per client IP (`SEND_OTP_RATE_LIMIT` in `src/lib/auth/rate-limit.ts`: 10 per
  hour, category `send_otp`) before it validates the body; the 11th request returns 429 and sends
  nothing. The existing limit of 5 OTPs per hour per email is unchanged. Regression test:
  `send-otp-rate-limit.pglite.test.ts`. Residuals: check and record are separate steps, so a
  parallel burst from one IP can overshoot the limit slightly; invalid bodies count toward the limit
  (by design); the limit trusts the client IP from `TRUSTED_PROXY_HOPS`, which must match the real
  proxy chain once hosting (D8) is decided.
- **PB8 — the company transfer token can be replayed for 30 seconds and travels in the URL (Low,
  reported).**
  *Fixed 2026-12-02:* `account-auth/transfer` now signs the token with a random `jti`. The account
  portal (`src/app/account/page.tsx`, `src/app/account/sites/page.tsx`) puts it in the URL fragment
  (`/login#transfer=...`), which browsers do not send to the server. `src/app/c/[slug]/login/page.tsx`
  reads the fragment, removes it from the address bar with `history.replaceState` before calling
  `signIn`, and runs the flow once per page load. The `transfer` provider in `src/lib/auth/index.ts`
  calls `consumeTransferTokenId` (`src/lib/auth/transfer-token.ts`) before any account or tenant
  lookup: it inserts the `jti` into `rate_limit_attempts` (category `transfer_jti`,
  `ON CONFLICT DO NOTHING RETURNING`), and a reused, missing or blank id, or a database error, refuses
  the sign-in. No migration. Regression test: `src/lib/auth/__tests__/transfer-token.pglite.test.ts`.
  Residuals: the `ip` and `userAgent` claims are still not compared; the provider's `authorize` is not
  covered by a test (single use is tested on `consumeTransferTokenId`); the fragment flow was not run
  in a real browser.
- **PB9 — email and phone existence oracles (Low, reported).**
  *Status 2026-12-02:* still open. `register/check-email` answers `{ available }` for any email and
  is now throttled per IP by the database limiter (`check_email`, see PB6), which slows bulk probing
  but does not remove the oracle. Removing or blurring it changes the sign-up form, so it is left
  for an owner decision.
  *Owner decision 2026-12-02:* "keep as is". The risk is accepted; `check-email` stays, throttled
  at 10 requests per IP per minute.
- **PB10 — one `NEXTAUTH_SECRET` signs reset, OTP, transfer and WebSocket tokens with no audience or
  type claim (Low, defence in depth, reported).**
  *Fixed 2026-12-02:* each of the five token kinds now has its own audience
  (`src/lib/auth/token-audience.ts`). The issuers (`account-auth/transfer`, `auth/ws-token`,
  `auth/forgot-password`, `auth/staff-forgot-password`, `register/verify-otp`) set it, and every
  verifier (`transfer` provider, `verifyToken` in `src/lib/websocket/server.ts`,
  `auth/reset-password`, `auth/staff-reset-password`, `register`) requires it and accepts only HS256.
  A token with a wrong or missing audience gets the same answer as an invalid token; in `register`
  that means the account is created with the email unverified. Regression tests: new cases in
  `account-password-routes.pglite.test.ts` and `staff-password-reset-linked.pglite.test.ts`, plus
  `register-verification-aud.pglite.test.ts` and
  `src/lib/websocket/__tests__/verify-token-audience.test.ts`. Residual: reset links, verification
  tokens and WebSocket tokens issued before the deploy stop working (no data is carried over, D7).
- Suspected, not run: the middleware may strip `?token` from `/reset-password`, which would break
  password reset.

### What the second pass means for FORCE RLS

These 93 routes reach `users`, `subscriptions`, `tenant_usage`, `activity_logs`, `account_tenants`
and `account_sessions` on the raw `db` without `app.tenant_id` set, often across several tenants of
one account. They work only while the login role behind `DATABASE_URL` is superuser or has
`BYPASSRLS`. FORCE RLS does not change that, because it binds table owners, not those roles. If the
login role loses superuser or `BYPASSRLS`, these routes would return empty results or fail, so that
role attribute must be checked in each deployment before or together with any wider FORCE RLS
change. Not verified in any deployment.

**WSR-004 reconciliation (2026-12-26).** The paragraph above records the old single-login
arrangement. Production now uses distinct logins (`src/lib/db/pool.ts:4-12,29-65`):
`DATABASE_URL` is the unprivileged tenant login (`pospay_tenant`) behind `getTenantPool()`;
`DATABASE_PRIVILEGED_URL` is the owner/`BYPASSRLS` login behind `getSharedPool()` for raw
`db` (`src/lib/db/index.ts:9-11`), `withoutTenant`, and privileged paths such as sys-control,
account and cron. Missing or identical production URLs are rejected, not silently shared.

`TENANT_LOGIN_CHECK` and `assertUnprivilegedLogin()` reject a tenant login that can reach a
superuser, a `BYPASSRLS` role or a public table owner (`src/lib/db/login-checks.ts:9-15,79-87`).
`verifyDatabaseLogins()` checks the tenant's real transaction setup with `SET LOCAL ROLE`, then
uses `PRIVILEGED_LOGIN_CHECK` to verify that the privileged connection runs as its login, that
it has `rolsuper OR rolbypassrls`, and that the server reports distinct logins
(`src/lib/db/login-checks.ts:20-22,106-156`). It also checks `EXECUTE` on
`public.update_tenant_storage(uuid)`; a missing grant disables the storage recount and logs an
error without stopping the server (`src/lib/db/login-checks.ts:157-168`). `server.ts:389` awaits
verification before listening and fails closed on production login failures. In tenant transactions,
`switchToAppRole()` rejects a superuser or `BYPASSRLS` `DATABASE_APP_ROLE` and calls
`assertUnprivilegedLogin(client)`; successful checks alone are cached for five minutes in production
(`src/lib/db/tenant-context.ts:70-75,89-114`).

Regression coverage is in `src/lib/db/__tests__/login-checks.test.ts`,
`src/lib/db/__tests__/login-checks.pglite.test.ts`, `src/lib/db/__tests__/tenant-login.pglite.test.ts`
and `src/lib/db/__tests__/pool.test.ts`. The actual URLs, roles and grants in each live production
deployment were not verified in this static review; that remains an Ops/G8 check.

## Third pass: `tenant-session-no-db` routes (11 routes)

Static review only, 2026-12-01: no database, no requests sent. Every route file and the helpers it
calls were read for this document, so each finding below is **confirmed** by reading; none was run.
Nothing in this pass was fixed.

### Result in one paragraph

No route in this group reads or writes another tenant's rows. Each one takes the tenant id from the
company session (`authWithCompany()`, or `auth()` plus `requirePermission` for the three AI
generators) and never from the request. The category name means only that the route file does not
import `db`; the routes still reach the raw `db` through helpers (see below). The problems found are
a write into the shared vehicle catalog that bypasses its admin-only guard (TS1), AI routes that skip
the per-tenant AI switch or expose process-wide AI state (TS2, TS3), and two small input-handling
issues (TS4, TS5).

### How these routes reach data

- `company/storage-quota` calls `getStorageQuota` and `import/execute` calls `requireQuota`
  (`src/lib/db/storage-quota.ts`); both read `tenant_usage` and `subscriptions` on the raw `db`,
  filtered by the session tenant id. Both tables have RLS disabled, so these reads do not depend on
  the login role's `BYPASSRLS` attribute.
- The eight routes that call `authWithCompany()` also load the tenant's role overrides and custom
  roles through `src/lib/auth/permission-cache.ts`, which reads `role_permission_overrides` and
  `custom_roles` on the raw `db`, filtered by the session tenant id (lines 29-30). That module and
  `src/lib/auth/index.ts` are listed in `rawDbModules` as unreviewed; this pass did not review them.
  Every company-session route shares this path, not only these 11.
- `import/execute` starts `runImportJob` without awaiting it; the job writes inside
  `withTenantTransaction(tenantId)` (`src/lib/import-export/run-import-job.ts:165`), so RLS applies
  to tenant tables.
- `import/jobs/[jobId]` and `audit/progress` read state kept in process memory: the import job store
  checks `job.userId !== session.user.id` and returns 403 (`import/jobs/[jobId]/route.ts:26`); the
  audit progress map is keyed by the session tenant id (`audit/progress/route.ts:16`). With more than
  one server process, a poll that lands on another process finds no job.

### Per-route verdicts (under `src/app/api/`)

| Route | Identity and gate | Data reached | Verdict |
|---|---|---|---|
| `ai/generate-letterhead` | `auth()`, `manageSettings`, `isAIEnabledForTenant` (line 17) | none (AI call only) | Safe; TS4 |
| `ai/generate-print-template` | `auth()`, `manageSettings`, `isAIEnabledForTenant` | none (AI call only) | TS2 (fixed) |
| `ai/rewrite-bug-report` | `auth()`, `manageSettings`, `isAIEnabledForTenant` | none (AI call only) | TS2, TS5 (fixed) |
| `ai/status` | `authWithCompany()`, `isAIEnabledForTenant` | AI on/off flags only | TS3 (fixed) |
| `audit/progress` | `authWithCompany()`, `viewActivityLogs` | in-memory map keyed by session tenant | Safe |
| `company/storage-quota` | `authWithCompany()` | `tenant_usage`, `subscriptions` (raw `db`, tenant filter, RLS disabled) | Safe |
| `export/template` | `authWithCompany()`, the entity's permission | none; `entityName` must match an entity config | Safe |
| `import/execute` | `authWithCompany()`, the entity's permission, `requireQuota` | tenant tables in `withTenantTransaction`; `vehicle_makes`, `vehicle_models` | **TS1** |
| `import/jobs/[jobId]` | `authWithCompany()`, job owner check | in-memory job store | Safe |
| `import/parse-headers` | `authWithCompany()`, the entity's permission | none (parses the uploaded file) | Safe |
| `role-permissions/effective` | `authWithCompany()` | role, tenant id and custom role id all from the session | Safe |

Checked and not a finding: an import row cannot set `tenant_id`. `buildRowValues` starts from
`{ tenantId }` and adds only keys from `getImportFields`, which drops `exportOnly` fields
(`entity-config.ts:527-529`); no entity config lists `tenantId` as a field, and the insert runs under
`withTenantTransaction`, whose RLS `WITH CHECK` would reject another tenant id.

### Findings

- **TS1 — item import adds rows to the shared vehicle catalog, which only platform admins may change
  (Medium, confirmed by reading; not run).**
  - Before the fix, `run-import-job.ts:192` inserted into `vehicle_makes` and `:207` into
    `vehicle_models` when an item row named a make or model that did not exist yet.
  - Both tables have no `tenant_id` column and no RLS, and `app_user` holds `INSERT` on them
    (`drizzle/0073_rls_app_role.sql:20`), so the insert succeeds inside `withTenantTransaction`.
  - The catalog's own routes refuse writes unless `session.user.isSuperAdmin`
    (`vehicle-makes/route.ts:13`, `vehicle-makes/[id]/route.ts:53`, `:103`). The import path has no
    such check: any user allowed to import items can add make and model names that every tenant then
    sees. It only inserts; it cannot rename or deactivate existing rows.
  - *Fixed 2026-12-01 (owner decision: skip the link and warn).* `runImportJob` no longer inserts
    into `vehicle_makes` or `vehicle_models`. A compatibility entry whose make is unknown, or whose
    model is unknown for a known make, is skipped and recorded in the new `job.warnings` list
    (`{ row, message }`). The item is still imported, and `errors` and `autoCreated` are not changed
    by these cases. `import/jobs/[jobId]` returns up to 50 warnings, `import/preview` says the link
    will be skipped, and `ImportWizard` lists the warnings on the result screen.
    `src/lib/import-export/__tests__/run-import-job-catalog.pglite.test.ts` covers the combined
    `compatibleModels` column and the separate `compatibleMake`/`compatibleModel` columns. Both
    cases fail against the previous `run-import-job.ts` and pass after the fix. The `INSERT` grant
    `app_user` holds on the two tables (`0073`) is unchanged.
- **TS2 — two AI routes skip the per-tenant AI switch (Low, confirmed).**
  - `generate-print-template` and `rewrite-bug-report` call `generateText` after `manageSettings`
    only; `generate-letterhead:17` also checks `isAIEnabledForTenant`. A tenant with AI turned off can
    still use the platform's AI provider keys through these two routes.
  - The request limiter and token counter in `src/lib/ai/gemini.ts` are module-level and shared by
    all tenants in the process (`generateText`, lines 214-220), so these calls count against every
    tenant's limit.
  - *Fixed 2026-12-02 (recommended option, chosen while the owner was away):* both routes now
    answer 403 `AI features are not enabled for this company.` when `isAIEnabledForTenant(session)`
    is false, after the `manageSettings` check, as `generate-letterhead` does. The shared limiter and
    token counter are unchanged.
- **TS3 — `ai/status` returns process-wide AI state to each tenant (Low, confirmed).**
  - `status/route.ts:18-20` returns `getActiveProvider()`, `getTokenUsage()` and `getLastError()`
    when the tenant has AI enabled. All three are module-level values in `gemini.ts`, set by any
    tenant's request.
  - A tenant therefore sees platform-wide token totals and the last provider error from any
    tenant's call. The Gemini path stores the full provider message (`gemini.ts:274`), the DeepSeek
    path its first 120 characters (`:236`). Whether a provider error message can contain prompt
    text was not checked.
  - The same value reached tenants through `ai/chat`: when `generateText` returned `null` and no
    tool ran, the reply included the first 80 characters of `getLastError()`.
  - *Fixed 2026-12-02 (recommended option, chosen while the owner was away):* `ai/status` now
    answers only `enabled`, `serverEnabled` and `tenantEnabled`; its one client, `ChatHub`, reads
    only `enabled`. `ai/chat` still uses `getLastError()` to pick the quota or rate-limit message,
    but its other failure reply is the fixed text `I'm unable to process your request right now.
    Please try again in a moment.` The shared limiter, token counter and `lastError` in `gemini.ts`
    are unchanged; `getActiveProvider` and `getTokenUsage` now have no caller.
  - Regression tests: `src/app/api/__tests__/ai-status-process-state.test.ts` (5 tests).
- **TS4 — the letterhead fallback designs put request fields into HTML unescaped (Low, confirmed by
  reading; rendering not traced end to end).**
  - When the AI call fails, `generate-letterhead/route.ts:85-104` builds header and footer HTML with
    `companyName` and `primaryColor` from the request body inserted as they are.
  - The settings previews pass the HTML through `sanitizeHtml`
    (`src/app/c/[slug]/settings/letter-heads/page.tsx:390`, `:407`;
    `src/components/print/AITemplateDesigner.tsx:242`, `:246`). The print path that renders a saved
    letterhead was not traced. The input comes from a user with `manageSettings` in the same tenant.
  - *Fixed 2026-12-02 (recommended option, chosen while the owner was away):* `primaryColor` in
    `generateLetterheadSchema` and `generatePrintTemplateSchema` must be `#` plus 3 or 6 hex digits
    (400 otherwise), which also covers the print-template fallback CSS. The letterhead fallback
    escapes `companyName` with the new `src/lib/utils/escape-html.ts` in all five places. The
    AI-generated designs (non-fallback) are still returned as the model wrote them; the previews
    sanitize them and the saved-letterhead print path is still not traced.
- **TS5 — `rewrite-bug-report` answers 500 for a malformed `url` (Minor, confirmed).** Line 23 calls
  `new URL(url)`; the schema only limits its length (`src/lib/validation/schemas/ai.ts:51`), so a
  relative or malformed URL throws and the catch returns 500 instead of 400.
  - *Fixed 2026-12-02 (recommended option, chosen while the owner was away):* the schema accepts
    `''` (the client's starting value) or a string that `URL.canParse` accepts, so a relative or
    malformed URL now gets 400.
- Regression tests for TS2, TS4 and TS5: `src/app/api/__tests__/ai-routes-guards.test.ts` (21 tests).

## What this means for FORCE RLS on the remaining tables

Raw-`db` targets in these 27 routes, by class:

| Class | Tables | Effect of FORCE RLS on these routes |
|---|---|---|
| No `tenant_id` column, no RLS | `tenants`, `staff_invites`, `vehicle_makes`, `vehicle_models`, `pricing_tiers` | none |
| RLS disabled | `subscriptions`, `tenant_usage` (via `requireQuota`) | none, but every raw query must filter by tenant id itself (A1 shows the failure) |
| Tenant table, RLS forced | none since G1 was removed (the seed moved to `scripts/seed-system-defaults.ts`) | none |

No other tenant table is read or written through the raw `db` in these routes. `users`, `files`,
`items`, `ai_chat_messages` and the accounting tables are reached only through `withTenant`,
`withTenantTransaction` or `requireAccountingConfig`.

- This pass covered 27 of the 132 routes listed at the time (130 now that `vehicle-types` no longer
  uses the raw `db` and `client-errors` uses the tenant wrappers). The second pass covers the
  routes that run on the raw `db` by design (see "What the second pass means for FORCE RLS").
- The third-pass routes reach the raw `db` through `getStorageQuota` and `requireQuota`, on
  `subscriptions` and `tenant_usage` (RLS disabled), and through the shared session path in
  `permission-cache.ts`, on `role_permission_overrides` and `custom_roles`. The last two reads
  depend on the login role being superuser or `BYPASSRLS`, like the second-pass routes. Their
  tenant-table writes run inside `withTenantTransaction`. FORCE RLS would not stop TS1:
  `vehicle_makes` and `vehicle_models` have no `tenant_id` column, so that fix belongs in the
  import code, or in the grants on those two tables. TS1 was fixed in the import code; the grants
  are unchanged.

## Fourth pass (2026-12-26): 21 unreviewed rawDbModules and 184 post-2026-12-06 API routes

Static source and inventory review only, on base `aaab90f3b35fd2dcbb10cad5f53ebf27cc02b353`.
No database or HTTP requests were used for this pass.

### A. All 21 previously unreviewed rawDbModules (39/39 now reviewed)

| Module | Raw-db line(s) | Tables / Scope Gate | Verdict |
| --- | --- | --- | --- |
| `src/app/(dashboard)/dashboard/page.tsx` | 294 | Reads only tenants.currency by the tenant id from authWithCompany(); operational reads use withTenant(session), with branch and warehouse filters where applicable. | Session-bound metadata |
| `src/app/(dashboard)/layout.tsx` | 22–30 | Legacy redirect after auth(); reads active account_tenants by session account id and joins tenants for the destination slug. | Account-bound redirect |
| `src/app/account/layout.tsx` | 27–30 | Reads only accounts.isSuperAdmin for the accountAuth() session account id to redirect super admins. | Account-bound metadata |
| `src/lib/company/require-company-session.ts` | 32–35 | Reads only accounts.isSuperAdmin for the signed-in account; checks session user, tenant slug and tenant id and loads the company through withTenant. | Account-bound metadata |
| `src/app/c/[slug]/locked/page.tsx` | 32, 45, 58, 62 | Reads tenants by slug and checks active account_tenants membership for the session account and tenant before reading that tenant's subscriptions and tenant_usage; CompanyLayout requires a company session. | Membership-bound billing |
| `src/app/c/[slug]/setup/page.tsx` | 19–25 | Reads only tenants.id and setupCompletedAt by slug; CompanyLayout requires a matching company session and active company user. | Company setup metadata |
| `src/app/sys-control/(protected)/page.tsx` | 102–113, 129–206, 221–234 | Sys-control dashboard reads platform accounts, tenants, billing, settings and usage after requireAdminPage(). | Super-admin only |
| `src/lib/admin/audit.ts` | 31 | Writes admin_audit_logs for sys-control (platform table, no tenant column). | Platform audit |
| `src/lib/admin/rate-limit.ts` | 83–84, 165–166 | Reads and writes admin_rate_limits under a transaction advisory lock; prunes expired platform buckets (no tenant column). | Platform rate limits |
| `src/lib/admin/session.ts` | 44–331 | Manages admin_sessions with SHA-256 token hashes and validates super_admins for sys-control (platform tables, no tenant column). | Platform sessions |
| `src/lib/auth/account-auth.ts` | 79, 109, 257 | Reads and updates global accounts for credentials sign-in and JWT account status and password-change checks; no tenant rows. | Account authentication |
| `src/lib/auth/index.ts` | 91, 137, 267, 278, 286, 306–385, 389, 543 | Company sign-in uses global tenants, accounts and account_tenants; users operations use withTenant(systemTenant) except transfer sign-in, which locks the account and membership, sets tenant/branch context and binds users to both account and tenant. | Scoped authentication |
| `src/lib/auth/permission-cache.ts` | 80–81 | Reads role_permission_overrides and custom_roles by tenant id; cache is keyed per tenant and permissions fail closed without usable data. | Tenant-filtered permission cache |
| `src/lib/auth/rate-limit.ts` | 30, 95, 158, 213, 228 | Reads, updates and prunes global rate_limit_attempts buckets (no tenant column). | Platform rate limits |
| `src/lib/auth/session-manager.ts` | 31, 51, 83, 103, 130, 144, 178 | Manages RLS-exempt account_sessions; the sole revokeSession caller checks the target id against the signed-in account before revoking. | Account sessions; caller-side revoke guard |
| `src/lib/billing/activate-company.ts` | 97–110, 154–247, 253, 270 | Platform provisioning locks the account and pending_companies row, sets tenant/branch context for the new tenant id, initializes that tenant and writes account_notifications. | Platform provisioning |
| `src/lib/billing/delete-tenant.ts` | 221, 228–269, 276–528 | Platform cascade for one tenant; locks billing rows, sets tenant context, checks unsettled payments and foreign file dependencies, and scopes deletes by tenant id or a tenant-filtered parent. | Single-tenant platform teardown |
| `src/lib/billing/settings.ts` | 17–19 | Cached reads of global system_settings keys for volume discounts, contact details and seasonal offers (no tenant column). | Platform settings |
| `src/lib/setup/transaction-safety.ts` | 59–64, 78–94 | Raw transaction helper is used only for slug availability checks in global tenants and pending_companies; no operational tenant rows. | Platform slug lookup |
| `src/lib/utils/activity-log.ts` | 185 (type only) | Global db is used only as a type; logActivity uses withTenant(systemTenant) and the other writers receive the caller's scoped database. | No raw runtime call |
| `src/lib/utils/file-cleanup.ts` | 172–177, 190–203 | DeleteFilesByDocument finds files by tenant and document type/id, deletes by file and tenant id, and delegates object removal to the tenant-scoped reference check. | Tenant-filtered cleanup; caller timing caveat |

- The two reviewed legacy dashboard modules and the company `locked` and `setup` pages depend
  on `DATABASE_PRIVILEGED_URL` in production for their raw reads, even where the table is
  RLS-exempt. The legacy dashboard's operational queries use `withTenant` (line 301).
  `CompanyLayout` calls `requireCompanySession(slug)` (line 65) and checks the active tenant
  user for setup (line 106). Locked skips that latter layout check and verifies its own active
  account membership (lines 45–55); its `subscription` result at line 58 is unused.
- The sys-control dashboard calls `requireAdminPage()` at line 80, before the first raw query
  at line 102. Company activation locks the account and pending company at lines 97–110; line
  253 selects the caller's transaction or opens one. The admin payment caller and gateway webhook
  are at `src/app/api/sys-control/payments/[id]/route.ts:180` and
  `src/lib/payments/gateways/webhook.ts:1084`.
- Defence in depth: `src/lib/auth/session-manager.ts:99` updates by session id; its only caller
  constrains the lookup by both session id and authenticated account id before revoking
  (`src/app/api/account/sessions/[id]/route.ts:30-55`). Applying the account predicate in the
  helper as well would remove the caller-only assumption.
- Defence in depth: `src/app/api/items/[id]/route.ts:796` passes the session-derived `tenantId`
  to fire-and-forget `deleteFilesByDocument`. Both raw row operations include that tenant id;
  object removal checks key ownership and remaining references
  (`src/lib/files/storage-lifecycle.ts:469-489`). The caller starts cleanup inside the item's
  `withTenant` callback (lines 655–803), before its commit is guaranteed, despite the helper's
  post-commit contract. Moving it after a successful commit is a separate consistency follow-up.

### B. Accounting for all 184 API routes added since 2026-12-06

Cutoff: `git log --diff-filter=A --since="2026-12-06T00:00:00Z" -- "src/app/api"`. The count
uses distinct added route files still present on the audited base, not individual HTTP methods.
Classification checks route sources, the allowlist and inventory rules; it is not an end-to-end
authorization test of all 184 handlers.

| Classification | Routes |
| --- | ---: |
| Direct `withTenant` / `withAuthTenant` (including transaction variants) | 127 |
| Allowlisted: 1 account, 2 cron, 3 payment-callback, 4 sys-control | 10 |
| Deposit routes in `DELEGATED_ROUTE_FACTORIES` | 7 |
| Routes covered by the AST checks for `CUSTOMER_DISPLAY_ROUTES` | 5 |
| Other delegating routes: 3 `billCommand`, 29 offline `authenticated`, 3 offline `intake` | 35 |
| **Total** | **184** |

**All 35 other delegating routes.** Paths are relative to `src/app/api/`; the call line is in
that route's `route.ts`.

| Route | Method(s) | Call line(s) | Delegate |
| --- | --- | --- | --- |
| `kitchen-orders/retractions/[id]/acknowledge` | `POST` | 76 | `billCommand` |
| `restaurant-orders/[id]/resume` | `POST` | 33 | `billCommand` |
| `restaurant-orders/[id]/send` | `POST` | 35 | `billCommand`; prepared commands use `direct` (line 30) |
| `pos/offline/actions` | `GET` | 11 | `authenticated` |
| `pos/offline/audit` | `GET` | 5 | `authenticated` |
| `pos/offline/challenges` | `POST` | 17 | `authenticated` |
| `pos/offline/credentials/[credentialId]/verify` | `POST` | 9 | `authenticated` |
| `pos/offline/credentials` | `POST` | 9 | `authenticated` |
| `pos/offline/delivery-drafts/confirm` | `POST` | 10 | `authenticated` |
| `pos/offline/devices/[deviceId]/access` | `GET` | 11 | `authenticated` |
| `pos/offline/devices/[deviceId]/credit/reconcile` | `POST` | 9 | `authenticated` + company-scope preflight |
| `pos/offline/devices/[deviceId]/credit` | `PUT` | 9 | `authenticated` + company-scope preflight |
| `pos/offline/devices/[deviceId]/reset` | `POST` | 16 | `authenticated` |
| `pos/offline/devices/[deviceId]/resolve-gap` | `POST` | 8 | `authenticated` |
| `pos/offline/devices/[deviceId]/revoke` | `POST` | 8 | `authenticated` |
| `pos/offline/devices/[deviceId]/transition` | `POST` | 8 | `authenticated` |
| `pos/offline/devices` | `POST`, `GET` | 8, 16 | `authenticated` |
| `pos/offline/grants` | `POST` | 8 | `authenticated` |
| `pos/offline/ready` | `POST` | 8 | `authenticated` |
| `pos/offline/reauthorize` | `POST` | 16 | `authenticated` |
| `pos/offline/reviews/[reviewId]/approve` | `POST` | 5 | `authenticated` |
| `pos/offline/reviews/[reviewId]/money-disposition` | `POST` | 5 | `authenticated` |
| `pos/offline/reviews/[reviewId]/reconcile-late-sale` | `POST` | 8 | `authenticated` |
| `pos/offline/reviews/[reviewId]/reject` | `POST` | 5 | `authenticated` |
| `pos/offline/reviews/[reviewId]/resolve-preparation` | `POST` | 5 | `authenticated` |
| `pos/offline/reviews/[reviewId]/resolve` | `POST` | 5 | `authenticated` |
| `pos/offline/reviews/[reviewId]` | `GET` | 5 | `authenticated` |
| `pos/offline/reviews/[reviewId]/verify-payment` | `POST` | 6 | `authenticated` |
| `pos/offline/reviews` | `GET` | 5 | `authenticated` |
| `pos/offline/snapshot` | `POST` | 8 | `authenticated` |
| `pos/offline/sync` | `POST` | 19 | `authenticated` |
| `pos/offline/terminal-reports` | `POST` | 6 | `authenticated` |
| `pos/offline/quarantine/challenges` | `POST` | 4 | `intake` (issue) |
| `pos/offline/quarantine` | `POST` | 4 | `intake` (upload) |
| `pos/offline/quarantine/status` | `POST` | 4 | `intake` (ack) |

- `billCommand` opens `withTenant(session)`, rechecks active user and membership, and controls
  branch access for writes and replays (`src/lib/pos/restaurant-bill.ts:245-282`). Prepared sends
  enter `direct()` → `authenticated()` (`src/lib/pos/offline/replay.ts:492-510`).
- `authenticated()` opens `withAuthTenantTransaction` and checks the active user and tenant,
  account binding, session version, origin and active account membership where applicable. It
  passes the scoped client and `requireBranchAccess` to the handler; the credit routes also
  pass a `requireCompanyScreen` preflight. There is no raw `db` or `withoutTenant` in these
  29 route files or in the wrapper (`src/lib/pos/offline/device.ts:34-67`).
- `intake()` checks origin, applies IP and grant limits, verifies the signed `offline-pos`
  grant for the origin, and enters `withTenantTransaction(systemTenant(tenantId, ...))` using
  the verified grant tenant. Inside it checks the tenant slug/origin, device and grant binding,
  and calls the branch guard with just the grant branch (`src/lib/pos/offline/intake.ts:79-109`).

**Deposits, customer displays and allowlisted routes.** Paths below are relative to `src/app/api/`.

| Class | Count | Routes | Scope / inventory gate |
| --- | ---: | --- | --- |
| Deposit exception | 2 | `service-appointments/[id]/deposit/adjust`, `service-appointments/[id]/deposit/approval` | `src/lib/appointments/deposits/exception-http.ts:13-18`: `authWithCompany()` then `withTenant(session)`. |
| Deposit link | 3 | `service-appointments/[id]/deposit/payment-link/[attemptId]/cancel`, `service-appointments/[id]/deposit/payment-link/[attemptId]/send`, `service-appointments/[id]/deposit/payment-link` | `src/lib/appointments/deposits/link-http.ts:14-39`: same tenant boundary for each operation. |
| Deposit refund | 2 | `service-appointments/[id]/deposit/refunds/[refundId]/confirm`, `service-appointments/[id]/deposit/refunds/[refundId]/reconcile` | `src/lib/appointments/deposits/refund-http.ts:13-20`: `authWithCompany()` then `withTenant(session)`. |
| Staff display commands | 3 | `restaurant-customer-displays/[id]/pair`, `restaurant-customer-displays/[id]/reassign`, `restaurant-customer-displays/[id]/revoke` | `authWithCompany()`; `src/lib/restaurant/customer-display/device-command.ts:107` opens `withTenant(session)`. |
| Display credentials | 2 | `customer-display/activate`, `customer-display/snapshot` | Activation delegates through `src/lib/restaurant/customer-display/pairing.ts:607` to `withCustomerDisplayActivation`; snapshot calls `withCustomerDisplay` at line 64. Both require the app role and a single-branch scope, without a staff session (`src/lib/db/tenant-context.ts:290-318,354-370`). |
| Account | 1 | `billing/checkout` | Existing `account` allowlist category. |
| Cron | 2 | `cron/cleanup-idempotency-keys`, `cron/staff-document-expiry` | Existing `cron` allowlist category. |
| Payment callback | 3 | `billing/return`, `billing/webhook/[provider]`, `payments/webhook/[provider]/[connectionId]` | Existing `payment-callback` allowlist category. |
| Sys-control | 4 | `sys-control/gateway-transactions`, `sys-control/payment-connectors/mode`, `sys-control/payment-connectors/primary`, `sys-control/payment-connectors` | Existing `sys-control` allowlist category. |

The mixed `service-appointments/[id]/deposit/refunds/[refundId]/select` route is counted once
under direct wrappers: GET calls `withTenant` (line 19), whereas POST delegates to
`refundMutationRoute` (line 9). The five display routes and their delegated boundaries are
covered by AST checks in `src/__tests__/tenant-isolation-inventory.test.ts`; that test was not
executed in this pass.

### C. Two-tenant PGlite regression suite and status

PR C includes the independent two-tenant regression suite
`src/app/api/__tests__/f8b-tenant-isolation-audit.pglite.test.ts`. It defines four groups:

1. `tenant-isolation-allowlist.json` closure invariants: `>= 39` `rawDbModules`, zero `unreviewed`
   entries, listed files present on disk, and no swept attendance or leave tokens.
2. Audited `rawDbModules` helpers: `permission-cache` and `deleteFilesByDocument` use the raw
   `db` client (`getSharedPool().query`) on the owner session, mirroring production's privileged
   pool and relying on explicit `tenant_id` predicates for isolation, while `logActivityTx`,
   `loadCompanyTenant`, and `loadCompanyMembership` run inside `withTenant` under forced `app_user` RLS.
3. Post-`2026-12-06` delegating routes under forced `app_user` RLS:
   `POST /api/restaurant-orders/[id]/resume`, `GET /api/pos/offline/devices`,
   `GET /api/pos/offline/reviews`, `GET /api/pos/offline/reviews/[reviewId]`,
   `GET /api/service-appointments/[id]/deposit/payment-link`, and
   `POST /api/restaurant-customer-displays/[id]/revoke`. This group also checks table-level RLS
   and grant isolation on `pos_offline_devices` and `restaurant_customer_displays`.
4. `WSR-004` login checks: `assertUnprivilegedLogin`, `PRIVILEGED_LOGIN_CHECK`, and `RESET ROLE`
   under `pospay_tenant`.

Execution of heavy Jest and TypeScript checks is reserved for GitHub CI and
`T3-QA-Test-Runner`; neither ran locally under the A1 RAM guard. No CI or QA pass is claimed.

## Next

1. ~~Fix A2 and A1, each with a regression test (owner decision).~~ Done 2026-12-01, together with
   the route-level part of A3.
2. ~~Decide the A3 policy split together with where the global seed runs (G1), and test both on a
   PGlite database.~~ Done 2026-12-01 (migration 0123, operator seed script). Per-tenant hiding of
   shared defaults is not built. The `settings` table got the same split on 2026-12-01 (A4,
   migration 0124), and `ai_error_logs` got strict isolation (A5, migration 0125).
3. ~~Continue the audit with the remaining categories in the allowlist, starting with the largest.~~
   Second pass done 2026-12-01 for 93 routes (see "Second pass"). AC1, AC3, AC4, AC5, AC6/PB3, AC7,
   PB1, PB2, PB4, SC1 and SC7 are fixed (2026-12-01); later fixes (AC2, AC8, AC9, AC10, AC11, PB5-PB8, PB10, SC2,
   SC3, SC4, SC5, SC6, SC8) are dated on each finding; PB9 stays as is (owner decision 2026-12-02); no other AC, SC or PB finding is open.
4. ~~Audit the 11 `tenant-session-no-db` routes.~~ Third pass done 2026-12-01 (see "Third pass").
   TS1 is fixed (2026-12-01); TS2, TS3, TS4 and TS5 are fixed (2026-12-02).
5. Ops/G8: verify the WSR-004 login split in each live deployment. `DATABASE_URL` must be
   unprivileged; `DATABASE_PRIVILEGED_URL` must be a distinct superuser or `BYPASSRLS` login,
   with `EXECUTE` on `public.update_tenant_storage(uuid)` for the storage recount. Not verified here.
6. ~~Review the 21 rawDbModules and account for the 184 post-cutoff routes.~~ PR C includes the
   fourth-pass static review (completed 2026-12-26) and the independent PGlite regression suite
   file. Execution remains pending verification on GitHub CI and `T3-QA-Test-Runner`.
