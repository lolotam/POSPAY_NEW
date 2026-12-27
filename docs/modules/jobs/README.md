# Background processing

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Recover scheduled deposit work and periodic tasks without repeating delivered effects.

Shared surface. Confirm applicable module grants for each business type.

Integration boundary — Server timers, cron, notifications and retries

Upstream modules — notifications. Consumers — operations.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (documentation + selected source excerpt) — Server timers/cron drive scheduled work: service_deposit_work retries and periodic cleanup (e.g. src/app/api/cron/cleanup-held-sales timer signal); delivered effects must dedupe across restarts; backlog drains in order; failed deliveries alert via notification_logs.

Risks — Restart/dedup proof pending (B9); duplicate effects would corrupt money/stock records.

Selected traces — src/lib/appointments/deposits/work.ts:31

Proposed boundary check — Interrupt a deposit worker after provider response. Reconcile durable due state and prohibit a second charge.



## WORK



Recover scheduled deposit work and periodic tasks without repeating delivered effects.

**DONE-UNTESTED** · core or shared dependency · medium confidence. Timers and deposit retries

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm', 'external acceptance pending']

Remaining — Prove restart, backlog drainage, deduplication and failed delivery alerting Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — MSG. Coordinate — Operations.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order. Check issues — OPS-002. Gates — B9.

Reservations and holds — None recorded

Contract sources — No direct station. Review package evidence and scoped legacy contracts with PM.

Registry workPackages.WORK — 0 requirements, 0 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/api/cron/calculate-storage/route.ts`, `src/app/api/cron/cleanup-held-sales/route.ts`, `src/app/api/cron/enforce-subscriptions/route.ts`, `server.ts`, `src/lib/appointments/deposits/work.ts`

Tables — notification_logs, service_deposit_work. SQL history — None recorded.

Checks — regression, negative cases, API, permissions, tenant isolation, database integration, rollback, unit, load and operational acceptance. src/app/api/cron/__tests__/calculate-storage.test.ts, src/app/api/cron/__tests__/staff-document-expiry.pglite.test.ts, src/app/c/[slug]/work-orders/[id]/__tests__/background-refresh.test.tsx

**Proposed verification** — Interrupt a scheduled deposit job after persistence but before acknowledgement. Resume from the checkpoint and verify deduplication and backlog recovery.

**Acceptance** — Prove restart, backlog drainage, deduplication and failed delivery alerting. Prove restart, backlog drainage, deduplication and failed delivery alerting

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).

## Unit index
Generated planning view. Use `python -B -X utf8 docs/management/execution/context.py ROLE ID` for exact original clauses, tests, blockers and full prerequisites. A queue is not a grant.

| ID | Package | Role | Phase | Rank | State | Prerequisites (first two) | Objective |
|---|---|---|---|---|---|---|---|
| PM-OPS-002 | WORK | PM | triage | P2 | BACKLOG | None recorded | risk requiring investigation — **Worker backlog visibility.** server.ts:442–447 and deposits/work.ts:228–245. Ordered bounded tenant scans, serial ten |
| PM-B9 | WORK | PM | release-gate | P0 | BLOCKED | OPS-ACCEPT, PERF-ASSESS +3 | OPS-001, OPS-003 · release acceptance |
| WORK-ACCEPT | WORK | T2 | acceptance | P2 | BACKLOG | MSG-ACCEPT | Prove restart, backlog drainage, deduplication and failed delivery alerting |
