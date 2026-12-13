# Data Model: Salon 4.7 — QR Attendance

**Migration**: M-47 (number assigned by PM)  
**Schema**: `src/lib/db/schema.ts`  
**Constitution**: POSPAY_NEW 1.1.1

## 1. Existing Dependencies

| Entity | Required fields or responsibility |
|---|---|
| `tenants` | `id`, `timezone`, date and clock preferences |
| `users` | `tenant_id`, `id`, `account_id`, `is_active`, `full_name`, `role`, `custom_role_id`, `access_mode` |
| `account_tenants` | `id`, `tenant_id`, `account_id`, `is_active` |
| `employee_profiles` | `tenant_id`, `user_id`, `employment_status` |
| `activities` | `tenant_id`, `id`, `business_type`, `is_active` |
| `branches` | `tenant_id`, `id`, `activity_id`, `name`, `name_ar`, `code`, `timezone`, `is_active` |
| `user_scopes` | Existing direct and activity grants |
| `role_permission_overrides` | Company and custom-role permission overrides |
| `idempotency_keys` | Station 1.10 retry evidence |
| `activity_logs` | Atomic settings and manager correction audit evidence |

The company user is the historical attendance identity.

An active employee profile determines current subject eligibility.

The authenticated manager is a separate company user and does not require an employee profile to record a correction.

Existing identity, authorization and audit tables retain their existing schema.

## 2. `attendance_records`

**Drizzle export**: `attendanceRecords`

One row represents one attendance interval.

| Column | PostgreSQL type | Nullable | Definition |
|---|---|---|---|
| `id` | `uuid` | No | Generated primary key |
| `tenant_id` | `uuid` | No | Owning tenant |
| `user_id` | `uuid` | No | Existing local employee |
| `branch_id` | `uuid` | No | Branch of both actions |
| `clock_in_at` | `timestamptz` | No | Effective start instant |
| `clock_in_timezone` | `text` | No | Non-empty effective IANA timezone |
| `clock_in_local_date` | `date` | No | Gregorian start date |
| `clock_in_local_time` | `time` | No | Start wall-clock time |
| `clock_in_offset_minutes` | `smallint` | No | UTC offset between -720 and 840 inclusive |
| `clock_out_at` | `timestamptz` | Yes | Effective end instant |
| `clock_out_timezone` | `text` | Yes | Non-empty effective end timezone when closed |
| `clock_out_local_date` | `date` | Yes | Gregorian end date |
| `clock_out_local_time` | `time` | Yes | End wall-clock time |
| `clock_out_offset_minutes` | `smallint` | Yes | UTC offset between -720 and 840 inclusive when closed |

### Keys and constraints

- Primary key `(id)`.
- Unique `(tenant_id, id)`.
- Unique `(tenant_id, id, user_id, branch_id)`.
- `tenant_id` references `tenants(id)` with `ON DELETE CASCADE`.
- `(tenant_id, user_id)` references `users(tenant_id, id)` with `ON DELETE NO ACTION`.
- `(tenant_id, branch_id)` references `branches(tenant_id, id)` with `ON DELETE NO ACTION`.
- `clock_out_at IS NULL OR clock_out_at >= clock_in_at`.
- All five Clock Out evidence fields are null together or populated together.
- Require non-empty timezone names and applicable offset ranges.
- Derive endpoint evidence on the server from the effective instant.

### Indexes

| Name | Definition |
|---|---|
| `attendance_records_one_open` | Unique `(tenant_id, user_id)` where `clock_out_at IS NULL` |
| `attendance_records_person_history` | `(tenant_id, user_id, clock_in_at DESC, id DESC)` |
| `attendance_records_branch` | `(tenant_id, branch_id, clock_in_at DESC)` |

No local-date uniqueness restriction applies.

### State

```text
Open   = clock_out_at IS NULL
Closed = clock_out_at IS NOT NULL
```

Permit only initial insertion and a single authorized conditional closure.

Preserve all start fields and original identity during closure.

A new Clock In cannot precede the latest recorded effective endpoint for the same tenant and subject. Enforce this while holding the subject lock.

Source attribution belongs to individual endpoints in §3.

## 3. `attendance_window_consumptions`

**Drizzle export**: `attendanceWindowConsumptions`

One immutable row records a successful attendance endpoint and consumes its personal submission window.

QR and manager-recorded actions share this table and its uniqueness guarantees.

| Column | PostgreSQL type | Nullable | Definition |
|---|---|---|---|
| `id` | `uuid` | No | Generated primary key |
| `tenant_id` | `uuid` | No | Owning tenant |
| `user_id` | `uuid` | No | Attendance subject |
| `branch_id` | `uuid` | No | Authorized branch |
| `attendance_id` | `uuid` | No | Associated attendance interval |
| `action` | `text` | No | `clock_in` or `clock_out` |
| `occurred_at` | `timestamptz` | No | Effective instant matching the corresponding interval endpoint |
| `recorded_at` | `timestamptz` | No | Authoritative database instant captured after blocking locks |
| `source` | `text` | No | Exactly `qr` or `manual` |
| `recorded_by` | `uuid` | No | Authenticated local recorder in the same tenant |
| `reason` | `text` | Yes | Null for QR. Mandatory trimmed 1–500 Unicode code points for manual actions |
| `window_start` | `timestamptz` | No | Whole-second coordinated submission-window start |
| `window_end` | `timestamptz` | No | Whole-second coordinated submission-window end |
| `window_seconds` | `smallint` | No | Coordinated duration of 30, 45 or 60 |
| `signing_key_id` | `varchar(64)` | Yes | Verified non-empty key identifier for QR. Null for manual actions |
| `token_version` | `smallint` | Yes | Supported version `1` for QR. Null for manual actions |

### Keys and constraints

- Primary key `(id)`.
- Tenant foreign key with `ON DELETE CASCADE`.
- `(tenant_id, user_id)` references `users(tenant_id, id)` with `ON DELETE NO ACTION`.
- `(tenant_id, recorded_by)` references `users(tenant_id, id)` with `ON DELETE NO ACTION`.
- `(tenant_id, branch_id)` references `branches(tenant_id, id)` with `ON DELETE NO ACTION`.
- `(tenant_id, attendance_id, user_id, branch_id)` references `attendance_records(tenant_id, id, user_id, branch_id)` with `ON DELETE NO ACTION`.

Required SQL CHECK predicates follow.

```sql
CHECK (action IN ('clock_in', 'clock_out'))

CHECK (source IN ('qr', 'manual'))

CHECK (window_seconds IN (30, 45, 60))

CHECK (
  window_end =
  window_start + window_seconds * interval '1 second'
)

CHECK (
  window_start <= recorded_at
  AND recorded_at < window_end
)

CHECK (
  window_start = date_trunc('second', window_start)
)

CHECK (
  window_end = date_trunc('second', window_end)
)

CHECK (occurred_at <= recorded_at)

CHECK (
  (
    source = 'qr'
    AND recorded_by = user_id
    AND reason IS NULL
    AND occurred_at = recorded_at
    AND signing_key_id IS NOT NULL
    AND char_length(signing_key_id) BETWEEN 1 AND 64
    AND char_length(btrim(signing_key_id)) > 0
    AND token_version IS NOT NULL
    AND token_version = 1
  )
  OR
  (
    source = 'manual'
    AND recorded_by <> user_id
    AND reason IS NOT NULL
    AND char_length(reason) BETWEEN 1 AND 500
    AND reason = btrim(
      reason,
      U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF'
    )
    AND signing_key_id IS NULL
    AND token_version IS NULL
  )
)
```

Explicit null checks are required because PostgreSQL CHECK constraints accept an unknown result.

The trimming set matches ECMAScript `String.prototype.trim()` whitespace and line terminators. Validate the trimmed string using Unicode code-point length before insertion. Do not use JavaScript UTF-16 code-unit length for the 500-character acceptance boundary.

### Source semantics

| Evidence | QR | Manual |
|---|---|---|
| Subject | Authenticated employee | Selected eligible employee |
| Recorder | Same employee | Different authenticated manager |
| Effective instant | Database recording instant | Validated effective instant |
| Recording instant | Database time | Database time |
| Reason | Null | Required |
| Signing evidence | Required | Null |
| Coordinated submission window | Required | Required |
| Correction activity log | No | Exactly one |

The submission window contains `recorded_at` for both sources.

For QR, `occurred_at` equals `recorded_at`, preserving the original QR validity constraint.

A manual effective instant may precede its submission window. It cannot precede the authorized business date or the latest effective endpoint for that subject.

Do not invent a historical signed window or signing-key identity for a correction.

### Indexes

| Name | Definition |
|---|---|
| `attendance_consumptions_once` | Unique `(tenant_id, user_id, branch_id, window_start)` |
| `attendance_consumptions_endpoint` | Unique `(tenant_id, attendance_id, action)` |
| `attendance_consumptions_latest` | `(tenant_id, user_id, occurred_at DESC, recorded_at DESC, id DESC)` |
| `attendance_consumptions_branch` | `(tenant_id, branch_id, window_start DESC)` |
| `attendance_consumptions_recorder` | `(tenant_id, recorded_by, recorded_at DESC)` |

Exclude action, source, recorder, device identity, signing key and retry key from personal-window uniqueness.

Ordering by effective instant and recording time resolves equal effective endpoints in their recording order. Use the primary key as the final deterministic tie-breaker.

Never store the raw QR, signature bytes, signing secret or complete decoded payload.

### Business-day validation

**Implementation choice, subject to owner override**: The current Gregorian calendar date in the effective branch timezone.

Resolve the effective timezone using:

1. Valid `branches.timezone`.
2. Valid `tenants.timezone`.
3. `Asia/Kuwait`.

Evaluate the following in the protected transaction.

```text
effective_at = supplied occurredAt or recorded_at

effective_at <= recorded_at

date(effective_at in effective_timezone)
  = date(recorded_at in effective_timezone)

effective_at >= latest_effective_endpoint
  when a previous endpoint exists
```

Clock Out must additionally satisfy `effective_at >= clock_in_at`.

Use absolute instant comparison for chronology.

The business-day and eligibility rules require current external rows and belong in the transactional service. Do not introduce a cross-table CHECK dependent on mutable timezone configuration.

The stored endpoint timezone and calendar evidence remain immutable after a configuration change.

## 4. `attendance_qr_settings`

**Drizzle export**: `attendanceQrSettings`

One optional tenant default row and one optional row per branch.

Branch rows coordinate issuance and submission windows.

| Column | PostgreSQL type | Nullable | Definition |
|---|---|---|---|
| `id` | `uuid` | No | Generated primary key |
| `tenant_id` | `uuid` | No | Owning tenant |
| `branch_id` | `uuid` | Yes | Null for tenant default |
| `rotation_seconds` | `smallint` | Yes | 30, 45 or 60, null only for inherited branch rotation |
| `current_window_start` | `timestamptz` | Yes | Whole-second established branch-window start |
| `current_window_seconds` | `smallint` | Yes | Established duration of 30, 45 or 60 |
| `updated_by` | `uuid` | Yes | Last configuration operator, null for automatic initialization |
| `updated_at` | `timestamptz` | No | Configuration change or initial creation time |

Each window end is derived from its start and duration.

### Inheritance

| Row | Meaning |
|---|---|
| Missing tenant row | Default 30 |
| Tenant row | Explicit tenant default |
| Missing branch row | Inherit tenant default |
| Branch row with null duration | Inherit while preserving coordination state |
| Branch row with duration | Explicit branch override |

### Constraints

- Primary key `(id)`.
- Tenant foreign key with `ON DELETE CASCADE`.
- `(tenant_id, branch_id)` references `branches(tenant_id, id)`.
- `(tenant_id, updated_by)` references `users(tenant_id, id)`.
- Branch and user references use `ON DELETE NO ACTION`.

```sql
CHECK (
  rotation_seconds IS NULL
  OR rotation_seconds IN (30, 45, 60)
)

CHECK (
  branch_id IS NOT NULL
  OR rotation_seconds IS NOT NULL
)

CHECK (
  current_window_seconds IS NULL
  OR current_window_seconds IN (30, 45, 60)
)

CHECK (
  (current_window_start IS NULL) =
  (current_window_seconds IS NULL)
)

CHECK (
  branch_id IS NOT NULL
  OR current_window_start IS NULL
)

CHECK (
  current_window_start IS NULL
  OR current_window_start =
     date_trunc('second', current_window_start)
)
```

### Indexes

| Name | Definition |
|---|---|
| `attendance_qr_settings_tenant` | Unique `(tenant_id)` where `branch_id IS NULL` |
| `attendance_qr_settings_branch` | Unique `(tenant_id, branch_id)` where `branch_id IS NOT NULL` |
| `attendance_qr_settings_actor` | `(tenant_id, updated_by)` |

### Concurrent configuration and coordination

Use a consistent lock order.

1. Tenant default row.
2. Branch settings row.

Establish missing coordination rows through conflict-safe insertion.

Issuers and corrections share the tenant-default read lock and serialize on the branch row.

Tenant-default changes obtain the corresponding configuration write lock.

Branch override changes preserve established window fields.

Only the shared window coordinator modifies current-window fields. Its callers are authorized issuance and authorized correction.

QR submissions validate an already established window.

Use Unix epoch alignment for the first window. For subsequent windows, preserve the previous window end as the alignment anchor.

```text
anchor = previousWindowEnd
start = anchor + floor((serverNow - anchor) / duration) * duration
end = start + duration
```

Window maintenance preserves configuration audit fields.

An active window cannot be replaced or extended by a correction.

When authoritative time precedes the retained start, refuse the operation.

## 5. `attendance_rate_limits`

**Drizzle export**: `attendanceRateLimits`

One tenant-owned row per actor and operation category.

| Column | PostgreSQL type | Nullable | Definition |
|---|---|---|---|
| `tenant_id` | `uuid` | No | Owning tenant |
| `user_id` | `uuid` | No | Existing local authenticated actor |
| `category` | `text` | No | One of the four categories below |
| `window_started_at` | `timestamptz` | No | Authoritative start of the current 60-second counter period |
| `attempts` | `integer` | No | Positive attempt count, initially 1 |

### Keys and constraints

- Primary key `(tenant_id, user_id, category)`.
- Tenant foreign key with `ON DELETE CASCADE`.
- `(tenant_id, user_id)` references `users(tenant_id, id)` with `ON DELETE NO ACTION`.
- `attempts >= 1`.

```sql
CHECK (
  category IN (
    'attendance-issue',
    'attendance-scan',
    'attendance-settings',
    'attendance-correction'
  )
)
```

### Operation

Use an atomic upsert inside an authenticated tenant transaction.

Start a new counter period when the previous period has elapsed.

Otherwise increment the existing count, including refused attempts. A bounded saturated count above the applicable limit may be retained.

| Category | Maximum admitted requests per 60 seconds |
|---|---:|
| `attendance-issue` | 20 |
| `attendance-scan` | 12 |
| `attendance-settings` | 10 |
| `attendance-correction` | 10 |

Commit the allowance decision independently of the attendance operation.

Correction counters belong to the authenticated manager. Recording for a different employee cannot reset the manager's allowance.

No branch identifier is required because the counter applies across the actor's branches.

This table has no relationship to `rate_limit_attempts` and requires no platform privilege changes.

## 6. Signing Key Identity

Signing material is server runtime configuration.

`attendance_window_consumptions.signing_key_id` preserves a non-secret historical identifier for QR actions.

Manual actions contain neither a signing-key identifier nor a token version.

No keyring database table or foreign key is introduced.

Key retirement preserves historical attendance evidence.

Missing signing configuration prevents new QR issuance and QR actions. It does not prevent an independently authorized manager correction.

## 7. Standard Tenant Isolation

Apply the standard tenant policy to all four new tables.

```sql
ALTER TABLE "attendance_records"
  ENABLE ROW LEVEL SECURITY;

ALTER TABLE "attendance_records"
  FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation_policy
ON "attendance_records"
FOR ALL TO app_user
USING (
  tenant_id = current_setting('app.tenant_id', true)::uuid
)
WITH CHECK (
  tenant_id = current_setting('app.tenant_id', true)::uuid
);
```

Repeat for consumption, settings and rate counters.

Follow `drizzle/0142_activities_branches.sql` for grants and revocations.

| Table | Ordinary application operations |
|---|---|
| `attendance_records` | SELECT, INSERT and authorized conditional closure |
| `attendance_window_consumptions` | SELECT and INSERT |
| `attendance_qr_settings` | SELECT, INSERT and UPDATE |
| `attendance_rate_limits` | SELECT, INSERT and UPDATE |

Revoke unnecessary DELETE, TRUNCATE, TRIGGER and REFERENCES privileges.

Prevent ordinary modification of historical consumption and original attendance evidence. Restrict interval updates to the closure columns through the applicable grants or equivalent database enforcement.

The existing authorized tenant deletion path retains its established responsibility.

No attendance-specific privileged connection, `SECURITY DEFINER` function, RLS exemption or RESTRICTIVE branch policy is introduced.

Every tenant query explicitly identifies its tenant.

## 8. Branch and Tenant Inventories

Extend `src/lib/branches/scope-coverage.ts`.

Add the following exports to `BRANCH_STAMPED_TABLES` and `NON_RLS_BRANCH_TABLES`.

| Export | Application enforcement |
|---|---|
| `attendanceRecords` | Personal identity predicates, scoped manager correction, branch filtering and protected subject open-state checks |
| `attendanceWindowConsumptions` | Personal history, scoped manager actions and immutable endpoint evidence |
| `attendanceQrSettings` | Branch-authorized configuration, issuance and shared window coordination |

`attendanceRateLimits` is tenant and actor scoped. It carries no branch stamp.

Register handler dispositions.

| Handler | Disposition |
|---|---|
| `src/app/api/attendance/display-token/route.ts#POST` | `B` |
| `src/app/api/attendance/clock/route.ts#POST` | `B` |
| `src/app/api/attendance/settings/route.ts#GET` | `F` |
| `src/app/api/attendance/settings/route.ts#PUT` | `B` |
| `src/app/api/my/attendance/route.ts#GET` | `F` |
| `src/app/api/attendance/manager-correction/route.ts#GET` | `F` |
| `src/app/api/attendance/manager-correction/route.ts#POST` | `B` |

The settings PUT tenant-default variant additionally enforces company scope.

Use actual branch authorization markers or registered scope-aware libraries with demonstrated enforcement.

Preserve:

- Empty `UNFILTERED_READ_ALLOWLIST`.
- Existing `RLS_EXEMPT_TABLES`.
- Existing privileged database exceptions.
- Existing system-tenant exceptions.
- `src/__tests__/fixtures/tenant-isolation-allowlist.json` bypass boundaries.

## 9. Atomic Transition Algorithm

### 9.1 Common transaction

Within `withTenantTransaction`:

1. Resolve the authenticated tenant-local actor and attendance subject.
2. Lock participating local user rows in deterministic identifier order. Always lock the subject.
3. Revalidate current identity, applicable memberships, subject employment and branch scope.
4. For correction, verify fresh `manageEmployees`, distinct actor and subject, and target branch eligibility.
5. Build the station 1.10 reservation using the authenticated actor.
6. Call `runIdempotentWrite`.
7. For completed reservations, authorize persisted resource, branch and subject before replay.
8. For a new QR operation, authenticate the challenge and validate tenant and intended branch.
9. Validate the active salon hierarchy.
10. Lock applicable tenant settings, branch coordination state and attendance state in consistent order.
11. Capture authoritative recording time after required blocking locks.
12. Validate the QR window or establish/reuse the authorized correction submission window.
13. Resolve the effective instant and validate applicable business-date and chronology rules.
14. Check personal consumption and transition eligibility.
15. Insert or conditionally close the interval.
16. Insert the immutable consumption using source-specific evidence.
17. For correction, await the transactional activity-log insertion.
18. Complete the successful retry result when applicable.
19. Commit together.

Any failed attendance mutation, consumption, correction audit or retry completion rolls back the entire attendance transaction.

Map named database conflicts outside an aborted transaction.

The independently committed limiter remains unaffected.

### 9.2 Conditional closure

Require all predicates in the final update.

```text
tenant_id = authenticated tenant
user_id = authorized subject
branch_id = selected branch
id = expectedAttendanceId
clock_out_at IS NULL
clock_in_at <= effective instant
```

Require exactly one affected row.

A stale identifier cannot close a replacement interval.

### 9.3 Manager audit

Use `logActivityTx` from `src/lib/utils/activity-log.ts` on the current transaction.

| Existing activity-log value | Required content |
|---|---|
| `tenantId` | Current tenant |
| `userId` | Authenticated manager |
| `action` | `create` for Clock In, `update` for Clock Out |
| `entityType` | `attendance_record` |
| `entityId` | Attendance interval UUID |
| `metadata.employeeUserId` | Attendance subject UUID |
| `metadata.branchId` | Authorized branch UUID |
| `metadata.attendanceAction` | `clock_in` or `clock_out` |
| `metadata.source` | `manual` |
| `metadata.reason` | Validated mandatory reason |
| `metadata.occurredAt` | Effective instant |
| `metadata.recordedAt` | Authoritative recording instant |

Do not issue another transaction for the audit.

Do not swallow an insertion failure.

No audit is created on rejection or committed replay.

Use existing activity-log authorization and retention controls. Keep reasons out of operational diagnostics and ordinary attendance responses.

### 9.4 Retry evidence

Use existing station 1.10 storage.

- QR scope `attendance.clock.v1`.
- Correction scope `attendance.manager-correction.v1`.
- The actor is the authenticated local recorder.
- Bind the applicable account membership.
- Bind the subject, branch, action and expected interval.
- Hash the complete canonical request, including the normalized reason and any explicit effective instant.
- Preserve omission of `occurredAt` in the fingerprint when server-now behavior is requested.
- Persist the successful response, actual branch and interval ID.
- Never persist the raw correction request or reason in the retry response.

## 10. Tenant Deletion

Extend `src/lib/billing/delete-tenant.ts` within the existing authorized deletion transaction and safeguards.

Delete target-owned data in dependency order.

1. Attendance-specific retry records for both operation scopes.
2. `attendance_rate_limits`.
3. `attendance_window_consumptions`.
4. `attendance_records`.
5. `attendance_qr_settings`.
6. Applicable dependent HR references and employee profiles.
7. Referenced users and branches through the existing deletion flow.

Existing activity-log deletion must cover configuration and correction audits before referenced users are deleted.

Preserve billing safeguards and all other tenant data.

Exercise the complete flow with normal triggers enabled and mixed-source attendance evidence.

## 11. Migration Verification

- M-47 has a number assigned by PM.
- Add a contiguous SQL migration in `drizzle/`.
- Add its journal entry with increasing `when`.
- Generate the applicable snapshot.
- Apply from an empty PGlite database.
- Verify transaction compatibility without migration-local BEGIN or COMMIT.
- Verify four tables, constraints, indexes, grants and RLS.
- Verify both source branches of the CHECK constraints with valid, invalid and null combinations.
- Verify the composite recorder foreign key rejects a foreign-tenant recorder.
- Verify QR actions cannot carry manual reasons.
- Verify manual actions cannot carry signing evidence or identify the subject as recorder.
- Verify source-independent submission-window uniqueness.
- Verify existing platform grants remain unchanged.
- Confirm clean schema generation.
- Do not backfill attendance or permission overrides.
- Confirm absent configuration resolves to 30 seconds.

