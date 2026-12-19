# Specification Analysis Report

**028 FIFO COGS · 2026-12-19 · Conditional draft**

The three documents agree on the PM picks. **Implementation remains on hold** for owner confirmation, the 025 contract change and alignment with the confirmed 027 draft. Coverage here means planned tests and code paths. No implementation tests, migration, UI checks, pipeline gates or independent plan critique ran in this documentation pass.

## Scope and method

Applied `speckit-analyze` to [spec.md](spec.md), [plan.md](plan.md) and [tasks.md](tasks.md) under Constitution 1.1.1. The repository prerequisite check used `--json --require-spec --require-tasks --include-tasks` with the resolver's `--no-persist` option in memory to avoid writing `.specify/feature.json`. It resolved `specs/028-fifo-cogs` with `tasks.md` available. No extension hooks or optional 028 data model were present. Field citation checks therefore do not apply. Reviewed the embedded plan schema against spec §7.

Compared 018, 025 and 026 on `pospay/main` at `dd8db729c79f393e3382f94ef127fa62810d3ee7`, the separate pending 027 worktree in spec §1.1, project instructions, lock order and pipeline. Checked duplication, ambiguity, missing behaviour, constitution alignment, coverage, ordering and conflicting terminology. The read-only analysis and requested edits were separate steps. Rechecked the remediated artifacts.

## Findings and disposition

| ID | Category | Severity at discovery | Location | Finding and disposition |
| --- | --- | --- | --- | --- |
| I1 | Inconsistency | HIGH | Spec Clarifications, §§14–16, plan entry, T001 | Competing options and stale readiness text could imply approval. Replaced with dated PM picks, conditional plan status and explicit owner gate. |
| I2 | Accounting | HIGH | Spec §§3.8, 8.4, FR-044–046, T006/T012/T021–022 | A second movement pair would violate 025. Separated the signed residual, economic identity, original accounts, partial release, replay and rollback. Approval of the extension remains external. |
| U1 | Underspecification | HIGH | Spec §3.9, FR-026–027, FR-063, T008/T020–025 | Supplier credit, actual depletion and historical rounding could diverge. Defined signed PPV, zero and suppression, additive setup, refusals, saved-account inverse and independent rounding bridge. |
| U2 | Underspecification | HIGH | Spec §§3.6–3.8, FR-022–023, FR-043–047, T007/T008/T012 | Restock priority, void ownership and released settlement shares needed distinct treatment. Specified original intervals, current return position, live draw bounds, release before cancellation and single rematch. |
| C1 | Coverage | HIGH | Tasks AC-to-test matrix and table below | Mapped each story and FR example to test files and implementation. Separated cross-story supplier, waste, rounding and contention fixtures. |
| A1 | Ambiguity | MEDIUM | Spec §2.2, §§4–5 and §11 | Some examples relied on unstated quantities, outcomes or alternative errors. Added explicit HTTP observations, financial oracles, route-specific refusals and zero-effect assertions. |
| I3 | Integration | MEDIUM | Spec §9, FR-066, plan Phases 3–5, T013–015/T019/T030 | Clarified 11c.2 placement, implicit lock ordering, scope before aggregates, company audit grants and no batch cost projection. |

All listed documentation findings are addressed. No open CRITICAL, HIGH, MEDIUM or LOW document findings. External approvals below are outstanding. No work in another station is claimed.

## Accounting checks

- Q1 matched Inventory before correction is `−Vp + Va − (Aa − Ap)`. Only the signed residual remains. In the 24-piece 9.600 to 10.000 KWD case the receipt credits 5910 by 0.008 and the separate adjustment debits 5910 by 0.008. Incremental sale COGS is 0.400. PPV is zero. With equal non-zero differences both physical pairs remain and no correction exists.
- Q3 historical reversal, PPV and residual sum to `−Vh − (Af − Ah) − [(Vf − Af) − (Vh − Ah)] = −Vf`. For C replaced by C− this removes 10.992 KWD, preserves supplier credit 10.000 and charges PPV 1.000. Historical 5910 debit 0.008 and residual credit 0.016 remain separately identifiable.
- Independent integer checks covered 1,536 combinations of eight historical and eight replacement amounts (0, 1, 6000, 9600, 9992, 9996, 10000 and 11000 fils) and prefix quantities 1–24. Both signed identities held. The 9.996 fixture splits into A/V 0.417/0.418 and 9.579/9.590. The 9.992 fixture splits into 0.416/0.416 and 9.576/9.568. These checks establish arithmetic only.

## Coverage Summary Table

[The task matrix](tasks.md#ac-to-test-matrix) names every acceptance ID. Each test task identifies its suite path. Shared entry and exit tasks T001, T032 and T033 apply to every row.

| Requirement key | Has task? | Test tasks | Implementation tasks | Scope |
| --- | --- | --- | --- | --- |
| FR-001 | Yes | T014 | T016, T019 | Tenant and warehouse ownership (2 ACs) |
| FR-002 | Yes | T003 | T016, T017 | FIFO opening (3 ACs) |
| FR-003 | Yes | T004 | T018, T025 | Exact receipt layers (3 ACs) |
| FR-004 | Yes | T004 | T019, T025 | Receipt and invoice ownership (4 ACs) |
| FR-005 | Yes | T004 | T018, T019 | Deterministic acquisition order (2 ACs) |
| FR-006 | Yes | T004 | T018, T019 | Base units and physical precision (3 ACs) |
| FR-007 | Yes | T005 | T018, T019 | Zero cost and missing evidence (2 ACs) |
| FR-008 | Yes | T004 | T019, T024, T026 | Non-physical operations (3 ACs) |
| FR-009 | Yes | T005 | T018, T026 | Oldest available financial layer (2 ACs) |
| FR-010 | Yes | T005 | T019, T026 | Complete movement allocation (2 ACs) |
| FR-011 | Yes | T005 | T018, T026 | Repeated item lines (2 ACs) |
| FR-012 | Yes | T005 | T026, T030 | Immutable sale cost (2 ACs) |
| FR-013 | Yes | T005 | T019, T026 | POS checkout and offline submission (3 ACs) |
| FR-014 | Yes | T005 | T026 | Layaway and sales-order fulfilment (3 ACs) |
| FR-015 | Yes | T005 | T026, T028 | Restaurant product settlement (3 ACs) |
| FR-016 | Yes | T005 | T028 | Recipe consumption (3 ACs) |
| FR-017 | Yes | T005, T007 | T023, T026, T028 | Split invoices (4 ACs) |
| FR-018 | Yes | T005 | T021, T028 | Work-order parts and WIP (3 ACs) |
| FR-019 | Yes | T005 | T026 | Excluded commercial lines (2 ACs) |
| FR-020 | Yes | T007 | T023, T026 | Original customer cost entitlement (2 ACs) |
| FR-021 | Yes | T007 | T023, T026 | Historical return quantity and unit (3 ACs) |
| FR-022 | Yes | T007 | T018, T023, T026 | Restored layer position (3 ACs) |
| FR-023 | Yes | T002, T007, T008 | T018, T023, T025, T026 | Partial and out-of-order compensation (4 ACs) |
| FR-024 | Yes | T007, T008 | T023, T025, T026 | Customer return previews (2 ACs) |
| FR-025 | Yes | T007, T009 | T023, T026, T027 | Physical batch and serial restoration (3 ACs) |
| FR-026 | Yes | T008 | T016, T020, T021, T023, T025, T031 | Supplier returns (14 ACs) |
| FR-027 | Yes | T008 | T021, T023, T025 | Purchase cancellation and eligible deletion (6 ACs) |
| FR-028 | Yes | T010 | T021, T028 | Standalone waste (3 ACs) |
| FR-029 | Yes | T010 | T023, T026, T028 | Customer return as waste (4 ACs) |
| FR-030 | Yes | T010 | T023, T028 | Waste corrections (3 ACs) |
| FR-031 | Yes | T010 | T021, T028 | Kitchen consumption ownership (4 ACs) |
| FR-032 | Yes | T004 | T019, T024 | Manual and bulk stock adjustments (4 ACs) |
| FR-033 | Yes | T004 | T019, T024 | Stock takes (3 ACs) |
| FR-034 | Yes | T011 | T019, T029 | Transfer approval and shipment (3 ACs) |
| FR-035 | Yes | T011 | T018, T029 | Transfer destination (3 ACs) |
| FR-036 | Yes | T011 | T021, T029 | Transfer loss (3 ACs) |
| FR-037 | Yes | T011 | T023, T029 | Transfer reversal (3 ACs) |
| FR-038 | Yes | T009 | T018, T027 | Independent physical and financial allocation (3 ACs) |
| FR-039 | Yes | T009 | T019, T027 | Batch eligibility and serial identity (3 ACs) |
| FR-040 | Yes | T009 | T019, T027 | Reclassification without valuation (2 ACs) |
| FR-041 | Yes | T012 | T019, T022, T026 | Negative-stock authority (4 ACs) |
| FR-042 | Yes | T012 | T016, T022 | Explicit deficit allocations (3 ACs) |
| FR-043 | Yes | T012, T015 | T019, T022 | Oldest deficit settlement (3 ACs) |
| FR-044 | Yes | T012 | T021, T022 | Late acquisition cost (4 ACs) |
| FR-045 | Yes | T006, T012 | T021, T022 | Non-zero late valuation residual (10 ACs) |
| FR-046 | Yes | T010, T012 | T022, T023, T026, T028 | Customer compensation against deficits (7 ACs) |
| FR-047 | Yes | T008, T012 | T022, T023, T025 | Supplier compensation against settled supply (3 ACs) |
| FR-048 | Yes | T002, T006 | T018, T021 | Exact cumulative cost allocation (3 ACs) |
| FR-049 | Yes | T006 | T019, T021 | One movement-level rounding owner (3 ACs) |
| FR-050 | Yes | T006 | T020, T021 | Dedicated account validation (5 ACs) |
| FR-051 | Yes | T006 | T018, T021 | Both signs of stock rounding (3 ACs) |
| FR-052 | Yes | T006 | T021, T025, T026 | Ordinary posting and rounding independence (4 ACs) |
| FR-053 | Yes | T006 | T021, T023 | Historical account identity (3 ACs) |
| FR-054 | Yes | T002, T006 | T018, T021 | Currency precision (3 ACs) |
| FR-055 | Yes | T014 | T019, T021 | Atomic business posting (3 ACs) |
| FR-056 | Yes | T014 | T019, T025, T026 | Replay and duplicate prevention (4 ACs) |
| FR-057 | Yes | T015 | T019, T026, T028 | Concurrent consumption (4 ACs) |
| FR-058 | Yes | T004, T014 | T019, T026, T029 | Reservation integrity (3 ACs) |
| FR-059 | Yes | T014 | T019, T025, T026 | Read-only valuation evidence (4 ACs) |
| FR-060 | Yes | T003, T014 | T016, T017, T030 | Immutable financial history (3 ACs) |
| FR-061 | Yes | T013 | T030, T031 | Remaining inventory value (4 ACs) |
| FR-062 | Yes | T013 | T030, T031 | Historical profitability (3 ACs) |
| FR-063 | Yes | T013 | T021, T030, T031 | Financial statement classification (5 ACs) |
| FR-064 | Yes | T013 | T030, T031 | Layer traceability (3 ACs) |
| FR-065 | Yes | T013 | T030 | Independent reconciliation (6 ACs) |
| FR-066 | Yes | T013, T014 | T019, T030, T031 | Cost permissions and branch scope (6 ACs) |
| FR-067 | Yes | T013 | T030, T031 | Export integrity (3 ACs) |
| FR-068 | Yes | T013, T015 | T030, T031 | Arabic and English presentation (3 ACs) |
| FR-069 | Yes | T003 | T016, T017 | Cutover valuation source (4 ACs) |
| FR-070 | Yes | T003, T012 | T016, T017, T022 | Zero and negative openings (4 ACs) |
| FR-071 | Yes | T003, T007 | T017, T023, T026 | Historical documents and pre-FIFO returns (4 ACs) |
| FR-072 | Yes | T003, T015 | T016, T017, T019 | Safe activation and idempotence (3 ACs) |
| FR-073 | Yes | T003 | T016, T017 | Tenant erasure and historical preservation (2 ACs) |
| SC-001 | Yes | T005, T014 | T018, T019, T026 | Issue quantity conservation |
| SC-002 | Yes | T005 | T018, T026, T028 | F across sale channels |
| SC-003 | Yes | T002, T006 | T018, T021 | C partition invariance |
| SC-004 | Yes | T006, T010 | T021, T028 | Full disposal reconciliation |
| SC-005 | Yes | T006 | T019, T021 | Movement cardinality |
| SC-006 | Yes | T006, T008 | T020, T021 | Dedicated 5910 |
| SC-007 | Yes | T007, T012 | T022, T023, T026 | Historical effective reversal |
| SC-008 | Yes | T010 | T023, T028 | Waste return ownership |
| SC-009 | Yes | T002, T007, T008 | T018, T023 | Smaller-side allocation |
| SC-010 | Yes | T009 | T019, T027 | FEFO independence |
| SC-011 | Yes | T011 | T029 | Transit and loss |
| SC-012 | Yes | T005, T010 | T026, T028 | Recipes and WIP |
| SC-013 | Yes | T012 | T021, T022 | Settlement trace and period |
| SC-014 | Yes | T009, T012 | T019, T022, T027 | Authority and exclusions |
| SC-015 | Yes | T003, T015 | T016, T017 | Opening idempotence |
| SC-016 | Yes | T003, T007 | T016, T017, T023 | Legacy preservation |
| SC-017 | Yes | T005, T013 | T026, T030 | Historical profitability |
| SC-018 | Yes | T013 | T030 | Signed discrepancy detection |
| SC-019 | Yes | T006, T014 | T019, T021 | Rollback |
| SC-020 | Yes | T015 | T019, T022, T023 | Serial outcomes |
| SC-021 | Yes | T003, T013, T014 | T016, T019, T030 | Isolation |
| SC-022 | Yes | T013, T015 | T030, T031 | Export precision and responsive UI |
| SC-023 | Yes | T008, T012, T013 | T020, T021, T023, T025, T030 | Exclusive PPV classification |
| SC-024 | Yes | T006, T008, T012 | T016, T021, T022, T023 | Residual uniqueness and replay |

## Constitution alignment and metrics

- I–VI have explicit controls and tests in the plan. VII requires confirmed decisions before plan acceptance. This draft cannot be treated as an approved plan or implementation brief. No waiver requested.
- 73 functional requirements and 24 buildable success criteria give **97/97 covered (100%)**. All nine stories and **299/299** distinct numbered ACs have test and implementation links. The AC denominator excludes examples without a numbered ID. T002, T006, T014 and T015 also cover the shared matrices in §§6, 9 and 13.
- 33 tasks, zero unmapped. No duplicate AC IDs, missing Given/When/Then markers, unknown refusal codes in numbered ACs, dangling task references or missing task paths. Remaining ambiguity count 0, duplication count 0, critical count 0. No optional constrained fields to cite.

## Next actions

1. Confirm Q1-A and its monetary-only correction, Q2-A and Q3-A including the dedicated PPV expense (proposed 5920). Record dated owner decisions in the specification.
2. Align 025's posting contract with both residual cases and confirm 027 waste behaviour. Preserve dedicated 5910 without fallback. Validate paths against the integrated implementation head.
3. Lead updates the conditional artifacts as needed, runs `/speckit-analyze` again after changes and completes the required heavy plan critique before `/speckit-implement`.
