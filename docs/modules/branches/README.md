# Branch operations

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Resolve effective branch access when a user switches locations or a shared row is consumed.

Shared surface. Confirm applicable module grants for each business type.

Integration boundary — Session refresh and company-level role context

Upstream modules — companies. Consumers — catalog, customers, permissions, suppliers, warehouses.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (reviewed-source) — User resolves effective branch access (branches, user_scopes, user_warehouses); switching branches refreshes session scope; server enforces stale cross-branch mutation refusal via app.branch_ids transaction scope (verified in src/lib/db/tenant-context.ts set_config path).

Risks — Stale-scope mutation refusal unproven end-to-end on pin (B5).

Selected traces — src/lib/db/tenant-context.ts:254-258 set_config app.tenant_id/app.branch_ids



## BR



Resolve effective branch access when a user switches locations or a shared row is consumed.

**DONE-UNTESTED** · core or shared dependency · medium confidence. Branch selection and scoped operations

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm']

Remaining — Switch active branches and refuse stale cross-branch mutations Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — ORG. Coordinate — Identity.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order. Check issues — None recorded. Gates — B5.

Reservations and holds — None recorded

Contract sources — No direct station. Review package evidence and scoped legacy contracts with PM.

Registry workPackages.BR — 0 requirements, 0 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/settings/branches/page.tsx`, `src/app/api/branches/route.ts`, `src/app/api/branches/[id]/route.ts`, `src/app/api/branches/options/route.ts`, `src/lib/branches/http.ts`, `src/lib/branches/index.ts`, `src/lib/branches/scope.ts`, `src/lib/branches/staff.ts`

Tables — branches, user_scopes, user_warehouses. SQL history — 0159_attachment_branch_scope, 0142_activities_branches.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, security and privacy. src/lib/db/__tests__/branches-rls.pglite.test.ts, src/app/api/__tests__/branches-api.pglite.test.ts, src/lib/branches/__tests__/scope-rls.pglite.test.ts

**Proposed verification** — Open two tabs on different branches, revoke one assignment and retry the older write. Require a refusal with no foreign inventory or customer change.

**Acceptance** — Switch active branches and refuse stale cross-branch mutations. Switch active branches and refuse stale cross-branch mutations

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).

## Unit index
Generated planning view. Use `python -B -X utf8 docs/management/execution/context.py ROLE ID` for exact original clauses, tests, blockers and full prerequisites. A queue is not a grant.

| ID | Package | Role | Phase | Rank | State | Prerequisites (first two) | Objective |
|---|---|---|---|---|---|---|---|
| BR-ACCEPT | BR | T2 | acceptance | P2 | BACKLOG | ORG-ACCEPT | Switch active branches and refuse stale cross-branch mutations |
