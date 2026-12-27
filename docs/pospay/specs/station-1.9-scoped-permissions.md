# Station 1.9 — Scoped permissions
> Scoped source for [ACL](../../modules/permissions/README.md). Preserve clauses and exceptions. Dates, old status, draft numbers and suggested commands are local to this record. See [current evidence](../../management/PROJECT-STATUS.json).
## 1. Delivery contract

A staff member can be limited to some activities or branches of the company. A scoped user sees and changes only
operations of branches inside the scope; everything outside answers as if it did not exist (404 on detail, absent from
lists, reports and exports, 403 on a write that names it). Company-wide users (today's behaviour) see no change.
Scoped access is **fail closed**: an unknown, unloadable or empty scope gives no branch access, never company access.

Binding inputs: `platform-foundation.md` §1.9, §4.3, §6 decisions C2(1), C3(1), C9(1) and §8 R1, R2, R4, R7;
station 1.8 (`station-1.8-branch-operations.md`, every operation carries `branch_id`; K9 blocks cross-branch returns
"until 1.9"). Company RLS (`app.tenant_id`) stays the only tenant boundary and is unchanged.

Code facts this spec relies on (code map, 2026-12-07, main `4186e1d`):
- A person in a company is a `users` row (`tenant_id`, `role`, `custom_role_id`); `account_tenants` repeats role for
  billing/membership. Sessions use `users.role` (credentials) or `account_tenants.role` (transfer). Scope hangs on
  `users` (R2: `user_scopes (tenant_id, user_id) → users(tenant_id, id)`).
- `authWithCompany()` (`src/lib/auth/index.ts`) returns the JWT session; the permission cache is per tenant, in process.
- `withTenant` / `withTenantTransaction` take only `tenantId`; `set_config(..., true)` is transaction-local.
- Every RLS policy today is PERMISSIVE (`tenant_isolation_policy`); there is no RESTRICTIVE policy in the repository.
- Branch filters exist on 9 report routes (`resolveBranchFilter`), not on lists, details, exports, dashboards, search,
  AI tools, notifications or the other 10 reports. `module_access` is enforced in the UI only.
- WebSocket/SSE audience is the tenant; tokens and broadcasts carry no branch.

## 2. Data model (migration, number assigned by the PM at PR time)

```sql
ALTER TABLE users ADD COLUMN access_mode text NOT NULL DEFAULT 'company'
  CHECK (access_mode IN ('company','scoped'));
ALTER TABLE users ADD CONSTRAINT users_tenant_id_id_key UNIQUE (tenant_id, id);   -- target of R2 keys

CREATE TABLE user_scopes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  activity_id uuid, branch_id uuid,
  created_by uuid, created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((activity_id IS NULL) <> (branch_id IS NULL)),          -- exactly one target
  FOREIGN KEY (tenant_id, user_id)     REFERENCES users(tenant_id, id)      ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, activity_id) REFERENCES activities(tenant_id, id),
  FOREIGN KEY (tenant_id, branch_id)   REFERENCES branches(tenant_id, id),
  UNIQUE NULLS NOT DISTINCT (tenant_id, user_id, activity_id, branch_id)
);
```

- RLS ENABLE + FORCE, standard `tenant_isolation_policy`, grants to `app_user`; add to `rls-coverage` expectations.
- `access_mode` is explicit (R1). `company` ignores grant rows. `scoped` with no grant rows = no branch access.
- An activity grant covers every branch of that activity, present and future, active or inactive (history stays
  readable). A branch grant covers that branch. Effective set = union.
- Existing users stay `company`. The owner role (and any user holding `manageTenant`) is always company scope: the
  API refuses to scope them, and the loader treats them as company even if a row says otherwise.
- Deleting an activity/branch is already refused when referenced (NO ACTION); deactivation keeps grants.

### RESTRICTIVE backing on the money tables (C3 option 1)

On `sales`, `payments`, `refunds`, `pos_opening_entries`, `pos_closing_entries` add, next to the existing permissive
policy:

```sql
CREATE POLICY branch_scope_policy ON <t> AS RESTRICTIVE FOR ALL TO PUBLIC
  USING (pospay_branch_allowed(branch_id)) WITH CHECK (pospay_branch_allowed(branch_id));
```

`pospay_branch_allowed(b uuid)` is a STABLE SQL function: `current_setting('app.branch_ids', true)` = `'*'` → true;
NULL or `''` → false; otherwise `b = ANY(string_to_array(setting, ',')::uuid[])`. Malformed text raises (fails the
statement), never allows. The privileged path (`withoutTenant`, RESET ROLE, owner login) bypasses RLS as today.

## 3. Scope plumbing

1. **Type** `BranchScope = { mode: 'company' } | { mode: 'scoped'; branchIds: string[] }` in `src/lib/branches/scope.ts`.
2. **Loader** `loadBranchScope(tx, tenantId, userId)`: reads `users.access_mode`, role/manageTenant and grants inside
   the caller's tenant transaction (one query with a join to branches for activity grants). Per request, no process
   cache: grant changes apply on the next request; no invalidation path to forget. Any error → throw (the route
   answers 500/403), never company.
3. **Session** `authWithCompany()` is unchanged (JWT carries no scope). A new `getRequestScope(session)` memoizes the
   loaded scope on the session object for the rest of the request.
4. **Tenant transaction.** `withTenant` / `withTenantTransaction` accept either a `tenantId` string (today) or a
   `CompanySession`. With a session they load the scope inside the same transaction and
   `set_config('app.branch_ids', '*' | csv, true)` before `SET LOCAL ROLE`. With a bare `tenantId` they set
   `app.branch_ids` to `''` (no money-table rows), unless the caller passes `{ system: true }` (cron, webhooks,
   activation, invites, setup, sys-control paths that legitimately touch money tables) which sets `'*'`.
   `withAuthTenant*` pass the session. A codemod changes `withTenant(session.user.tenantId,` →
   `withTenant(session,` across routes (mechanical, grep-verified).
5. **Ratchet `src/__tests__/branch-scope-ratchet.test.ts`.** Static: every file under `src/app/api` and `src/lib` that
   calls `withTenant*` and (directly or through a local import of `src/lib/**`) references one of the 5 money-table
   schema symbols must pass a session or `{ system: true }`, or be in an allowlist that shrinks to zero within this
   station. A second allowlist lists route files that read branch-stamped tables without a branch filter (§5); it
   must be empty before scoped mode can be switched on (§6).

## 4. Writes

- `requireBranchAccess(scope, branchId)` → throws `BranchScopeError` → 403 `{ error, reason: 'BRANCH_OUT_OF_SCOPE' }`
  (404 when the target row is read by id and is out of scope, so existence does not leak).
- Call it on the **branch the write lands in**, after `resolveBranch` and for parent-copy writers on the locked parent
  stamp: every writer in `src/__tests__/branch-writers-ratchet.test.ts` (55 insert sites) plus updates, cancels,
  voids, closes and status changes of branch-stamped rows. The writers ratchet gains a column "scope-checked" and
  fails on a writer without the call.
- Stock transfers: create/ship require the from-branch; receive requires the to-branch; cancel requires either end.
- Resource admin (warehouses, POS profiles, profile users, branch assignments): scoped users may edit only resources
  of their branches; creating/moving resources between branches and activity/branch administration stay
  `manageTenant` (company scope).
- Idempotent replay (R4): before replaying a stored response, re-check `requireBranchAccess` on the key's
  `branch_id`.

### Cross-branch returns (C9 option 1, replaces 1.8 K9)

A return may be posted in another branch when the actor's scope contains the **original sale's branch** and the
returning branch, and the 1.8 proof holds: an active `pos_profile_users` row for the actor on an active register in
the origin branch. Stock goes into the returning warehouse, money to the returning shift, `original_branch_id` keeps
the origin. Remove `RETURN_OTHER_BRANCH`; missing scope → 403 `BRANCH_OUT_OF_SCOPE`, missing register proof → 403
`RETURN_ORIGIN_NOT_ASSIGNED`, both before any stock or money change.

## 5. Reads

`branchFilter(scope, column)` returns `undefined` for company scope and `inArray(column, ids)` for scoped (an empty
list returns a predicate that matches nothing). A user-chosen report branch (1.8 switcher) must be inside the scope,
otherwise 403.

| Read path | Rule for a scoped user |
| --- | --- |
| Lists and details of sales, payments, refunds, held sales, shifts, closings, stock movements, transfers (either end), purchase orders, purchases, work orders, restaurant orders, appointments | filter by stamp; detail out of scope → 404 |
| Warehouses, POS profiles, warehouse stock, item stock per warehouse | only warehouses/profiles of scoped branches |
| Child reads through a parent (sale items, payments of a sale, closing payments) | allowed only after the parent passed the check |
| Customer/supplier/vehicle detail tabs that list operations | operations filtered by stamp; the master record stays tenant-wide |
| 9 reports with branch filter | filter forced to the scope (all = union) |
| 10 reports without a branch dimension, accounting (GL, AR/AP, reconciliation, dunning), AI insights/chat tools | 403 for scoped users in 1.9 (fail closed); company users unchanged |
| Export (`/api/export`) | filter every branch-stamped dataset; datasets without a stamp → 403 for scoped users |
| Dashboard stats, workspace metrics, global search | filter branch-stamped parts; scoped users get no tenant totals |

Tenant-wide master data (items, customers, suppliers, price lists, settings readable today) stays visible.

## 6. Turning scoped mode on

- Staff → user → "Where can this user work": Company / chosen activities / chosen branches (ui-sdk checkbox list,
  Arabic and English, responsive per DESIGN_SYSTEM). API `GET/PUT /api/users/[id]/scope`, permission `manageUsers`,
  and the **actor must be company scope**; target cannot be the owner or a `manageTenant` holder; the change and the
  grant rows are written in one transaction with an activity log entry.
- The server refuses `access_mode = 'scoped'` (409 `SCOPED_MODE_UNAVAILABLE`) while either ratchet allowlist (§3.5)
  is non-empty, so a half-covered build can never hold a scoped user (R1).

## 7. Realtime (R7)

`ws-token` carries the scope (`'*'` or branch ids) and expires in 15 min instead of 1 h; `BroadcastMessage` gains an
optional `branchId` that `logAndBroadcast` callers on branch-stamped entities pass; `broadcastToTenant` /
`sendSSEToTenant` drop a message with a `branchId` outside a scoped client's set. A grant change sends a
`scope-changed` event to that user's account channel and closes their sockets; the client re-fetches a token.

## 8. Not in this station

Different role per branch (C2 option 2); branch scope on tenant-wide master data; device/PIN (1.12); RLS backing on
tables other than the five money tables (C3); `module_access` server enforcement (see decision D2).

## 9. Tests and acceptance

- PGlite matrix: company / activity / branch scope × list, detail, write, report, export × in / out of scope.
- RLS: under `app_user`, `app.branch_ids` = A cannot read or write branch B rows of the five tables; `''` and unset
  read nothing; `'*'` reads all; malformed value fails.
- Fail closed: scoped user with zero grants sees nothing; deleting the last grant does not widen access; loader error
  denies.
- Cross-branch return: allowed with both scopes and origin register proof; each missing piece → 403 before writes;
  replay re-checks scope.
- Realtime: a scoped client receives no out-of-scope broadcast; grant change closes the socket.
- Ratchets: writers scope-checked; scope-ratchet allowlists empty; `SCOPED_MODE_UNAVAILABLE` while non-empty.
- Gates: tsc, eslint, validate:migrations, full jest.

## 10. Delivery plan

Heavy pipeline (security + migration). Proposed two PRs (decision D1):
- **1.9a** migration, scope type/loader, `withTenant(session)` codemod and `app.branch_ids`, RESTRICTIVE policies,
  write checks on all writers, cross-branch returns, reads of the five money tables + shifts, staff scope screen and
  API (scoped mode still refused by the allowlist gate).
- **1.9b** remaining reads (§5 rows 1–8 outside money tables), exports, dashboards, search, reports 403, realtime (§7);
  allowlists reach zero; scoped mode becomes available.

## 11. Revisions after plan critique (MiniMax M4, 2026-12-07)

These bind the implementation and override §1–§10 where they differ.

- **K1 No bare tenant id (B1, B2, M1, M2).** `withTenant` / `withTenantTransaction` lose the string overload. The
  first argument is a required context: a `CompanySession` (scope loaded in the transaction) or
  `systemTenant(tenantId, reason)` from `src/lib/db/system-tenant.ts` (sets `app.branch_ids = '*'`). Every call site
  fails `tsc` until converted, so none is forgotten silently (codemod by the implementer, ~900 sites). A local ESLint
  rule forbids importing `systemTenant` under `src/app/**` except an explicit allowlist in the rule (audit runner,
  sale-route post-commit audits, notifications, cron-style routes); `src/lib/audit/*`, `src/lib/ai/anomaly-detector.ts`
  and the notification renderer use it. Post-write re-reads (e.g. `pos-closing-entries/[id]` re-read) pass the
  session. A test seeds sales and proves a full audit run returns non-zero results.
- **K2 Manual tenant setters (M2).** Every `set_config('app.tenant_id'` outside `tenant-context.ts` (15 sites in
  8 files) must also set `app.branch_ids` explicitly; a ratchet counts both.
- **K3 Policy target and form (M3, M5).** Policies are `TO app_user` (as 0142). Form:
  `USING (pospay_branch_scope_all() OR branch_id = ANY (pospay_branch_scope_ids()))`, two STABLE functions reading
  the setting once (`'*'` → all; NULL/`''` → none). The value is validated in TypeScript before `set_config`. Add
  `(tenant_id, branch_id, created_at)` indexes on `refunds`, `pos_opening_entries`, `pos_closing_entries`. A PGlite
  catalog test lists the five RESTRICTIVE policies and their roles; the RLS matrix runs with
  `DATABASE_APP_ROLE=app_user`. Confirm `UNIQUE NULLS NOT DISTINCT` on PGlite in the migration test.
- **K4 Error codes on the five tables (M4).** Rows out of scope are invisible there, so the resolver answers with its
  existing codes (`OPENING_ENTRY_NOT_FOUND` etc.) and detail routes 404. 403 `BRANCH_OUT_OF_SCOPE` applies to tables
  without RLS backing and to user-chosen branch parameters (report filter, scope API, transfer endpoints).
- **K5 Document numbers (B3).** Any number series that reads `MAX` from one of the five tables (`posClosingEntry`
  today; check opening entries too) moves to a `document_counters` series in the same migration, seeded from the
  highest existing suffix, with a parallel-numbering test across branches.
- **K6 Updates and deletes (B4).** Every UPDATE/DELETE of a branch-stamped row reads the row's `branch_id` in the
  same transaction and calls `requireBranchAccess` (non-RLS tables) or checks the affected-row count → 404 (five
  tables). A second manifest in the writers ratchet lists the update/delete sites (73 + 22 today) per file and
  requires `requireBranchAccess(` or `assertRowInScope(` in each listed file. Count fix: 60 insert sites, 34 files.
- **K7 Returns read the origin with elevated scope (B5).** In the return transaction, the original sale lock and the
  sum of its earlier returns run inside `withScopeElevated(client, fn)` (sets `app.branch_ids='*'`, restores the
  scope afterwards; the only elevation helper, ratcheted to the return path). Then `requireBranchAccess` on the origin
  and returning branches and the register proof, before any write. Refund caps therefore count returns of every
  branch. Remove `RETURN_OTHER_BRANCH` from `errors.ts`, `hierarchy-shared.tsx`, `sales/route.ts` and replace the 1.8
  test.
- **K8 Replay (R4).** `reserveOrReplay` takes the scope; a stored key with `branch_id` → `requireBranchAccess`; a key
  without `branch_id` is not replayed for a scoped user (409 `IDEMPOTENCY_SCOPE_UNKNOWN`).
- **K9 Reads that bypass RLS (B6).** The dashboard server page and any server component reading money tables through
  the privileged `db` move to the scoped handle. AI insights/chat and workspace metrics: 403 for scoped users at the
  route entry, before any cache (the AI insights cache is keyed by tenant only). The notification renderer stays a
  system path. 81 route files read stamped tables unfiltered today; all are in the read allowlist until covered.
- **K10 Gate (M6).** `src/lib/branches/scope-coverage.ts` exports the system-path allowlist, the unfiltered-read
  allowlist and `SCOPED_MODE_AVAILABLE`. The ratchet fails when the flag is true with a non-empty list, and when both
  lists are empty and the flag is still false. The scope API returns 409 `SCOPED_MODE_UNAVAILABLE` from the flag.
  **Deviation (fix round 1, item 12):** the flag is bound to `UNFILTERED_READ_ALLOWLIST` only. `SYSTEM_PATH_ALLOWLIST`
  is permanent (K1 gives those paths `app.branch_ids = '*'` because they have no person, so they can never be closed);
  counting it would keep the gate shut forever.
- **K11 Realtime (M7).** Broadcasts of branch-stamped entity types without a `branchId` are dropped for scoped
  clients; WS and SSE alike. Add `disconnectUser(userId)` to the socket server and call it on grant change. Token
  lifetime stays 1 h.
- **K12 Who is always company scope (M8).** Only `users.role = 'owner'`, read in the transaction (not
  `session.isOwner`, not `manageTenant`); independent of a custom role on the owner.
- **K13 Notes.** `user_warehouses` stays as is (not a scope), its GET gets the warehouse branch filter. The
  `users (tenant_id, id)` unique key is created in this migration. `delete-tenant.ts` does not delete refunds and
  shift rows (pre-existing, logged as a follow-up, not in 1.9). §1 wording: `module_access` is read on the server
  but not enforced.
- **K14 Delivery (D1).** 1.9a = migration, K1–K8, K10 gate module (flag false), K12, write checks, the five tables,
  scope screen/API. 1.9b = read sweep (81 files, reports, export, dashboards, search), K9, K11; flips the flag.

## Decisions (owner, 2026-12-07)

| Choice | Decision |
| --- | --- |
| D1 Delivery | Option 1: two PRs. 1.9a = plumbing, migration, writes, the five money tables, scope screen with scoped mode switched off; 1.9b = read sweep, exports, dashboards, realtime, then scoped mode switched on. |
| D2 `module_access` server check | Option 1: moves to the module-control stage. |
| D3 Who changes a scope | Option 1: company-wide users with `manageUsers` (owner, manager, system manager); the owner can never be scoped. |
| D4 Screens without a branch dimension | Option 1: 403 for scoped users in 1.9; opened per report later. |
