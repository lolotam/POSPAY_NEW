# Contract: Checked QR Clock In and Clock Out

**Existing operation** `POST /api/attendance/clock` in `src/app/api/attendance/clock/route.ts`. Inherit [011 clock](../../011-salon-qr-attendance/contracts/clock.md) including strict action union, optional key, status codes, signed QR, response, no-store and independent scan limiter. Apply [common rules](settings.md#shared-http-rules) to new behaviour.

## Request delta

This explicitly supersedes 011 FR-054 and its rejection of coordinates **only for a new checked QR action**. Keep the same signed token and version. The only new input is a nested transient `reading`. Never accept top-level coordinates, an effective action time, employee, client distance, radius or verdict.

```json
{
  "action": "clock_out",
  "branchId": "11111111-1111-4111-8111-111111111111",
  "expectedAttendanceId": "22222222-2222-4222-8222-222222222222",
  "token": "<opaque-challenge>",
  "reading": {
    "latitude": 29.37,
    "longitude": 47.98,
    "accuracyM": 18,
    "observedAt": "2026-12-14T13:59:48.000Z"
  }
}
```

For `clock_in` omit `expectedAttendanceId`. The browser explains the check before requesting a single position on a deliberate action. Use zero maximum age and a cancellable single-fix acquisition. Release the location subscription immediately on the first fix, error, timeout, cancellation, visibility loss or unmount. Ignore any late callback and discard the sample on every exit. No continuous tracking. Never request location for display, status, replay or manual assistance.

## Server order

1. Validate the strict envelope, allowing absence of `reading` only until the replay lookup. Apply 011 admission and reauthorise tenant, actor, subject and target. Preserve `attendance.clock.v1` and the 011 canonical hash of action, token, branch and expected interval. The signed challenge remains the 011 evidence for FR-033. The transient sample is an admission condition on a new transition, never a replacement of recorded evidence. Omit it from retries. A replay returns the original receipt and can never record or validate a second location. Never store a hash of employee location.
2. A committed match can be recovered without a sample after QR expiry, including pre-upgrade receipts. A missing sample on a new reservation fails and rolls back. Refresh personal status when the token is no longer in volatile memory. A changed QR or expected interval cannot recover another result.
3. Authenticate the challenge and intended branch. Lock current area and 011 coordinated window and open state. Capture database time after locks. Verify the signed window, same-branch transition and personal consumption independently. Never wait for a fresh window or extend the challenge.
4. Require finite coordinates in the area contract ranges, `0 < accuracyM <= 50` and `0 <= recordedAt − observedAt <= 30 s`. Use radians, the shortest longitude delta and great-circle distance `2 × 6371008.8 m × asin(sqrt(clamp(h,0,1)))` where `h = sin²(Δlat/2) + cos(lat1) cos(lat2) sin²(Δlon/2)`. Compare unrounded distance ≤ radius. Do not add accuracy or an epsilon.
5. Commit 011 transition, QR consumption carrying positive `area_version` and receipt together. Return the unchanged 011 branch, status, interval and local endpoint DTO. No raw evidence in logs, traces, URLs, storage, crash reports, analytics or error bodies.

## Refusal and recovery

Missing permission, no fix or device failure is a translated local retry or manager path. Map missing/invalid sample to 400 `LOCATION_REQUIRED` / `LOCATION_INVALID`, quality or age to 409 `LOCATION_ACCURACY` / `LOCATION_TIME`, missing area to 409 `AREA_UNSET`, outside to 403 `OUTSIDE_AREA`. Retain 011 expiry, stale interval and consumed-window errors. Leave open state and window untouched on failure. Display no configured coordinates. Never describe a pass as proof against false device data.
