# Specification Analysis Report

**2026-12-19** · Static review of [spec](../spec.md), [plan](../plan.md), [model](../data-model.md), both contracts and [tasks](../tasks.md). **HOLD** before implementation.

**2026-12-20 · T001 reassessment.** The [owner (card)](../spec.md#session-2026-12-20) selected A on D1–D5. The PM reviewed the plan and conditionally approved its direction. The lead reran read-only `/speckit-analyze` after the corrections on base `6765e6a8`. Prerequisites resolved the existing spec, plan, tasks and supporting documents. The original findings below are historical. After reviewing the corrections and analysis on 2026-12-20, the PM approved the documents and closed C1 and T001.

- A1: Calendar-day deductions and per-shift rounding agree across FR-004–005, T009–T016 and the journey (0.084 for two shifts versus 0.083 for one).
- A2: T017–T022 cover bank exclusion. T023–T024 and T027 distinguish invalid settings, explicit OFF, ON zero and ON nonzero. Cancellation follows frozen evidence. The combined example balances at 309.250 KWD with 285.250 net.
- A3: T031 distinguishes zero Basic from a zero award at 590.000 with Basic 300.000. A raise before 620.000 leaves the award at 2.000, not 1.000.
- No new constitutional conflicts or unresolved field citations. PDFKit remains conditional on T038 proof. This is document analysis, not execution evidence.

| ID | Category | Severity | Location | Original finding | Decision or remaining gate |
|---|---|---|---|---|---|
| C1 | Governance | CRITICAL | Constitution VII, plan | Policy answers must precede an approved plan. These are conditional drafts. | Closed 2026-12-20: the PM approved the reconciled plan after analysis. |
| A1 | Policy | HIGH | D1–D2, calculation | Day eligibility and overtime divisor change net pay. | Use [D1–D2](../spec.md#session-2026-12-20) for calendar-day reductions and per-shift overtime rounding. |
| A2 | Policy | HIGH | D3–D4, operations | Payroll ownership affects bank availability and switch-away. The draft journey expects posting. | Reserve on submission only. Reject stale drafts after separate payment and require refresh. Check 11 requires balanced posting when ON and a recorded skip reason for explicit OFF. |
| A3 | Policy | HIGH | D5, research R6 | Live pricing precedes month-end salary selection. | Freeze profile Basic, including explicit zero, at the first eligible salary-multiple calculation each pool month. |

## Coverage summary

| Requirement key | Covered | Task IDs | Evidence |
|---|---|---|---|
| FR-001, SC-004 | Yes | T004–T008, T036–T040 | Tenant, permission, personal and replay boundaries |
| FR-002, FR-003 | Yes | T009, T011, T013, T015–T016 | Roster and complete period replacement |
| FR-004, FR-005 | Yes | T009–T014, T016, T024–T025 | Review, conversion and protection |
| FR-006, FR-007 | Yes | T017–T022, T028 | One settlement owner |
| FR-008, SC-001 | Yes | T010, T014–T015, T024, T040 | Exact reconciliation and journey |
| FR-009 | Yes | T024–T026, T028 | Recovery and reversal |
| FR-010, FR-011, SC-002 | Yes | T005, T008, T018, T023–T029, T040 | Atomic retry, ledger and races |
| FR-012, SC-003 | Yes | T010, T017, T030–T035, T040 | Precision, plan and immutable earnings |
| FR-013 | Yes | T036–T039 | Submitted PDF |
| FR-014, SC-005 | Yes | T012, T016, T022, T029, T035, T037–T040 | Both directions and document parity |

## Constrained-field coverage

| Fields | Canonical location | Implementing tasks | Consistency |
|---|---|---|---|
| `Run.branchId`, `Run.reviewVersion`, `Slip.period` | [Run and slip](../data-model.md#run-and-slip) | T006, T015 | Filter independent of live key |
| `Slip.evidence`, `Slip.amounts`, `Run.posting` | [Run and slip](../data-model.md#run-and-slip) | T006, T013–T014, T027 | Frozen exact amounts |
| `Allocation.identity`, `Allocation.amounts`, `Allocation.releasedAt` | [Commission and recovery](../data-model.md#commission-and-recovery) | T006, T020 | One active allocation per edition |
| `Recovery.identity`, `Recovery.reversedAt`, `Pool.salaryBasis` | [Commission and recovery](../data-model.md#commission-and-recovery) | T006, T026, T034 | Historical rows preserved |

## Constitution alignment and metrics

I–VI have planned controls in [Constitution Check](../plan.md#constitution-check) and T004–T041. VII passed the planning gate on 2026-12-20. The lead commits, PM assigns migrations and merges. Require independent cross-family review, debate, up to three local rounds unless authorised, GitHub Codex review and green CI. Only the `pospay` remote is permitted. No production changes or secrets. Ops performs the read-only post-merge checks.
Five stories, 14 FRs and five verifiable SCs. 19/19 mapped (100%), 41 tasks, 12/12 field citations, zero open policy questions, zero duplicate requirements, zero critical inconsistencies in the revised plan. No unmapped tasks. T001–T003 and T040–T041 cover shared prerequisites and verification. Coverage counts measure planning only.

## Next actions

The PM accepted the read-only T002 inventory on 2026-12-20. Keep T003–T005 on **HOLD** until the PM confirms the documentation merge and releases the reserved files for a separate implementation branch based on verified `pospay/main`. No tests have been written or run for this slice.
