# Contract: Issue a Branch Attendance QR

**Method**: `POST /api/attendance/display-token`  
**Handler**: `src/app/api/attendance/display-token/route.ts`

## Purpose

Issue or refresh the authenticated attendance challenge for one eligible branch. Sign with the exact purpose `attendance`.

## Authorization

Require:

- Authenticated company session.
- Existing active tenant-local user.
- Active account membership where applicable.
- Fresh `displayAttendanceQr` permission.
- Current station 1.9 branch access.
- An active branch and active parent activity in the current tenant. Require `isAttendanceEnabledFor(tenant/activity)` (FR-006) for issuance and refresh across all business types.

A display operator does not require an employee profile.

## Request

```json
{
  "branchId": "11111111-1111-4111-8111-111111111111"
}
```

Use a strict UUID schema.

Reject additional fields including duration, tenant, key, window boundaries and manual-code requests.

The server resolves the effective duration.

## Success

`200 OK`

```json
{
  "branch": {
    "id": "11111111-1111-4111-8111-111111111111",
    "code": "SAL-01",
    "name": "Salon One",
    "nameAr": "الصالون الأول"
  },
  "token": "<opaque-signed-attendance-challenge>",
  "serverNow": "2026-12-13T06:00:05.000Z",
  "window": {
    "start": "2026-12-13T06:00:00.000Z",
    "end": "2026-12-13T06:00:30.000Z",
    "seconds": 30
  }
}
```

`branch.nameAr` may be null.

```http
Cache-Control: private, no-store
Content-Type: application/json
```

Never return a manual code or alternative attendance representation.

## Issuance Semantics

1. Authenticate and commit the issuance allowance.
2. Reauthorize identity, membership, display permission and branch.
3. Lock tenant settings before branch settings.
4. Capture authoritative database time.
5. Reuse the current valid established window.
6. Otherwise establish the next aligned interval using the effective configured duration.
7. Sign the complete authenticated payload.
8. Return the actual issued duration and boundaries.

A changed configuration preserves the current unexpired window.

Multiple displays share the branch window.

Signing-key changes preserve its identity for personal consumption.

Do not persist issuance responses through station 1.10.

## Rate Limit

Twenty issuance attempts per tenant and local operator per 60 seconds.

Return a positive whole-second `Retry-After` when exhausted.

## Errors

| HTTP | Code | Handling |
|---|---|---|
| 400 | `INVALID_REQUEST` | Correct branch selection |
| 401 | `UNAUTHENTICATED` | Sign in again |
| 403 | `DISPLAY_FORBIDDEN` | Stop presentation |
| 403 | `BRANCH_FORBIDDEN` | Remove selection |
| 404 | `BRANCH_UNAVAILABLE` | Refresh eligible branches |
| 429 | `RATE_LIMITED` | Wait for reported interval |
| 503 | `SIGNING_UNAVAILABLE` | Hide QR and retry safely |
| 503 | `CLOCK_UNAVAILABLE` | Hide QR |
| 503 | `SERVICE_UNAVAILABLE` | Stop presentation until recovery |

All errors use `Cache-Control: private, no-store`.

Foreign branch identifiers reveal no foreign metadata.

## Display Behavior

Show branch name, branch code, QR and remaining validity.

Render locally without external image services.

Use authoritative remaining validity with conservative monotonic elapsed-time accounting.

Clear the previous QR immediately on branch change.

Discard delayed responses belonging to previous selections or invalidated presentation sessions.

Clear at expiry even when refresh fails.

Revalidate after visibility restoration.

Present no employee identities, attendance records, management controls, account menus, chat or unrelated notifications.

Operator branch selection and configuration remain outside active presentation.

Do not display raw token text or a transferable short code.

