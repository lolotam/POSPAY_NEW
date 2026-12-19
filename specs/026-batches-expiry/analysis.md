# Specification Analysis Report

Station 6.3 · 2026-12-19 · `inv/6.3-batches-spec` · Final read-only pass after authorised corrections

## Result

| Severity | Remaining |
|---|---:|
| CRITICAL | 0 |
| HIGH | 0 |
| MEDIUM | 0 |
| LOW | 0 |

No remaining specification findings or owner questions. Coverage describes planned work only. No application test, migration, CI, stage 3 critique or implementation review is claimed.

Reviewed [spec](spec.md), [plan](plan.md), [tasks](tasks.md), [model](data-model.md), [contracts](contracts/batches.md), [research](research.md) and [validation](quickstart.md) against Constitution 1.1.1, the repository rules, lock order, delivery pipeline and pinned 6.1 and 6.2 spec/plan pairs. Ran the Spec Kit prerequisites with spec and tasks required, using non-persistent path resolution to keep writes inside this feature directory. Checked duplication, ambiguity, completeness, constitutional compliance, coverage, field citations and consistency. Applied the requested edits separately from the read-only checks and repeated analysis.

## Corrections verified

| ID | Severity | Location | Resolution |
|---|---|---|---|
| I01 | HIGH | FR-010, W13, T004 and T025 | Distinguish a changed v1 PO invoice payload (`400 UOM_SNAPSHOT_INVALID`) from the 6.2 posting-key conflict (`409 IDEMPOTENCY_CONFLICT`). Preserve existing replay boundaries. |
| I02 | HIGH | FR-034.3, T059 | Separate unrepresentable recipe postings each fail with `400 UOM_QTY_NOT_REPRESENTABLE`. Only the permitted combined posting succeeds. |
| I03 | HIGH | FR-017–021, FR-040, T028–T037 | Removed the superseded identification block. Check permission and persistent choice history, the local midnight boundary, expiry despite negative authority, unknown last and visible warnings. |
| U01 | MEDIUM | FR-021, FR-027, T017, T043, T045 | Linked zero-net settlement and its unwind now explain all seven pieces after void, including the three previously used to settle a deficit. |
| U02 | MEDIUM | FR-039–043, FR-050, T006, T017, T065 | Activation snapshots and intervals prevent pre-activation history from appearing as missing allocations. |
| C01 | MEDIUM | FR-040.5, FR-043.3, FR-053.3, traceability | Assigned receiving refusal to receiving, genuine contention to isolated PostgreSQL and exhausted retry mapping to PGlite. |
| I04 | MEDIUM | Spec lock order, plan Phase 1, T018 | Preserved 6.1 mapping and serial suborders, 6.2 missing-key protection and the complete lock pass before trigger writes. |

## Coverage summary

All 55 functional requirements and 15 buildable success criteria have tasks, **70/70 (100%)**. The [AC matrix](tasks.md#ac-to-test-traceability) contains 237 unique cases, 40 story and 197 FR cases. Every case has Given, When, Then, KWD context and a mapped test task. HTTP applies to requests. Internal SQL, migration, clock, static and UI assertions retain their native outcomes.

71 sequential tasks, including 24 test tasks. Setup and foundation account for 21, US1–US8 for 6, 11, 4, 5, 6, 5, 5 and 5 respectively, and integration for 3. No unmapped tasks. T001–T003 cover prerequisites and fixtures. T069–T071 enforce integrated coverage and delivery. No remaining ambiguity, duplicate requirement or constitutional conflict. Shared assertions at story and FR level exercise different layers.

| Requirement | Scope | Test tasks | Implementation or enforcement |
|---|---|---|---|
| FR-001 | Batch tracking eligibility | T054 | T015, T021, T056 |
| FR-002 | Warehouse-specific identity | T022, T048 | T011, T015, T024, T050 |
| FR-003 | Batch identity conflicts | T022 | T015, T019, T024 |
| FR-004 | Manufacturing and expiry dates | T022 | T011, T015, T021, T024 |
| FR-005 | Tracking transitions | T054, T055 | T056, T057 |
| FR-006 | Batch-to-warehouse invariant | T004 | T017, T019, T020 |
| FR-007 | Shared stock posting contract | T004 | T019, T020, T032 |
| FR-008 | Immutable allocation evidence | T004, T064 | T012, T019, T066 |
| FR-009 | Manual batch creation and metadata updates | T022 | T021 |
| FR-010 | Idempotency | T004 | T020, T025, T035 |
| FR-011 | Mandatory receiving allocations | T022 | T024, T025, T027 |
| FR-012 | Partial PO receipt and alternative units | T022 | T025, T027 |
| FR-013 | Receipt and invoice posting ownership | T022 | T024, T025 |
| FR-014 | Purchase cancellation and deletion | T044 | T046 |
| FR-015 | Supplier returns | T044 | T046, T047 |
| FR-016 | Automatic FEFO selection | T028 | T031, T032 |
| FR-017 | Explicit batch selection | T028, T043 | T016, T031, T032, T037 |
| FR-018 | Expired stock prohibition | T028 | T015, T031, T041 |
| FR-019 | Quarantine and eligibility | T028 | T021, T031, T042 |
| FR-020 | Availability and reservation ownership | T028 | T031, T033, T034 |
| FR-021 | Negative-stock authority | T028 | T017, T019, T031, T045 |
| FR-022 | Repeated sale lines and split bills | T028, T060 | T031, T032, T061 |
| FR-023 | Holds, layaways, sales orders and offline actions | T029 | T033, T035, T036, T037 |
| FR-024 | Original batch return entitlement | T043 | T045, T047 |
| FR-025 | Ambiguous and historical returns | T043 | T045, T047 |
| FR-026 | Returns in another unit | T043 | T045, T047 |
| FR-027 | Voids and compensating operations | T043 | T045, T046 |
| FR-028 | Transfer reservation and shipment | T048 | T050 |
| FR-029 | Transfer receipt, shortfall and reversal | T048 | T050, T053 |
| FR-030 | Manual and bulk stock adjustments | T049 | T051, T053 |
| FR-031 | Batch-level stock takes | T049 | T052, T053 |
| FR-032 | Batch reclassification | T049 | T052, T058 |
| FR-033 | Exact base quantities | T022 | T015, T020, T025 |
| FR-034 | Recipe ingredient allocation | T059 | T061, T062 |
| FR-035 | Ordinary and split restaurant settlement | T059, T060 | T061, T062, T063 |
| FR-036 | Serial-number compatibility | T028, T048 | T011, T019, T031, T050 |
| FR-037 | Expiry warning calculation | T039 | T015, T041 |
| FR-038 | Expiry views and alert accuracy | T039, T040 | T041, T042 |
| FR-039 | Authoritative cutover balance | T006, T054 | T014, T017, T056 |
| FR-040 | Unknown batch controls | T028, T030, T054, T022 | T031, T032, T037, T058 |
| FR-041 | Ambiguous historical evidence | T006, T054 | T017, T056, T058 |
| FR-042 | Existing negative stock | T006, T054 | T017, T019 |
| FR-043 | Repeatable migration and activation | T006, T054, T007 | T014, T017, T018 |
| FR-044 | Commercial amounts and rounding | T004 | T020, T032 |
| FR-045 | Station 6.2 valuation rounding | T004, T044 | T020, T046 |
| FR-046 | Atomic financial and stock effects | T004 | T020, T032 |
| FR-047 | Tenant isolation and scoped references | T005 | T014, T019, T021 |
| FR-048 | Permissions and branch scope | T005 | T016, T021, T031, T067 |
| FR-049 | History, filtering and export | T064 | T066, T068 |
| FR-050 | Reconciliation and audit | T065 | T067, T068 |
| FR-051 | Protected deletion and lifecycle | T005, T064 | T014, T067 |
| FR-052 | Deterministic stock and batch locking | T007 | T018, T020 |
| FR-053 | Concurrent first receipt and stale allocation | T007, T004 | T018, T019, T020 |
| FR-054 | Complete physical writer coverage | T008, T055, T009 | T020, T069 |
| FR-055 | Arabic-first responsive operation | T010 | T027, T037, T042, T047, T053, T058, T063, T068 |

### Success criteria

| Requirement | Covered | Tasks |
|---|---|---|
| SC-001 | Yes | T022, T024–T027 |
| SC-002 | Yes | T028, T031–T034 |
| SC-003 | Yes | T028, T029, T059 |
| SC-004 | Yes | T028, T030, T031, T037, T054 |
| SC-005 | Yes | T004, T008, T019, T020 |
| SC-006 | Yes | T039–T042 |
| SC-007 | Yes | T043–T046 |
| SC-008 | Yes | T004, T020, T043, T044, T048 |
| SC-009 | Yes | T006, T017, T054–T057 |
| SC-010 | Yes | T008, T009, T069 |
| SC-011 | Yes | T007, T018, T070 |
| SC-012 | Yes | T005, T039, T064–T067 |
| SC-013 | Yes | T010, T027, T070 |
| SC-014 | Yes | T010, T030, T037, T070 |
| SC-015 | Yes | T010, T070 |

### Constrained fields

All 26 canonical [data-model.md](data-model.md) fields have explicit implementing task citations. No missing references or conflicting restatements. T014 applies the schema in the journalled migration.

| Canonical field | Implementing task | Result |
|---|---|---|
| `Key.tenantId` | T011 | Consistent |
| `Key.itemId` | T011 | Consistent |
| `Key.warehouseId` | T011 | Consistent |
| `Position.kind` | T011 | Consistent |
| `Position.batchNumber` | T011 | Consistent |
| `Position.expiryDate` | T011 | Consistent |
| `Position.manufacturingDate` | T011 | Consistent |
| `Position.currentQuantity` | T011 | Consistent |
| `Position.status` | T011 | Consistent |
| `Position.firstReceiptAt` | T011 | Consistent |
| `Serial.positionId` | T011 | Consistent |
| `Allocation.movementId` | T012 | Consistent |
| `Allocation.positionId` | T012 | Consistent |
| `Allocation.ordinal` | T012 | Consistent |
| `Allocation.delta` | T012 | Consistent |
| `Allocation.balanceAfter` | T012 | Consistent |
| `Allocation.mode` | T012 | Consistent |
| `Allocation.choice` | T012 | Consistent |
| `Allocation.originalId` | T012 | Consistent |
| `State.activationPosition` | T013 | Consistent |
| `State.revision` | T013 | Consistent |
| `State.phase` | T013 | Consistent |
| `Event.evidence` | T013 | Consistent |
| `Line.batchIntent` | T013 | Consistent |
| `Reservation.shares` | T013 | Consistent |
| `Count.batchSnapshot` | T013 | Consistent |

## Next actions

The receiving MVP validates one 6.000 KWD carton against two positions and a single movement. Before implementation, verify the integrated 6.1 and 6.2 interfaces and run the heavy plan critique. The PM assigns the migration number in merge order. The planned filename in T014 deliberately reserves no number. Repeat `/speckit-analyze` if integration changes the design, then proceed with `/speckit-implement` under the pipeline.
