# Specification Analysis Report

Station 6.6 · 029 · 2026-12-19 · speckit-analyze

**2 open findings.** The [resolution table](critique.md#resolution) accounts for 17 findings. Fifteen are resolved in the design. Findings 1 and 8 require owner input. Implementation is blocked under Constitution VII.

## Scope and method

The Spec Kit prerequisite check with `--json --require-spec --require-tasks --include-tasks` resolved `specs/029-production-service-materials` and identified the data model, contracts and tasks. No extension hooks were configured. The read-only pass compared [spec](spec.md), [plan](plan.md), [tasks](tasks.md), [model](data-model.md), [production](contracts/production.md) and [services](contracts/services.md) with [Constitution 1.1.1](../../.specify/memory/constitution.md). The original owner table and critique prefix were checked against the inputs. This file records the result.

Checked duplication, ambiguity, missing behaviour, constitutional compliance, field and requirement coverage, and cross-document consistency. Compared proposed changes with the booking and workshop writers at `781dd629f77562bde791fde38ce20ae0b02c9ac0`, [lock order](../../docs/pospay/LOCK_ORDER.md), 018 and 025–028. The assessment covers design and test obligations only. No migrations, application tests or implementation gates ran.

## Findings

| ID | Category | Severity | Location | Summary | Recommendation |
|---|---|---|---|---|---|
| C1 | Constitution VII | Decision closed | [Decision boundary](spec.md#decision-boundary), FR-013, AC-049, T001 | Walid approved Q7 Shortage Option 2 (NON-DEFAULT) and Q8 Partial Refund Option 1 on 2026-12-26. | Refresh plan, tasks and analysis for the Q7 delta before implementation. |
| U1 | Interruption | Decision closed | AC-090, [Cancellation contract](contracts/services.md#cancellation-and-refund-after-use), T038/T042 | Walid approved Salon Interruption Option 3 (NON-DEFAULT) on 2026-12-26. | Refresh plan, tasks and analysis for the direct `arrived` cancellation delta before implementation. |

Owner input for C1/U1 is closed as of 2026-12-26; the implementation gate is not. Refresh `/speckit-plan`, `/speckit-tasks`, and `/speckit-analyze` for Q7 Shortage Option 2 and Salon Interruption Option 3 before implementation.

## Coverage summary

| Requirement key | Has task? | Task IDs | Notes |
|---|---|---|---|
| FR-001 | Yes | T009, T010, T011, T012, T013 | Method and sale selection |
| FR-002 | Yes | T009, T010, T011, T012 | Snapshot guards and split ownership |
| FR-003 | Yes | T014, T018, T020, T021 | Draft, cancellation and revision |
| FR-004 | Yes | T014, T018, T020 | Whole approval and authority |
| FR-005 | Yes | T007, T014, T015, T018 | Input precision and errors |
| FR-006 | Yes | T006, T012, T015, T019, T039, T041, T043 | Yield and typed disposal |
| FR-007 | Yes | T014, T018, T019, T020 | Single site and distribution |
| FR-008 | Yes | T007, T015, T019 | Physical identity and valuation |
| FR-009 | Yes | T015, T019 | Rounding and deficit settlement |
| FR-010 | Yes | T034, T036, T037 | Full recovery |
| FR-011 | Yes | T035, T036, T037 | Output survival and settled shares |
| FR-012 | Yes | T022, T025, T026, T027, T028 | Branch selection and independent holds |
| FR-013 | Yes | T022, T024, T026, T027, T028 | Shortage and races |
| FR-014 | Yes | T022, T023, T026, T027 | Moves, mutations and deletion |
| FR-015 | Yes | T029, T031, T033 | Actuals and override grants |
| FR-016 | Yes | T007, T029, T031, T032 | Eligibility and completion |
| FR-017 | Yes | T006, T030, T031, T032 | Both invoice paths and exact labour links |
| FR-018 | Yes | T038, T040, T041, T042 | Refund, interruption and duplicate prevention |
| FR-019 | Yes | T007, T038, T041, T042 | Original entitlement and priority |
| FR-020 | Yes | T039, T041, T042 | Posting and rollback |
| FR-021 | Yes | T003, T004, T005, T006, T008, T043, T044, T045 | Historical scope and erasure |
| FR-022 | Yes | T003, T007, T008, T016, T017, T020 | Lock order and durable replay |
| FR-023 | Yes | T039, T043, T044, T045 | Reconciliation and layouts |
| SC-001 | Yes | T010, T012, T046 | Sale depletion |
| SC-002 | Yes | T015, T019, T034, T036, T046 | Cost conservation |
| SC-003 | Yes | T022, T024, T026, T046 | Reservation isolation |
| SC-004 | Yes | T029, T030, T032, T046 | Unique completion |
| SC-005 | Yes | T038, T039, T041, T046 | Recovery and waste |
| SC-006 | Yes | T003, T016, T044, T045, T046 | Scope, replay and UI |

All six stories have independent tests. T001, T002 and T047 cover shared prerequisites, integration and delivery across the stories. T003 and T004 establish cross-cutting isolation and upgrade evidence. T044 starts before UI changes. Shared writers are serialised and integrated fixtures rerun when dependent phases land.

## Constrained-field coverage

Each group lists the exact fields cited by the implementing task. Locations refer to the canonical definition and checklist line respectively. No test-only citations counted.

| Fields | Canonical location | Implementing task | Consistency |
|---|---|---|---|
| `Evidence.tenant_id`, `Evidence.source`, `Evidence.actor`, `Evidence.command` | data-model.md L11 | T005 (L22) | Scope rules match |
| `Item.method`, `Demand.method` | data-model.md L12 | T005 (L22) | Method rules match |
| `Order.warehouse`, `Order.output`, `Order.origin`, `Order.state`, `Order.version` | data-model.md L13 | T005 (L22) | Order rules match |
| `Order.expected`, `Order.good`, `Order.receipt`, `Order.reversal` | data-model.md L14 | T005 (L22) | Yield rules match |
| `Input.role`, `Input.material`, `Input.measure`, `Input.reason` | data-model.md L15 | T005 (L22) | Inputs rules match |
| `Share.quantity`, `Share.physical`, `Share.financial`, `Share.posting` | data-model.md L16 | T006 (L23) | Allocation rules match |
| `Default.service`, `Default.material`, `Default.measure`, `Default.version` | data-model.md L17 | T006 (L23) | Defaults rules match |
| `Visit.owner`, `Visit.service`, `Visit.warehouse`, `Visit.snapshot`, `Visit.state` | data-model.md L18 | T006 (L23) | Occurrence rules match |
| `Hold.owner`, `Hold.quantity`, `Hold.state` | data-model.md L19 | T006 (L23) | Reservation rules match |
| `Use.actual`, `Use.reason`, `Use.issue`, `Use.performer` | data-model.md L20 | T006 (L23) | Use rules match |
| `Disposition.owner`, `Disposition.returned`, `Disposition.lost`, `Disposition.evidence` | data-model.md L21 | T006 (L23) | Disposition rules match |
| `Evidence.site`, `Evidence.branch` | data-model.md L22 | T005 (L22) | History rules match |
| `Command.key`, `Command.operationScope`, `Command.fingerprint`, `Command.result` | data-model.md L23 | T005 (L22) | Replay rules match |
| `Demand.recipe` | data-model.md L24 | T005 (L22) | Revision rules match |
| `Visit.id`, `Visit.origin`, `SaleItem.occurrenceId`, `SaleItem.originalLine` | data-model.md L25 | T006 (L23) | Billing rules match |
| `Source.retiredAt` | data-model.md L26 | T006 (L23) | Retention rules match |
| `WasteLog.kind`, `WasteLog.source` | data-model.md L27 | T006 (L23) | Waste rules match |

## Cross-checks

- A 24-unit receipt costing KWD 10.000 carries 10.008 at 0.417 per unit. Matching a 9.600 provisional deficit adds 0.400 ordinary COGS and 0.008 separate settlement. Only physical D credits 5910. AC-072 through AC-075 cover matching and reversal refusal.
- For AC-086 the half-quantity claim against A 4.001 and V 4.002 takes 2.001 plus a 0.001 difference, leaving 2.000 of loss. Lot order cannot change the split. The AC-049 halves each refund exactly 7.500 on the existing quantity path.
- Booking and job paths lock staff keys before users and users before appointments. Both invoice routes share a four-state decision table and an immutable line link. A cancelled job's voided sale rejects a further return in AC-048.
- Principles I–VI have corresponding design controls and tasks. Principle VII remains open for the required `/speckit-plan`, `/speckit-tasks`, and `/speckit-analyze` refresh following Walid's 2026-12-26 owner decisions. No other contradictions, unresolved field references, missing test citations or independent duplication findings were identified.

## Metrics

| Measure | Result |
|---|---|
| Requirements | 29 (23 functional and 6 buildable success criteria) |
| Tasks | 47, unmapped 0 |
| Requirement coverage | 29/29 (100%) |
| Acceptance scenarios cited in test tasks | 90/90 |
| Constrained fields cited by implementing tasks | 57/57, conflicts 0 |
| Ambiguities | 2 findings covering three outstanding decisions |
| Duplications | 0 |
| Open by severity | 1 critical, 1 high, 0 medium, 0 low |

## Next actions

The three dated owner decisions are recorded in the 2026-12-26 addendum below; reconcile affected cases/contracts and rerun `/speckit-plan`, `/speckit-tasks`, and `/speckit-analyze` before `/speckit-implement`. Preserve independent migration, review and delivery gates.

## 2026-12-26 owner decision addendum

- **Q7 Shortage — Option 2 (NON-DEFAULT):** Confirm the appointment, reserve only available stock, and record a pending shortage deficit alert for manager replenishment before execution (e.g., reserve 40 ml and alert for 60 ml missing).
- **Q8 Partial Refund — Option 1:** Resolve the whole service occurrence’s material disposition once at the first accepted linked quantity refund; do not duplicate the 5100 to 5500 reclassification on subsequent refunds.
- **Salon Interruption — Option 3 (NON-DEFAULT):** Allow direct cancellation after `arrived`, returning 100% of reserved materials to stock by default; log any wasted or consumed portion manually later via 027.

Refresh `/speckit-plan`, `/speckit-tasks`, and `/speckit-analyze` for Q7 Shortage Option 2 and Salon Interruption Option 3 before implementation.
