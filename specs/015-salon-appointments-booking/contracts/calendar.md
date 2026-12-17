# Contract: Calendar and competing writers

Proposed Q6–Q8 rules. A calendar check cannot replace the [database invariant](../data-model.md#reservation).

## Time and range

Resolve `scheduled_date + scheduled_time` in the current tenant IANA zone using the round-trip technique of `src/lib/attendance/roster-time.ts`. Do not parse in browser or database session time. Reject an invalid zone or spring gap. On an ambiguous time return 409 `OFFSET_REQUIRED` with valid offsets and require a verified choice. A supplied invalid offset gives 400. Store the selected local label, signed offset, zone and resolved instant together. Later zone edits never shift a reservation. Re-preview a move using the current tenant zone.

For line i, use duration Dᵢ from the item and buffer Bᵢ from the service default. Finish = start + ΣDᵢ elapsed minutes. Release = finish + ΣBᵢ elapsed minutes. Reserve `[start, release)`. Compare both intervals using `other.start < release AND start < other.release`. Touching endpoints are valid. Never round down, discard seconds from an existing instant or split at midnight.

Build branch-day bounds from consecutive local midnights using `resolveEffectiveTimeZone` (branch, then tenant). Handle a 23/25-hour day. Include carry-in reservations by intersection and show date changes. A slot ending at midnight does not touch the next day. Use captured occurrence zone for its working-date interpretation.

## Availability

1. Require one `attendance_occurrences` row with matching tenant, staff and branch, `cancelled_at IS NULL`, published and `starts_at <= start AND ends_at >= release`. Search by instants including previous-day shifts. Reject missing or ambiguous coverage. Do not join adjacent shifts, borrow grace minutes, infer hours from check-in or use a shift definition alone.
2. Check `approvedCoverage` for the occurrence working date and every branch calendar date intersecting the half-open reservation including cleanup. Use tenant and staff across all branches. Include overlap with an active claim's bound occurrence by absolute interval, even when the recorded branch zone differs. Join `leave_dates.active` to `leave_requests.state='approved'` by tenant and request. Pending, withdrawn, rejected and cancelled coverage does not block. Never disclose HR details.
3. Check other blocking reservations tenant-wide, excluding only the verified move target. Recheck after waiting. Check failure rolls back the entire mutation. Direct writes must still face A1.

## Reverse direction

Use [atomic transition order](../data-model.md#atomic-transition-order) and fresh READ COMMITTED statements. No application path takes an appointment lock before user locks.

| Writer | Required result |
|---|---|
| `decideLeave` approval | After `startLeaveChange` and existing authority, coverage and payroll checks, compare proposed days and bound intervals against the employee's still-live bookings everywhere before debit, activation or notices. Use the same working-date, touched-day and interval tests. If any collide return 409 `BOOKING_DEPENDENCY`, preserving pending state. Pending transfer follows 4.9 current-branch approval. Cancellation of approved leave retains recorded coverage authority. |
| `writeRoster` | Under existing period/user locks evaluate affected staff's live reservations against the projected post-change occurrences and approved dates before any cancellation/replacement. Reject stranding a reservation or creating new leave conflict. Allow equivalent full replacement. Preserve `periodsProtected`, leave bindings and past correction rules. |
| User scope transfer | In `src/app/api/users/[id]/scope/route.ts` lock affected users in the common order before grant replacement. If transfer commits first, a waiting old-branch booking fails fresh eligibility. If booking commits first, transfer remains possible and existing reservation stays in its recorded branch. Derive `needsResolution` from current eligibility on read. Never silently move or release. |
| Deactivation or lost eligibility | Deny new assignments. Flag retained commitments in authorised history. Permit authorised resolution without requiring the old performer to regain eligibility. |
| Payroll | Booking uses shared `lockAttendancePeriods`, payroll uses exclusive `lockPayrollPeriods`. Do not write attendance, overtime, salary slips, runs or period facts. Q7 has no booking freeze. Keep 4.8 `periodsProtected` and 4.9 `employeePeriodsProtected` separate. A linked slip in processing/completed protects the employee for the run month under 4.9. |

For reverse HR checks live means a blocking status with release after the database clock, including any outstanding cleanup after completion. Exclude elapsed reservations from reverse checks so a past HR correction still follows its existing rules. A1 remains enforced historically. Prevent new conflicts without exposing customer information to HR. A release that wins the common lock is visible to the next writer. An HR refusal before a later release requires a deliberate new attempt.
