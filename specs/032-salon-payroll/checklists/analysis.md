# Specification Analysis Report

**2026-12-19** · Static review of [spec](../spec.md), [plan](../plan.md), [model](../data-model.md), both contracts and [tasks](../tasks.md). **HOLD** before implementation.

| ID | Category | Severity | Location | Finding | Recommendation |
|---|---|---|---|---|---|
| C1 | Governance | CRITICAL | Constitution VII, plan | Policy answers must precede an approved plan. These are conditional drafts. | Complete T001 and repeat planning and analysis. |
| A1 | Policy | HIGH | D1–D2, calculation | Day eligibility and overtime divisor change net pay. | Ratify the examples or replace their expected values throughout. |
| A2 | Policy | HIGH | D3–D4, operations | Payroll ownership affects bank availability and switch-away. The draft journey expects posting. | Confirm allocation timing and explicit OFF behaviour. |
| A3 | Policy | HIGH | D5, research R6 | Live pricing precedes month-end salary selection. | Confirm the freeze point before enabling Q3. |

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

I–VI have planned controls in [Constitution Check](../plan.md#constitution-check) and T004–T041. VII is open. The lead commits, PM assigns migrations and merges. Require independent cross-family review, debate, up to three local rounds unless authorised, GitHub Codex review and green CI. Only the `pospay` remote is permitted. No production changes or secrets. Ops performs the read-only post-merge checks.
Five stories, 14 FRs and five verifiable SCs. 19/19 mapped (100%), 41 tasks, 12/12 field citations, five open policy questions, zero duplicate requirements, one critical issue. No unmapped tasks. T001–T003 and T040–T041 cover shared prerequisites and verification. Coverage counts measure planning only.

## Next actions

Resolve D1–D5 through the PM, record dated provenance, rerun `/speckit-clarify`, `/speckit-plan`, `/speckit-tasks` and `/speckit-analyze`. Clear C1 before `/speckit-implement`.
