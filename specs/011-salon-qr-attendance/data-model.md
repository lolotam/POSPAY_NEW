# Data Model: Salon 4.7 — QR Attendance

**Migration**: M-47 (number assigned by PM)  
**Schema**: `src/lib/db/schema.ts`  
**Constitution**: POSPAY_NEW 1.1.1

## 1. Existing Dependencies

| Entity | Required fields or responsibility |
|---|---|
| `tenants` | `id`, `timezone`, date and clock preferences |
| `users` | `tenant_id`, `id`, `account_id`, `is_active`, `role`, `custom_role_id`, `access_mode` |
| `account_tenants` | `id`, `tenant_id`, `account_id`, `is_active` |
| `employee_profiles` | `tenant_id`, `user_id`, `employment_status` |
| `activities` | `tenant_id`, `id`, `business_type`, `is_active` |
| `branches` | `tenant_id`, `id`, `activity_id`, `name`, `name_ar`, `code`, `timezone`, `is_active` |
| `user_scopes` | Existing direct and activity grants |
| `role_permission_overrides` | Company and custom-role permission overrides |
| `idempotency_keys` | Station 1.10 retry evidence |
| `activity_logs` | Settings audit evidence |

A company user is the historical attendance identity.

An active employee profile determines current personal eligibility.

Existing identity and authorization tables retain their existing schema.

## 2. `attendance_records`

**Drizzle export**: `attendanceRecords`

One row represents one attendance interval.

| Column | PostgreSQL type | Nullable | Definition |
|---|---|---|---|
| `id` | `uuid` | No | Generated primary key |
| `tenant_id` | `uuid` | No | Owning tenant |
| `user_id` | `uuid` | No | Existing local employee |
| `branch_id` | `uuid` | No | Branch of both actions |
| `clock_in_at` | `timestamptz` | No | Authoritative start |
| `clock_in_timezone` | `text` | No | Non-empty effective IANA timezone |
| `clock_in_local_date` | `date` | No | Gregorian start date |
| `clock_in_local_time` | `time` | No | Start wall-clock time |
| `clock_in_offset_minutes` | `smallint` | No | UTC offset between -720 and 840 inclusive |
| `clock_out_at` | `timestamptz` | Yes | Authoritative end |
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
- Validate non-empty timezone names and applicable offset ranges.
- Derive endpoint evidence on the server.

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

## 3. `attendance_window_consumptions`

**Drizzle export**: `attendanceWindowConsumptions`

One immutable row records a successful attendance action and consumes its personal QR window.

| Column | PostgreSQL type | Nullable | Definition |
|---|---|---|---|
| `id` | `uuid` | No | Generated primary key |
| `tenant_id` | `uuid` | No | Owning tenant |
| `user_id` | `uuid` | No | Acting local employee |
| `branch_id` | `uuid` | No | Authorized branch |
| `attendance_id` | `uuid` | No | Associated attendance interval |
| `action` | `text` | No | `clock_in` or `clock_out` |
| `occurred_at` | `timestamptz` | No | Same authoritative instant as the corresponding endpoint |
| `window_start` | `timestamptz` | No | Whole-second accepted start |
| `window_end` | `timestamptz` | No | Whole-second accepted end |
| `window_seconds` | `smallint` | No | Signed duration of 30, 45 or 60 |
| `signing_key_id` | `varchar(64)` | No | Verified non-empty key identifier |
| `token_version` | `smallint` | No | Supported version `1` |

### Keys and constraints

- Primary key `(id)`.
- Tenant foreign key with `ON DELETE CASCADE`.
- Composite tenant-user and tenant-branch foreign keys with `ON DELETE NO ACTION`.
- `(tenant_id, attendance_id, user_id, branch_id)` references `attendance_records(tenant_id, id, user_id, branch_id)` with `ON DELETE NO ACTION`.

Required checks:

```sql
action IN ('clock_in', 'clock_out')

window_seconds IN (30, 45, 60)

window_end = window_start + window_seconds * interval '1 second'

window_start <= occurred_at AND occurred_at < window_end

window_start = date_trunc('second', window_start)

window_end = date_trunc('second', window_end)

token_version = 1

length(signing_key_id) BETWEEN 1 AND 64
```

### Indexes

| Name | Definition |
|---|---|
| `attendance_consumptions_once` | Unique `(tenant_id, user_id, branch_id, window_start)` |
| `attendance_consumptions_endpoint` | Unique `(tenant_id, attendance_id, action)` |
| `attendance_consumptions_latest` | `(tenant_id, user_id, occurred_at DESC, id DESC)` |
| `attendance_consumptions_branch` | `(tenant_id, branch_id, window_start DESC)` |

Exclude action, device identity, signing key and retry key from the personal-window uniqueness definition.

Never store the raw QR, signature bytes, signing secret or complete decoded payload.

## 4. `attendance_qr_settings`

**Drizzle export**: `attendanceQrSettings`

One optional tenant default row and one optional row per branch.

Branch rows also coordinate issuance.

| Column | PostgreSQL type | Nullable | Definition |
|---|---|---|---|
| `id` | `uuid` | No | Generated primary key |
| `tenant_id` | `uuid` | No | Owning tenant |
| `branch_id` | `uuid` | Yes | Null for tenant default |
| `rotation_seconds` | `smallint` | Yes | 30, 45 or 60, null only for inherited branch rotation |
| `current_window_start` | `timestamptz` | Yes | Whole-second established branch window start |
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
| Branch row with null duration | Inherit while preserving issuance state |
| Branch row with duration | Explicit branch override |

### Constraints

- Primary key `(id)`.
- Tenant foreign key with `ON DELETE CASCADE`.
- `(tenant_id, branch_id)` references `branches(tenant_id, id)`.
- `(tenant_id, updated_by)` references `users(tenant_id, id)`.
- Branch and user references use `ON DELETE NO ACTION`.

```sql
rotation_seconds IS NULL
OR rotation_seconds IN (30, 45, 60)

branch_id IS NOT NULL
OR rotation_seconds IS NOT NULL

current_window_seconds IS NULL
OR current_window_seconds IN (30, 45, 60)

(current_window_start IS NULL) =
(current_window_seconds IS NULL)

branch_id IS NOT NULL
OR current_window_start IS NULL

current_window_start IS NULL
OR current_window_start = date_trunc('second', current_window_start)
```

### Indexes

| Name | Definition |
|---|---|
| `attendance_qr_settings_tenant` | Unique `(tenant_id)` where `branch_id IS NULL` |
| `attendance_qr_settings_branch` | Unique `(tenant_id, branch_id)` where `branch_id IS NOT NULL` |
| `attendance_qr_settings_actor` | `(tenant_id, updated_by)` |

### Concurrent configuration and issuance

Use a consistent lock order.

1. Tenant default row.
2. Branch settings row.

Establish missing coordination rows through conflict-safe insertion.

Issuers share the tenant-default read lock and serialize on their branch row.

Tenant-default changes obtain the corresponding configuration write lock.

Branch override changes preserve established window fields.

Only issuance modifies current-window fields.

Window maintenance preserves configuration audit fields.

When authoritative time precedes the retained start, report clock inconsistency and refuse issuance.

## 5. `attendance_rate_limits`

**Drizzle export**: `attendanceRateLimits`

One tenant-owned row per actor and operation category.

| Column | PostgreSQL type | Nullable | Definition |
|---|---|---|---|
| `tenant_id` | `uuid` | No | Owning tenant |
| `user_id` | `uuid` | No | Existing local actor |
| `category` | `text` | No | `attendance-issue`, `attendance-scan` or `attendance-settings` |
| `window_started_at` | `timestamptz` | No | Authoritative start of the current 60-second counter period |
| `attempts` | `integer` | No | Positive attempt count, initially 1 |

### Keys and constraints

- Primary key `(tenant_id, user_id, category)`.
- Tenant foreign key with `ON DELETE CASCADE`.
- `(tenant_id, user_id)` references `users(tenant_id, id)` with `ON DELETE NO ACTION`.
- `attempts >= 1`.
- `category IN ('attendance-issue', 'attendance-scan', 'attendance-settings')`.

### Operation

Use an atomic upsert inside an authenticated tenant transaction.

Start a new counter period when the previous period has elapsed.

Otherwise increment the existing count, including refused attempts. A bounded saturated count above the applicable limit may be retained to prevent unnecessary counter growth.

| Category | Maximum admitted requests per 60 seconds |
|---|---:|
| `attendance-issue` | 20 |
| `attendance-scan` | 12 |
| `attendance-settings` | 10 |

Commit the allowance decision independently of the attendance operation.

No branch identifier is required because the counter applies across the actor's branches.

This table has no relationship to `rate_limit_attempts` and requires no platform privilege changes.

## 6. Signing Key Identity

Signing material is server runtime configuration.

`attendance_window_consumptions.signing_key_id` preserves a non-secret historical identifier.

No keyring database table or foreign key is introduced.

Key retirement must preserve historical attendance evidence.

## 7. Standard Tenant Isolation

Apply the standard tenant policy to all four new tables.

Example:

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

Prevent ordinary modification of historical consumption and original attendance evidence.

The existing authorized tenant deletion path retains its established responsibility.

No attendance-specific privileged connection, `SECURITY DEFINER` function, RLS exemption or RESTRICTIVE branch policy is introduced.

Every tenant query explicitly identifies its tenant.

## 8. Branch and Tenant Inventories

Extend `src/lib/branches/scope-coverage.ts`.

Add the following exports to `BRANCH_STAMPED_TABLES` and `NON_RLS_BRANCH_TABLES`.

| Export | Application enforcement |
|---|---|
| `attendanceRecords` | Self-only identity predicates, authorized branch filtering and protected personal open-state check |
| `attendanceWindowConsumptions` | Personal history and branch-authorized atomic actions |
| `attendanceQrSettings` | Branch-authorized configuration and issuance, company-scope default changes |

`attendanceRateLimits` is tenant and actor scoped. It carries no branch stamp.

Register handler dispositions.

| Handler | Disposition |
|---|---|
| `src/app/api/attendance/display-token/route.ts#POST` | `B` |
| `src/app/api/attendance/clock/route.ts#POST` | `B` |
| `src/app/api/attendance/settings/route.ts#GET` | `F` |
| `src/app/api/attendance/settings/route.ts#PUT` | `B` |
| `src/app/api/my/attendance/route.ts#GET` | `F` |

The settings PUT tenant-default variant additionally enforces company scope.

Use actual branch authorization markers or registered scope-aware libraries with demonstrated enforcement.

Preserve:

- Empty `UNFILTERED_READ_ALLOWLIST`.
- Existing `RLS_EXEMPT_TABLES`.
- Existing privileged database exceptions.
- Existing system-tenant exceptions.
- `src/__tests__/fixtures/tenant-isolation-allowlist.json` bypass boundaries.

## 9. Atomic Transition Algorithm

Within `withTenantTransaction`:

1. Resolve and lock the tenant-local user.
2. Revalidate current identity, membership, employment and branch scope.
3. Build the optional station 1.10 reservation.
4. Call `runIdempotentWrite`.
5. For completed reservations, authorize stored resource and branch before replay.
6. For new operations, authenticate the challenge and validate tenant and intended branch.
7. Validate the active salon hierarchy.
8. Lock the established branch window and applicable attendance row.
9. Capture authoritative time after the required blocking locks.
10. Validate freshness, signed duration and established window.
11. Check personal consumption and transition eligibility.
12. Insert or conditionally close the interval.
13. Insert the consumption using the same captured instant.
14. Complete the retry result when a key is present.
15. Commit together.

Any failed attendance mutation, consumption or retry completion rolls back the complete attendance transaction.

Map named database conflicts outside an aborted transaction.

The independently committed limiter remains unaffected.

## 10. Tenant Deletion

Extend `src/lib/billing/delete-tenant.ts` within the existing authorized deletion transaction and safeguards.

Delete target-owned data in dependency order.

1. Attendance-specific retry records.
2. `attendance_rate_limits`.
3. `attendance_window_consumptions`.
4. `attendance_records`.
5. `attendance_qr_settings`.
6. Applicable dependent HR references and employee profiles.
7. Referenced users and branches through the existing deletion flow.

Existing activity-log deletion covers configuration audits.

Preserve billing safeguards and all other tenant data.

Exercise the complete flow with normal triggers enabled.

## 11. Migration Verification

- M-47 has a number assigned by PM.
- Add a contiguous SQL migration in `drizzle/`.
- Add its journal entry with increasing `when`.
- Generate the applicable snapshot.
- Apply from an empty PGlite database.
- Verify transaction compatibility without migration-local BEGIN or COMMIT.
- Verify four tables, constraints, indexes, grants and RLS.
- Verify existing platform grants remain unchanged.
- Confirm clean schema generation.
- Do not backfill attendance or permission overrides.
- Confirm absent configuration resolves to 30 seconds.

