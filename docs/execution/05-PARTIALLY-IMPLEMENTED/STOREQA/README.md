# STOREQA · قبول المتجر

[Start](../../START-HERE.md) · [Timeline](../../PROJECT-TIMELINE.html) · [Unit records](../../execution-index.json) · [Evidence rules](../../evidence/README.md)

[Module](../../../modules/inventory/README.md) · [Rules](../../../engineering/BUSINESS-INVARIANTS.md) · [Delivery policy](../../../delivery-pipeline.md)

Candidate `6ab399e143d1f5a3d0221fd940b2cd7f77fa3851` · original 03 → Complete existing work · D1, T3 · milestone A · acceptance pending. No admission.

## Boundary

Prove opening through sale, refund and close against both inventory and the books.

Recovery scope and customer foundation

No direct product delta identified. Carry prior provisional classification, no new acceptance.

Historical evidence only · No scoped pass credited here.

Original source · [specs/035-inventory-phase6-e2e-closure/spec.md](../../../../specs/035-inventory-phase6-e2e-closure/spec.md) · [specs/035-inventory-phase6-e2e-closure/plan.md](../../../../specs/035-inventory-phase6-e2e-closure/plan.md) · [specs/035-inventory-phase6-e2e-closure/tasks.md](../../../../specs/035-inventory-phase6-e2e-closure/tasks.md)

Input packages · [CREDIT](../CREDIT/README.md) · [VAR](../../06-NOT-STARTED/VAR/README.md) · [PROD](../../06-NOT-STARTED/PROD/README.md) · [WASTE](../WASTE/README.md) · [REV](../REV/README.md) · [UOFF](../../06-NOT-STARTED/UOFF/README.md) · [BUY](../BUY/README.md) · [REPORT](../REPORT/README.md) · [HOLD](../HOLD/README.md) · [LEDGER](../../06-NOT-STARTED/LEDGER/README.md) · [FIFO](../../06-NOT-STARTED/FIFO/README.md) · [BATCH](../BATCH/README.md)

Decision IDs · 031:D2, 029:Q7, 029:Q8, 029:Salon Interruption, G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, G3, Lock order, 035:refresh, Phase 6 prerequisites · Issues — · Gates B4

## Work contract

Finish remaining integration fixtures and end-to-end stock to book reconciliation across all adopted decisions

- في A رحلة الاستلام والبيع والرد القائم. 035 يجمع نتيجتها مع B
- اختبارات متصفح مكتشفة فعلياً تربط كل سطر بالقيد حتى إغلاق الفترة

Read before proposing writes · [src/app/api/stock-movements/route.ts](../../../../src/app/api/stock-movements/route.ts) · [src/app/c/(slug)/stock/page.tsx](../../../../src/app/c/%5Bslug%5D/stock/page.tsx) · [src/lib/customers/credit-limit.ts](../../../../src/lib/customers/credit-limit.ts)

UI · [src/app/c/(slug)/stock/page.tsx](../../../../src/app/c/%5Bslug%5D/stock/page.tsx)

API · [src/app/api/stock-movements/route.ts](../../../../src/app/api/stock-movements/route.ts)

Data · stock_movements, warehouse_stock · history —. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.

Coordination · —. Proposed paths are review leads only. No write is permitted until a named task, exact file allowlist and lease are approved. Preserve caller compatibility, branch access and the original transaction lock order.

### Implementation sequence

Collect shared inventory proof. Reconcile purchasing through stock, batches, costing, production and return against journal and reporting. Use deterministic PG races, signed threshold and offline replay. No duplicate writer or independent schema allocation.

Where the cited specification is silent, deny new offline writes and seek an explicit scope decision before extending any endpoint, privilege or schema. Contract references are proposals until authorized. No blanket permission to create endpoints.

- [ ] Confirm the original clause, owner choices and missing delta with PM. Final stock-to-book comparison requires source writers and cutover evidence.
- [ ] Independent author captures a failing boundary case from the scenario below.
- [ ] Pin permissions and request validation on server and client. Add required persistence only after PM sequencing. Use exact money and quantities, idempotent keys, rollback and safe errors.
- [ ] Connect the scoped UI and services, handling stale state, concurrent writers and offline retry or explicit refusal per contract. Finish remaining integration fixtures and end-to-end stock to book reconciliation across all adopted decisions
- [ ] Submit exact revision, diff, migration and recovery implications, independent review, integration and rollback evidence.

Candidate receipts · No direct candidate receipt linked.

## Independent testing

Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only. desktop and narrow viewport, Arabic RTL and English LTR, keyboard and touch. isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks.

Existing or adjacent suite leads · [src/__tests__/deadlock/r3-credit-limit-order.pg.test.ts](../../../../src/__tests__/deadlock/r3-credit-limit-order.pg.test.ts) · [src/app/api/__tests__/sales-credit-limit.pglite.test.ts](../../../../src/app/api/__tests__/sales-credit-limit.pglite.test.ts)

Missing proof · Inspect linked assertions and supplement missing journey coverage before execution. Candidate execution results in evidence apply only to the named cases.

- [ ] Functional · Take a measured product from opening stock through receipt, sale, refund and period close. Tie source lines to all postings and verify integrated browser discovery is nonzero.
- [ ] Integration · Finish remaining integration fixtures and end-to-end stock to book reconciliation across all adopted decisions Check inputs CREDIT, VAR, PROD, WASTE, REV, UOFF, BUY, REPORT, HOLD, LEDGER, FIFO, BATCH against the same revision.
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

DoD · Finish remaining integration fixtures and end-to-end stock to book reconciliation across all adopted decisions All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.

## Acceptance references

Use the package exit above. PM must resolve missing source links before admission.

## Execution units

Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. 185 units across all phases.

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `X-STOREQA-035-T100` | P1 · T3 | BACKLOG | — | verify · Phase 4: User Story 2 - Repair customer policy and qualify 6.8 (Priority: P1) · 035:T100 |
| `X-STOREQA-035-T001` | P1 · T3 | BACKLOG | — | test-design · Phase 1: Setup & Owner Decision Gates · 035:T001 |
| `X-STOREQA-035-T002` | P1 · T3 | BACKLOG | — | verify · Phase 1: Setup & Owner Decision Gates · 035:T002 |
| `STOREQA-035-T008` | P1 · T3 | BACKLOG | — | test-design · Phase 1: Setup & Owner Decision Gates · 035:T008 |
| `X-STOREQA-035-T011` | P1 · T3 | BACKLOG | — | test-design · Phase 2: Foundational Recovery, Overlap Triage & Shared-Surface Prerequisites · 035:T011 |
| `X-STOREQA-035-T014` | P1 · T3 | BACKLOG | — | test-design · Phase 2: Foundational Recovery, Overlap Triage & Shared-Surface Prerequisites · 035:T014 |
| `X-STOREQA-035-T018` | P1 · T3 | BACKLOG | — | test-design · Phase 2: Foundational Recovery, Overlap Triage & Shared-Surface Prerequisites · 035:T018 |
| `X-STOREQA-035-T004` | P1 · T3 | BACKLOG | — | verify · Phase 1: Setup & Owner Decision Gates · 035:T004, 035:T005, 035:T006 |
| `X-STOREQA-035-T010` | P1 · PM | BACKLOG | — | investigate · Phase 2: Foundational Recovery, Overlap Triage & Shared-Surface Prerequisites · 035:T010 |
| `X-STOREQA-035-T012` | P1 · PM | BACKLOG | — | investigate · Phase 2: Foundational Recovery, Overlap Triage & Shared-Surface Prerequisites · 035:T012 |
| `X-STOREQA-035-T016` | P1 · T3 | BACKLOG | — | verify · Phase 2: Foundational Recovery, Overlap Triage & Shared-Surface Prerequisites · 035:T016 |
| `X-STOREQA-035-T020` | P1 · T3 | BACKLOG | — | test-design · Entry, tests and upstream work packages · 035:T020, 035:T021 |
| `X-STOREQA-035-T022` | P1 · T3 | BACKLOG | — | test-design · Phase 3: User Story 1 - Recover units and complete 6.1-B (Priority: P1) — MVP · 035:T022 |
| `X-STOREQA-035-T047` | P1 · T3 | BACKLOG | — | test-design · Integration and verification · 035:T047 |
| `X-STOREQA-035-T035` | P1 · T3 | BACKLOG | — | verify · Field implementation within the source packages · 035:T035, 035:T036, 035:T037, 035:T038 |
| `X-STOREQA-035-T039` | P1 · T3 | BACKLOG | — | verify · Field implementation within the source packages · 035:T039 |
| `X-STOREQA-035-T041` | P1 · T3 | BACKLOG | — | verify · Field implementation within the source packages · 035:T041 |
| `X-STOREQA-035-T063` | P1 · T3 | BACKLOG | — | test-design · Entry, tests and upstream work packages · 035:T063 |
| `S-STOREQA-035-T061` | P1 · T3 | BACKLOG | — | test-design · Phase 4: User Story 2 - Repair customer policy and qualify 6.8 (Priority: P1) · 035:T061, 035:T062 |
| `S-STOREQA-035-T093` | P1 · T3 | BACKLOG | — | test-design · Phase 4: User Story 2 - Repair customer policy and qualify 6.8 (Priority: P1) · 035:T093, 035:T094 |
| `X-STOREQA-035-T095` | P1 · T3 | BACKLOG | — | test-design · Integration and verification · 035:T095 |
| `X-STOREQA-035-T096` | P1 · T3 | BACKLOG | — | test-design · Integration and verification · 035:T096 |
| `X-STOREQA-035-T097` | P1 · T3 | BACKLOG | — | test-design · Integration and verification · 035:T097, 035:T098, 035:T099 |
| `X-STOREQA-035-T066` | P1 · T3 | BACKLOG | — | verify · Field implementation within the source packages · 035:T066, 035:T067, 035:T068, 035:T069 |
| `X-STOREQA-035-T070` | P1 · T3 | BACKLOG | — | verify · Field implementation within the source packages · 035:T070, 035:T071, 035:T072, 035:T073 |
| `X-STOREQA-035-T074` | P1 · T3 | BACKLOG | — | verify · Field implementation within the source packages · 035:T074, 035:T075, 035:T076, 035:T077 |
| `X-STOREQA-035-T078` | P1 · T3 | BACKLOG | — | verify · Field implementation within the source packages · 035:T078, 035:T079, 035:T080, 035:T081 |
| `X-STOREQA-035-T082` | P1 · T3 | BACKLOG | — | verify · Field implementation within the source packages · 035:T082 |
| `X-STOREQA-035-T110` | P1 · T3 | BACKLOG | — | test-design · Entry, tests and upstream work packages · 035:T110, 035:T111 |
| `STOREQA-035-T126` | P1 · T3 | BACKLOG | — | test-design · Entry, tests and upstream work packages · 035:T126, 035:T127 |
| `STOREQA-035-T145` | P1 · T3 | BACKLOG | — | test-design · Entry, tests and upstream work packages · 035:T145, 035:T146 |
| `X-STOREQA-035-T165` | P1 · T3 | BACKLOG | — | test-design · Entry, tests and upstream work packages · 035:T165, 035:T166 |
| `STOREQA-035-T176` | P1 · T3 | BACKLOG | — | test-design · Entry, tests and upstream work packages · 035:T176, 035:T177 |
| `STOREQA-035-T196` | P1 · T3 | BACKLOG | — | test-design · Entry, tests and upstream work packages · 035:T196, 035:T197 |
| `X-STOREQA-035-T216` | P1 · T3 | BACKLOG | — | test-design · Combined scenarios and later documentation · 035:T216, 035:T217 |
| `X-STOREQA-035-T220` | P0 · T3 | HELD | — | hold · Phase 11: User Story 9 - Track 9 integration, QA and handoff (Priority: P3) · 035:T220 |
| `X-STOREQA-035-T228` | P0 · D1 | HELD | — | hold · Combined scenarios and later documentation · 035:T228, 035:T229 |
| `X-STOREQA-035-T230` | P0 · D1 | HELD | — | hold · Combined scenarios and later documentation · 035:T230 |
| `X-STOREQA-035-T231` | P0 · D1 | HELD | — | hold · Phase 12: Polish, Full-Phase Verification Gates, Review, Codex Bot & Handoff Closure · 035:T231, 035:T232 |
| `X-STOREQA-035-T233` | P0 · D1 | HELD | — | hold · Phase 12: Polish, Full-Phase Verification Gates, Review, Codex Bot & Handoff Closure · 035:T233, 035:T234 |
| `X-STOREQA-035-T235` | P0 · D1 | HELD | — | hold · Phase 12: Polish, Full-Phase Verification Gates, Review, Codex Bot & Handoff Closure · 035:T235, 035:T236 |
| `X-STOREQA-035-T237` | P0 · D1 | HELD | — | hold · Phase 12: Polish, Full-Phase Verification Gates, Review, Codex Bot & Handoff Closure · 035:T237, 035:T238 |
| `REQ-STOREQA-035-FR-001` | P1 · PM | BACKLOG | — | Resolve 035:FR-001, 035:FR-002, 035:FR-003, 035:FR-004, 035:FR-005, 035:FR-006 |
| `REQ-STOREQA-035-FR-007` | P1 · PM | BACKLOG | — | Resolve 035:FR-007, 035:FR-008, 035:FR-009, 035:FR-010, 035:FR-011, 035:FR-012 |
| `REQ-STOREQA-035-FR-013` | P1 · PM | BACKLOG | — | Resolve 035:FR-013, 035:FR-014, 035:FR-015, 035:FR-016, 035:FR-017, 035:FR-018 |
| `REQ-STOREQA-035-FR-019` | P1 · PM | BACKLOG | — | Resolve 035:FR-019, 035:FR-020, 035:FR-021, 035:FR-022, 035:FR-023, 035:FR-024 |
| `REQ-STOREQA-035-FR-025` | P1 · PM | BACKLOG | — | Resolve 035:FR-025, 035:FR-026, 035:FR-027, 035:FR-028, 035:FR-029, 035:FR-030 |
| `REQ-STOREQA-035-SC-001` | P1 · PM | BACKLOG | — | Resolve 035:SC-001, 035:SC-002, 035:SC-003, 035:SC-004, 035:SC-005, 035:SC-006 |
| `REQ-STOREQA-035-SC-007` | P1 · PM | BACKLOG | — | Resolve 035:SC-007, 035:SC-008, 035:SC-009, 035:SC-010, 035:SC-011, 035:SC-012 |
| `S-STOREQA-035-T219` | P0 · D1 | HELD | — | hold · Phase 11: User Story 9 - Track 9 integration, QA and handoff (Priority: P3) · 035:T219 |
| `S-STOREQA-035-T221` | P0 · D1 | HELD | — | hold · Phase 11: User Story 9 - Track 9 integration, QA and handoff (Priority: P3) · 035:T221 |
| `X-STOREQA-035-T059` | P1 · T3 | BACKLOG | X-CREDIT-031-T001 | verify · Phase 4: User Story 2 - Repair customer policy and qualify 6.8 (Priority: P1) · 035:T059 |
| `X-STOREQA-035-T053` | P0 · D1 | HELD | X-UNIT-018-T152 | hold · Phase 3: User Story 1 - Recover units and complete 6.1-B (Priority: P1) — MVP · 035:T053 |
| `S-STOREQA-035-T054` | P0 · D1 | HELD | X-UNIT-018-T152 | hold · Phase 3: User Story 1 - Recover units and complete 6.1-B (Priority: P1) — MVP · 035:T054 |
| `X-STOREQA-035-T055` | P0 · T3 | HELD | X-UNIT-018-T154 | hold · Phase 3: User Story 1 - Recover units and complete 6.1-B (Priority: P1) — MVP · 035:T055 |
| `S-STOREQA-035-T056` | P0 · D1 | HELD | X-UNIT-018-T154 | hold · Phase 3: User Story 1 - Recover units and complete 6.1-B (Priority: P1) — MVP · 035:T056 |
| `X-STOREQA-035-T057` | P0 · T3 | HELD | X-UNIT-018-T156 | hold · Phase 3: User Story 1 - Recover units and complete 6.1-B (Priority: P1) — MVP · 035:T057 |
| `S-STOREQA-035-T027` | P1 · T3 | BACKLOG | X-HOLD-018-T063, X-HOLD-018-T064, X-HOLD-018-T066 | verify · Phase 3: User Story 1 - Recover units and complete 6.1-B (Priority: P1) — MVP · 035:T027 |
| `X-STOREQA-035-T028` | P0 · D1 | HELD | X-HOLD-018-T067 | hold · Entry, tests and upstream work packages · 035:T028 |
| `X-STOREQA-035-T029` | P1 · T3 | BACKLOG | X-HOLD-018-T068 | verify · Phase 3: User Story 1 - Recover units and complete 6.1-B (Priority: P1) — MVP · 035:T029 |
| `X-STOREQA-035-T030` | P0 · D1 | HELD | X-HOLD-018-T069 | hold · Entry, tests and upstream work packages · 035:T030 |
| `X-STOREQA-035-T031` | P1 · T3 | BACKLOG | X-HOLD-018-T070 | verify · Phase 3: User Story 1 - Recover units and complete 6.1-B (Priority: P1) — MVP · 035:T031 |
| `S-STOREQA-035-T032` | P1 · T3 | BACKLOG | X-HOLD-018-T071 | verify · Phase 3: User Story 1 - Recover units and complete 6.1-B (Priority: P1) — MVP · 035:T032 |
| `S-STOREQA-035-T033` | P1 · T3 | BACKLOG | X-HOLD-018-T071 | verify · Phase 3: User Story 1 - Recover units and complete 6.1-B (Priority: P1) — MVP · 035:T033 |
| `X-STOREQA-035-T048` | P1 · T3 | BACKLOG | REV-018-T112, UNIT-018-T114, X-UNIT-018-T115 | verify · Phase 3: User Story 1 - Recover units and complete 6.1-B (Priority: P1) — MVP · 035:T048 |
| `X-STOREQA-035-T045` | P1 · T3 | HELD | CHECK-018-T077, X-REV-018-T079, REV-018-T082, X-REV-018-T083, UOFF-018-T084, X-CHECK-018-T086, X-CHECK-018-T090, CHECK-018-T094, CHECK-018-T096 | verify · Phase 3: User Story 1 - Recover units and complete 6.1-B (Priority: P1) — MVP · 035:T045 |
| `STOREQA-035-T107` | P0 · D1 | HELD | LEDGER-025-T001 | hold · Phase 5: User Story 3 - Establish the 6.2 stock ledger (Priority: P1) · 035:T107 |
| `X-STOREQA-035-T024` | P1 · T3 | BACKLOG | X-BUY-018-T047 | verify · Phase 3: User Story 1 - Recover units and complete 6.1-B (Priority: P1) — MVP · 035:T024 |
| `X-STOREQA-035-T025` | P1 · T3 | HELD | X-BUY-018-T051 | hold · 035:T025 · receipt concurrency |
| `X-STOREQA-035-T003` | P1 · D1 | BACKLOG | STOREQA-035-T008, X-STOREQA-035-T001, X-STOREQA-035-T011, X-STOREQA-035-T014, X-STOREQA-035-T018 | gap-review · Phase 1: Setup & Owner Decision Gates · 035:T003 |
| `X-STOREQA-035-T007` | P1 · D1 | BACKLOG | STOREQA-035-T008, X-STOREQA-035-T001, X-STOREQA-035-T011, X-STOREQA-035-T014, X-STOREQA-035-T018 | gap-review · Phase 1: Setup & Owner Decision Gates · 035:T007 |
| `X-STOREQA-035-T009` | P1 · D1 | BACKLOG | STOREQA-035-T008, X-STOREQA-035-T001, X-STOREQA-035-T011, X-STOREQA-035-T014, X-STOREQA-035-T018 | gap-review · Phase 1: Setup & Owner Decision Gates · 035:T009 |
| `S-STOREQA-035-T058` | P0 · D1 | HELD | S-UNIT-018-T157, X-UNIT-018-T158 | hold · Phase 3: User Story 1 - Recover units and complete 6.1-B (Priority: P1) — MVP · 035:T058 |
| `S-STOREQA-035-T046` | P1 · T3 | HELD | X-REV-018-T097, REV-018-T100, X-REV-018-T101, X-REV-018-T103, X-REV-018-T104, X-REV-018-T106, X-REV-018-T107, REV-018-T108, X-REV-018-T109, X-REV-018-T110, X-REV-018-T111 | verify · Phase 3: User Story 1 - Recover units and complete 6.1-B (Priority: P1) — MVP · 035:T046 |
| `X-STOREQA-035-T050` | P1 · T3 | BACKLOG | X-UOFF-018-T127, X-UOFF-018-T129 | verify · Phase 3: User Story 1 - Recover units and complete 6.1-B (Priority: P1) — MVP · 035:T050 |
| `S-STOREQA-035-T026` | P1 · T3 | BACKLOG | X-BUY-018-T052, X-BUY-018-T053, X-BUY-018-T054, X-BUY-018-T058, X-BUY-018-T061, BUY-018-T062 | verify · Phase 3: User Story 1 - Recover units and complete 6.1-B (Priority: P1) — MVP · 035:T026 |
| `X-STOREQA-035-T013` | P1 · D1 | BACKLOG | STOREQA-035-T008, X-STOREQA-035-T001, X-STOREQA-035-T003, X-STOREQA-035-T007, X-STOREQA-035-T009, X-STOREQA-035-T011, X-STOREQA-035-T014, X-STOREQA-035-T018 | gap-review · Phase 2: Foundational Recovery, Overlap Triage & Shared-Surface Prerequisites · 035:T013 |
| `X-STOREQA-035-T015` | P1 · D1 | BACKLOG | STOREQA-035-T008, X-STOREQA-035-T001, X-STOREQA-035-T003, X-STOREQA-035-T007, X-STOREQA-035-T009, X-STOREQA-035-T011, X-STOREQA-035-T014, X-STOREQA-035-T018 | gap-review · Phase 2: Foundational Recovery, Overlap Triage & Shared-Surface Prerequisites · 035:T015 |
| `X-STOREQA-035-T017` | P1 · D1 | BACKLOG | STOREQA-035-T008, X-STOREQA-035-T001, X-STOREQA-035-T003, X-STOREQA-035-T007, X-STOREQA-035-T009, X-STOREQA-035-T011, X-STOREQA-035-T014, X-STOREQA-035-T018 | gap-review · Phase 2: Foundational Recovery, Overlap Triage & Shared-Surface Prerequisites · 035:T017 |
| `S-STOREQA-035-T060` | P1 · T3 | BACKLOG | CREDIT-031-T002, CREDIT-031-T003 | verify · Phase 4: User Story 2 - Repair customer policy and qualify 6.8 (Priority: P1) · 035:T060 |
| `X-STOREQA-035-T019` | P1 · T3 | BACKLOG | X-UNIT-018-T001, X-UNIT-018-T003, X-UNIT-018-T004, X-UNIT-018-T005, X-UNIT-018-T009, X-UNIT-018-T013, X-UNIT-018-T016, X-REPORT-018-T020, X-REPORT-018-T021, X-UNIT-018-T022, UNIT-018-T024, X-UNIT-018-T025, X-UNIT-018-T029, UNIT-018-T030, X-UNIT-018-T032, UNIT-018-T034 | verify · Phase 3: User Story 1 - Recover units and complete 6.1-B (Priority: P1) — MVP · 035:T019 |
| `X-STOREQA-035-T135` | P1 · T3 | BACKLOG | BATCH-026-T022, X-BATCH-026-T024, X-BATCH-026-T026, X-BATCH-026-T027 | verify · Phase 6: User Story 4 - Trace 6.3 batches and expiry (Priority: P2) · 035:T135 |
| `S-STOREQA-035-T023` | P1 · T3 | BACKLOG | X-UNIT-018-T035, X-UNIT-018-T038, X-UNIT-018-T040, X-UNIT-018-T044, UNIT-018-T046 | verify · Phase 3: User Story 1 - Recover units and complete 6.1-B (Priority: P1) — MVP · 035:T023 |
| `S-STOREQA-035-T108` | P0 · D1 | HELD | S-LEDGER-025-T002, S-LEDGER-025-T003, X-LEDGER-025-T004, S-STOREQA-035-T058 | hold · Phase 5: User Story 3 - Establish the 6.2 stock ledger (Priority: P1) · 035:T108 |
| `S-STOREQA-035-T136` | P1 · T3 | BACKLOG | BATCH-026-T028, X-BATCH-026-T031, X-BATCH-026-T033, X-BATCH-026-T034, X-BATCH-026-T035, X-BATCH-026-T036, X-BATCH-026-T037, X-BATCH-026-T038 | verify · Phase 6: User Story 4 - Trace 6.3 batches and expiry (Priority: P2) · 035:T136 |
| `X-STOREQA-035-T210` | P1 · T3 | HELD | VAR-030-T012, X-VAR-030-T014, X-VAR-030-T016 | verify · Phase 10: User Story 8 - Resolve 6.7 variants and prices (Priority: P2) · 035:T210 |
| `X-STOREQA-035-T065` | P1 · T3 | BACKLOG | X-CREDIT-031-T004, CREDIT-031-T005 | verify · Phase 4: User Story 2 - Repair customer policy and qualify 6.8 (Priority: P1) · 035:T065 |
| `S-STOREQA-035-T049` | P1 · T3 | BACKLOG | X-UNIT-018-T117, X-UNIT-018-T120, X-UNIT-018-T121, UNIT-018-T124, X-UOFF-018-T125, X-UOFF-018-T126 | verify · Phase 3: User Story 1 - Recover units and complete 6.1-B (Priority: P1) — MVP · 035:T049 |
| `X-STOREQA-035-T137` | P0 · D1 | HELD | BATCH-026-T039, X-BATCH-026-T041 | hold · Integration and verification · 035:T137 |
| `X-STOREQA-035-T172` | P1 · T3 | HELD | X-FIFO-028-T016, S-FIFO-028-T017, X-FIFO-028-T018, X-FIFO-028-T019, X-FIFO-028-T020, X-FIFO-028-T021 | verify · Phase 8: User Story 6 - Activate 6.5 FIFO cost (Priority: P2) · 035:T172 |
| `X-STOREQA-035-T187` | P1 · T3 | HELD | PROD-029-T003, X-PROD-029-T005, X-PROD-029-T006, X-PROD-029-T007, X-PROD-029-T008 | verify · Phase 9: User Story 7 - Integrate 6.6 production and service materials (Priority: P2) · 035:T187 |
| `X-STOREQA-035-T091` | P1 · T3 | BACKLOG | S-CREDIT-031-T006 | verify · Phase 4: User Story 2 - Repair customer policy and qualify 6.8 (Priority: P1) · 035:T091 |
| `X-STOREQA-035-T051` | P1 · T3 | BACKLOG | X-UNIT-018-T130, X-UNIT-018-T131, X-UNIT-018-T132, X-UNIT-018-T134, X-UNIT-018-T135, X-BUY-018-T136, X-UNIT-018-T137, X-UNIT-018-T138, X-UNIT-018-T140, X-UNIT-018-T141, REPORT-018-T142, X-REPORT-018-T143 | verify · Phase 3: User Story 1 - Recover units and complete 6.1-B (Priority: P1) — MVP · 035:T051 |
| `X-STOREQA-035-T138` | P1 · T3 | BACKLOG | BATCH-026-T043, X-BATCH-026-T045, X-BATCH-026-T047 | verify · Phase 6: User Story 4 - Trace 6.3 batches and expiry (Priority: P2) · 035:T138 |
| `X-STOREQA-035-T155` | P1 · T3 | HELD | X-WASTE-027-T004, X-WASTE-027-T008, X-WASTE-027-T010, X-WASTE-027-T012, X-WASTE-027-T014, X-WASTE-027-T016 | verify · Phase 7: User Story 5 - Reconcile 6.4 waste (Priority: P2) · 035:T155 |
| `S-STOREQA-035-T188` | P1 · T3 | HELD | PROD-029-T009, X-PROD-029-T011, X-PROD-029-T013 | verify · Phase 9: User Story 7 - Integrate 6.6 production and service materials (Priority: P2) · 035:T188 |
| `X-STOREQA-035-T212` | P1 · T3 | HELD | VAR-030-T023, X-VAR-030-T026, X-VAR-030-T028 | verify · Phase 10: User Story 8 - Resolve 6.7 variants and prices (Priority: P2) · 035:T212 |
| `X-STOREQA-035-T092` | P1 · T3 | BACKLOG | CREDIT-031-T007, X-CREDIT-031-T009 | verify · Phase 4: User Story 2 - Repair customer policy and qualify 6.8 (Priority: P1) · 035:T092 |
| `X-STOREQA-035-T052` | P1 · T3 | BACKLOG | X-REPORT-018-T144, X-REPORT-018-T146, X-REPORT-018-T148, X-REPORT-018-T150, X-UNIT-018-T151 | verify · Phase 3: User Story 1 - Recover units and complete 6.1-B (Priority: P1) — MVP · 035:T052 |
| `S-STOREQA-035-T139` | P1 · T3 | BACKLOG | BATCH-026-T048, X-BATCH-026-T050, X-BATCH-026-T051, X-BATCH-026-T052 | verify · Phase 6: User Story 4 - Trace 6.3 batches and expiry (Priority: P2) · 035:T139 |
| `S-STOREQA-035-T189` | P1 · T3 | HELD | PROD-029-T014, X-PROD-029-T018, X-PROD-029-T020 | verify · Phase 9: User Story 7 - Integrate 6.6 production and service materials (Priority: P2) · 035:T189 |
| `S-STOREQA-035-T213` | P1 · T3 | HELD | VAR-030-T029, X-VAR-030-T033, X-VAR-030-T035, X-VAR-030-T036, X-VAR-030-T037 | verify · Phase 10: User Story 8 - Resolve 6.7 variants and prices (Priority: P2) · 035:T213 |
| `S-STOREQA-035-T101` | P1 · T3 | BACKLOG | X-STOREQA-035-T100, CREDIT-031-T011, X-CREDIT-031-T013, X-CREDIT-031-T014 | verify · Phase 4: User Story 2 - Repair customer policy and qualify 6.8 (Priority: P1) · 035:T101 |
| `X-STOREQA-035-T034` | P1 · T3 | HELD | X-STOREQA-035-T013, X-STOREQA-035-T015, X-STOREQA-035-T017, X-STOREQA-035-T019, X-STOREQA-035-T020, X-STOREQA-035-T022, S-STOREQA-035-T023, X-STOREQA-035-T024, X-STOREQA-035-T025, S-STOREQA-035-T026, S-STOREQA-035-T027, X-STOREQA-035-T029, X-STOREQA-035-T031, S-STOREQA-035-T032, S-STOREQA-035-T033, X-STOREQA-035-T045, S-STOREQA-035-T046, X-STOREQA-035-T047, X-STOREQA-035-T048, S-STOREQA-035-T049, X-STOREQA-035-T050, X-STOREQA-035-T051, X-STOREQA-035-T052, X-HOLD-018-T071, X-HOLD-018-T075 | verify · Phase 3: User Story 1 - Recover units and complete 6.1-B (Priority: P1) — MVP · 035:T034 |
| `X-STOREQA-035-T040` | P1 · D1 | HELD | X-STOREQA-035-T013, X-STOREQA-035-T015, X-STOREQA-035-T017, X-STOREQA-035-T019, X-STOREQA-035-T020, X-STOREQA-035-T022, S-STOREQA-035-T023, X-STOREQA-035-T024, X-STOREQA-035-T025, S-STOREQA-035-T026, S-STOREQA-035-T027, X-STOREQA-035-T029, X-STOREQA-035-T031, S-STOREQA-035-T032, S-STOREQA-035-T033, X-STOREQA-035-T045, S-STOREQA-035-T046, X-STOREQA-035-T047, X-STOREQA-035-T048, S-STOREQA-035-T049, X-STOREQA-035-T050, X-STOREQA-035-T051, X-STOREQA-035-T052 | gap-review · Field implementation within the source packages · 035:T040 |
| `X-STOREQA-035-T042` | P1 · D1 | HELD | X-STOREQA-035-T013, X-STOREQA-035-T015, X-STOREQA-035-T017, X-STOREQA-035-T019, X-STOREQA-035-T020, X-STOREQA-035-T022, S-STOREQA-035-T023, X-STOREQA-035-T024, X-STOREQA-035-T025, S-STOREQA-035-T026, S-STOREQA-035-T027, X-STOREQA-035-T029, X-STOREQA-035-T031, S-STOREQA-035-T032, S-STOREQA-035-T033, X-STOREQA-035-T045, S-STOREQA-035-T046, X-STOREQA-035-T047, X-STOREQA-035-T048, S-STOREQA-035-T049, X-STOREQA-035-T050, X-STOREQA-035-T051, X-STOREQA-035-T052 | gap-review · Field implementation within the source packages · 035:T042, 035:T043, 035:T044 |
| `S-STOREQA-035-T140` | P1 · T3 | BACKLOG | BATCH-026-T054, X-BATCH-026-T056, X-BATCH-026-T058 | verify · Phase 6: User Story 4 - Trace 6.3 batches and expiry (Priority: P2) · 035:T140 |
| `S-STOREQA-035-T214` | P1 · T3 | HELD | VAR-030-T038, X-VAR-030-T041, X-VAR-030-T042 | verify · Phase 10: User Story 8 - Resolve 6.7 variants and prices (Priority: P2) · 035:T214 |
| `X-STOREQA-035-T102` | P1 · T3 | BACKLOG | CREDIT-031-T015, X-CREDIT-031-T018, X-CREDIT-031-T019, X-CREDIT-031-T020 | verify · Phase 4: User Story 2 - Repair customer policy and qualify 6.8 (Priority: P1) · 035:T102 |
| `X-STOREQA-035-T191` | P1 · T3 | HELD | PROD-029-T029, X-PROD-029-T031, X-PROD-029-T032, X-PROD-029-T033 | verify · Phase 9: User Story 7 - Integrate 6.6 production and service materials (Priority: P2) · 035:T191 |
| `X-STOREQA-035-T103` | P1 · T3 | BACKLOG | CREDIT-031-T021, CREDIT-031-T023 | verify · Phase 4: User Story 2 - Repair customer policy and qualify 6.8 (Priority: P1) · 035:T103 |
| `X-STOREQA-035-T121` | P1 · T3 | BACKLOG | X-LEDGER-025-T042, X-LEDGER-025-T046, X-LEDGER-025-T049, X-LEDGER-025-T051, X-LEDGER-025-T053, X-LEDGER-025-T055, X-LEDGER-025-T057, X-LEDGER-025-T059 | verify · Phase 5: User Story 3 - Establish the 6.2 stock ledger (Priority: P1) · 035:T121 |
| `X-STOREQA-035-T142` | P1 · T3 | BACKLOG | BATCH-026-T064, X-BATCH-026-T066, X-BATCH-026-T068 | verify · Phase 6: User Story 4 - Trace 6.3 batches and expiry (Priority: P2) · 035:T142 |
| `S-STOREQA-035-T156` | P1 · T3 | HELD | WASTE-027-T017, X-WASTE-027-T019, X-WASTE-027-T021, X-WASTE-027-T022, X-WASTE-027-T023 | verify · Phase 7: User Story 5 - Reconcile 6.4 waste (Priority: P2) · 035:T156 |
| `S-STOREQA-035-T192` | P1 · T3 | HELD | PROD-029-T034, X-PROD-029-T036 | verify · Phase 9: User Story 7 - Integrate 6.6 production and service materials (Priority: P2) · 035:T192 |
| `S-STOREQA-035-T122` | P1 · T3 | BACKLOG | X-LEDGER-025-T061, X-LEDGER-025-T065, X-LEDGER-025-T067, X-LEDGER-025-T069, X-LEDGER-025-T071, X-LEDGER-025-T073, X-LEDGER-025-T075, X-LEDGER-025-T077 | verify · Phase 5: User Story 3 - Establish the 6.2 stock ledger (Priority: P1) · 035:T122 |
| `S-STOREQA-035-T193` | P1 · T3 | HELD | PROD-029-T038, X-PROD-029-T041, X-PROD-029-T042, X-PROD-029-T043 | verify · Phase 9: User Story 7 - Integrate 6.6 production and service materials (Priority: P2) · 035:T193 |
| `X-STOREQA-035-T105` | P1 · T3 | BACKLOG | CREDIT-031-T029, X-CREDIT-031-T031 | verify · Phase 4: User Story 2 - Repair customer policy and qualify 6.8 (Priority: P1) · 035:T105 |
| `S-STOREQA-035-T123` | P1 · T3 | BACKLOG | LEDGER-025-T078, X-LEDGER-025-T082, X-LEDGER-025-T083, X-LEDGER-025-T085 | verify · Phase 5: User Story 3 - Establish the 6.2 stock ledger (Priority: P1) · 035:T123 |
| `S-STOREQA-035-T157` | P1 · T3 | HELD | WASTE-027-T024, X-WASTE-027-T026, X-WASTE-027-T028 | verify · Phase 7: User Story 5 - Reconcile 6.4 waste (Priority: P2) · 035:T157 |
| `X-STOREQA-035-T064` | P1 · T3 | HELD | X-STOREQA-035-T034, X-STOREQA-035-T040, X-STOREQA-035-T042, X-STOREQA-035-T059, S-STOREQA-035-T060, S-STOREQA-035-T061, X-STOREQA-035-T063, X-STOREQA-035-T065, X-STOREQA-035-T091, X-STOREQA-035-T092, S-STOREQA-035-T093, X-STOREQA-035-T095, X-STOREQA-035-T096, X-STOREQA-035-T097, X-STOREQA-035-T100, S-STOREQA-035-T101, X-STOREQA-035-T102, X-STOREQA-035-T103, X-STOREQA-035-T105 | Independent controls · 035:T064 |
| `X-STOREQA-035-T083` | P1 · D1 | HELD | X-STOREQA-035-T034, X-STOREQA-035-T040, X-STOREQA-035-T042, X-STOREQA-035-T059, S-STOREQA-035-T060, S-STOREQA-035-T061, X-STOREQA-035-T063, X-STOREQA-035-T065, X-STOREQA-035-T091, X-STOREQA-035-T092, S-STOREQA-035-T093, X-STOREQA-035-T095, X-STOREQA-035-T096, X-STOREQA-035-T097, X-STOREQA-035-T100, S-STOREQA-035-T101, X-STOREQA-035-T102, X-STOREQA-035-T103, X-STOREQA-035-T105 | build · Field implementation within the source packages · 035:T083 |
| `X-STOREQA-035-T084` | P1 · D1 | HELD | X-STOREQA-035-T034, X-STOREQA-035-T040, X-STOREQA-035-T042, X-STOREQA-035-T059, S-STOREQA-035-T060, S-STOREQA-035-T061, X-STOREQA-035-T063, X-STOREQA-035-T065, X-STOREQA-035-T091, X-STOREQA-035-T092, S-STOREQA-035-T093, X-STOREQA-035-T095, X-STOREQA-035-T096, X-STOREQA-035-T097, X-STOREQA-035-T100, S-STOREQA-035-T101, X-STOREQA-035-T102, X-STOREQA-035-T103, X-STOREQA-035-T105 | gap-review · Field implementation within the source packages · 035:T084, 035:T085 |
| `X-STOREQA-035-T086` | P1 · D1 | HELD | X-STOREQA-035-T034, X-STOREQA-035-T040, X-STOREQA-035-T042, X-STOREQA-035-T059, S-STOREQA-035-T060, S-STOREQA-035-T061, X-STOREQA-035-T063, X-STOREQA-035-T065, X-STOREQA-035-T091, X-STOREQA-035-T092, S-STOREQA-035-T093, X-STOREQA-035-T095, X-STOREQA-035-T096, X-STOREQA-035-T097, X-STOREQA-035-T100, S-STOREQA-035-T101, X-STOREQA-035-T102, X-STOREQA-035-T103, X-STOREQA-035-T105 | build · Field implementation within the source packages · 035:T086, 035:T087 |
| `X-STOREQA-035-T088` | P1 · D1 | HELD | X-STOREQA-035-T034, X-STOREQA-035-T040, X-STOREQA-035-T042, X-STOREQA-035-T059, S-STOREQA-035-T060, S-STOREQA-035-T061, X-STOREQA-035-T063, X-STOREQA-035-T065, X-STOREQA-035-T091, X-STOREQA-035-T092, S-STOREQA-035-T093, X-STOREQA-035-T095, X-STOREQA-035-T096, X-STOREQA-035-T097, X-STOREQA-035-T100, S-STOREQA-035-T101, X-STOREQA-035-T102, X-STOREQA-035-T103, X-STOREQA-035-T105 | gap-review · Field implementation within the source packages · 035:T088 |
| `X-STOREQA-035-T089` | P1 · D1 | HELD | X-STOREQA-035-T034, X-STOREQA-035-T040, X-STOREQA-035-T042, X-STOREQA-035-T059, S-STOREQA-035-T060, S-STOREQA-035-T061, X-STOREQA-035-T063, X-STOREQA-035-T065, X-STOREQA-035-T091, X-STOREQA-035-T092, S-STOREQA-035-T093, X-STOREQA-035-T095, X-STOREQA-035-T096, X-STOREQA-035-T097, X-STOREQA-035-T100, S-STOREQA-035-T101, X-STOREQA-035-T102, X-STOREQA-035-T103, X-STOREQA-035-T105 | gap-review · Field implementation within the source packages · 035:T089 |
| `X-STOREQA-035-T090` | P1 · D1 | HELD | X-STOREQA-035-T034, X-STOREQA-035-T040, X-STOREQA-035-T042, X-STOREQA-035-T059, S-STOREQA-035-T060, S-STOREQA-035-T061, X-STOREQA-035-T063, X-STOREQA-035-T065, X-STOREQA-035-T091, X-STOREQA-035-T092, S-STOREQA-035-T093, X-STOREQA-035-T095, X-STOREQA-035-T096, X-STOREQA-035-T097, X-STOREQA-035-T100, S-STOREQA-035-T101, X-STOREQA-035-T102, X-STOREQA-035-T103, X-STOREQA-035-T105 | build · Field implementation within the source packages · 035:T090 |
| `X-STOREQA-035-T104` | P1 · T3 | HELD | X-STOREQA-035-T034, X-STOREQA-035-T040, X-STOREQA-035-T042, X-STOREQA-035-T059, S-STOREQA-035-T060, S-STOREQA-035-T061, X-STOREQA-035-T063, X-STOREQA-035-T065, X-STOREQA-035-T091, X-STOREQA-035-T092, S-STOREQA-035-T093, X-STOREQA-035-T095, X-STOREQA-035-T096, X-STOREQA-035-T097, X-STOREQA-035-T100, S-STOREQA-035-T101, X-STOREQA-035-T102, X-STOREQA-035-T103, X-STOREQA-035-T105, CREDIT-031-T024, X-CREDIT-031-T026, X-CREDIT-031-T027, X-CREDIT-031-T028 | verify · Phase 4: User Story 2 - Repair customer policy and qualify 6.8 (Priority: P1) · 035:T104 |
| `STOREQA-035-T106` | P0 · D1 | HELD | X-STOREQA-035-T018, CREDIT-031-T033, CREDIT-031-T034, S-STOREQA-035-T101, X-STOREQA-035-T102 | hold · Integration and verification · 035:T106 |
| `X-STOREQA-035-T109` | P1 · T3 | HELD | X-STOREQA-035-T064, X-STOREQA-035-T083, X-STOREQA-035-T084, X-STOREQA-035-T086, X-STOREQA-035-T088, X-STOREQA-035-T089, X-STOREQA-035-T090, X-STOREQA-035-T104, X-STOREQA-035-T110, X-STOREQA-035-T121, S-STOREQA-035-T122, S-STOREQA-035-T123, X-LEDGER-025-T005, X-LEDGER-025-T009 | verify · Phase 5: User Story 3 - Establish the 6.2 stock ledger (Priority: P1) · 035:T109 |
| `X-STOREQA-035-T112` | P1 · D1 | HELD | X-STOREQA-035-T064, X-STOREQA-035-T083, X-STOREQA-035-T084, X-STOREQA-035-T086, X-STOREQA-035-T088, X-STOREQA-035-T089, X-STOREQA-035-T090, X-STOREQA-035-T104, X-STOREQA-035-T110, X-STOREQA-035-T121, S-STOREQA-035-T122, S-STOREQA-035-T123 | build · Field implementation within the source packages · 035:T112 |
| `X-STOREQA-035-T113` | P1 · D1 | HELD | X-STOREQA-035-T064, X-STOREQA-035-T083, X-STOREQA-035-T084, X-STOREQA-035-T086, X-STOREQA-035-T088, X-STOREQA-035-T089, X-STOREQA-035-T090, X-STOREQA-035-T104, X-STOREQA-035-T110, X-STOREQA-035-T121, S-STOREQA-035-T122, S-STOREQA-035-T123 | gap-review · Field implementation within the source packages · 035:T113, 035:T114 |
| `X-STOREQA-035-T115` | P1 · D1 | HELD | X-STOREQA-035-T064, X-STOREQA-035-T083, X-STOREQA-035-T084, X-STOREQA-035-T086, X-STOREQA-035-T088, X-STOREQA-035-T089, X-STOREQA-035-T090, X-STOREQA-035-T104, X-STOREQA-035-T110, X-STOREQA-035-T121, S-STOREQA-035-T122, S-STOREQA-035-T123 | build · Field implementation within the source packages · 035:T115 |
| `X-STOREQA-035-T116` | P1 · D1 | HELD | X-STOREQA-035-T064, X-STOREQA-035-T083, X-STOREQA-035-T084, X-STOREQA-035-T086, X-STOREQA-035-T088, X-STOREQA-035-T089, X-STOREQA-035-T090, X-STOREQA-035-T104, X-STOREQA-035-T110, X-STOREQA-035-T121, S-STOREQA-035-T122, S-STOREQA-035-T123 | gap-review · Field implementation within the source packages · 035:T116, 035:T117 |
| `X-STOREQA-035-T118` | P1 · D1 | HELD | X-STOREQA-035-T064, X-STOREQA-035-T083, X-STOREQA-035-T084, X-STOREQA-035-T086, X-STOREQA-035-T088, X-STOREQA-035-T089, X-STOREQA-035-T090, X-STOREQA-035-T104, X-STOREQA-035-T110, X-STOREQA-035-T121, S-STOREQA-035-T122, S-STOREQA-035-T123 | build · Field implementation within the source packages · 035:T118 |
| `X-STOREQA-035-T119` | P1 · T3 | HELD | X-STOREQA-035-T064, X-STOREQA-035-T083, X-STOREQA-035-T084, X-STOREQA-035-T086, X-STOREQA-035-T088, X-STOREQA-035-T089, X-STOREQA-035-T090, X-STOREQA-035-T104, X-STOREQA-035-T110, X-STOREQA-035-T121, S-STOREQA-035-T122, S-STOREQA-035-T123, X-LEDGER-025-T011, X-LEDGER-025-T015, X-LEDGER-025-T016, X-LEDGER-025-T018, X-LEDGER-025-T020, X-LEDGER-025-T021 | verify · Phase 5: User Story 3 - Establish the 6.2 stock ledger (Priority: P1) · 035:T119 |
| `S-STOREQA-035-T120` | P1 · T3 | HELD | X-STOREQA-035-T064, X-STOREQA-035-T083, X-STOREQA-035-T084, X-STOREQA-035-T086, X-STOREQA-035-T088, X-STOREQA-035-T089, X-STOREQA-035-T090, X-STOREQA-035-T104, X-STOREQA-035-T110, X-STOREQA-035-T121, S-STOREQA-035-T122, S-STOREQA-035-T123, X-LEDGER-025-T023, X-LEDGER-025-T027, LEDGER-025-T031, X-LEDGER-025-T032, X-LEDGER-025-T034, X-LEDGER-025-T036, X-LEDGER-025-T038, X-LEDGER-025-T039, X-LEDGER-025-T040 | verify · Phase 5: User Story 3 - Establish the 6.2 stock ledger (Priority: P1) · 035:T120 |
| `X-STOREQA-035-T128` | P1 · D1 | HELD | STOREQA-035-T126, X-STOREQA-035-T109, X-STOREQA-035-T112, X-STOREQA-035-T113, X-STOREQA-035-T115, X-STOREQA-035-T116, X-STOREQA-035-T118, X-STOREQA-035-T119, S-STOREQA-035-T120, X-STOREQA-035-T135, S-STOREQA-035-T136, X-STOREQA-035-T138, S-STOREQA-035-T139, S-STOREQA-035-T140, X-STOREQA-035-T142 | gap-review · Field implementation within the source packages · 035:T128 |
| `X-STOREQA-035-T129` | P1 · D1 | HELD | STOREQA-035-T126, X-STOREQA-035-T109, X-STOREQA-035-T112, X-STOREQA-035-T113, X-STOREQA-035-T115, X-STOREQA-035-T116, X-STOREQA-035-T118, X-STOREQA-035-T119, S-STOREQA-035-T120, X-STOREQA-035-T135, S-STOREQA-035-T136, X-STOREQA-035-T138, S-STOREQA-035-T139, S-STOREQA-035-T140, X-STOREQA-035-T142 | build · Field implementation within the source packages · 035:T129, 035:T130 |
| `X-STOREQA-035-T131` | P1 · D1 | HELD | STOREQA-035-T126, X-STOREQA-035-T109, X-STOREQA-035-T112, X-STOREQA-035-T113, X-STOREQA-035-T115, X-STOREQA-035-T116, X-STOREQA-035-T118, X-STOREQA-035-T119, S-STOREQA-035-T120, X-STOREQA-035-T135, S-STOREQA-035-T136, X-STOREQA-035-T138, S-STOREQA-035-T139, S-STOREQA-035-T140, X-STOREQA-035-T142 | gap-review · Field implementation within the source packages · 035:T131, 035:T132, 035:T133 |
| `X-STOREQA-035-T134` | P1 · T3 | HELD | STOREQA-035-T126, X-STOREQA-035-T109, X-STOREQA-035-T112, X-STOREQA-035-T113, X-STOREQA-035-T115, X-STOREQA-035-T116, X-STOREQA-035-T118, X-STOREQA-035-T119, S-STOREQA-035-T120, X-STOREQA-035-T135, S-STOREQA-035-T136, X-STOREQA-035-T138, S-STOREQA-035-T139, S-STOREQA-035-T140, X-STOREQA-035-T142, X-BATCH-026-T004, X-BATCH-026-T008, X-BATCH-026-T011, X-BATCH-026-T012, X-BATCH-026-T014, X-BATCH-026-T016, X-BATCH-026-T018, X-BATCH-026-T020 | verify · Phase 6: User Story 4 - Trace 6.3 batches and expiry (Priority: P2) · 035:T134 |
| `X-STOREQA-035-T141` | P1 · T3 | HELD | STOREQA-035-T126, X-STOREQA-035-T109, X-STOREQA-035-T112, X-STOREQA-035-T113, X-STOREQA-035-T115, X-STOREQA-035-T116, X-STOREQA-035-T118, X-STOREQA-035-T119, S-STOREQA-035-T120, X-STOREQA-035-T135, S-STOREQA-035-T136, X-STOREQA-035-T138, S-STOREQA-035-T139, S-STOREQA-035-T140, X-STOREQA-035-T142, BATCH-026-T059, X-BATCH-026-T061, X-BATCH-026-T062, X-BATCH-026-T063 | verify · Phase 6: User Story 4 - Trace 6.3 batches and expiry (Priority: P2) · 035:T141 |
| `S-STOREQA-035-T158` | P1 · T3 | HELD | WASTE-027-T029, X-WASTE-027-T031, X-WASTE-027-T032, X-WASTE-027-T035 | verify · Phase 7: User Story 5 - Reconcile 6.4 waste (Priority: P2) · 035:T158 |
| `STOREQA-035-T124` | P0 · D1 | HELD | LEDGER-025-T087, LEDGER-025-T088, X-LEDGER-025-T089, S-LEDGER-025-T090, X-LEDGER-025-T091, S-LEDGER-025-T092, X-LEDGER-025-T093, X-LEDGER-025-T095, LEDGER-025-T097, S-STOREQA-035-T108 | hold · Integration and verification · 035:T124 |
| `STOREQA-035-T125` | P0 · D1 | HELD | BATCH-026-T001, BATCH-026-T003, STOREQA-035-T124 | hold · Entry, tests and upstream work packages · 035:T125 |
| `X-STOREQA-035-T143` | P0 · T3 | HELD | X-BATCH-026-T069, S-BATCH-026-T070, X-BATCH-026-T071, STOREQA-035-T125 | hold · Phase 6: User Story 4 - Trace 6.3 batches and expiry (Priority: P2) · 035:T143 |
| `STOREQA-035-T144` | P0 · D1 | HELD | WASTE-027-T001, X-WASTE-027-T002, X-WASTE-027-T003, X-STOREQA-035-T143 | hold · Entry, tests and upstream work packages · 035:T144 |
| `X-STOREQA-035-T160` | P1 · T3 | HELD | WASTE-027-T041, X-WASTE-027-T043, X-WASTE-027-T044, X-WASTE-027-T045, X-WASTE-027-T046 | verify · Phase 7: User Story 5 - Reconcile 6.4 waste (Priority: P2) · 035:T160 |
| `S-STOREQA-035-T161` | P1 · T3 | HELD | WASTE-027-T047, X-WASTE-027-T049, X-WASTE-027-T051, X-WASTE-027-T053 | verify · Phase 7: User Story 5 - Reconcile 6.4 waste (Priority: P2) · 035:T161 |
| `X-STOREQA-035-T147` | P1 · D1 | HELD | STOREQA-035-T145, X-STOREQA-035-T128, X-STOREQA-035-T129, X-STOREQA-035-T131, X-STOREQA-035-T134, X-STOREQA-035-T141, X-STOREQA-035-T155, S-STOREQA-035-T156, S-STOREQA-035-T157, S-STOREQA-035-T158, X-STOREQA-035-T160, S-STOREQA-035-T161 | gap-review · Field implementation within the source packages · 035:T147 |
| `X-STOREQA-035-T148` | P1 · D1 | HELD | STOREQA-035-T145, X-STOREQA-035-T128, X-STOREQA-035-T129, X-STOREQA-035-T131, X-STOREQA-035-T134, X-STOREQA-035-T141, X-STOREQA-035-T155, S-STOREQA-035-T156, S-STOREQA-035-T157, S-STOREQA-035-T158, X-STOREQA-035-T160, S-STOREQA-035-T161 | build · Field implementation within the source packages · 035:T148 |
| `X-STOREQA-035-T149` | P1 · D1 | HELD | STOREQA-035-T145, X-STOREQA-035-T128, X-STOREQA-035-T129, X-STOREQA-035-T131, X-STOREQA-035-T134, X-STOREQA-035-T141, X-STOREQA-035-T155, S-STOREQA-035-T156, S-STOREQA-035-T157, S-STOREQA-035-T158, X-STOREQA-035-T160, S-STOREQA-035-T161 | gap-review · Field implementation within the source packages · 035:T149 |
| `X-STOREQA-035-T150` | P1 · D1 | HELD | STOREQA-035-T145, X-STOREQA-035-T128, X-STOREQA-035-T129, X-STOREQA-035-T131, X-STOREQA-035-T134, X-STOREQA-035-T141, X-STOREQA-035-T155, S-STOREQA-035-T156, S-STOREQA-035-T157, S-STOREQA-035-T158, X-STOREQA-035-T160, S-STOREQA-035-T161 | build · Field implementation within the source packages · 035:T150 |
| `X-STOREQA-035-T151` | P1 · D1 | HELD | STOREQA-035-T145, X-STOREQA-035-T128, X-STOREQA-035-T129, X-STOREQA-035-T131, X-STOREQA-035-T134, X-STOREQA-035-T141, X-STOREQA-035-T155, S-STOREQA-035-T156, S-STOREQA-035-T157, S-STOREQA-035-T158, X-STOREQA-035-T160, S-STOREQA-035-T161 | gap-review · Field implementation within the source packages · 035:T151, 035:T152, 035:T153, 035:T154 |
| `X-STOREQA-035-T159` | P1 · T3 | HELD | STOREQA-035-T145, X-STOREQA-035-T128, X-STOREQA-035-T129, X-STOREQA-035-T131, X-STOREQA-035-T134, X-STOREQA-035-T141, X-STOREQA-035-T155, S-STOREQA-035-T156, S-STOREQA-035-T157, S-STOREQA-035-T158, X-STOREQA-035-T160, S-STOREQA-035-T161, WASTE-027-T036, X-WASTE-027-T038, X-WASTE-027-T040 | verify · Phase 7: User Story 5 - Reconcile 6.4 waste (Priority: P2) · 035:T159 |
| `X-STOREQA-035-T164` | P1 · T3 | HELD | X-STOREQA-035-T147, X-STOREQA-035-T148, X-STOREQA-035-T149, X-STOREQA-035-T150, X-STOREQA-035-T151, X-STOREQA-035-T159, X-STOREQA-035-T165, X-STOREQA-035-T172, X-FIFO-028-T002, FIFO-028-T003, FIFO-028-T004, FIFO-028-T006, FIFO-028-T007, FIFO-028-T009, FIFO-028-T010, FIFO-028-T011, FIFO-028-T012, FIFO-028-T013, X-FIFO-028-T014 | verify · Phase 8: User Story 6 - Activate 6.5 FIFO cost (Priority: P2) · 035:T164 |
| `X-STOREQA-035-T167` | P1 · D1 | HELD | X-STOREQA-035-T147, X-STOREQA-035-T148, X-STOREQA-035-T149, X-STOREQA-035-T150, X-STOREQA-035-T151, X-STOREQA-035-T159, X-STOREQA-035-T165, X-STOREQA-035-T172 | build · Field implementation within the source packages · 035:T167, 035:T168 |
| `X-STOREQA-035-T169` | P1 · D1 | HELD | X-STOREQA-035-T147, X-STOREQA-035-T148, X-STOREQA-035-T149, X-STOREQA-035-T150, X-STOREQA-035-T151, X-STOREQA-035-T159, X-STOREQA-035-T165, X-STOREQA-035-T172 | gap-review · Field implementation within the source packages · 035:T169, 035:T170, 035:T171 |
| `X-STOREQA-035-T173` | P1 · T3 | HELD | X-STOREQA-035-T147, X-STOREQA-035-T148, X-STOREQA-035-T149, X-STOREQA-035-T150, X-STOREQA-035-T151, X-STOREQA-035-T159, X-STOREQA-035-T165, X-STOREQA-035-T172, X-FIFO-028-T022, X-FIFO-028-T023, X-FIFO-028-T024, X-FIFO-028-T025, X-FIFO-028-T026, X-FIFO-028-T027, X-FIFO-028-T028, X-FIFO-028-T029, X-FIFO-028-T030 | verify · Phase 8: User Story 6 - Activate 6.5 FIFO cost (Priority: P2) · 035:T173 |
| `STOREQA-035-T162` | P0 · D1 | HELD | X-WASTE-027-T054, S-WASTE-027-T055, X-WASTE-027-T056, S-WASTE-027-T057, STOREQA-035-T144 | hold · Integration and verification · 035:T162 |
| `X-STOREQA-035-T178` | P1 · D1 | HELD | STOREQA-035-T176, X-STOREQA-035-T164, X-STOREQA-035-T167, X-STOREQA-035-T169, X-STOREQA-035-T173, X-STOREQA-035-T187, S-STOREQA-035-T188, S-STOREQA-035-T189, X-STOREQA-035-T191, S-STOREQA-035-T192, S-STOREQA-035-T193 | gap-review · Field implementation within the source packages · 035:T178 |
| `X-STOREQA-035-T179` | P1 · D1 | HELD | STOREQA-035-T176, X-STOREQA-035-T164, X-STOREQA-035-T167, X-STOREQA-035-T169, X-STOREQA-035-T173, X-STOREQA-035-T187, S-STOREQA-035-T188, S-STOREQA-035-T189, X-STOREQA-035-T191, S-STOREQA-035-T192, S-STOREQA-035-T193 | build · Field implementation within the source packages · 035:T179 |
| `X-STOREQA-035-T180` | P1 · D1 | HELD | STOREQA-035-T176, X-STOREQA-035-T164, X-STOREQA-035-T167, X-STOREQA-035-T169, X-STOREQA-035-T173, X-STOREQA-035-T187, S-STOREQA-035-T188, S-STOREQA-035-T189, X-STOREQA-035-T191, S-STOREQA-035-T192, S-STOREQA-035-T193 | gap-review · Field implementation within the source packages · 035:T180 |
| `X-STOREQA-035-T181` | P1 · D1 | HELD | STOREQA-035-T176, X-STOREQA-035-T164, X-STOREQA-035-T167, X-STOREQA-035-T169, X-STOREQA-035-T173, X-STOREQA-035-T187, S-STOREQA-035-T188, S-STOREQA-035-T189, X-STOREQA-035-T191, S-STOREQA-035-T192, S-STOREQA-035-T193 | build · Field implementation within the source packages · 035:T181 |
| `X-STOREQA-035-T182` | P1 · D1 | HELD | STOREQA-035-T176, X-STOREQA-035-T164, X-STOREQA-035-T167, X-STOREQA-035-T169, X-STOREQA-035-T173, X-STOREQA-035-T187, S-STOREQA-035-T188, S-STOREQA-035-T189, X-STOREQA-035-T191, S-STOREQA-035-T192, S-STOREQA-035-T193 | gap-review · Field implementation within the source packages · 035:T182, 035:T183, 035:T184, 035:T185 |
| `STOREQA-035-T186` | P1 · D1 | HELD | STOREQA-035-T176, X-STOREQA-035-T164, X-STOREQA-035-T167, X-STOREQA-035-T169, X-STOREQA-035-T173, X-STOREQA-035-T187, S-STOREQA-035-T188, S-STOREQA-035-T189, X-STOREQA-035-T191, S-STOREQA-035-T192, S-STOREQA-035-T193 | gap-review · Field implementation within the source packages · 035:T186 |
| `X-STOREQA-035-T190` | P1 · T3 | HELD | STOREQA-035-T176, X-STOREQA-035-T164, X-STOREQA-035-T167, X-STOREQA-035-T169, X-STOREQA-035-T173, X-STOREQA-035-T187, S-STOREQA-035-T188, S-STOREQA-035-T189, X-STOREQA-035-T191, S-STOREQA-035-T192, S-STOREQA-035-T193, PROD-029-T022, X-PROD-029-T025, X-PROD-029-T027, X-PROD-029-T028 | verify · Phase 9: User Story 7 - Integrate 6.6 production and service materials (Priority: P2) · 035:T190 |
| `STOREQA-035-T163` | P0 · D1 | HELD | FIFO-028-T001, STOREQA-035-T162 | hold · Entry, tests and upstream work packages · 035:T163 |
| `X-STOREQA-035-T198` | P1 · D1 | HELD | STOREQA-035-T186, STOREQA-035-T196, X-STOREQA-035-T178, X-STOREQA-035-T179, X-STOREQA-035-T180, X-STOREQA-035-T181, X-STOREQA-035-T182, X-STOREQA-035-T190, X-STOREQA-035-T210, X-STOREQA-035-T212, S-STOREQA-035-T213, S-STOREQA-035-T214 | build · Field implementation within the source packages · 035:T198 |
| `X-STOREQA-035-T199` | P1 · D1 | HELD | STOREQA-035-T186, STOREQA-035-T196, X-STOREQA-035-T178, X-STOREQA-035-T179, X-STOREQA-035-T180, X-STOREQA-035-T181, X-STOREQA-035-T182, X-STOREQA-035-T190, X-STOREQA-035-T210, X-STOREQA-035-T212, S-STOREQA-035-T213, S-STOREQA-035-T214 | gap-review · Field implementation within the source packages · 035:T199 |
| `X-STOREQA-035-T200` | P1 · D1 | HELD | STOREQA-035-T186, STOREQA-035-T196, X-STOREQA-035-T178, X-STOREQA-035-T179, X-STOREQA-035-T180, X-STOREQA-035-T181, X-STOREQA-035-T182, X-STOREQA-035-T190, X-STOREQA-035-T210, X-STOREQA-035-T212, S-STOREQA-035-T213, S-STOREQA-035-T214 | build · Field implementation within the source packages · 035:T200 |
| `X-STOREQA-035-T201` | P1 · D1 | HELD | STOREQA-035-T186, STOREQA-035-T196, X-STOREQA-035-T178, X-STOREQA-035-T179, X-STOREQA-035-T180, X-STOREQA-035-T181, X-STOREQA-035-T182, X-STOREQA-035-T190, X-STOREQA-035-T210, X-STOREQA-035-T212, S-STOREQA-035-T213, S-STOREQA-035-T214 | gap-review · Field implementation within the source packages · 035:T201, 035:T202, 035:T203, 035:T204 |
| `X-STOREQA-035-T205` | P1 · D1 | HELD | STOREQA-035-T186, STOREQA-035-T196, X-STOREQA-035-T178, X-STOREQA-035-T179, X-STOREQA-035-T180, X-STOREQA-035-T181, X-STOREQA-035-T182, X-STOREQA-035-T190, X-STOREQA-035-T210, X-STOREQA-035-T212, S-STOREQA-035-T213, S-STOREQA-035-T214 | gap-review · Field implementation within the source packages · 035:T205, 035:T206, 035:T207, 035:T208 |
| `X-STOREQA-035-T209` | P1 · T3 | HELD | STOREQA-035-T186, STOREQA-035-T196, X-STOREQA-035-T178, X-STOREQA-035-T179, X-STOREQA-035-T180, X-STOREQA-035-T181, X-STOREQA-035-T182, X-STOREQA-035-T190, X-STOREQA-035-T210, X-STOREQA-035-T212, S-STOREQA-035-T213, S-STOREQA-035-T214, VAR-030-T003, X-VAR-030-T005, X-VAR-030-T007, X-VAR-030-T009, X-VAR-030-T010, X-VAR-030-T011 | verify · Phase 10: User Story 8 - Resolve 6.7 variants and prices (Priority: P2) · 035:T209 |
| `X-STOREQA-035-T211` | P1 · T3 | HELD | STOREQA-035-T186, STOREQA-035-T196, X-STOREQA-035-T178, X-STOREQA-035-T179, X-STOREQA-035-T180, X-STOREQA-035-T181, X-STOREQA-035-T182, X-STOREQA-035-T190, X-STOREQA-035-T210, X-STOREQA-035-T212, S-STOREQA-035-T213, S-STOREQA-035-T214, VAR-030-T017, X-VAR-030-T019, X-VAR-030-T020, X-VAR-030-T022 | verify · Phase 10: User Story 8 - Resolve 6.7 variants and prices (Priority: P2) · 035:T211 |
| `STOREQA-035-T174` | P0 · D1 | HELD | X-STOREQA-035-T018, X-FIFO-028-T031, FIFO-028-T032, S-FIFO-028-T033, STOREQA-035-T163 | hold · Integration and verification · 035:T174 |
| `X-STOREQA-035-T222` | P1 · D1 | HELD | X-STOREQA-035-T198, X-STOREQA-035-T199, X-STOREQA-035-T200, X-STOREQA-035-T201, X-STOREQA-035-T205, X-STOREQA-035-T209, X-STOREQA-035-T211, X-STOREQA-035-T216 | gap-review · Combined scenarios and later documentation · 035:T222, 035:T223, 035:T224, 035:T225 |
| `X-STOREQA-035-T226` | P1 · D1 | HELD | X-STOREQA-035-T198, X-STOREQA-035-T199, X-STOREQA-035-T200, X-STOREQA-035-T201, X-STOREQA-035-T205, X-STOREQA-035-T209, X-STOREQA-035-T211, X-STOREQA-035-T216 | gap-review · Combined scenarios and later documentation · 035:T226, 035:T227 |
| `STOREQA-035-T175` | P0 · D1 | HELD | PROD-029-T001, S-PROD-029-T002, STOREQA-035-T174, FEE-ACCEPT | hold · Entry, tests and upstream work packages · 035:T175 |
| `STOREQA-035-T195` | P0 · D1 | HELD | VAR-030-T001, VAR-030-T002, STOREQA-035-T174, FEE-ACCEPT | hold · Entry, tests and upstream work packages · 035:T195 |
| `STOREQA-035-T194` | P0 · D1 | HELD | PROD-029-T044, PROD-029-T045, PROD-029-T046, S-PROD-029-T047, STOREQA-035-T175 | hold · Integration and verification · 035:T194 |
| `STOREQA-035-T215` | P0 · D1 | HELD | VAR-030-T043, S-VAR-030-T045, VAR-030-T046, STOREQA-035-T195 | hold · Integration and verification · 035:T215 |
| `X-STOREQA-035-T218` | P0 · T3 | HELD | STOREQA-035-T106, STOREQA-035-T174, X-STOREQA-035-T216, STOREQA-035-T194, STOREQA-035-T215 | hold · Phase 11: User Story 9 - Track 9 integration, QA and handoff (Priority: P3) · 035:T218 |
| `STOREQA-DELIVER` | P1 · D1 | HELD | BATCH-ACCEPT, BUY-ACCEPT, CREDIT-ACCEPT, FIFO-ACCEPT, HOLD-ACCEPT, LEDGER-ACCEPT, PROD-ACCEPT, REPORT-ACCEPT, REQ-STOREQA-035-FR-001, REQ-STOREQA-035-FR-007, REQ-STOREQA-035-FR-013, REQ-STOREQA-035-FR-019, REQ-STOREQA-035-FR-025, REQ-STOREQA-035-SC-001, REQ-STOREQA-035-SC-007, REV-ACCEPT, STOREQA-035-T008, STOREQA-035-T106, STOREQA-035-T107, S-STOREQA-035-T108, STOREQA-035-T124, STOREQA-035-T125, STOREQA-035-T126, STOREQA-035-T144, STOREQA-035-T145, STOREQA-035-T162, STOREQA-035-T163, STOREQA-035-T174, STOREQA-035-T175, STOREQA-035-T176, STOREQA-035-T186, STOREQA-035-T194, STOREQA-035-T195, STOREQA-035-T196, STOREQA-035-T215, UOFF-ACCEPT, VAR-ACCEPT, WASTE-ACCEPT, X-STOREQA-035-T001, X-STOREQA-035-T002, X-STOREQA-035-T003, X-STOREQA-035-T004, X-STOREQA-035-T007, X-STOREQA-035-T009, X-STOREQA-035-T010, X-STOREQA-035-T011, X-STOREQA-035-T012, X-STOREQA-035-T013, X-STOREQA-035-T014, X-STOREQA-035-T015, X-STOREQA-035-T016, X-STOREQA-035-T017, X-STOREQA-035-T018, X-STOREQA-035-T019, X-STOREQA-035-T020, X-STOREQA-035-T022, S-STOREQA-035-T023, X-STOREQA-035-T024, X-STOREQA-035-T025, S-STOREQA-035-T026, S-STOREQA-035-T027, X-STOREQA-035-T028, X-STOREQA-035-T029, X-STOREQA-035-T030, X-STOREQA-035-T031, S-STOREQA-035-T032, S-STOREQA-035-T033, X-STOREQA-035-T034, X-STOREQA-035-T035, X-STOREQA-035-T039, X-STOREQA-035-T040, X-STOREQA-035-T041, X-STOREQA-035-T042, X-STOREQA-035-T045, S-STOREQA-035-T046, X-STOREQA-035-T047, X-STOREQA-035-T048, S-STOREQA-035-T049, X-STOREQA-035-T050, X-STOREQA-035-T051, X-STOREQA-035-T052, X-STOREQA-035-T053, S-STOREQA-035-T054, X-STOREQA-035-T055, S-STOREQA-035-T056, X-STOREQA-035-T057, S-STOREQA-035-T058, X-STOREQA-035-T059, S-STOREQA-035-T060, S-STOREQA-035-T061, X-STOREQA-035-T063, X-STOREQA-035-T064, X-STOREQA-035-T065, X-STOREQA-035-T066, X-STOREQA-035-T070, X-STOREQA-035-T074, X-STOREQA-035-T078, X-STOREQA-035-T082, X-STOREQA-035-T083, X-STOREQA-035-T084, X-STOREQA-035-T086, X-STOREQA-035-T088, X-STOREQA-035-T089, X-STOREQA-035-T090, X-STOREQA-035-T091, X-STOREQA-035-T092, S-STOREQA-035-T093, X-STOREQA-035-T095, X-STOREQA-035-T096, X-STOREQA-035-T097, X-STOREQA-035-T100, S-STOREQA-035-T101, X-STOREQA-035-T102, X-STOREQA-035-T103, X-STOREQA-035-T104, X-STOREQA-035-T105, X-STOREQA-035-T109, X-STOREQA-035-T110, X-STOREQA-035-T112, X-STOREQA-035-T113, X-STOREQA-035-T115, X-STOREQA-035-T116, X-STOREQA-035-T118, X-STOREQA-035-T119, S-STOREQA-035-T120, X-STOREQA-035-T121, S-STOREQA-035-T122, S-STOREQA-035-T123, X-STOREQA-035-T128, X-STOREQA-035-T129, X-STOREQA-035-T131, X-STOREQA-035-T134, X-STOREQA-035-T135, S-STOREQA-035-T136, X-STOREQA-035-T137, X-STOREQA-035-T138, S-STOREQA-035-T139, S-STOREQA-035-T140, X-STOREQA-035-T141, X-STOREQA-035-T142, X-STOREQA-035-T143, X-STOREQA-035-T147, X-STOREQA-035-T148, X-STOREQA-035-T149, X-STOREQA-035-T150, X-STOREQA-035-T151, X-STOREQA-035-T155, S-STOREQA-035-T156, S-STOREQA-035-T157, S-STOREQA-035-T158, X-STOREQA-035-T159, X-STOREQA-035-T160, S-STOREQA-035-T161, X-STOREQA-035-T164, X-STOREQA-035-T165, X-STOREQA-035-T167, X-STOREQA-035-T169, X-STOREQA-035-T172, X-STOREQA-035-T173, X-STOREQA-035-T178, X-STOREQA-035-T179, X-STOREQA-035-T180, X-STOREQA-035-T181, X-STOREQA-035-T182, X-STOREQA-035-T187, S-STOREQA-035-T188, S-STOREQA-035-T189, X-STOREQA-035-T190, X-STOREQA-035-T191, S-STOREQA-035-T192, S-STOREQA-035-T193, X-STOREQA-035-T198, X-STOREQA-035-T199, X-STOREQA-035-T200, X-STOREQA-035-T201, X-STOREQA-035-T205, X-STOREQA-035-T209, X-STOREQA-035-T210, X-STOREQA-035-T211, X-STOREQA-035-T212, S-STOREQA-035-T213, S-STOREQA-035-T214, X-STOREQA-035-T216, X-STOREQA-035-T218, S-STOREQA-035-T219, X-STOREQA-035-T220, S-STOREQA-035-T221, X-STOREQA-035-T222, X-STOREQA-035-T226, X-STOREQA-035-T228, X-STOREQA-035-T230, X-STOREQA-035-T231, X-STOREQA-035-T233, X-STOREQA-035-T235, X-STOREQA-035-T237 | Finish remaining integration fixtures and end-to-end stock to book reconciliation across all adopted decisions |
| `STOREQA-ACCEPT` | P1 · T3 | HELD | BATCH-ACCEPT, BUY-ACCEPT, CREDIT-ACCEPT, FIFO-ACCEPT, HOLD-ACCEPT, LEDGER-ACCEPT, PROD-ACCEPT, REPORT-ACCEPT, REV-ACCEPT, STOREQA-DELIVER, UOFF-ACCEPT, VAR-ACCEPT, WASTE-ACCEPT | Finish remaining integration fixtures and end-to-end stock to book reconciliation across all adopted decisions |
