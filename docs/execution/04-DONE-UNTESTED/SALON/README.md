# SALON · إدارة الصالون

[Start](../../START-HERE.md) · [Timeline](../../PROJECT-TIMELINE.html) · [Unit records](../../execution-index.json) · [Evidence rules](../../evidence/README.md)

[Module](../../../modules/salon/README.md) · [Rules](../../../engineering/BUSINESS-INVARIANTS.md) · [Delivery policy](../../../delivery-pipeline.md)

Candidate `6ab399e143d1f5a3d0221fd940b2cd7f77fa3851` · original 02 → Existing workflows · T2 · milestone A · acceptance pending. No admission.

## Boundary

Reconcile staff statements with booking, deposit, attendance and payroll evidence across a salon day.

Statement and staff approval surfaces

No direct product delta identified. Carry prior provisional classification, no new acceptance.

Historical evidence only · No scoped pass credited here.

Original source · [specs/003-salon-commission-statement/spec.md](../../../../specs/003-salon-commission-statement/spec.md) · [specs/003-salon-commission-statement/plan.md](../../../../specs/003-salon-commission-statement/plan.md) · [specs/003-salon-commission-statement/tasks.md](../../../../specs/003-salon-commission-statement/tasks.md)

Input packages · [COMM](../COMM/README.md)

Decision IDs · 032:D3, 029:Q7, 029:Salon Interruption, G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order · Issues — · Gates B7

## Work contract

Re-run long-history statements, manager usability and payroll reconciliation



Read before proposing writes · [drizzle/0160_salon_commission_statements.sql](../../../../drizzle/0160_salon_commission_statements.sql) · [src/app/api/salon-statements/(id)/approve/route.ts](../../../../src/app/api/salon-statements/%5Bid%5D/approve/route.ts) · [src/app/api/salon-statements/(id)/export/route.ts](../../../../src/app/api/salon-statements/%5Bid%5D/export/route.ts) · [src/app/api/salon-statements/(id)/pay/route.ts](../../../../src/app/api/salon-statements/%5Bid%5D/pay/route.ts) · [src/app/api/salon-statements/(id)/route.ts](../../../../src/app/api/salon-statements/%5Bid%5D/route.ts) · [src/app/api/salon-statements/payable/route.ts](../../../../src/app/api/salon-statements/payable/route.ts) · [src/app/api/salon-statements/route.ts](../../../../src/app/api/salon-statements/route.ts) · [src/app/api/salon-statements/staff/route.ts](../../../../src/app/api/salon-statements/staff/route.ts) · [src/app/c/(slug)/settings/salon-statements/(id)/page.tsx](../../../../src/app/c/%5Bslug%5D/settings/salon-statements/%5Bid%5D/page.tsx) · [src/app/c/(slug)/settings/salon-statements/page.tsx](../../../../src/app/c/%5Bslug%5D/settings/salon-statements/page.tsx) · [src/lib/accounting/commission-statement.ts](../../../../src/lib/accounting/commission-statement.ts) · [src/lib/validation/schemas/salon-statements.ts](../../../../src/lib/validation/schemas/salon-statements.ts)

UI · [src/app/c/(slug)/settings/salon-statements/page.tsx](../../../../src/app/c/%5Bslug%5D/settings/salon-statements/page.tsx) · [src/app/c/(slug)/settings/salon-statements/(id)/page.tsx](../../../../src/app/c/%5Bslug%5D/settings/salon-statements/%5Bid%5D/page.tsx)

API · [src/app/api/salon-statements/route.ts](../../../../src/app/api/salon-statements/route.ts) · [src/app/api/salon-statements/(id)/route.ts](../../../../src/app/api/salon-statements/%5Bid%5D/route.ts) · [src/app/api/salon-statements/staff/route.ts](../../../../src/app/api/salon-statements/staff/route.ts) · [src/app/api/salon-statements/payable/route.ts](../../../../src/app/api/salon-statements/payable/route.ts) · [src/app/api/salon-statements/(id)/pay/route.ts](../../../../src/app/api/salon-statements/%5Bid%5D/pay/route.ts) · [src/app/api/salon-statements/(id)/export/route.ts](../../../../src/app/api/salon-statements/%5Bid%5D/export/route.ts) · [src/app/api/salon-statements/(id)/approve/route.ts](../../../../src/app/api/salon-statements/%5Bid%5D/approve/route.ts)

Data · salon_commission_activations, salon_commission_entries, salon_commission_periods, salon_statement_lines · history 0160_salon_commission_statements. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.

Coordination · —. Proposed paths are review leads only. No write is permitted until a named task, exact file allowlist and lease are approved. Preserve caller compatibility, branch access and the original transaction lock order.

Candidate receipts · No direct candidate receipt linked.

## Independent testing

Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only. desktop and narrow viewport, Arabic RTL and English LTR, keyboard and touch. isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks.

Existing or adjacent suite leads · [src/app/api/salon-statements/__tests__/salon-only.test.ts](../../../../src/app/api/salon-statements/__tests__/salon-only.test.ts) · [src/app/c/(slug)/settings/salon-statements/__tests__/page.test.tsx](../../../../src/app/c/%5Bslug%5D/settings/salon-statements/__tests__/page.test.tsx) · [src/app/c/(slug)/settings/salon-statements/__tests__/salon-4-6-export.test.tsx](../../../../src/app/c/%5Bslug%5D/settings/salon-statements/__tests__/salon-4-6-export.test.tsx) · [src/app/c/(slug)/settings/salon-statements/__tests__/salon-4-6-prepare.test.tsx](../../../../src/app/c/%5Bslug%5D/settings/salon-statements/__tests__/salon-4-6-prepare.test.tsx) · [e2e/tests/salon-commission-statements.spec.ts](../../../../e2e/tests/salon-commission-statements.spec.ts)

Missing proof · Inspect linked assertions and supplement missing journey coverage before execution. Candidate execution results in evidence apply only to the named cases.

- [ ] Functional · Compare long-range staff statements with booking and payout records, then re-open as a restricted employee. Record latency and visibility separately.
- [ ] Integration · Re-run long-history statements, manager usability and payroll reconciliation Check inputs COMM against the same revision.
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

DoD · Re-run long-history statements, manager usability and payroll reconciliation All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.

## Acceptance references

Use the package exit above. PM must resolve missing source links before admission.

## Execution units

Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. 35 units across all phases.

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `X-SALON-003-T001` | P1 · PM | BACKLOG | — | investigate · Phase 1: Setup (Shared Infrastructure) · 003:T001, 003:T002 |
| `SALON-003-T003` | P2 · T2 | BACKLOG | — | verify · Phase 1: Setup (Shared Infrastructure) · 003:T003 |
| `X-SALON-003-T004` | P2 · T2 | BACKLOG | — | verify · Tests first · 003:T004, 003:T005, 003:T006 |
| `X-SALON-003-T007` | P2 · T2 | BACKLOG | — | verify · Implementation · 003:T007, 003:T008, 003:T009, 003:T010 |
| `X-SALON-003-T011` | P2 · T2 | BACKLOG | — | verify · Implementation · 003:T011, 003:T012 |
| `X-SALON-003-T013` | P2 · T2 | BACKLOG | — | verify · Tests first · 003:T013, 003:T014, 003:T015 |
| `X-SALON-003-T016` | P2 · T2 | BACKLOG | — | verify · Implementation · 003:T016, 003:T017, 003:T018, 003:T019 |
| `X-SALON-003-T020` | P1 · T2 | BACKLOG | — | investigate · Implementation · 003:T020 |
| `X-SALON-003-T021` | P2 · T2 | BACKLOG | — | verify · Tests first · 003:T021, 003:T022, 003:T023, 003:T024 |
| `X-SALON-003-T025` | P2 · T2 | BACKLOG | — | verify · Implementation · 003:T025, 003:T026, 003:T027 |
| `X-SALON-003-T028` | P2 · T2 | BACKLOG | — | verify · Tests first · 003:T028, 003:T029, 003:T030, 003:T031 |
| `X-SALON-003-T032` | P2 · T2 | BACKLOG | — | verify · Tests first · 003:T032 |
| `X-SALON-003-T033` | P2 · T2 | BACKLOG | — | verify · Implementation · 003:T033, 003:T034, 003:T035, 003:T036 |
| `X-SALON-003-T037` | P2 · T2 | BACKLOG | — | verify · Implementation · 003:T037, 003:T038 |
| `X-SALON-003-T039` | P2 · T2 | BACKLOG | — | verify · Tests first · 003:T039, 003:T040, 003:T041 |
| `X-SALON-003-T042` | P2 · T2 | BACKLOG | — | verify · Implementation · 003:T042, 003:T043, 003:T044 |
| `X-SALON-003-T045` | P2 · T2 | BACKLOG | — | verify · Tests first · 003:T045, 003:T046, 003:T047 |
| `X-SALON-003-T048` | P2 · T2 | BACKLOG | — | verify · Implementation · 003:T048, 003:T049 |
| `X-SALON-003-T050` | P2 · T2 | BACKLOG | — | verify · Phase 8: Polish and Cross-Cutting Concerns · 003:T050 |
| `X-SALON-003-T051` | P1 · T2 | BACKLOG | — | investigate · Phase 8: Polish and Cross-Cutting Concerns · 003:T051 |
| `X-SALON-003-T052` | P1 · PM | BACKLOG | — | investigate · Phase 8: Polish and Cross-Cutting Concerns · 003:T052, 003:T053 |
| `X-SALON-003-T054` | P1 · PM | BACKLOG | — | investigate · Phase 8: Polish and Cross-Cutting Concerns · 003:T054, 003:T055 |
| `X-SALON-003-T056` | P1 · PM | BACKLOG | — | investigate · Phase 8: Polish and Cross-Cutting Concerns · 003:T056, 003:T057 |
| `REQ-SALON-003-FR-001` | P1 · PM | BACKLOG | — | Resolve 003:FR-001, 003:FR-002, 003:FR-003, 003:FR-004, 003:FR-005, 003:FR-006 |
| `REQ-SALON-003-FR-007` | P1 · PM | BACKLOG | — | Resolve 003:FR-007, 003:FR-008, 003:FR-009, 003:FR-010, 003:FR-011, 003:FR-012 |
| `REQ-SALON-003-FR-013` | P1 · PM | BACKLOG | — | Resolve 003:FR-013, 003:FR-014, 003:FR-015, 003:FR-016, 003:FR-017, 003:FR-018 |
| `REQ-SALON-003-FR-019` | P1 · PM | BACKLOG | — | Resolve 003:FR-019, 003:FR-020, 003:FR-021, 003:FR-022, 003:FR-023, 003:FR-024 |
| `REQ-SALON-003-FR-025` | P1 · PM | BACKLOG | — | Resolve 003:FR-025, 003:FR-026, 003:FR-027, 003:FR-028, 003:FR-029, 003:FR-030 |
| `REQ-SALON-003-FR-031` | P1 · PM | BACKLOG | — | Resolve 003:FR-031, 003:FR-032, 003:FR-033, 003:FR-034, 003:FR-035, 003:FR-036 |
| `REQ-SALON-003-FR-037` | P1 · PM | BACKLOG | — | Resolve 003:FR-037, 003:FR-038, 003:FR-039, 003:FR-040, 003:FR-041, 003:FR-042 |
| `REQ-SALON-003-FR-043` | P1 · PM | BACKLOG | — | Resolve 003:FR-043, 003:FR-044, 003:FR-045, 003:FR-046, 003:FR-047, 003:SC-001 |
| `REQ-SALON-003-SC-002` | P1 · PM | BACKLOG | — | Resolve 003:SC-002, 003:SC-003, 003:SC-004, 003:SC-005, 003:SC-006, 003:SC-007 |
| `REQ-SALON-003-SC-008` | P1 · PM | BACKLOG | — | Resolve 003:SC-008, 003:SC-009, 003:SC-010, 003:SC-011, 003:SC-012 |
| `SALON-ACCEPT` | P2 · T2 | HELD | COMM-ACCEPT, REQ-SALON-003-FR-001, REQ-SALON-003-FR-007, REQ-SALON-003-FR-013, REQ-SALON-003-FR-019, REQ-SALON-003-FR-025, REQ-SALON-003-FR-031, REQ-SALON-003-FR-037, REQ-SALON-003-FR-043, REQ-SALON-003-SC-002, REQ-SALON-003-SC-008, SALON-003-T003, X-SALON-003-T001, X-SALON-003-T004, X-SALON-003-T007, X-SALON-003-T011, X-SALON-003-T013, X-SALON-003-T016, X-SALON-003-T020, X-SALON-003-T021, X-SALON-003-T025, X-SALON-003-T028, X-SALON-003-T032, X-SALON-003-T033, X-SALON-003-T037, X-SALON-003-T039, X-SALON-003-T042, X-SALON-003-T045, X-SALON-003-T048, X-SALON-003-T050, X-SALON-003-T051, X-SALON-003-T052, X-SALON-003-T054, X-SALON-003-T056 | Re-run long-history statements, manager usability and payroll reconciliation |
| `PM-B7` | P0 · PM | HELD | ATT-ACCEPT, BOOK-ACCEPT, COMM-ACCEPT, DEP-ACCEPT, HR-ACCEPT, LEAVE-ACCEPT, PAYROLL-ACCEPT, PM-TEST-002, SALON-ACCEPT, SALQA-ACCEPT | SALQA · Salon |
