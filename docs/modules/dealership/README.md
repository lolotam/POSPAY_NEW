# Vehicle dealership

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Follow allocated vehicles, trade-ins and down payments through a recorded sale.

Dealership

Integration boundary — Vehicle documents, bank collection and customer exposure

Upstream modules — permissions. Consumers — None recorded.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (documentation + selected source excerpt) — Vehicle inventory flows through allocations and inspections; trade_in_vehicles and financing_options attach to a sale; down payments and dealer_payments settle against bank collection; sale details + ownership history record the transfer; settlement isolation keeps dealership money distinct from retail tenders.

Risks — Financing/settlement isolation unverified; extended release, no explicit blocker.

Selected traces — src/app/api/dealers/route.ts:19

Proposed boundary check — Compare the dealer list across two companies and confirm an unauthorized dealer ID cannot affect a sale.



## DEAL



Follow allocated vehicles, trade-ins and down payments through a recorded sale.

**DONE-UNTESTED** · extended · medium confidence. Dealership allocation, trade-in and vehicle sale

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm']

Remaining — Verify vehicle lifecycle, approval, financing and settlement isolation Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — ACL. Coordinate — Customer exposure.

Decisions — 031:D1, G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order. Check issues — None recorded. Gates — None recorded.

Reservations and holds — None recorded

Contract sources — [007](../../../specs/007-tenant-scoped-references/spec.md)

Registry workPackages.DEAL — 0 requirements, 0 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/dealership/page.tsx`, `src/app/(landing)/dealership/page.tsx`, `src/app/api/dealers/route.ts`, `src/app/api/dealers/[id]/route.ts`, `src/app/api/dealer-payments/route.ts`, `src/lib/dealership/tax-rates.ts`, `src/lib/dealership/salesperson.ts`

Tables — dealer_allocations, dealer_payments, dealers, dealership_inspections, financing_options, test_drives, trade_in_vehicles, vehicle_documents, vehicle_expenses, vehicle_imports, vehicle_inspections, vehicle_inventory, vehicle_makes, vehicle_models, vehicle_ownership_history, vehicle_sale_details, vehicle_type_diagram_views, vehicle_types, vehicle_warranties. SQL history — 0084_add_dealership_business_type, 0085_dealership_tables, 0090_dealership_enhancements, 0133_vehicle_imports_cif_value_local, 0163_seed_vehicle_makes_models.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit. src/lib/dealership/__tests__/vehicle-names.test.ts, src/lib/uom/__tests__/dealership-import.pglite.test.ts, src/app/c/[slug]/dealership/__tests__/enum-label.test.ts

**Proposed verification** — Attempt two allocations of one vehicle and reverse an accepted down payment. Compare approved funding, customer exposure and final vehicle status.

**Acceptance** — Verify vehicle lifecycle, approval, financing and settlement isolation. Verify vehicle lifecycle, approval, financing and settlement isolation

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).

## Unit index
Generated planning view. Use `python -B -X utf8 docs/management/execution/context.py ROLE ID` for exact original clauses, tests, blockers and full prerequisites. A queue is not a grant.

| ID | Package | Role | Phase | Rank | State | Prerequisites (first two) | Objective |
|---|---|---|---|---|---|---|---|
| DEAL-ACCEPT | DEAL | T2 | acceptance | P3 | BLOCKED | ACL-ACCEPT | Verify vehicle lifecycle, approval, financing and settlement isolation |
