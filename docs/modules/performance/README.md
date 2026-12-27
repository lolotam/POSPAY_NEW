# Performance assurance

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Establish the current latency and memory baseline before attributing a regression.

Shared surface. Confirm applicable module grants for each business type.

Integration boundary — Benchmark fixture, browser and CI runner

Upstream modules — operations. Consumers — None recorded.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (documentation + selected source excerpt) — Benchmark fixture reproduces navigation/memory/p95 measurement; caching assets exist; no regression may be attributed before baseline exists — baseline itself is the open deliverable.

Risks — Low confidence, unclassified: no reproducible baseline yet; optimization decisions would be blind.

Selected traces — src/app/api/items/route.ts:37

Proposed boundary check — A functioning scoped item query does not prove latency. Record warm and cold distributions against the same fixture.



## PERF



Establish the current latency and memory baseline before attributing a regression.

**Unresolved · PM evidence required** · core or shared dependency · low confidence. Caching and benchmark assets

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm', 'historical issue, inspect the linked disposition']

Remaining — Measure present navigation, memory and p95 against a reproducible fixture before deciding fixes Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — OPS. Coordinate — Operations.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order. Check issues — PERF-001. Gates — B9.

Reservations and holds — None recorded

Contract sources — No direct station. Review package evidence and scoped legacy contracts with PM.

Registry workPackages.PERF — 0 requirements, 0 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/dashboard/page.tsx`, `src/app/c/[slug]/reports/supplier-performance/page.tsx`, `src/app/api/dashboard/stats/route.ts`, `src/app/api/reports/menu-performance/route.ts`, `src/app/api/suppliers/[id]/performance/route.ts`, `stress-tests/artillery/http-load-test.yml`, `stress-tests/artillery/websocket-load-test.yml`, `server.ts`, `src/app/api/items/route.ts`

Tables — activity_logs. SQL history — 0092_performance_indexes.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, load and operational acceptance. src/i18n/__tests__/formatting-performance.test.tsx, src/app/api/__tests__/restaurant-delivery-quote-performance.pglite.test.ts, src/components/landing/page/__tests__/annual-plan-cache.test.ts

**Proposed verification** — Obtain budget and workload approval. Compare cold and warm navigation, query counts, memory growth and p95 on a fixed revision with representative tenant size.

**Acceptance** — Measure present navigation, memory and p95 against a reproducible fixture before deciding fixes. Measure present navigation, memory and p95 against a reproducible fixture before deciding fixes

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).

## Unit index
Generated planning view. Use `python -B -X utf8 docs/management/execution/context.py ROLE ID` for exact original clauses, tests, blockers and full prerequisites. A queue is not a grant.

| ID | Package | Role | Phase | Rank | State | Prerequisites (first two) | Objective |
|---|---|---|---|---|---|---|---|
| PERF-ASSESS | PERF | PM | evidence | P1 | BACKLOG | None recorded | Reconcile evidence. Measure present navigation, memory and p95 against a reproducible fixture before deciding fixes |
| PM-PERF-001 | PERF | PM | triage | P2 | BACKLOG | None recorded | PERFORMANCE_AUDIT.md exists at 5db1a9a1 recording repeated navigation delays (audit lines 12-22 per registry); current latency on the 5db1a9a1 tree is |
