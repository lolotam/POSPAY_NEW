# Contract: Clock In and Clock Out

**Method**: `POST /api/attendance/clock`  
**Handler**: `src/app/api/attendance/clock/route.ts`

## Purpose

Perform one explicit QR attendance transition for the authenticated employee.

Privileged manager correction is defined separately in [manager-correction.md](./manager-correction.md).

## Authorization

Require an authenticated company session, existing active local user, applicable active membership, active employee profile, current branch scope and an active tenant-owned branch with an active parent activity. Require `isAttendanceEnabledFor(tenant/activity)` (FR-006) for every business type, including replay authorization.

No display, HR-management, cashier or POS assignment permission is required.

The authenticated employee is always the attendance subject and recorder.

## Headers

```http
Content-Type: application/json
Idempotency-Key: 11111111-2222-4333-8444-555555555555
```

Generate a distinct UUID for every deliberate operation.

Preserve station 1.10 optional-header behavior.

Invalid, empty or repeated header values return `400`.

## Requests

### Clock In

```json
{
  "action": "clock_in",
  "branchId": "11111111-1111-4111-8111-111111111111",
  "token": "<opaque-signed-attendance-challenge>"
}
```

### Clock Out

```json
{
  "action": "clock_out",
  "branchId": "11111111-1111-4111-8111-111111111111",
  "expectedAttendanceId": "22222222-2222-4222-8222-222222222222",
  "token": "<opaque-signed-attendance-challenge>"
}
```

Use a strict discriminated union.

Clock Out requires `expectedAttendanceId`. Clock In rejects it.

Require valid UUID identifiers and a non-empty signed token of at most 2048 characters.

Reject additional fields, including employee identifiers, substitute actors, tenant identifiers, timestamps, timezone, business date, source, recorder, reason, coordinates, duration, manual codes and images.

The only accepted attendance evidence is the authenticated QR challenge.

## Success

`200 OK`

```json
{
  "id": "22222222-2222-4222-8222-222222222222",
  "action": "clock_in",
  "status": "clocked_in",
  "branch": {
    "id": "11111111-1111-4111-8111-111111111111",
    "code": "SAL-01",
    "name": "Salon One",
    "nameAr": "الصالون الأول"
  },
  "recordedAt": "2026-12-13T06:00:12.500Z",
  "localDate": "2026-12-13",
  "localTime": "09:00:12.500",
  "timeZone": "Asia/Kuwait",
  "offsetMinutes": 180
}
```

Clock Out returns the same interval ID, `action: "clock_out"` and `status: "clocked_out"` with end evidence.

`branch.nameAr` may be null.

All responses use:

```http
Cache-Control: private, no-store
```

## Business Date and Endpoint Evidence

**PM decision, 2026-12-13**

Obtain timezone candidates from the authorized branch and tenant.

Reuse the existing `resolveEffectiveTimeZone({ branchTimeZone, tenantTimeZone })` exported by `src/lib/utils/date-format.ts`.

Use the configured valid branch timezone, otherwise the tenant timezone, with existing resolver validation and fallback behavior.

For every new QR Clock In or Clock Out:

```text
occurredAt = recordedAt = authoritative database instant

timeZone = resolved effective timezone

localDate = Gregorian date of recordedAt in timeZone
localTime = wall-clock time of recordedAt in timeZone
offsetMinutes = applicable UTC offset at recordedAt
```

Resolve independently for each new endpoint.

Preserve previously recorded Clock In evidence when closing an interval.

Employee QR actions cannot supply an earlier effective time.

A Clock Out after local midnight can close an interval opened on an earlier business day.

QR validity uses authenticated absolute window boundaries. A local date transition never resets the window or permits a second consumption.

Committed authorized replays return original stored calendar evidence.

## Request Identity and Replay

Use operation scope `attendance.clock.v1`.

Bind the reservation to:

- Tenant.
- Local user.
- Applicable membership ID.
- Confirmed branch.
- Expected attendance ID when applicable.
- Canonical action, resources and complete QR evidence through the request fingerprint.

Persist request hash, successful response, attendance resource ID and actual branch.

Exclude complete challenges, signing material, correction details and employee profile data from stored response bodies.

An identical authorized replay returns:

```http
Idempotent-Replay: true
```

Reauthorize persisted branch and interval before disclosure.

Refresh current personal status separately because another transition may have occurred since the original success.

An otherwise eligible same-actor request changing retained intent, QR, branch or expected attendance ID returns `422`.

Never expose the stored result to another actor.

## Verification Order

1. Authenticate the company session and validate request structure.
2. Resolve the active local actor and applicable membership.
3. Commit the actor-specific scan allowance.
4. Start the protected attendance transaction and acquire participating user locks.
5. Revalidate current identity, employment, branch scope, active branch and parent activity, and attendance enablement under FR-006.
6. Reserve the idempotency key or authorize an existing result.
7. For a new write, authenticate the challenge and require the exact signed purpose `attendance`.
8. Verify tenant and intended branch.
9. Lock branch-window and attendance state in the order defined in `data-model.md` §9.
10. Obtain current authorized timezone candidates and capture authoritative recording time.
11. Resolve the effective timezone using the existing shared resolver.
12. Verify signed duration, boundaries and established window.
13. Enforce personal consumption and requested transition across both sources.
14. Construct effective calendar evidence.
15. Commit interval, QR consumption and applicable successful response together.

## Persistence

```text
source = 'qr'
user_id = authenticated employee
recorded_by = authenticated employee
reason = NULL
occurred_at = recorded_at = authoritative database instant
signing_key_id = verified key identifier
token_version = verified supported version
```

The manager correction path cannot change this evidence.

## Transition Rules

| Condition | Outcome |
|---|---|
| Valid Clock In without an open interval | Insert one interval and one QR consumption |
| Accessible open interval and another Clock In | Refuse duplicate |
| Valid Clock Out for expected open interval | Close once and insert one QR consumption |
| Expected open interval manually opened | Close when eligible |
| No open interval | Refuse Clock Out |
| Changed expected interval | Refuse stale target |
| Wrong branch | Refuse without switching branches |
| Personal window consumed by QR or manual action | Refuse either action |
| Different eligible employee | Evaluate independently |
| Authorized identical replay | Return original result |
| Uncommitted request after expiry | Require fresh scan |
| Inaccessible open interval | Return assistance without hidden details |

After challenge validity and branch authorization, existing personal consumption takes precedence over ordinary duplicate-transition conflicts.

Never disclose inaccessible interval identifiers, branches or timestamps.

## Rate Limit

Twelve scan attempts per tenant and local employee per 60 seconds.

Return a positive whole-second `Retry-After` with `429`.

Limiter failure returns `503`.

Rejected operations retain their admission counter and leave attendance evidence unchanged.

## Errors

```json
{
  "error": "Attendance window already used",
  "code": "WINDOW_ALREADY_USED"
}
```

| HTTP | Code |
|---|---|
| 400 | `INVALID_REQUEST` |
| 400 | `INVALID_IDEMPOTENCY_KEY` |
| 400 | `INVALID_QR` |
| 401 | `UNAUTHENTICATED` |
| 403 | `ATTENDANCE_INELIGIBLE` |
| 403 | `BRANCH_FORBIDDEN` |
| 403 | `REPLAY_FORBIDDEN` |
| 404 | `BRANCH_UNAVAILABLE` |
| 409 | `QR_EXPIRED` |
| 409 | `QR_NOT_CURRENT` |
| 409 | `WINDOW_ALREADY_USED` |
| 409 | `ALREADY_CLOCKED_IN` |
| 409 | `NO_OPEN_ATTENDANCE` |
| 409 | `ATTENDANCE_CHANGED` |
| 409 | `BRANCH_MISMATCH` |
| 409 | `ASSISTANCE_REQUIRED` |
| 409 | `INVALID_CHRONOLOGY` |
| 422 | `IDEMPOTENCY_CONFLICT` |
| 429 | `RATE_LIMITED` |
| 503 | `REQUEST_IN_PROGRESS` |
| 503 | `SIGNING_UNAVAILABLE` |
| 503 | `CLOCK_UNAVAILABLE` |
| 503 | `SERVICE_UNAVAILABLE` |

Normalize station 1.10 responses while preserving status and replay semantics.

Use generic `INVALID_QR` for malformed, unsupported or incorrectly authenticated challenges.

Diagnostic detail remains server-side.

## Interrupted Submissions

Offline status before submission prevents the request.

A lost response produces an uncertain outcome.

Keep the original request and key only in volatile memory while recovery remains possible.

Offer identical retry and authenticated status refresh.

Never automatically submit the opposite action.

Never persist or queue attendance challenges.

## Camera Failure

Camera denial, unavailability and decoder failure are client-side recovery states.

No clock or correction request is issued automatically.

Offer translated retry, permission guidance, suitable-device guidance and personal status refresh.

Camera denial and unavailability must explicitly direct the employee to ask their manager to record attendance.

Manual codes, pasted challenges and image uploads remain unavailable.

The manager uses a separate authenticated interface under their own identity.

