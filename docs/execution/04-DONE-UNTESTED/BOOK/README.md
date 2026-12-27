# BOOK · الحجوزات

[Start](../../START-HERE.md) · [Timeline](../../PROJECT-TIMELINE.html) · [Unit records](../../execution-index.json) · [Evidence rules](../../evidence/README.md)

[Module](../../../modules/appointments/README.md) · [Rules](../../../engineering/BUSINESS-INVARIANTS.md) · [Delivery policy](../../../delivery-pipeline.md)

Candidate `6ab399e143d1f5a3d0221fd940b2cd7f77fa3851` · original 02 → Existing workflows · T2 · milestone A · acceptance pending. No admission.

## Boundary

Reserve eligible staff time and account for waitlist offers, deposits, disputes and no-shows.

Staff booking and overlap controls

No direct product delta identified. Carry prior provisional classification, no new acceptance.

Historical evidence only · No scoped pass credited here.

Original source · [specs/015-salon-appointments-booking/spec.md](../../../../specs/015-salon-appointments-booking/spec.md) · [specs/015-salon-appointments-booking/plan.md](../../../../specs/015-salon-appointments-booking/plan.md) · [specs/015-salon-appointments-booking/tasks.md](../../../../specs/015-salon-appointments-booking/tasks.md)

Input packages · [HR](../HR/README.md)

Decision IDs · 029:Q7, 029:Salon Interruption, G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order · Issues — · Gates B7

## Work contract

Race two requests for one slot and verify local date and timeout handling



Read before proposing writes · [drizzle/0178_service_appointments.sql](../../../../drizzle/0178_service_appointments.sql) · [src/app/(dashboard)/appointments/(id)/page.tsx](../../../../src/app/%28dashboard%29/appointments/%5Bid%5D/page.tsx) · [src/app/(dashboard)/appointments/page.tsx](../../../../src/app/%28dashboard%29/appointments/page.tsx) · [src/app/api/appointments/(id)/route.ts](../../../../src/app/api/appointments/%5Bid%5D/route.ts) · [src/app/api/appointments/check-conflicts/route.ts](../../../../src/app/api/appointments/check-conflicts/route.ts) · [src/app/api/appointments/check-customer/route.ts](../../../../src/app/api/appointments/check-customer/route.ts) · [src/app/api/appointments/route.ts](../../../../src/app/api/appointments/route.ts) · [src/app/api/service-appointments/route.ts](../../../../src/app/api/service-appointments/route.ts) · [src/app/api/vehicles/(id)/appointments/route.ts](../../../../src/app/api/vehicles/%5Bid%5D/appointments/route.ts) · [src/app/c/(slug)/appointments/(id)/page.tsx](../../../../src/app/c/%5Bslug%5D/appointments/%5Bid%5D/page.tsx) · [src/app/c/(slug)/appointments/page.tsx](../../../../src/app/c/%5Bslug%5D/appointments/page.tsx) · [src/components/appointments/BookingActions.tsx](../../../../src/components/appointments/BookingActions.tsx) · [src/components/appointments/BookingEditor.tsx](../../../../src/components/appointments/BookingEditor.tsx) · [src/components/appointments/booking-ui.tsx](../../../../src/components/appointments/booking-ui.tsx) · [src/lib/appointments/booking/access.ts](../../../../src/lib/appointments/booking/access.ts) · [src/lib/appointments/booking/buffer.ts](../../../../src/lib/appointments/booking/buffer.ts) · [src/lib/appointments/booking/calendar.ts](../../../../src/lib/appointments/booking/calendar.ts) · [src/lib/appointments/booking/change.ts](../../../../src/lib/appointments/booking/change.ts) · [src/lib/appointments/booking/cleanup.ts](../../../../src/lib/appointments/booking/cleanup.ts) · [src/lib/appointments/booking/create.ts](../../../../src/lib/appointments/booking/create.ts) · [src/lib/appointments/booking/enablement.ts](../../../../src/lib/appointments/booking/enablement.ts) · [src/lib/appointments/booking/http.ts](../../../../src/lib/appointments/booking/http.ts) · [src/lib/appointments/booking/read.ts](../../../../src/lib/appointments/booking/read.ts) · [src/lib/appointments/booking/services.ts](../../../../src/lib/appointments/booking/services.ts) · [src/lib/appointments/booking/test-support/fixtures.ts](../../../../src/lib/appointments/booking/test-support/fixtures.ts) · [src/lib/appointments/booking/test-support/postgres.ts](../../../../src/lib/appointments/booking/test-support/postgres.ts) · [src/lib/appointments/booking/test-support/service-booking.ts](../../../../src/lib/appointments/booking/test-support/service-booking.ts) · [src/lib/appointments/booking/time.ts](../../../../src/lib/appointments/booking/time.ts) · [src/lib/appointments/booking/transaction.ts](../../../../src/lib/appointments/booking/transaction.ts) · [src/lib/appointments/booking/write-scopes.ts](../../../../src/lib/appointments/booking/write-scopes.ts)

UI · [src/app/c/(slug)/appointments/page.tsx](../../../../src/app/c/%5Bslug%5D/appointments/page.tsx) · [src/app/(dashboard)/appointments/(id)/page.tsx](../../../../src/app/%28dashboard%29/appointments/%5Bid%5D/page.tsx) · [src/app/(dashboard)/appointments/page.tsx](../../../../src/app/%28dashboard%29/appointments/page.tsx) · [src/app/c/(slug)/appointments/(id)/page.tsx](../../../../src/app/c/%5Bslug%5D/appointments/%5Bid%5D/page.tsx)

API · [src/app/api/service-appointments/route.ts](../../../../src/app/api/service-appointments/route.ts) · [src/app/api/appointments/route.ts](../../../../src/app/api/appointments/route.ts) · [src/app/api/vehicles/(id)/appointments/route.ts](../../../../src/app/api/vehicles/%5Bid%5D/appointments/route.ts) · [src/app/api/appointments/(id)/route.ts](../../../../src/app/api/appointments/%5Bid%5D/route.ts) · [src/app/api/appointments/check-conflicts/route.ts](../../../../src/app/api/appointments/check-conflicts/route.ts) · [src/app/api/appointments/check-customer/route.ts](../../../../src/app/api/appointments/check-customer/route.ts)

Data · appointments, service_appointment_events, service_appointment_lines, service_appointments, service_booking_buffers · history 0178_service_appointments. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.

Coordination · —. Proposed paths are review leads only. No write is permitted until a named task, exact file allowlist and lease are approved. Preserve caller compatibility, branch access and the original transaction lock order.

Candidate receipts · No direct candidate receipt linked.

## Independent testing

Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only. desktop and narrow viewport, Arabic RTL and English LTR, keyboard and touch. isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks.

Existing or adjacent suite leads · [src/lib/appointments/booking/__tests__/time.test.ts](../../../../src/lib/appointments/booking/__tests__/time.test.ts) · [src/lib/appointments/booking/__tests__/timeout.test.ts](../../../../src/lib/appointments/booking/__tests__/timeout.test.ts) · [src/lib/appointments/booking/__tests__/booking.pg.test.ts](../../../../src/lib/appointments/booking/__tests__/booking.pg.test.ts) · [src/lib/appointments/booking/__tests__/foundation.test.ts](../../../../src/lib/appointments/booking/__tests__/foundation.test.ts) · [src/lib/appointments/booking/__tests__/calendar.pg.test.ts](../../../../src/lib/appointments/booking/__tests__/calendar.pg.test.ts) · [src/lib/appointments/booking/__tests__/access.pglite.test.ts](../../../../src/lib/appointments/booking/__tests__/access.pglite.test.ts) · [src/lib/appointments/booking/__tests__/calendar.pglite.test.ts](../../../../src/lib/appointments/booking/__tests__/calendar.pglite.test.ts) · [src/lib/appointments/booking/__tests__/transaction.pglite.test.ts](../../../../src/lib/appointments/booking/__tests__/transaction.pglite.test.ts) · [src/lib/appointments/booking/__tests__/workorder-lock-inversion.pg.test.ts](../../../../src/lib/appointments/booking/__tests__/workorder-lock-inversion.pg.test.ts) · [src/app/api/__tests__/service-appointment-changes.pglite.test.ts](../../../../src/app/api/__tests__/service-appointment-changes.pglite.test.ts) · [src/app/api/__tests__/service-appointment-pos.pglite.test.ts](../../../../src/app/api/__tests__/service-appointment-pos.pglite.test.ts) · [src/app/api/__tests__/tenant-refs-appointments.pglite.test.ts](../../../../src/app/api/__tests__/tenant-refs-appointments.pglite.test.ts) · [src/app/api/appointments/__tests__/post-order.test.ts](../../../../src/app/api/appointments/__tests__/post-order.test.ts) · [src/app/api/appointments/__tests__/service-center-only.test.ts](../../../../src/app/api/appointments/__tests__/service-center-only.test.ts) · [src/app/c/(slug)/appointments/__tests__/create-flow.test.tsx](../../../../src/app/c/%5Bslug%5D/appointments/__tests__/create-flow.test.tsx) · [src/app/c/(slug)/appointments/__tests__/page.test.tsx](../../../../src/app/c/%5Bslug%5D/appointments/__tests__/page.test.tsx) · [src/components/appointments/__tests__/BookingActions.test.tsx](../../../../src/components/appointments/__tests__/BookingActions.test.tsx) · [src/components/appointments/__tests__/ServiceAppointments.test.tsx](../../../../src/components/appointments/__tests__/ServiceAppointments.test.tsx) · [src/components/appointments/__tests__/navigation.test.tsx](../../../../src/components/appointments/__tests__/navigation.test.tsx) · [e2e/tests/smoke/navigation.spec.ts](../../../../e2e/tests/smoke/navigation.spec.ts) · [e2e/tests/workflows/04-auto-service.spec.ts](../../../../e2e/tests/workflows/04-auto-service.spec.ts)

Missing proof · Inspect linked assertions and supplement missing journey coverage before execution. Candidate execution results in evidence apply only to the named cases.

- [ ] Functional · Race staff availability for one local-time slot. Check exactly one reservation, valid waitlist promotion and consistent calendar after cancellation.
- [ ] Integration · Race two requests for one slot and verify local date and timeout handling Check inputs HR against the same revision.
- [ ] Isolation · Repeat the primary request with a foreign tenant ID, wrong branch and revoked permission. Expect denial and no foreign changes.
- [ ] Failure · Reject an invalid boundary and simulate interruption. Re-read state and prove no partial write or private error disclosure.
- [ ] Regression · Repeat the original behavior with a clean session and the affected downstream consumer. Compare with approved reference evidence.
- [ ] Where applicable · issue duplicate requests and a linked reversal. Match minor units, physical stock and journals exactly once. Prove rollback under contention.

Observed result · unaccepted. Capture actual values, environment, revision, fixture and redacted receipt separately. Preserve a failing reproduction in the linked PM issue or submit a bounded defect to the owning developer. Retest a new head independently.

## Definition of done

- [ ] Implementation or scope disposition
- [ ] Developer verification
- [ ] Independent review
- [ ] Independent testing
- [ ] Bug correction or evidenced N/A
- [ ] Retest or evidenced N/A
- [ ] Integration
- [ ] Acceptance

DoD · Race two requests for one slot and verify local date and timeout handling All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.

## Acceptance references

Use the package exit above. PM must resolve missing source links before admission.

## Execution units

Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. 31 units across all phases.

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `X-BOOK-015-T001` | P1 · T2 | BACKLOG | — | investigate · Phase 1 — Setup · 015:T001, 015:T002 |
| `X-BOOK-015-T003` | P2 · T2 | BACKLOG | — | verify · Phase 1 — Setup · 015:T003 |
| `X-BOOK-015-T004` | P2 · T2 | BACKLOG | — | verify · Phase 2 — Foundational prerequisites · 015:T004, 015:T005, 015:T006, 015:T007 |
| `X-BOOK-015-T008` | P2 · T2 | BACKLOG | — | verify · Phase 2 — Foundational prerequisites · 015:T008, 015:T009 |
| `X-BOOK-015-T010` | P1 · T2 | BACKLOG | — | investigate · Phase 2 — Foundational prerequisites · 015:T010 |
| `X-BOOK-015-T011` | P2 · T2 | BACKLOG | — | verify · Phase 2 — Foundational prerequisites · 015:T011, 015:T012, 015:T013, 015:T014 |
| `X-BOOK-015-T015` | P2 · T2 | BACKLOG | — | verify · Phase 2 — Foundational prerequisites · 015:T015 |
| `X-BOOK-015-T016` | P2 · T2 | BACKLOG | — | verify · Phase 3 — User Story 1 — Book a service (P1) · 015:T016, 015:T017, 015:T018 |
| `X-BOOK-015-T019` | P2 · T2 | BACKLOG | — | verify · Phase 3 — User Story 1 — Book a service (P1) · 015:T019 |
| `X-BOOK-015-T020` | P2 · T2 | BACKLOG | — | verify · Phase 3 — User Story 1 — Book a service (P1) · 015:T020, 015:T021, 015:T022, 015:T023 |
| `BOOK-015-T024` | P2 · T2 | BACKLOG | — | verify · Phase 3 — User Story 1 — Book a service (P1) · 015:T024 |
| `X-BOOK-015-T025` | P2 · T2 | BACKLOG | — | verify · Phase 4 — User Story 2 — Move and release (P1) · 015:T025 |
| `X-BOOK-015-T026` | P2 · T2 | BACKLOG | — | verify · Phase 4 — User Story 2 — Move and release (P1) · 015:T026 |
| `X-BOOK-015-T027` | P2 · T2 | BACKLOG | — | verify · Phase 4 — User Story 2 — Move and release (P1) · 015:T027, 015:T028, 015:T029 |
| `X-BOOK-015-T030` | P2 · T2 | BACKLOG | — | verify · Phase 5 — User Story 3 — Protect the calendar (P1) · 015:T030 |
| `X-BOOK-015-T031` | P2 · T2 | BACKLOG | — | verify · Phase 5 — User Story 3 — Protect the calendar (P1) · 015:T031 |
| `X-BOOK-015-T032` | P2 · T2 | BACKLOG | — | verify · Phase 5 — User Story 3 — Protect the calendar (P1) · 015:T032 |
| `X-BOOK-015-T033` | P1 · T2 | BACKLOG | — | investigate · Phase 5 — User Story 3 — Protect the calendar (P1) · 015:T033 |
| `X-BOOK-015-T034` | P1 · PM | BACKLOG | — | investigate · Phase 5 — User Story 3 — Protect the calendar (P1) · 015:T034 |
| `BOOK-015-T043` | P2 · T2 | BACKLOG | — | verify · Q5 — Booking permission · 015:T043, 015:T044 |
| `BOOK-015-T045` | P2 · T2 | BACKLOG | — | verify · Q7 — Payroll close and bookings · 015:T045, 015:T046 |
| `X-BOOK-015-T047` | P2 · T2 | BACKLOG | — | verify · Q9 — User Story 4 — Prepare POS draft (P2) · 015:T047, 015:T035, 015:T036, 015:T037 |
| `X-BOOK-015-T038` | P2 · T2 | BACKLOG | — | verify · Q9 — User Story 4 — Prepare POS draft (P2) · 015:T038 |
| `X-BOOK-015-T048` | P1 · T2 | BACKLOG | — | investigate · Integration and release — requires Q5, Q7 and Q9 disposition · 015:T048 |
| `X-BOOK-015-T039` | P1 · T2 | BACKLOG | — | investigate · Integration and release — requires Q5, Q7 and Q9 disposition · 015:T039 |
| `X-BOOK-015-T040` | P1 · PM | BACKLOG | — | investigate · Integration and release — requires Q5, Q7 and Q9 disposition · 015:T040 |
| `X-BOOK-015-T041` | P1 · T2 | BACKLOG | — | investigate · Integration and release — requires Q5, Q7 and Q9 disposition · 015:T041, 015:T042 |
| `REQ-BOOK-015-FR-001` | P1 · PM | BACKLOG | — | Resolve 015:FR-001, 015:FR-002, 015:FR-003, 015:FR-004, 015:FR-005, 015:FR-006 |
| `REQ-BOOK-015-FR-008` | P1 · PM | BACKLOG | — | Resolve 015:FR-008, 015:FR-009, 015:FR-010, 015:FR-013, 015:FR-014, 015:SC-001 |
| `REQ-BOOK-015-SC-002` | P1 · PM | BACKLOG | — | Resolve 015:SC-002, 015:SC-003, 015:SC-004, 015:SC-005, 015:SC-006 |
| `BOOK-ACCEPT` | P2 · T2 | HELD | BOOK-015-T024, BOOK-015-T043, BOOK-015-T045, HR-ACCEPT, REQ-BOOK-015-FR-001, REQ-BOOK-015-FR-008, REQ-BOOK-015-SC-002, X-BOOK-015-T001, X-BOOK-015-T003, X-BOOK-015-T004, X-BOOK-015-T008, X-BOOK-015-T010, X-BOOK-015-T011, X-BOOK-015-T015, X-BOOK-015-T016, X-BOOK-015-T019, X-BOOK-015-T020, X-BOOK-015-T025, X-BOOK-015-T026, X-BOOK-015-T027, X-BOOK-015-T030, X-BOOK-015-T031, X-BOOK-015-T032, X-BOOK-015-T033, X-BOOK-015-T034, X-BOOK-015-T038, X-BOOK-015-T039, X-BOOK-015-T040, X-BOOK-015-T041, X-BOOK-015-T047, X-BOOK-015-T048 | Race two requests for one slot and verify local date and timeout handling |
