# Customer records

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Maintain scoped customer identity, editing and transaction history through duplicate handling.

Shared surface. Confirm applicable module grants for each business type.

Integration boundary — Sales, loyalty and credit policy

Upstream modules — branches. Consumers — credit, loyalty.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (documentation + selected source excerpt) — Scoped CRUD on customers with branch access checks; duplicate detection/merge keeps linked invoices and balances intact; history remains attributable after merge.

Risks — Duplicate merge + linked retention unverified; feeds credit/loyalty surfaces.

Selected traces — src/lib/customers/policy.ts:25

Proposed boundary check — Check buyer refusal and the HTTP error projection for a restricted buyer without leaking another company.



## CUS



Maintain scoped customer identity, editing and transaction history through duplicate handling.

**DONE-UNTESTED** · core or shared dependency · medium confidence. Customer directory and scoped editing

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm']

Remaining — Verify duplicates, linked invoice retention and branch access Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — BR. Coordinate — Customer exposure.

Decisions — Existing customer credit, 031:D2, G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order. Check issues — None recorded. Gates — B5.

Reservations and holds — None recorded

Contract sources — No direct station. Review package evidence and scoped legacy contracts with PM.

Registry workPackages.CUS — 0 requirements, 0 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/customers/page.tsx`, `src/app/(dashboard)/customers/page.tsx`, `src/app/api/customers/route.ts`, `src/app/api/customers/[id]/route.ts`, `src/app/api/customers/[id]/credit/route.ts`, `src/lib/customers/policy.ts`, `src/lib/customers/credit-limit.ts`

Tables — customers. SQL history — None recorded.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit. src/lib/customers/__tests__/capacity.pg.test.ts, src/app/api/__tests__/wo-cancel-two-customers.pg.test.ts, src/app/api/customers/[id]/credit/__tests__/route.test.ts

**Proposed verification** — Update a linked customer from a second branch with stale authority. Check scoped refusal, duplicate handling and unchanged issued documents.

**Acceptance** — Verify duplicates, linked invoice retention and branch access. Verify duplicates, linked invoice retention and branch access

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).

## Unit index
Generated planning view. Use `python -B -X utf8 docs/management/execution/context.py ROLE ID` for exact original clauses, tests, blockers and full prerequisites. A queue is not a grant.

| ID | Package | Role | Phase | Rank | State | Prerequisites (first two) | Objective |
|---|---|---|---|---|---|---|---|
| CUS-ACCEPT | CUS | T2 | acceptance | P2 | BACKLOG | BR-ACCEPT | Verify duplicates, linked invoice retention and branch access |
