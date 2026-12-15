# Contract: Manager Attendance Correction

**Methods**: `GET /api/attendance/manager-correction`, `POST /api/attendance/manager-correction`  
**Handler**: `src/app/api/attendance/manager-correction/route.ts`  
**Story**: US6 — Priority P2  
**Decision**: Approved by PM, 2026-12-13  
**Historical bound**: Current business day only

## Purpose

Allow an authenticated manager to record a missing Clock In or Clock Out for another eligible employee.

This operation supports camera denial, camera failure and equivalent circumstances requiring manager assistance.

It creates a missing endpoint. Existing endpoint evidence cannot be edited, deleted or replaced.

Earlier-business-day corrections are excluded from station 4.7 and deferred to 4.8/4.9 attendance reporting and payroll follow-up.

No attendance code, QR challenge, camera operation or uploaded image is accepted.

## Authorization

Require on every request:

- Authenticated company session.
- Existing active tenant-local recorder.
- Active, unambiguous membership for an account-backed recorder.
- Fresh `manageEmployees` decision using `src/lib/auth/require-fresh-permission.ts`.
- Successfully resolved station 1.9 scope.
- Current access to each offered or selected active branch of an active parent activity in the current tenant. Require `isAttendanceEnabledFor(tenant/activity)` (FR-006) for selection, writes and replay across all business types.

Require for every selected employee:

- Existing active local user in the current tenant.
- Active `employee_profiles.employment_status`.
- Active, unambiguous membership where account-backed.
- Authorization to work at the selected branch under station 1.9.
- A local user ID different from the authenticated recorder.

The manager does not require an employee profile, `displayAttendanceQr`, a POS profile or a cashier shift.

A display operator without `manageEmployees` cannot use this operation.

Resolve the recorder independently of the submitted employee identifier.

Never provision or link employees.

Use authenticated tenant wrappers and explicit tenant predicates.

## Shared Business Timezone

Use `resolveEffectiveTimeZone` from `src/lib/utils/date-format.ts:48`.

```ts
const effectiveTimeZone = resolveEffectiveTimeZone({
  branchTimeZone: branch.timezone,
  tenantTimeZone: tenant.timezone,
})
```

Use the authorized branch's configured valid timezone. Otherwise use the tenant timezone.

The existing resolver provides station 1.7 IANA validation and deterministic final fallback behavior.

Both GET and POST use the same existing resolver as employee QR Clock In and Clock Out.

Client-supplied timezone, calendar date and device settings cannot determine authorization.

## GET — Correction Selection

### Request

| Query | Purpose |
|---|---|
| No parameters | Return authorized active branches with attendance enabled under FR-006 |
| `branchId` | Return eligible employees for that authorized branch |
| `branchId` and `employeeUserId` | Return permitted action and applicable expected interval ID |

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

`timeZone` contains the resolved effective timezone for each authorized branch.

A resolved empty branch scope returns an empty list.

Unresolved scope fails closed.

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

Omit salaries, employment documents, role details, payroll fields, unselected attendance and correction history.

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

Derive `serverNow` from authoritative database time.

Derive `businessDate` from `serverNow` in the resolved effective timezone.

When no interval is open, return `allowedActions: ["clock_in"]` and `expectedAttendanceId: null`.

When an open interval exists at another branch, return `allowedActions: []`, `expectedAttendanceId: null` and `reason: "ASSISTANCE_REQUIRED"`.

Do not disclose another branch's identifier, interval identifier or timestamps.

The selection response does not reserve an interval, freeze the current date or guarantee a subsequent write.

Revalidate all conditions on POST.

## POST — Record a Missing Action

### Headers

```http
Content-Type: application/json
Idempotency-Key: 11111111-2222-4333-8444-555555555555
```

Require a single valid UUID idempotency key.

Generate a new UUID per deliberate correction and retain the key for an identical retry.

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
| `occurredAt` | Optional valid RFC 3339 instant with `Z` or explicit numeric UTC offset |

Reject:

- Missing, null, blank or overlength reasons.
- Invalid Unicode text or embedded NUL.
- Invalid calendar values or timezone-less timestamps.
- Unknown fields.
- `tenantId`, `recordedBy`, `recordedAt`, `source`, `token`, signing details, duration, coordinates, images and alternative codes.
- Caller-supplied `timeZone`, `branchTimeZone`, `tenantTimeZone` or `businessDate`.
- Supplied employee identifiers equal to the authenticated recorder.

Use the normalization and Unicode code-point rules in `data-model.md` §3.

Never infer the correction action by toggling state.

### Effective-time bound

**Approved PM decision, 2026-12-13**

Backdating is allowed only within the current business day.

The business day is the Gregorian local calendar date beginning at midnight in the effective timezone returned by the shared resolver.

For a new mutation, capture PostgreSQL `clock_timestamp()` after blocking locks.

Use that instant as `recordedAt`.

If `occurredAt` is omitted, use `recordedAt` as the effective instant.

Require:

```text
occurredAt <= recordedAt

localDate(occurredAt, effectiveTimeZone)
  = localDate(recordedAt, effectiveTimeZone)

occurredAt >= latest effective endpoint
  when previous attendance exists
```

For Clock Out also require:

```text
occurredAt >= clockInAt
```

Apply the following outcomes after authorization.

| Condition | Outcome |
|---|---|
| Effective instant equals recording instant | Eligible |
| Earlier instant on current business day | Eligible when chronological |
| First instant of current business day | Eligible when chronological |
| One representable instant before current business day | `422 CORRECTION_OUTSIDE_BUSINESS_DAY` |
| Earlier local business date within the preceding 24 hours | `422 CORRECTION_OUTSIDE_BUSINESS_DAY` |
| Future instant on current or later local date | `422 CORRECTION_IN_FUTURE` |
| Earlier than latest effective endpoint | `409 INVALID_CHRONOLOGY` |
| Clock Out preceding Clock In | `409 INVALID_CHRONOLOGY` |
| Yesterday's open interval closed with today's valid instant | Eligible |
| Lock wait crosses midnight | Evaluate against post-lock recording time |
| Committed authorized replay after midnight | Return original committed evidence |

Use actual instants for chronological comparisons.

An explicit offset identifies the supplied instant. The resolved business timezone determines its calendar date irrespective of the supplied offset.

Do not compare UTC date prefixes, apply a rolling 24-hour allowance, use client-local dates or trust a previous GET response.

### Calendar example

The tenant uses `Asia/Kuwait`. The selected branch uses `Asia/Dubai`.

```text
recordedAt = 2026-12-12T20:05:00Z
occurredAt = 2026-12-12T19:59:59Z
```

| Effective timezone | Recording local date | Effective local date | Result |
|---|---|---|---|
| `Asia/Dubai` | 2026-12-13 | 2026-12-12 | Reject |
| `Asia/Kuwait` through null branch fallback | 2026-12-12 | 2026-12-12 | Eligible when chronological |

The same pair of instants demonstrates why branch precedence must apply to the business-date comparison.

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

Derive local date, time and offset from `occurredAt` in the resolved timezone.

Return only confirmed committed evidence.

Omit reason, recorder account identity, employee profile and signing information.

All responses use:

```http
Cache-Control: private, no-store
```

## Transaction and Concurrency

1. Authenticate and validate request structure and required key.
2. Resolve the existing local recorder.
3. Commit the independent recorder-specific correction allowance.
4. Enter the authenticated tenant transaction.
5. Lock participating user rows in deterministic order, including the subject.
6. Revalidate recorder identity, membership, `manageEmployees`, branch scope, employee eligibility, active branch and parent activity, and attendance enablement under FR-006.
7. Reserve the key or authorize a completed result through station 1.10.
8. For new writes, lock applicable settings and attendance state.
9. Obtain current authorized branch and tenant timezone candidates.
10. Capture authoritative recording time.
11. Resolve the effective timezone using the existing resolver.
12. Establish or reuse the current coordinated submission window without generating a QR.
13. Validate effective time, current business date, chronology, personal consumption and requested transition.
14. Insert or conditionally close the interval.
15. Insert one immutable manual consumption.
16. Await `logActivityTx` on the same transaction.
17. Complete the successful retry reservation.
18. Commit all effects together.

Use the same transition service, subject serialization, conditional closure and database uniqueness guarantees as QR attendance.

A correction cannot bypass an already consumed window.

Independent employees may act in the same branch window.

Manual evidence:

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

Await the call using the attendance transaction.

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

Preserve application timestamp precision consistently in audit and response serialization.

An activity-log insertion failure aborts the entire attendance transaction.

Never use `logActivity`, an independent audit transaction or an exception handler that suppresses audit failures.

Never emit reasons through generic diagnostics or analytics.

## Idempotency and Recovery

Use operation scope `attendance.manager-correction.v1`.

Bind the reservation to:

- Tenant.
- Authenticated local recorder.
- Applicable membership.
- Authorized branch.
- Employee subject.
- Explicit action.
- Expected interval when applicable.
- Normalized mandatory reason.
- Explicit effective instant or an explicit representation of its omission.

Use `hashRequest` over the canonical validated request.

Do not replace omitted time with a newly generated timestamp before hashing.

Persist successful response, interval resource ID and actual branch.

Use `authorizeReplay` to verify stored branch, resource, subject, current recorder permission, memberships and eligibility.

An identical committed authorized retry returns the original result with:

```http
Idempotent-Replay: true
```

Successful replay:

- Preserves original business-date evidence.
- Does not reapply the current business-date bound.
- Does not insert another consumption.
- Does not create another activity-log entry.
- Does not change the original reason or effective time.

A changed request under the same retained actor key returns `422`.

Another actor cannot obtain the stored result.

After an uncertain outcome, retain the identical request and key in volatile memory only. Offer identical retry and authenticated selection refresh.

Never queue an automatic correction or submit an opposite action.

## Rate Limit

Ten attempts per tenant and authenticated local recorder per 60-second period.

Use category `attendance-correction`.

Changing employee or branch does not reset the allowance.

GET does not consume the correction-write allowance.

Return a positive whole-second `Retry-After` on `429`.

Limiter failure returns `503`.

The independently committed admission counter survives rejected mutations.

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
| 403 | `CORRECTION_FORBIDDEN` | Missing manager permission or self-correction |
| 403 | `BRANCH_FORBIDDEN` | Branch outside current scope |
| 403 | `SCOPE_UNAVAILABLE` | Authorization cannot be resolved |
| 403 | `REPLAY_FORBIDDEN` | Stored result no longer authorized |
| 404 | `BRANCH_UNAVAILABLE` | Missing, inactive, foreign or unsuitable branch |
| 404 | `EMPLOYEE_UNAVAILABLE` | Missing, foreign, inactive or ineligible employee |
| 409 | `WINDOW_ALREADY_USED` | Personal submission window consumed |
| 409 | `ALREADY_CLOCKED_IN` | Subject already has an accessible open interval |
| 409 | `NO_OPEN_ATTENDANCE` | No interval available to close |
| 409 | `ATTENDANCE_CHANGED` | Expected interval stale or no longer open |
| 409 | `BRANCH_MISMATCH` | Accessible interval belongs to a different branch |
| 409 | `ASSISTANCE_REQUIRED` | Open interval cannot be safely disclosed or operated on |
| 409 | `INVALID_CHRONOLOGY` | Effective instant precedes existing attendance evidence |
| 422 | `CORRECTION_OUTSIDE_BUSINESS_DAY` | Earlier effective business date |
| 422 | `CORRECTION_IN_FUTURE` | Effective instant exceeds authoritative recording time |
| 422 | `IDEMPOTENCY_CONFLICT` | Retained key reused with changed intent |
| 429 | `RATE_LIMITED` | Correction allowance exhausted |
| 503 | `REQUEST_IN_PROGRESS` | No recoverable completed result yet |
| 503 | `CLOCK_UNAVAILABLE` | Authoritative time cannot be established |
| 503 | `SERVICE_UNAVAILABLE` | Limiter, persistence or transactional audit failure |

Future-instant rejection takes precedence over a different-date rejection.

After authorization and time validation, existing personal consumption takes precedence over ordinary duplicate-transition conflicts.

Do not expose inaccessible employee or attendance details.

## Interface Requirements

Provide a separate manager-only correction form.

The form must:

- Load scoped branches and eligible employees.
- Clear employee and interval state after branch changes.
- Discard stale selection responses.
- Require deliberate action selection and confirmation.
- Require a reason and display the maximum length.
- Identify the resolved business timezone and business date.
- Default to server-now behavior.
- Restrict backdating to the current displayed business date.
- Reject nonexistent local times.
- Resolve ambiguous local times through explicit offset selection.
- Display effective and recording times after success.
- Refresh date and selection state after date-bound rejection.
- Support identical retry and refresh.
- Use Arabic RTL and English LTR translations.

Server validation remains authoritative.

The employee scanner must display translated guidance when camera access is denied.

**English**

> Camera access was denied. Allow camera access and try again, or ask your manager to record your attendance.

**Arabic**

> تم رفض إذن استخدام الكاميرا. اسمح باستخدام الكاميرا وحاول مرة أخرى، أو اطلب من مديرك تسجيل حضورك أو انصرافك.

For unavailable hardware, replace permission-restoration instructions with suitable-device guidance while retaining manager assistance.

Employee recovery must never automatically call the manager correction endpoint.

