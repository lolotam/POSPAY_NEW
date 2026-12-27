# FIFO inventory costing

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Retain acquisition position, residual amount and traceable unwind for every consumed layer.

Retail, supermarket and stock-consuming service or restaurant workflows

Integration boundary — Stock movements and accounting journal

Upstream modules — accounting, inventory. Consumers — production.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (documentation + selected source excerpt) — Target design: every acquisition creates a cost layer (item_cost_history); consumption consumes layers deterministically FIFO with residual amounts traceable; unwind on returns at original cost; results tie to gl_entries. Today no dedicated layer ledger exists — COGS derives from current movement costs only.

Risks — Not started: reported COGS cannot prove acquisition-position correctness or GL tie-out.

Selected traces — src/lib/accounting/post-if-enabled.ts:41

Proposed boundary check — The posting switch is only an integration point. Prove layer depletion and restoration separately with posting disabled and enabled.

[Unit index](TASKS.md)



## FIFO



Retain acquisition position, residual amount and traceable unwind for every consumed layer.

**NOT-STARTED** · core or shared dependency · medium confidence. No dedicated FIFO layer ledger

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm', 'linked tests are adjacent only']

Remaining — Build opening layers, deterministic consumption, original-cost unwind and GL tie-out No verified end-to-end suite for new capability. Existing links concern legacy or adjacent paths.

Integration inputs — LEDGER, GL. Coordinate — DDL and journal, Stock and holds.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order, Migration sequence. Check issues — None recorded. Gates — B4.

Reservations and holds — None recorded

Contract sources — [028](../../../specs/028-fifo-cogs/spec.md)

Registry workPackages.FIFO — 97 requirements, 33 original tasks and 314 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/stock-movements/page.tsx`, `src/app/api/stock-movements/route.ts`, `src/lib/accounting/post-if-enabled.ts`

Tables — gl_entries, item_cost_history, stock_movements. SQL history — None recorded.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, exact money and posting, stock reconciliation, PG concurrency and idempotency. src/lib/accounting/__tests__/post-if-enabled.test.ts

**Proposed verification** — Consume across two differently priced layers and partially reverse. Compare cumulative integer oracle, cost residual, warehouse sequence and balanced postings under contention.

**Acceptance** — Build opening layers, deterministic consumption, original-cost unwind and GL tie-out. Build opening layers, deterministic consumption, original-cost unwind and GL tie-out

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).
