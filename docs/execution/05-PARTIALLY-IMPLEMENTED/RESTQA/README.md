# RESTQA · قبول المطعم

[Start](../../START-HERE.md) · [Timeline](../../PROJECT-TIMELINE.html) · [Unit records](../../execution-index.json) · [Evidence rules](../../evidence/README.md)

[Module](../../../modules/restaurant/README.md) · [Rules](../../../engineering/BUSINESS-INVARIANTS.md) · [Delivery policy](../../../delivery-pipeline.md)

Candidate `79e1156edabf22529011ac90d6edc89c2636fe99` · original 03 → Complete existing work · D1, T3 · milestone A · acceptance pending. Planning view.

## Boundary

Close a restaurant shift with all ordering channels and verify print and settlement evidence.

Supervision harness and prior journeys

034 T008 synthetic service charge identity coverage only. No live supervised run, OD-2, Ops approval or T034.

Historical evidence only · No scoped pass credited here.

Original source · [specs/034-restaurant-phase5-e2e-closure/spec.md](../../../../specs/034-restaurant-phase5-e2e-closure/spec.md) · [specs/034-restaurant-phase5-e2e-closure/plan.md](../../../../specs/034-restaurant-phase5-e2e-closure/plan.md) · [specs/034-restaurant-phase5-e2e-closure/tasks.md](../../../../specs/034-restaurant-phase5-e2e-closure/tasks.md)

Input packages · [PLAT](../PLAT/README.md) · [QR](../../06-NOT-STARTED/QR/README.md) · [STATION](../STATION/README.md) · [DISPLAY](../../04-DONE-UNTESTED/DISPLAY/README.md) · [HAND](../../03-DONE-TESTED/HAND/README.md) · [PRINT](../../04-DONE-UNTESTED/PRINT/README.md) · [DEL](../../04-DONE-UNTESTED/DEL/README.md)

Decision IDs · G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, GUARD_034, Lock order · Issues TEST-003 · Gates B8

## Work contract

Complete missing fixtures and integrated journeys after platform, menu and activation delivery

- في A الطلب والطاولة والشاشة وKDS المسموح. في B إدخال PLAT وQR دون تجاوز GUARD_034
- طابق طرق الدفع والتوجيه والعرض المحجوب والإقفال أثناء الخدمة

Read before proposing writes · [scripts/qa/restaurant-pg18-cli.ts](../../../../scripts/qa/restaurant-pg18-cli.ts) · [src/app/api/restaurant-orders/route.ts](../../../../src/app/api/restaurant-orders/route.ts) · [src/app/c/(slug)/pos/page.tsx](../../../../src/app/c/%5Bslug%5D/pos/page.tsx) · [src/lib/db/test-support/restaurant-pg18-supervised-runtime.ts](../../../../src/lib/db/test-support/restaurant-pg18-supervised-runtime.ts) · [src/lib/pos/offline/replay.ts](../../../../src/lib/pos/offline/replay.ts) · [src/lib/pos/open-table-bills.ts](../../../../src/lib/pos/open-table-bills.ts)

UI · [src/app/c/(slug)/pos/page.tsx](../../../../src/app/c/%5Bslug%5D/pos/page.tsx)

API · [src/app/api/restaurant-orders/route.ts](../../../../src/app/api/restaurant-orders/route.ts)

Data · kitchen_order_items, kitchen_orders, kitchen_station_assignments, kitchen_station_portions, kitchen_stations, restaurant_bill_part_lines, restaurant_bill_parts, restaurant_customer_collection_items, restaurant_customer_collections, restaurant_customer_display_policies, restaurant_customer_display_readiness, restaurant_customer_displays, restaurant_delivery_areas, restaurant_delivery_calendar_exceptions, restaurant_delivery_policies, restaurant_order_item_voids, restaurant_order_items, restaurant_orders, restaurant_tables · history —. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.

Coordination · —. Proposed paths are review leads only. Agree on task and exact write paths with the lead. Preserve caller compatibility, branch access and the original transaction lock order.

### Implementation sequence

Coordinate 021–024 writer handoffs. Validate service, table, split, payment, display, station and correction as one journey. Deny invalid actors, interrupt the kitchen path and reconcile parent bill, station and settlement once. Publish evidence gaps instead of inventing a second order service.

Where the cited specification is silent, deny new offline writes and seek an explicit scope decision before extending any endpoint, privilege or schema. Contract references are proposals until authorized. No blanket permission to create endpoints.

- [ ] Confirm the original clause, owner choices and missing delta with PM. Final run needs integrated channels and approved device availability.
- [ ] Independent author captures a failing boundary case from the scenario below.
- [ ] Pin permissions and request validation on server and client. Add required persistence only after PM sequencing. Use exact money and quantities, idempotent keys, rollback and safe errors.
- [ ] Connect the scoped UI and services, handling stale state, concurrent writers and offline retry or explicit refusal per contract. Complete missing fixtures and integrated journeys after platform, menu and activation delivery
- [ ] Submit exact revision, diff, migration and recovery implications, independent review, integration and rollback evidence.

Candidate receipts · src/lib/db/__tests__/restaurant-pg18-cli.test.ts ('passed', {'passed': 165}) · src/lib/db/__tests__/restaurant-pg18-allowlist.test.ts ('passed', {'passed': 57}) · src/lib/db/__tests__/restaurant-pg18-service-charge-wiring.test.ts ('passed', {'passed': 20})

## Independent testing

Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only. desktop and narrow viewport, Arabic RTL and English LTR, keyboard and touch. isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks. paired device, disconnect/reconnect and physical evidence where applicable.

Existing or adjacent suite leads · [src/lib/db/__tests__/restaurant-pg18-cli.test.ts](../../../../src/lib/db/__tests__/restaurant-pg18-cli.test.ts) · [src/lib/db/__tests__/restaurant-pg18-allowlist.test.ts](../../../../src/lib/db/__tests__/restaurant-pg18-allowlist.test.ts) · [src/app/api/__tests__/kitchen-stations-print.pglite.test.ts](../../../../src/app/api/__tests__/kitchen-stations-print.pglite.test.ts) · [src/app/api/__tests__/kitchen-stations-submission-recovery.pglite.test.ts](../../../../src/app/api/__tests__/kitchen-stations-submission-recovery.pglite.test.ts) · [src/lib/db/__tests__/restaurant-pg18-service-charge-wiring.test.ts](../../../../src/lib/db/__tests__/restaurant-pg18-service-charge-wiring.test.ts)

Missing proof · Inspect linked assertions and supplement missing journey coverage before execution. Candidate execution results in evidence apply only to the named cases.

- [ ] Functional · Approve a guest request and a manual platform order during an active service. Trace distinct tenders, kitchen dispatch, restricted display and close under the guard.
- [ ] Integration · Complete missing fixtures and integrated journeys after platform, menu and activation delivery Check inputs PLAT, QR, STATION, DISPLAY, HAND, PRINT, DEL against the same revision.
- [ ] Isolation · Repeat the primary request with a foreign tenant ID, wrong branch and revoked permission. Expect denial and no foreign changes.
- [ ] Failure · Reject an invalid boundary and simulate interruption. Re-read state and prove no partial write or private error disclosure.
- [ ] Regression · Repeat the original behavior with a clean session and the affected downstream consumer. Compare with approved reference evidence.
- [ ] Where applicable · issue duplicate requests and a linked reversal. Match minor units, physical stock and journals exactly once. Prove rollback under contention.
- [ ] AC-092/093 · capture ticket, batch and scoped portion timestamps, sibling isolation, withdrawal and original/reprint outcome. Compare the pinned red fixture at dc084d0f with the UTC-normalized oracle. Device proof remains separate.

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

DoD · Complete missing fixtures and integrated journeys after platform, menu and activation delivery All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.

## Acceptance references

Use the package exit above. PM must resolve missing source links before admission.

## Execution units

Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. 124 units across all phases.

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `RESTQA-034-T006` | P1 · T3 | BACKLOG | — | test-design · Phase 1 · Setup and pre-execution owner gates · 034:T006 |
| `X-RESTQA-034-T002` | P1 · PM | BACKLOG | — | investigate · Phase 1 · Setup and pre-execution owner gates · 034:T002, 034:T003 |
| `X-RESTQA-034-T005` | P1 · PM | BACKLOG | — | investigate · Phase 1 · Setup and pre-execution owner gates · 034:T005 |
| `X-RESTQA-034-T007` | P1 · T3 | BACKLOG | — | verify · Phase 1 · Setup and pre-execution owner gates · 034:T007 |
| `X-RESTQA-034-T009` | P1 · T3 | BACKLOG | — | test-design · Phase 2 · Foundational · US1 · Track 0 residuals · 034:T009 |
| `X-RESTQA-034-T011` | P1 · T3 | BACKLOG | — | test-design · Phase 2 · Foundational · US1 · Track 0 residuals · 034:T011 |
| `X-RESTQA-034-T016` | P1 · T3 | BACKLOG | — | test-design · Phase 2 · Foundational · US1 · Track 0 residuals · 034:T016 |
| `X-RESTQA-034-T018` | P1 · T3 | BACKLOG | — | test-design · Phase 2 · Foundational · US1 · Track 0 residuals · 034:T018 |
| `X-RESTQA-034-T012` | P1 · T3 | BACKLOG | — | verify · Phase 2 · Foundational · US1 · Track 0 residuals · 034:T012 |
| `X-RESTQA-034-T014` | P1 · T3 | BACKLOG | — | verify · Phase 2 · Foundational · US1 · Track 0 residuals · 034:T014 |
| `X-RESTQA-034-T015` | P0 · D1 | HELD | — | hold · Phase 2 · Foundational · US1 · Track 0 residuals · 034:T015 |
| `X-RESTQA-034-T017` | P0 · T3 | HELD | — | hold · Phase 2 · Foundational · US1 · Track 0 residuals · 034:T017 |
| `X-RESTQA-034-T020` | P1 · PM | BACKLOG | — | investigate · Phase 3 · US2 · 019 service charge recovery and closure · 034:T020 |
| `X-RESTQA-034-T021` | P1 · T3 | BACKLOG | — | test-design · Phase 3 · US2 · 019 service charge recovery and closure · 034:T021 |
| `X-RESTQA-034-T022` | P1 · T3 | BACKLOG | — | verify · Phase 3 · US2 · 019 service charge recovery and closure · 034:T022, 034:T023, 034:T024, 034:T025 |
| `X-RESTQA-034-T027` | P1 · T3 | BACKLOG | — | test-design · Phase 3 · US2 · 019 service charge recovery and closure · 034:T027 |
| `X-RESTQA-034-T029` | P1 · T3 | BACKLOG | — | test-design · Phase 3 · US2 · 019 service charge recovery and closure · 034:T029 |
| `X-RESTQA-034-T031` | P1 · PM | BACKLOG | — | investigate · Phase 3 · US2 · 019 service charge recovery and closure · 034:T031, 034:T032 |
| `X-RESTQA-034-T035` | P1 · T3 | BACKLOG | — | test-design · Phase 4 · US3 · 020 delivery zones and hours · 034:T035, 034:T036 |
| `X-RESTQA-034-T037` | P1 · T3 | BACKLOG | — | test-design · Phase 4 · US3 · 020 delivery zones and hours · 034:T037 |
| `X-RESTQA-034-T038` | P1 · T3 | BACKLOG | — | verify · Phase 4 · US3 · 020 delivery zones and hours · 034:T038 |
| `X-RESTQA-034-T039` | P1 · T3 | BACKLOG | — | test-design · Phase 4 · US3 · 020 delivery zones and hours · 034:T039 |
| `X-RESTQA-034-T040` | P1 · T3 | BACKLOG | — | verify · Phase 4 · US3 · 020 delivery zones and hours · 034:T040, 034:T041, 034:T042, 034:T043 |
| `X-RESTQA-034-T046` | P1 · T3 | BACKLOG | — | test-design · Phase 4 · US3 · 020 delivery zones and hours · 034:T046 |
| `X-RESTQA-034-T049` | P1 · T3 | BACKLOG | — | test-design · Phase 4 · US3 · 020 delivery zones and hours · 034:T049 |
| `X-RESTQA-034-T045` | P1 · T3 | BACKLOG | — | verify · Phase 4 · US3 · 020 delivery zones and hours · 034:T045 |
| `X-RESTQA-034-T052` | P1 · T3 | BACKLOG | — | test-design · Phase 5 · US4 · 021 customer display · 034:T052 |
| `X-RESTQA-034-T053` | P1 · T3 | BACKLOG | — | test-design · Phase 5 · US4 · 021 customer display · 034:T053 |
| `X-RESTQA-034-T056` | P1 · T3 | BACKLOG | — | test-design · Phase 5 · US4 · 021 customer display · 034:T056 |
| `X-RESTQA-034-T065` | P1 · T3 | BACKLOG | — | test-design · Phase 5 · US4 · 021 customer display · 034:T065 |
| `X-RESTQA-034-T054` | P1 · T3 | BACKLOG | — | verify · Phase 5 · US4 · 021 customer display · 034:T054, 034:T055 |
| `X-RESTQA-034-T057` | P1 · T3 | BACKLOG | — | verify · Phase 5 · US4 · 021 customer display · 034:T057, 034:T058, 034:T059, 034:T060 |
| `X-RESTQA-034-T061` | P1 · T3 | BACKLOG | — | verify · Phase 5 · US4 · 021 customer display · 034:T061, 034:T062, 034:T063, 034:T064 |
| `X-RESTQA-034-T067` | P1 · PM | BACKLOG | — | investigate · Phase 5 · US4 · 021 customer display · 034:T067 |
| `X-RESTQA-034-T069` | P1 · T3 | BACKLOG | — | verify · Phase 6 · US5 · 022 kitchen stations · 034:T069 |
| `X-RESTQA-034-T072` | P1 · T3 | BACKLOG | — | test-design · Phase 6 · US5 · 022 kitchen stations · 034:T072 |
| `X-RESTQA-034-T073` | P1 · T3 | BACKLOG | — | test-design · Phase 6 · US5 · 022 kitchen stations · 034:T073 |
| `X-RESTQA-034-T074` | P1 · T3 | BACKLOG | — | test-design · Phase 6 · US5 · 022 kitchen stations · 034:T074, 034:T075 |
| `X-RESTQA-034-T079` | P1 · T3 | BACKLOG | — | test-design · Phase 6 · US5 · 022 kitchen stations · 034:T079 |
| `X-RESTQA-034-T076` | P1 · T3 | BACKLOG | — | verify · Phase 6 · US5 · 022 kitchen stations · 034:T076, 034:T077, 034:T078 |
| `X-RESTQA-034-T080` | P1 · T3 | BACKLOG | — | verify · Phase 6 · US5 · 022 kitchen stations · 034:T080, 034:T081, 034:T082, 034:T083 |
| `X-RESTQA-034-T085` | P1 · T3 | BACKLOG | — | verify · Phase 6 · US5 · 022 kitchen stations · 034:T085, 034:T086, 034:T087 |
| `S-RESTQA-034-T070` | P1 · T3 | BACKLOG | — | verify · Phase 6 · US5 · 022 kitchen stations · 034:T070 |
| `X-RESTQA-034-T092` | P1 · PM | BACKLOG | — | investigate · Phase 7 · US6 · 023 delivery platforms P1 · 034:T092 |
| `X-RESTQA-034-T093` | P1 · T3 | BACKLOG | — | test-design · Phase 7 · US6 · 023 delivery platforms P1 · 034:T093, 034:T094, 034:T095, 034:T096 |
| `X-RESTQA-034-T097` | P1 · T3 | BACKLOG | — | test-design · Phase 7 · US6 · 023 delivery platforms P1 · 034:T097 |
| `X-RESTQA-034-T117` | P1 · PM | BACKLOG | — | investigate · Phase 8 · US7 · 024 QR menu and table ordering · 034:T117 |
| `X-RESTQA-034-T118` | P1 · T3 | BACKLOG | — | test-design · Phase 8 · US7 · 024 QR menu and table ordering · 034:T118, 034:T119, 034:T120, 034:T121 |
| `X-RESTQA-034-T149` | P0 · D1 | HELD | — | hold · Phase 9 · US8 · Integrated E2E journey and documentation closure · 034:T149, 034:T150 |
| `X-RESTQA-034-T151` | P0 · D1 | HELD | — | hold · Phase 9 · US8 · Integrated E2E journey and documentation closure · 034:T151, 034:T152 |
| `X-RESTQA-034-T153` | P0 · T3 | HELD | — | hold · Phase 9 · US8 · Integrated E2E journey and documentation closure · 034:T153 |
| `X-RESTQA-034-T155` | P0 · D1 | HELD | — | hold · Phase 9 · US8 · Integrated E2E journey and documentation closure · 034:T155 |
| `X-RESTQA-034-T156` | P1 · T3 | BACKLOG | — | test-design · Phase 9 · US8 · Integrated E2E journey and documentation closure · 034:T156 |
| `X-RESTQA-034-T159` | P1 · T3 | BACKLOG | — | test-design · Phase 9 · US8 · Integrated E2E journey and documentation closure · 034:T159 |
| `X-RESTQA-034-T164` | P0 · D1 | HELD | — | hold · Phase 9 · US8 · Integrated E2E journey and documentation closure · 034:T164 |
| `REQ-RESTQA-034-FR-002` | P1 · PM | BACKLOG | — | Resolve 034:FR-002, 034:FR-004, 034:FR-005, 034:FR-006, 034:FR-007, 034:FR-008 |
| `REQ-RESTQA-034-FR-009` | P1 · PM | BACKLOG | — | Resolve 034:FR-009, 034:FR-010, 034:FR-011, 034:FR-012, 034:FR-013, 034:FR-014 |
| `REQ-RESTQA-034-FR-018` | P1 · PM | BACKLOG | — | Resolve 034:FR-018, 034:FR-019, 034:FR-020, 034:FR-022, 034:FR-029, 034:FR-031 |
| `REQ-RESTQA-034-FR-032` | P1 · PM | BACKLOG | — | Resolve 034:FR-032, 034:FR-034, 034:FR-036, 034:FR-037, 034:FR-038, 034:FR-039 |
| `REQ-RESTQA-034-SC-001` | P1 · PM | BACKLOG | — | Resolve 034:SC-001, 034:SC-002, 034:SC-003, 034:SC-004, 034:SC-005, 034:SC-006 |
| `REQ-RESTQA-034-SC-007` | P1 · PM | BACKLOG | — | Resolve 034:SC-007, 034:SC-008, 034:SC-009, 034:SC-010, 034:SC-011, 034:SC-012 |
| `REQ-RESTQA-034-SC-013` | P1 · PM | BACKLOG | — | Resolve 034:SC-013, 034:SC-014, 034:SC-015, 034:SC-016, 034:SC-017, 034:SC-018 |
| `S-RESTQA-034-T091` | P0 · D1 | HELD | — | hold · Phase 6 · US5 · 022 kitchen stations · 034:T091 |
| `S-RESTQA-034-T154` | P0 · D1 | HELD | — | hold · Phase 9 · US8 · Integrated E2E journey and documentation closure · 034:T154 |
| `PM-TEST-003` | P0 · PM | BACKLOG | — | UTC wall time now explicitly projected by the raw test fixture. No production timestamp change. Physical kitchen acceptance remains open. |
| `X-RESTQA-034-T001` | P1 · D1 | BACKLOG | RESTQA-034-T006 | gap-review · Phase 1 · Setup and pre-execution owner gates · 034:T001 |
| `X-RESTQA-034-T004` | P1 · D1 | BACKLOG | RESTQA-034-T006 | gap-review · Phase 1 · Setup and pre-execution owner gates · 034:T004 |
| `X-RESTQA-034-T008` | P1 · D1 | BACKLOG | RESTQA-034-T006 | gap-review · Phase 1 · Setup and pre-execution owner gates · 034:T008 |
| `RESTQA-034-T090` | P0 · D1 | HELD | S-RESTQA-034-T070, X-STATION-022-T040, X-STATION-022-T075, X-STATION-022-T079, X-STATION-022-T081, X-STATION-022-T084 | hold · Phase 6 · US5 · 022 kitchen stations · 034:T090 |
| `X-RESTQA-034-T122` | P1 · T3 | BACKLOG | X-RESTQA-034-T118 | test-design · Phase 8 · US7 · 024 QR menu and table ordering · 034:T122, 034:T123 |
| `X-RESTQA-034-T010` | P1 · D1 | BACKLOG | X-RESTQA-034-T001, X-RESTQA-034-T004, X-RESTQA-034-T008, X-RESTQA-034-T009, X-RESTQA-034-T011, X-RESTQA-034-T016, X-RESTQA-034-T018 | gap-review · Phase 2 · Foundational · US1 · Track 0 residuals · 034:T010 |
| `X-RESTQA-034-T013` | P1 · D1 | BACKLOG | X-RESTQA-034-T001, X-RESTQA-034-T004, X-RESTQA-034-T008, X-RESTQA-034-T009, X-RESTQA-034-T011, X-RESTQA-034-T016, X-RESTQA-034-T018 | gap-review · Phase 2 · Foundational · US1 · Track 0 residuals · 034:T013 |
| `X-RESTQA-034-T019` | P1 · D1 | BACKLOG | X-RESTQA-034-T001, X-RESTQA-034-T004, X-RESTQA-034-T008, X-RESTQA-034-T009, X-RESTQA-034-T011, X-RESTQA-034-T016, X-RESTQA-034-T018 | gap-review · Phase 2 · Foundational · US1 · Track 0 residuals · 034:T019 |
| `X-RESTQA-034-T026` | P1 · D1 | BACKLOG | X-RESTQA-034-T010, X-RESTQA-034-T013, X-RESTQA-034-T019, X-RESTQA-034-T021, X-RESTQA-034-T027, X-RESTQA-034-T029 | gap-review · Phase 3 · US2 · 019 service charge recovery and closure · 034:T026 |
| `X-RESTQA-034-T028` | P1 · D1 | BACKLOG | X-RESTQA-034-T010, X-RESTQA-034-T013, X-RESTQA-034-T019, X-RESTQA-034-T021, X-RESTQA-034-T027, X-RESTQA-034-T029 | gap-review · Phase 3 · US2 · 019 service charge recovery and closure · 034:T028 |
| `X-RESTQA-034-T030` | P1 · D1 | BACKLOG | X-RESTQA-034-T010, X-RESTQA-034-T013, X-RESTQA-034-T019, X-RESTQA-034-T021, X-RESTQA-034-T027, X-RESTQA-034-T029 | gap-review · Phase 3 · US2 · 019 service charge recovery and closure · 034:T030 |
| `X-RESTQA-034-T033` | P1 · D1 | BACKLOG | X-RESTQA-034-T010, X-RESTQA-034-T013, X-RESTQA-034-T019, X-RESTQA-034-T021, X-RESTQA-034-T027, X-RESTQA-034-T029 | gap-review · Phase 3 · US2 · 019 service charge recovery and closure · 034:T033, 034:T034 |
| `X-RESTQA-034-T044` | P1 · D1 | BACKLOG | X-RESTQA-034-T026, X-RESTQA-034-T028, X-RESTQA-034-T030, X-RESTQA-034-T033, X-RESTQA-034-T035, X-RESTQA-034-T037, X-RESTQA-034-T039, X-RESTQA-034-T046, X-RESTQA-034-T049 | gap-review · Phase 4 · US3 · 020 delivery zones and hours · 034:T044 |
| `X-RESTQA-034-T047` | P1 · D1 | BACKLOG | X-RESTQA-034-T026, X-RESTQA-034-T028, X-RESTQA-034-T030, X-RESTQA-034-T033, X-RESTQA-034-T035, X-RESTQA-034-T037, X-RESTQA-034-T039, X-RESTQA-034-T046, X-RESTQA-034-T049 | gap-review · Phase 4 · US3 · 020 delivery zones and hours · 034:T047, 034:T048 |
| `X-RESTQA-034-T050` | P1 · D1 | BACKLOG | X-RESTQA-034-T026, X-RESTQA-034-T028, X-RESTQA-034-T030, X-RESTQA-034-T033, X-RESTQA-034-T035, X-RESTQA-034-T037, X-RESTQA-034-T039, X-RESTQA-034-T046, X-RESTQA-034-T049 | gap-review · Phase 4 · US3 · 020 delivery zones and hours · 034:T050 |
| `X-RESTQA-034-T051` | P1 · D1 | BACKLOG | X-RESTQA-034-T044, X-RESTQA-034-T047, X-RESTQA-034-T050, X-RESTQA-034-T052, X-RESTQA-034-T053, X-RESTQA-034-T056, X-RESTQA-034-T065 | gap-review · Phase 5 · US4 · 021 customer display · 034:T051 |
| `X-RESTQA-034-T066` | P1 · D1 | BACKLOG | X-RESTQA-034-T044, X-RESTQA-034-T047, X-RESTQA-034-T050, X-RESTQA-034-T052, X-RESTQA-034-T053, X-RESTQA-034-T056, X-RESTQA-034-T065 | build · Phase 5 · US4 · 021 customer display · 034:T066 |
| `X-RESTQA-034-T068` | P1 · D1 | BACKLOG | X-RESTQA-034-T044, X-RESTQA-034-T047, X-RESTQA-034-T050, X-RESTQA-034-T052, X-RESTQA-034-T053, X-RESTQA-034-T056, X-RESTQA-034-T065 | gap-review · Phase 5 · US4 · 021 customer display · 034:T068 |
| `X-RESTQA-034-T071` | P1 · D1 | BACKLOG | X-RESTQA-034-T051, X-RESTQA-034-T066, X-RESTQA-034-T068, X-RESTQA-034-T072, X-RESTQA-034-T073, X-RESTQA-034-T074, X-RESTQA-034-T079 | gap-review · Phase 6 · US5 · 022 kitchen stations · 034:T071 |
| `X-RESTQA-034-T084` | P1 · D1 | BACKLOG | X-RESTQA-034-T051, X-RESTQA-034-T066, X-RESTQA-034-T068, X-RESTQA-034-T072, X-RESTQA-034-T073, X-RESTQA-034-T074, X-RESTQA-034-T079 | gap-review · Phase 6 · US5 · 022 kitchen stations · 034:T084 |
| `X-RESTQA-034-T088` | P1 · D1 | BACKLOG | X-RESTQA-034-T051, X-RESTQA-034-T066, X-RESTQA-034-T068, X-RESTQA-034-T072, X-RESTQA-034-T073, X-RESTQA-034-T074, X-RESTQA-034-T079 | build · Phase 6 · US5 · 022 kitchen stations · 034:T088 |
| `X-RESTQA-034-T089` | P1 · D1 | BACKLOG | X-RESTQA-034-T051, X-RESTQA-034-T066, X-RESTQA-034-T068, X-RESTQA-034-T072, X-RESTQA-034-T073, X-RESTQA-034-T074, X-RESTQA-034-T079 | gap-review · Phase 6 · US5 · 022 kitchen stations · 034:T089 |
| `X-RESTQA-034-T098` | P1 · T3 | HELD | X-RESTQA-034-T071, X-RESTQA-034-T084, X-RESTQA-034-T088, X-RESTQA-034-T089, X-RESTQA-034-T093, X-RESTQA-034-T097, PLAT-DELIVER, X-RESTQA-034-T092 | Reconcile PLAT delivery · 034:T098 |
| `X-RESTQA-034-T099` | P1 · T3 | HELD | X-RESTQA-034-T071, X-RESTQA-034-T084, X-RESTQA-034-T088, X-RESTQA-034-T089, X-RESTQA-034-T093, X-RESTQA-034-T097, PLAT-DELIVER, X-RESTQA-034-T092 | Reconcile PLAT delivery · 034:T099, 034:T100 |
| `X-RESTQA-034-T101` | P1 · T3 | HELD | X-RESTQA-034-T071, X-RESTQA-034-T084, X-RESTQA-034-T088, X-RESTQA-034-T089, X-RESTQA-034-T093, X-RESTQA-034-T097, PLAT-DELIVER, X-RESTQA-034-T092 | Reconcile PLAT delivery · 034:T101 |
| `X-RESTQA-034-T102` | P1 · T3 | HELD | X-RESTQA-034-T071, X-RESTQA-034-T084, X-RESTQA-034-T088, X-RESTQA-034-T089, X-RESTQA-034-T093, X-RESTQA-034-T097, PLAT-DELIVER, X-RESTQA-034-T092 | Reconcile PLAT delivery · 034:T102 |
| `X-RESTQA-034-T103` | P1 · T3 | HELD | X-RESTQA-034-T071, X-RESTQA-034-T084, X-RESTQA-034-T088, X-RESTQA-034-T089, X-RESTQA-034-T093, X-RESTQA-034-T097, PLAT-DELIVER, X-RESTQA-034-T092 | Reconcile PLAT delivery · 034:T103 |
| `X-RESTQA-034-T104` | P1 · T3 | HELD | X-RESTQA-034-T071, X-RESTQA-034-T084, X-RESTQA-034-T088, X-RESTQA-034-T089, X-RESTQA-034-T093, X-RESTQA-034-T097, PLAT-DELIVER, X-RESTQA-034-T092 | Reconcile PLAT delivery · 034:T104, 034:T105 |
| `X-RESTQA-034-T106` | P1 · T3 | HELD | X-RESTQA-034-T071, X-RESTQA-034-T084, X-RESTQA-034-T088, X-RESTQA-034-T089, X-RESTQA-034-T093, X-RESTQA-034-T097, PLAT-DELIVER, X-RESTQA-034-T092 | Reconcile PLAT delivery · 034:T106, 034:T107 |
| `X-RESTQA-034-T108` | P1 · T3 | HELD | X-RESTQA-034-T071, X-RESTQA-034-T084, X-RESTQA-034-T088, X-RESTQA-034-T089, X-RESTQA-034-T093, X-RESTQA-034-T097, PLAT-DELIVER, X-RESTQA-034-T092 | Reconcile PLAT delivery · 034:T108 |
| `X-RESTQA-034-T109` | P1 · T3 | HELD | X-RESTQA-034-T071, X-RESTQA-034-T084, X-RESTQA-034-T088, X-RESTQA-034-T089, X-RESTQA-034-T093, X-RESTQA-034-T097, PLAT-DELIVER, X-RESTQA-034-T092 | Reconcile PLAT delivery · 034:T109 |
| `X-RESTQA-034-T110` | P1 · T3 | HELD | X-RESTQA-034-T071, X-RESTQA-034-T084, X-RESTQA-034-T088, X-RESTQA-034-T089, X-RESTQA-034-T093, X-RESTQA-034-T097, PLAT-DELIVER, X-RESTQA-034-T092 | Reconcile PLAT delivery · 034:T110 |
| `X-RESTQA-034-T111` | P1 · T3 | HELD | X-RESTQA-034-T071, X-RESTQA-034-T084, X-RESTQA-034-T088, X-RESTQA-034-T089, X-RESTQA-034-T093, X-RESTQA-034-T097, PLAT-DELIVER, X-RESTQA-034-T092 | Reconcile PLAT delivery · 034:T111 |
| `X-RESTQA-034-T112` | P1 · T3 | HELD | X-RESTQA-034-T071, X-RESTQA-034-T084, X-RESTQA-034-T088, X-RESTQA-034-T089, X-RESTQA-034-T093, X-RESTQA-034-T097, PLAT-DELIVER, X-RESTQA-034-T092 | Reconcile PLAT delivery · 034:T112, 034:T113 |
| `X-RESTQA-034-T114` | P1 · T3 | HELD | X-RESTQA-034-T071, X-RESTQA-034-T084, X-RESTQA-034-T088, X-RESTQA-034-T089, X-RESTQA-034-T093, X-RESTQA-034-T097, PLAT-DELIVER, X-RESTQA-034-T092 | Reconcile PLAT delivery · 034:T114, 034:T115 |
| `RESTQA-034-T116` | P0 · T3 | HELD | X-RESTQA-034-T098, X-RESTQA-034-T099, X-RESTQA-034-T101, X-RESTQA-034-T102, X-RESTQA-034-T103, X-RESTQA-034-T104, X-RESTQA-034-T106, X-RESTQA-034-T108, X-RESTQA-034-T109, X-RESTQA-034-T110, X-RESTQA-034-T111, X-RESTQA-034-T112, X-RESTQA-034-T114 | hold · Phase 7 · US6 · 023 delivery platforms P1 · 034:T116 |
| `X-RESTQA-034-T124` | P1 · T3 | HELD | X-RESTQA-034-T098, X-RESTQA-034-T099, X-RESTQA-034-T101, X-RESTQA-034-T102, X-RESTQA-034-T103, X-RESTQA-034-T104, X-RESTQA-034-T106, X-RESTQA-034-T108, X-RESTQA-034-T109, X-RESTQA-034-T110, X-RESTQA-034-T111, X-RESTQA-034-T112, X-RESTQA-034-T114, X-RESTQA-034-T118, X-RESTQA-034-T122, QR-DELIVER, X-RESTQA-034-T117 | Reconcile QR delivery · 034:T124, 034:T125 |
| `X-RESTQA-034-T126` | P1 · T3 | HELD | X-RESTQA-034-T098, X-RESTQA-034-T099, X-RESTQA-034-T101, X-RESTQA-034-T102, X-RESTQA-034-T103, X-RESTQA-034-T104, X-RESTQA-034-T106, X-RESTQA-034-T108, X-RESTQA-034-T109, X-RESTQA-034-T110, X-RESTQA-034-T111, X-RESTQA-034-T112, X-RESTQA-034-T114, X-RESTQA-034-T118, X-RESTQA-034-T122, QR-DELIVER, X-RESTQA-034-T117 | Reconcile QR delivery · 034:T126, 034:T127 |
| `X-RESTQA-034-T128` | P1 · T3 | HELD | X-RESTQA-034-T098, X-RESTQA-034-T099, X-RESTQA-034-T101, X-RESTQA-034-T102, X-RESTQA-034-T103, X-RESTQA-034-T104, X-RESTQA-034-T106, X-RESTQA-034-T108, X-RESTQA-034-T109, X-RESTQA-034-T110, X-RESTQA-034-T111, X-RESTQA-034-T112, X-RESTQA-034-T114, X-RESTQA-034-T118, X-RESTQA-034-T122, QR-DELIVER, X-RESTQA-034-T117 | Reconcile QR delivery · 034:T128 |
| `X-RESTQA-034-T129` | P1 · T3 | HELD | X-RESTQA-034-T098, X-RESTQA-034-T099, X-RESTQA-034-T101, X-RESTQA-034-T102, X-RESTQA-034-T103, X-RESTQA-034-T104, X-RESTQA-034-T106, X-RESTQA-034-T108, X-RESTQA-034-T109, X-RESTQA-034-T110, X-RESTQA-034-T111, X-RESTQA-034-T112, X-RESTQA-034-T114, X-RESTQA-034-T118, X-RESTQA-034-T122, QR-DELIVER, X-RESTQA-034-T117 | Reconcile QR delivery · 034:T129 |
| `X-RESTQA-034-T130` | P1 · T3 | HELD | X-RESTQA-034-T098, X-RESTQA-034-T099, X-RESTQA-034-T101, X-RESTQA-034-T102, X-RESTQA-034-T103, X-RESTQA-034-T104, X-RESTQA-034-T106, X-RESTQA-034-T108, X-RESTQA-034-T109, X-RESTQA-034-T110, X-RESTQA-034-T111, X-RESTQA-034-T112, X-RESTQA-034-T114, X-RESTQA-034-T118, X-RESTQA-034-T122, QR-DELIVER, X-RESTQA-034-T117 | Reconcile QR delivery · 034:T130 |
| `X-RESTQA-034-T131` | P1 · T3 | HELD | X-RESTQA-034-T098, X-RESTQA-034-T099, X-RESTQA-034-T101, X-RESTQA-034-T102, X-RESTQA-034-T103, X-RESTQA-034-T104, X-RESTQA-034-T106, X-RESTQA-034-T108, X-RESTQA-034-T109, X-RESTQA-034-T110, X-RESTQA-034-T111, X-RESTQA-034-T112, X-RESTQA-034-T114, X-RESTQA-034-T118, X-RESTQA-034-T122, QR-DELIVER, X-RESTQA-034-T117 | Reconcile QR delivery · 034:T131 |
| `X-RESTQA-034-T132` | P1 · T3 | HELD | X-RESTQA-034-T098, X-RESTQA-034-T099, X-RESTQA-034-T101, X-RESTQA-034-T102, X-RESTQA-034-T103, X-RESTQA-034-T104, X-RESTQA-034-T106, X-RESTQA-034-T108, X-RESTQA-034-T109, X-RESTQA-034-T110, X-RESTQA-034-T111, X-RESTQA-034-T112, X-RESTQA-034-T114, X-RESTQA-034-T118, X-RESTQA-034-T122, QR-DELIVER, X-RESTQA-034-T117 | Reconcile QR delivery · 034:T132, 034:T133 |
| `X-RESTQA-034-T134` | P1 · T3 | HELD | X-RESTQA-034-T098, X-RESTQA-034-T099, X-RESTQA-034-T101, X-RESTQA-034-T102, X-RESTQA-034-T103, X-RESTQA-034-T104, X-RESTQA-034-T106, X-RESTQA-034-T108, X-RESTQA-034-T109, X-RESTQA-034-T110, X-RESTQA-034-T111, X-RESTQA-034-T112, X-RESTQA-034-T114, X-RESTQA-034-T118, X-RESTQA-034-T122, QR-DELIVER, X-RESTQA-034-T117 | Reconcile QR delivery · 034:T134 |
| `X-RESTQA-034-T135` | P1 · T3 | HELD | X-RESTQA-034-T098, X-RESTQA-034-T099, X-RESTQA-034-T101, X-RESTQA-034-T102, X-RESTQA-034-T103, X-RESTQA-034-T104, X-RESTQA-034-T106, X-RESTQA-034-T108, X-RESTQA-034-T109, X-RESTQA-034-T110, X-RESTQA-034-T111, X-RESTQA-034-T112, X-RESTQA-034-T114, X-RESTQA-034-T118, X-RESTQA-034-T122, QR-DELIVER, X-RESTQA-034-T117 | Reconcile QR delivery · 034:T135, 034:T136 |
| `X-RESTQA-034-T137` | P1 · T3 | HELD | X-RESTQA-034-T098, X-RESTQA-034-T099, X-RESTQA-034-T101, X-RESTQA-034-T102, X-RESTQA-034-T103, X-RESTQA-034-T104, X-RESTQA-034-T106, X-RESTQA-034-T108, X-RESTQA-034-T109, X-RESTQA-034-T110, X-RESTQA-034-T111, X-RESTQA-034-T112, X-RESTQA-034-T114, X-RESTQA-034-T118, X-RESTQA-034-T122, QR-DELIVER, X-RESTQA-034-T117 | Reconcile QR delivery · 034:T137, 034:T138 |
| `X-RESTQA-034-T139` | P1 · T3 | HELD | X-RESTQA-034-T098, X-RESTQA-034-T099, X-RESTQA-034-T101, X-RESTQA-034-T102, X-RESTQA-034-T103, X-RESTQA-034-T104, X-RESTQA-034-T106, X-RESTQA-034-T108, X-RESTQA-034-T109, X-RESTQA-034-T110, X-RESTQA-034-T111, X-RESTQA-034-T112, X-RESTQA-034-T114, X-RESTQA-034-T118, X-RESTQA-034-T122, QR-DELIVER, X-RESTQA-034-T117 | Reconcile QR delivery · 034:T139, 034:T140 |
| `X-RESTQA-034-T141` | P1 · T3 | HELD | X-RESTQA-034-T098, X-RESTQA-034-T099, X-RESTQA-034-T101, X-RESTQA-034-T102, X-RESTQA-034-T103, X-RESTQA-034-T104, X-RESTQA-034-T106, X-RESTQA-034-T108, X-RESTQA-034-T109, X-RESTQA-034-T110, X-RESTQA-034-T111, X-RESTQA-034-T112, X-RESTQA-034-T114, X-RESTQA-034-T118, X-RESTQA-034-T122, QR-DELIVER, X-RESTQA-034-T117 | Reconcile QR delivery · 034:T141, 034:T142 |
| `X-RESTQA-034-T143` | P1 · T3 | HELD | X-RESTQA-034-T098, X-RESTQA-034-T099, X-RESTQA-034-T101, X-RESTQA-034-T102, X-RESTQA-034-T103, X-RESTQA-034-T104, X-RESTQA-034-T106, X-RESTQA-034-T108, X-RESTQA-034-T109, X-RESTQA-034-T110, X-RESTQA-034-T111, X-RESTQA-034-T112, X-RESTQA-034-T114, X-RESTQA-034-T118, X-RESTQA-034-T122, QR-DELIVER, X-RESTQA-034-T117 | Reconcile QR delivery · 034:T143 |
| `X-RESTQA-034-T144` | P1 · T3 | HELD | X-RESTQA-034-T098, X-RESTQA-034-T099, X-RESTQA-034-T101, X-RESTQA-034-T102, X-RESTQA-034-T103, X-RESTQA-034-T104, X-RESTQA-034-T106, X-RESTQA-034-T108, X-RESTQA-034-T109, X-RESTQA-034-T110, X-RESTQA-034-T111, X-RESTQA-034-T112, X-RESTQA-034-T114, X-RESTQA-034-T118, X-RESTQA-034-T122, QR-DELIVER, X-RESTQA-034-T117 | Reconcile QR delivery · 034:T144 |
| `X-RESTQA-034-T145` | P1 · T3 | HELD | X-RESTQA-034-T098, X-RESTQA-034-T099, X-RESTQA-034-T101, X-RESTQA-034-T102, X-RESTQA-034-T103, X-RESTQA-034-T104, X-RESTQA-034-T106, X-RESTQA-034-T108, X-RESTQA-034-T109, X-RESTQA-034-T110, X-RESTQA-034-T111, X-RESTQA-034-T112, X-RESTQA-034-T114, X-RESTQA-034-T118, X-RESTQA-034-T122, QR-DELIVER, X-RESTQA-034-T117 | Reconcile QR delivery · 034:T145 |
| `X-RESTQA-034-T146` | P1 · T3 | HELD | X-RESTQA-034-T098, X-RESTQA-034-T099, X-RESTQA-034-T101, X-RESTQA-034-T102, X-RESTQA-034-T103, X-RESTQA-034-T104, X-RESTQA-034-T106, X-RESTQA-034-T108, X-RESTQA-034-T109, X-RESTQA-034-T110, X-RESTQA-034-T111, X-RESTQA-034-T112, X-RESTQA-034-T114, X-RESTQA-034-T118, X-RESTQA-034-T122, QR-DELIVER, X-RESTQA-034-T117 | Reconcile QR delivery · 034:T146, 034:T147 |
| `RESTQA-034-T148` | P0 · T3 | HELD | X-RESTQA-034-T124, X-RESTQA-034-T126, X-RESTQA-034-T128, X-RESTQA-034-T129, X-RESTQA-034-T130, X-RESTQA-034-T131, X-RESTQA-034-T132, X-RESTQA-034-T134, X-RESTQA-034-T135, X-RESTQA-034-T137, X-RESTQA-034-T139, X-RESTQA-034-T141, X-RESTQA-034-T143, X-RESTQA-034-T144, X-RESTQA-034-T145, X-RESTQA-034-T146 | hold · Phase 8 · US7 · 024 QR menu and table ordering · 034:T148 |
| `X-RESTQA-034-T157` | P1 · D1 | HELD | X-RESTQA-034-T124, X-RESTQA-034-T126, X-RESTQA-034-T128, X-RESTQA-034-T129, X-RESTQA-034-T130, X-RESTQA-034-T131, X-RESTQA-034-T132, X-RESTQA-034-T134, X-RESTQA-034-T135, X-RESTQA-034-T137, X-RESTQA-034-T139, X-RESTQA-034-T141, X-RESTQA-034-T143, X-RESTQA-034-T144, X-RESTQA-034-T145, X-RESTQA-034-T146, X-RESTQA-034-T156, X-RESTQA-034-T159 | build · Phase 9 · US8 · Integrated E2E journey and documentation closure · 034:T157, 034:T158 |
| `X-RESTQA-034-T160` | P1 · D1 | HELD | X-RESTQA-034-T124, X-RESTQA-034-T126, X-RESTQA-034-T128, X-RESTQA-034-T129, X-RESTQA-034-T130, X-RESTQA-034-T131, X-RESTQA-034-T132, X-RESTQA-034-T134, X-RESTQA-034-T135, X-RESTQA-034-T137, X-RESTQA-034-T139, X-RESTQA-034-T141, X-RESTQA-034-T143, X-RESTQA-034-T144, X-RESTQA-034-T145, X-RESTQA-034-T146, X-RESTQA-034-T156, X-RESTQA-034-T159 | build · Phase 9 · US8 · Integrated E2E journey and documentation closure · 034:T160, 034:T161 |
| `X-RESTQA-034-T162` | P1 · D1 | HELD | X-RESTQA-034-T124, X-RESTQA-034-T126, X-RESTQA-034-T128, X-RESTQA-034-T129, X-RESTQA-034-T130, X-RESTQA-034-T131, X-RESTQA-034-T132, X-RESTQA-034-T134, X-RESTQA-034-T135, X-RESTQA-034-T137, X-RESTQA-034-T139, X-RESTQA-034-T141, X-RESTQA-034-T143, X-RESTQA-034-T144, X-RESTQA-034-T145, X-RESTQA-034-T146, X-RESTQA-034-T156, X-RESTQA-034-T159 | build · Phase 9 · US8 · Integrated E2E journey and documentation closure · 034:T162 |
| `X-RESTQA-034-T163` | P1 · D1 | HELD | X-RESTQA-034-T124, X-RESTQA-034-T126, X-RESTQA-034-T128, X-RESTQA-034-T129, X-RESTQA-034-T130, X-RESTQA-034-T131, X-RESTQA-034-T132, X-RESTQA-034-T134, X-RESTQA-034-T135, X-RESTQA-034-T137, X-RESTQA-034-T139, X-RESTQA-034-T141, X-RESTQA-034-T143, X-RESTQA-034-T144, X-RESTQA-034-T145, X-RESTQA-034-T146, X-RESTQA-034-T156, X-RESTQA-034-T159 | build · Phase 9 · US8 · Integrated E2E journey and documentation closure · 034:T163 |
| `RESTQA-DELIVER` | P1 · D1 | HELD | DEL-ACCEPT, DISPLAY-ACCEPT, HAND-ACCEPT, PLAT-ACCEPT, PRINT-ACCEPT, QR-ACCEPT, REQ-RESTQA-034-FR-002, REQ-RESTQA-034-FR-009, REQ-RESTQA-034-FR-018, REQ-RESTQA-034-FR-032, REQ-RESTQA-034-SC-001, REQ-RESTQA-034-SC-007, REQ-RESTQA-034-SC-013, RESTQA-034-T006, RESTQA-034-T090, S-RESTQA-034-T091, RESTQA-034-T116, RESTQA-034-T148, STATION-ACCEPT, X-RESTQA-034-T001, X-RESTQA-034-T002, X-RESTQA-034-T004, X-RESTQA-034-T005, X-RESTQA-034-T007, X-RESTQA-034-T008, X-RESTQA-034-T009, X-RESTQA-034-T010, X-RESTQA-034-T011, X-RESTQA-034-T012, X-RESTQA-034-T013, X-RESTQA-034-T014, X-RESTQA-034-T015, X-RESTQA-034-T016, X-RESTQA-034-T017, X-RESTQA-034-T018, X-RESTQA-034-T019, X-RESTQA-034-T020, X-RESTQA-034-T021, X-RESTQA-034-T022, X-RESTQA-034-T026, X-RESTQA-034-T027, X-RESTQA-034-T028, X-RESTQA-034-T029, X-RESTQA-034-T030, X-RESTQA-034-T031, X-RESTQA-034-T033, X-RESTQA-034-T035, X-RESTQA-034-T037, X-RESTQA-034-T038, X-RESTQA-034-T039, X-RESTQA-034-T040, X-RESTQA-034-T044, X-RESTQA-034-T045, X-RESTQA-034-T046, X-RESTQA-034-T047, X-RESTQA-034-T049, X-RESTQA-034-T050, X-RESTQA-034-T051, X-RESTQA-034-T052, X-RESTQA-034-T053, X-RESTQA-034-T054, X-RESTQA-034-T056, X-RESTQA-034-T057, X-RESTQA-034-T061, X-RESTQA-034-T065, X-RESTQA-034-T066, X-RESTQA-034-T067, X-RESTQA-034-T068, X-RESTQA-034-T069, S-RESTQA-034-T070, X-RESTQA-034-T071, X-RESTQA-034-T072, X-RESTQA-034-T073, X-RESTQA-034-T074, X-RESTQA-034-T076, X-RESTQA-034-T079, X-RESTQA-034-T080, X-RESTQA-034-T084, X-RESTQA-034-T085, X-RESTQA-034-T088, X-RESTQA-034-T089, X-RESTQA-034-T092, X-RESTQA-034-T093, X-RESTQA-034-T097, X-RESTQA-034-T098, X-RESTQA-034-T099, X-RESTQA-034-T101, X-RESTQA-034-T102, X-RESTQA-034-T103, X-RESTQA-034-T104, X-RESTQA-034-T106, X-RESTQA-034-T108, X-RESTQA-034-T109, X-RESTQA-034-T110, X-RESTQA-034-T111, X-RESTQA-034-T112, X-RESTQA-034-T114, X-RESTQA-034-T117, X-RESTQA-034-T118, X-RESTQA-034-T122, X-RESTQA-034-T124, X-RESTQA-034-T126, X-RESTQA-034-T128, X-RESTQA-034-T129, X-RESTQA-034-T130, X-RESTQA-034-T131, X-RESTQA-034-T132, X-RESTQA-034-T134, X-RESTQA-034-T135, X-RESTQA-034-T137, X-RESTQA-034-T139, X-RESTQA-034-T141, X-RESTQA-034-T143, X-RESTQA-034-T144, X-RESTQA-034-T145, X-RESTQA-034-T146, X-RESTQA-034-T149, X-RESTQA-034-T151, X-RESTQA-034-T153, S-RESTQA-034-T154, X-RESTQA-034-T155, X-RESTQA-034-T156, X-RESTQA-034-T157, X-RESTQA-034-T159, X-RESTQA-034-T160, X-RESTQA-034-T162, X-RESTQA-034-T163, X-RESTQA-034-T164 | Complete missing fixtures and integrated journeys after platform, menu and activation delivery |
| `RESTQA-ACCEPT` | P1 · T3 | HELD | DEL-ACCEPT, DISPLAY-ACCEPT, HAND-ACCEPT, PLAT-ACCEPT, PRINT-ACCEPT, QR-ACCEPT, RESTQA-DELIVER, STATION-ACCEPT | Complete missing fixtures and integrated journeys after platform, menu and activation delivery |
