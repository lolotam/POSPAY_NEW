# Contract: Leave requests and decisions

## Shared HTTP rules

All endpoints below use authenticated tenant context and `Cache-Control: private, no-store` even on errors. Strict JSON and query schemas. UUID identifiers, Gregorian YYYY-MM-DD dates, explicit offsets for supplied instants. Reject unknown fields, caller tenant, actor, calculated totals and flags asserting authority. Personal endpoints derive the subject. Authorise lists before counts and cursors. Use an opaque cursor bound to the current filters, stable ID tie-break and a fresh scope check on each page.

For deliberate mutations generate a fresh UUID `Idempotency-Key`. Require it for new management and leave writes. Parse once with station 1.10, reject multiple, empty or malformed keys. Use `hashRequest` and `runIdempotentWrite` in `src/lib/idempotency/server.ts`. Bind tenant, local actor, applicable membership, operation scope, branch, subject, target, expected revision and canonical intent including trimmed reasons. Retain only a hash and minimal success receipt (ID, new state, revision, effective quantity where applicable). Never persist raw requests. Recheck stored resource and current authority before replay. Return original success with `Idempotent-Replay: true` without rerunning time limits. Refresh current state separately. Never cache a failure as success or enqueue offline work.

Return 200 with a scoped DTO or receipt. Return `{code}` with translated client guidance, 400 invalid input, 401 no session, 403 insufficient permission, 404 hidden or unavailable resource, 409 stale version, conflict or protected period, 422 changed intent with retained key, 429 throttled where applicable and 503 unreadable authority or unavailable dependency. Do not reveal competing actors, payroll details, sensitive text or hidden dates. On ambiguous network failure refresh, then retry only the same intent with its original key.

Use `MAX_ATTENDANCE_PAGE_SIZE` (50) for list pages. Apply `exceedsRosterDays` from `src/lib/attendance/limits.ts` to attendance-backed queries (366 inclusive days). Apply the same 366-day inclusive cap to preview and submission before expansion. Reject 367 with 400 `ROSTER_DAY_LIMIT`. No future start cutoff or splitting to bypass validation. Map limit codes to typed translations.

## Access

All business types participate. Apply `isAttendanceEnabledFor({ tenantId })` and, for a verified active branch/activity, `isAttendanceEnabledFor({ tenantId, activityId })`. Reuse `resolveActor`, `eligibleEmployee`, `eligibleBranches` and current actor/subject scopes. Only eligible employees submit or withdraw their own requests. For management reads and decisions require fresh `approveLeaveOvertime` mapped to HR within branch scope. Neither branch management, `manageEmployees`, `correctPastAttendance`, payroll, staff documents nor QR grants approval. Reject self-decisions, including owner. [Company HR](allowances.md) is separate.

Extend `requireFreshPermission` in `src/lib/auth/require-fresh-permission.ts` as the one uncached, single-snapshot reader for both approval and past correction (T015a, reusing lines 386–404 and 530–536). Select the personal grant source by permission, `attendance_past_grants` for `correctPastAttendance` and `leave_approval_grants` for `approveLeaveOvertime`. 4.8 T018a covers resource access and replay. Keep the actual owner invariant and HR module checks. For other actors use the effective custom override, then base override, then default. Deny wins within the deciding level and overrides a personal grant. A missing role grant allows an enabled personal grant. Disabled personal access withdraws that grant only. Fail closed on invalid membership, inactive custom role or unreadable data. Do not derive branch scope from a grant.

## Pending requests after transfer

Owner card, 2026-12-16. Resolve the employee’s active, enabled current branch from fresh tenant-qualified `loadBranchScope` and `eligibleBranches`. For A to B, route the unchanged pending request to B. Require fresh `approveLeaveOvertime`, HR module access, a distinct actor and actor scope covering B. No A access is required. Never infer authority from a request ID, prior queue or client-supplied branch. No bypass for a manager or company-wide caller.

Use the same current-branch rule for the pending list, filters, counts, pagination, detail, approval and rejection. Filter and deduplicate by request ID before paging. A-only callers lose the pending row, counts and direct access. Return 404 for hidden IDs. B sees only the pending item and decision-relevant dates, type, quantities and conflict status. Suppress out-of-scope roster evidence, private original-branch notes and unrelated history. No automatic decision, withdrawal, cancellation, re-submission or branch rewrite.

For employees concurrently serving several branches, preserve existing isolation where the submitted branch remains a current assignment. If it has been removed, use the verified new current assignment. Never guess a destination from the approver’s own scope or from row order. If no current assignment can be established, keep pending and fail closed.

After lock waits re-resolve both scopes before approving or rejecting. On retry require the same actor, stored decision branch and current authority over that branch. A further transfer removes the former approver’s access. Keep the submitted branch for the dated claim, roster validation and period evidence. Transfer alone is never `ROSTER_CHANGED`. Actual conflicting scheduled work still blocks approval under FR-021. For non-pending history and approved cancellation require the eligible employee and current approver scope over the recorded branch. The employee need not remain assigned there. B-only access after a move from A cannot disclose A's history.

## Grant administration

Only the actual owner with company scope may change effective grants, including through bulk role edits, custom-role creation, replacement, base changes and reset. Follow `mayChangePastRole` for before/after checks. For personal administration mirror `/api/attendance/past-grants` with `companyEditor(tx, session, true)` and a verified local user. Apply company scope before lookup. A target needs no employee profile to approve another person.

| Method and route | Input | Result |
|---|---|---|
| GET /api/leave/approval-grants | `userId` | C, owner only. Return `userId,enabled,version,roleGranted,effective`. Missing personal row gives false and version 0. |
| PUT /api/leave/approval-grants | `userId,enabled,expectedVersion` | C, owner only, `leave.approval-grant.v1`. Compare version under [ordered locks](../data-model.md#atomic-transition-order), reject stale with 409 `STALE_VERSION`. Persist actual changes with incremented version, audit and receipt. Return ID, version and enabled flag. |

## Endpoints

| Method and route | Accepted inputs | Returned facts |
|---|---|---|
| GET /api/my/leave | `from,to,branchId?,cursor?` | F. Current enabled branches for the picker and optional filter, type options, own requested ranges across transfers, per-year quantities, current state/version, applicable reasons and outcome. |
| POST /api/my/leave/preview | `branchId,typeId,startDate,endDate,reason?` | Read only. All dates and optional shift references, year slices, available and projected quantities or unset, zone and preview digest. |
| POST /api/my/leave | Preview intent plus `previewRevision` | B, `leave.submit.v1`. Pending request ID and version 1. No debit. |
| POST /api/my/leave/[id]/withdraw | `expectedVersion` | B, `leave.withdraw.v1`. Withdraw pending only while still eligible in the submitted branch. A transferred request awaits its current approver. |
| GET /api/leave/requests | `from,to,branchId?,userId?,state?,cursor?` | F. Filter pending rows by employee current branch, return `decisionBranchId` and order by start date/ID. Return relevant balance and conflict state only. |
| GET /api/leave/requests/[id] | Path ID | F. Apply current-branch pending projection above. For other states return scoped dates, bindings, version, reasons, quantities and decision history. |
| POST /api/leave/requests/[id]/decision | `action,expectedVersion,reason?` | B, `leave.decision.v1`. Use the verified current branch for `approve` and `reject`. Check approved coverage scope for `cancel`. Return ID, new version/state and signed quantities by year. |

Reasons are trimmed 1–500 Unicode code points when present. Require reasons for rejection and cancellation. Omit reason for approval. Use request ID from the scoped path, never a replacement subject in the body.

## Calendar and transactions

Expand by Gregorian calendar day, never by adding 24 elapsed hours. After waits check earliest day ≥ branch today − 7 only for submission. Use `lockAttendancePeriods` before users on every dated write. Pending withdrawal and rejection skip `employeePeriodsProtected` even in a protected month. Still recheck authority, state, version and required reasons. They change no approved fact or balance. For submission, approval and cancellation apply `employeePeriodsProtected` after waits to all dates and old and new overnight endpoints. No other time limit on cancellation (Q4), even beyond seven days. Refuse the entire request on protection.

A single request is for one branch. Reject assigned work elsewhere and date collisions with active pending or approved requests company-wide without revealing the other branch. Split separate branch dates into separate requests. Bind preview to intent, zone, date, roster bindings, type, balances and scope. Any changed preview requires a new preview. At submission return 409 `ROSTER_CHANGED` for a changed preview binding after ruling out date collisions. At approval bind each locked pending date to the current same-branch occurrence or day off, including replacements, additions and removals. Only new work elsewhere produces a roster refusal. Keep pending, no debit, 409 `ROSTER_CHANGED` with scoped guidance. Punch changes alone do not change requested units.

At confirmation follow [atomic order](../data-model.md#atomic-transition-order). Recheck all balances at submission and approval. A pending request reserves calendar dates only. Approval debits all years atomically. A missing balance prevents submission or approval and returns 409 `BALANCE_UNSET`. An insufficient year returns 409 `INSUFFICIENT_DAYS` with relevant scoped quantities. Reject conflicts with 409 `DATE_CONFLICT`, `ROSTER_CHANGED`, `REQUEST_STALE`, `DATE_LIMIT` or `PERIOD_PROTECTED`. Never expose hidden work. A failure leaves the previous complete state and no notice.

Cancellation returns exactly the original debits and retains the prior approval. Follow [original-year history](allowances.md#prior-year-cancellation) even after carryover entry. Rejection, withdrawal and cancellation release date claims. Write an event for every transition, a [notice](notices.md) for each eligible decision and revise [period facts](period-facts.md). Keep employment status, appointments and payroll unchanged.

## Attendance integration

In 4.8 roster preview and commit check old and proposed dates for approved coverage, including covered days off. Return 409 `LEAVE_COVERED` with `conflicts: [{userId,workingDate}]` deduplicated and restricted to visible employees and authorised branch dates. Use an empty list and generic copy for hidden matches. Never include leave reasons, type or hidden counts. In `AttendanceRoster.tsx` map the code in `errors` to `staff.attendance.roster.leaveCovered`. Render these pairs separately from full slots with `leaveCoveredDate`, using localised employee/date labels and clearing old conflicts on refresh. Supply both keys in `messages/{ar,en}/staff.json`.

In `readResults` batch approved coverage for the authorised 4.8 personal and management rows by tenant, employee, branch and working date. Overlay `leaveCovered` and `workedOnLeave` on the DTO without changing raw projection or revision. In `AttendanceResults.tsx` replace a covered missing-shift absence label with “Approved leave”, flag work during leave and retain punches. Use typed `staff.attendance.results.leaveCovered` and `workedOnLeave` in both locales. Remove the overlay after cancellation. No new report permission or private leave data.

Under Q3 only a slip for the employee linked to a processing or completed run protects its calendar month. Everyone outside the run stays open. Use typed `staff.leave.periodProtected` for leave and overtime. English “This employee has a slip in a processing or completed payroll run. The whole month is protected, including future dates. Contact payroll.” Arabic “لهذا الموظف قسيمة في مسير رواتب قيد المعالجة أو مكتمل. الشهر بالكامل محمي لهذا الموظف، بما في ذلك التواريخ القادمة. راجع مسؤول الرواتب.”
