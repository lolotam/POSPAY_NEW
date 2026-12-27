# Reporting and exports

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Retain historical quantities and posted costs across saved, displayed and exported results.

Shared surface. Confirm applicable module grants for each business type.

Integration boundary — CSV exports and ledger comparison

Upstream modules — accounting, units. Consumers — inventory.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (documentation + selected source excerpt) — Endpoints aggregate sale_items/gl_entries into saved_reports and dashboards (e.g. /api/reports/daily-sales, category-sales); historical commercial vs base quantities and posted COGS must survive later unit changes; CSV exports must equal displayed numbers; ledger tie-out depends on GL correctness.

Risks — Historical projections + export parity open; 207-path surface concentrates drift risk.

Selected traces — src/lib/reports/sales.ts:28

Proposed boundary check — Compare uncollected sale and return entries to customer exposure and the on-account group.



## REPORT



Retain historical quantities and posted costs across saved, displayed and exported results.

**PARTIALLY-IMPLEMENTED** · core or shared dependency · medium confidence. Reporting endpoints and saved views

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm']

Remaining — Supply historical commercial versus base quantity and COGS projections, export parity and ledger tie-out Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — GL, CHECK. Coordinate — None recorded.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order. Check issues — None recorded. Gates — B4.

Reservations and holds — None recorded

Contract sources — [018](../../../specs/018-units-of-measure/spec.md)

Registry workPackages.REPORT — 3 requirements, 11 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/reports/page.tsx`, `src/app/c/[slug]/dealership/reports/page.tsx`, `src/app/api/reports/sales-summary/route.ts`, `src/app/api/saved-reports/route.ts`, `src/app/api/reports/day-book/route.ts`, `src/lib/reports/sales.ts`, `src/lib/reports/export.ts`, `src/lib/reports/variance.ts`, `src/lib/reports/inventory.ts`

Tables — gl_entries, sale_items, saved_reports. SQL history — 0183_units_of_measure, 0184_uom_legacy_lines_unguarded, 0122_force_rls_saved_reports.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit. src/lib/reports/variance.test.ts, e2e/tests/critical/reports.spec.ts, src/lib/reports/__tests__/sales-period.test.ts

**Proposed verification** — Compare commercial quantities and base units on old sales after factor edits. Reconcile export, screen, cost layers and GL by period with restricted branch access.

**Acceptance** — Supply historical commercial versus base quantity and COGS projections, export parity and ledger tie-out. Supply historical commercial versus base quantity and COGS projections, export parity and ledger tie-out

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).

## Unit index
Generated planning view. Use `python -B -X utf8 docs/management/execution/context.py ROLE ID` for exact original clauses, tests, blockers and full prerequisites. A queue is not a grant.

| ID | Package | Role | Phase | Rank | State | Prerequisites (first two) | Objective |
|---|---|---|---|---|---|---|---|
| REQ-REPORT-018-FR-042 | REPORT | PM | evidence | P1 | BACKLOG | None recorded | Resolve 018:FR-042, 018:FR-108, 018:FR-109 |
| REPORT-018-T142 | REPORT | D1 | change | P2 | BACKLOG | X-REPORT-018-T020, X-REPORT-018-T021 | gap-review · US3 and US8 — Offline compatibility · 018:T142 |
| X-REPORT-018-T143 | REPORT | D1 | change | P2 | BACKLOG | X-REPORT-018-T020, X-REPORT-018-T021 | build · US7 — Consumption · 018:T143 |
| X-REPORT-018-T144 | REPORT | D1 | change | P2 | BACKLOG | REPORT-018-T142, X-REPORT-018-T020 +2 | build · Phase 13 — Reporting, exports and historical printing · 018:T144, 018:T145 |
| X-REPORT-018-T146 | REPORT | D1 | change | P2 | BACKLOG | REPORT-018-T142, X-REPORT-018-T020 +2 | gap-review · Phase 13 — Reporting, exports and historical printing · 018:T146, 018:T147 |
| X-REPORT-018-T148 | REPORT | D1 | change | P2 | BACKLOG | REPORT-018-T142, X-REPORT-018-T020 +2 | build · Phase 13 — Reporting, exports and historical printing · 018:T148, 018:T149 |
| X-REPORT-018-T150 | REPORT | D1 | change | P2 | BACKLOG | REPORT-018-T142, X-REPORT-018-T020 +2 | build · Phase 13 — Reporting, exports and historical printing · 018:T150 |
| REPORT-DELIVER | REPORT | D1 | delivery | P2 | BACKLOG | CHECK-ACCEPT, GL-ACCEPT +9 | Supply historical commercial versus base quantity and COGS projections, export parity and ledger tie-out |
| X-REPORT-018-T020 | REPORT | T3 | design | P2 | BACKLOG | None recorded | test-design · Tests first · 018:T020 |
| X-REPORT-018-T021 | REPORT | T3 | design | P2 | BACKLOG | None recorded | test-design · Tests first · 018:T021 |
| REPORT-ACCEPT | REPORT | T3 | acceptance | P2 | BACKLOG | CHECK-ACCEPT, GL-ACCEPT +1 | Supply historical commercial versus base quantity and COGS projections, export parity and ledger tie-out |
