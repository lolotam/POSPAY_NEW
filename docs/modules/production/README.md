# Production and service materials

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Separate draft planning from stock movement, yield approval and service-material disposition.

Retail, supermarket and stock-consuming service or restaurant workflows

Integration boundary — Appointment reservations, shortage alerts and cost posting

Upstream modules — costing, inventory. Consumers — inventory.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (documentation + selected source excerpt) — Target: recipes plan production; approved yield moves component stock (stock_movements) into finished goods; service consumption ties to appointments; reversal links to source. Today recipes/recipe_ingredients exist as definitions only — no controlled posting.

Risks — Not started: production consumption cannot debit stock or cost correctly yet.

Selected traces — src/lib/recipes/cost.ts:117

Proposed boundary check — Recipe cost arithmetic is not consumption. Reconcile actual lot deductions and output quantity after interruption.

[Unit index](TASKS.md)



## PROD



Separate draft planning from stock movement, yield approval and service-material disposition.

**NOT-STARTED** · core or shared dependency · medium confidence. Recipe definitions do not implement controlled production posting

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm', 'linked tests are adjacent only']

Remaining — Implement production yield, component movements, service consumption and source-linked reversal No verified end-to-end suite for new capability. Existing links concern legacy or adjacent paths.

Integration inputs — BATCH, FIFO, LEDGER. Coordinate — DDL and journal, Stock and holds.

Decisions — 029:Q7, 029:Q8, 029:Salon Interruption, G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order, 035:refresh, Migration sequence, Phase 6 prerequisites. Check issues — None recorded. Gates — B4.

Reservations and holds — Apply 029 Q7, Q8 and interruption choices. Preserve deficit and one-time disposition.

Contract sources — [029](../../../specs/029-production-service-materials/spec.md)

Registry workPackages.PROD — 29 requirements, 47 original tasks and 90 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/restaurant/recipes/page.tsx`, `src/app/c/[slug]/restaurant/recipes/[id]/page.tsx`, `src/app/api/recipes/route.ts`, `src/app/api/recipes/[id]/route.ts`, `src/app/api/recipes/[id]/ingredients/route.ts`, `src/lib/recipes/cost.ts`, `src/lib/recipes/ingredients.ts`

Tables — recipe_ingredients, recipes, stock_movements. SQL history — 0043_recipes_and_waste.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, stock reconciliation, PG concurrency and idempotency. src/lib/recipes/__tests__/cost.test.ts, src/lib/uom/__tests__/recipes.pglite.test.ts, src/app/api/__tests__/recipes-get-tenant.pglite.test.ts

**Proposed verification** — Confirm a shortage under Q7 option 2. Reserve only available units and record the deficit. Compare actual service use, interruption and one atomic production yield.

**Acceptance** — Implement production yield, component movements, service consumption and source-linked reversal. Implement production yield, component movements, service consumption and source-linked reversal

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).
