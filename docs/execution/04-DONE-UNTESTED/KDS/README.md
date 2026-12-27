# KDS · شاشة المطبخ

[Start](../../START-HERE.md) · [Timeline](../../PROJECT-TIMELINE.html) · [Unit records](../../execution-index.json) · [Evidence rules](../../evidence/README.md)

[Module](../../../modules/kitchen/README.md) · [Rules](../../../engineering/BUSINESS-INVARIANTS.md) · [Delivery policy](../../../delivery-pipeline.md)

Candidate `9e8c0d11beda7e934698e81ca4ceac25f2a5efc3` · original 02 → Existing workflows · T2 · milestone A · acceptance pending. No admission.

## Boundary

Preserve preparation state, routing, claim ownership and corrections while station activation is held.

Single kitchen board and ticket claims

Station-scoped read and print behavior changed. See TEST-003 before accepting scoped ticket isolation.

Historical evidence only · No scoped pass credited here.

Original source · [specs/004-kitchen-ticket-printing/spec.md](../../../../specs/004-kitchen-ticket-printing/spec.md) · [specs/004-kitchen-ticket-printing/plan.md](../../../../specs/004-kitchen-ticket-printing/plan.md) · [specs/004-kitchen-ticket-printing/tasks.md](../../../../specs/004-kitchen-ticket-printing/tasks.md)

Input packages · [REST](../REST/README.md)

Decision IDs · G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, GUARD_034, Lock order, Pickup access · Issues UX-001 · Gates B8

## Work contract

Test repeat printing and interrupted dialog on hardware in both locales



Read before proposing writes · [src/app/api/kitchen-orders/(id)/print/route.ts](../../../../src/app/api/kitchen-orders/%5Bid%5D/print/route.ts) · [src/app/api/kitchen-orders/(id)/route.ts](../../../../src/app/api/kitchen-orders/%5Bid%5D/route.ts) · [drizzle/0166_restaurant_kitchen_integrity.sql](../../../../drizzle/0166_restaurant_kitchen_integrity.sql) · [drizzle/0168_branch_kitchen_output.sql](../../../../drizzle/0168_branch_kitchen_output.sql) · [drizzle/0191_kitchen_stations.sql](../../../../drizzle/0191_kitchen_stations.sql) · [src/app/api/kitchen-orders/(id)/items/(itemId)/route.ts](../../../../src/app/api/kitchen-orders/%5Bid%5D/items/%5BitemId%5D/route.ts) · [src/app/api/kitchen-orders/retractions/(id)/acknowledge/route.ts](../../../../src/app/api/kitchen-orders/retractions/%5Bid%5D/acknowledge/route.ts) · [src/app/api/kitchen-orders/retractions/route.ts](../../../../src/app/api/kitchen-orders/retractions/route.ts) · [src/app/api/kitchen-orders/route.ts](../../../../src/app/api/kitchen-orders/route.ts) · [src/app/api/kitchen-orders/stations/route.ts](../../../../src/app/api/kitchen-orders/stations/route.ts) · [src/app/c/(slug)/restaurant/kitchen/page.tsx](../../../../src/app/c/%5Bslug%5D/restaurant/kitchen/page.tsx) · [src/lib/pos/restaurant-kitchen.ts](../../../../src/lib/pos/restaurant-kitchen.ts)

UI · [src/app/c/(slug)/restaurant/kitchen/page.tsx](../../../../src/app/c/%5Bslug%5D/restaurant/kitchen/page.tsx)

API · [src/app/api/kitchen-orders/route.ts](../../../../src/app/api/kitchen-orders/route.ts) · [src/app/api/kitchen-orders/(id)/route.ts](../../../../src/app/api/kitchen-orders/%5Bid%5D/route.ts) · [src/app/api/kitchen-orders/stations/route.ts](../../../../src/app/api/kitchen-orders/stations/route.ts) · [src/app/api/kitchen-orders/(id)/print/route.ts](../../../../src/app/api/kitchen-orders/%5Bid%5D/print/route.ts) · [src/app/api/kitchen-orders/retractions/route.ts](../../../../src/app/api/kitchen-orders/retractions/route.ts) · [src/app/api/kitchen-orders/(id)/items/(itemId)/route.ts](../../../../src/app/api/kitchen-orders/%5Bid%5D/items/%5BitemId%5D/route.ts) · [src/app/api/kitchen-orders/retractions/(id)/acknowledge/route.ts](../../../../src/app/api/kitchen-orders/retractions/%5Bid%5D/acknowledge/route.ts)

Data · kitchen_order_items, kitchen_orders · history 0166_restaurant_kitchen_integrity, 0168_branch_kitchen_output, 0191_kitchen_stations. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.

Coordination · POS shell, Kitchen. Proposed paths are review leads only. No write is permitted until a named task, exact file allowlist and lease are approved. Preserve caller compatibility, branch access and the original transaction lock order.

Candidate receipts · src/lib/print/__tests__/kitchen-ticket.test.ts ('passed', {'passed': 14}) · src/components/restaurant/__tests__/KitchenPrintActions.test.tsx ('passed', {'passed': 17})

## Independent testing

Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only. desktop and narrow viewport, Arabic RTL and English LTR, keyboard and touch. isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks. paired device, disconnect/reconnect and physical evidence where applicable.

Existing or adjacent suite leads · [src/app/api/__tests__/kitchen-orders-permission.pglite.test.ts](../../../../src/app/api/__tests__/kitchen-orders-permission.pglite.test.ts) · [src/lib/print/__tests__/kitchen-ticket.test.ts](../../../../src/lib/print/__tests__/kitchen-ticket.test.ts) · [src/app/api/__tests__/kitchen-output-options.pglite.test.ts](../../../../src/app/api/__tests__/kitchen-output-options.pglite.test.ts) · [src/app/c/(slug)/settings/branches/__tests__/kitchen-output.test.tsx](../../../../src/app/c/%5Bslug%5D/settings/branches/__tests__/kitchen-output.test.tsx) · [e2e/tests/ui-workflows/12-browser-printing.spec.ts](../../../../e2e/tests/ui-workflows/12-browser-printing.spec.ts) · [e2e/tests/ui-workflows/13-print-layout.spec.ts](../../../../e2e/tests/ui-workflows/13-print-layout.spec.ts) · [scripts/__tests__/kitchen-seed-guard.test.ts](../../../../scripts/__tests__/kitchen-seed-guard.test.ts) · [src/app/api/__tests__/kitchen-modifier-price-privacy.pglite.test.ts](../../../../src/app/api/__tests__/kitchen-modifier-price-privacy.pglite.test.ts) · [src/app/api/__tests__/kitchen-settlement-utc.pglite.test.ts](../../../../src/app/api/__tests__/kitchen-settlement-utc.pglite.test.ts) · [src/app/api/__tests__/kitchen-station-assignments.pglite.test.ts](../../../../src/app/api/__tests__/kitchen-station-assignments.pglite.test.ts) · [src/app/api/__tests__/restaurant-order-delivery-permission.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-order-delivery-permission.pglite.test.ts) · [src/app/api/__tests__/restaurant-order-withdraw-last-sent-line.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-order-withdraw-last-sent-line.pglite.test.ts) · [src/app/api/__tests__/restaurant-picked-up.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-picked-up.pglite.test.ts) · [src/app/api/__tests__/restaurant-review.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-review.pglite.test.ts) · [src/app/c/(slug)/restaurant/kitchen/__tests__/kitchen-print.test.tsx](../../../../src/app/c/%5Bslug%5D/restaurant/kitchen/__tests__/kitchen-print.test.tsx) · [src/app/c/(slug)/restaurant/kitchen/__tests__/kitchen-sibling-keys.test.tsx](../../../../src/app/c/%5Bslug%5D/restaurant/kitchen/__tests__/kitchen-sibling-keys.test.tsx) · [src/app/c/(slug)/restaurant/kitchen/__tests__/output-mode.test.tsx](../../../../src/app/c/%5Bslug%5D/restaurant/kitchen/__tests__/output-mode.test.tsx) · [src/app/c/(slug)/restaurant/kitchen/__tests__/retractions.test.tsx](../../../../src/app/c/%5Bslug%5D/restaurant/kitchen/__tests__/retractions.test.tsx) · [src/app/c/(slug)/restaurant/kitchen/__tests__/stations.test.tsx](../../../../src/app/c/%5Bslug%5D/restaurant/kitchen/__tests__/stations.test.tsx) · [src/components/restaurant/__tests__/KitchenAutoPrintToggle.test.tsx](../../../../src/components/restaurant/__tests__/KitchenAutoPrintToggle.test.tsx) · [src/components/restaurant/__tests__/KitchenPrintActions.test.tsx](../../../../src/components/restaurant/__tests__/KitchenPrintActions.test.tsx) · [src/components/restaurant/__tests__/KitchenStationLifecycle.test.tsx](../../../../src/components/restaurant/__tests__/KitchenStationLifecycle.test.tsx) · [src/components/restaurant/__tests__/KitchenStationProgress.test.tsx](../../../../src/components/restaurant/__tests__/KitchenStationProgress.test.tsx) · [src/components/restaurant/__tests__/KitchenStationRetractions.test.tsx](../../../../src/components/restaurant/__tests__/KitchenStationRetractions.test.tsx) · [src/components/restaurant/__tests__/KitchenStationSettings.test.tsx](../../../../src/components/restaurant/__tests__/KitchenStationSettings.test.tsx) · [src/hooks/__tests__/useKitchenAutoPrint.test.tsx](../../../../src/hooks/__tests__/useKitchenAutoPrint.test.tsx) · [src/hooks/__tests__/useKitchenStationPermissions.test.tsx](../../../../src/hooks/__tests__/useKitchenStationPermissions.test.tsx) · [src/lib/pos/__tests__/delivery-discount-tax-minimum.pglite.test.ts](../../../../src/lib/pos/__tests__/delivery-discount-tax-minimum.pglite.test.ts) · [src/lib/pos/__tests__/restaurant-void-summary.pglite.test.ts](../../../../src/lib/pos/__tests__/restaurant-void-summary.pglite.test.ts) · [src/lib/print/__tests__/kitchen-documents.pglite.test.ts](../../../../src/lib/print/__tests__/kitchen-documents.pglite.test.ts) · [src/lib/print/__tests__/kitchen-station-guest-privacy.test.ts](../../../../src/lib/print/__tests__/kitchen-station-guest-privacy.test.ts) · [src/lib/print/__tests__/receipt-source.pglite.test.ts](../../../../src/lib/print/__tests__/receipt-source.pglite.test.ts)

Missing proof · Inspect linked assertions and supplement missing journey coverage before execution. Candidate execution results in evidence apply only to the named cases.

- [ ] Functional · Interrupt a print dialog after submission and reconnect. No automatic replay of uncertain output. Confirm explicit COPY on paper in both languages.
- [ ] Integration · Test repeat printing and interrupted dialog on hardware in both locales Check inputs REST against the same revision.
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

DoD · Test repeat printing and interrupted dialog on hardware in both locales All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.

## Acceptance references

Use the package exit above. PM must resolve missing source links before admission.

## Execution units

Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. 58 units across all phases.

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `X-KDS-004-T001` | P1 · PM | BACKLOG | — | investigate · Phase 1: Setup · 004:T001, 004:T002 |
| `X-KDS-004-T003` | P1 · PM | BACKLOG | — | investigate · Phase 1: Setup · 004:T003, 004:T004 |
| `KDS-004-T005` | P2 · T2 | BACKLOG | — | verify · Phase 1: Setup · 004:T005 |
| `X-KDS-004-T006` | P2 · T2 | BACKLOG | — | verify · Tests first · 004:T006, 004:T007, 004:T008 |
| `X-KDS-004-T009` | P1 · PM | BACKLOG | — | investigate · Tests first · 004:T009 |
| `X-KDS-004-T010` | P2 · T2 | BACKLOG | — | verify · Implementation · 004:T010, 004:T011, 004:T012, 004:T013 |
| `X-KDS-004-T014` | P1 · T2 | BACKLOG | — | investigate · Implementation · 004:T014 |
| `X-KDS-004-T015` | P2 · T2 | BACKLOG | — | verify · Tests first · 004:T015, 004:T016, 004:T018, 004:T019 |
| `X-KDS-004-T020` | P2 · T2 | BACKLOG | — | verify · Tests first · 004:T020 |
| `X-KDS-004-T021` | P1 · PM | BACKLOG | — | investigate · Tests first · 004:T021 |
| `X-KDS-004-T022` | P2 · T2 | BACKLOG | — | verify · Implementation · 004:T022, 004:T023, 004:T024, 004:T025 |
| `X-KDS-004-T026` | P2 · T2 | BACKLOG | — | verify · Implementation · 004:T026, 004:T027 |
| `X-KDS-004-T028` | P1 · T2 | BACKLOG | — | investigate · Implementation · 004:T028 |
| `X-KDS-004-T030` | P2 · T2 | BACKLOG | — | verify · Implementation · 004:T030, 004:T031 |
| `X-KDS-004-T032` | P1 · T2 | BACKLOG | — | investigate · Implementation · 004:T032 |
| `X-KDS-004-T033` | P2 · T2 | BACKLOG | — | verify · Tests first · 004:T033, 004:T034, 004:T035, 004:T036 |
| `X-KDS-004-T037` | P2 · T2 | BACKLOG | — | verify · Tests first · 004:T037, 004:T038 |
| `X-KDS-004-T039` | P1 · PM | BACKLOG | — | investigate · Tests first · 004:T039 |
| `X-KDS-004-T040` | P2 · T2 | BACKLOG | — | verify · Implementation · 004:T040, 004:T041, 004:T042, 004:T043 |
| `X-KDS-004-T044` | P2 · T2 | BACKLOG | — | verify · Implementation · 004:T044, 004:T045, 004:T046 |
| `X-KDS-004-T047` | P1 · T2 | BACKLOG | — | investigate · Implementation · 004:T047 |
| `X-KDS-004-T048` | P1 · T2 | BACKLOG | — | investigate · Implementation · 004:T048 |
| `X-KDS-004-T049` | P2 · T2 | BACKLOG | — | verify · Tests first · 004:T049, 004:T050, 004:T051, 004:T052 |
| `X-KDS-004-T053` | P2 · T2 | BACKLOG | — | verify · Tests first · 004:T053, 004:T054, 004:T055, 004:T056 |
| `X-KDS-004-T057` | P1 · PM | BACKLOG | — | investigate · Tests first · 004:T057 |
| `X-KDS-004-T058` | P2 · T2 | BACKLOG | — | verify · Implementation · 004:T058, 004:T059, 004:T060, 004:T061 |
| `X-KDS-004-T062` | P2 · T2 | BACKLOG | — | verify · Implementation · 004:T062, 004:T063, 004:T064, 004:T065 |
| `X-KDS-004-T066` | P2 · T2 | BACKLOG | — | verify · Implementation · 004:T066, 004:T067, 004:T068 |
| `X-KDS-004-T069` | P1 · T2 | BACKLOG | — | investigate · Implementation · 004:T069 |
| `KDS-004-T070` | P2 · T2 | HELD | — | hold · Implementation · 004:T070 |
| `X-KDS-004-T071` | P2 · T2 | BACKLOG | — | verify · Tests first · 004:T071, 004:T072, 004:T073, 004:T074 |
| `X-KDS-004-T075` | P2 · T2 | BACKLOG | — | verify · Tests first · 004:T075, 004:T076 |
| `X-KDS-004-T077` | P1 · PM | BACKLOG | — | investigate · Tests first · 004:T077 |
| `X-KDS-004-T078` | P2 · T2 | BACKLOG | — | verify · Implementation · 004:T078, 004:T079, 004:T080, 004:T081 |
| `X-KDS-004-T082` | P2 · T2 | BACKLOG | — | verify · Implementation · 004:T082, 004:T083, 004:T084, 004:T085 |
| `X-KDS-004-T086` | P2 · T2 | BACKLOG | — | verify · Implementation · 004:T086 |
| `X-KDS-004-T087` | P1 · T2 | BACKLOG | — | investigate · Implementation · 004:T087 |
| `X-KDS-004-T088` | P2 · T2 | BACKLOG | — | verify · Browser and responsive verification · 004:T088, 004:T089 |
| `X-KDS-004-T091` | P1 · T2 | BACKLOG | — | investigate · Browser and responsive verification · 004:T091, 004:T092 |
| `X-KDS-004-T093` | P1 · T2 | BACKLOG | — | investigate · Browser and responsive verification · 004:T093, 004:T094 |
| `X-KDS-004-T095` | P1 · T2 | BACKLOG | — | investigate · Browser and responsive verification · 004:T095 |
| `X-KDS-004-T096` | P1 · T2 | BACKLOG | — | investigate · Final gates and review · 004:T096 |
| `X-KDS-004-T097` | P2 · T2 | BACKLOG | — | verify · Final gates and review · 004:T097 |
| `X-KDS-004-T098` | P1 · PM | BACKLOG | — | investigate · Final gates and review · 004:T098 |
| `X-KDS-004-T099` | P1 · T2 | BACKLOG | — | investigate · Final gates and review · 004:T099, 004:T100 |
| `X-KDS-004-T101` | P1 · PM | BACKLOG | — | investigate · Final gates and review · 004:T101, 004:T102 |
| `X-KDS-004-T103` | P1 · T2 | BACKLOG | — | investigate · Final gates and review · 004:T103 |
| `X-KDS-004-T104` | P1 · PM | BACKLOG | — | investigate · Final gates and review · 004:T104 |
| `X-KDS-004-T105` | P1 · T2 | BACKLOG | — | investigate · Final gates and review · 004:T105 |
| `X-KDS-004-T106` | P1 · PM | BACKLOG | — | investigate · Final gates and review · 004:T106, 004:T107 |
| `REQ-KDS-004-FR-002` | P1 · PM | BACKLOG | — | Resolve 004:FR-002, 004:FR-003, 004:FR-004, 004:FR-005, 004:FR-006, 004:FR-007 |
| `REQ-KDS-004-FR-008` | P1 · PM | BACKLOG | — | Resolve 004:FR-008, 004:FR-009, 004:FR-010, 004:FR-011, 004:FR-012, 004:FR-013 |
| `REQ-KDS-004-FR-014` | P1 · PM | BACKLOG | — | Resolve 004:FR-014, 004:FR-016, 004:FR-017, 004:FR-018, 004:FR-019, 004:FR-020 |
| `REQ-KDS-004-FR-021` | P1 · PM | BACKLOG | — | Resolve 004:FR-021, 004:FR-022, 004:FR-023, 004:FR-024, 004:FR-025, 004:SC-002 |
| `REQ-KDS-004-SC-003` | P1 · PM | BACKLOG | — | Resolve 004:SC-003, 004:SC-004, 004:SC-005, 004:SC-006, 004:SC-007, 004:SC-008 |
| `REQ-KDS-004-SC-009` | P1 · PM | BACKLOG | — | Resolve 004:SC-009, 004:SC-010 |
| `PM-UX-001` | P2 · PM | BACKLOG | — | Design-history item: the cited 004-spec KDS image (T093, dense control stack above orders at 390px) corresponds to the specs/004-kitchen-ticket-printing and restaurant stations journey images that e |
| `KDS-ACCEPT` | P2 · T2 | HELD | KDS-004-T005, KDS-004-T070, REQ-KDS-004-FR-002, REQ-KDS-004-FR-008, REQ-KDS-004-FR-014, REQ-KDS-004-FR-021, REQ-KDS-004-SC-003, REQ-KDS-004-SC-009, REST-ACCEPT, X-KDS-004-T001, X-KDS-004-T003, X-KDS-004-T006, X-KDS-004-T009, X-KDS-004-T010, X-KDS-004-T014, X-KDS-004-T015, X-KDS-004-T020, X-KDS-004-T021, X-KDS-004-T022, X-KDS-004-T026, X-KDS-004-T028, X-KDS-004-T030, X-KDS-004-T032, X-KDS-004-T033, X-KDS-004-T037, X-KDS-004-T039, X-KDS-004-T040, X-KDS-004-T044, X-KDS-004-T047, X-KDS-004-T048, X-KDS-004-T049, X-KDS-004-T053, X-KDS-004-T057, X-KDS-004-T058, X-KDS-004-T062, X-KDS-004-T066, X-KDS-004-T069, X-KDS-004-T071, X-KDS-004-T075, X-KDS-004-T077, X-KDS-004-T078, X-KDS-004-T082, X-KDS-004-T086, X-KDS-004-T087, X-KDS-004-T088, X-KDS-004-T091, X-KDS-004-T093, X-KDS-004-T095, X-KDS-004-T096, X-KDS-004-T097, X-KDS-004-T098, X-KDS-004-T099, X-KDS-004-T101, X-KDS-004-T103, X-KDS-004-T104, X-KDS-004-T105, X-KDS-004-T106 | Test repeat printing and interrupted dialog on hardware in both locales |
