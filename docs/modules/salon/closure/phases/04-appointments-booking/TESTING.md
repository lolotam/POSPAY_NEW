# SAL-P04-CLEAN · TESTING

## 2026-12-29 - Main 6b789bd3

Booking fixtures passed 29/29 after three initial cleanup timeouts. No change to the 5000 ms limit. See the [test ledger](../../SALON-TESTING.md).

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

04.01–04.05 in the [field guide](../../SALON-TESTING-AND-FIXING.md). Calendar 28, work-order 1 and booking 8 passed. First invalid DB target due to mixed-case scratch name was corrected before rerun. Negative control 1 and restored 8 counted separately. Booking concurrency included 100 competing pairs on PostgreSQL. T105 reached the preview form offline without sending the POST. After the isolated Chromium context reconnected over loopback it passed in 42.7 s, including 503 recovery. See `executionEvidence.phases.SAL-P04-CLEAN` in the trace for matching receipts. File overlap does not prove manual cases.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

Path evidence 19/19 (100.0%) across earlier runs. Every phase path has at least one historical pass. This does not establish correctness on an integrated candidate. [Run boundaries](../../SALON-TESTING.md).

Walk buffer edits on existing bookings, no POS link before arrival, shift publication, commission after sale and custom manager rights. Repeat move and cancel in both locales.

Initial 29 fixture failures. Repaired · 37 pass / 0 fail / 0 skipped. Negative exclusion control · 1 pass / 0 fail / 0 skipped. Restored · 8 pass / 0 fail / 0 skipped.

Use [controlled environments](../../SALON-TESTING.md). Seed separate disposable companies A and B with restricted staff, owner and revoked user. Exercise `src/lib/appointments/booking/create.ts`.

1. Race overlapping reservations and a work-order writer. Verify exactly one blocking interval survives, adjacent slots, rollback and idempotent retry.
2. Leave or roster change between preview and commit must not corrupt the calendar. Inspect tenant cleanup separately.
3. Compare read-back, persisted records and audit before and after. Attach sanitized input, expected and actual results with SHA. Repeat affected browser workflows in both directions. Never count a skipped suite.

## Related test leads

Use the applicable command in the testing index after checking each fixture guard. Full package associations live in TRACEABILITY.json.

- `src/app/api/__tests__/service-appointment-changes.pglite.test.ts`
- `src/app/api/__tests__/service-appointment-pos.pglite.test.ts`
- `src/app/api/__tests__/tenant-refs-appointments.pglite.test.ts`
- `src/app/api/appointments/__tests__/post-order.test.ts`
- `src/app/api/appointments/__tests__/service-center-only.test.ts`
- `src/app/c/[slug]/appointments/__tests__/create-flow.test.tsx`
- `src/app/c/[slug]/appointments/__tests__/page.test.tsx`
- `src/components/appointments/__tests__/BookingActions.test.tsx`
- `src/components/appointments/__tests__/ServiceAppointments.test.tsx`
- `src/components/appointments/__tests__/navigation.test.tsx`
- `src/lib/appointments/booking/__tests__/access.pglite.test.ts`
- `src/lib/appointments/booking/__tests__/booking.pg.test.ts`
- `src/lib/appointments/booking/__tests__/calendar.pg.test.ts`
- `src/lib/appointments/booking/__tests__/calendar.pglite.test.ts`
- `src/lib/appointments/booking/__tests__/foundation.test.ts`
- `src/lib/appointments/booking/__tests__/time.test.ts`
- `src/lib/appointments/booking/__tests__/timeout.test.ts`
- `src/lib/appointments/booking/__tests__/transaction.pglite.test.ts`
- `src/lib/appointments/booking/__tests__/workorder-lock-inversion.pg.test.ts`
