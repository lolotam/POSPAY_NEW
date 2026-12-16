# Contract: Checked QR Clock In and Clock Out

**Existing operation** `POST /api/attendance/clock` in `src/app/api/attendance/clock/route.ts`. Inherit [011 clock](../../011-salon-qr-attendance/contracts/clock.md) including strict action union, optional key, status codes, signed QR, response, no-store and independent scan limiter. Apply [common rules](settings.md#shared-http-rules) to new behaviour.

All business types follow one rule. `authorizeAttendance` checks `isAttendanceEnabledFor({ tenantId, activityId })` against the verified branch activity, including on replay. Every new QR Clock In and Clock Out requires a passing geofence. Missing configuration never exempts a branch.

## Request delta

This explicitly supersedes 011 FR-054 and its rejection of coordinates **only for a new QR action**. Keep the same `AQ1` token with `v: 1`, `purpose: 'attendance'`, `kid`, `tenantId`, `branchId`, `windowStart`, `windowEnd` and `windowSeconds`. The only new input is a nested transient `reading`. Never accept top-level coordinates, an effective action time, employee, client distance, radius or verdict.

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

Keep `AttendanceScanner.tsx` responsible for camera decoding. In `src/app/c/[slug]/attendance/page.tsx` bind one fix to the confirmed branch, action and scan. Use `src/components/attendance/submission.ts` to keep the original key and reading-free body in volatile `pending` state. Attach the fix only to the first network request. A lost response must never leave a serialized reading in `Submission.body`. Map `OUTSIDE_AREA` before the generic 403 handler.

## Single punch policy

`POST /api/attendance/clock` continues to call `clock()` in `src/lib/attendance/clock.ts`. The geofence MUST run inside the existing `validatePunch(ctx)` in `src/lib/attendance/punch-policy.ts` for both actions. No second punch entry point, route-level policy or independent write path.

- For the geofence keep `Intent` (`session`, `actorId`, `subjectId`, `branchId`, `action`, plus QR `token` or manual `occurredAt?`). Narrow only the `PunchContext` combination `source: 'qr'`, `stage: 'write'` to add `reading?: { latitude: number; longitude: number; accuracyM: number; observedAt: string }` alongside `tx` and `onVerified: (evidence: Evidence) => void`. Use a strict object with finite numbers and an offset-bearing ISO instant. Absence must reach the policy so it can refuse any fresh QR write without a reading. All other combinations exclude `reading`. Neither area nor version comes from the client.
- Extend `Evidence` with `areaVersion: number | null`. On a passed check return the locked positive `attendance_areas.version` through `onVerified` exactly once. Return null only for manual writes. Legacy QR rows remain unchanged. Keep `windowStart`, `windowEnd`, `windowSeconds`, `timeZone`, `occurredAt`, `recordedAt`, `signingKeyId` and `tokenVersion`. Never return a sample. A refusal returns `Refusal` without calling `onVerified`.

## Server order

1. Extend both strict `clockSchema` variants in `src/lib/validation/schemas/attendance.ts`. Map invalid nested evidence to `LOCATION_INVALID` and other shape errors to `INVALID_REQUEST`. Separate `reading` from the parsed QR input before constructing the shared intent. Resolve the actor, then run `validatePunch` at `admit` (`admitAttendance(session, 'attendance-scan')` in its own transaction). Inside `withTenantTransaction` run `authorize` via `authorizeAttendance(tx, ctx)` and recheck actor and membership before reservation.
2. Keep `runIdempotentWrite` and the optional key. For keyed QR use `hashRequest('attendance.clock.v1', routeResources, body)` with the original parsed `action`, `branchId`, `token` and, only for exit, `expectedAttendanceId`. Resources contain `branchId` and the exit ID only when present. Exclude `reading` from both. On a committed match, `authorizeReplay` checks stored resource, branch, expected ID and scope. Stage `replay` rechecks `authorizeAttendance` and `hasRecordedEndpoint`. Recover even pre-upgrade success without signing, window, area or reading checks. Changed intent cannot recover it. Without a retained token refresh personal status.
3. Only the new-write callback (also used without a key) passes `reading` at stage `write`. Recheck `authorizeAttendance`, then `verifyToken(ctx.token, { tenantId, branchId })` and `validateWindow(tx, tenantId, branchId, claims, subjectId)`. Preserve the [lock order](../data-model.md#atomic-transitions-and-derived-results). For both actions read the tenant/branch area under the same branch lock used by saves. Use the post-lock `recordedAt` from `validateWindow`. Scans never establish, advance or extend a window. Manual assistance uses `coordinateWindow` and no geofence.
4. For every new QR punch, inside `validatePunch` before `onVerified`, require finite coordinates in the area contract ranges, `0 < accuracyM <= 50` and `-30 s <= recordedAt − observedAt <= 30 s` (owner decision 2026-12-16: a phone clock up to 30 s ahead is tolerated; refuse only a non-finite age, an age below -30 s or an age above 30 s). Use radians, the shortest longitude delta and great-circle distance `2 × 6371008.8 m × asin(sqrt(clamp(h,0,1)))` where `h = sin²(Δlat/2) + cos(lat1) cos(lat2) sin²(Δlon/2)`. Compare unrounded distance ≤ radius. Do not add accuracy or an epsilon.
5. Only verified evidence reaches `transition`. Retain checks for reuse, expected open ID, same branch and chronology. Commit `attendance_records`, `attendance_window_consumptions.area_version` and any receipt atomically. Keep the 011 response unchanged. A failed write raises `AbortWrite` through `runIdempotentWrite` and rolls back even without a key. The separate admission count survives. Never expose a reading in diagnostics, URLs, traces, caches, analytics, audits, responses or retry hashes.

## Refusal and recovery

Missing permission, no fix or device failure is a translated local retry or manager path. Map missing/invalid sample to 400 `LOCATION_REQUIRED` / `LOCATION_INVALID`, quality or age to 409 `LOCATION_ACCURACY` / `LOCATION_TIME`, missing area to 409 `AREA_UNSET`, outside to 403 `OUTSIDE_AREA`. Retain 011 expiry, stale interval and consumed-window errors. Leave open state and window untouched on failure. Display no configured coordinates. Never describe a pass as proof against false device data.
