# SAL-P04-CLEAN · README

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

Per-staff bookings, buffers, calendar, reschedule and sale link

Packages BOOK. Start at `src/lib/appointments/booking/create.ts`. Contract anchors `015:SC-002`, `033:T104`, `033:T105`. Follow package paths and cross-module effects in [discovery](../../SALON-DISCOVERY.md). Use the original acceptance text where an excerpt is abbreviated.

Inputs — 02, 03, attendance calendar.

Race overlapping reservations and a work-order writer. Verify exactly one blocking interval survives, adjacent slots, rollback and idempotent retry.

Leave or roster change between preview and commit must not corrupt the calendar. Inspect tenant cleanup separately.
