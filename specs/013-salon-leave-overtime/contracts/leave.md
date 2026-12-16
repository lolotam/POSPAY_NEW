# Contract: Leave requests and decisions

## Shared HTTP rules

All endpoints below use authenticated tenant context and `Cache-Control: private, no-store` even on errors. Strict JSON and query schemas. UUID identifiers, Gregorian YYYY-MM-DD dates, explicit offsets for supplied instants. Reject unknown fields, caller tenant, actor, calculated totals and flags asserting authority. Personal endpoints derive the subject. Authorise lists before counts and cursors. Use an opaque cursor bound to the current filters, stable ID tie-break and a fresh scope check on each page.

For deliberate mutations generate a fresh UUID `Idempotency-Key`. Require it for new management and leave writes. Parse once with station 1.10, reject multiple, empty or malformed keys. Use `hashRequest` and `runIdempotentWrite` in `src/lib/idempotency/server.ts`. Bind tenant, local actor, applicable membership, operation scope, branch, subject, target, expected revision and canonical intent including trimmed reasons. Retain only a hash and minimal success receipt (ID, new state, revision, effective quantity where applicable). Never persist raw requests. Recheck stored resource and current authority before replay. Return original success with `Idempotent-Replay: true` without rerunning time limits. Refresh current state separately. Never cache a failure as success or enqueue offline work.

Return 200 with a scoped DTO or receipt. Return `{code}` with translated client guidance, 400 invalid input, 401 no session, 403 insufficient permission, 404 hidden or unavailable resource, 409 stale version, conflict or protected period, 422 changed intent with retained key, 429 throttled where applicable and 503 unreadable authority or unavailable dependency. Do not reveal competing actors, payroll details, sensitive text or hidden dates. On ambiguous network failure refresh, then retry only the same intent with its original key.

Use `MAX_ATTENDANCE_PAGE_SIZE` (50) for list pages. Apply `exceedsRosterDays` from `src/lib/attendance/limits.ts` to attendance-backed queries (366 inclusive days). Use bounded batches for longer internal spans without changing the atomic decision or imposing a future start cutoff. Map limit codes to typed translations.

## Access

All business types participate. Apply `isAttendanceEnabledFor({ tenantId })` and, for a verified active branch/activity, `isAttendanceEnabledFor({ tenantId, activityId })`. Reuse `resolveActor`, `eligibleEmployee`, `eligibleBranches` and current actor/subject scopes. Only eligible employees submit or withdraw their own requests. For management reads and decisions require fresh `approveLeaveOvertime` mapped to HR within branch scope. Neither branch management, `manageEmployees`, `correctPastAttendance`, payroll, staff documents nor QR grants approval. Reject self-decisions, including owner. [Company HR](allowances.md) is separate.

Extend `requireFreshPermission` in `src/lib/auth/require-fresh-permission.ts` as the one uncached, single-snapshot reader for both approval and past correction (T045 including T018a). Select the personal grant source by permission. Keep the actual owner invariant and HR module checks. For other actors use the effective custom override, then base override, then default. Deny wins within the deciding level and overrides a personal grant. A missing role grant allows an enabled personal grant. Disabled personal access withdraws that grant only. Fail closed on invalid membership, inactive custom role or unreadable data. Do not derive branch scope from a grant.

Only the actual owner with company scope may change effective grants, including through bulk role edits, custom-role creation, replacement, base changes and reset. Follow `mayChangePastRole` for before/after checks. For personal administration mirror `/api/attendance/past-grants` with `companyEditor(tx, session, true)` and a verified local user. Apply company scope before lookup. A target needs no employee profile to approve another person.

| Method and route | Input | Result |
|---|---|---|
| GET /api/leave/approval-grants | `userId` | C, owner only. Return `userId,enabled,version,roleGranted,effective`. Missing personal row gives false and version 0. |
| PUT /api/leave/approval-grants | `userId,enabled,expectedVersion` | C, owner only, `leave.approval-grant.v1`. Compare version under [ordered locks](../data-model.md#atomic-transition-order), reject stale with 409 `STALE_VERSION`. Persist actual changes with incremented version, audit and receipt. Return ID, version and enabled flag. |

## Endpoints

| Method and route | Accepted inputs | Returned facts |
|---|---|---|
| GET /api/my/leave | `from,to,branchId?,cursor?` | F. Authorised enabled branches, type options, own requested ranges, per-year quantities, current state/version, applicable reasons and outcome. |
| POST /api/my/leave/preview | `branchId,typeId,startDate,endDate,reason?` | Read only. All dates and optional shift references, year slices, available and projected quantities or unset, zone and preview digest. |
| POST /api/my/leave | Preview intent plus `previewRevision` | B, `leave.submit.v1`. Pending request ID and version 1. No debit. |
| POST /api/my/leave/[id]/withdraw | `expectedVersion` | B, `leave.withdraw.v1`. Withdraw pending only, release dates. |
| GET /api/leave/requests | `from,to,branchId?,userId?,state?,cursor?` | F. Scoped queue in start date/ID order. Return relevant balance and conflict state only. |
| GET /api/leave/requests/[id] | Path ID | F. Current dates, bindings, version, reasons, relevant quantities and decision history for authorised branch. |
| POST /api/leave/requests/[id]/decision | `action,expectedVersion,reason?` | B, `leave.decision.v1`. Action `approve`, `reject` or `cancel`. Return ID, new version/state and signed quantities by year. |

Reasons are trimmed 1–500 Unicode code points when present. Require reasons for rejection and cancellation. Omit reason for approval. Use request ID from the scoped path, never a replacement subject in the body.

## Calendar and transactions

Expand by Gregorian calendar day, never by adding 24 elapsed hours. Resolve today's branch date on the server after all waits. Submission and approver cancellation accept earliest day ≥ today − 7 calendar dates, with no future cutoff. Pending withdrawal or decision is independent of that lookback. Use `lockAttendancePeriods` before users and `periodsProtected` after waits for every change including pending and every affected overnight endpoint. Never split a protected request to force it through.

A single request is for one branch. Reject assigned work elsewhere and date collisions with active pending or approved requests company-wide without revealing the other branch. Split separate branch dates into separate requests. Bind preview to intent, zone, date, roster bindings, type, balances and scope. Any changed preview requires a new preview. A binding change after submission requires withdrawal or rejection and a new request. Punch changes alone do not change requested units.

At confirmation follow [atomic order](../data-model.md#atomic-transition-order). Recheck all balances at submission and approval. A pending request reserves calendar dates only. Approval debits all years atomically. A missing balance prevents submission or approval and returns 409 `BALANCE_UNSET`. An insufficient year returns 409 `INSUFFICIENT_DAYS` with relevant scoped quantities. Reject conflicts with 409 `DATE_CONFLICT`, `ROSTER_CHANGED`, `REQUEST_STALE`, `DATE_LIMIT` or `PERIOD_PROTECTED`. Never expose hidden work. A failure leaves the previous complete state and no notice.

Cancellation returns exactly the original debits and retains the prior approval. Rejection, withdrawal and cancellation release date claims. Write an event for every transition, a [notice](notices.md) for each eligible decision and revise [period facts](period-facts.md). Keep employment status, appointments and payroll unchanged.
