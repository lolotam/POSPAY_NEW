# Data Model: Salon 4.10 — Staff appointments and booking

**Status** — Q1–Q4, Q6, Q8 and Q10a follow the dated PM decisions. The open cards require no additional booking columns. Names below describe proposed storage. [Migration sequence](plan.md#preflight-and-rollout) uses provisional 0177. No existing table receives a constraint, column or grant.

## Storage conventions and enforcement

All four new tables carry `tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE`. UUID identities, `timestamptz` instants and integer minutes. Unless explicitly optional, fields are NOT NULL. Every tenant-owned reference includes tenant ID. Target existing unique pairs for users, branches, items and customers (including `offline_customer_owner`). Never cascade employee, customer or item deletion into history. Apply the dependency rules below and translate referenced-delete failures. Derive current activity from the branch. No global account FK.

Declare all columns, defaults, unique keys, ordinary indexes, composite FKs, CHECKs and enum use in `src/lib/db/schema.ts`. Reuse `appointmentStatusEnum`. Use text plus a declared CHECK for event types. No SQL-only CHECK or enum. Include native exclusion and RLS/ACL clauses in the generated migration, document unsupported Drizzle constructs beside the model and verify their exact catalogue definitions separately. Require a clean second generation.

Enable and **force** RLS on all four. `tenant_isolation_policy` for all operations to `app_user` has both USING and WITH CHECK equal to `tenant_id = current_setting('app.tenant_id', true)::uuid`. Revoke default privileges on new tables from PUBLIC and app_user before granting only the matrix below. Never grant on existing or global tables for locks or references. No runtime DELETE, TRUNCATE, TRIGGER, REFERENCES or table-wide UPDATE. Compare pre/post table and column privileges. Explicit tenant and branch predicates remain mandatory.

| New table | app_user | Column UPDATE only |
|---|---|---|
| `service_booking_buffers` | SELECT, INSERT | `buffer_minutes, version, updated_by, updated_at` |
| `service_appointments` | SELECT, INSERT | `branch_id, staff_user_id, scheduled_date, scheduled_time, time_zone, offset_minutes, starts_at, blocked_until, status, version, updated_at` |
| `service_appointment_lines` | SELECT, INSERT | none |
| `service_appointment_events` | SELECT, INSERT | none |

## Service defaults and lines

- `service_booking_buffers` — primary key `(tenant_id,item_id)`, item and `updated_by` user FKs, `updated_at`, `version > 0` and `buffer_minutes BETWEEN 0 AND 1440`. Missing row means zero and revision 0. Compare expected revision on insert/update. A unique race is a stale edit. Keep zero rows for revision continuity.
- `service_appointment_lines` — primary key `(tenant_id,appointment_id,position)`, appointment and item FKs. `position > 0`, `service_name` snapshot, `duration_minutes > 0`, `buffer_minutes BETWEEN 0 AND 1440`. Positions are contiguous starting at one. Repeated items have separate positions. Snapshot at create. No replacing lines through move. The transaction checks a nonempty set, ordered positions and exact sums before success. Validate sums using wider integers before storage. Never read current defaults to recompute historical occupancy.

## Reservation

`service_appointments` has UUID `id` primary key and unique `(tenant_id,id)`. Require `branch_id`, `staff_user_id`, `customer_id` and `created_by` composite FKs. `version > 0` begins at 1. Store `created_at` and `updated_at`. Use `status appointment_status` default `scheduled`. No vehicle, work order, price or optional staff path.

| Field | Invariant |
|---|---|
| `scheduled_date, scheduled_time` | Gregorian date and minute-precision time without zone. CHECK finite date, clock before 24:00 and zero seconds. |
| `time_zone, offset_minutes` | Nonblank tenant IANA snapshot and signed local-minus-UTC minutes `BETWEEN -720 AND 840` as in `0174_salon_attendance_controls.sql:49`. Validate actual zone and chosen offset by round trip on create/move. |
| `starts_at` | Finite instant. CHECK UTC wall value equals `scheduled_date + scheduled_time - offset_minutes * interval '1 minute'`. |
| `duration_minutes, buffer_minutes` | CHECK positive duration and nonnegative aggregate buffer. No aggregate 1440 cap on multi-line buffers. Each line has its own bound. |
| `blocked_until` | CHECK finite and strictly after start, with `blocked_until - starts_at = (duration_minutes::bigint + buffer_minutes) * interval '1 minute'`. Customer finish is start plus duration. |

In `schema.ts` guard each calculation inside its own CHECK. For the wall equality use `CASE WHEN isfinite(scheduled_date) AND isfinite(starts_at) THEN (starts_at AT TIME ZONE 'UTC') = scheduled_date + scheduled_time - offset_minutes * interval '1 minute' ELSE false END`. For length use `CASE WHEN isfinite(starts_at) AND isfinite(blocked_until) THEN blocked_until - starts_at = (duration_minutes::bigint + buffer_minutes) * interval '1 minute' ELSE false END`. Separate CHECK order or boolean short-circuiting cannot guard arithmetic. Nonfinite inputs must produce `23514`, never `22008`.

The server derives the instants from tenant wall input and line snapshots. Validate the local timestamp against the stored zone on write. The database length check prevents a caller from shrinking the indexed range while retaining the recorded minutes. The database conflict invariant uses the authoritative reservation columns. Cross-row catalogue selection, line sums and legal transitions belong to the locked writer. Do not claim a CHECK can consult child rows.

**Required database constraint** — definition for review, not a loose migration.

```sql
CONSTRAINT service_appointments_staff_excl
EXCLUDE USING gist (
  tenant_id WITH =,
  staff_user_id WITH =,
  tstzrange(starts_at, blocked_until, '[)') WITH &&
)
WHERE (status NOT IN ('cancelled', 'no_show'))
```

Immediate, non-deferrable. `btree_gist` supplies UUID equality. The range uses native GiST overlap. No branch, service or calendar-day column in the exclusion. Add agenda index `(tenant_id,branch_id,starts_at,id)` and staff index `(tenant_id,staff_user_id,starts_at,id)`. Use the same partial predicate when checking blocking ranges.

**Exclusion index parity** — PostgreSQL creates the supporting GiST index for `service_appointments_staff_excl`. Never declare or generate a second index for it. In `src/lib/db/__tests__/schema-indexes.pglite.test.ts`, add `AND NOT ix.indisexclusion` only to the ordinary Drizzle index comparison. In the same suite compare the complete set of public `pg_constraint.contype = 'x'` rows and public `pg_index.indisexclusion` indexes to an explicit inventory, linked one-to-one by table and `conindid = indexrelid`. Expect exactly the constraint above and its valid supporting GiST index on `public.service_appointments`. Verify validated, immediate, non-deferrable enforcement, ordered equality/equality/overlap operators, exact half-open expression and partial predicate. Fail on missing, extra, orphaned or changed definitions. Keep all ordinary index and unique parity assertions.

## Evidence and lifecycle

`service_appointment_events` uses primary key `(tenant_id,appointment_id,version)`. Require appointment, actor (`actor_id`), recorded branch (`branch_id`) and staff (`staff_user_id`) composite FKs. Store resulting `status`, `starts_at`, `blocked_until`, `recorded_at`, `version > 0` and `kind` in `created, moved, confirmed, arrived, completed, cancelled`. CHECK kind/status pairs (created scheduled, moved scheduled or confirmed, remaining names match status). CHECK increasing finite interval. Only cancellation has `reason`, explicitly non-null, trimmed using the 011 whitespace set, 1–500 Unicode code points. Otherwise require null. Increment the appointment version exactly once per change. Only adjacent visible versions reconstruct a move. Enforce event/row agreement in the transaction. Filter history by recorded branch as well as current target scope.

For an eligible performer Q10a permits scheduled to confirmed while `clock_timestamp() < blocked_until` even after start, confirmed to arrived, arrived to completed. Only before the original start may scheduled and confirmed visits move without changing state or become cancelled with a reason. A transfer does not waive this cutoff. No public restore, no-show action or hard delete. Database tests can seed `no_show` without a public transition. Completion never truncates cleanup. Buffer changes use existing tenant audit. Store minimal operation receipts with no customer details or free text.

## Atomic transition order

1. Within the tenant transaction admit actor, check visible target and discover old staff without a row lock. Acquire exclusive transaction advisory locks keyed by tenant and affected staff ID in ascending staff ID order before any booking row locks. Acquire one key per distinct staff member.
2. Lock distinct local actor and old/new users in ascending UUID order `FOR NO KEY UPDATE`. Check cardinality. Lock any target reservations by ascending ID, tenant filtered. Re-read in a new statement. A changed subject outside the set requires rollback and a fresh request. No late user locks.
3. Reauthorise the current target. Resolve [replay](contracts/bookings.md#retries) before enforcing new-intent checks. Require both source and destination on moves. For a new intent verify version and transition. For new booking mutations lock distinct tenant `branches` rows (recorded and requested as applicable) in ascending ID order `FOR SHARE`, then their distinct tenant `activities` in ascending ID order `FOR SHARE`. Require full cardinality. Re-read both active flags, activity mapping, current zone, scope and eligibility in fresh statements after waits. Reject stale previews on a changed destination zone. Lock the tenant performer profile in `employee_profiles` by user `FOR SHARE` for create, destination assignment, confirm, arrive and complete. Check current active employment after waiting. Refuse new confirm, arrive or complete if the performer is ineligible. Before start, a move or cancellation may resolve a scheduled/confirmed visit without an eligible source performer. On create lock the tenant customer `FOR SHARE` and recheck visibility and non-archival after waiting.
4. Take `FOR SHARE` on the same tenant's `items` rows in ascending item ID order and require all requested IDs. Buffer writers lock the actor first, then take `FOR NO KEY UPDATE` on the item even when the default is absent. Read current kind, activity, duration, labels and buffer revisions in a fresh statement after waits. Reject retired or changed inputs. Hold all locks through commit. Moves reuse frozen lines.
5. Recheck authority, database clock, Q7 policy and, for create/move, preview, current shift and leave. Persist reservation, lines on create, one event, audit and receipt atomically. Require exactly one target row for versioned edits. Roll back on every refusal, exclusion or dependent failure. Map a named exclusion only outside the failed transaction.
6. HR changes read bookings after user locks without taking reservation locks. Booking never takes allowance, request or occurrence write locks. The [calendar contract](contracts/calendar.md) defines reverse checks and the outstanding payroll-close coordination.

### Branch deactivation

In `PATCH /api/branches/[id]` keep company authority and `lockHierarchy` first. For deactivation lock the tenant branch by ID `FOR UPDATE` before checking dependencies and hold until commit. Re-read it after waiting. In `assertCanDeactivateBranch` preserve the default, last active and open-shift checks. In a **separate subsequent statement** check for any `service_appointments` row with matching tenant and branch, `status NOT IN ('cancelled','no_show') AND blocked_until > clock_timestamp()`. Return hierarchy conflict 409 `BRANCH_HAS_LIVE_BOOKINGS` without booking details before any change. This includes future visits, unresolved assignments and outstanding completed cleanup. Never lock appointments or users from this path. A committed move out, cancellation or expiry clears this dependency when no live row remains. Keep the active-child guard on activity deactivation.

## Existing delete handlers

Preserve tenant, scope and existing dependencies. Read dependencies by tenant and authorised parent without disclosing hidden branch counts or names.

- In `DELETE /api/items/[id]` after company authorisation take `SELECT id FROM items WHERE tenant_id = $1 AND id = $2 FOR UPDATE` in the tenant transaction before any dependency reads. Return 404 if absent. Hold through commit. In fresh statements after waiting check both `service_booking_buffers` (including zero) and `service_appointment_lines` (all statuses). Return 400 with `dependencies` and `suggestion: 'deactivate'`. Preserve the revision row and files.
- In `DELETE /api/customers/[id]` preserve device-before-customer lock order. After the customer lock count tenant `service_appointments` references in a fresh statement before both archive and hard delete. Return 400 `CUSTOMER_HAS_DEPENDENCIES` for active and historical rows, even with offline credit history. Aggregate with existing vehicle appointment dependencies under `kind: 'appointment'` and an integer `count` from company-authorised rows. Preserve `issue.params.dependencies` under `X-PosPay-Error-Contract: 1` using `DEPENDENCY_KINDS` in `src/lib/errors/catalogue.ts`.
- Only as a fallback on either route map a racing `23503` from these named new references to a sanitised dependency conflict (409) after rollback. Preserve unrelated error handling. No success broadcasts on failure.

## Retention and permanent deletion

Register branch-stamped reservations and events, indirect lines, company defaults and handler dispositions in `src/lib/branches/scope-coverage.ts`. For both `src/app/api/account/companies/route.ts` and `src/lib/billing/delete-tenant.ts` delete tenant events and lines before reservations, then defaults before referenced items/users/customers/branches. Include scoped audit and idempotency cleanup. Follow `src/lib/leave/cleanup.ts` for tenant-parameterised SQL and missing pre-migration tables. Use only the two verified company deletion transactions. See [cleanup classification](contracts/access.md#enforcement-inventories). Test complete and absent schema, rollback and surviving tenant. No production deletion is authorised.

## Canonical field names

Use the SQL table name as entity and the SQL column name as field in [tasks](tasks.md). The storage conventions, entity rules and CHECKs above apply to all listed fields.

| Entity | Fields |
|---|---|
| `service_booking_buffers` | `tenant_id`, `item_id`, `updated_by`, `updated_at`, `version`, `buffer_minutes` |
| `service_appointment_lines` | `tenant_id`, `appointment_id`, `item_id`, `position`, `service_name`, `duration_minutes`, `buffer_minutes` |
| `service_appointments` | `tenant_id`, `id`, `branch_id`, `staff_user_id`, `customer_id`, `created_by`, `version`, `created_at`, `updated_at`, `status`, `scheduled_date`, `scheduled_time`, `time_zone`, `offset_minutes`, `starts_at`, `duration_minutes`, `buffer_minutes`, `blocked_until` |
| `service_appointment_events` | `tenant_id`, `appointment_id`, `version`, `actor_id`, `branch_id`, `staff_user_id`, `status`, `starts_at`, `blocked_until`, `recorded_at`, `kind`, `reason` |
