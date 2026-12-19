# Specification Analysis Report

Station 6.3 · 2026-12-19 · `/speckit-analyze` after Stage 3 corrections

**No remaining specification findings.** The review covers all 17 rows in [critique.md](critique.md), including M05. The original header says four Medium findings, but its table contains five. The original critique remains the historical review.

| ID | Category | Severity | Location | Summary | Recommendation |
|---|---|---|---|---|---|
| — | Remaining findings | — | All reviewed artifacts | None | Verify integrated dependencies before Stage 4. |

| Critical | High | Medium | Low | Open questions for owner |
|---:|---:|---:|---:|---:|
| 0 | 0 | 0 | 0 | 0 |

## Scope and method

Read the [specification](spec.md), [plan](plan.md), [tasks](tasks.md), [data model](data-model.md), [interfaces](contracts/batches.md), [research](research.md) and [verification guide](quickstart.md) against Constitution 1.1.1, CLAUDE.md, LOCK_ORDER.md and PIPELINE.md. Checked the actual code at `de0e73be63057ab1fe9586bf6c49fb57f660885c` and the [current dependency files](spec.md#dependencies) in the inv-6x-rework working tree. Dependency plans describe required interfaces, not evidence of shipping.

Spec Kit prerequisites passed for 026 with `--json --require-spec --require-tasks --include-tasks`. Used Git Bash and the repository's `get_feature_paths --no-persist` in memory to avoid creating `.specify/feature.json`. No extensions file or analysis hooks. Checked duplication, ambiguity, underspecification, coverage, field constraints, order, and constitutional alignment. Preserved all original acceptance IDs and the owner Clarifications verbatim. Two duplicate draft IDs were corrected before the final pass. This report records design coverage only. No application tests, migrations or CI gates ran.

## Stage 3 dispositions

| ID | Evidence and resolution | Acceptance and tasks |
|---|---|---|
| C01 | Baseline default-coa.ts:92,270 has general rounding only. 018 supplies exact input. 025 FR-080–082 alone govern stock GL, dedicated 5910 via `defaultStockRoundingDifferencesAccountId`, no fallback, `409 STOCK_ROUNDING_ACCOUNT_UNAVAILABLE`, cumulative difference and smaller magnitude on original accounts. | FR-045.1–5, T004, T020, T044 |
| C02 | S01–S03 cover manual creation, direct PUT, allocateSerials and transferSerials. Require prepared physical ownership, with stock before serials. | FR-036.5, T008, T018–T019, T048, T054 |
| C03 | W06 direct writes at sale-finalisation.ts:224–243 motivate exclusive writer drain, absent-key protection and deferred bidirectional checks. Pending migration failure rolls back the entire transaction. | FR-043.4, T001, T004, T006–T007, T014 |
| H01 | items/route.ts:149–235 includes three dynamic sources. R01 uses the 018 parser and shared availability, ownership credit and conversion lifecycle. | FR-020.4, T028, T031–T034, T050 |
| H02 | 018 §6 orders mutable sources at 4–6. Stage 11c.1 handles independent evidence and rechecks without source acquisition. | Concurrency matrix, T007, T018 |
| H03 | stock-transfers/[id]/route.ts:686–701 moves serials before receipt. Preserve proven shipment bridges, block missing evidence and classify all outstanding states. | FR-043.5, T006, T017, T048, T050, T054, T056 |
| H04 | Order children before events at the same ledger position, then revision and ordinal, retaining activation intervals. | FR-050.5, T013, T017, T065, T067 |
| H05 | Match draws in posting order. Release only live links on partial compensation. Bound supplier removal by free original stock and test both reversal orders. | FR-021.7, FR-027.4–5, T017, T043–T046 |
| H06 | Extend both 018 §5.3 return previews with scoped remaining shares and shared locked posting validation. | FR-024.4, T043–T047 |
| H07 | Dashboard PO handlers at 610–735 and purchase draft item mutations at 503–524 carry lot intent through reload. Target all four dashboard implementations. | FR-011.4, T010, T022–T027, T038, T047 |
| H08 | Replace split-issuance.ts:42–60 existence check with effective deductions under order lock. Invoice reopen preserves consumption. Only linked physical compensation restores ingredients. | FR-035.4–5, T059–T062 |
| H09 | Classify 0079 legacy claims before validating conditional composite FKs and canonical uniqueness. Preserve disputed originals. | FR-041.4, T006, T011, T014, T054 |
| M01 | Keep split-payment-fix5.pglite.test.ts active-return guard. A second customer return can exhaust the remainder. Distinguish both race outcomes, repeat void and replay. | FR-027.2–3 and FR-027.6, T007, T043, T045 |
| M02 | Standalone events preserve occurrence stamps independently of current warehouse access. Verify reassignment and both transfer readers. | FR-049.4, T005, T013, T064, T066 |
| M03 | Follow roles.ts, report and export handlers and entity-config.ts. Enumerate projections including previews and cost exclusions before aggregation. | FR-048.6, T005, T039, T064, T066 |
| M04 | Update branch-scope and branch-writers ratchets with the new batch guard, including exact mutation manifests. | FR-054.4, T009, T021, T069 |
| M05 | Compare exact integrated costing against tracked splits, including 0.225 KWD, grouped lines, negative opening, opposite pairs, loss, changed accounts and SAR. | FR-045.4–5, T004, T022, T044, T048 |

## Coverage summary

The [AC matrix](tasks.md#ac-to-test-traceability) maps 40 story and 214 functional cases to test tasks. All 254 IDs are unique and mapped in order. All eight stories have implementation and test work. All 15 success criteria require verifiable delivery work.

| Requirement | Has task? | Test tasks | Implementation or enforcement | Scope |
|---|---|---|---|---|
| FR-001 | Yes | T054 | T015, T021, T056 | Batch tracking eligibility |
| FR-002 | Yes | T022, T048 | T011, T015, T024, T050 | Warehouse-specific identity |
| FR-003 | Yes | T022 | T015, T019, T024 | Batch identity conflicts |
| FR-004 | Yes | T022 | T011, T015, T021, T027 | Manufacturing and expiry dates |
| FR-005 | Yes | T054, T055 | T014, T017, T056, T057 | Tracking transitions |
| FR-006 | Yes | T004 | T014, T017, T019, T020 | Batch-to-warehouse invariant |
| FR-007 | Yes | T004 | T012, T014, T019, T020, T032 | Shared stock posting contract |
| FR-008 | Yes | T004, T064 | T012, T019, T066 | Immutable allocation evidence |
| FR-009 | Yes | T022 | T015, T021 | Manual batch creation and metadata updates |
| FR-010 | Yes | T004 | T020, T025, T035 | Idempotency |
| FR-011 | Yes | T010, T022, T023 | T024, T025, T026, T027 | Mandatory receiving allocations |
| FR-012 | Yes | T022 | T025, T027 | Partial PO receipt and alternative units |
| FR-013 | Yes | T022 | T024, T025 | Receipt and invoice posting ownership |
| FR-014 | Yes | T044 | T045, T046 | Purchase cancellation and deletion |
| FR-015 | Yes | T044 | T045, T046, T047 | Supplier returns |
| FR-016 | Yes | T028 | T031, T032 | Automatic FEFO selection |
| FR-017 | Yes | T028, T043 | T016, T031, T032, T037 | Explicit batch selection |
| FR-018 | Yes | T028 | T015, T031, T041 | Expired stock prohibition |
| FR-019 | Yes | T028 | T021, T031, T042 | Quarantine and eligibility |
| FR-020 | Yes | T007, T008, T028 | T013, T018, T031, T033, T034, T050 | Availability and reservation ownership |
| FR-021 | Yes | T028, T043, T044 | T017, T019, T031, T045, T046 | Negative-stock authority |
| FR-022 | Yes | T028, T060 | T031, T032, T061 | Repeated sale lines and split bills |
| FR-023 | Yes | T029 | T033, T034, T035, T036, T037, T038 | Holds, layaways, sales orders and offline actions |
| FR-024 | Yes | T010, T043, T044 | T045, T046, T047 | Original batch return entitlement |
| FR-025 | Yes | T043 | T045, T046, T047 | Ambiguous and historical returns |
| FR-026 | Yes | T043 | T045, T046, T047 | Returns in another unit |
| FR-027 | Yes | T007, T043, T044 | T017, T045, T046 | Voids and compensating operations |
| FR-028 | Yes | T048 | T018, T050 | Transfer reservation and shipment |
| FR-029 | Yes | T048 | T017, T050, T053 | Transfer receipt, shortfall and reversal |
| FR-030 | Yes | T049 | T051, T053 | Manual and bulk stock adjustments |
| FR-031 | Yes | T049 | T013, T052, T053 | Batch-level stock takes |
| FR-032 | Yes | T049 | T017, T052, T058 | Batch reclassification |
| FR-033 | Yes | T022 | T015, T020, T025 | Exact base quantities |
| FR-034 | Yes | T059 | T061, T062 | Recipe ingredient allocation |
| FR-035 | Yes | T059, T060 | T061, T062, T063 | Ordinary and split restaurant settlement |
| FR-036 | Yes | T008, T028, T048, T054 | T011, T018, T019, T031, T050, T056 | Serial-number compatibility |
| FR-037 | Yes | T039 | T015, T041 | Expiry warning calculation |
| FR-038 | Yes | T039, T040 | T041, T042 | Expiry views and alert accuracy |
| FR-039 | Yes | T006, T054 | T014, T017, T056 | Authoritative cutover balance |
| FR-040 | Yes | T022, T028, T030, T054 | T017, T031, T032, T037, T058 | Unknown batch controls |
| FR-041 | Yes | T006, T054 | T011, T014, T017, T056, T058 | Ambiguous historical evidence |
| FR-042 | Yes | T006, T054 | T017, T019 | Existing negative stock |
| FR-043 | Yes | T004, T006, T007, T048, T054 | T014, T017, T018, T050, T056 | Repeatable migration and activation |
| FR-044 | Yes | T004 | T020, T032 | Commercial amounts and rounding |
| FR-045 | Yes | T004, T022, T044, T048 | T020, T025, T046, T050 | Station 6.2 valuation rounding |
| FR-046 | Yes | T004 | T020, T032 | Atomic financial and stock effects |
| FR-047 | Yes | T005 | T014, T019, T021 | Tenant isolation and scoped references |
| FR-048 | Yes | T005, T039, T064 | T016, T021, T031, T041, T045, T046, T066, T067 | Permissions and branch scope |
| FR-049 | Yes | T005, T064 | T013, T019, T066, T068 | History, filtering and export |
| FR-050 | Yes | T065 | T013, T017, T067, T068 | Reconciliation and audit |
| FR-051 | Yes | T005, T064 | T014, T067 | Protected deletion and lifecycle |
| FR-052 | Yes | T007 | T018, T020 | Deterministic stock and batch locking |
| FR-053 | Yes | T004, T007 | T018, T019, T020 | Concurrent first receipt and stale allocation |
| FR-054 | Yes | T008, T009, T055 | T019, T020, T021, T034, T069 | Complete physical writer coverage |
| FR-055 | Yes | T010 | T027, T037, T038, T042, T047, T053, T058, T063, T068 | Arabic-first responsive operation |

| Requirement | Has task? | Task IDs | Outcome |
|---|---|---|---|
| SC-001 | Yes | T022, T024–T027 | Receipt completeness |
| SC-002 | Yes | T028, T031–T034 | Sale traceability |
| SC-003 | Yes | T028, T029, T059 | Blocked stock |
| SC-004 | Yes | T028, T030, T031, T037, T054 | FEFO, overrides and warnings |
| SC-005 | Yes | T004, T008, T019, T020 | Physical equality |
| SC-006 | Yes | T039–T042 | Warning coverage |
| SC-007 | Yes | T043–T046 | Bounded compensation |
| SC-008 | Yes | T004, T020, T043, T044, T048 | Financial parity |
| SC-009 | Yes | T006, T017, T054–T057 | Migration invariance |
| SC-010 | Yes | T008, T009, T069 | Writer coverage |
| SC-011 | Yes | T007, T018, T070 | Concurrency |
| SC-012 | Yes | T005, T039, T064–T067 | Isolation |
| SC-013 | Yes | T010, T027, T070 | Timed receipt |
| SC-014 | Yes | T010, T030, T037, T070 | Automatic selection |
| SC-015 | Yes | T010, T070 | Bilingual viewport checks |

## Constrained-field coverage

Each citation below is in an implementing task, explicitly associated with `data-model.md`. No unresolved fields or conflicting constraints.

| Field | Canonical location | Implementing task and location | Consistency |
|---|---|---|---|
| `Key.tenantId` | data-model.md:7 | T011 (tasks.md:27) | Covered, consistent |
| `Key.itemId` | data-model.md:8 | T011 (tasks.md:27) | Covered, consistent |
| `Key.warehouseId` | data-model.md:9 | T011 (tasks.md:27) | Covered, consistent |
| `Position.kind` | data-model.md:15 | T011 (tasks.md:27) | Covered, consistent |
| `Position.batchNumber` | data-model.md:16 | T011 (tasks.md:27) | Covered, consistent |
| `Position.expiryDate` | data-model.md:17 | T011 (tasks.md:27) | Covered, consistent |
| `Position.manufacturingDate` | data-model.md:18 | T011 (tasks.md:27) | Covered, consistent |
| `Position.currentQuantity` | data-model.md:19 | T011 (tasks.md:27) | Covered, consistent |
| `Position.status` | data-model.md:20 | T011 (tasks.md:27) | Covered, consistent |
| `Position.firstReceiptAt` | data-model.md:21 | T011 (tasks.md:27) | Covered, consistent |
| `Serial.positionId` | data-model.md:22 | T011 (tasks.md:27) | Covered, consistent |
| `Position.operationalTenantId` | data-model.md:34 | T011 (tasks.md:27) | Covered, consistent |
| `Position.legacyReason` | data-model.md:35 | T011 (tasks.md:27) | Covered, consistent |
| `Allocation.movementId` | data-model.md:45 | T012 (tasks.md:28) | Covered, consistent |
| `Allocation.positionId` | data-model.md:46 | T012 (tasks.md:28) | Covered, consistent |
| `Allocation.ordinal` | data-model.md:47 | T012 (tasks.md:28) | Covered, consistent |
| `Allocation.delta` | data-model.md:48 | T012 (tasks.md:28) | Covered, consistent |
| `Allocation.balanceAfter` | data-model.md:49 | T012 (tasks.md:28) | Covered, consistent |
| `Allocation.mode` | data-model.md:50 | T012 (tasks.md:28) | Covered, consistent |
| `Allocation.choice` | data-model.md:51 | T012 (tasks.md:28) | Covered, consistent |
| `Allocation.originalId` | data-model.md:52 | T012 (tasks.md:28) | Covered, consistent |
| `State.activationPosition` | data-model.md:62 | T013 (tasks.md:29) | Covered, consistent |
| `State.revision` | data-model.md:63 | T013 (tasks.md:29) | Covered, consistent |
| `State.phase` | data-model.md:64 | T013 (tasks.md:29) | Covered, consistent |
| `Event.evidence` | data-model.md:65 | T013 (tasks.md:29) | Covered, consistent |
| `Event.postingPosition` | data-model.md:66 | T013 (tasks.md:29) | Covered, consistent |
| `Event.ordinal` | data-model.md:67 | T013 (tasks.md:29) | Covered, consistent |
| `Event.branchId` | data-model.md:68 | T013 (tasks.md:29) | Covered, consistent |
| `Event.settlement` | data-model.md:69 | T013 (tasks.md:29) | Covered, consistent |
| `Event.sourceBridge` | data-model.md:70 | T013 (tasks.md:29) | Covered, consistent |
| `Line.batchIntent` | data-model.md:76 | T013 (tasks.md:29) | Covered, consistent |
| `Reservation.shares` | data-model.md:77 | T013 (tasks.md:29) | Covered, consistent |
| `Count.batchSnapshot` | data-model.md:78 | T013 (tasks.md:29) | Covered, consistent |

## Constitution alignment and metrics

No conflicts with principles I–VII. The plan preserves scoped RLS, exact money, test-first delivery, journalled migration, bilingual responsive UI, production safety and independent heavy review. No unmapped tasks. T001–T003 supply setup and fixtures, T069–T071 enforce integration and delivery. No unresolved field citations or constraint mismatches.

| Metric | Result |
|---|---:|
| Requirements | 70 (55 FR + 15 SC) |
| Tasks | 71 (24 test tasks) |
| Requirement coverage | 70/70 (100%) |
| Acceptance coverage | 254/254 |
| Constrained fields | 33/33 |
| Ambiguities | 0 |
| Duplicate requirements | 0 |
| Critical issues | 0 |

## Next actions

Verify the integrated 018 and 025 implementations, writer inventory and migration tail with T001–T002. Obtain the PM-assigned number before implementation. Repeat `/speckit-analyze` on material changes. Follow the heavy pipeline for `/speckit-implement`. No additional product decision is required.
