# Contract: Manager Attendance Correction

**Methods**: `GET /api/attendance/manager-correction`, `POST /api/attendance/manager-correction`  
**Handler**: `src/app/api/attendance/manager-correction/route.ts`  
**Story**: US6 — Priority P2  
**Decision**: PM 2026-12-13, subject to owner override

## Purpose

Allow an authenticated manager to record a missing Clock In or Clock Out for another eligible employee.

This operation supports camera denial, camera failure and equivalent circumstances requiring manager assistance.

It creates a missing attendance endpoint. It cannot edit, delete or replace existing endpoint evidence.

No attendance code, QR challenge, camera operation or uploaded image is accepted.

## Authorization

Require on every request:

- Authenticated company session.
- Existing active tenant-local recorder.
- Active, unambiguous membership for an account-backed recorder.
- Fresh `manageEmployees` decision using `src/lib/auth/require-fresh-permission.ts`.
- Successfully resolved station 1.9 scope.
- Current access to the requested active branch of an active salon activity.

Require for every selected employee:

- Existing user in the current tenant.
- Active local user.
- Active `employee_profiles.employment_status`.
- Active, unambiguous membership where account-backed.
- Authorization to work at the selected branch under station 1.9.
- A local user ID different from the authenticated recorder.

The manager does not require an employee profile, `displayAttendanceQr`, a POS profile or a cashier shift.

A display operator without `manageEmployees` cannot use this operation.

Resolve the authenticated recorder independently of the submitted employee identifier.

Never provision or link an employee as part of this operation.

All reads and writes use authenticated tenant wrappers and explicit tenant predicates.

## GET — Correction Selection

### Request

Accept only the following query combinations.

| Query | Purpose |
|---|---|
| No parameters | Return authorized active salon branches |
| `branchId` | Return eligible employees for that authorized branch |
| `branchId` and `employeeUserId` | Return the selected employee's permitted action and applicable expected interval ID |

Use UUID validation.

Reject duplicate parameters, unknown parameters, `employeeUserId` without `branchId` and request bodies.

Reauthorize every lookup independently.

### Branches response

`200 OK`

```json
{
  "branches": [
    {
      "id": "11111111-1111-4111-8111-111111111111",
      "code": "SAL-01",
      "name": "Salon One",
      "nameAr": "الصالون الأول",
      "timeZone": "Asia/Kuwait"
    }
  ]
}
```

A resolved empty branch scope returns an empty branch list.

An unresolved scope fails closed.

### Employees response

`200 OK`

```json
{
  "branchId": "11111111-1111-4111-8111-111111111111",
  "employees": [
    {
      "id": "33333333-3333-4333-8333-333333333333",
      "fullName": "Example Employee"
    }
  ]
}
```

Return each eligible employee once.

Exclude the authenticated recorder.

Do not return salaries, employment documents, role details, payroll fields, unselected attendance or correction history.

### Selected employee response

`200 OK`

```json
{
  "branchId": "11111111-1111-4111-8111-111111111111",
  "employeeUserId": "33333333-3333-4333-8333-333333333333",
  "timeZone": "Asia/Kuwait",
  "serverNow": "2026-12-13T08:00:00.000Z",
  "businessDate": "2026-12-13",
  "allowedActions": ["clock_out"],
  "expectedAttendanceId": "22222222-2222-4222-8222-222222222222"
}
```

When no interval is open, return `allowedActions: ["clock_in"]` and `expectedAttendanceId: null`.

When an open interval exists at another branch, return `allowedActions: []`, `expectedAttendanceId: null` and `reason: "ASSISTANCE_REQUIRED"`.

Do not expose another branch's identifier, interval identifier or timestamps through this response.

The selection response does not reserve the interval or guarantee a subsequent write.

The application must revalidate all conditions on POST.

## POST — Record a Missing Action

### Headers

```http
Content-Type: application/json
Idempotency-Key: 11111111-2222-4333-8444-555555555555
```

A valid single UUID idempotency key is mandatory.

The application generates a new UUID for every deliberate correction and retains the same key for an identical retry.

Reject missing, invalid, empty or repeated key values.

### Clock In request

```json
{
  "action": "clock_in",
  "branchId": "11111111-1111-4111-8111-111111111111",
  "employeeUserId": "33333333-3333-4333-8333-333333333333",
  "reason": "Employee camera is unavailable."
}
```

### Clock Out request with an earlier effective time

```json
{
  "action": "clock_out",
  "branchId": "11111111-1111-4111-8111-111111111111",
  "employeeUserId": "33333333-3333-4333-8333-333333333333",
  "expectedAttendanceId": "22222222-2222-4222-8222-222222222222",
  "occurredAt": "2026-12-13T16:30:00+03:00",
  "reason": "Camera permission was denied when the employee left."
}
```

### Validation

Use a strict discriminated union.

| Field | Rule |
|---|---|
| `action` | Exactly `clock_in` or `clock_out` |
| `branchId` | Required UUID |
| `employeeUserId` | Required UUID of another eligible local employee |
| `expectedAttendanceId` | Required UUID for Clock Out. Forbidden for Clock In |
| `reason` | Required string, trimmed, 1–500 Unicode code points |
| `occurredAt` | Optional valid RFC 3339 instant with `Z` or an explicit numeric UTC offset |

Reject:

- Missing, null, blank or overlength reasons.
- Invalid Unicode text or embedded NUL.
- Invalid calendar values or timezone-less timestamps.
- Unknown fields.
- `tenantId`, `recordedBy`, `recordedAt`, `source`, `token`, signing details, duration, coordinates, images and alternative codes.
- Supplied employee identifiers equal to the authenticated recorder.

Use the same whitespace normalization and Unicode code-point counting rules documented in `data-model.md` §3.

Never infer the correction action by toggling the current state.

### Effective-time bound

**Choice, subject to owner override**: Same business day in the effective branch timezone.

The business day is the Gregorian local calendar date beginning at local midnight.

Resolve valid branch timezone, tenant timezone, then `Asia/Kuwait`.

Capture PostgreSQL `clock_timestamp()` after blocking locks.

Use that instant as `recordedAt`.

If `occurredAt` is omitted, use `recordedAt` as the effective instant.

For new writes require:

```text
occurredAt <= recordedAt

localDate(occurredAt, effectiveTimezone)
  = localDate(recordedAt, effectiveTimezone)

occurredAt >= latest effective endpoint
  when previous attendance exists
```

For Clock Out also require:

```text
occurredAt >= clockInAt
```

A Clock In recorded yesterday may be closed today using an effective instant within today's bound.

Do not calculate the limit as a rolling 24-hour period.

An explicit offset identifies the supplied instant. The branch timezone determines its business date regardless of that supplied offset.

Re-evaluate the business date after lock waits.

### Success

`200 OK`

```json
{
  "id": "22222222-2222-4222-8222-222222222222",
  "employeeUserId": "33333333-3333-4333-8333-333333333333",
  "branchId": "11111111-1111-4111-8111-111111111111",
  "action": "clock_out",
  "status": "clocked_out",
  "source": "manual",
  "occurredAt": "2026-12-13T13:30:00.000Z",
  "recordedAt": "2026-12-13T13:37:12.500Z",
  "localDate": "2026-12-13",
  "localTime": "16:30:00",
  "timeZone": "Asia/Kuwait",
  "offsetMinutes": 180
}
```

Clock In returns `action: "clock_in"` and `status: "clocked_in"`.

Return only confirmed committed evidence.

Do not return the reason, recorder's account identity, employee profile or signing information.

All responses use:

```http
Cache-Control: private, no-store
```

## Transaction and Concurrency

1. Authenticate the manager and validate request structure and required idempotency key.
2. Resolve the existing local recorder.
3. Commit the independent recorder-specific correction allowance.
4. Enter the authenticated tenant transaction.
5. Lock participating user rows in deterministic order, including the attendance subject.
6. Revalidate current recorder identity, membership, `manageEmployees`, branch scope, employee eligibility and salon hierarchy.
7. Reserve the key or authorize a completed result through station 1.10.
8. For new writes, lock applicable settings and attendance state.
9. Capture authoritative recording time.
10. Reuse or establish the current coordinated submission window without generating a QR.
11. Validate effective time, chronology, personal consumption and the requested transition.
12. Insert or conditionally close the interval.
13. Insert one immutable manual endpoint consumption.
14. Await `logActivityTx` on the same transaction.
15. Complete the successful retry reservation.
16. Commit all effects together.

Use the same transition service, subject serialization, conditional closure and database uniqueness guarantees as QR.

A correction cannot bypass an already consumed submission window.

An independent employee may act in the same branch window.

Manual evidence must contain:

```text
source = 'manual'
recorded_by = authenticated local manager
user_id = selected employee
reason = normalized mandatory reason
recorded_at = authoritative database time
occurred_at = validated effective instant
signing_key_id = NULL
token_version = NULL
```

The personal submission window contains `recorded_at`.

No active display, QR token or signing configuration is required.

## Transactional Activity Log

Import `logActivityTx` from `src/lib/utils/activity-log.ts`.

Await the call with the transaction used for the attendance mutation.

Use the existing supported activity action enum.

```ts
await logActivityTx(tx, {
  tenantId,
  userId: recorderUserId,
  action: input.action === 'clock_in' ? 'create' : 'update',
  entityType: 'attendance_record',
  entityId: attendanceId,
  metadata: {
    employeeUserId: subjectUserId,
    branchId,
    attendanceAction: input.action,
    source: 'manual',
    reason: normalizedReason,
    occurredAt: effectiveInstant.toISOString(),
    recordedAt: recordingInstant.toISOString(),
  },
})
```

Preserve application timestamp precision consistently when serializing the audit and response.

An activity-log insertion failure must abort the entire attendance transaction.

Never use `logActivity`, an independent audit transaction or an exception handler that suppresses audit failures.

Never emit the reason through generic diagnostics or analytics.

## Idempotency and Recovery

Use operation scope `attendance.manager-correction.v1`.

Bind the reservation to:

- Tenant.
- Authenticated local recorder.
- Applicable membership.
- Authorized branch.
- Employee subject.
- Explicit action.
- Expected attendance ID when applicable.
- Normalized mandatory reason.
- Explicit effective instant or an explicit representation of its omission.

Use `hashRequest` over the canonical validated request.

Do not replace an omitted time with a newly generated timestamp before hashing.

Persist the successful response, interval resource ID and actual branch.

Use `authorizeReplay` to verify the stored branch, resource, subject, current recorder permission, memberships and eligibility.

An authorized identical committed retry returns the original result with:

```http
Idempotent-Replay: true
```

A successful replay:

- Does not reapply the business-date bound to the original committed action.
- Does not insert another consumption.
- Does not create another activity-log entry.
- Does not change the original reason or effective time.

A different request under the same retained actor key returns `422`.

Another actor cannot obtain the stored result.

After an uncertain outcome, retain the identical request and key in volatile memory only. Offer identical retry and an authenticated selection refresh.

Never queue an automatic correction or submit an opposite action.

## Rate Limit

Ten attempts per tenant and authenticated local recorder per 60-second period.

Use category `attendance-correction`.

Selecting another employee or branch does not reset the allowance.

GET does not consume the correction-write allowance.

Return a positive whole-second `Retry-After` on `429`.

Limiter failure returns `503`.

The independently committed admission counter survives a rejected mutation.

## Errors

```json
{
  "error": "A correction reason is required.",
  "code": "INVALID_REASON"
}
```

| HTTP | Code | Meaning |
|---|---|---|
| 400 | `INVALID_REQUEST` | Invalid request structure, fields or action |
| 400 | `INVALID_IDEMPOTENCY_KEY` | Missing or invalid single UUID key |
| 400 | `INVALID_REASON` | Missing, blank, invalid or overlength reason |
| 400 | `INVALID_OCCURRED_AT` | Invalid or timezone-less effective instant |
| 401 | `UNAUTHENTICATED` | Company session unavailable |
| 403 | `CORRECTION_FORBIDDEN` | Missing current manager permission or self-correction |
| 403 | `BRANCH_FORBIDDEN` | Branch outside current scope |
| 403 | `SCOPE_UNAVAILABLE` | Authorization cannot be resolved |
| 403 | `REPLAY_FORBIDDEN` | Stored result no longer authorized |
| 404 | `BRANCH_UNAVAILABLE` | Missing, inactive, foreign or unsuitable branch |
| 404 | `EMPLOYEE_UNAVAILABLE` | Missing, foreign, inactive or ineligible employee |
| 409 | `WINDOW_ALREADY_USED` | Personal submission window consumed |
| 409 | `ALREADY_CLOCKED_IN` | Subject already has an accessible open interval |
| 409 | `NO_OPEN_ATTENDANCE` | No interval available to close |
| 409 | `ATTENDANCE_CHANGED` | Expected interval is stale or no longer open |
| 409 | `BRANCH_MISMATCH` | Accessible interval belongs to a different branch |
| 409 | `ASSISTANCE_REQUIRED` | Open interval cannot be safely disclosed or operated on |
| 409 | `INVALID_CHRONOLOGY` | Effective instant would precede existing attendance evidence |
| 422 | `CORRECTION_OUTSIDE_BUSINESS_DAY` | Earlier local business date |
| 422 | `CORRECTION_IN_FUTURE` | Effective instant exceeds authoritative recording time |
| 422 | `IDEMPOTENCY_CONFLICT` | Retained key reused with changed intent |
| 429 | `RATE_LIMITED` | Correction allowance exhausted |
| 503 | `REQUEST_IN_PROGRESS` | Existing request has no recoverable completed result yet |
| 503 | `CLOCK_UNAVAILABLE` | Authoritative time cannot be established |
| 503 | `SERVICE_UNAVAILABLE` | Limiter, persistence or transactional audit failure |

For an effective instant that is both future and on a different date, return `CORRECTION_IN_FUTURE`.

After authorization and time validation, an existing personal consumption takes precedence over ordinary duplicate-transition conflicts.

Do not reveal inaccessible employee or attendance details through error messages.

## Interface Requirements

Provide a separate manager-only correction form.

The form must:

- Load scoped branches and eligible employees.
- Clear employee and interval state after branch changes.
- Discard stale selection responses.
- Require deliberate action selection and confirmation.
- Require a reason and display the maximum length.
- Identify the branch timezone.
- Default to server-now behavior.
- Reject nonexistent branch-local times.
- Resolve ambiguous local times with explicit offset selection.
- Display effective and recording times after success.
- Support identical retry and refresh.
- Use Arabic RTL and English LTR translations.

The employee scanner must display equivalent translated guidance when camera access is denied.

**English**

> Camera access was denied. Allow camera access and try again, or ask your manager to record your attendance.

**Arabic**

> تم رفض إذن استخدام الكاميرا. اسمح باستخدام الكاميرا وحاول مرة أخرى، أو اطلب من مديرك تسجيل حضورك أو انصرافك.

For unavailable hardware, replace the permission-restoration instruction with suitable-device guidance while retaining manager assistance.

Employee recovery must never automatically call the manager correction endpoint.

