# Warehouse scope

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Bind the allowed warehouse and stock position to branch transfer and receiving actions.

Retail, supermarket and stock-consuming service or restaurant workflows

Integration boundary — Stock, branch assignment and reservations

Upstream modules — branches. Consumers — inventory.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (documentation + selected source excerpt) — warehouses assign stock ownership; user_warehouses bind allowed staff; warehouse_stock positions feed availability; branch transfers must respect ownership boundaries under load.

Risks — Transfer boundary under load unproven; depends on B4 stock acceptance.

Selected traces — src/app/api/warehouses/route.ts:20

Proposed boundary check — Verify assigned warehouse visibility and deny cross-branch transfer before stock mutation.



## WH



Bind the allowed warehouse and stock position to branch transfer and receiving actions.

**DONE-UNTESTED** · core or shared dependency · medium confidence. Warehouse assignment and availability

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm']

Remaining — Verify ownership and branch transfer boundaries under load Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — BR. Coordinate — None recorded.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order. Check issues — None recorded. Gates — B4.

Reservations and holds — None recorded

Contract sources — No direct station. Review package evidence and scoped legacy contracts with PM.

Registry workPackages.WH — 0 requirements, 0 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/settings/warehouses/page.tsx`, `src/app/(dashboard)/settings/warehouses/page.tsx`, `src/app/api/warehouses/route.ts`, `src/app/api/warehouses/[id]/route.ts`, `src/app/api/users/[id]/warehouses/route.ts`, `src/lib/warehouses/unique-conflict.ts`

Tables — user_warehouses, warehouse_stock, warehouses. SQL history — None recorded.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, stock reconciliation. src/app/api/__tests__/warehouses-unique.pglite.test.ts, src/app/api/__tests__/warehouses-user-only.pglite.test.ts, src/app/c/[slug]/settings/warehouses/__tests__/warehouses-terminology.test.tsx

**Proposed verification** — Move stock between allowed warehouses then substitute another company's destination. Validate both legs, ownership and unchanged balances after refusal.

**Acceptance** — Verify ownership and branch transfer boundaries under load. Verify ownership and branch transfer boundaries under load

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).

## Unit index
Generated planning view. Use `python -B -X utf8 docs/management/execution/context.py ROLE ID` for exact original clauses, tests, blockers and full prerequisites. A queue is not a grant.

| ID | Package | Role | Phase | Rank | State | Prerequisites (first two) | Objective |
|---|---|---|---|---|---|---|---|
| WH-ACCEPT | WH | T2 | acceptance | P2 | BACKLOG | BR-ACCEPT | Verify ownership and branch transfer boundaries under load |
