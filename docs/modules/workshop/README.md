# Workshop and insurance

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Carry inspections, estimates, parts and accepted work orders into a scoped invoice.

Auto service

Integration boundary — Vehicle files, insurer documents and checkout

Upstream modules — permissions. Consumers — None recorded.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (documentation + selected source excerpt) — Vehicles link to jobs via inspections (inspection_responses/photos/damage marks against templates); insurance_estimates with revisions/items/attachments quote insurers; accepted estimates + work_order parts/services convert into a scoped job invoice separate from retail sales; assignment history tracks ownership.

Risks — Estimate conversion + job invoice separation unverified; extended release, no explicit blocker.

Selected traces — src/app/api/work-orders/route.ts:54

Proposed boundary check — Compare reserved sale stock with work-order availability under a competing reservation.



## AUTO



Carry inspections, estimates, parts and accepted work orders into a scoped invoice.

**DONE-UNTESTED** · extended · medium confidence. Workshop jobs, inspections and insurance estimates

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm']

Remaining — Recheck estimate conversion, vehicle links and job invoice separation Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — ACL. Coordinate — None recorded.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order. Check issues — None recorded. Gates — None recorded.

Reservations and holds — None recorded

Contract sources — [007](../../../specs/007-tenant-scoped-references/spec.md)

Registry workPackages.AUTO — 0 requirements, 0 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/work-orders/page.tsx`, `src/app/(dashboard)/work-orders/page.tsx`, `src/app/api/work-orders/route.ts`, `src/app/api/work-orders/[id]/route.ts`, `src/app/api/work-orders/[id]/parts/route.ts`, `src/lib/work-orders/screen-totals.ts`, `src/lib/work-orders/server-totals.ts`

Tables — estimate_templates, inspection_categories, inspection_checklist_items, inspection_damage_marks, inspection_photos, inspection_responses, inspection_templates, insurance_assessors, insurance_companies, insurance_estimate_attachments, insurance_estimate_items, insurance_estimate_revisions, insurance_estimates, labor_guides, part_compatibility, vehicle_makes, vehicle_models, vehicle_type_diagram_views, vehicle_types, vehicles, work_order_assignment_history, work_order_parts, work_order_services, work_orders. SQL history — 0163_seed_vehicle_makes_models, 0178_service_appointments.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit. e2e/tests/critical/work-orders.spec.ts, e2e/tests/ui-workflows/05-work-orders.spec.ts, src/lib/work-orders/__tests__/screen-totals.test.ts

**Proposed verification** — Convert an estimate to a job, reserve a part and retry invoicing. Verify linked vehicle ownership, part usage and balanced posting with a nonempty journal.

**Acceptance** — Recheck estimate conversion, vehicle links and job invoice separation. Recheck estimate conversion, vehicle links and job invoice separation

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).

## Unit index
Generated planning view. Use `python -B -X utf8 docs/management/execution/context.py ROLE ID` for exact original clauses, tests, blockers and full prerequisites. A queue is not a grant.

| ID | Package | Role | Phase | Rank | State | Prerequisites (first two) | Objective |
|---|---|---|---|---|---|---|---|
| AUTO-ACCEPT | AUTO | T2 | acceptance | P3 | BLOCKED | ACL-ACCEPT | Recheck estimate conversion, vehicle links and job invoice separation |
