# UNIT · وحدات القياس

[Start](../../START-HERE.md) · [Timeline](../../PROJECT-TIMELINE.html) · [Unit records](../../execution-index.json) · [Evidence rules](../../evidence/README.md)

[Module](../../../modules/units/README.md) · [Rules](../../../engineering/BUSINESS-INVARIANTS.md) · [Delivery policy](../../../delivery-pipeline.md)

Candidate `6ab399e143d1f5a3d0221fd940b2cd7f77fa3851` · original 03 → Complete existing work · D1, T3 · milestone A · acceptance pending. No admission.

## Boundary

Maintain the captured factor through checkout, holds, cost, returns, reporting and offline replay.

Conversion, factors, mappings and legacy normalization

No direct product delta identified. Carry prior provisional classification, no new acceptance.

Historical evidence only · No scoped pass credited here.

Original source · [specs/018-units-of-measure/spec.md](../../../../specs/018-units-of-measure/spec.md) · [specs/018-units-of-measure/plan.md](../../../../specs/018-units-of-measure/plan.md) · [specs/018-units-of-measure/tasks.md](../../../../specs/018-units-of-measure/tasks.md)

Input packages · [CAT](../CAT/README.md) · [MONEY](../../04-DONE-UNTESTED/MONEY/README.md)

Decision IDs · 030:C12, G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, G3, Lock order, Physical demand · Issues — · Gates B4

## Work contract

Finish editor, scanner selection, accessible quantity controls and print/report projections

- محرر الصنف وقارئ الباركود والفاتورة. لا تغيّر المستندات القديمة
- عشر كميات 0.100 كجم تعطي 1.000 كجم و1.200 د.ك في عينة الخطة

Read before proposing writes · [drizzle/0183_units_of_measure.sql](../../../../drizzle/0183_units_of_measure.sql) · [drizzle/0184_uom_legacy_lines_unguarded.sql](../../../../drizzle/0184_uom_legacy_lines_unguarded.sql) · [src/app/api/units-of-measure/(id)/route.ts](../../../../src/app/api/units-of-measure/%5Bid%5D/route.ts) · [src/app/api/units-of-measure/route.ts](../../../../src/app/api/units-of-measure/route.ts) · [src/app/c/(slug)/items/page.tsx](../../../../src/app/c/%5Bslug%5D/items/page.tsx) · [src/components/uom/ReturnUnitSelector.tsx](../../../../src/components/uom/ReturnUnitSelector.tsx) · [src/lib/uom/catalogue.ts](../../../../src/lib/uom/catalogue.ts) · [src/lib/uom/quantity.ts](../../../../src/lib/uom/quantity.ts) · [src/lib/uom/resolve.ts](../../../../src/lib/uom/resolve.ts)

UI · [src/app/c/(slug)/items/page.tsx](../../../../src/app/c/%5Bslug%5D/items/page.tsx)

API · [src/app/api/units-of-measure/route.ts](../../../../src/app/api/units-of-measure/route.ts) · [src/app/api/units-of-measure/(id)/route.ts](../../../../src/app/api/units-of-measure/%5Bid%5D/route.ts)

Data · item_units, items, units_of_measure · history 0183_units_of_measure, 0184_uom_legacy_lines_unguarded. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.

Coordination · POS shell, Stock and holds, Presentation. Proposed paths are review leads only. No write is permitted until a named task, exact file allowlist and lease are approved. Preserve caller compatibility, branch access and the original transaction lock order.

### Implementation sequence

Connect remaining unit and conversion readers to the canonical factor and original-unit snapshot. Refuse unauthorized or stale factors. Reconcile on-hand base quantities, purchase and sale history. Recompute only where the source explicitly permits. Test fractional conversion and denomination limits.

Where the cited specification is silent, deny new offline writes and seek an explicit scope decision before extending any endpoint, privilege or schema. Contract references are proposals until authorized. No blanket permission to create endpoints.

- [ ] Confirm the original clause, owner choices and missing delta with PM. Confirm source scope.
- [ ] Independent author captures a failing boundary case from the scenario below.
- [ ] Pin permissions and request validation on server and client. Add required persistence only after PM sequencing. Use exact money and quantities, idempotent keys, rollback and safe errors.
- [ ] Connect the scoped UI and services, handling stale state, concurrent writers and offline retry or explicit refusal per contract. Finish editor, scanner selection, accessible quantity controls and print/report projections
- [ ] Submit exact revision, diff, migration and recovery implications, independent review, integration and rollback evidence.

Candidate receipts · No direct candidate receipt linked.

## Independent testing

Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only. desktop and narrow viewport, Arabic RTL and English LTR, keyboard and touch. isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks.

Existing or adjacent suite leads · [src/lib/db/__tests__/units-of-measure-rls.pglite.test.ts](../../../../src/lib/db/__tests__/units-of-measure-rls.pglite.test.ts) · [src/lib/db/__tests__/units-of-measure-migration.pglite.test.ts](../../../../src/lib/db/__tests__/units-of-measure-migration.pglite.test.ts) · [src/lib/db/__tests__/units-of-measure-constraints.pglite.test.ts](../../../../src/lib/db/__tests__/units-of-measure-constraints.pglite.test.ts) · [src/components/uom/__tests__/ReturnUnitSelector.test.tsx](../../../../src/components/uom/__tests__/ReturnUnitSelector.test.tsx) · [src/app/c/(slug)/barcode/label-templates/__tests__/page.test.tsx](../../../../src/app/c/%5Bslug%5D/barcode/label-templates/__tests__/page.test.tsx) · [src/app/c/(slug)/barcode/print/__tests__/page.test.tsx](../../../../src/app/c/%5Bslug%5D/barcode/print/__tests__/page.test.tsx) · [src/app/c/(slug)/barcode/settings/__tests__/page.test.tsx](../../../../src/app/c/%5Bslug%5D/barcode/settings/__tests__/page.test.tsx) · [src/components/labels/__tests__/LabelDesigner.test.tsx](../../../../src/components/labels/__tests__/LabelDesigner.test.tsx) · [src/components/uom/__tests__/DocumentReturnModal.test.tsx](../../../../src/components/uom/__tests__/DocumentReturnModal.test.tsx) · [src/lib/pos/__tests__/cart-quantity.test.ts](../../../../src/lib/pos/__tests__/cart-quantity.test.ts) · [src/lib/pos/__tests__/profile-rules-uom.test.ts](../../../../src/lib/pos/__tests__/profile-rules-uom.test.ts) · [src/lib/uom/__tests__/consumption.test.ts](../../../../src/lib/uom/__tests__/consumption.test.ts) · [src/lib/uom/__tests__/errors.test.ts](../../../../src/lib/uom/__tests__/errors.test.ts) · [src/lib/uom/__tests__/locks.test.ts](../../../../src/lib/uom/__tests__/locks.test.ts) · [src/lib/uom/__tests__/purchase-commit-broadcast.pglite.test.ts](../../../../src/lib/uom/__tests__/purchase-commit-broadcast.pglite.test.ts) · [src/lib/uom/__tests__/purchase-cost.test.ts](../../../../src/lib/uom/__tests__/purchase-cost.test.ts) · [src/lib/uom/__tests__/purchase-invoice.pglite.test.ts](../../../../src/lib/uom/__tests__/purchase-invoice.pglite.test.ts) · [src/lib/uom/__tests__/purchase-reversal.pglite.test.ts](../../../../src/lib/uom/__tests__/purchase-reversal.pglite.test.ts) · [src/lib/uom/__tests__/purchasing-predicates.pglite.test.ts](../../../../src/lib/uom/__tests__/purchasing-predicates.pglite.test.ts) · [src/lib/uom/__tests__/quantity.test.ts](../../../../src/lib/uom/__tests__/quantity.test.ts) · [src/lib/uom/__tests__/quotation.pglite.test.ts](../../../../src/lib/uom/__tests__/quotation.pglite.test.ts) · [src/lib/uom/__tests__/resolve.pglite.test.ts](../../../../src/lib/uom/__tests__/resolve.pglite.test.ts) · [src/lib/uom/__tests__/sale.test.ts](../../../../src/lib/uom/__tests__/sale.test.ts) · [src/lib/uom/__tests__/serials.test.ts](../../../../src/lib/uom/__tests__/serials.test.ts) · [src/lib/uom/__tests__/snapshot.test.ts](../../../../src/lib/uom/__tests__/snapshot.test.ts) · [src/lib/uom/__tests__/supplier-return.pglite.test.ts](../../../../src/lib/uom/__tests__/supplier-return.pglite.test.ts) · [src/lib/uom/__tests__/uom-schema.test.ts](../../../../src/lib/uom/__tests__/uom-schema.test.ts) · [src/lib/utils/__tests__/quantity-values.test.ts](../../../../src/lib/utils/__tests__/quantity-values.test.ts) · [src/lib/validation/schemas/__tests__/sale-quantity.test.ts](../../../../src/lib/validation/schemas/__tests__/sale-quantity.test.ts)

Missing proof · Inspect linked assertions and supplement missing journey coverage before execution. Candidate execution results in evidence apply only to the named cases.

- [ ] Functional · Enter ten 0.100 kg quantities on the documented fixture. Expect 1.000 kg and 1.200 KWD. Change a factor and prove historical evidence stays fixed.
- [ ] Integration · Finish editor, scanner selection, accessible quantity controls and print/report projections Check inputs CAT, MONEY against the same revision.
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

DoD · Finish editor, scanner selection, accessible quantity controls and print/report projections All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.

## Acceptance references

Use the package exit above. PM must resolve missing source links before admission.

## Execution units

Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. 56 units across all phases.

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `X-UNIT-018-T001` | P1 · T3 | BACKLOG | — | verify · Phase 1 — Setup · 018:T001, 018:T002 |
| `X-UNIT-018-T004` | P1 · T3 | BACKLOG | — | test-design · Phase 1 — Setup · 018:T004 |
| `X-UNIT-018-T005` | P1 · T3 | BACKLOG | — | test-design · Tests first · 018:T005, 018:T006, 018:T007, 018:T008 |
| `X-UNIT-018-T009` | P1 · T3 | BACKLOG | — | test-design · Tests first · 018:T009, 018:T010, 018:T011, 018:T012 |
| `X-UNIT-018-T013` | P1 · T3 | BACKLOG | — | test-design · Tests first · 018:T013, 018:T014, 018:T015 |
| `X-UNIT-018-T016` | P1 · T3 | BACKLOG | — | test-design · Tests first · 018:T016, 018:T017, 018:T018, 018:T019 |
| `X-UNIT-018-T130` | P1 · T3 | BACKLOG | — | test-design · Tests first · 018:T130 |
| `X-UNIT-018-T022` | P1 · T3 | BACKLOG | — | verify · Database implementation · 018:T022, 018:T023 |
| `X-UNIT-018-T025` | P1 · T3 | BACKLOG | — | verify · Shared conversion implementation · 018:T025, 018:T026, 018:T027, 018:T028 |
| `UNIT-018-T030` | P1 · T3 | BACKLOG | — | test-design · Tests first · 018:T030, 018:T031 |
| `X-UNIT-018-T032` | P1 · T3 | BACKLOG | — | verify · Implementation · 018:T032, 018:T033 |
| `UNIT-018-T034` | P1 · T3 | BACKLOG | — | test-design · Implementation · 018:T034 |
| `X-UNIT-018-T035` | P1 · T3 | BACKLOG | — | test-design · Tests first · 018:T035, 018:T036, 018:T037 |
| `X-UNIT-018-T038` | P1 · T3 | BACKLOG | — | test-design · Tests first · 018:T038, 018:T039 |
| `X-UNIT-018-T040` | P1 · T3 | BACKLOG | — | verify · Implementation · 018:T040, 018:T041, 018:T042, 018:T043 |
| `X-UNIT-018-T044` | P1 · T3 | BACKLOG | — | verify · Implementation · 018:T044, 018:T045 |
| `UNIT-018-T114` | P1 · T3 | BACKLOG | — | test-design · Tests first · 018:T114 |
| `X-UNIT-018-T115` | P1 · T3 | BACKLOG | — | verify · Implementation · 018:T115, 018:T116 |
| `X-UNIT-018-T117` | P1 · T3 | BACKLOG | — | test-design · Tests first · 018:T117, 018:T118, 018:T119 |
| `X-UNIT-018-T120` | P1 · T3 | BACKLOG | — | test-design · Tests first · 018:T120 |
| `X-UNIT-018-T121` | P1 · T3 | BACKLOG | — | verify · Implementation · 018:T121, 018:T122, 018:T123 |
| `X-UNIT-018-T131` | P1 · PM | BACKLOG | — | investigate · Shared controls · 018:T131 |
| `X-UNIT-018-T152` | P1 · D1 | HELD | — | hold · Phase 14 — Polish, integrated verification and delivery · 018:T152, 018:T153 |
| `X-UNIT-018-T154` | P1 · T3 | HELD | — | hold · Phase 14 — Polish, integrated verification and delivery · 018:T154, 018:T155 |
| `X-UNIT-018-T156` | P1 · T3 | HELD | — | hold · Phase 14 — Polish, integrated verification and delivery · 018:T156 |
| `X-UNIT-018-T158` | P1 · D1 | HELD | — | hold · Phase 14 — Polish, integrated verification and delivery · 018:T158, 018:T159 |
| `REQ-UNIT-018-FR-001` | P1 · PM | BACKLOG | — | Resolve 018:FR-001, 018:FR-002, 018:FR-004, 018:FR-005, 018:FR-006, 018:FR-007 |
| `REQ-UNIT-018-FR-008` | P1 · PM | BACKLOG | — | Resolve 018:FR-008, 018:FR-009, 018:FR-010, 018:FR-011, 018:FR-012, 018:FR-013 |
| `REQ-UNIT-018-FR-015` | P1 · PM | BACKLOG | — | Resolve 018:FR-015, 018:FR-016, 018:FR-017, 018:FR-018, 018:FR-019, 018:FR-020 |
| `REQ-UNIT-018-FR-021` | P1 · PM | BACKLOG | — | Resolve 018:FR-021, 018:FR-023, 018:FR-025, 018:FR-028, 018:FR-030, 018:FR-032 |
| `REQ-UNIT-018-FR-033` | P1 · PM | BACKLOG | — | Resolve 018:FR-033, 018:FR-036, 018:FR-039, 018:FR-046, 018:FR-048, 018:FR-054 |
| `REQ-UNIT-018-FR-058` | P1 · PM | BACKLOG | — | Resolve 018:FR-058, 018:FR-061, 018:FR-066, 018:FR-067, 018:FR-069, 018:FR-070 |
| `REQ-UNIT-018-FR-071` | P1 · PM | BACKLOG | — | Resolve 018:FR-071, 018:FR-072, 018:FR-073, 018:FR-074, 018:FR-075, 018:FR-077 |
| `REQ-UNIT-018-FR-078` | P1 · PM | BACKLOG | — | Resolve 018:FR-078, 018:FR-079, 018:FR-080, 018:FR-081, 018:FR-082, 018:FR-083 |
| `REQ-UNIT-018-FR-084` | P1 · PM | BACKLOG | — | Resolve 018:FR-084, 018:FR-085, 018:FR-086, 018:FR-087, 018:FR-088, 018:FR-089 |
| `REQ-UNIT-018-FR-090` | P1 · PM | BACKLOG | — | Resolve 018:FR-090, 018:FR-091, 018:FR-092, 018:FR-093, 018:FR-094, 018:FR-095 |
| `REQ-UNIT-018-FR-096` | P1 · PM | BACKLOG | — | Resolve 018:FR-096, 018:FR-097, 018:FR-098, 018:FR-099, 018:FR-100, 018:FR-101 |
| `REQ-UNIT-018-FR-102` | P1 · PM | BACKLOG | — | Resolve 018:FR-102, 018:FR-103, 018:FR-104, 018:FR-106, 018:FR-107, 018:FR-110 |
| `REQ-UNIT-018-FR-111` | P1 · PM | BACKLOG | — | Resolve 018:FR-111, 018:FR-112, 018:SC-002, 018:SC-008, 018:SC-009, 018:SC-011 |
| `REQ-UNIT-018-SC-012` | P1 · PM | BACKLOG | — | Resolve 018:SC-012, 018:SC-013, 018:SC-015, 018:SC-016, 018:SC-017, 018:SC-018 |
| `S-UNIT-018-T157` | P1 · D1 | HELD | — | hold · Phase 14 — Polish, integrated verification and delivery · 018:T157 |
| `X-UNIT-018-T003` | P1 · D1 | BACKLOG | X-UNIT-018-T004, X-UNIT-018-T005, X-UNIT-018-T009, X-UNIT-018-T013, X-UNIT-018-T016, X-UNIT-018-T130 | gap-review · Phase 1 — Setup · 018:T003 |
| `UNIT-018-T024` | P1 · D1 | BACKLOG | X-UNIT-018-T003, X-UNIT-018-T004, X-UNIT-018-T005, X-UNIT-018-T009, X-UNIT-018-T013, X-UNIT-018-T016, X-UNIT-018-T130 | gap-review · Database implementation · 018:T024 |
| `X-UNIT-018-T029` | P1 · D1 | BACKLOG | X-UNIT-018-T003, X-UNIT-018-T004, X-UNIT-018-T005, X-UNIT-018-T009, X-UNIT-018-T013, X-UNIT-018-T016, X-UNIT-018-T130 | build · Shared conversion implementation · 018:T029 |
| `UNIT-018-T046` | P1 · D1 | BACKLOG | UNIT-018-T024, X-UNIT-018-T029, X-UNIT-018-T035, X-UNIT-018-T038 | gap-review · Implementation · 018:T046 |
| `UNIT-018-T124` | P1 · D1 | BACKLOG | UNIT-018-T046, X-UNIT-018-T117, X-UNIT-018-T120 | gap-review · Implementation · 018:T124 |
| `X-UNIT-018-T132` | P1 · D1 | BACKLOG | UNIT-018-T124, X-UNIT-018-T004, X-UNIT-018-T005, X-UNIT-018-T009, X-UNIT-018-T013, X-UNIT-018-T016, X-UNIT-018-T130 | build · Shared controls · 018:T132, 018:T133 |
| `X-UNIT-018-T134` | P1 · D1 | BACKLOG | UNIT-018-T124, X-UNIT-018-T004, X-UNIT-018-T005, X-UNIT-018-T009, X-UNIT-018-T013, X-UNIT-018-T016, X-UNIT-018-T130 | build · US1 — Catalogue configuration · 018:T134 |
| `X-UNIT-018-T135` | P1 · D1 | BACKLOG | UNIT-018-T124, X-UNIT-018-T004, X-UNIT-018-T005, X-UNIT-018-T009, X-UNIT-018-T013, X-UNIT-018-T016, X-UNIT-018-T130 | build · US2 — Purchasing and receiving · 018:T135 |
| `X-UNIT-018-T137` | P1 · D1 | BACKLOG | UNIT-018-T124, X-UNIT-018-T004, X-UNIT-018-T005, X-UNIT-018-T009, X-UNIT-018-T013, X-UNIT-018-T016, X-UNIT-018-T130 | build · US5 — Deferred transactions · 018:T137 |
| `X-UNIT-018-T138` | P1 · D1 | BACKLOG | UNIT-018-T124, X-UNIT-018-T004, X-UNIT-018-T005, X-UNIT-018-T009, X-UNIT-018-T013, X-UNIT-018-T016, X-UNIT-018-T130 | build · US3 and US6 — Checkout and scanning · 018:T138, 018:T139 |
| `X-UNIT-018-T140` | P1 · D1 | BACKLOG | UNIT-018-T124, X-UNIT-018-T004, X-UNIT-018-T005, X-UNIT-018-T009, X-UNIT-018-T013, X-UNIT-018-T016, X-UNIT-018-T130 | build · US3 and US6 — Checkout and scanning · 018:T140 |
| `X-UNIT-018-T141` | P1 · D1 | BACKLOG | UNIT-018-T124, X-UNIT-018-T004, X-UNIT-018-T005, X-UNIT-018-T009, X-UNIT-018-T013, X-UNIT-018-T016, X-UNIT-018-T130 | build · US4 — Customer and supplier returns · 018:T141 |
| `X-UNIT-018-T151` | P1 · D1 | BACKLOG | X-UNIT-018-T004, X-UNIT-018-T005, X-UNIT-018-T009, X-UNIT-018-T013, X-UNIT-018-T016, X-UNIT-018-T130, X-UNIT-018-T132, X-UNIT-018-T134, X-UNIT-018-T135, X-UNIT-018-T137, X-UNIT-018-T138, X-UNIT-018-T140, X-UNIT-018-T141 | build · Phase 13 — Reporting, exports and historical printing · 018:T151 |
| `UNIT-DELIVER` | P1 · D1 | HELD | CAT-ACCEPT, MONEY-ACCEPT, REQ-UNIT-018-FR-001, REQ-UNIT-018-FR-008, REQ-UNIT-018-FR-015, REQ-UNIT-018-FR-021, REQ-UNIT-018-FR-033, REQ-UNIT-018-FR-058, REQ-UNIT-018-FR-071, REQ-UNIT-018-FR-078, REQ-UNIT-018-FR-084, REQ-UNIT-018-FR-090, REQ-UNIT-018-FR-096, REQ-UNIT-018-FR-102, REQ-UNIT-018-FR-111, REQ-UNIT-018-SC-012, UNIT-018-T024, UNIT-018-T030, UNIT-018-T034, UNIT-018-T046, UNIT-018-T114, UNIT-018-T124, X-UNIT-018-T001, X-UNIT-018-T003, X-UNIT-018-T004, X-UNIT-018-T005, X-UNIT-018-T009, X-UNIT-018-T013, X-UNIT-018-T016, X-UNIT-018-T022, X-UNIT-018-T025, X-UNIT-018-T029, X-UNIT-018-T032, X-UNIT-018-T035, X-UNIT-018-T038, X-UNIT-018-T040, X-UNIT-018-T044, X-UNIT-018-T115, X-UNIT-018-T117, X-UNIT-018-T120, X-UNIT-018-T121, X-UNIT-018-T130, X-UNIT-018-T131, X-UNIT-018-T132, X-UNIT-018-T134, X-UNIT-018-T135, X-UNIT-018-T137, X-UNIT-018-T138, X-UNIT-018-T140, X-UNIT-018-T141, X-UNIT-018-T151, X-UNIT-018-T152, X-UNIT-018-T154, X-UNIT-018-T156, S-UNIT-018-T157, X-UNIT-018-T158 | Finish editor, scanner selection, accessible quantity controls and print/report projections |
| `UNIT-ACCEPT` | P1 · T3 | HELD | CAT-ACCEPT, MONEY-ACCEPT, UNIT-DELIVER | Finish editor, scanner selection, accessible quantity controls and print/report projections |
