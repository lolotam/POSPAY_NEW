# Data Model: Salon 4.9 — Leave and Overtime

**Migration** `drizzle/0177_salon_leave_overtime.sql`. PM reserved 0177. Base its metadata on the integrated 0176 snapshot after the intervening slots land. Use existing staff, permissions, retry, activity and account inbox infrastructure.

## Storage conventions and enforcement

Use `src/lib/db/schema.ts` as the source of truth. Exactly one migration. All CHECKs and enum sets below belong in both the schema and that migration with identical names and predicates. Use Drizzle `check(...)` on text discriminators. No untracked SQL enum or second migration. Verify catalog definitions, not only generated types. Refresh the snapshot, journal and require `npm run db:generate` to report no changes.

Unless stated otherwise, rows have generated UUID `id` primary key, `UNIQUE (tenant_id,id)` and non-null fields. Every table has `tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE`. All IDs are UUIDs. Except for the globally unique inbox notification ID, prefix every unique key, index and reference below with `tenant_id` even when omitted for readability. User, subject, recorder and updater reference `users(tenant_id,id)`, branch references `branches(tenant_id,id)`. Tenant-qualified dependent FKs use NO ACTION. Actor and subject identity is always a local user. Look up profile separately by tenant/user. Use `timestamptz` for instants, `date` for local dates, `time` for wall clocks, `integer` for counts and positive monotonic versions. Update versioned rows by tenant, ID and expected version, increment once and require exactly one affected row. For `leave_dates` require the locked parent version and deactivate exactly the expected set of active claims.

Enable **and force** RLS on each new table. Use `tenant_isolation_policy` for all operations to `app_user` with both USING and WITH CHECK equal to `tenant_id = current_setting('app.tenant_id', true)::uuid`. Every query also predicates tenant explicitly. Missing context returns no data or errors. Revoke PUBLIC access, ordinary DELETE, TRUNCATE, TRIGGER and REFERENCES. Grant SELECT/INSERT and only the UPDATE columns listed for mutable state. Only new 0177 tables may receive grants. Never add UPDATE or any other grant on an existing or global table, including for row locks. Compare table and column ACLs before and after. Exercise every write and lock path under `SET ROLE app_user` with tenant context. No exemption or privileged connection for feature operations.

In `src/lib/branches/scope-coverage.ts` register branch-bearing exports under `BRANCH_STAMPED_TABLES` and `NON_RLS_BRANCH_TABLES` with scoped services as evidence. Register indirect children and `HANDLER_DISPOSITIONS` with actual enforcement markers. F filters reads, B checks branch mutations, C requires company scope. Retain the empty unfiltered read list and existing tenant isolation and privileged DB inventories.

For required reasons check trimmed nonempty text of 1–500 Unicode code points, using the 011 ECMAScript trim set. Optional text is null or satisfies the same check. Require explicit IS NOT NULL in conditional checks. Never rely on SQL UNKNOWN to reject half-populated variants. Validate cross-row, mutable authority, zone, chronology and aggregate rules in a locked service transaction, never a CHECK that reads other rows.

## Approval authority

### `leave_approval_grants` / `leaveApprovalGrants`

One company-local personal grant per `user_id`, unique (tenant_id,user_id). Mirror `attendancePastGrants` with `enabled boolean`, `version integer` CHECK version > 0, `updated_by` and `updated_at`. Tenant-qualified user FKs for target and updater. Only enabled, version, updated_by and updated_at are mutable. Absence is version 0. The actual company owner alone may insert or change a grant with an expected version and audit. Disabling a personal grant removes that source. An effective explicit role denial defeats even an enabled grant.

Store role and custom-role decisions under `approveLeaveOvertime` in existing `role_permission_overrides` through existing privileges. Use the [shared permission reader](contracts/leave.md#access) to compute effective access on demand. Never copy a correction grant or persist a branch-manager flag.

## Company catalogue and annual quantities

### `leave_types` / `leaveTypes`

`name text`, `paid boolean`, `created_by`, `created_at`. CHECK trimmed nonblank name. Unique company-local trimmed name. Append only for this station. The catalogue starts empty. Display the stored name and translate classifications. No automatic type, grant or rollover. HR creates new definitions. Preserve the request snapshot.

### `leave_allowances` / `leaveAllowances`

`user_id`, `type_id`, `calendar_year integer` between 1 and 9999, `opening_days integer` ≥0, `created_by`, `created_at`. Composite (tenant_id,type_id) references the company type. Unique (user_id,type_id,calendar_year), additionally unique (id,user_id,type_id,calendar_year). HR enters one immutable opening including carryover. Missing means unset for any type. A zero opening is explicit. No branch key, rollover job, inferred grant or borrowing.

### `leave_movements` / `leaveMovements`

Immutable `allowance_id`, `user_id`, `type_id`, `calendar_year`, `actor_id`, `recorded_at`, `kind text`, `delta_days integer`, nullable `request_id`, `reason text`. Match the full allowance key above and, where present, request (id,user_id,type_id). Require actor distinct from subject and exactly the following CHECK variants.

| Kind | Delta | Request and reason |
|---|---|---|
| `adjust` | Nonzero signed integer | Null request, mandatory trimmed reason |
| `debit` | Negative | Required request, null reason |
| `credit` | Positive | Required request, null reason. Cancellation reason lives on the event. |

Unique (allowance_id,request_id,kind) where request present. Index (allowance_id,recorded_at,id). Compute available = opening + sum of signed movements under the allowance lock, with wide integer accumulation. Reject a negative result for any year. Compute an adjustment's expected revision from opening and ordered movement IDs to reject stale edits even after key expiry. Reversal mirrors the original debit in the same allowance. Pending days are displayed separately. Every type requires sufficient available days for each year at submission and approval.

## Requests and evidence

### `leave_requests` / `leaveRequests`

| Columns | Definition |
|---|---|
| `user_id, branch_id, type_id` | Verified employee, branch and company type. Unique (id,user_id,type_id) and (id,user_id,branch_id). |
| `type_name text, paid boolean` | Snapshot from type, nonblank name. Never supplied by applicant. |
| `start_date, end_date, time_zone text, submitted_at, request_reason text?` | Inclusive range, start ≤ end, nonblank resolved zone, optional trimmed reason. |
| `state text, version` | CHECK pending/1, approved/2, rejected/2, withdrawn/2 or cancelled/3. Only state/version mutable. |

Index (branch_id,state,start_date,id) and (user_id,submitted_at,id). Pending may transition to withdrawn, approved or rejected. Only approved may transition to cancelled. Predicate on previous state and version. No edits, hard deletes or partial approval of leave.

### `leave_dates` / `leaveDates`

One row per **calendar** date from start to end. `request_id`, `user_id`, `branch_id`, `day date`, nullable `occurrence_id`, `binding_revision text`, `active boolean`. Request composite FK (request_id,user_id,branch_id) and optional FK (tenant_id,occurrence_id,user_id,branch_id) to `attendance_occurrences(tenant_id,id,user_id,branch_id)` via `attendance_occurrences_subject`. Check nonblank binding revision. Store a deterministic no-shift binding where appropriate. Use `attendanceOccurrences` with `workingDate = day`, matching tenant, employee and branch, `cancelledAt IS NULL`. Hash the occurrence ID, definition ID/version, working and end dates, `startsAt`, `endsAt`, zone, offsets and cancellation state. Do not recompute from the mutable `attendanceShiftDefinitions`. A punch change alone does not alter a roster binding.

- Unique (request_id,day). Partial unique (user_id,day) WHERE active across branches and types. Index (branch_id,day,user_id) and (occurrence_id). One unit per row, including days off. Validate exact expansion and active roster matches on submission and again on approval.
- Pending and approved dates are active. Only deactivate on rejection, withdrawal or cancellation within the same transaction. Never delete history. A changed pending binding must be resolved before approval. 012 publication, cancellation and replacement must reject any change conflicting with approved coverage including adding a shift to a covered day off.
- Split by Gregorian year of `day`. Never split an occurrence at midnight. Reject any range containing work for another branch or conflicting cross-branch occurrence. Return no hidden schedule detail.

### `leave_events` / `leaveEvents`

Append one event per request version. `request_id`, `branch_id`, `user_id`, `actor_id`, `state text`, `request_version integer`, `recorded_at`, nullable `reason text`. Reference the request's composite branch key. Unique (request_id,request_version) and (id,user_id). Check the same state/version pairs. For pending and withdrawn require actor = subject. For approved, rejected and cancelled require different actors from subject. Require reason only for rejection and cancellation, null otherwise. Preserve submission reason on the request. Index (user_id,recorded_at,id). Use events as evidence of approval after cancellation.

### `leave_decision_notices` / `leaveDecisionNotices`

Immutable `event_id`, `user_id`, `recipient_account_id`, `notification_id`, `created_at`. Composite (event_id,user_id) FK to event. Unique event and globally unique notification UUID. No reverse FK to a deletable inbox item. A trigger validates tenant, actual qualifying decision, current active employee account and membership. It publishes one generic item inside the same transaction following [notices](contracts/notices.md). No claim for a local-only subject. A failed eligible publication rolls back all writes.

## Overtime and read model

### `overtime_decisions` / `overtimeDecisions`

| Fields | Constraints |
|---|---|
| `occurrence_id, user_id, branch_id` | Use the same non-null `attendance_occurrences_subject` composite FK. Derive `workingDate` from the occurrence. |
| `source_revision text`, `proposed_minutes integer`, `approved_minutes integer` | Nonblank revision, proposed >0 and 0 ≤ approved ≤ proposed. Unique (occurrence_id,source_revision). |
| `decision text`, `reason text?`, `decided_by`, `decided_at` | Different approver. CHECK `approved` with equal positive quantities and null reason, `partial` with 0 < approved < proposed and required reason, or `rejected` with approved = 0 and required reason. |

Index (branch_id,user_id,decided_at,id). Append only. Pending is a derived positive current proposal with no decision. Superseded means the decision no longer matches the recomputed source revision. Keep past decisions without a mutable active flag. No paid amounts or rate fields.

Use [period facts](contracts/period-facts.md) for the shared read model. Include the `readAttendanceFacts` result `revision` and **all** relevant dated request event identities through the latest transitions, even after cancellation, in the overtime input digest. Include the current decision separately in the output revision. This prevents a cycle and prevents an old approval reappearing when coverage is removed. There is no mutable payroll cache.

## Atomic transition order

Use one tenant transaction at READ COMMITTED. Authenticate and resolve candidate IDs without row locks first. Hold locks until commit or rollback. Take the following steps in order, skipping irrelevant resources only. Never upgrade privileges to take a lock.

1. **Payroll barrier.** Call `lockAttendancePeriods(tx, tenantId)` from `src/lib/attendance/period-protection.ts` as a separate statement before taking user locks for every dated change, including submission, withdrawal, rejection, cancellation and all overtime decisions. Payroll uses the exclusive `lockPayrollPeriods` on the same tenant key. Leave writers never take that exclusive lock.
2. **Users.** Lock tenant-qualified actor and all affected subject `users` rows once, ascending ID, `FOR NO KEY UPDATE`, as in `writeRoster`. This serialises even absent date, allowance and decision rows across branches. Recheck identity and permission. Reserve station 1.10 intent here as in `writeRoster`. Reauthorise stored resources on replay. The remaining locks apply to new work.
3. **Tenant settings, attendance window, branch settings, record.** Preserve the order in `src/lib/attendance/windows.ts`. Take the tenant `attendance_qr_settings` default (null branch) FOR SHARE, then for each affected branch in ascending ID use `lockBranchSettings(tx, tenantId, branchId, false)` for the transaction advisory key `attendance-window:${tenantId}:${branchId}` followed by its settings row FOR UPDATE. Only then lock applicable `attendance_records` in ID order and read the occurrence snapshots. Do not create QR settings, rotate a window or require a QR record to request leave. A missing branch settings row leaves the advisory coordination in place. The roster path retains its policy then definition locks before checking claims.
4. **4.9 rows.** For applicable resources use this order within the tenant. Personal grant by user, type by ID, request by ID, date claims by employee/day/ID, annual allowances by employee/type/year, overtime decision by occurrence/revision. Use FOR UPDATE only on mutable rows with existing UPDATE rights. Use transaction advisory keys namespaced by tenant, resource and ordered logical key for immutable or absent rows, then reread. Never row-lock a read-only type, allowance, global table or immutable decision. Grant, type and HR balance edits alone change no dated attendance facts. Take users and applicable 4.9 locks in this order, including the same allowance key for edits and approvals.
5. **Revalidation.** After waits sample database `clock_timestamp()` again. Recheck actor, subject, membership, enablement, scopes, date window, request and evidence revisions, date conflicts and balances. For each affected employee call `periodsProtected(tx, tenantId, userId, ranges)` on the union of inclusive `{ from, to }` leave dates (including days off), old and current occurrence `workingDate` through `endDate` and relevant local visit endpoints. A protected or indeterminate range refuses the entire operation with 409 `PERIOD_PROTECTED`. Fail closed on read errors. Never infer safety from an earlier preview.
6. **Commit effects.** Conditionally apply transitions, append movements, events, decisions and applicable notice claims. Await `logActivityTx` and complete the retry receipt in the same transaction. Roll back on any failure. Handle conflicts outside aborted transactions. No success notice or receipt survives rollback.

Under the same subject lock, check old and proposed dates across branches in `writeRoster`. Block changes conflicting with approved coverage. Derive a pending binding mismatch on reread and withhold affected facts until withdrawal or rejection. Disclose only a generic conflict outside the viewer's scope.

## Retention and permanent deletion

Normal deactivation preserves history. Both `cascadeDeleteTenant` in `src/lib/billing/delete-tenant.ts` and account DELETE in `src/app/api/account/companies/route.ts` must run the feature cleanup with the verified tenant context inside their existing transaction, before removing memberships, users or branches. Preserve billing safeguards, storage handling, rollback and unrelated tenants.

The account path currently sets `session_replication_role = 'replica'` for generic cleanup. Run this station's ordered block with normal triggers enabled after existing authorisation and locks and immediately before `deleteAttendance` in the existing `origin` block, then resume the existing replica sweep. Explicitly clean dependencies even in the replica-path regression fixture. Do not assume cascades, disable constraints for the feature or rewrite unrelated deletion policy. Exercise normal-trigger deletion, rollback and both actual entry points with another tenant present.

Collect targeted notice identities before claims disappear. Match inbox ID, account, station type and company identity. Delete only those items, then claims, overtime decisions, movements, events, dates, requests, allowances, types and personal approval grants. Remove station audit/retry rows before parent deletion. Place these tables ahead of `attendanceTables` in billing cleanup. Preserve pre-0177 deletion fixtures by checking table presence in the deleting transaction, following `missingAttendanceControlsTables`. Finish before 012 occurrences and 011 attendance. Requests, dates, events and decisions are branch stamped. Notices inherit event scope. Movements and allowances are company records with subject-specific projections.
