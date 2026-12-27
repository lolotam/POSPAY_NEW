# Layaway and fulfilment

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Reconcile deferred quantities and customer payments through fulfilment, cancellation or forfeiture.

Shared surface. Confirm applicable module grants for each business type.

Integration boundary — Stock reservation and payment settlement

Upstream modules — sales. Consumers — None recorded.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (documentation + selected source excerpt) — Customer reserves goods as layaways (+items) with partial layaway_payments; cancellation forfeits deposits per policy and restores stock allocations; sales_orders defer fulfilment quantities until release; reservation restore must match physical stock (B4 dependency).

Risks — Forfeiture + allocation restore unverified; depends on open B4 stock acceptance.

Selected traces — src/lib/layaways/payout.ts:20

Proposed boundary check — Exercise refused layaway payout. Verify no second credit or tender side effect on retry.



## LAY



Reconcile deferred quantities and customer payments through fulfilment, cancellation or forfeiture.

**DONE-UNTESTED** · core or shared dependency · medium confidence. Layaway and deferred fulfilment

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm']

Remaining — Exercise partial payment, cancellation, deposit forfeiture and allocation restoration Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — SALE. Coordinate — None recorded.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order, Physical demand. Check issues — None recorded. Gates — B4.

Reservations and holds — None recorded

Contract sources — No direct station. Review package evidence and scoped legacy contracts with PM.

Registry workPackages.LAY — 0 requirements, 0 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/layaways/page.tsx`, `src/app/(dashboard)/layaways/page.tsx`, `src/app/api/layaways/route.ts`, `src/app/api/layaways/[id]/route.ts`, `src/app/api/layaways/[id]/forfeit/route.ts`, `src/lib/layaways/payout.ts`, `src/lib/layaways/tax-split.ts`, `src/lib/layaways/paid-in-full.ts`

Tables — layaway_items, layaway_payments, layaways, sales_order_items, sales_orders. SQL history — 0036_sales_orders.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, exact money and posting. src/lib/uom/__tests__/layaways.pglite.test.ts, src/lib/layaways/__tests__/summary-reference.test.ts, src/app/c/[slug]/layaways/__tests__/row-links.test.tsx

**Proposed verification** — Take a partial payment, cancel and retry. Reconcile reserved units, deposit disposition and customer balance without releasing stock twice.

**Acceptance** — Exercise partial payment, cancellation, deposit forfeiture and allocation restoration. Exercise partial payment, cancellation, deposit forfeiture and allocation restoration

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).

## Unit index
Generated planning view. Use `python -B -X utf8 docs/management/execution/context.py ROLE ID` for exact original clauses, tests, blockers and full prerequisites. A queue is not a grant.

| ID | Package | Role | Phase | Rank | State | Prerequisites (first two) | Objective |
|---|---|---|---|---|---|---|---|
| LAY-ACCEPT | LAY | T2 | acceptance | P2 | BACKLOG | SALE-ACCEPT | Exercise partial payment, cancellation, deposit forfeiture and allocation restoration |
