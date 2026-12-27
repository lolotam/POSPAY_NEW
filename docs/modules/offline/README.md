# Offline checkout and recovery

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Recover device actions once, preserve cashier evidence and distinguish handoff from physical printing.

Shared surface. Confirm applicable module grants for each business type.

Integration boundary — Device store, sync, reconnect and settlement review

Upstream modules — register, sales. Consumers — kitchen, restaurant, units.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (documentation + selected source excerpt) — Device queues actions locally (pos_offline_actions/events) with credentials + challenges for authority; on reconnect, reconciliation replays each action exactly once with cashier evidence preserved (pos_offline_reviews, policy_receipts); credit spends consume offline grant allocations; interruption after payment then double reconnect must yield exactly one sale; station handoff (HAND) passed historical runs only, print activation excluded.

Risks — Exactly-once recovery after payment interruption + double reconnect unproven (B8); duplicate or lost sale is money-loss grade. HAND historical run only — evidence not current on pin.

Selected traces — src/lib/pos/offline/cash.ts:14

Proposed boundary check — Reconstruct exact cash and reject online-only settlement while disconnected. Verify single effect after replay.

[Unit index](TASKS.md)



## OFF



Recover device actions once, preserve cashier evidence and distinguish handoff from physical printing.

**DONE-UNTESTED** · core or shared dependency · medium confidence. Device queue, reconciliation and recovery

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm', 'historical evidence with exclusions']

Remaining — Interrupt after payment, reconnect twice, verify one sale and safe review Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — POS, SALE. Coordinate — POS shell, Customer exposure, Offline commit.

Decisions — 031:D2, 030:C12, G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order, Request identity. Check issues — None recorded. Gates — B8.

Reservations and holds — None recorded

Contract sources — [006](../../../specs/006-offline-pos/spec.md)

Registry workPackages.OFF — 129 requirements, 175 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/pos/page.tsx`, `src/app/api/pos/offline/sync/route.ts`, `src/app/api/pos/offline/audit/route.ts`, `src/app/api/pos/offline/ready/route.ts`, `src/lib/pos/offline/cash.ts`, `src/lib/pos/offline/late.ts`, `src/lib/pos/offline/sync.ts`, `src/lib/pos/offline/grant.ts`

Tables — pos_offline_action_events, pos_offline_actions, pos_offline_challenges, pos_offline_credentials, pos_offline_credit_allocations, pos_offline_credit_decisions, pos_offline_devices, pos_offline_grants, pos_offline_policy_receipts, pos_offline_reviews. SQL history — 0171_offline_pos_devices, 0172_offline_pos_credit, 0173_offline_pos_credit_decisions.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, offline recovery, PG concurrency and idempotency. e2e/tests/ui-workflows/12-offline-pos.spec.ts, e2e/tests/ui-workflows/13-offline-pos-recovery.spec.ts, e2e/tests/ui-workflows/14-offline-pos-reconciliation.spec.ts

**Proposed verification** — Disconnect immediately after payment. Replay twice with changed grants and verify one accepted effect or a visible recoverable conflict with the original cashier identity.

**Acceptance** — Interrupt after payment, reconnect twice, verify one sale and safe review. Interrupt after payment, reconnect twice, verify one sale and safe review

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).



## HAND



Let the operator review offline handoff outcomes without claiming physical print acceptance.

**DONE-TESTED** · core or shared dependency · high confidence. Offline station handoff and review UI only, slice 4C

Evidence status — ['historical run only', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm', 'bounded historical success', 'partial verification with explicit exclusions']

Remaining — Repeat bilingual handoff on current device and reconnect. Exclude print activation 74f2329ba1c1b16319d63d04042798b36c04ebd9 → 9390b137. QA JOB 67b UI 60/60, JOB 67 retained ten suites 71/71. No device or full print sign-off.

Integration inputs — OFF. Coordinate — Offline commit.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, GUARD_034, Lock order. Check issues — None recorded. Gates — B10.

Reservations and holds — 022-5A

Contract sources — [022](../../../specs/022-kitchen-stations/spec.md)

Registry workPackages.HAND — 0 requirements, 3 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/pos/page.tsx`, `src/components/pos/OfflineStationReceipts.tsx`, `src/components/pos/OfflineTicket.tsx`, `src/components/pos/OfflineReview.tsx`, `src/components/pos/OfflineQueue.tsx`

Tables — kitchen_station_assignments, kitchen_station_portions, kitchen_stations, pos_offline_action_events, pos_offline_actions, pos_offline_challenges, pos_offline_credentials, pos_offline_credit_allocations, pos_offline_credit_decisions, pos_offline_devices, pos_offline_grants, pos_offline_policy_receipts, pos_offline_reviews. SQL history — 0171_offline_pos_devices, 0191_kitchen_stations.

Checks — regression, negative cases, browser journey, Arabic/English, responsive, database integration, rollback, unit, offline recovery, manual hardware. src/components/pos/__tests__/OfflineStationReceipts.test.tsx, src/components/pos/__tests__/OfflineTicket.test.tsx, src/components/pos/__tests__/OfflineReview.test.tsx

**Proposed verification** — Interrupt offline reconciliation during operator transfer. Reopen in both languages and compare pending items, acknowledged conflicts and final drawer ownership.

**Acceptance** — Repeat bilingual handoff on current device and reconnect. Exclude print activation. Repeat bilingual handoff on current device and reconnect. Exclude print activation

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).
