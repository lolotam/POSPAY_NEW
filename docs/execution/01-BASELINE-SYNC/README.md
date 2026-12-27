# 01 · Baseline

[Start](../START-HERE.md) · [Timeline](../PROJECT-TIMELINE.html) · [Unit records](../execution-index.json) · [Evidence rules](../evidence/README.md)

مزامنة الأساس · PM · 25 routing records · 25 direct or inherited holds · planning snapshot.

## Entry and order

Confirm selected blobs, provenance, migration chain and review route. Compare protected paths and upstream hashes. Run product checks on the candidate and reconcile recovery before publication.

Topological order only. Check dependencies and file ownership with the lead. Parallel read-only case design is possible in separate scopes. Serialize ledger, money, sales, shared order writers and the migration chain. Cross-phase dependencies take precedence over numbering.

## Scope

[OPS](../05-PARTIALLY-IMPLEMENTED/OPS/README.md)

## Checklist

- [ ] Implementation or scope disposition
- [ ] Developer verification
- [ ] Independent review
- [ ] Independent testing
- [ ] Bug correction or evidenced N/A
- [ ] Retest or evidenced N/A
- [ ] Integration
- [ ] Acceptance

Use the task and package links for original clauses, applicable files, test scenarios and retained evidence. Owner decision when scope, access, G3, GUARD_034, external costs or G8 is unresolved.

## Exit

Independent reviews, CI, approved integration, seed verification and rollback receipt. Record exact SHA, linked test results, human approval and all exceptions. Missing, stale or inconclusive evidence stays open.

[Commit and blob ledger](manifest.json) · [Controls](../../management/AUTOMATION.md) · [Pilot](../../management/DELIVERY.md)

Upstream `238c0866865690aed68d24f20f3791f04876434a` → local product `6ab399e143d1f5a3d0221fd940b2cd7f77fa3851`. No merge or role refresh. Excluded records are evidence only. Never copy a whole tree over management. For the next sync use actual accepted target and compare each path. Restore local recovery into a separate checkout only. Revert reviewed deltas in reverse order after approval. Never reverse an applied migration by rewriting history.

- [ ] INF-01 · Registry and exact candidate context validated locally. No authorized live board.
- [ ] INF-02 · Stable import IDs and graph verified locally. Remote duplicate search pending.
- [ ] INF-06 · Local SQLite, no operational data loaded.
- [ ] INF-03 · Project adapter is not authenticated. No read:project permission. No external writes.
- [ ] INF-04 · Publishing deferred by owner. Public Issues must not carry the private sample.
- [ ] INF-07 · Local capability checks only. Separate team identities and OS isolation pending.
- [ ] INF-05 · Local outbox recovery only. No external uncertain-write rehearsal.
- [ ] INF-08 · Local transactional claim. No live ownership.
- [ ] INF-15 · Local audit history only. Secure retention and alerts pending.
- [ ] INF-09 · Local conflict prevention. PM still verifies actual writer closure.
- [ ] INF-12 · Local heartbeat and fencing. No external stale-writer control.
- [ ] INF-16 · Local limits. No external rate envelope proven.
- [ ] INF-17 · Local budget guards. No paid service approved.
- [ ] INF-10 · Local lease. 0192 occupied. Next number requires new grant.
- [ ] INF-13 · Local restart and quarantine. Operator recovery drill pending.
- [ ] INF-11 · Local selection uses reservations. No live queue enabled.
- [ ] INF-14 · 11 local stdio tools. Role-scoped status and spoof refusals verified on disposable grants. No live client credentials.
- [ ] INF-18 · Supervised child process fixture and separate T3 instruction trials. No automatic T3 dispatch or continuous admission.
- [ ] INF-19 · Local pause and cancellation checks only. No remote runner revocation proof.
- [ ] INF-20 · Local review transitions. Real independent approvals required.
- [ ] INF-21 · Local handoff. Independent acceptance on new head pending.
- [ ] INF-22 · Fixture repair and retest. Live defect workflow unproven.
- [ ] INF-23 · Evidence adapter only. Real PR, CI and authorized integration pending.
- [ ] INF-24 · Local backup and recovery exercise. Live restore not demonstrated.
- [ ] INF-25 · CAT-DELIVER held. No admission or product change.

## Routing

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `INF-01` | P0 · PM | HELD | — | Capture canonical scope |
| `INF-02` | P0 · PM | HELD | INF-01 | Version identity map |
| `INF-06` | P0 · PM | HELD | INF-01 | Persistent state |
| `INF-03` | P1 · PM | HELD | INF-02 | Project field adapter |
| `INF-04` | P1 · PM | HELD | INF-02 | Issue publisher |
| `INF-07` | P0 · PM | HELD | INF-06 | Identity and permissions |
| `INF-05` | P1 · PM | HELD | INF-03, INF-04 | Outbox and reconciliation |
| `INF-08` | P0 · PM | HELD | INF-06, INF-07 | Atomic claim |
| `INF-15` | P1 · PM | HELD | INF-06, INF-07 | Audit log |
| `INF-09` | P1 · PM | HELD | INF-08 | File and domain exclusion |
| `INF-12` | P0 · PM | HELD | INF-08 | Renewal and fencing |
| `INF-16` | P1 · PM | HELD | INF-05, INF-15 | Retry and quotas |
| `INF-17` | P1 · PM | HELD | INF-07, INF-15 | Budget admission |
| `INF-10` | P1 · PM | HELD | INF-09 | Migration lease |
| `INF-13` | P1 · PM | HELD | INF-12 | Recovery |
| `INF-11` | P0 · PM | HELD | INF-09, INF-10 | Conflict-aware selection |
| `INF-14` | P1 · PM | HELD | INF-05, INF-07, INF-11, INF-12 | Authenticated MCP |
| `INF-18` | P1 · PM | HELD | INF-13, INF-14, INF-16, INF-17 | Isolated runner |
| `INF-19` | P1 · PM | HELD | INF-18 | Pause and cancellation |
| `INF-20` | P1 · PM | HELD | INF-18 | Independent review |
| `INF-21` | P1 · PM | HELD | INF-20 | Test handoff |
| `INF-22` | P1 · PM | HELD | INF-21 | Defect cycle |
| `INF-23` | P1 · PM | HELD | INF-20, INF-22 | PR and CI adapter |
| `INF-24` | P1 · PM | HELD | INF-19, INF-23 | Recovery rehearsal |
| `INF-25` | P1 · PM | HELD | INF-24 | Controlled pilot |
