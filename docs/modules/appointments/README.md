# Service booking and deposits

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Reserve eligible staff time and account for waitlist offers, deposits, disputes and no-shows.

Salon and applicable staff settings

Integration boundary — Deposit worker, payment providers and staff notifications

Upstream modules — payments, staff. Consumers — salon.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (documentation + selected source excerpt) — Staff books a slot into service_appointments(+lines, events) with booking buffers and overlap rejection; waitlist entries promote into freed slots; deposits captured into service_deposits with refund instructions; background service_deposit_work retries provider operations; no-show/expiry rules release slots; disputes end in cash or provider refund with evidence.

Risks — Slot race and local-date/timeout handling unproven on pin. Deposit refund path depends on provider callbacks (B7/B6 family).

Selected traces — src/lib/appointments/booking/http.ts:15

Proposed boundary check — Hold a conflicting booking lock beyond the configured timeout. Verify retry guidance and no duplicate slot.

[Unit index](TASKS.md)



## BOOK



Reserve eligible staff time and account for waitlist offers, deposits, disputes and no-shows.

**DONE-UNTESTED** · core or shared dependency · medium confidence. Staff booking and overlap controls

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm']

Remaining — Race two requests for one slot and verify local date and timeout handling Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — HR. Coordinate — None recorded.

Decisions — 029:Q7, 029:Salon Interruption, G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order. Check issues — None recorded. Gates — B7.

Reservations and holds — None recorded

Contract sources — [015](../../../specs/015-salon-appointments-booking/spec.md)

Registry workPackages.BOOK — 20 requirements, 48 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/appointments/page.tsx`, `src/app/(dashboard)/appointments/[id]/page.tsx`, `src/app/api/service-appointments/route.ts`, `src/app/api/appointments/route.ts`, `src/app/api/vehicles/[id]/appointments/route.ts`, `src/lib/appointments/booking/http.ts`, `src/lib/appointments/booking/read.ts`, `src/lib/appointments/booking/time.ts`, `src/lib/appointments/booking/access.ts`

Tables — appointments, service_appointment_events, service_appointment_lines, service_appointments, service_booking_buffers. SQL history — 0178_service_appointments.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, PG concurrency and idempotency. src/lib/appointments/booking/__tests__/time.test.ts, src/lib/appointments/booking/__tests__/timeout.test.ts, src/lib/appointments/booking/__tests__/booking.pg.test.ts

**Proposed verification** — Race staff availability for one local-time slot. Check exactly one reservation, valid waitlist promotion and consistent calendar after cancellation.

**Acceptance** — Race two requests for one slot and verify local date and timeout handling. Race two requests for one slot and verify local date and timeout handling

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).



## DEP



Reserve eligible staff time and account for waitlist offers, deposits, disputes and no-shows.

**DONE-UNTESTED** · core or shared dependency · medium confidence. Waitlist promotion, deposits and no-show rules

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm', 'historical evidence with exclusions', 'external acceptance pending']

Remaining — Prove expiry, late callback, dispute and cash refund with provider evidence Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — BOOK, PAY. Coordinate — Finance.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order, Provider acceptance. Check issues — None recorded. Gates — B7.

Reservations and holds — None recorded

Contract sources — [016](../../../specs/016-salon-waitlist-deposit-noshow/spec.md)

Registry workPackages.DEP — 38 requirements, 76 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/appointments/page.tsx`, `src/app/api/service-appointments/[id]/deposit/route.ts`, `src/app/api/service-appointments/waitlist/route.ts`, `src/app/api/service-appointments/waitlist/matches/route.ts`, `src/lib/appointments/waitlist.ts`, `src/components/appointments/ServiceWaitlist.tsx`

Tables — service_deposit_events, service_deposit_refund_instructions, service_deposit_refunds, service_deposit_work, service_deposits, service_waitlist_entries. SQL history — 0182_service_deposits.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, exact money and posting, PG concurrency and idempotency, external provider. src/lib/appointments/__tests__/service-waitlist.pg.test.ts, src/components/appointments/__tests__/ServiceWaitlist.test.tsx, src/lib/appointments/__tests__/service-waitlist.pglite.test.ts

**Proposed verification** — Expire a booking deposit while a late callback arrives. Replay and dispute the outcome. Reconcile deposit balance, cash refund and cancellation rights.

**Acceptance** — Prove expiry, late callback, dispute and cash refund with provider evidence. Prove expiry, late callback, dispute and cash refund with provider evidence

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).
