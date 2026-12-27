# Leave and overtime

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Keep approvals, cancellation and worked minutes consistent across rosters and closed payroll.

All enabled company types, subject to staff policy

Integration boundary — Decision notices, attendance and payroll cutoffs

Upstream modules — attendance. Consumers — payroll.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (documentation + selected source excerpt) — Leave_requests with leave_dates/allowances get approval grants; overtime_decisions convert worked minutes; leave_movements + events record state; decision notices notify staff; retroactive cancellation must respect roster conflicts and closed payroll locks.

Risks — Retro cancellation vs payroll lock ordering unproven (B7).

Selected traces — src/lib/leave/http.ts:9

Proposed boundary check — Verify malformed pagination and invalid inputs cannot change approved hours or disclose another employee.

[Unit index](TASKS.md)



## LEAVE



Keep approvals, cancellation and worked minutes consistent across rosters and closed payroll.

**DONE-UNTESTED** · core or shared dependency · medium confidence. Leave and overtime decisions

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm']

Remaining — Exercise retroactive cancellation, roster and payroll locks Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — ATT. Coordinate — None recorded.

Decisions — 032:D1, 032:D2, G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order. Check issues — None recorded. Gates — B7.

Reservations and holds — None recorded

Contract sources — [013](../../../specs/013-salon-leave-overtime/spec.md)

Registry workPackages.LEAVE — 58 requirements, 74 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/leave/page.tsx`, `src/app/c/[slug]/leave/period/page.tsx`, `src/app/api/my/leave/route.ts`, `src/app/api/leave/types/route.ts`, `src/app/api/leave/period/route.ts`, `src/lib/leave/http.ts`, `src/lib/leave/types.ts`, `src/lib/leave/access.ts`, `src/lib/leave/cleanup.ts`

Tables — leave_allowances, leave_approval_grants, leave_dates, leave_decision_notices, leave_events, leave_movements, leave_requests, leave_types, overtime_decisions. SQL history — 0176_salon_leave_overtime.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit. src/lib/leave/__tests__/calendar.test.ts, src/lib/leave/__tests__/overtime.test.ts, e2e/tests/salon/leave-overtime-t097.spec.ts

**Proposed verification** — Approve leave concurrently with overtime, then cancel retroactively. Compare roster minutes, approvals and payroll inclusion across period boundaries.

**Acceptance** — Exercise retroactive cancellation, roster and payroll locks. Exercise retroactive cancellation, roster and payroll locks

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).
