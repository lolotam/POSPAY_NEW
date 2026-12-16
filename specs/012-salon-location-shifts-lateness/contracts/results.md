# Contract: Attendance results and shared period protection

## Readers

[Shared HTTP rules](settings.md) apply. `GET /api/attendance/results` accepts inclusive `from,to`, optional narrowing `branchId,userId,cursor` for scoped employee managers. `GET /api/my/attendance/results` rejects `userId` and derives the subject. Both are F. Return rows ordered by working date, branch, user and stable ID. Filter before aggregates. Render branch dates and tenant-zone summary labels separately. Personal views omit reasons and recorder identities. No coordinates in either view.

Use `isAttendanceEnabledFor` for every business type, including mixed-company results. Apply the shared branch checks to manager, personal and 013 reads before calculating visible totals or paging. Keep working dates and lateness rules identical across enabled activities.

`src/lib/attendance/results.ts` exports a server-only reader for 013 on the supplied tenant transaction. Require verified caller scope, eligible user, range, optional narrowing branch and a consistent as-of instant. The consumer establishes its own leave or payroll rights. Do not grant general manager access through this interface.

| Field | Meaning |
|---|---|
| `tenantId, userId, employeeProfileId, branchId` | Verified local references. Only internal consumers need all four. |
| `occurrenceId, workingDate, zone, start, end, graceMinutes` | Preserved assignment, both local endpoint dates, clocks, offsets and instants. No invented assignment for unmatched work. |
| `visits[]` | Distinct tagged interval or adjustment ID, effective endpoints, QR/manual source per end, checked/legacy/manual indicator and correction IDs. No private reasons. |
| `scheduledUs, workedUs, gapsUs` | Exact integer microseconds, decimal strings on JSON transport. Null when unavailable. Keep instants at database precision. |
| `firstIn, lastOut, workedMinutes, lateMinutes, earlyMinutes` | Visible effective endpoints and final whole minutes or null. No guessed open end. |
| `state, corrected, revision` | Upcoming, in progress, incomplete, missing, complete, without shift, review or cancelled. Correction marker and stable content version. |

For each `attendance_records` row use `clock_in_at` and nullable `clock_out_at` with their stored calendar fields. Join `attendance_window_consumptions` by `tenant_id`, `attendance_id = attendance_records.id`, `user_id`, `branch_id` and the corresponding `action`. Preserve `occurred_at` separately from `recorded_at`. Classify `source = 'manual'` independently of `area_version`. A QR with null version is unchecked. A positive version means checked. Include only `kind = 'visit'` from `attendance_past_corrections` as additional work. Keep `personalStatus` and `openInterval` on live 011 evidence.

## Projection algorithm

1. Select scoped working dates. Fetch every intersecting visit including previous-day starts and following-day ends. For each visit find **all** candidate shifts including outside the requested range before allocating or paging. Use the same branch and user, positive overlap of half-open intervals, union 011 records and complete adjustments only. Single historical actions already belong to 011. Never merge two IDs by name or date.
2. Assign a closed positive visit only for exactly one match. Count it in full, including time outside schedule. Zero duration, multiple matches or unclear multi-day spans stay in review. Mark each affected occurrence unresolved. An open interval intersecting the shift to date remains incomplete. An unmatched visit stands alone by its start date. Flag potentially related missed work for review, including same-date disjoint evidence. Never disclose another branch through a conflict.
3. Once ended with all visits clear, sum elapsed durations, excluding gaps. Compute gaps as last finish minus first arrival minus worked duration. For each exception take `floor(max(0, deltaUs − graceMinutes × 60000000) / 60000000)`. Deltas are first arrival minus scheduled start and scheduled finish minus last departure. Worked minutes floor the sum once. No completed visits after end and no unresolved evidence means missing attendance, never automatic absence. Use null for unknown totals.
4. Build a deterministic revision over the occurrence ID, snapshot and cancellation, relevant ordered visit IDs, both endpoint and correction identities, effective instants, assignment ambiguity and result state. Use canonical serialisation and a versioned hash. Exclude wall-clock sampling time and display preferences. On time passing change revision only on a state transition. Return cancelled identities as zero-contribution tombstones on reconciliation reads. Unmatched identities use tagged source IDs. 013 must compare the current revision before using any decision.

## Period protection

Expose `src/lib/attendance/period-protection.ts` to historical and current manual corrections, roster mutations affecting period facts and 013. Resolve the union of original/revised working dates, all covered local dates through both endpoints and adjacent affected results. No payroll lock applies to an ordinary live QR scan. No management operation may rewrite payroll.

Serialise the check with transitions into or out of protected state. In 012 use a shared transaction advisory lock for fact writers and an exclusive counterpart for payroll writers keyed by tenant, acquired before payroll row locks. Integrate at the start of the existing payroll run and salary slip create/update/process/submit/cancel transactions, including deletion or payment paths that change protection. Acquire before subject locks when both are needed. No new payroll status or business action. Require a new statement snapshot after waiting, then read the current rows under READ COMMITTED. A row-only check misses newly inserted records. Verify all writers at dispatch and test both commit orders.

Read `payroll_runs` by tenant and every intersected `payroll_year,payroll_month`. Block `processing` and `completed` for matching employees. A linked slip establishes inclusion. Use `employment_types` and `departments` only for proven exclusions. Mutable profile data alone cannot disprove historical inclusion. Unknown scope blocks. Independently read subject `salary_slips` by tenant, user/profile and intersecting inclusive `start_date,end_date`. Block `submitted` or non-null `paid_at`. Unresolved subject or period mismatch fails closed. Draft, failed or cancelled runs alone do not freeze. A formal payroll reversal must clear every applicable protection. Never infer reopening from elapsed time, an attempted cancellation or a client flag. Return only `PERIOD_PROTECTED` or unavailable. No reopen endpoint.
