# Data Model: Salon 4.10 — Staff appointments and booking

**Status** — Conditional Q1–Q10 design. Names below describe proposed storage. [Migration sequence](plan.md#preflight-and-rollout) uses provisional 0177. No existing table receives a constraint, column or grant.

## Storage conventions and enforcement

All four new tables carry `tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE`. UUID identities, `timestamptz` instants and integer minutes. Unless explicitly optional, fields are NOT NULL. Every tenant-owned reference includes tenant ID. Target existing unique pairs for users, branches, items and customers (including `offline_customer_owner`). Never cascade employee, customer or item deletion into history. Use retirement/archive and translate referenced-delete failures. Derive current activity from the branch. No global account FK.

Declare all columns, defaults, unique keys, indexes, composite FKs, CHECKs and enum use in `src/lib/db/schema.ts`. Reuse `appointmentStatusEnum`. Use text plus a declared CHECK for event types. No SQL-only CHECK or enum. Include native exclusion and RLS/ACL clauses in the generated migration, document unsupported Drizzle constructs beside the model and verify their exact catalogue definitions separately. Require a clean second generation.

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
| `time_zone, offset_minutes` | Nonblank tenant IANA snapshot and signed local-minus-UTC minutes in [-840,840]. Validate actual zone and chosen offset by round trip on create/move. |
| `starts_at` | Finite instant. CHECK UTC wall value equals `scheduled_date + scheduled_time - offset_minutes * interval '1 minute'`. |
| `duration_minutes, buffer_minutes` | CHECK positive duration and nonnegative aggregate buffer. No aggregate 1440 cap on multi-line buffers. Each line has its own bound. |
| `blocked_until` | CHECK finite and strictly after start, with `blocked_until - starts_at = (duration_minutes::bigint + buffer_minutes) * interval '1 minute'`. Customer finish is start plus duration. |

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

## Evidence and lifecycle

`service_appointment_events` uses primary key `(tenant_id,appointment_id,version)`. Require appointment, actor, recorded branch and staff composite FKs. Store resulting `status`, `starts_at`, `blocked_until`, `recorded_at`, `version > 0` and `kind` in `created, moved, confirmed, arrived, completed, cancelled`. CHECK kind/status pairs (created scheduled, moved scheduled or confirmed, remaining names match status). CHECK increasing finite interval. Only cancellation has `reason`, explicitly non-null, trimmed using the 011 whitespace set, 1–500 Unicode code points. Otherwise require null. Adjacent versions reconstruct a move without duplicating prior data. Enforce event/row agreement in the transaction. Filter history by recorded branch as well as current target scope.

Q10 permits scheduled to confirmed, confirmed to arrived, arrived to completed. Scheduled and confirmed can move without changing state or become cancelled before start. No public restore, no-show action or hard delete. Database tests can seed `no_show` without a public transition. Completion never truncates cleanup. Buffer changes use existing tenant audit. Store minimal operation receipts with no customer details or free text.

## Atomic transition order

1. Within the tenant transaction admit actor, check visible target and discover old staff without a row lock. Use the shared period barrier in a separate statement before all booking row locks.
2. Lock distinct local actor and old/new users in ascending UUID order `FOR NO KEY UPDATE`. Check cardinality. Lock any target reservations by ascending ID, tenant filtered. Re-read in a new statement. A changed subject outside the set requires rollback and a fresh request. No late user locks.
3. Reauthorise including both recorded and requested branches. For a valid retained receipt verify its original scope and access to the current object before returning minimal original success. On a new intent enforce version, transition and clock. Acquire sorted per-tenant/item transaction advisory locks shared by buffer writers and new bookings (exclusive for edits, shared for bookings), including missing defaults. Buffer writers lock the actor first and never take reservation locks. Read item and buffer snapshots after waits. Use one consistent catalogue read as the price-free scheduling snapshot.
4. Revalidate preview, current shift and leave. Persist reservation, lines on create, one event, audit and receipt atomically. Require exactly one target row for versioned edits. Roll back on every refusal, exclusion or dependent failure. Map a named exclusion only outside the failed transaction.
5. HR changes read bookings after user locks without taking reservation locks. Booking never takes allowance, request or occurrence write locks. The [calendar contract](contracts/calendar.md) defines the common barrier and reverse checks.

## Retention and permanent deletion

Register branch-stamped reservations and events, indirect lines, company defaults and handler dispositions in `src/lib/branches/scope-coverage.ts`. For both `src/app/api/account/companies/route.ts` and `src/lib/billing/delete-tenant.ts` delete tenant events and lines before reservations, then defaults before referenced items/users/customers/branches. Include scoped audit and idempotency cleanup. Follow `src/lib/leave/cleanup.ts` for missing pre-migration tables. Test complete and absent schema, rollback and surviving tenant. No production deletion is authorised.
