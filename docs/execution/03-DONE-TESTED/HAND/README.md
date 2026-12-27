# HAND · تسليم المحطة دون اتصال

[Start](../../START-HERE.md) · [Timeline](../../PROJECT-TIMELINE.html) · [Unit records](../../execution-index.json) · [Evidence rules](../../evidence/README.md)

[Module](../../../modules/offline/README.md) · [Rules](../../../engineering/BUSINESS-INVARIANTS.md) · [Delivery policy](../../../delivery-pipeline.md)

Candidate `9e8c0d11beda7e934698e81ca4ceac25f2a5efc3` · original 01 → Regression · T1 · milestone A · acceptance pending. No admission.

## Boundary

Let the operator review offline handoff outcomes without claiming physical print acceptance.

Offline station handoff and review UI only, slice 4C

Offline print and reconnect interfaces changed after historical 4C. Include station replay and real devices.

Historical evidence only · 74f2329ba1c1b16319d63d04042798b36c04ebd9 → 9390b137. QA JOB 67b UI 60/60, JOB 67 retained ten suites 71/71. No device or full print sign-off.

Original source · [specs/022-kitchen-stations/spec.md](../../../../specs/022-kitchen-stations/spec.md) · [specs/022-kitchen-stations/plan.md](../../../../specs/022-kitchen-stations/plan.md) · [specs/022-kitchen-stations/tasks.md](../../../../specs/022-kitchen-stations/tasks.md)

Input packages · [OFF](../../04-DONE-UNTESTED/OFF/README.md)

Decision IDs · G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, GUARD_034, Lock order · Issues — · Gates B10

## Work contract

Repeat bilingual handoff on current device and reconnect. Exclude print activation



Read before proposing writes · [src/components/pos/OfflineTicket.tsx](../../../../src/components/pos/OfflineTicket.tsx) · [drizzle/0171_offline_pos_devices.sql](../../../../drizzle/0171_offline_pos_devices.sql) · [drizzle/0191_kitchen_stations.sql](../../../../drizzle/0191_kitchen_stations.sql) · [src/app/c/(slug)/pos/page.tsx](../../../../src/app/c/%5Bslug%5D/pos/page.tsx) · [src/components/pos/OfflineQueue.tsx](../../../../src/components/pos/OfflineQueue.tsx) · [src/components/pos/OfflineReview.tsx](../../../../src/components/pos/OfflineReview.tsx) · [src/components/pos/OfflineStationReceipts.tsx](../../../../src/components/pos/OfflineStationReceipts.tsx)

UI · [src/app/c/(slug)/pos/page.tsx](../../../../src/app/c/%5Bslug%5D/pos/page.tsx)

API · No direct file. Resolve at the cited unit before changes.

Data · kitchen_station_assignments, kitchen_station_portions, kitchen_stations, pos_offline_action_events, pos_offline_actions, pos_offline_challenges, pos_offline_credentials, pos_offline_credit_allocations, pos_offline_credit_decisions, pos_offline_devices, pos_offline_grants, pos_offline_policy_receipts, pos_offline_reviews · history 0171_offline_pos_devices, 0191_kitchen_stations. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.

Coordination · Offline commit. Proposed paths are review leads only. No write is permitted until a named task, exact file allowlist and lease are approved. Preserve caller compatibility, branch access and the original transaction lock order.

Candidate receipts · src/app/api/__tests__/kitchen-stations-offline-print.pglite.test.ts ('passed', {'passed': 6}) · src/lib/pos/__tests__/offline-station-print.test.ts ('passed', {'passed': 54})

## Independent testing

Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only. desktop and narrow viewport, Arabic RTL and English LTR, keyboard and touch. isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks. paired device, disconnect/reconnect and physical evidence where applicable.

Existing or adjacent suite leads · [src/components/pos/__tests__/OfflineStationReceipts.test.tsx](../../../../src/components/pos/__tests__/OfflineStationReceipts.test.tsx) · [src/components/pos/__tests__/OfflineTicket.test.tsx](../../../../src/components/pos/__tests__/OfflineTicket.test.tsx) · [src/components/pos/__tests__/OfflineReview.test.tsx](../../../../src/components/pos/__tests__/OfflineReview.test.tsx) · [src/components/pos/__tests__/OfflineQueue.test.tsx](../../../../src/components/pos/__tests__/OfflineQueue.test.tsx) · [src/app/api/__tests__/kitchen-stations-offline-print.pglite.test.ts](../../../../src/app/api/__tests__/kitchen-stations-offline-print.pglite.test.ts) · [src/lib/pos/__tests__/offline-station-print.test.ts](../../../../src/lib/pos/__tests__/offline-station-print.test.ts)

Missing proof · 74f2329ba1c1b16319d63d04042798b36c04ebd9 → 9390b137. QA JOB 67b UI 60/60, JOB 67 retained ten suites 71/71. No device or full print sign-off. Candidate execution results in evidence apply only to the named cases.

- [ ] Functional · Interrupt offline reconciliation during operator transfer. Reopen in both languages and compare pending items, acknowledged conflicts and final drawer ownership.
- [ ] Integration · Repeat bilingual handoff on current device and reconnect. Exclude print activation Check inputs OFF against the same revision.
- [ ] Isolation · Repeat the primary request with a foreign tenant ID, wrong branch and revoked permission. Expect denial and no foreign changes.
- [ ] Failure · Reject an invalid boundary and simulate interruption. Re-read state and prove no partial write or private error disclosure.
- [ ] Regression · Repeat the original behavior with a clean session and the affected downstream consumer. Compare with approved reference evidence.
- [ ] Historical 4C · Paired device handoff offline, retry after reconnect in both languages. Require one visible result. No original print sign-off.
- [ ] AC-092/093 · capture ticket, batch and scoped portion timestamps, sibling isolation, withdrawal and original/reprint outcome. Reproduce the failure at line 472 before retest.

Observed result · unaccepted. Capture actual values, environment, revision, fixture and redacted receipt separately. Preserve a failing reproduction in the linked PM issue or submit a bounded defect to the owning developer. Retest a new head independently.

## Definition of done

- [ ] Implementation or scope disposition
- [ ] Developer verification
- [ ] Independent review
- [ ] Independent testing
- [ ] Bug correction or evidenced N/A
- [ ] Retest or evidenced N/A
- [ ] Integration
- [ ] Acceptance

DoD · Repeat bilingual handoff on current device and reconnect. Exclude print activation All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.

## Acceptance references

- [ ] [022:AC-081](../../../../specs/022-kitchen-stations/spec.md) · L245
- [ ] [022:AC-085](../../../../specs/022-kitchen-stations/spec.md) · L249
- [ ] [022:AC-088](../../../../specs/022-kitchen-stations/spec.md) · L252
- [ ] [022:AC-118](../../../../specs/022-kitchen-stations/spec.md) · L298

## Execution units

Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. 3 units across all phases.

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `HAND-022-T092` | P2 · T1 | BACKLOG | — | verify · Tests first · 022:T092 |
| `HAND-022-T102` | P2 · T1 | BACKLOG | — | verify · Implementation · 022:T102, 022:T103 |
| `HAND-ACCEPT` | P2 · T1 | HELD | HAND-022-T092, HAND-022-T102, OFF-ACCEPT | Repeat bilingual handoff on current device and reconnect. Exclude print activation |
