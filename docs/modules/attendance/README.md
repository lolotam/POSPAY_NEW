# Attendance and shifts

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Connect rolling QR and location evidence to authorized punches, corrections and shift dates.

All enabled company types, subject to staff policy

Integration boundary — Mobile browser, camera, local clock and location permission

Upstream modules — staff. Consumers — leave.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (documentation + selected source excerpt) — Staff punches via rolling QR on mobile browser with location evidence; attendance_policies and attendance_areas bound allowed windows; rate_limits and window_consumptions block replay; punches land in attendance_records/occurrences mapped to attendance_shift_definitions (cross-midnight aware); corrections go through attendance_past_corrections under grants.

Risks — Mobile timing, location-denial and cross-midnight cases unproven on pin; hardware/camera dependent.

Selected traces — src/lib/attendance/area.ts:18

Proposed boundary check — Use a branch outside the area grant. Require rejection before returning area geometry.

[Unit index](TASKS.md)



## ATT



Connect rolling QR and location evidence to authorized punches, corrections and shift dates.

**DONE-UNTESTED** · core or shared dependency · medium confidence. QR attendance, shift locality and corrections

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm', 'historical evidence with exclusions', 'external acceptance pending']

Remaining — Capture armed mobile end-to-end timing, location denial and cross-midnight attendance Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — HR. Coordinate — None recorded.

Decisions — 032:D1, 032:D2, G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order. Check issues — None recorded. Gates — B7.

Reservations and holds — None recorded

Contract sources — [011](../../../specs/011-salon-qr-attendance/spec.md) · [012](../../../specs/012-salon-location-shifts-lateness/spec.md)

Registry workPackages.ATT — 139 requirements, 194 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/attendance/page.tsx`, `src/app/c/[slug]/attendance/roster/page.tsx`, `src/app/api/my/attendance/route.ts`, `src/app/api/attendance/area/route.ts`, `src/app/api/attendance/clock/route.ts`, `src/lib/attendance/area.ts`, `src/lib/attendance/http.ts`, `src/lib/attendance/clock.ts`, `src/lib/attendance/token.ts`

Tables — attendance_areas, attendance_occurrences, attendance_past_corrections, attendance_past_grants, attendance_policies, attendance_qr_settings, attendance_rate_limits, attendance_records, attendance_shift_definitions, attendance_window_consumptions. SQL history — 0170_salon_qr_attendance, 0174_salon_attendance_controls.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, manual hardware. src/__tests__/attendance-bundle.test.ts, src/__tests__/attendance-inventory.test.ts, src/lib/attendance/__tests__/token.test.ts

**Proposed verification** — Submit a rolling QR twice across its expiry with location denied. Check assistance and correction privacy, real device timing and no duplicate attendance.

**Acceptance** — Capture armed mobile end-to-end timing, location denial and cross-midnight attendance. Capture armed mobile end-to-end timing, location denial and cross-midnight attendance

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).
