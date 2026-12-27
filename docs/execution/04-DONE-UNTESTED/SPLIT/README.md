# SPLIT · تقسيم الفاتورة

[Start](../../START-HERE.md) · [Timeline](../../PROJECT-TIMELINE.html) · [Unit records](../../execution-index.json) · [Evidence rules](../../evidence/README.md)

[Module](../../../modules/restaurant/README.md) · [Rules](../../../engineering/BUSINESS-INVARIANTS.md) · [Delivery policy](../../../delivery-pipeline.md)

Candidate `6613847dab4890613798e88b46a9987d183c8380` · original 02 → Existing workflows · T2 · milestone A · acceptance pending. No admission.

## Boundary

Keep the saved bill consistent through seating, service charge, split, kitchen edits and settlement.

Item and equal bill parts

Split fixture changed. Verify split ancestry with void and competing transfers.

Historical evidence only · No scoped pass credited here.

Original source · [specs/009-bill-split/spec.md](../../../../specs/009-bill-split/spec.md) · [specs/009-bill-split/plan.md](../../../../specs/009-bill-split/plan.md) · [specs/009-bill-split/tasks.md](../../../../specs/009-bill-split/tasks.md)

Input packages · [REST](../REST/README.md) · [PAY](../PAY/README.md)

Decision IDs · G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order · Issues — · Gates B8

## Work contract

Reconcile last part, void and collection races on real PostgreSQL



Read before proposing writes · [src/lib/db/test-support/restaurant-bill-split-fixture.ts](../../../../src/lib/db/test-support/restaurant-bill-split-fixture.ts) · [drizzle/0175_restaurant_bill_split.sql](../../../../drizzle/0175_restaurant_bill_split.sql) · [drizzle/0179_restaurant_delivery_split.sql](../../../../drizzle/0179_restaurant_delivery_split.sql) · [src/app/api/restaurant-orders/(id)/split/route.ts](../../../../src/app/api/restaurant-orders/%5Bid%5D/split/route.ts) · [src/app/c/(slug)/pos/page.tsx](../../../../src/app/c/%5Bslug%5D/pos/page.tsx) · [src/lib/pos/restaurant-bill-split-apply.ts](../../../../src/lib/pos/restaurant-bill-split-apply.ts) · [src/lib/pos/restaurant-bill-split-id.ts](../../../../src/lib/pos/restaurant-bill-split-id.ts) · [src/lib/pos/restaurant-bill-split.ts](../../../../src/lib/pos/restaurant-bill-split.ts) · [src/lib/pos/restaurant-bill.ts](../../../../src/lib/pos/restaurant-bill.ts) · [src/lib/pos/split-issuance.ts](../../../../src/lib/pos/split-issuance.ts)

UI · [src/app/c/(slug)/pos/page.tsx](../../../../src/app/c/%5Bslug%5D/pos/page.tsx)

API · [src/app/api/restaurant-orders/(id)/split/route.ts](../../../../src/app/api/restaurant-orders/%5Bid%5D/split/route.ts)

Data · restaurant_bill_part_lines, restaurant_bill_parts · history 0175_restaurant_bill_split, 0179_restaurant_delivery_split. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.

Coordination · Sales commit, POS shell. Proposed paths are review leads only. No write is permitted until a named task, exact file allowlist and lease are approved. Preserve caller compatibility, branch access and the original transaction lock order.

Candidate receipts · No direct candidate receipt linked.

## Independent testing

Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only. desktop and narrow viewport, Arabic RTL and English LTR, keyboard and touch. isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks.

Existing or adjacent suite leads · [src/lib/pos/__tests__/restaurant-bill-split.test.ts](../../../../src/lib/pos/__tests__/restaurant-bill-split.test.ts) · [e2e/tests/ui-workflows/12-restaurant-bill-split.spec.ts](../../../../e2e/tests/ui-workflows/12-restaurant-bill-split.spec.ts) · [src/app/api/__tests__/restaurant-bill-split.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-bill-split.pglite.test.ts) · [src/lib/pos/__tests__/restaurant-bill-split-residual.test.ts](../../../../src/lib/pos/__tests__/restaurant-bill-split-residual.test.ts) · [src/app/api/__tests__/restaurant-bill-split-edit.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-bill-split-edit.pglite.test.ts) · [src/app/api/__tests__/restaurant-bill-split-equal.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-bill-split-equal.pglite.test.ts) · [src/app/api/__tests__/restaurant-bill-split-shift.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-bill-split-shift.pglite.test.ts) · [src/app/api/__tests__/restaurant-bill-split-guards.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-bill-split-guards.pglite.test.ts) · [src/app/api/__tests__/restaurant-bill-split-serial.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-bill-split-serial.pglite.test.ts) · [src/lib/db/__tests__/restaurant-bill-split-fixture.pglite.test.ts](../../../../src/lib/db/__tests__/restaurant-bill-split-fixture.pglite.test.ts) · [src/app/api/__tests__/restaurant-bill-split-kitchen.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-bill-split-kitchen.pglite.test.ts) · [src/app/api/__tests__/restaurant-bill-split-loyalty.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-bill-split-loyalty.pglite.test.ts) · [src/app/api/__tests__/restaurant-bill-split-returns.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-bill-split-returns.pglite.test.ts) · [src/lib/db/__tests__/restaurant-bill-split-ancestry.pglite.test.ts](../../../../src/lib/db/__tests__/restaurant-bill-split-ancestry.pglite.test.ts) · [src/lib/pos/__tests__/restaurant-bill-split-concurrency.pg.test.ts](../../../../src/lib/pos/__tests__/restaurant-bill-split-concurrency.pg.test.ts) · [src/app/api/__tests__/restaurant-bill-split-delivery.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-bill-split-delivery.pglite.test.ts) · [src/app/api/__tests__/restaurant-bill-split-realtime.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-bill-split-realtime.pglite.test.ts) · [src/app/api/__tests__/restaurant-bill-split-recovery.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-bill-split-recovery.pglite.test.ts) · [src/app/api/__tests__/restaurant-bill-split-terminal.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-bill-split-terminal.pglite.test.ts) · [src/lib/db/__tests__/restaurant-bill-split-migration.pglite.test.ts](../../../../src/lib/db/__tests__/restaurant-bill-split-migration.pglite.test.ts) · [src/app/api/__tests__/restaurant-bill-split-reporting.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-bill-split-reporting.pglite.test.ts) · [src/app/api/__tests__/restaurant-bill-split-accounting.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-bill-split-accounting.pglite.test.ts) · [src/app/api/__tests__/restaurant-bill-split-components.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-bill-split-components.pglite.test.ts) · [src/app/api/__tests__/restaurant-bill-split-on-account.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-bill-split-on-account.pglite.test.ts) · [src/app/api/__tests__/restaurant-bill-split-settlement.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-bill-split-settlement.pglite.test.ts) · [src/app/api/__tests__/restaurant-bill-split-sale-detail.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-bill-split-sale-detail.pglite.test.ts) · [src/app/api/__tests__/restaurant-bill-split-redistribute.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-bill-split-redistribute.pglite.test.ts) · [src/app/api/__tests__/restaurant-bill-split-delivery-void.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-bill-split-delivery-void.pglite.test.ts) · [src/app/api/__tests__/restaurant-bill-split-serial-payment.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-bill-split-serial-payment.pglite.test.ts) · [src/lib/db/__tests__/restaurant-bill-split-delivery-ancestry.pglite.test.ts](../../../../src/lib/db/__tests__/restaurant-bill-split-delivery-ancestry.pglite.test.ts) · [src/lib/billing/__tests__/delete-tenant-restaurant-bill-split.pglite.test.ts](../../../../src/lib/billing/__tests__/delete-tenant-restaurant-bill-split.pglite.test.ts)

Missing proof · Inspect linked assertions and supplement missing journey coverage before execution. Candidate execution results in evidence apply only to the named cases.

- [ ] Functional · Collect the final share and attempt a simultaneous void. Reconcile tip, tender and bill state on independent database connections before retrying.
- [ ] Integration · Reconcile last part, void and collection races on real PostgreSQL Check inputs REST, PAY against the same revision.
- [ ] Isolation · Repeat the primary request with a foreign tenant ID, wrong branch and revoked permission. Expect denial and no foreign changes.
- [ ] Failure · Reject an invalid boundary and simulate interruption. Re-read state and prove no partial write or private error disclosure.
- [ ] Regression · Repeat the original behavior with a clean session and the affected downstream consumer. Compare with approved reference evidence.
- [ ] Where applicable · issue duplicate requests and a linked reversal. Match minor units, physical stock and journals exactly once. Prove rollback under contention.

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

DoD · Reconcile last part, void and collection races on real PostgreSQL All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.

## Acceptance references

Use the package exit above. PM must resolve missing source links before admission.

## Execution units

Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. 49 units across all phases.

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `X-SPLIT-009-T001` | P2 · T2 | BACKLOG | — | verify · Phase 1: Setup · 009:T001, 009:T002, 009:T003 |
| `X-SPLIT-009-T101` | P1 · PM | BACKLOG | — | investigate · Phase 1: Setup · 009:T101, 009:T102 |
| `X-SPLIT-009-T103` | P1 · PM | BACKLOG | — | investigate · Phase 1: Setup · 009:T103 |
| `X-SPLIT-009-T104` | P2 · T2 | BACKLOG | — | verify · Phase 1: Setup · 009:T104, 009:T004 |
| `X-SPLIT-009-T005` | P1 · PM | BACKLOG | — | investigate · Phase 1: Setup · 009:T005 |
| `SPLIT-009-T006` | P2 · T2 | BACKLOG | — | verify · Mandatory failing tests · 009:T006, 009:T007, 009:T008, 009:T009 |
| `X-SPLIT-009-T010` | P2 · T2 | BACKLOG | — | verify · Implementation · 009:T010, 009:T011, 009:T012, 009:T013 |
| `X-SPLIT-009-T014` | P2 · T2 | BACKLOG | — | verify · Implementation · 009:T014 |
| `X-SPLIT-009-T015` | P2 · T2 | BACKLOG | — | verify · Independent tests · 009:T015, 009:T016, 009:T017, 009:T018 |
| `X-SPLIT-009-T019` | P1 · T2 | BACKLOG | — | investigate · Independent tests · 009:T019 |
| `X-SPLIT-009-T020` | P2 · T2 | BACKLOG | — | verify · Independent tests · 009:T020, 009:T021, 009:T022, 009:T023 |
| `X-SPLIT-009-T024` | P2 · T2 | BACKLOG | — | verify · Independent tests · 009:T024, 009:T025, 009:T026, 009:T027 |
| `X-SPLIT-009-T028` | P2 · T2 | BACKLOG | — | verify · Independent tests · 009:T028 |
| `X-SPLIT-009-T029` | P1 · T2 | BACKLOG | — | investigate · Independent tests · 009:T029 |
| `X-SPLIT-009-T030` | P2 · T2 | BACKLOG | — | verify · Implementation · 009:T030, 009:T031, 009:T032, 009:T033 |
| `X-SPLIT-009-T034` | P2 · T2 | BACKLOG | — | verify · Implementation · 009:T034, 009:T035, 009:T036, 009:T037 |
| `X-SPLIT-009-T038` | P2 · T2 | BACKLOG | — | verify · Implementation · 009:T038, 009:T039, 009:T040, 009:T041 |
| `X-SPLIT-009-T042` | P2 · T2 | BACKLOG | — | verify · Implementation · 009:T042, 009:T043 |
| `X-SPLIT-009-T044` | P1 · T2 | BACKLOG | — | investigate · Implementation · 009:T044 |
| `SPLIT-009-T045` | P2 · T2 | BACKLOG | — | verify · Mandatory failing tests · 009:T045, 009:T046, 009:T047 |
| `X-SPLIT-009-T048` | P2 · T2 | BACKLOG | — | verify · Implementation · 009:T048, 009:T049 |
| `X-SPLIT-009-T050` | P1 · T2 | BACKLOG | — | investigate · Implementation · 009:T050 |
| `SPLIT-009-T051` | P2 · T2 | BACKLOG | — | verify · Mandatory failing tests · 009:T051, 009:T052, 009:T053 |
| `SPLIT-009-T054` | P2 · T2 | BACKLOG | — | verify · Implementation · 009:T054, 009:T055, 009:T056 |
| `X-SPLIT-009-T057` | P2 · T2 | BACKLOG | — | verify · Mandatory failing tests · 009:T057, 009:T058, 009:T059, 009:T060 |
| `X-SPLIT-009-T061` | P2 · T2 | BACKLOG | — | verify · Mandatory failing tests · 009:T061, 009:T062 |
| `X-SPLIT-009-T063` | P1 · T2 | BACKLOG | — | investigate · Mandatory failing tests · 009:T063 |
| `X-SPLIT-009-T064` | P2 · T2 | BACKLOG | — | verify · Implementation · 009:T064, 009:T065, 009:T066, 009:T067 |
| `X-SPLIT-009-T068` | P1 · T2 | BACKLOG | — | investigate · Implementation · 009:T068 |
| `X-SPLIT-009-T069` | P2 · T2 | BACKLOG | — | verify · Implementation · 009:T069, 009:T070 |
| `SPLIT-009-T071` | P2 · T2 | BACKLOG | — | verify · Independent tests · 009:T071, 009:T072, 009:T073, 009:T074 |
| `X-SPLIT-009-T075` | P2 · T2 | BACKLOG | — | verify · Implementation · 009:T075, 009:T076, 009:T077 |
| `X-SPLIT-009-T078` | P1 · T2 | BACKLOG | — | investigate · Implementation · 009:T078 |
| `X-SPLIT-009-T079` | P2 · T2 | BACKLOG | — | verify · Mandatory failing tests · 009:T079, 009:T080, 009:T081, 009:T082 |
| `X-SPLIT-009-T083` | P2 · T2 | BACKLOG | — | verify · Mandatory failing tests · 009:T083, 009:T084 |
| `X-SPLIT-009-T085` | P2 · T2 | BACKLOG | — | verify · Implementation · 009:T085, 009:T086, 009:T087, 009:T088 |
| `X-SPLIT-009-T089` | P2 · T2 | BACKLOG | — | verify · Implementation · 009:T089, 009:T090 |
| `X-SPLIT-009-T091` | P2 · T2 | BACKLOG | — | verify · Phase 9: Integrated verification and delivery · 009:T091 |
| `X-SPLIT-009-T092` | P1 · PM | BACKLOG | — | investigate · Phase 9: Integrated verification and delivery · 009:T092, 009:T093 |
| `X-SPLIT-009-T094` | P1 · T2 | BACKLOG | — | investigate · Phase 9: Integrated verification and delivery · 009:T094 |
| `X-SPLIT-009-T095` | P1 · PM | BACKLOG | — | investigate · Phase 9: Integrated verification and delivery · 009:T095, 009:T096 |
| `X-SPLIT-009-T097` | P1 · T2 | BACKLOG | — | investigate · Phase 9: Integrated verification and delivery · 009:T097, 009:T098 |
| `X-SPLIT-009-T099` | P1 · PM | BACKLOG | — | investigate · Phase 9: Integrated verification and delivery · 009:T099 |
| `X-SPLIT-009-T100` | P1 · T2 | BACKLOG | — | investigate · Phase 9: Integrated verification and delivery · 009:T100 |
| `REQ-SPLIT-009-FR-014` | P1 · PM | BACKLOG | — | Resolve 009:FR-014, 009:FR-017, 009:FR-019, 009:FR-049, 009:FR-052, 009:FR-053 |
| `REQ-SPLIT-009-FR-065` | P1 · PM | BACKLOG | — | Resolve 009:FR-065, 009:FR-069, 009:FR-072, 009:SC-001, 009:SC-002, 009:SC-003 |
| `REQ-SPLIT-009-SC-004` | P1 · PM | BACKLOG | — | Resolve 009:SC-004, 009:SC-005, 009:SC-006, 009:SC-007, 009:SC-008, 009:SC-009 |
| `REQ-SPLIT-009-SC-010` | P1 · PM | BACKLOG | — | Resolve 009:SC-010, 009:SC-011, 009:SC-012, 009:SC-013, 009:SC-014, 009:SC-015 |
| `SPLIT-ACCEPT` | P2 · T2 | HELD | PAY-ACCEPT, REQ-SPLIT-009-FR-014, REQ-SPLIT-009-FR-065, REQ-SPLIT-009-SC-004, REQ-SPLIT-009-SC-010, REST-ACCEPT, SPLIT-009-T006, SPLIT-009-T045, SPLIT-009-T051, SPLIT-009-T054, SPLIT-009-T071, X-SPLIT-009-T001, X-SPLIT-009-T005, X-SPLIT-009-T010, X-SPLIT-009-T014, X-SPLIT-009-T015, X-SPLIT-009-T019, X-SPLIT-009-T020, X-SPLIT-009-T024, X-SPLIT-009-T028, X-SPLIT-009-T029, X-SPLIT-009-T030, X-SPLIT-009-T034, X-SPLIT-009-T038, X-SPLIT-009-T042, X-SPLIT-009-T044, X-SPLIT-009-T048, X-SPLIT-009-T050, X-SPLIT-009-T057, X-SPLIT-009-T061, X-SPLIT-009-T063, X-SPLIT-009-T064, X-SPLIT-009-T068, X-SPLIT-009-T069, X-SPLIT-009-T075, X-SPLIT-009-T078, X-SPLIT-009-T079, X-SPLIT-009-T083, X-SPLIT-009-T085, X-SPLIT-009-T089, X-SPLIT-009-T091, X-SPLIT-009-T092, X-SPLIT-009-T094, X-SPLIT-009-T095, X-SPLIT-009-T097, X-SPLIT-009-T099, X-SPLIT-009-T100, X-SPLIT-009-T101, X-SPLIT-009-T103, X-SPLIT-009-T104 | Reconcile last part, void and collection races on real PostgreSQL |
