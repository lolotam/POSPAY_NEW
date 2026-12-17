# Implementation Plan: Salon 4.10 — Staff appointments and booking

**Branch** `feat/salon-4-10` | **Date** 2026-12-17 | **Spec** [spec.md](spec.md)

**Input** `specs/015-salon-appointments-booking/spec.md` · **Migration** provisional `drizzle/0177_service_appointments.sql`. PM assigns the final slot at rebase.

## Summary

Conditional design using the [Q1–Q10 recommendations](spec.md#open-questions-for-the-owner). One new authoritative reservation row per visit carries both the named employee and the protected interval. The old vehicle workflow has no staff assignment. No trigger copies legacy rows and no API can book staff through that path. A green preview offers no reservation. Only a committed write confirms a slot.

## Technical Context

| Area | Choice |
|---|---|
| Platform | TypeScript, Next.js 16 App Router, React 19, next-intl and ui-sdk. Read installed Next guides and ui-sdk skill, llms.txt, core and rendering guides before code. |
| Dependencies | Existing Drizzle, Zod, tenant transactions, fresh permission reader, idempotency and audit. PG18 with `btree_gist`. No new application package. |
| Storage | [Data model](data-model.md), one contiguous journalled migration. Current predecessor `0176_salon_leave_overtime`. |
| Verification | Jest, Testing Library, PGlite 0.5.16 replay, local disposable PG18 for races only, bilingual browser matrix. |
| Query shape | One branch day per request, stable pages of at most 50, batched related rows. GiST for overlap, B-tree for agenda and HR reads. No tenant-wide client download. |

## Constitution Check

Design review against [1.1.1](../../.specify/memory/constitution.md). Check again after owner answers and before delivery.

| Principle | Before research | Proposed design / exit evidence |
|---|---|---|
| I | New tenant and branch data | Explicit filters, scoped references, forced RLS, real app role and two-tenant tests. |
| II | No booking money | Q9 draft only. Existing server recalculates prices and commissions. |
| III | Database proof required | PGlite by default, independent session races, failing controls, four gates. |
| IV | Startup applies all pending entries together | PM slot, preflight, no manual patch, generation and ACL comparison. |
| V | New screen and POS touchpoint | Arabic/English, ui-sdk and eight viewport/direction runs. |
| VI | Ops facts supplied | No production execution. Release authority and any data repair remain separate. |
| VII | Clarifications outstanding | **HOLD**. This requested draft is for review. Record dated decisions before final plan, regenerate affected tasks and repeat analysis. |

## Architecture

1. **Access** — [Access contract](contracts/access.md). A shared predicate receives the active tenant and actual branch activity. Do not reuse the auto-service predicate or assume attendance enablement proves services exist. Resolve fresh caller and performer independently. Register navigation, branch coverage and inventory evidence.
2. **Availability** — [Calendar contract](contracts/calendar.md). Use the 4.8 wall clock technique with tenant zone, derive elapsed bounds, compare published instants and read 4.9 coverage. Authorise the requested branch before inspecting conflicts. An internal tenant-wide collision check returns only availability outside scope.
3. **Storage** — [Booking contract](contracts/bookings.md). Snapshot each ordered service's duration and post-service minutes. Sum duration and buffers separately. A single `[starts_at,blocked_until)` covers both. Use `WHERE (status NOT IN ('cancelled','no_show'))` on EXCLUDE. No branch, location or day partition of the invariant. Catch only SQLSTATE `23P01` for the named constraint, including nested driver causes, after full rollback. Do not retry as an upsert.
4. **Serialisation** — READ COMMITTED, one tenant transaction. Unlocked admission and hint reads only. First `lockAttendancePeriods` shared in its own statement. Lock distinct actor, old and new staff `users` rows by tenant and ascending ID `FOR NO KEY UPDATE`. Then lock existing appointment rows in ascending ID order. No absent-row lock for create. Re-read identity, permissions, branch, current version, affected users and calendar after waits in fresh statements. Abort stale hints, never lock a newly discovered user late. Reserve authenticated receipt after user locks and target verification, before effects. Follow [lock details](data-model.md#atomic-transition-order). HR writers keep their existing subordinate order and read appointments without locking after the common user barrier. Payroll takes its existing exclusive barrier. Never take it from booking.
5. **UI** — [Screen contract](contracts/screen.md). New day agenda and editor. Preserve both existing URL families. [POS handoff](contracts/pos.md) is conditional on Q9. No automatic transition or money operation.

## Preflight and rollout

**PM check 1.** Production auto-migrates on startup as database owner in one transaction. An exclusion scans existing data immediately and cannot be `NOT VALID`. Failure can prevent startup. The supplied PG18 snapshot reports zero appointments, no staff column, no other booking table, trusted `btree_gist` 1.8 available but not installed. No backfill is required. Record fresh aggregate evidence before releasing the image. Ops uses an authorised read-only role with full visibility. An RLS-filtered zero is inconclusive.

### Before deployment

Run these read-only statements against the actual target via ops. Do not reference a future column or table unconditionally.

```sql
SELECT count(*) AS legacy_rows,
       count(*) FILTER (WHERE status NOT IN ('cancelled','no_show')) AS legacy_blocking_states
FROM public.appointments;

SELECT to_regclass('public.service_appointments') AS candidate_table,
       EXISTS (SELECT FROM information_schema.columns
               WHERE table_schema='public' AND table_name='appointments'
                 AND column_name IN ('staff_user_id','staff_id','user_id')) AS legacy_staff_drift;

SELECT name, version, installed, trusted
FROM pg_available_extension_versions WHERE name='btree_gist';
```

Verify the full schema against the expected predecessor and PM journal. Legacy appointments cannot be meaningfully compared by employee. Never infer one from customer, vehicle, service type or branch. If legacy count changes, reconfirm the rows are staffless auto history before proceeding. Preserve them unchanged. Absent candidate table plus verified predecessor means an empty candidate set. Unexpected staff storage, table presence, missing extension capability or schema drift stops release for PM reconciliation. Do not silently adopt a partially migrated table.

### Candidate validation

For an existing compatible candidate relation in a reviewed upgrade rehearsal, run the following **read-only** check before rollout. For the normal new-table path repeat the same checks inside the migration after table creation and before adding the constraint. For any future approved import use its exact staged projection under this relation alias, after canonical conversion and before insertion. Never run the second statement if the first finds malformed rows.

```sql
SELECT count(*) AS invalid_rows
FROM public.service_appointments
WHERE tenant_id IS NULL OR staff_user_id IS NULL OR status IS NULL
   OR starts_at IS NULL OR blocked_until IS NULL
   OR NOT isfinite(starts_at) OR NOT isfinite(blocked_until)
   OR duration_minutes IS NULL OR duration_minutes <= 0
   OR buffer_minutes IS NULL OR buffer_minutes < 0
   OR blocked_until <= starts_at
   OR blocked_until - starts_at <>
      (duration_minutes::bigint + buffer_minutes) * interval '1 minute';

WITH blocking AS (
  SELECT tenant_id, staff_user_id, id,
         tstzrange(starts_at, blocked_until, '[)') AS occupied
  FROM public.service_appointments
  WHERE status NOT IN ('cancelled','no_show')
)
SELECT count(*) AS overlapping_pairs
FROM blocking a JOIN blocking b
  ON a.tenant_id = b.tenant_id AND a.staff_user_id = b.staff_user_id
 AND a.id < b.id AND a.occupied && b.occupied;
```

Check model constraints, zone round trips, line totals and unique non-null IDs separately for any staged input. A nonzero result, error or incomplete evidence means **hold the release before startup**. Ask the owner to choose retention or explicit correction at that time, rehearse on synthetic fixtures and recheck. No deletes, status edits, assumed assignment, history exemption, moving time predicate or disabled constraint. Q10 recommends full history. A fixed cutoff would leave earlier overlaps and complicate visits spanning it.

### Startup and failure

1. Recheck latest main, SQL, snapshot chain, monotonic journal `when` and PM slot. Generate model objects once, then add reviewed SQL-only features to that same migration. Every CHECK and enum belongs in `src/lib/db/schema.ts`. Repeat `npm run db:generate` and require no changes. No independent BEGIN/COMMIT, concurrent index build or applied-file changes.
2. Flag ops for `CREATE EXTENSION IF NOT EXISTS btree_gist` by the startup database owner. Runtime `app_user` cannot install it. No role elevation or existing/global grants. Create new storage with no application exposure during validation. The newly created relation is private to the transaction. If an approved future design validates an existing table, lock it against writes **before** repeating the checks and through ADD CONSTRAINT, with reviewed downtime. That variant requires Q1 approval.
3. Raise a sanitised exception on invalid or conflicting rows before ADD CONSTRAINT. Install immediate partial GiST exclusion, policies and least privileges in the same transaction. No catch-and-continue. The database constraint remains the final arbiter even if preflight is stale.
4. On unexpected failure stop rollout, verify rollback of the entire pending batch and journal, retain the previous compatible release under ops control and escalate. Never retry with a weaker predicate or edit production data. After authorised release verify extension, validated constraint definition, forced policies, ACLs, migration logs, container, health and login read-only.

## Verification strategy

**PM check 2.** [Package evidence](research.md#4-extension-support) confirms module distribution. Register `btree_gist` in the shared PGlite constructor even for a fixture stopped before 0177. Require actual extension creation, UUID GiST equality and range exclusion execution in CI. Keep independent races in [quickstart](quickstart.md#concurrency-protocol). **Not verified in CI** — no runtime result in this documentation pass. If module loading fails, report the exact missing proof and resolve the harness under constitution III. Never substitute mocked SQL or skip migration replay.

**PM check 3.** Q3 proposes per-item storage, zero default and summed trailing cleanup. Verify both operands include the snapshot and that cancellation and no-show release immediately on commit. A completed appointment remains protected.

## Project Structure

| Work | Main locations |
|---|---|
| Booking domain | `src/lib/appointments/booking/`, `src/lib/validation/schemas/service-appointments.ts` |
| Integration | `src/lib/attendance/roster.ts`, `src/lib/leave/decisions.ts`, `src/app/api/users/[id]/scope/route.ts` |
| Routes and clients | `src/app/api/service-appointments/`, `src/app/c/[slug]/service-appointments/`, `src/app/(dashboard)/service-appointments/`, `src/components/appointments/` |
| Delivery | `src/lib/db/schema.ts`, `drizzle/`, `src/lib/db/test-support/replay-migrations.ts`, `src/lib/branches/scope-coverage.ts`, `messages/{ar,en}/` |

## Delivery sequence

Clarify, confirm slot, prove replay and A1, implement calendar guards and booking together, then lifecycle, optional handoff and full regressions. Do not expose booking before reverse HR checks are ready. See [tasks](tasks.md).

## Complexity Tracking

| Cost | Reason | Simpler option rejected |
|---|---|---|
| Dedicated booking storage | Staff identity, service items and lifecycle must be authoritative in one path. | Nullable columns plus legacy edit paths permit unassigned staff bookings and change existing-table DDL. |
| GiST and shared user locks | GiST proves A1 even outside the service. Locks coordinate different HR tables. | Preview-only checks race. Exclusion alone cannot see leave. |
| Conditional plan before clarification | Owner requested review documents and open questions together. | No implementation approval inferred. Constitution VII remains open. |
