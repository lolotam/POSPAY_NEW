# Data Model: Salon 4.9 — Leave and Overtime

**Migration** `drizzle/<PM-number>_salon_leave_overtime.sql`. Apply after [012](../012-salon-location-shifts-lateness/data-model.md). Use existing staff, permissions, retry, activity and account inbox infrastructure.

## Storage conventions and enforcement

Use `src/lib/db/schema.ts` as the source of truth. One PM-numbered migration at dispatch. All CHECKs and enum sets below belong in both the schema and that migration with identical names and predicates. Use Drizzle `check(...)` on text discriminators. No untracked SQL enum or second migration. Verify catalog definitions, not only generated types. Refresh the snapshot, journal and require `npm run db:generate` to report no changes.

Unless stated otherwise, rows have generated UUID `id` primary key, `UNIQUE (tenant_id,id)` and non-null fields. Every table has `tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE`. All IDs are UUIDs. Except for the globally unique inbox notification ID, prefix every unique key, index and reference below with `tenant_id` even when omitted for readability. User, subject, recorder and updater reference `users(tenant_id,id)`, branch references `branches(tenant_id,id)`. Tenant-qualified dependent FKs use NO ACTION. Actor and subject identity is always a local user. Look up profile separately by tenant/user. Use `timestamptz` for instants, `date` for local dates, `time` for wall clocks, `integer` for counts and positive monotonic versions. Update mutable rows by tenant, ID and expected version, increment once and require exactly one affected row.

Enable **and force** RLS on each new table. Use `tenant_isolation_policy` for all operations to `app_user` with both USING and WITH CHECK equal to `tenant_id = current_setting('app.tenant_id', true)::uuid`. Every query also predicates tenant explicitly. Missing context returns no data or errors. Revoke PUBLIC access, ordinary DELETE, TRUNCATE, TRIGGER and REFERENCES. Grant SELECT/INSERT and only the UPDATE columns listed for mutable state. No broad grant on platform tables. No exemption or privileged connection for feature operations.

In `src/lib/branches/scope-coverage.ts` register branch-bearing exports under `BRANCH_STAMPED_TABLES` and `NON_RLS_BRANCH_TABLES` with scoped services as evidence. Register indirect children and `HANDLER_DISPOSITIONS` with actual enforcement markers. F filters reads, B checks branch mutations, C requires company scope. Retain the empty unfiltered read list and existing tenant isolation and privileged DB inventories.

For required reasons check trimmed nonempty text of 1–500 Unicode code points, using the 011 ECMAScript trim set. Optional text is null or satisfies the same check. Require explicit IS NOT NULL in conditional checks. Never rely on SQL UNKNOWN to reject half-populated variants. Validate cross-row, mutable authority, zone, chronology and aggregate rules in a locked service transaction, never a CHECK that reads other rows.

## Company catalogue and annual quantities

### `leave_types` / `leaveTypes`

`name text`, `paid boolean`, `limited boolean`, `created_by`, `created_at`. CHECK trimmed nonblank name. Unique company-local trimmed name. Unique (id,limited) supports enforcing limited allowances. Append only for this station. The catalogue starts empty. Display the stored name and translate classifications. No automatic type, grant or rollover. HR creates new definitions. Preserve the request snapshot.

### `leave_allowances` / `leaveAllowances`

`user_id`, `type_id`, `limited boolean` checked true, `calendar_year integer` between 1 and 9999, `opening_days integer` ≥0, `created_by`, `created_at`. Composite (type_id,limited) references the type. Unique (user_id,type_id,calendar_year), additionally unique (id,user_id,type_id,calendar_year). Immutable opening that includes carryover. Missing row means unset for a limited type. Unlimited has no allowance row.

### `leave_movements` / `leaveMovements`

Immutable `allowance_id`, `user_id`, `type_id`, `calendar_year`, `actor_id`, `recorded_at`, `kind text`, `delta_days integer`, nullable `request_id`, `reason text`. Match the full allowance key above and, where present, request (id,user_id,type_id). Require actor distinct from subject and exactly the following CHECK variants.

| Kind | Delta | Request and reason |
|---|---|---|
| `adjust` | Nonzero signed integer | Null request, mandatory trimmed reason |
| `debit` | Negative | Required request, null reason |
| `credit` | Positive | Required request, null reason. Cancellation reason lives on the event. |

Unique (allowance_id,request_id,kind) where request present. Index (allowance_id,recorded_at,id). Compute available = opening + sum of signed movements under the allowance lock, with wide integer accumulation. Reject a negative result for any year. Compute an adjustment's expected revision from opening and ordered movement IDs to reject stale edits even after key expiry. Reversal mirrors the original debit in the same allowance. Pending days are displayed separately. Unlimited requests have dated units only.

## Requests and evidence

### `leave_requests` / `leaveRequests`

| Columns | Definition |
|---|---|
| `user_id, branch_id, type_id` | Verified employee, branch and company type. Unique (id,user_id,type_id) and (id,user_id,branch_id). |
| `type_name text, paid boolean, limited boolean` | Snapshot from type, nonblank name. Never supplied by applicant. |
| `start_date, end_date, time_zone text, submitted_at, request_reason text?` | Inclusive range, start ≤ end, nonblank resolved zone, optional trimmed reason. |
| `state text, version` | CHECK pending/1, approved/2, rejected/2, withdrawn/2 or cancelled/3. Only state/version mutable. |

Index (branch_id,state,start_date,id) and (user_id,submitted_at,id). Pending may transition to withdrawn, approved or rejected. Only approved may transition to cancelled. Predicate on previous state and version. No edits, hard deletes or partial approval of leave.

### `leave_dates` / `leaveDates`

One row per **calendar** date from start to end. `request_id`, `user_id`, `branch_id`, `day date`, nullable `occurrence_id`, `binding_revision text`, `active boolean`. Request composite FK (request_id,user_id,branch_id) and optional 012 occurrence FK (occurrence_id,user_id,branch_id). Check nonblank binding revision. Store a deterministic no-shift binding where appropriate. Use only schedule identity, start/end, zone and cancellation for this digest. A punch change alone does not alter a roster binding.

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
| `occurrence_id, user_id, branch_id` | FK to 012 (id,user_id,branch_id). Derive working date from the occurrence. |
| `source_revision text`, `proposed_minutes integer`, `approved_minutes integer` | Nonblank revision, proposed >0 and 0 ≤ approved ≤ proposed. Unique (occurrence_id,source_revision). |
| `decision text`, `reason text?`, `decided_by`, `decided_at` | Different approver. CHECK `approved` with equal positive quantities and null reason, `partial` with 0 < approved < proposed and required reason, or `rejected` with approved = 0 and required reason. |

Index (branch_id,user_id,decided_at,id). Append only. Pending is a derived positive current proposal with no decision. Superseded means the decision no longer matches the recomputed source revision. Keep past decisions without a mutable active flag. No paid amounts or rate fields.

Use [period facts](contracts/period-facts.md) for the shared read model. Include 012 revision and **all** relevant dated request event identities through the latest transitions, even after cancellation, in the overtime input digest. Include the current decision separately in the output revision. This prevents a cycle and prevents an old approval reappearing when coverage is removed. There is no mutable payroll cache.

## Atomic transition order

1. For period mutations acquire 012 shared payroll coordination first. Follow 012 ascending user locks for actor and subject. Use this common subject lock even for an employee working in several branches, a missing allowance row or a date with no assignment. Resolve current identities, HR access, profile, scope and request ownership.
2. Run station 1.10 reservation or reauthorised replay. For a new operation lock type, request and dated rows then allowances by type/year and occurrence rows in stable order when used. Read the current source facts after locks. A competing 012 writer uses the same subject lock. A roster replacement into another branch must check all active claims by employee and date, including a pending request in the old branch. If that binding changes, mark the pending request stale and block final use of any affected occurrence across branches. Return only a generic unresolved flag in another branch. Revalidate authority and sample database time again. Use `clock_timestamp()` after blocking locks. Confirm the current branch day, date set and all intersecting periods before commitment.
3. Check branch-local eligibility, version, overlap, current period protection and exact balances. A balance-only operation changes no approved period quantities. A request or decision must pass every affected period. Conditional update, insert movements and events, recompute affected revisions and post applicable notice claims.
4. Await `logActivityTx` and finish retry evidence in the same transaction. A trigger, audit, duplicate, version or balance failure rolls everything back. Handle constraint conflicts outside aborted transactions. A lost response does not repeat side effects.

## Retention and permanent deletion

Normal deactivation preserves history. Both `cascadeDeleteTenant` in `src/lib/billing/delete-tenant.ts` and account DELETE in `src/app/api/account/companies/route.ts` must run the feature cleanup with the verified tenant context inside their existing transaction, before removing memberships, users or branches. Preserve billing safeguards, storage handling, rollback and unrelated tenants.

The account path currently sets `session_replication_role = 'replica'` for generic cleanup. Run this station's ordered block with normal triggers enabled after existing authorisation and locks and before that generic sweep, restoring the enclosing mode for legacy work. Explicitly clean dependencies even in the replica-path regression fixture. Do not assume cascades, disable constraints for the feature or rewrite unrelated deletion policy. Exercise normal-trigger deletion, rollback and both actual entry points with another tenant present.

Collect targeted notice identities before claims disappear. Match inbox ID, account, station type and company identity. Delete only those items, then claims, overtime decisions, movements, events, dates, requests, allowances and types. Remove station audit/retry rows and dependent grants before parent deletion. Finish before 012 occurrences and 011 attendance. Requests, dates, events and decisions are branch stamped. Notices inherit event scope. Movements and allowances are company records with subject-specific projections.
