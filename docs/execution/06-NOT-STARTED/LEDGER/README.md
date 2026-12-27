# LEDGER · دفتر المخزون

[Start](../../START-HERE.md) · [Timeline](../../PROJECT-TIMELINE.html) · [Unit records](../../execution-index.json) · [Evidence rules](../../evidence/README.md)

[Module](../../../modules/inventory/README.md) · [Rules](../../../engineering/BUSINESS-INVARIANTS.md) · [Delivery policy](../../../delivery-pipeline.md)

Candidate `6ab399e143d1f5a3d0221fd940b2cd7f77fa3851` · original 04 → New development · D2, T4 · milestone B · acceptance pending. No admission.

## Boundary

Reconcile each physical stock position to immutable opening and subsequent movements.

No authoritative append-only position chain across writers

No direct product delta identified. Carry prior provisional classification, no new acceptance.

Historical evidence only · No scoped pass credited here.

Original source · [specs/025-stock-ledger/spec.md](../../../../specs/025-stock-ledger/spec.md) · [specs/025-stock-ledger/plan.md](../../../../specs/025-stock-ledger/plan.md) · [specs/025-stock-ledger/tasks.md](../../../../specs/025-stock-ledger/tasks.md)

Input packages · [STOCK](../../04-DONE-UNTESTED/STOCK/README.md) · [CHECK](../../03-DONE-TESTED/CHECK/README.md)

Decision IDs · G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order, Migration sequence · Issues SPEC-004 · Gates B4

## Work contract

Build cutover, opening balances, revision locks, unified posting and reversal, then prove replay parity

- عرض الحركة والترصيد والتسوية بمعاينة لموظف المخزن المخوّل
- /api/stock-movements • /api/stock-adjustments/bulk • /api/stock-transfers
- توحيد كتابة البيع والشراء والجرد والتحويل في معاملة مقيدة بالشركة والمخزن مع سجل ثابت وقيد تعويضي وترتيب أقفال
- بيع 2 من 10 في المخزن الأول يُبقي 8.000، ولا يغير مخزناً ثانياً أو شركة أخرى. أعد تكوين الرصيد من الدفتر بعد فشل مصطنع

Read before proposing writes · [src/app/(dashboard)/stock-movements/page.tsx](../../../../src/app/%28dashboard%29/stock-movements/page.tsx) · [src/app/api/stock-movements/route.ts](../../../../src/app/api/stock-movements/route.ts) · [src/app/c/(slug)/stock-movements/loading.tsx](../../../../src/app/c/%5Bslug%5D/stock-movements/loading.tsx) · [src/app/c/(slug)/stock-movements/movement-notes.ts](../../../../src/app/c/%5Bslug%5D/stock-movements/movement-notes.ts) · [src/app/c/(slug)/stock-movements/page.tsx](../../../../src/app/c/%5Bslug%5D/stock-movements/page.tsx)

UI · [src/app/c/(slug)/stock-movements/page.tsx](../../../../src/app/c/%5Bslug%5D/stock-movements/page.tsx) · [src/app/(dashboard)/stock-movements/page.tsx](../../../../src/app/%28dashboard%29/stock-movements/page.tsx)

API · [src/app/api/stock-movements/route.ts](../../../../src/app/api/stock-movements/route.ts)

Data · stock_movements, warehouse_stock · history —. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.

Coordination · DDL and journal, Stock and holds. Proposed paths are review leads only. No write is permitted until a named task, exact file allowlist and lease are approved. Preserve caller compatibility, branch access and the original transaction lock order.

### Implementation sequence

Inventory every stock writer before enabling reads. Serialize each movement and source reference with balance changes in the original transaction. Check authorization, duplicate replay, correction and rollback. Reconcile opening plus signed movements to closing by warehouse before relying on the report.

Where the cited specification is silent, deny new offline writes and seek an explicit scope decision before extending any endpoint, privilege or schema. Contract references are proposals until authorized. No blanket permission to create endpoints.

- [ ] Confirm the original clause, owner choices and missing delta with PM. Confirm source scope.
- [ ] Independent author captures a failing boundary case from the scenario below.
- [ ] Pin permissions and request validation on server and client. Add required persistence only after PM sequencing. Use exact money and quantities, idempotent keys, rollback and safe errors.
- [ ] Connect the scoped UI and services, handling stale state, concurrent writers and offline retry or explicit refusal per contract. Build cutover, opening balances, revision locks, unified posting and reversal, then prove replay parity
- [ ] Submit exact revision, diff, migration and recovery implications, independent review, integration and rollback evidence.

Candidate receipts · No direct candidate receipt linked.

## Independent testing

Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only. desktop and narrow viewport, Arabic RTL and English LTR, keyboard and touch. isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks.

Existing or adjacent suite leads · [src/app/c/(slug)/stock-movements/__tests__/movement-notes.test.ts](../../../../src/app/c/%5Bslug%5D/stock-movements/__tests__/movement-notes.test.ts) · [e2e/tests/workflows/02-purchasing.spec.ts](../../../../e2e/tests/workflows/02-purchasing.spec.ts)

Missing proof · No verified end-to-end suite for new capability. Existing links concern legacy or adjacent paths. Candidate execution results in evidence apply only to the named cases.

- [ ] Functional · Seed 025 FR-001 across two warehouses and two tenants. Sell two from T1/A, verify 8.000 there and unchanged T1/B and T2. Tie the position to immutable history.
- [ ] Integration · Build cutover, opening balances, revision locks, unified posting and reversal, then prove replay parity Check inputs STOCK, CHECK against the same revision.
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

DoD · Build cutover, opening balances, revision locks, unified posting and reversal, then prove replay parity All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.

## Acceptance references

Use the package exit above. PM must resolve missing source links before admission.

## Execution units

Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. 70 units across all phases.

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `LEDGER-025-T001` | P1 · PM | BACKLOG | — | investigate · Phase 1 — Setup · 025:T001 |
| `X-LEDGER-025-T023` | P1 · T4 | BACKLOG | — | test-design · Tests first · 025:T023, 025:T024, 025:T025, 025:T026 |
| `X-LEDGER-025-T027` | P1 · T4 | BACKLOG | — | test-design · Tests first · 025:T027, 025:T028, 025:T029, 025:T030 |
| `LEDGER-025-T031` | P1 · T4 | BACKLOG | — | test-design · Tests first · 025:T031 |
| `X-LEDGER-025-T042` | P1 · T4 | BACKLOG | — | test-design · Tests first · 025:T042, 025:T043, 025:T044, 025:T045 |
| `X-LEDGER-025-T046` | P1 · T4 | BACKLOG | — | test-design · Tests first · 025:T046, 025:T047, 025:T048 |
| `X-LEDGER-025-T061` | P1 · T4 | BACKLOG | — | test-design · Tests first · 025:T061, 025:T062, 025:T063, 025:T064 |
| `X-LEDGER-025-T065` | P1 · T4 | BACKLOG | — | test-design · Tests first · 025:T065, 025:T066 |
| `LEDGER-025-T078` | P1 · T4 | BACKLOG | — | test-design · Tests first · 025:T078, 025:T079, 025:T080, 025:T081 |
| `LEDGER-025-T088` | P1 · T4 | BACKLOG | — | test-design · Phase 8 — Polish, integration and delivery · 025:T088 |
| `REQ-LEDGER-025-FR-003` | P1 · PM | BACKLOG | — | Resolve 025:FR-003, 025:FR-005, 025:FR-006, 025:FR-007, 025:FR-008, 025:FR-009 |
| `REQ-LEDGER-025-FR-010` | P1 · PM | BACKLOG | — | Resolve 025:FR-010, 025:FR-011, 025:FR-012, 025:FR-013, 025:FR-014, 025:FR-015 |
| `REQ-LEDGER-025-FR-016` | P1 · PM | BACKLOG | — | Resolve 025:FR-016, 025:FR-017, 025:FR-018, 025:FR-019, 025:FR-020, 025:FR-021 |
| `REQ-LEDGER-025-FR-022` | P1 · PM | BACKLOG | — | Resolve 025:FR-022, 025:FR-023, 025:FR-024, 025:FR-025, 025:FR-026, 025:FR-027 |
| `REQ-LEDGER-025-FR-028` | P1 · PM | BACKLOG | — | Resolve 025:FR-028, 025:FR-029, 025:FR-030, 025:FR-031, 025:FR-032, 025:FR-033 |
| `REQ-LEDGER-025-FR-034` | P1 · PM | BACKLOG | — | Resolve 025:FR-034, 025:FR-035, 025:FR-036, 025:FR-037, 025:FR-038, 025:FR-039 |
| `REQ-LEDGER-025-FR-040` | P1 · PM | BACKLOG | — | Resolve 025:FR-040, 025:FR-041, 025:FR-042, 025:FR-043, 025:FR-044, 025:FR-045 |
| `REQ-LEDGER-025-FR-046` | P1 · PM | BACKLOG | — | Resolve 025:FR-046, 025:FR-047, 025:FR-048, 025:FR-049, 025:FR-050, 025:FR-051 |
| `REQ-LEDGER-025-FR-052` | P1 · PM | BACKLOG | — | Resolve 025:FR-052, 025:FR-053, 025:FR-054, 025:FR-055, 025:FR-056, 025:FR-057 |
| `REQ-LEDGER-025-FR-058` | P1 · PM | BACKLOG | — | Resolve 025:FR-058, 025:FR-059, 025:FR-060, 025:FR-061, 025:FR-062, 025:FR-063 |
| `REQ-LEDGER-025-FR-064` | P1 · PM | BACKLOG | — | Resolve 025:FR-064, 025:FR-065, 025:FR-066, 025:FR-067, 025:FR-068, 025:FR-069 |
| `REQ-LEDGER-025-FR-070` | P1 · PM | BACKLOG | — | Resolve 025:FR-070, 025:FR-071, 025:FR-072, 025:FR-073, 025:FR-074, 025:FR-075 |
| `REQ-LEDGER-025-FR-076` | P1 · PM | BACKLOG | — | Resolve 025:FR-076, 025:FR-077, 025:FR-078, 025:FR-079, 025:FR-080, 025:FR-081 |
| `REQ-LEDGER-025-FR-082` | P1 · PM | BACKLOG | — | Resolve 025:FR-082, 025:SC-001, 025:SC-002, 025:SC-003, 025:SC-004, 025:SC-005 |
| `REQ-LEDGER-025-SC-006` | P1 · PM | BACKLOG | — | Resolve 025:SC-006, 025:SC-007, 025:SC-008, 025:SC-009, 025:SC-010, 025:SC-011 |
| `REQ-LEDGER-025-SC-012` | P1 · PM | BACKLOG | — | Resolve 025:SC-012, 025:SC-013, 025:SC-014, 025:SC-015, 025:SC-016, 025:SC-017 |
| `REQ-LEDGER-025-SC-018` | P1 · PM | BACKLOG | — | Resolve 025:SC-018, 025:SC-019, 025:SC-020, 025:SC-021 |
| `PM-SPEC-004` | P0 · PM | BACKLOG | — | Variance locking landed. Stock ledger, costing, material consumption and integrated 035 evidence are incomplete. |
| `S-LEDGER-025-T002` | P1 · D2 | BACKLOG | LEDGER-025-T001 | gap-review · Phase 1 — Setup · 025:T002 |
| `S-LEDGER-025-T003` | P1 · D2 | BACKLOG | S-LEDGER-025-T002 | gap-review · Phase 1 — Setup · 025:T003 |
| `X-LEDGER-025-T004` | P1 · PM | BACKLOG | S-LEDGER-025-T003 | investigate · Phase 1 — Setup · 025:T004 |
| `X-LEDGER-025-T005` | P1 · T4 | BACKLOG | X-LEDGER-025-T004 | test-design · Phase 2 — Foundational testing infrastructure · 025:T005, 025:T006, 025:T007, 025:T008 |
| `X-LEDGER-025-T009` | P1 · T4 | BACKLOG | X-LEDGER-025-T004 | test-design · Phase 2 — Foundational testing infrastructure · 025:T009, 025:T010 |
| `X-LEDGER-025-T011` | P1 · T4 | BACKLOG | X-LEDGER-025-T005, X-LEDGER-025-T009 | test-design · Tests first · 025:T011, 025:T012, 025:T013, 025:T014 |
| `X-LEDGER-025-T015` | P1 · T4 | BACKLOG | X-LEDGER-025-T005, X-LEDGER-025-T009 | test-design · Tests first · 025:T015 |
| `X-LEDGER-025-T016` | P1 · D2 | BACKLOG | LEDGER-025-T001, S-LEDGER-025-T002, S-LEDGER-025-T003, X-LEDGER-025-T011, X-LEDGER-025-T015 | build · Implementation · 025:T016, 025:T017 |
| `X-LEDGER-025-T018` | P1 · D2 | BACKLOG | LEDGER-025-T001, S-LEDGER-025-T002, S-LEDGER-025-T003, X-LEDGER-025-T011, X-LEDGER-025-T015 | build · Implementation · 025:T018, 025:T019 |
| `X-LEDGER-025-T020` | P1 · D2 | BACKLOG | LEDGER-025-T001, S-LEDGER-025-T002, S-LEDGER-025-T003, X-LEDGER-025-T011, X-LEDGER-025-T015 | gap-review · Implementation · 025:T020 |
| `X-LEDGER-025-T021` | P1 · D2 | BACKLOG | LEDGER-025-T001, S-LEDGER-025-T002, S-LEDGER-025-T003, X-LEDGER-025-T011, X-LEDGER-025-T015 | build · Implementation · 025:T021, 025:T022 |
| `X-LEDGER-025-T032` | P1 · D2 | BACKLOG | LEDGER-025-T031, X-LEDGER-025-T016, X-LEDGER-025-T018, X-LEDGER-025-T020, X-LEDGER-025-T021, X-LEDGER-025-T023, X-LEDGER-025-T027 | build · Implementation · 025:T032, 025:T033 |
| `X-LEDGER-025-T034` | P1 · D2 | BACKLOG | LEDGER-025-T031, X-LEDGER-025-T016, X-LEDGER-025-T018, X-LEDGER-025-T020, X-LEDGER-025-T021, X-LEDGER-025-T023, X-LEDGER-025-T027 | build · Implementation · 025:T034, 025:T035 |
| `X-LEDGER-025-T036` | P1 · D2 | BACKLOG | LEDGER-025-T031, X-LEDGER-025-T016, X-LEDGER-025-T018, X-LEDGER-025-T020, X-LEDGER-025-T021, X-LEDGER-025-T023, X-LEDGER-025-T027 | build · Implementation · 025:T036, 025:T037 |
| `X-LEDGER-025-T039` | P1 · D2 | BACKLOG | LEDGER-025-T031, X-LEDGER-025-T016, X-LEDGER-025-T018, X-LEDGER-025-T020, X-LEDGER-025-T021, X-LEDGER-025-T023, X-LEDGER-025-T027 | gap-review · Implementation · 025:T039 |
| `X-LEDGER-025-T038` | P1 · D2 | BACKLOG | LEDGER-025-T031, X-LEDGER-025-T016, X-LEDGER-025-T018, X-LEDGER-025-T020, X-LEDGER-025-T021, X-LEDGER-025-T023, X-LEDGER-025-T027, X-LEDGER-025-T032, X-LEDGER-025-T034, X-LEDGER-025-T036 | build · Implementation · 025:T038 |
| `X-LEDGER-025-T040` | P1 · D2 | BACKLOG | LEDGER-025-T031, X-LEDGER-025-T016, X-LEDGER-025-T018, X-LEDGER-025-T020, X-LEDGER-025-T021, X-LEDGER-025-T023, X-LEDGER-025-T027, X-LEDGER-025-T032, X-LEDGER-025-T034, X-LEDGER-025-T036 | build · Implementation · 025:T040, 025:T041 |
| `X-LEDGER-025-T049` | P1 · D2 | BACKLOG | X-LEDGER-025-T032, X-LEDGER-025-T034, X-LEDGER-025-T036, X-LEDGER-025-T038, X-LEDGER-025-T039, X-LEDGER-025-T040, X-LEDGER-025-T042, X-LEDGER-025-T046 | build · Implementation · 025:T049, 025:T050 |
| `X-LEDGER-025-T051` | P1 · D2 | BACKLOG | X-LEDGER-025-T032, X-LEDGER-025-T034, X-LEDGER-025-T036, X-LEDGER-025-T038, X-LEDGER-025-T039, X-LEDGER-025-T040, X-LEDGER-025-T042, X-LEDGER-025-T046 | build · Implementation · 025:T051, 025:T052 |
| `X-LEDGER-025-T053` | P1 · D2 | BACKLOG | X-LEDGER-025-T032, X-LEDGER-025-T034, X-LEDGER-025-T036, X-LEDGER-025-T038, X-LEDGER-025-T039, X-LEDGER-025-T040, X-LEDGER-025-T042, X-LEDGER-025-T046 | build · Implementation · 025:T053, 025:T054 |
| `X-LEDGER-025-T055` | P1 · D2 | BACKLOG | X-LEDGER-025-T032, X-LEDGER-025-T034, X-LEDGER-025-T036, X-LEDGER-025-T038, X-LEDGER-025-T039, X-LEDGER-025-T040, X-LEDGER-025-T042, X-LEDGER-025-T046 | build · Implementation · 025:T055, 025:T056 |
| `X-LEDGER-025-T057` | P1 · D2 | BACKLOG | X-LEDGER-025-T032, X-LEDGER-025-T034, X-LEDGER-025-T036, X-LEDGER-025-T038, X-LEDGER-025-T039, X-LEDGER-025-T040, X-LEDGER-025-T042, X-LEDGER-025-T046 | build · Implementation · 025:T057, 025:T058 |
| `X-LEDGER-025-T059` | P1 · D2 | BACKLOG | X-LEDGER-025-T032, X-LEDGER-025-T034, X-LEDGER-025-T036, X-LEDGER-025-T038, X-LEDGER-025-T039, X-LEDGER-025-T040, X-LEDGER-025-T042, X-LEDGER-025-T046 | build · Implementation · 025:T059, 025:T060 |
| `X-LEDGER-025-T067` | P1 · D2 | BACKLOG | X-LEDGER-025-T049, X-LEDGER-025-T051, X-LEDGER-025-T053, X-LEDGER-025-T055, X-LEDGER-025-T057, X-LEDGER-025-T059, X-LEDGER-025-T061, X-LEDGER-025-T065, X-LEDGER-025-T032, X-LEDGER-025-T034, X-LEDGER-025-T036 | build · Implementation · 025:T067, 025:T068 |
| `X-LEDGER-025-T069` | P1 · D2 | BACKLOG | X-LEDGER-025-T049, X-LEDGER-025-T051, X-LEDGER-025-T053, X-LEDGER-025-T055, X-LEDGER-025-T057, X-LEDGER-025-T059, X-LEDGER-025-T061, X-LEDGER-025-T065, X-LEDGER-025-T032, X-LEDGER-025-T034, X-LEDGER-025-T036 | build · Implementation · 025:T069, 025:T070 |
| `X-LEDGER-025-T071` | P1 · D2 | BACKLOG | X-LEDGER-025-T049, X-LEDGER-025-T051, X-LEDGER-025-T053, X-LEDGER-025-T055, X-LEDGER-025-T057, X-LEDGER-025-T059, X-LEDGER-025-T061, X-LEDGER-025-T065, X-LEDGER-025-T032, X-LEDGER-025-T034, X-LEDGER-025-T036 | build · Implementation · 025:T071, 025:T072 |
| `X-LEDGER-025-T073` | P1 · D2 | BACKLOG | X-LEDGER-025-T049, X-LEDGER-025-T051, X-LEDGER-025-T053, X-LEDGER-025-T055, X-LEDGER-025-T057, X-LEDGER-025-T059, X-LEDGER-025-T061, X-LEDGER-025-T065 | build · Implementation · 025:T073, 025:T074 |
| `X-LEDGER-025-T075` | P1 · D2 | BACKLOG | X-LEDGER-025-T049, X-LEDGER-025-T051, X-LEDGER-025-T053, X-LEDGER-025-T055, X-LEDGER-025-T057, X-LEDGER-025-T059, X-LEDGER-025-T061, X-LEDGER-025-T065 | build · Implementation · 025:T075, 025:T076 |
| `X-LEDGER-025-T077` | P1 · D2 | BACKLOG | X-LEDGER-025-T049, X-LEDGER-025-T051, X-LEDGER-025-T053, X-LEDGER-025-T055, X-LEDGER-025-T057, X-LEDGER-025-T059, X-LEDGER-025-T061, X-LEDGER-025-T065 | gap-review · Implementation · 025:T077 |
| `X-LEDGER-025-T082` | P1 · D2 | BACKLOG | LEDGER-025-T078, X-LEDGER-025-T067, X-LEDGER-025-T069, X-LEDGER-025-T071, X-LEDGER-025-T073, X-LEDGER-025-T075, X-LEDGER-025-T077 | gap-review · Implementation · 025:T082 |
| `X-LEDGER-025-T083` | P1 · D2 | BACKLOG | LEDGER-025-T078, X-LEDGER-025-T067, X-LEDGER-025-T069, X-LEDGER-025-T071, X-LEDGER-025-T073, X-LEDGER-025-T075, X-LEDGER-025-T077 | build · Implementation · 025:T083, 025:T084 |
| `X-LEDGER-025-T085` | P1 · D2 | BACKLOG | LEDGER-025-T078, X-LEDGER-025-T067, X-LEDGER-025-T069, X-LEDGER-025-T071, X-LEDGER-025-T073, X-LEDGER-025-T075, X-LEDGER-025-T077 | build · Implementation · 025:T085, 025:T086 |
| `X-LEDGER-025-T091` | P1 · T4 | HELD | X-LEDGER-025-T082 | hold · Phase 8 — Polish, integration and delivery · 025:T091 |
| `LEDGER-025-T087` | P1 · D2 | BACKLOG | LEDGER-025-T088, X-LEDGER-025-T005, X-LEDGER-025-T009, X-LEDGER-025-T082, X-LEDGER-025-T083, X-LEDGER-025-T085 | gap-review · Phase 8 — Polish, integration and delivery · 025:T087 |
| `X-LEDGER-025-T089` | P1 · T4 | HELD | X-LEDGER-025-T082, X-LEDGER-025-T083, X-LEDGER-025-T085, LEDGER-025-T087, LEDGER-025-T088 | hold · Phase 8 — Polish, integration and delivery · 025:T089 |
| `X-LEDGER-025-T093` | P1 · T4 | HELD | X-LEDGER-025-T082, X-LEDGER-025-T083, X-LEDGER-025-T085, LEDGER-025-T087, LEDGER-025-T088 | hold · Phase 8 — Polish, integration and delivery · 025:T093, 025:T094 |
| `S-LEDGER-025-T090` | P1 · D2 | HELD | X-LEDGER-025-T082, X-LEDGER-025-T083, X-LEDGER-025-T085, LEDGER-025-T087, LEDGER-025-T088 | hold · Phase 8 — Polish, integration and delivery · 025:T090 |
| `S-LEDGER-025-T092` | P1 · T4 | HELD | X-LEDGER-025-T082, X-LEDGER-025-T083, X-LEDGER-025-T085, LEDGER-025-T087, LEDGER-025-T088 | hold · Phase 8 — Polish, integration and delivery · 025:T092 |
| `X-LEDGER-025-T095` | P1 · PM | HELD | X-LEDGER-025-T089, S-LEDGER-025-T090, S-LEDGER-025-T092, X-LEDGER-025-T093, X-LEDGER-025-T091 | hold · Phase 8 — Polish, integration and delivery · 025:T095, 025:T096 |
| `LEDGER-025-T097` | P1 · PM | HELD | X-LEDGER-025-T095 | hold · Phase 8 — Polish, integration and delivery · 025:T097 |
| `LEDGER-DELIVER` | P1 · D2 | HELD | CHECK-ACCEPT, LEDGER-025-T001, S-LEDGER-025-T002, S-LEDGER-025-T003, LEDGER-025-T031, LEDGER-025-T078, LEDGER-025-T087, LEDGER-025-T088, LEDGER-025-T097, REQ-LEDGER-025-FR-003, REQ-LEDGER-025-FR-010, REQ-LEDGER-025-FR-016, REQ-LEDGER-025-FR-022, REQ-LEDGER-025-FR-028, REQ-LEDGER-025-FR-034, REQ-LEDGER-025-FR-040, REQ-LEDGER-025-FR-046, REQ-LEDGER-025-FR-052, REQ-LEDGER-025-FR-058, REQ-LEDGER-025-FR-064, REQ-LEDGER-025-FR-070, REQ-LEDGER-025-FR-076, REQ-LEDGER-025-FR-082, REQ-LEDGER-025-SC-006, REQ-LEDGER-025-SC-012, REQ-LEDGER-025-SC-018, STOCK-ACCEPT, X-LEDGER-025-T004, X-LEDGER-025-T005, X-LEDGER-025-T009, X-LEDGER-025-T011, X-LEDGER-025-T015, X-LEDGER-025-T016, X-LEDGER-025-T018, X-LEDGER-025-T020, X-LEDGER-025-T021, X-LEDGER-025-T023, X-LEDGER-025-T027, X-LEDGER-025-T032, X-LEDGER-025-T034, X-LEDGER-025-T036, X-LEDGER-025-T038, X-LEDGER-025-T039, X-LEDGER-025-T040, X-LEDGER-025-T042, X-LEDGER-025-T046, X-LEDGER-025-T049, X-LEDGER-025-T051, X-LEDGER-025-T053, X-LEDGER-025-T055, X-LEDGER-025-T057, X-LEDGER-025-T059, X-LEDGER-025-T061, X-LEDGER-025-T065, X-LEDGER-025-T067, X-LEDGER-025-T069, X-LEDGER-025-T071, X-LEDGER-025-T073, X-LEDGER-025-T075, X-LEDGER-025-T077, X-LEDGER-025-T082, X-LEDGER-025-T083, X-LEDGER-025-T085, X-LEDGER-025-T089, S-LEDGER-025-T090, X-LEDGER-025-T091, S-LEDGER-025-T092, X-LEDGER-025-T093, X-LEDGER-025-T095 | Build cutover, opening balances, revision locks, unified posting and reversal, then prove replay parity |
| `LEDGER-ACCEPT` | P1 · T4 | HELD | CHECK-ACCEPT, LEDGER-DELIVER, STOCK-ACCEPT | Build cutover, opening balances, revision locks, unified posting and reversal, then prove replay parity |
