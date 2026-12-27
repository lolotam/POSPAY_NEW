# Platform foundation — roadmap stage 1, stations 1.7–1.12
> Scoped source for [ORG](../../modules/companies/README.md). Preserve clauses and exceptions. Dates, old status, draft numbers and suggested commands are local to this record. See [current evidence](../../management/PROJECT-STATUS.json).
Status: spec for owner review, 2026-12-05. No code until D6 finishes.
Sources: roadmap artifact (stage 1), `PRD_GAP_ANALYSIS.md` §1/§8/§9, `MULTITENANT_POS_SPEC.md` §2.1, and a code survey of `main` at 23da92e.
Line references use `S:` for `src/lib/db/schema.ts`.

## 0. What exists today (reuse, do not rebuild)

| Need | Exists | Gap |
|---|---|---|
| Company (tenant) | `tenants` (S:294), `withTenant` / `withTenantTransaction` (`src/lib/db/tenant-context.ts`), RLS `tenant_id = current_setting('app.tenant_id')` on ~185 tables | none |
| Business line ("activity") | `tenants.businessType` enum (retail, restaurant, supermarket, auto_service, dealership) — one per company | no level below the company |
| Branch | `warehouses` (S:833): name, code, address, phone, `isDefault`, `isActive`; `user_warehouses`; `warehouse_stock` | no branch table; a warehouse is a stock place, not a shop |
| Till / register | `pos_profiles` (S:932) with nullable `warehouseId`, `pos_profile_users` | no branch link |
| Shift | `pos_opening_entries` (S:1020, NOT NULL `warehouseId`), `pos_closing_entries`; `day_end_sessions` tenant-wide | no branch link |
| Permissions | 15 roles in `roles.ts`, `ROLE_PERMISSIONS`, `custom_roles`, `role_permission_overrides`, `requirePermission` (~948 call sites), `authWithCompany` (~1010) | tenant-wide only; `module_access` appears UI/sidebar-only |
| Sale totals | F1: server computes totals and rejects mismatch | — |
| Idempotency | only PayHere notify | sales/returns have none; `invoiceNo` is `MAX+1` with no unique index |
| Side effects | `logAndBroadcast` (fire-and-forget), `checkSaleAnomalies`, `triggerNotification` (SMS/email, after tx), `notification_logs`; cron routes under `api/cron/` | lost if the process dies after commit; no queue |
| Sessions | NextAuth credentials, `account_sessions` with revoke, JWT re-check of account and `passwordChangedAt` | no PIN, no device |

## 1. Target hierarchy

```
Platform (super admin)
└─ Account (owner, billing)
   └─ Company = tenant  (RLS boundary, currency, tax, subscription)
      └─ Activity (business line: restaurant, salon, retail …)   NEW
         └─ Branch (a shop/site)                                  NEW
            ├─ Warehouses (stock places; ≥1 per branch)          existing, gains branch_id
            ├─ POS profiles / registers                           existing, gains branch_id
            └─ Devices (registered tills/tablets)                 NEW in 1.12
```

The company stays the only RLS boundary. Activity and branch are *scopes inside a tenant*, enforced in the application layer (1.9) plus a defence-in-depth check described in §4.3. We do not add a second `set_config` key to every policy in this stage (see open choice C3).

## 2. Stations

### 1.7 Activity and branch (≈1400 lines)

**Data model (migration A):**

```sql
CREATE TABLE activities (
  id uuid PK DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL, name_ar text,
  business_type business_type NOT NULL,      -- reuse existing enum; salon added by salon station 4.1 (A2); laundry later with its own stage
  is_default boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  created_at/updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, name)
);
CREATE UNIQUE INDEX activities_one_default ON activities(tenant_id) WHERE is_default;

CREATE TABLE branches (
  id uuid PK, tenant_id uuid NOT NULL, activity_id uuid NOT NULL REFERENCES activities(id),
  name text NOT NULL, name_ar text, code varchar(20) NOT NULL,
  address text, phone text, timezone text,             -- null = tenant timezone
  is_default boolean NOT NULL DEFAULT false, is_active boolean NOT NULL DEFAULT true,
  timestamps, UNIQUE (tenant_id, code)
);
CREATE UNIQUE INDEX branches_one_default ON branches(tenant_id) WHERE is_default;
-- composite FK target so children can prove same-tenant:
ALTER TABLE branches ADD UNIQUE (tenant_id, id);
ALTER TABLE activities ADD UNIQUE (tenant_id, id);
```

Both tables: `ENABLE` + `FORCE ROW LEVEL SECURITY`, standard `tenant_isolation_policy`, grants to the app role, added to the tenant-isolation allowlist test.

`warehouses.branch_id`, `pos_profiles.branch_id` added nullable in this PR (backfilled, NOT NULL in 1.8).

**Backfill (same migration, data-only, idempotent):** for every tenant create one default activity (from `tenants.businessType`, named after it) and one default branch (code `MAIN`, name = tenant name); point every warehouse and POS profile at it. New-company signup creates the same pair in the same transaction.

**`tenants.businessType`** stays as the *default activity type* for now (many call sites read it); removal is a later cleanup.

**Screens:** Settings → Activities (list/create/rename/deactivate) and Settings → Branches (list/create/edit, pick activity, assign warehouses and POS profiles). Owner/`manageTenant` only. Built with ui-sdk components, responsive per the phone/iPad/desktop rule. A company with one activity and one branch sees no new chrome elsewhere (no switcher shown).

**Rules:** cannot deactivate the last active branch/activity or the default; deactivating a branch with an open shift is refused. Branch count is a plan limit hook (value decided with module control, stage after pilot).

**Tests:** PGlite migration test (backfill on a seeded tenant, defaults unique, cross-tenant FK rejected by composite FK), RLS isolation test for both tables, route tests for create/deactivate refusals.

### 1.8 Tie operations to the branch (≈1500 lines)

**Principle:** the branch of an operation is *derived on the server*, never trusted from the client: sale → POS profile → branch; stock movement → warehouse → branch; purchase order → warehouse → branch.

**Migration B** adds `branch_id uuid` (composite FK `(tenant_id, branch_id) → branches(tenant_id, id)`) to:

| Table | Backfill source |
|---|---|
| `warehouses`, `pos_profiles` | default branch (made NOT NULL here) |
| `pos_opening_entries`, `pos_closing_entries` | profile's branch |
| `sales`, `held_sales` | `pos_opening_entry` → profile, else `warehouse`, else default |
| `payments`, `refunds` | parent sale |
| `stock_movements`, `stock_transfers` (from/to) | warehouse |
| `purchase_orders` | warehouse |
| `work_orders`, `restaurant_orders`, `appointments` | warehouse/profile if present, else default |
| `day_end_sessions` | default (becomes per-branch) |

`sale_items`, `warehouse_stock` do not get the column (reached through parent / warehouse). Index `(tenant_id, branch_id, created_at)` on `sales`, `stock_movements`, `payments`. After backfill all are NOT NULL. The backfill runs as batched `UPDATE` in the migration (no production data exists yet — D7), so a single migration is acceptable.

**Code:** one helper `resolveBranch(tx, {posProfileId | warehouseId})` returns the branch or throws; every insert path above calls it. A ratchet test lists insert sites (`db.insert(sales|payments|stockMovements…)`) and fails if a new one omits `branchId`.

**Reports:** sales, stock, shift (X/Z), cash, tax reports gain a branch filter (default: all branches the user may see per 1.9). Day-end becomes per branch. Stock transfers between branches reuse `stock_transfers`.

**UI:** branch switcher in the header only when the company has >1 branch the user can see; the POS is bound to the profile's branch (no switcher on the POS screen).

**Tests:** route tests that a sale/return/stock movement records the profile's branch and ignores a client-sent `branchId`; report filter tests; backfill test.

### 1.9 Scoped permissions (≈1300 lines)

**Model:** a membership gets zero or more *scope grants*; no grant row = company scope (today's behaviour, so nothing changes for existing users).

```sql
CREATE TABLE user_scopes (
  id uuid PK, tenant_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope_type text NOT NULL CHECK (scope_type IN ('activity','branch')),
  activity_id uuid, branch_id uuid,
  CHECK ((scope_type='activity') = (activity_id IS NOT NULL AND branch_id IS NULL)),
  CHECK ((scope_type='branch')   = (branch_id IS NOT NULL AND activity_id IS NULL)),
  composite FKs to activities/branches, UNIQUE NULLS NOT DISTINCT (user_id, activity_id, branch_id)
);
```

Role stays per membership (one role, many places), matching the PRD; a different role per branch is open choice C2.

**Enforcement:**
1. `authWithCompany()` loads `allowedBranchIds: string[] | 'all'` once per request (cached with the permission cache, invalidated on grant change).
2. New `requireBranchAccess(session, branchId)` and a query helper `branchFilter(table, session)` returning a Drizzle `inArray` or `undefined`.
3. Write paths: after `resolveBranch`, call `requireBranchAccess` → 403.
4. Read paths: list/report routes AND `branchFilter`. Done route group by route group with the same ratchet approach as F8b (an allowlist of routes not yet branch-aware, which must shrink to zero; owner/`manageTenant` always `'all'`).
5. `module_access` gains a server-side check in the same helper (PRD §9: enforced on the server too); today it is UI-only.

**Defence in depth:** `withTenant` additionally sets `app.branch_ids` (comma list or `*`), and the new 1.8 columns on the *high-risk* tables (`sales`, `payments`, `refunds`, `pos_opening_entries`, `pos_closing_entries`) get a second RESTRICTIVE policy `branch_id = ANY(...) OR setting = '*'`. Other tables rely on the application check. (Choice C3.)

**Screens:** Staff → user → "Where can this user work": company / pick activities / pick branches.

**Tests:** matrix test (company, activity, branch scope × read/write × in/out of scope); RLS test that a session with `app.branch_ids` = A cannot read branch B sales; ratchet test.

### 1.10 Idempotency — a sale or return sent twice records once (≈1200 lines)

**Client:** POS generates a UUID v4 `idempotencyKey` when a sale/return is *started* (not when "Pay" is pressed), keeps it across retries, sends it as header `Idempotency-Key`. A new key only after success or explicit cancel.

**Server table:**

```sql
CREATE TABLE idempotency_keys (
  tenant_id uuid NOT NULL, key uuid NOT NULL,
  scope text NOT NULL,                 -- 'sale.create','sale.return','payment.create', …
  request_hash text NOT NULL,          -- sha256 of canonical body
  status text NOT NULL CHECK (status IN ('in_progress','done')),
  response_status int, response_body jsonb, resource_id uuid,
  user_id uuid, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, scope, key)
);
-- RLS tenant policy; purge rows older than 7 days via existing cron pattern.
```

**Flow (inside the existing sale transaction):**
1. `INSERT … ON CONFLICT DO NOTHING RETURNING` the key row as `in_progress` *in the same transaction* as the sale.
2. If the row already exists: `done` with same hash → return stored response (HTTP 200, header `Idempotent-Replay: true`); same key different hash → 422; `in_progress` (concurrent twin) → the insert blocks on the PK until the first tx ends, then sees `done` → replay. If the first tx rolled back, the row is gone and the second proceeds normally.
3. On success, update to `done` with response and `resource_id` before commit.

Because the key row and the sale commit or roll back together, there is no orphan state.

**Also in this PR:** unique index `(tenant_id, invoice_no)` on `sales` and switch invoice numbering to `nextDocumentNumber` (the per-tenant locked series already used by 17 document types) to close the `MAX+1` race.

**Scope of coverage:** `POST /api/sales` (sale and return), sale payments, refunds, held-sale completion, gift-card redeem. Missing header → accepted (backward compatible) but logged; a later switch makes it required for POS (choice C4).

**Tests:** same key twice → one sale, identical response; parallel twin (two connections on PGlite/Docker) → one sale; key reuse with different body → 422; rollback → retry succeeds.

### 1.11 Outbox — post-commit messages stored with the operation (≈1100 lines)

```sql
CREATE TABLE outbox_events (
  id uuid PK, tenant_id uuid NOT NULL,
  topic text NOT NULL,                 -- 'notification.sms','notification.email','realtime.broadcast','sale.anomaly_check'
  payload jsonb NOT NULL,
  dedupe_key text,                     -- unique per tenant when set
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','sent','failed','dead')),
  attempts int NOT NULL DEFAULT 0, available_at timestamptz NOT NULL DEFAULT now(),
  locked_until timestamptz, last_error text, created_at, sent_at,
  UNIQUE (tenant_id, dedupe_key)
);
CREATE INDEX outbox_due ON outbox_events (status, available_at) WHERE status IN ('pending','failed');
```

**Write:** `enqueue(tx, topic, payload, dedupeKey?)` inside the business transaction. Call sites moved: `triggerNotification` in work-orders, appointments, restaurant-orders, insurance-estimates; `checkSaleAnomalies`; sale/return `logAndBroadcast` that the POS depends on. The `activity_logs` audit write moves *into* the transaction (it is a DB row, not a message).

**Dispatch:** a worker loop started in `server.ts` (already a long-running custom server with ws) claims batches with `UPDATE … SET status='processing', locked_until=now()+60s WHERE id IN (SELECT … FOR UPDATE SKIP LOCKED LIMIT 50)`, runs handlers *outside* any tenant transaction but with `withTenant(event.tenant_id)` for reads, marks `sent` or `failed` with backoff (1m, 5m, 30m, 2h, 12h), `dead` after 6 attempts. Plus an `/api/cron/outbox` route doing the same so a serverless/cron host works too (choice C5). The worker connects with a role that may read `outbox_events` across tenants (system role path, like the existing cron routes; reviewed in F7 grant list).

**Handlers** are idempotent by `dedupe_key` (e.g. `sms:work_order:<id>:status:<s>`) and write `notification_logs` as today.

**Admin:** super-admin page lists `failed`/`dead` with retry. Retention: `sent` purged after 30 days.

**Tests:** enqueue rolled back with tx → no event; handler failure → backoff; two workers → no double send (SKIP LOCKED); dedupe.

### 1.12 Cashier PIN on a registered device (≈1300 lines)

**Device registration:** a manager (permission `manageDevices`) opens Settings → Devices → "Register this device" on the till. The server creates a `devices` row and returns a random 32-byte device secret once; the browser stores it in an HttpOnly, Secure, SameSite=Strict cookie `pp_device` scoped to the company host (not localStorage). Only a SHA-256 hash is stored.

```sql
CREATE TABLE devices (
  id uuid PK, tenant_id uuid NOT NULL, branch_id uuid NOT NULL,
  pos_profile_id uuid,                 -- optional: pin the device to a register
  name text NOT NULL, secret_hash text NOT NULL UNIQUE,
  registered_by uuid NOT NULL, registered_at, last_seen_at, last_ip,
  revoked_at timestamptz, revoked_by uuid
);
ALTER TABLE users ADD COLUMN pin_hash text, ADD COLUMN pin_set_at timestamptz,
  ADD COLUMN pin_failed_count int NOT NULL DEFAULT 0, ADD COLUMN pin_locked_until timestamptz;
```

**PIN:** 4–6 digits (choice C6), hashed with argon2id/bcrypt like passwords, set by the user after a password login or reset by a manager. Unique per tenant is *not* required (login picks the user from a tile list first).

**PIN login flow:** new NextAuth credentials provider `pin`: input = device cookie + userId + PIN. Checks: device exists, not revoked, same tenant; user active, has POS access, is in scope for the device's branch (1.9), and is assigned to the device's POS profile if set; PIN matches. Session gets `authMethod: 'pin'`, `deviceId`, short max age (e.g. 12 h, ends at shift close), and a reduced permission set: PIN sessions may only use POS/shift routes (an allowlist), never settings, staff, reports beyond X/Z, or account pages — those require password re-auth.

**Brute force:** reuse SC8 pattern — per user+device counter, slow-down then lock after 5 failures for 15 min; uniform error; failures in `activity_logs`.

**Revocation:** Devices list shows last seen; "Revoke" sets `revoked_at`. The JWT callback (already re-checks the account each request) also checks `deviceId` not revoked, so a revoked till is signed out on its next request. Revoking also revokes `account_sessions` rows created from that device.

**Tests:** register → login with PIN; wrong device/revoked device → refused; out-of-scope branch → refused; lockout; PIN session blocked from a settings route; revoke ends an active session.

## 3. Migrations (numbers to be assigned by the PM)

| PR | Migration | Contents |
|---|---|---|
| 1.7 | M-A | `activities`, `branches`, RLS, nullable `branch_id` on warehouses + pos_profiles, backfill defaults |
| 1.8 | M-B | `branch_id` on ~14 operational tables, composite FKs, backfill, NOT NULL, indexes |
| 1.9 | M-C | `user_scopes`, RLS; RESTRICTIVE branch policies on 5 high-risk tables |
| 1.10 | M-D | `idempotency_keys`, RLS; unique `(tenant_id, invoice_no)` on sales (dedupe check first) |
| 1.11 | M-E | `outbox_events`, RLS + worker grant |
| 1.12 | M-F | `devices`, PIN columns on `users`, RLS |

Each migration: journal entry, snapshot, `db:generate` clean, PGlite from-empty test, and the schema guard tests (indexes, nullability) stay green.

## 4. RLS / tenant-isolation impact

1. Every new table carries `tenant_id`, `ENABLE`+`FORCE` RLS and the standard policy; added to the isolation allowlist test, so the ratchet fails if a policy is missing.
2. Cross-tenant references are blocked structurally by composite FKs `(tenant_id, x_id) → parent(tenant_id, id)`, not only by RLS.
3. Branch scope is an application rule with RESTRICTIVE RLS backing on the money tables (1.9). A missing or unloadable branch context denies access (fail closed, see §8 R1); company scope is an explicit stored mode, never inferred from an empty grant list.
4. Outbox worker and idempotency purge run cross-tenant through the reviewed system path (same as cron routes); handlers re-enter `withTenant` per event.
5. Device secret and PIN are hashed; no raw secret in DB or logs.

## 5. PR plan and order

| # | PR | Depends on | Size | Review |
|---|---|---|---|---|
| 1 | 1.10 Idempotency + invoice number fix | — | ~1200 | full (money) |
| 2 | 1.11 Outbox | built in parallel, merged after 1 and rebased on its sale-transaction changes (§8 R15) | ~1100 | full |
| 3 | 1.7 Activity + branch | — (parallel) | ~1400 | full (migration) |
| 4 | 1.8 Branch on operations | 3 | ~1500 | full (money, migration) |
| 5 | 1.9 Scoped permissions | 4 | ~1300 | full (security) |
| 6 | 1.12 PIN + devices | 3, 5 | ~1300 | full (security) |

Why this order: 1.10 and 1.11 fix live correctness risks (double sale, invoice race, lost messages) and touch no hierarchy, so they can ship first and in parallel. 1.7 → 1.8 → 1.9 is a strict chain. 1.12 needs branches and scope checks. One heavy migration at a time; PM assigns numbers in merge order. Each PR follows the pipeline (implementation → tests → sol review + general reviewer → CI).

## 6. Open choices for the owner (option 1 = recommended)

- **C1 Activity level.** (1) Real table `activities` between company and branch, one default auto-created — matches the PRD. (2) Keep activity as a field on the branch only. (3) Skip activity; company → branch.
- **C2 Role per branch.** (1) One role per person, scoped to places — simple. (2) A different role per branch (manager in A, cashier in B).
- **C3 Branch isolation strength.** (1) App checks everywhere + database (RLS) backing on money tables only. (2) App checks only. (3) Database backing on every branch table (more work, more risk of breaking reports).
- **C4 Idempotency key.** (1) Optional at first and logged, required for POS once the POS sends it (next release). (2) Required immediately for all sale/return calls.
- **C5 Outbox runner.** (1) Worker inside the app server plus a cron route as fallback. (2) Cron route only (delay up to the cron interval). (3) External queue service (new dependency).
- **C6 PIN length.** (1) 4–6 digits, user chooses. (2) Exactly 4. (3) Exactly 6.
- **C7 PIN session reach.** (1) POS and shift screens only; anything else asks for the password. (2) Full role permissions after PIN.
- **C8 Order.** (1) Idempotency and outbox first, then activity → branch → scopes → PIN. (2) Activity/branch first, then the rest.

- **C9 Return in another branch.** (1) Allowed if the cashier may work in the original sale's branch too; stock goes back to the returning branch, money to its shift. (2) Returns only in the original branch.

### Decisions (2026-12-05)

| Choice | Decision | By |
|---|---|---|
| C1 | Option 1: `activities` table, default auto-created | owner |
| C2 | Option 1: one role per person, scoped to places | owner |
| C3 | Option 1: app checks + RLS backing on money tables | PM |
| C4 | Option 1: optional and logged first, required for POS next release | PM |
| C5 | Option 1: worker in `server.ts` + cron fallback | PM |
| C6 | **Pending**: owner wants the PIN feature explained first | — |
| C7 | **Pending**: same as C6; 1.12 may change | — |
| C8 | Option 1: idempotency + outbox first, then activity → branch → scopes → PIN | PM |
| C9 | Option 1: return in another branch allowed if the cashier may work in the original branch; stock and money go to the returning branch | owner |

## 7. Not in this stage

Offline POS queue (uses the 1.10 key later), laundry business type (stage 2 enum PR), plan limits on branch count (module control stage), removing `tenants.businessType`, per-branch tax or currency.

## 8. Plan-critique revisions (Codex gpt-6.2-sol, 2026-12-05)

These are binding on the implementation PRs and override the station text where they differ.

- **R1 Fail-closed scope (1.9).** Membership stores `access_mode` (`company` | `scoped`) explicitly; deleting the last grant of a scoped user leaves no access, not company access. `withTenant` and `withTenantTransaction` both set `app.branch_ids` inside the transaction; unset or failed load = deny, never `*`. Scoped memberships are only enabled once read, write, detail, export and child-table paths are covered by the ratchet.
- **R2 Composite keys everywhere (1.7–1.12).** `branches (tenant_id, activity_id) → activities`; `user_scopes (tenant_id, user_id) → users(tenant_id, id)`; `devices (tenant_id, branch_id, pos_profile_id) → pos_profiles(tenant_id, branch_id, id)`; `payments`/`pos_closing_entries` reference their parent by `(tenant_id, branch_id, id)` so a child cannot carry another branch than its parent. Returns store `original_sale_id` and their own branch explicitly.
- **R3 One branch source per sale (1.8).** Inside the write transaction the server checks open shift ↔ user assignment ↔ POS profile ↔ warehouse agree, and refuses a mismatch; a client `warehouseId` that disagrees is rejected. Profile → branch/warehouse reassignment is refused while a shift is open. Cross-branch return policy = choice C9; both origin and destination scope are checked.
- **R4 Idempotent replay is bound to its owner (1.10).** Key row stores membership, operation, route resource ids and branch; the hash covers path params plus canonical body. Before replaying, current branch access is re-checked.
- **R5 Outbox leases (1.11).** Each claim writes a `claim_token` and `locked_until`; expired `processing` rows are reclaimed; status updates require the matching token; long handlers renew the lease. Providers get a stable per-send idempotency key where supported; an unknown outcome is marked `unknown` for manual review, not blindly retried. Delivery is at-least-once; the spec does not promise exactly-once to external providers. Test: worker killed after provider accepted.
- **R6 PIN session as a real server session (1.12).** PIN login creates an `account_sessions`-style row bound to company membership, device and shift (works when `users.account_id` is null), with absolute expiry. Every request checks session, device and membership; a failed DB check denies (unlike today's keep-session behaviour). The POS allowlist is enforced at the route entry, not in the UI.
- **R7 Realtime follows scope (1.9, 1.12).** `/api/auth/ws-token` carries branch scope and session id; WS and SSE broadcasts are filtered by branch; open connections are dropped on grant change, device revoke and shift close.
- **R8 Document numbering (1.10).** `INV`/`RTN` already use advisory locks, but `nextDocumentNumber` reads `MAX` of rows visible under RLS, which breaks once branch RLS hides rows. Replace with a `document_counters (tenant_id, series)` row incremented under the shared lock, seeded from the highest numeric suffix; dedupe check before the unique index; parallel numbering test across branches.
- **R9 Worker database path (1.11).** The cross-tenant claim/update/purge uses a dedicated limited role for `outbox_events` and `idempotency_keys` only; handlers receive an explicit tenant-bound `TenantDb` for every read (customer, template). `triggerNotification` is refactored to take that handle instead of the shared `db`.
- **R10 PIN brute force (1.12).** Counters live in a `pin_attempts (tenant_id, user_id, device_id)` table updated atomically, plus cumulative per-user and per-device limits. PIN set/reset is a separate route; PIN values are never logged. Concurrent-attempt test.
- **R11 Reservation order (1.10).** After auth, permission and input validation, reserve the key *before* mutable checks such as stock; read the existing row with a separate statement after a conflict; replay the stored `response_status`. The client persists the key (sessionStorage) before the first send so a reload keeps it; retry window ≤ the 7-day purge.
- **R12 Notifications per transition (1.11).** One outbox job per transition × template × channel × recipient, keyed by a transition id (not status name); each send records an explicit result; only the failed channel retries.
- **R13 Full writer map (1.8, 1.10).** Before 1.8 starts, list every writer of the tables in 1.8 (POS, restaurant, workshop, layaway, sales orders, vehicle sales, transfers) with its branch source; add `pos_opening_entry_id` to `held_sales`; consuming a hold and creating the sale happen in one transaction.
- **R14 Rollout order for branch columns (1.7–1.8).** Add each `branch_id` once (1.7 for warehouses/profiles, 1.8 for the rest), ship all writers including company activation (`activate-company.ts`) and seed paths first, then a resumable backfill that reports leftovers and conflicts, then `NOT NULL` in a following migration. The branch is stored at operation time, so later moves of a warehouse or profile do not rewrite history. Upgrade test from seeded data under the real migration and app roles.
- **R15 Merge order of 1.10 and 1.11.** Both change the sale transaction boundary (`db.transaction` inside `withTenant` is a savepoint; side effects run before the outer commit today). 1.10 lands first and moves workshop update, audit row and side-effect calls inside the owning transaction; 1.11 rebases and replaces those calls with `enqueue`; a replay skips both execution and enqueue. Test outer-transaction rollback.
