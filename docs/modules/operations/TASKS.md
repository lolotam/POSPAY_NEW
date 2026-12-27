# operations · [Scope](README.md)

## Unit index
Generated planning view. Use `python -B -X utf8 docs/management/execution/context.py ROLE ID` for exact original clauses, tests, blockers and full prerequisites. A queue is not a grant.

| ID | Package | Role | Phase | Rank | State | Prerequisites (first two) | Objective |
|---|---|---|---|---|---|---|---|
| PM-OPS-001 | OPS | PM | triage | P0 | BACKLOG | None recorded | Unchanged at 5db1a9a1: health/route.ts returns constant status 'ok' with version fallback '1.0.0' while package.json is 1.0.7; railway.json sets healt |
| PM-OPS-003 | OPS | PM | triage | P0 | BACKLOG | None recorded | Docs exist at 5db1a9a1 (DEPLOY_DOKPLOY.md, PG18_UPGRADE_RUNBOOK.md and ATTACHMENTS_PRIVATE_ROLLOUT references), but the actual target, private deliver |
| PM-AI-001 | OPS | PM | triage | P1 | BACKLOG | None recorded | Routing precedence is clear in G4. Separate owner-ratified constitution wording alignment remains. |
| PM-AI-002 | OPS | PM | triage | P1 | BACKLOG | None recorded | The protected CLAUDE adapter imports AGENTS. The repeated binding table is absent in both. Documentation scope only. |
| PM-AI-003 | OPS | PM | triage | P1 | BACKLOG | None recorded | Unified policy exists (docs/delivery-pipeline.md, G4/G8 ratified 2026-12-25, tiers at lines 15-23 and review rules at 35-52) but trigger definitions f |
| PM-PERF-002 | OPS | PM | triage | P1 | BACKLOG | None recorded | Mitigation has evolved at 5db1a9a1: ci.yml documents the OOM history (default ~4GB OOMed 2026-12-13 PR #191 raised to 6144; 6144 OOMed at 191s on Draf |
| SUITE-001 | OPS | PM | evidence | P1 | BACKLOG | None recorded | Confirm scope and independent reviewer for submitted tests SUITE-001 |
| SUITE-006 | OPS | PM | evidence | P1 | BACKLOG | None recorded | Confirm scope and independent reviewer for submitted tests SUITE-006 |
| SUITE-011 | OPS | PM | evidence | P1 | BACKLOG | None recorded | Confirm scope and independent reviewer for submitted tests SUITE-011 |
| SUITE-016 | OPS | PM | evidence | P1 | BACKLOG | None recorded | Confirm scope and independent reviewer for submitted tests SUITE-016 |
| SUITE-021 | OPS | PM | evidence | P1 | BACKLOG | None recorded | Confirm scope and independent reviewer for submitted tests SUITE-021 |
| SUITE-026 | OPS | PM | evidence | P1 | BACKLOG | None recorded | Confirm scope and independent reviewer for submitted tests SUITE-026 |
| SUITE-031 | OPS | PM | evidence | P1 | BACKLOG | None recorded | Confirm scope and independent reviewer for submitted tests SUITE-031 |
| SUITE-036 | OPS | PM | evidence | P1 | BACKLOG | None recorded | Confirm scope and independent reviewer for submitted tests SUITE-036 |
| SUITE-041 | OPS | PM | evidence | P1 | BACKLOG | None recorded | Confirm scope and independent reviewer for submitted tests SUITE-041 |
| SUITE-046 | OPS | PM | evidence | P1 | BACKLOG | None recorded | Confirm scope and independent reviewer for submitted tests SUITE-046 |
| SUITE-051 | OPS | PM | evidence | P1 | BACKLOG | None recorded | Confirm scope and independent reviewer for submitted tests SUITE-051 |
| INF-01 | OPS | PM | 04.4 | P0 | BLOCKED | None recorded | Capture canonical scope |
| INF-02 | OPS | PM | 04.4 | P0 | BLOCKED | INF-01 | Version identity map |
| INF-06 | OPS | PM | 04.4 | P0 | BLOCKED | INF-01 | Persistent state |
| INF-07 | OPS | PM | 04.4 | P0 | BLOCKED | INF-06 | Identity and permissions |
| INF-08 | OPS | PM | 04.4 | P0 | BLOCKED | INF-06, INF-07 | Atomic claim |
| INF-12 | OPS | PM | 04.4 | P0 | BLOCKED | INF-08 | Renewal and fencing |
| INF-11 | OPS | PM | 04.4 | P0 | BLOCKED | INF-09, INF-10 | Conflict-aware selection |
| INF-03 | OPS | PM | 04.4 | P1 | BLOCKED | INF-02 | Project field adapter |
| INF-04 | OPS | PM | 04.4 | P1 | BLOCKED | INF-02 | Issue publisher |
| INF-05 | OPS | PM | 04.4 | P1 | BLOCKED | INF-03, INF-04 | Outbox and reconciliation |
| INF-15 | OPS | PM | 04.4 | P1 | BLOCKED | INF-06, INF-07 | Audit log |
| INF-09 | OPS | PM | 04.4 | P1 | BLOCKED | INF-08 | File and domain exclusion |
| INF-16 | OPS | PM | 04.4 | P1 | BLOCKED | INF-05, INF-15 | Retry and quotas |
| INF-17 | OPS | PM | 04.4 | P1 | BLOCKED | INF-07, INF-15 | Budget admission |
| INF-10 | OPS | PM | 04.4 | P1 | BLOCKED | INF-09 | Migration lease |
| INF-13 | OPS | PM | 04.4 | P1 | BLOCKED | INF-12 | Recovery |
| INF-14 | OPS | PM | 04.4 | P1 | BLOCKED | INF-05, INF-07 +2 | Authenticated MCP |
| INF-18 | OPS | PM | 04.4 | P1 | BLOCKED | INF-13, INF-14 +2 | Isolated runner |
| INF-19 | OPS | PM | 04.4 | P1 | BLOCKED | INF-18 | Pause and cancellation |
| INF-20 | OPS | PM | 04.4 | P1 | BLOCKED | INF-18 | Independent review |
| INF-21 | OPS | PM | 04.4 | P1 | BLOCKED | INF-20 | Test handoff |
| INF-22 | OPS | PM | 04.4 | P1 | BLOCKED | INF-21 | Defect cycle |
| INF-23 | OPS | PM | 04.4 | P1 | BLOCKED | INF-20, INF-22 | PR and CI adapter |
| INF-24 | OPS | PM | 04.4 | P1 | BLOCKED | INF-19, INF-23 | Recovery rehearsal |
| INF-25 | OPS | PM | 04.5 | P1 | BLOCKED | INF-24 | Controlled pilot |
| OPS-DELIVER | OPS | D1 | delivery | P1 | BACKLOG | WORK-ACCEPT | Separate readiness from liveness, verify target ownership, restore rehearsal and rollback |
| OPS-ACCEPT | OPS | T3 | acceptance | P1 | BACKLOG | OPS-DELIVER, WORK-ACCEPT | Separate readiness from liveness, verify target ownership, restore rehearsal and rollback |
