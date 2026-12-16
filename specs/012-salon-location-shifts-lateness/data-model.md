# Data Model: Station 4.8 — Attendance Location, Shifts and Lateness

**Migration** `drizzle/0174_salon_attendance_controls.sql`. Append index 174 with tag `0174_salon_attendance_controls` and a strictly later `when` immediately after `0173_offline_pos_credit_decisions` in `drizzle/meta/_journal.json`. Generate `drizzle/meta/0174_snapshot.json` with `prevId` pointing to the ID in `drizzle/meta/0173_snapshot.json`. Never fabricate a predecessor, skip a slot or edit 0170.

## Storage conventions and enforcement

Use `src/lib/db/schema.ts` as the source of truth. Keep attendance controls in slot 0174. All CHECKs and enum sets below belong in both the schema and that migration with identical names and predicates. Use Drizzle `check(...)` on text discriminators. No untracked SQL enum or second migration. Verify catalog definitions, not only generated types. Refresh the snapshot, journal and require `npm run db:generate` to report no changes.

Unless stated otherwise, new 4.8 rows have generated UUID `id` primary key, `UNIQUE (tenant_id,id)` and non-null fields. Every table has `tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE`. All IDs are UUIDs. Prefix every unique key, index and reference below with `tenant_id` even when omitted for readability. User, subject, recorder and updater reference `users(tenant_id,id)`, branch references `branches(tenant_id,id)`. Tenant-qualified dependent FKs use NO ACTION. Actor and subject identity is always a local user. Look up profile separately by tenant/user. Use `timestamptz` for instants, `date` for local dates, `time` for wall clocks, `integer` for counts and positive monotonic versions. Update mutable rows by tenant, ID and expected version, increment once and require exactly one affected row.

Enable **and force** RLS on each new table. Use `tenant_isolation_policy` for all operations to `app_user` with both USING and WITH CHECK equal to `tenant_id = current_setting('app.tenant_id', true)::uuid`. Every query also predicates tenant explicitly. Missing context returns no data or errors. Revoke PUBLIC access, ordinary DELETE, TRUNCATE, TRIGGER and REFERENCES. Grant SELECT/INSERT and only the UPDATE columns listed for mutable state. No broad grant on platform tables. No exemption or privileged connection for feature operations.

In `src/lib/branches/scope-coverage.ts` register branch-bearing exports under `BRANCH_STAMPED_TABLES` and `NON_RLS_BRANCH_TABLES` with scoped services as evidence. Register indirect children and `HANDLER_DISPOSITIONS` with actual enforcement markers. F filters reads, B checks branch mutations, C requires company scope. Retain the empty unfiltered read list and existing tenant isolation and privileged DB inventories.

Use the existing tenant and branch identities for all business types. In the service, require `isAttendanceEnabledFor({ tenantId })` for company operations and `isAttendanceEnabledFor({ tenantId, activityId })` for each target branch using its active same-tenant parent. Recheck on commit and replay. Store no business-type discriminator or duplicate enablement flag. Keep company-wide open-record, chronology and overlap checks across hidden branches without disclosing them.

For required reasons check trimmed nonempty text of 1–500 Unicode code points, using the 011 ECMAScript trim set. Optional text is null or satisfies the same check. Require explicit IS NOT NULL in conditional checks. Never rely on SQL UNKNOWN to reject half-populated variants. Validate cross-row, mutable authority, zone, chronology and aggregate rules in a locked service transaction, never a CHECK that reads other rows.

## Shipped 4.7 tables

`drizzle/0170_salon_qr_attendance.sql` and `src/lib/db/schema.ts` define the following baseline. Retain its keys, grants, RLS and existing rows.

| SQL / Drizzle | Existing columns |
|---|---|
| `attendance_records` / `attendanceRecords` | `id`, `tenant_id`, `user_id`, `branch_id`, `clock_in_at`, `clock_in_timezone`, `clock_in_local_date`, `clock_in_local_time`, `clock_in_offset_minutes`, `clock_out_at`, `clock_out_timezone`, `clock_out_local_date`, `clock_out_local_time`, `clock_out_offset_minutes` |
| `attendance_window_consumptions` / `attendanceWindowConsumptions` | `id`, `tenant_id`, `user_id`, `branch_id`, `attendance_id`, `action`, `occurred_at`, `recorded_at`, `source`, `recorded_by`, `reason`, `window_start`, `window_end`, `window_seconds`, `signing_key_id`, `token_version` |
| `attendance_qr_settings` / `attendanceQrSettings` | `id`, `tenant_id`, `branch_id`, `rotation_seconds`, `current_window_start`, `current_window_seconds`, `updated_by`, `updated_at` |
| `attendance_rate_limits` / `attendanceRateLimits` | `tenant_id`, `user_id`, `category`, `window_started_at`, `attempts`. Primary key on the first three columns. |

`attendance_records_one_open` covers `(tenant_id,user_id) WHERE clock_out_at IS NULL`. Only the five closure columns are updatable together. `attendance_consumptions_once` covers `(tenant_id,user_id,branch_id,window_start)` across both sources and actions. `attendance_consumptions_endpoint` covers `(tenant_id,attendance_id,action)`. The immutable consumption references `attendance_records(tenant_id,id,user_id,branch_id)`. QR `occurred_at = recorded_at`. Manual `occurred_at <= recorded_at`. Both require `window_start <= recorded_at < window_end`.

## Configuration and grants

| Table / Drizzle export | Columns and rules | Keys, reads and allowed changes |
|---|---|---|
| `attendance_policies` / `attendancePolicies` | Tenant PK, no separate ID. `grace_minutes`, `lookback_days` nullable integers, each ≥0 if set, at least one set. `version`, `updated_by`, `updated_at`. | Company settings. Only change the authorised field and update metadata. Never substitute a fixed grace or historical range. |
| `attendance_areas` / `attendanceAreas` | `branch_id`, `latitude`, `longitude`, `radius_m` double precision default 100 for radius only, `version`, `updated_by`, `updated_at`. Finite inclusive ranges [−90,90], [−180,180], [25,500]. | Unique branch. Update centre, radius and metadata under lock. No default centre. Preserve revision identity in successful scan evidence. |
| `attendance_past_grants` / `attendancePastGrants` | `user_id`, `enabled boolean`, `updated_by`, `updated_at`, `version`. | Unique user. Owner changes enabled and metadata. Disabled removes only the personal grant. Role grants remain in `role_permission_overrides`. |

Role permission keys are existing varchar values. Add `correctPastAttendance` to the role matrix, owner default only. A direct grant can independently authorise the holder after identity, module and scope checks. Explicit role denial, disabled module or unreadable authority must never be treated as an absent default. Apply the precedence in [settings](contracts/settings.md). No change to 011 display or same-day grants.

## Proof of checked QR action

Extend `attendance_window_consumptions` with nullable `area_version integer` (Drizzle `areaVersion`) in 0174. CHECK it is null or positive with `source = 'qr'`. A positive version means the reading passed. A legacy QR has null and is labelled unchecked. Manual rows must have null. Existing rows remain unchanged, including their signing evidence, reason and endpoint keys. For every new QR action at every enabled branch the existing `clock.ts` writer requires a positive version from `validatePunch(ctx)` even though null remains legal for legacy data. No employee position, accuracy, distance, observed time, trace or reading digest is stored. No update of prior consumptions.

## Definitions and dated roster

### `attendance_shift_definitions` / `attendanceShiftDefinitions`

| Fields | Rule |
|---|---|
| `branch_id`, `name text`, `start_time`, `end_time` | Trimmed nonblank label. Times from 00:00 inclusive to 24:00 exclusive, different from each other. Earlier end means tomorrow. |
| `retired boolean`, `version`, `updated_by`, `updated_at` | Index (branch_id,retired,name,id). Unique (id,branch_id). Update label, times, retirement and metadata only. |

### `attendance_occurrences` / `attendanceOccurrences`

- `definition_id`, `definition_version`, `branch_id`, `user_id`, `name text`, `working_date`, `end_date`, `time_zone text`, `start_time`, `end_time`, `start_offset_minutes`, `end_offset_minutes`, `starts_at`, `ends_at`, `grace_minutes`, `policy_version`, `published_by`, `published_at`, nullable `cancelled_by`, `cancelled_at`. Reference definition by (definition_id,branch_id). Unique (id,user_id,branch_id) for downstream consumers.
- CHECK nonblank name and zone, positive source versions, nonnegative grace, both offsets −720 through 840, distinct wall times, end date equal to working date plus one only for an earlier end clock, ends_at > starts_at and both cancellation fields absent or both present with cancelled_at ≥ published_at. Validate exact instant/offset/zone round trip in the service.
- Unique (user_id,working_date) WHERE cancelled_at IS NULL. Index (user_id,starts_at,ends_at) for company conflicts and (branch_id,working_date,user_id,id) for reports. A retired template leaves all occurrences intact.
- Only the cancellation pair may be set once. Replacement cancels then inserts a new ID in one transaction. Reject elapsed, started or worked occurrences. Keep old IDs for cancelled results. Lock users in sorted order before testing every candidate and existing interval with `a.start < b.end AND b.start < a.end`. Include conflicts among candidates. The unique date key alone cannot prevent an overnight collision.

## Earlier corrections

### `attendance_past_corrections` / `attendancePastCorrections`

One immutable row per confirmation. Index (branch_id,recorded_at,id) for review and (user_id,start_at,end_at) for gap checks. Common columns are `user_id`, `branch_id`, `recorded_by`, `recorded_at`, `reason text`, `kind text`, `before_results jsonb`, `after_results jsonb`. Require different subject/recorder, validated reason and JSON arrays of affected IDs, revisions, source IDs, quantities and states. Never include positions or salary. Keep these arrays private.

| Variant | Required | Forbidden |
|---|---|---|
| `clock_in` or `clock_out` | `attendance_id`, matching consumption by (attendance_id,kind) and interval by (attendance_id,user_id,branch_id). Match effective endpoint, manual source, reason and recorder in the service. | Both adjustment endpoint groups |
| `visit` | Complete `start_` and `end_` groups, each containing `at`, `timezone text`, `local_date`, `local_time`, `offset_minutes`. Require nonblank zones, offsets −720…840 and `start_at < end_at <= recorded_at`. | `attendance_id` and any window or signing evidence |

CHECK exactly one variant including nullability of every member and the closed kind set. Use the tenant-prefixed 011 unique keys for both FKs. Unique (attendance_id,kind) for single endpoints and (user_id,start_at,end_at) for visits, both partial on the corresponding kind. No mutation of this table. Historical action source remains manual. Only this new service may append a past effective endpoint. A complete adjustment is its own source, never an 011 interval. Single endpoints use the existing tenant-qualified uniqueness of (attendance_id,action) on consumptions, with kind as the referencing action for single endpoints. Null attendance_id skips both FKs only for a complete visit. The original 011 route still requires today.

## Atomic transitions and derived results

1. Commit required actor admission separately. The new payroll barrier precedes user locks only for protected mutations, never live QR. For QR and same-day manual punches, `authorizeAttendance` locks the tenant's actor and subject `users` rows in ascending ID order `FOR NO KEY UPDATE`. Recheck eligibility and rights, then reserve the key if present. Reauthorise replay before returning. A replay never needs window locks. For roster and historical writes use the same sorted user order and the operation's own authority. Lock applicable policy and definition rows before window coordination.
2. Preserve the 4.7 punch order in `src/lib/attendance/windows.ts`. Lock `users` first, then the tenant `attendance_qr_settings` row (`branch_id IS NULL`, `FOR SHARE`), then the transaction advisory lock `attendance-window:<tenant>:<branch>`, then the branch `attendance_qr_settings` row `FOR UPDATE`, then the subject's open `attendance_records` row `FOR UPDATE`. `lockBranchSettings(tx, tenantId, branchId, establish)` takes the advisory lock before any branch insert or row lock. `validateWindow` passes false. `coordinateWindow` passes true for display or manual, with no subject lock for display. Never create a window on scan. Area saves share the user, tenant and branch sequence and stop before the open record. Read `attendance_areas` under that serialization using a fresh statement, with no earlier area lock. This also orders concurrent first saves.
3. Use `clock_timestamp()` after blocking locks. Recheck rights, preview, window and zone. Under the payroll barrier repeat [period protection](contracts/results.md#period-protection) for all affected dates before the final time sample. If the sample changes the affected dates, recheck or refuse a stale preview.
4. Read both kinds of visits, including hidden conflicts. A single start follows the latest effective end across both stores and requires no open row. A finish closes exactly the expected same-branch open row, in order. A complete visit fits strictly positive free time, treating open work as extending to infinity. Boundary contact is legal. Check all live, same-day and historical writers against this union. A new open start cannot precede a later adjustment.
5. For a historical confirmation commit an 011 endpoint and its actual window consumption for a single action or insert only the adjustment for a gap. Allocate the correction UUID first. Compute before/after projections within the same transaction, passing that UUID and proposed source into the after projection. Insert the correction row and verify the persisted projection matches. Exclude the stored projection arrays from their own revision hash. Invoke `logActivityTx` once and complete `runIdempotentWrite` atomically. Map named conflicts outside aborted transactions.
6. Derive results from source, with no nightly cache. The [result contract](contracts/results.md) defines identity, matching, evidence versions and visibility. A revision change itself invalidates older decisions in 013. Routine reads make no writes.

## Retention and permanent deletion

Normal deactivation preserves history. Both deletion paths clean up attendance with the verified tenant context inside their existing transaction before removing users or branches. In `src/lib/billing/delete-tenant.ts`, `cascadeDeleteTenant` cleans up attendance before memberships. In `src/app/api/account/companies/route.ts`, account DELETE removes `account_tenants` and `subscriptions` first, sets the tenant context, restores normal triggers for `deleteAttendance`, then resumes the legacy sweep in replica mode. Preserve billing safeguards, storage handling, rollback and unrelated tenants.

The account path currently sets `session_replication_role = 'replica'` for generic cleanup. Run this station's ordered block with normal triggers enabled after existing authorisation and locks and before that generic sweep, restoring the enclosing mode for legacy work. Explicitly clean dependencies even in the replica-path regression fixture. Do not assume cascades, disable constraints for the feature or rewrite unrelated deletion policy. Exercise normal-trigger deletion, rollback and both actual entry points with another tenant present.

In billing, extend the `idempotency_keys` scope cleanup (already covers `attendance.clock.v1` and `attendance.manager-correction.v1`) and `EARLY_TENANT_TABLES`. In both paths remove feature receipts and audits, then `attendance_past_corrections`, `attendance_occurrences`, `attendance_shift_definitions`, `attendance_past_grants`, `attendance_areas` and `attendance_policies` before the existing `attendance_rate_limits`, `attendance_window_consumptions`, `attendance_records`, `attendance_qr_settings` sequence. Remove 013 dependents first once present. Area, definition, occurrence and correction exports are branch stamped. Grants and policy are company data. Preserve existing 011 handling of membership and role overrides.
