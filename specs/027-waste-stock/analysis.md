# Specification Analysis Report — 027 Waste Reduces Stock

2026-12-19 · Branch `inv/6.4-waste-spec` · Provisional PM decisions A/A/A

## Result

No open CRITICAL, HIGH or MEDIUM consistency findings after remediation. **Owner confirmation remains outstanding for Q1–Q3.** These are working answers for planning, not an approval to implement. No production or implementation work was performed.

The read-only `speckit-analyze` pass followed task generation. The prerequisite check with `--json --require-spec --require-tasks --include-tasks` resolved this feature, its plan, tasks, research, data model, contracts and quickstart. The local Bash helpers used `get_feature_paths --no-persist` in memory to avoid writing shared Spec Kit metadata. No extension hooks were configured. The requested remediation and report followed the read-only pass.

Compared [spec](spec.md), [plan](plan.md), [tasks](tasks.md), [model](data-model.md) and [contract](contracts/waste.md) with constitution 1.1.1, lock order, pipeline, 018/025 at `d9d59a3b` and 026 at `76a80b4d`. Review covered duplication, ambiguity, missing cases, ordering, dependency semantics, constrained fields and governing principles.

## Findings and disposition

| ID | Severity | Location | Finding | Resolution |
|---|---|---|---|---|
| I1 | HIGH | FR-006, FR-026, plan §4 | Re-discarding a receipt against an unmatched deficit would decrement negative stock without applicable authority. | AC-FR-026.2 now refuses atomically under 025 FR-077. AC-FR-026.1 covers a proven settled share. T031 tests both. |
| I2 | HIGH | FR-033, FR-043, plan §§2–5 | Requiring Inventory on every cost leg conflicts with reclassification of previously consumed ingredients. | Use the actual original expense counterpart for reclassification. Preserve the separate 025 rounding contract for physical movements only. T019, T031, T038 and T042 cover the matrix. |
| A1 | HIGH | FR-033, FR-039, FR-042, FR-046 | Alternative policies and unspecified authority left distinguishable financial outcomes open. | Dated provisional choices, explicit permissions, separate replacement, both sent-share choices and stable refusals appear in the spec and contract. |
| C1 | HIGH | Acceptance sections and task trace | Anonymous cases and implicit results prevented deterministic test assignment. | Each story and FR case now carries a unique ID, Given/When/Then, HTTP outcome, KWD and stock expectation, with one named primary test. |
| I3 | MEDIUM | T004, T009, T012–T015 | Requiring all route assertions at schema creation would block their own implementations. | Run migration-only assertions first and stage remaining checks with setup, erasure, error mapping and route work. |
| U1 | MEDIUM | Stable refusal contract, FR-009 and FR-016 | Wrong-item mappings and mixed excluded lots lacked explicit inherited errors. | Added `400 UOM_ITEM_MISMATCH` and `409 BATCH_NO_ELIGIBLE_STOCK` to T005's refusal matrix. |
| U2 | MEDIUM | FR-055, T053 | Audit initiation and retrieval have different outcomes. | Test the actual asynchronous POST start followed by GET of completed findings. |

## Coverage summary

Ranges are inclusive. [The trace table](tasks.md#ac-to-test-traceability) gives the individual AC, primary test task and exact file. Entries below include supporting implementation and verification tasks.

| Requirement key | Covered | Task IDs | Evidence |
|---|---|---|---|
| FR-001–011 | Yes | T005, T015–T024 | Manual posting, location, availability, UOM and physical precision |
| FR-012–013 | Yes | T042, T044–T046 | Yield, aggregation and independent lines |
| FR-014–018 | Yes | T025–T029 | Batch eligibility, commitments, unknown and serial ownership |
| FR-019–031 | Yes | T006, T030–T036 | Parent entitlement, preview, physical shares, refunds, split and exclusions |
| FR-032–034 | Yes | T004, T011–T014, T019, T021–T022 | Exact cost, six charts and expense |
| FR-035–038 | Yes | T019, T022, T031, T033, T038–T039 | Auto-post, both signs, zero, original accounts and period |
| FR-039–041 | Yes | T009–T012, T037–T041 | Append-only correction and source restrictions |
| FR-042–044 | Yes | T042–T047 | Decisions, effective shares, rollback and acknowledgement |
| FR-045–049 | Yes | T005, T015–T017, T023, T030, T032–T034, T040, T046 | Scope, command identity and publication |
| FR-050 | Yes | T004, T010–T014, T023, T050 | Legacy cutover and compatibility |
| FR-051–055 | Yes | T048–T054 | Reporting, signed totals, export and audit |
| FR-056 | Yes | T004, T009–T013 | Protected history and privileged erasure |
| FR-057 | Yes | T008, T014, T024, T029, T035–T036, T041, T047, T054, T057 | Bilingual responsive workflows |
| FR-058–060 | Yes | T001–T003, T006–T007, T009, T015, T055–T058 | Lock barriers, failed transactions and integration inventory |
| SC-001–003, SC-007 | Yes | T018–T029 | Physical quantity, position, allocations and measured flour |
| SC-004–006 | Yes | T030–T036 | Equivalent refunds and zero net discarded stock |
| SC-008–009 | Yes | T019, T022, T031, T033, T038–T039 | Balanced entries and dedicated 5910 only |
| SC-010–012 | Yes | T004–T005, T009–T016, T037 | Replay, zero partial effects and legacy preservation |
| SC-013–014 | Yes | T048–T054 | Consistent readers and excluded adjustments |
| SC-015 | Yes | T042–T047 | Exactly-once ingredient demand |
| SC-016–017 | Yes | T003, T005–T007, T015–T016, T055–T056 | Tenant isolation and observed serial order |
| SC-018–020 | Yes | T008, T057 | Eight layouts and two timed acceptance trials |

## Constrained-field coverage

Every citation resolves to the [canonical model](data-model.md) and an implementing task. T012 applies the corresponding DDL and T009 verifies invariants.

| Field | Canonical section | Implementation | Consistency |
|---|---|---|---|
| `WasteLog.kind` | [WasteLog](data-model.md#wastelog) | T010 | Matches |
| `WasteLog.operationKey` | [WasteLog](data-model.md#wastelog) | T010 | Matches |
| `WasteLog.ordinal` | [WasteLog](data-model.md#wastelog) | T010 | Matches |
| `WasteLog.warehouseId` | [WasteLog](data-model.md#wastelog) | T010 | Matches |
| `WasteLog.branchId` | [WasteLog](data-model.md#wastelog) | T010 | Matches |
| `WasteLog.quantity` | [WasteLog](data-model.md#wastelog) | T010 | Matches |
| `WasteLog.physicalQuantity` | [WasteLog](data-model.md#wastelog) | T010 | Matches |
| `WasteLog.reason` | [WasteLog](data-model.md#wastelog) | T010 | Matches |
| `WasteLog.notes` | [WasteLog](data-model.md#wastelog) | T010 | Matches |
| `WasteLog.costAmount` | [WasteLog](data-model.md#wastelog) | T010 | Matches |
| `WasteLog.movementId` | [WasteLog](data-model.md#wastelog) | T010 | Matches |
| `WasteLog.reversesId` | [WasteLog](data-model.md#wastelog) | T010 | Matches |
| `WasteLog.replacementForId` | [WasteLog](data-model.md#wastelog) | T010 | Matches |
| `WasteLog.accountingState` | [WasteLog](data-model.md#wastelog) | T010 | Matches |
| `AccountingSettings.defaultWasteAccountId` | [Related evidence](data-model.md#related-evidence) | T011 | Matches |
| `SaleItem.disposition` | [Related evidence](data-model.md#related-evidence) | T011 | Matches |
| `Withdrawal.decision` | [Related evidence](data-model.md#related-evidence) | T011 | Matches |
| `WasteContribution.withdrawalId` | [Related evidence](data-model.md#related-evidence) | T011 | Matches |
| `WasteContribution.consumptionId` | [Related evidence](data-model.md#related-evidence) | T011 | Matches |
| `WasteContribution.share` | [Related evidence](data-model.md#related-evidence) | T011 | Matches |

## Metrics and next actions

- Requirements covered **80/80 (100%)**, comprising 60 functional requirements and 20 success criteria.
- **219/219** AC assignments, comprising 37 story cases and 182 FR cases. Six stories, 58 tasks, zero unmapped tasks and 20/20 constrained fields covered.
- Open ambiguity, duplicate, CRITICAL, HIGH and MEDIUM counts are all zero for the provisional design. No residual LOW findings.
- Principles I–VI have explicit design and verification steps. Principle VII requires owner confirmation before implementation. No waiver is recorded. The independent heavy plan critique, implemented dependency checks, PM migration allocation and all runtime gates remain future work.
- Record owner answers in [Clarifications](spec.md#clarifications). If any change, revise the affected artifacts and repeat `speckit-analyze` before `speckit-implement`. Traceability measures planned coverage only. No application tests were run.
