# Import and export

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Trace source rows through validation and persistence with partial outcomes and safe extracts.

Shared surface. Confirm applicable module grants for each business type.

Integration boundary — Import worker, user-supplied files and CSV consumers

Upstream modules — isolation. Consumers — None recorded.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (documentation + selected source excerpt) — User-supplied files enter import jobs; rows validate then persist into customers/items with tenant mapping; invalid rows report partial outcomes; interruption resumable; extracts emit CSV consistent with persisted state.

Risks — Interruption + partial outcome reconciliation unverified; untrusted file input surface.

Selected traces — src/lib/import-export/export-utils.ts:4

Proposed boundary check — Round-trip escaped field values through a scoped export. Include untrusted spreadsheet prefixes and redacted columns.



## DATA



Trace source rows through validation and persistence with partial outcomes and safe extracts.

**DONE-UNTESTED** · core or shared dependency · medium confidence. Bulk file ingestion, jobs and extracts

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm']

Remaining — Reconcile invalid rows, interruption, tenant mapping and CSV results Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — SEC. Coordinate — None recorded.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order. Check issues — None recorded. Gates — B5.

Reservations and holds — None recorded

Contract sources — No direct station. Review package evidence and scoped legacy contracts with PM.

Registry workPackages.DATA — 0 requirements, 0 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/settings/import-export/page.tsx`, `src/app/api/import/execute/route.ts`, `src/app/api/export/route.ts`, `src/app/api/salon-statements/[id]/export/route.ts`, `src/lib/import-export/export-utils.ts`, `src/lib/import-export/import-utils.ts`, `src/lib/import-export/lookup-cache.ts`, `src/lib/import-export/entity-config.ts`

Tables — customers, items. SQL history — None recorded.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit. src/lib/import-export/__tests__/import-utils.test.ts, src/components/import-export/__tests__/i18n-ar.test.tsx, src/components/import-export/__tests__/error-contract.test.tsx

**Proposed verification** — Import a mixed-tenant batch containing one invalid row. Interrupt and resume, reconciling source identities, explicit rejections, applied totals and duplicates.

**Acceptance** — Reconcile invalid rows, interruption, tenant mapping and CSV results. Reconcile invalid rows, interruption, tenant mapping and CSV results

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).

## Unit index
Generated planning view. Use `python -B -X utf8 docs/management/execution/context.py ROLE ID` for exact original clauses, tests, blockers and full prerequisites. A queue is not a grant.

| ID | Package | Role | Phase | Rank | State | Prerequisites (first two) | Objective |
|---|---|---|---|---|---|---|---|
| DATA-ACCEPT | DATA | T2 | acceptance | P2 | BACKLOG | SEC-ACCEPT | Reconcile invalid rows, interruption, tenant mapping and CSV results |
