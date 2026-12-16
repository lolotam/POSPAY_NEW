# Contract: Areas, attendance policy and grants

## Shared HTTP rules

Reuse `attendanceResponse`, `jsonBody` for JSON requests and `failure` in `src/lib/attendance/http.ts`. All endpoints below use authenticated tenant context and `Cache-Control: private, no-store` even on errors. Strict JSON and query schemas. UUID identifiers, Gregorian YYYY-MM-DD dates, explicit offsets for supplied instants. Reject unknown fields, caller tenant, actor, calculated totals and flags asserting authority. Personal endpoints derive the subject. Authorise lists before counts and cursors. Use an opaque cursor bound to the current filters, stable ID tie-break and a fresh scope check on each page.

All 4.8 contracts use `isAttendanceEnabledFor` for every business type. For company policy and grants pass `{ tenantId }`. For each branch resolve the active tenant-owned branch and active parent activity, then pass `{ tenantId, activityId }` using the verified parent. Filter before counts and pagination. Require current enablement and authority on details, previews, writes and replay. Fail closed on disabled or unresolved access. No business-type predicate.

For deliberate mutations generate a fresh UUID `Idempotency-Key`. Require it for new management writes. Parse once with station 1.10, reject multiple, empty or malformed keys. Use `hashRequest` and `runIdempotentWrite` in `src/lib/idempotency/server.ts`. Bind tenant, local actor, applicable membership, operation scope, branch, subject, target, expected revision and canonical intent including trimmed reasons. Retain only a hash and minimal success receipt (ID, new state, revision, effective quantity where applicable). Never persist raw requests. Recheck stored resource and current authority before replay. Return original success with `Idempotent-Replay: true` without rerunning time limits. Refresh current state separately. Never cache a failure as success or enqueue offline work.

Return 200 with a scoped DTO or receipt. Return `{ error, code }` with translated client guidance, 400 invalid input, 401 no session, 403 insufficient permission, 404 hidden or unavailable resource, 409 stale version, conflict or protected period, 422 changed intent with retained key, 429 throttled where applicable and 503 unreadable authority or unavailable dependency. Do not reveal competing actors, payroll details, sensitive text or hidden dates. On ambiguous network failure refresh, then retry only the same intent with its original key.

## Authority matrix

| Operation | Current authority |
|---|---|
| Configure a branch area, manage shifts or read manager reports | `manageEmployees` with HR and access to the selected enabled branch |
| Configure company grace | Company-scoped owner or manager with HR and `manageEmployees` |
| Set company lookback or administer past correction grants | Actual owner, company scope |
| Read past correction candidates, preview, confirm or recover | `correctPastAttendance` via role or person, HR, branch access, another eligible employee |
| Personal schedule, status or scan | Eligible employee in the branch, own data only |

For direct access extend the fresh transactional decision for this key only. Fail on any unreadable, ambiguous or inactive identity, disabled HR or unresolved scope. Owner keeps existing owner rights. For others evaluate a custom-role override first, otherwise a base-role override. An explicit denial wins over a personal grant in this design. With no such denial, an enabled personal grant or effective role grant suffices. A disabled personal grant simply removes that source. Show both sources and effective access to the owner. Do not allow a grant to bypass HR or widen branch scope.

## HR navigation

Extend the existing lazy `GET /api/my/attendance/navigation` under HR for every business type. Preserve the empty request, private no-store response and existing `personal`, `display` and `correction` booleans. Check `isAttendanceEnabledFor({ tenantId })` first. Derive new capabilities from the matrix above and enabled in-scope branches via `eligibleBranches`. Keep company-level editors subject to their own authority.

Expose settings, personal and manager roster/results, and past corrections only to the corresponding audience. Use `useAttendanceNavigation` when HR or the dashboard attendance panel becomes visible. Omit `salonOnly` and hide unavailable links on denial, failure or context change. Recheck each target on the server even for direct links.

## Routes

Under `src/app/api/attendance/` use matching `route.ts` files. Reuse `admitAttendance(session, 'attendance-settings')` for new configuration writes, independently of the business transaction. All PUTs require `expectedVersion` (0 only on creation). Validate raw values before any conversion. No-op saves create no change audit.

| Method and resource | Request | Result and scope |
|---|---|---|
| GET /api/attendance/area | `branchId` | Centre, radius in metres and version for that manager, or unset with suggested 100 m. F |
| PUT /api/attendance/area | `branchId, latitude, longitude, radiusM?, expectedVersion` | `attendance.area.v1`, B. Require radius on replacement. Validate [−90,90], [−180,180], [25,500]. Return branch and version only. |
| GET /api/attendance/policy | No identifiers | Company settings visible to authorised editors only, version and unset states. Other users receive only applicable values in their scoped operations. |
| PUT /api/attendance/policy | Exactly one of `graceMinutes` or `lookbackDays`, plus `expectedVersion` | `attendance.policy.v1`, C. Nonnegative whole units, zero valid. No implicit value. Lookback zero disables earlier dates. |
| GET /api/attendance/past-grants | `userId` | Owner sees direct state, version and effective role source. |
| PUT /api/attendance/past-grants | `userId, enabled, expectedVersion` | `attendance.past-grant.v1`, C. Verify active same-company user and applicable membership. Return grant receipt. |

Use the existing role editor and role/custom-role APIs for built-in and custom grants and reset. Keep owner-only grant administration separate from the grantable permission. Recheck ownership, tenant, HR and current role at the write. Record old/new revision, target, actor and authoritative time in transactional audit. Keep configuration coordinates out of audit, retry response and employee views. Preserve 011 rotation settings and `displayAttendanceQr` as independent permissions.

Serialize area saves with scans. After authorising the manager and locking the updater in `users`, take the tenant default lock, then `lockBranchSettings(tx, tenantId, branchId, true)` as in `changeSettings`. Read and compare the area version only after [branch coordination](../data-model.md#atomic-transitions-and-derived-results), including on first create. Do not change rotation, establish a window or require display authority. Rotation stays at `GET/PUT /api/attendance/settings`, with `AttendanceRotationSettings` on `src/app/c/(presentation)/[slug]/attendance/display/page.tsx`. The 4.8 settings page is new.
