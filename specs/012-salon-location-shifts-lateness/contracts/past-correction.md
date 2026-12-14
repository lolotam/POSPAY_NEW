# Contract: Correct past attendance

Use [shared rules and authority](settings.md). Preserve [011 manager correction](../../011-salon-qr-attendance/contracts/manager-correction.md) for today, including its own authority and date test. A start yesterday and a finish today use the 011 finish operation. The historical endpoint never accepts a new time today.

## Requests

| Method | Request and response |
|---|---|
| GET /api/attendance/past-corrections | F. `branchId,userId?,from?,to?,cursor?`. Return scoped eligible staff, earliest eligible date, current local date, expected open ID when visible and matching correction history with effective and recording dates. |
| POST /api/attendance/past-corrections/preview | Read-only branch validation. Return a digest, authorised before/after results, effective times in branch zone and impacted dates. Do not reserve a window. |
| POST /api/attendance/past-corrections | B. Same request with `previewRevision`. Require key under `attendance.past.v1`. Return correction ID, kind, linked interval if any, recording time and resulting revisions. |

Common fields are `branchId,userId,kind,reason`. Require a trimmed 1–500 code-point reason. The three disjoint payloads are as follows.

| Kind | Additional fields | Transition |
|---|---|---|
| `clock_in` | `occurredAt` | Append after latest endpoint with no open interval. |
| `clock_out` | `occurredAt,expectedAttendanceId` | Close that still-open same-branch row only, no earlier than its start. |
| `visit` | `startAt,endAt` | Both earlier dates in range, strictly positive duration, no overlap at any branch. Add adjustment alone. |

Each supplied time must round-trip with its explicit offset in the current resolved branch zone. Reject nonexistent or future times. Verify the local date of **each supplied endpoint** in [today − lookbackDays, yesterday] after locks. Earlier preserved endpoints do not move. Recheck [every affected period](results.md#period-protection), including dates outside the requested gap.

## Commit and recovery

Apply 011 correction admission to the actor for confirmations. Bind preview to actor, subject, branch, kind, normalised request, policy version, current local date/zone, adjacent work, expected interval, impacted revisions and protection. Lock and recompute. Recheck grant and no-self before replay. Reject stale preview, wrong branch, overlap, unavailable range, revoked permission or protected period without changing history. Give a generic 409 for hidden conflicts.

For a single action reuse 011 window coordination with the real database recording instant, manual source and no key or token. Keep its immutable consumption and original endpoint. A whole adjustment consumes no QR window and never changes live status. Both paths write one correction, one transactional activity and one receipt. Private reason stays in restricted evidence. Before/after references support personal reports without exposing the recorder. Failed audit or receipt rolls back every write. A retained replay bypasses range and window checks only after current authorisation.
