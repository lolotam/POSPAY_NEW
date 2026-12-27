# Tenant reference integrity

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Keep supplied and consumed references inside the authorized company and branch before mutation.

Shared surface. Confirm applicable module grants for each business type.

Integration boundary — Tenant database role, RLS and transaction context

Upstream modules — None recorded. Consumers — data-exchange, identity.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (reviewed-source) — Every transaction sets app.tenant_id and app.branch_ids via set_config before statements run (verified src/lib/db/tenant-context.ts:254-258) and drops role/context afterward; supplied and consumed references must stay inside the authorized company+branch before mutation; tenant rollback must restore isolation; later writer batches and full stock-take validation remain.

Risks — B5/TEN-001: writer-batch coverage incomplete — any writer outside the context is a cross-tenant leak candidate. Tenant rollback proof pending; 177 associations exist but none ran on pin.

Selected traces — src/lib/db/tenant-context.ts:254 set_config('app.tenant_id'), src/lib/db/tenant-context.ts:258 set_config('app.branch_ids')

[Unit index](TASKS.md)



## SEC



Keep supplied and consumed references inside the authorized company and branch before mutation.

**PARTIALLY-IMPLEMENTED** · core or shared dependency · medium confidence. Shared reference checks and first workshop integration

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm']

Remaining — Finish later writer batches, validate full stock-take set before writes and prove tenant rollback Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — None recorded. Coordinate — Identity.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order. Check issues — TEN-001. Gates — B5.

Reservations and holds — None recorded

Contract sources — [007](../../../specs/007-tenant-scoped-references/spec.md)

Registry workPackages.SEC — 42 requirements, 202 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/stock-takes/page.tsx`, `src/app/c/[slug]/stock-takes/[id]/page.tsx`, `src/app/api/stock-takes/[id]/items/route.ts`, `src/app/api/stock-takes/route.ts`, `src/app/api/stock-takes/[id]/route.ts`, `src/lib/validation/tenant-references.ts`, `src/lib/db/test-support/tenant-reference-fixtures.ts`, `src/lib/db/test-support/tenant-reference-equivalence.ts`, `src/lib/branches/document-scope.ts`

Tables — branches, stock_take_items, stock_takes, tenant_usage, tenants, user_scopes, users. SQL history — 0159_attachment_branch_scope, 0167_users_session_version, 0079_stock_takes_and_batches.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, security and privacy. src/lib/validation/__tests__/tenant-references.test.ts, src/lib/validation/__tests__/tenant-references.pglite.test.ts, src/lib/validation/__tests__/tenant-references-concurrency.pg.test.ts

**Proposed verification** — Submit a stock count with one foreign reference at the end. Require whole-request rejection, generic validation where specified and unchanged balances for both tenants.

**Acceptance** — Finish later writer batches, validate full stock-take set before writes and prove tenant rollback. Finish later writer batches, validate full stock-take set before writes and prove tenant rollback

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).
