# Runtime and deployment

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Distinguish server availability from actual readiness and coordinate migration and restore evidence.

Shared surface. Confirm applicable module grants for each business type.

Integration boundary — Hosting, database and process lifecycle

Upstream modules — jobs. Consumers — performance.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (documentation + selected source excerpt) — Server boots (server.ts) with health endpoints; health currently static — must distinguish liveness from real readiness (DB/migrations); migration adapter owns target state; restore rehearsal + rollback procedure unproven.

Risks — Static health can mark a broken instance ready; restore rehearsal open (B9).

Selected traces — src/app/api/health/route.ts:3

Proposed boundary check — Health GET returns status, time and version. Require independent database readiness and recovery proof.

[Unit index](TASKS.md)



## OPS



Distinguish server availability from actual readiness and coordinate migration and restore evidence.

**PARTIALLY-IMPLEMENTED** · core or shared dependency · medium confidence. Server start, static health and migration adapter

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm', 'external acceptance pending', 'historical issue, inspect the linked disposition']

Remaining — Separate readiness from liveness, verify target ownership, restore rehearsal and rollback Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — WORK. Coordinate — Operations.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order. Check issues — OPS-001, OPS-003, PERF-002, AI-001, AI-002, AI-003. Gates — B9.

Reservations and holds — Read-only readiness evidence only. No production operation or secret access.

Contract sources — No direct station. Review package evidence and scoped legacy contracts with PM.

Registry workPackages.OPS — 0 requirements, 0 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/api/health/route.ts`, `server.ts`, `src/lib/websocket/server.ts`, `src/i18n/formatting-server.ts`

Tables — tenant_usage. SQL history — None recorded.

Checks — regression, negative cases, API, permissions, tenant isolation, database integration, rollback, unit, load and operational acceptance. eslint-rules/__tests__/no-raw-palette.test.js, src/__tests__/d6-remove-tiers-migration.pglite.test.ts, src/__tests__/migrations-from-empty.pglite.test.ts

**Proposed verification** — Compare liveness with a failed dependency, then rehearse recovery in an approved isolated target. Record actual ownership, alert delivery and rollback evidence.

**Acceptance** — Separate readiness from liveness, verify target ownership, restore rehearsal and rollback. Separate readiness from liveness, verify target ownership, restore rehearsal and rollback

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).
