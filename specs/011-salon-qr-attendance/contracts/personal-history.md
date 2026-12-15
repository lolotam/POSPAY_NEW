# Contract: Personal Attendance Status and Latest Action

**Method**: `GET /api/my/attendance`  
**Handler**: `src/app/api/my/attendance/route.ts`

## Purpose

Return the authenticated employee's current attendance state, latest authorized successful action and eligible branch options.

Include attendance endpoints recorded through QR and authorized manager correction.

## Authorization

Require:

- Authenticated tenant session.
- Existing active local tenant user.
- Active membership for account-backed sessions.
- Active employee profile.
- Successfully resolved station 1.9 scope.
- Attendance enabled through `isAttendanceEnabledFor(tenant/activity)` (FR-006) for all business types. Apply the same rule to visible open intervals, latest actions and branch options.

No display, employee-management, payroll or cashier permission is required.

## Request

No query parameters or request body.

Reject employee, user, tenant, branch and attendance lookup parameters.

Derive identity exclusively from the current authenticated session.

## Success — Open Attendance

`200 OK`

```json
{
  "status": "clocked_in",
  "openAttendance": {
    "id": "22222222-2222-4222-8222-222222222222",
    "branch": {
      "id": "11111111-1111-4111-8111-111111111111",
      "code": "SAL-01",
      "name": "Salon One",
      "nameAr": "الصالون الأول"
    },
    "clockInAt": "2026-12-13T06:00:12.500Z",
    "localDate": "2026-12-13",
    "localTime": "09:00:12.500",
    "timeZone": "Asia/Kuwait",
    "offsetMinutes": 180
  },
  "latestAction": {
    "action": "clock_in",
    "attendanceId": "22222222-2222-4222-8222-222222222222",
    "branchId": "11111111-1111-4111-8111-111111111111",
    "branchCode": "SAL-01",
    "branchName": "Salon One",
    "branchNameAr": "الصالون الأول",
    "recordedAt": "2026-12-13T06:00:12.500Z",
    "localDate": "2026-12-13",
    "localTime": "09:00:12.500",
    "timeZone": "Asia/Kuwait",
    "offsetMinutes": 180
  },
  "eligibleBranches": [
    {
      "id": "11111111-1111-4111-8111-111111111111",
      "code": "SAL-01",
      "name": "Salon One",
      "nameAr": "الصالون الأول"
    }
  ],
  "allowedActions": ["clock_out"]
}
```

Arabic branch names may be null. Apply the existing localized branch-name fallback.

The open interval ID supplies `expectedAttendanceId` for personal Clock Out.

Allowed actions are subject to current QR, shared submission-window consumption and server transition validation.

For compatibility, `latestAction.recordedAt` represents the effective attendance instant from `attendance_window_consumptions.occurred_at`, including when a manager recorded the endpoint later.

Manager-only recording metadata is not returned.

## Success — Clocked Out

```json
{
  "status": "clocked_out",
  "openAttendance": null,
  "latestAction": null,
  "eligibleBranches": [],
  "allowedActions": []
}
```

Populate `latestAction` with the latest visible successful action when available.

Populate `eligibleBranches` and allow `clock_in` when eligible branches exist.

The example represents a resolved employee identity with no visible actions or eligible branches.

## Success — Assistance Required

```json
{
  "status": "assistance_required",
  "openAttendance": null,
  "latestAction": null,
  "eligibleBranches": [],
  "allowedActions": [],
  "reason": "OPEN_ATTENDANCE_UNAVAILABLE"
}
```

Return this response when the authenticated employee has an open interval that cannot be operated on safely because its branch or activity is inaccessible or inactive.

Never return the inaccessible branch, interval identifier, timestamps or employee-management information.

Do not offer another Clock In or an employee-controlled manual attendance operation.

## Query Semantics

1. Resolve current tenant, local user, membership and active profile.
2. Resolve the employee's current branch scope.
3. Check for an open interval with explicit tenant and user predicates across the company.
4. Determine current accessibility and operational eligibility.
5. Return assistance when necessary.
6. Retrieve the latest authorized action from either source with tenant, user and current eligible branch filters.
7. Retrieve authorized active branches of active parent activities in the current tenant with attendance enabled under FR-006.
8. Return only fields required by the personal interface.

Use:

```sql
ORDER BY occurred_at DESC, recorded_at DESC, id DESC
```

The personal open-state check cannot retrieve another employee's evidence or authorize inaccessible details.

A resolved empty scope returns no eligible branch actions.

An unresolved authorization context fails closed.

## Historical Evidence

The original endpoint's stored effective instant, local date, local time, timezone and offset remain authoritative.

Current company formatting preferences may change visual presentation without changing recorded evidence.

The stored recording instant provides deterministic ordering where effective instants are equal.

## Privacy

No employee directory, manager identity, correction reason, profile data, salary information, QR payload, keyring material, raw retry requests, general attendance search or exports are provided.

The endpoint remains available for authenticated status recovery following camera failure, manager correction or an interrupted response.

## Errors

| HTTP | Code |
|---|---|
| 400 | `INVALID_REQUEST` |
| 401 | `UNAUTHENTICATED` |
| 403 | `ATTENDANCE_INELIGIBLE` |
| 403 | `SCOPE_UNAVAILABLE` |
| 503 | `SERVICE_UNAVAILABLE` |

All responses use `Cache-Control: private, no-store`.

