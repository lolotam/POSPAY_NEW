# Specification Analysis Report

**028 FIFO COGS · Station 6.5 · 2026-12-19 · Conditional draft**

All 19 findings from [the stage 3 critique](critique.md) have proposed resolutions in the specification, plan and task backlog. **T001 remains closed.** The Clarifications text is unchanged and marked **PENDING OWNER CONFIRMATION**. [OQ-01](spec.md#open-questions-for-owner) is the only new decision. The analysis covers design and planned tests. It grants no approval to implement or migrate.

## Scope and method

Ran the `speckit-analyze` workflow on [spec.md](spec.md), [plan.md](plan.md) and [tasks.md](tasks.md) against Constitution 1.1.1. The repository prerequisite script ran with `--json --require-spec --require-tasks --include-tasks` and the resolver's `--no-persist` option applied in memory. It resolved `specs/028-fifo-cogs` with `tasks.md` available. No extension hooks or optional `data-model.md` were present. Constrained-field citation checks do not apply. Compared plan Phase 2 to spec §7 and the implementation tasks.

The baseline is `pospay/main` at `dd8db729c79f393e3382f94ef127fa62810d3ee7`. The local `main` points to an older upstream snapshot. The worktree matches the remote-tracking baseline for source and binding 018, 025 and 026. Reviewed the pending 027 worktree named in §1.1, including T044–T046. Verified current writers, account helpers, locking and report readers against source. Planned dependencies still require integration verification.

Checked duplication, ambiguity, underspecification, terminology, conflicting requirements, task order, constitutional controls, story actions, acceptance IDs, refusal codes and buildable success criteria. The findings below retain original severity for traceability. No additional unresolved document defects were identified.

## Findings and disposition

| ID | Category | Original severity | Revised location | Resolution and verification |
| --- | --- | --- | --- | --- |
| F01 | Compensation | Critical | §§3.6, 3.8, FR-046 | Bound original, provisional and actual pools independently. Preserve parent FR-082 and reconcile its signed difference. T007/T012 test both signs, partial releases and exhaustion. |
| F02 | Conservation | Critical | §3.9, FR-026.15 | Consume only surviving intervals. For the direct 23-piece return reconcile the one-fil precision credit through 025. T008 covers direct, substituted and mixed shares. |
| F03 | Commercial entitlement | Critical | §3.9, FR-023.5 | Track K, Ah and Af independently. T008 checks every voucher after cancellation, replacement and final exhaustion. |
| F04 | Paired waste | Critical | §3.8, FR-029.5 | Preserve both historical physical legs. Invert released residuals and clear the disposal difference through 025. T010 verifies suppression, both signs and rollback. |
| F05 | Opening value | Critical | FR-069, plan Phase 2 | Reconstruct item totals, isolate transit and fixed exposures, then allocate A/V by ordered warehouse prefixes. T003 checks fractional transfers and GL ties. |
| F06 | Purchase timing | Critical | §3.4.1, FR-004 | Invoice owns ordinary Inventory and payable. Physical owner posts D. T004/T008 verify billed and unbilled balances through undo. |
| F07 | Split cost | High | §1.2, FR-017 | Supersede 018 cost freeze prospectively, preserve v1 evidence, bind v2 cost at issue. T005/T007 test intervening depletion and replacement. |
| F08 | Kitchen coverage | High | FR-031, T028 | Include individual withdrawal, whole cancellation, both bill paths, retained consumption, offline replay and acknowledgement. T010 proves one ingredient recognition. |
| F09 | Cost ownership | High | FR-014, FR-018 | Fulfilment invoice owns cost. Only proven live WIP enters release. T005 covers payment, suppression and reversal. |
| F10 | Posting trigger | High | FR-050, FR-052 | Positive cost triggers both sale paths independently of revenue. T005/T006 cover free items, gift cards and mandatory distinct accounts. |
| F11 | Money inputs | High | §3.10, T021/T025 | Supply exact components through GL without reconstruction, numeric coercion or purchase COGS fallback. T006/T008 cover tax and precision. |
| F12 | Voucher lifecycle | High | §3.10, FR-046.9 | Separate Q1 adjustments, residuals and inverses. W16 owns K and P together. T008/T012 verify retry and open-period reversal without blanket overlap. |
| F13 | Permissions | High | §9.1, plan Phase 2 | Serialize on stock keys, read immutable evidence with SELECT. T003/T014 verify operational posting, forced RLS and denial of mutation and truncate. |
| F14 | Lock order | High | §§9.2–9.3, plan Phase 3 | Require 025 settings-first edits and conflicting year locks on both closure paths. T015 races remapping and closing against posting and undo. |
| F15 | Activation | High | FR-070–072 | Preserve draw and match provenance. Separate scoped preflight, drained SQL migration and compatible restart. T003/T015 cover both sale orders. |
| F16 | Branch history | High | FR-066, §7 | Stamp all financial events and retain both ends. T013/T014 check reassignment, unassigned scope, links and replay under tenant RLS. |
| F17 | Report inputs | High | FR-062, T030/T031 | Both service reports separate issued cost, WIP and billed amounts. T013 expects 34.000 profit from 48.000 billed less 14.000 cost. |
| F18 | Export precision | Medium | FR-067, T031 | Carry decimal text to shared client exporter. T013/T015 inspect actual CSV and XLSX values and formats across report pages. |
| F19 | Precedence | Medium | §§1.2, 3.8, FR-027 | Distinguish zero before void from 24 after. Apply 025 Q3 and FR-061 to eligible unpaid pending deletion with source safeguards. T008/T012. |

## Independent arithmetic checks

- Checked 1,536 combinations of original and actual totals drawn from 0, 1, 6000, 9600, 9992, 9996, 10000 and 11000 fils over 24 units, with every prefix from 1 to 24. Bigint half-up checks verified the settlement, bounded return, paired disposal and supplier Inventory identities. This is arithmetic verification, independent of future application tests.
- The supplier Inventory change is `−K − P − (Vh − Ah) − E − ΔR = −Vf`. Checked every signed row in the cancellation example, including K 417 versus Ah 416. K, Ah and Af each exhaust 9,996 fils. Vh and Vf each exhaust 10,008. Net 5910 is zero.
- For 23 remaining units, prefix apportionment of 9,583/9,591 fils to 1.500 units assigns 625/626. The remaining 21.500 receive 8,958/8,965. Neither warehouse restarts the historical cursor.

## Coverage summary

[The task matrix](tasks.md#ac-to-test-matrix) assigns every story and acceptance ID. Test tasks name suite paths. T001, T032 and T033 apply across all rows. References to 027 T044–T046 are external dependency tasks.

| Requirement key | Has task? | Test tasks | Implementation tasks | Scope |
| --- | --- | --- | --- | --- |
| FR-001 | Yes | T014 | T016, T019 | Tenant and warehouse ownership (2 ACs) |
| FR-002 | Yes | T003 | T016, T017 | FIFO opening (3 ACs) |
| FR-003 | Yes | T004 | T018, T025 | Exact receipt layers (3 ACs) |
| FR-004 | Yes | T004 | T016, T019, T021, T025 | Receipt and invoice ownership (6 ACs) |
| FR-005 | Yes | T004 | T018, T019 | Deterministic acquisition order (2 ACs) |
| FR-006 | Yes | T004 | T018, T019 | Base units and physical precision (3 ACs) |
| FR-007 | Yes | T005 | T018, T019 | Zero cost and missing evidence (2 ACs) |
| FR-008 | Yes | T004 | T019, T024, T026 | Non-physical operations (3 ACs) |
| FR-009 | Yes | T005 | T018, T026 | Oldest available financial layer (2 ACs) |
| FR-010 | Yes | T005 | T019, T026 | Complete movement allocation (2 ACs) |
| FR-011 | Yes | T005 | T018, T026 | Repeated item lines (2 ACs) |
| FR-012 | Yes | T005 | T026, T030 | Immutable sale cost (2 ACs) |
| FR-013 | Yes | T005 | T019, T026 | POS checkout and offline submission (3 ACs) |
| FR-014 | Yes | T005 | T021, T026 | Layaway and sales-order fulfilment (4 ACs) |
| FR-015 | Yes | T005 | T026, T028 | Restaurant product settlement (3 ACs) |
| FR-016 | Yes | T005 | T028 | Recipe consumption (3 ACs) |
| FR-017 | Yes | T005, T007 | T016, T023, T026, T028 | Split invoices (5 ACs) |
| FR-018 | Yes | T005 | T021, T028 | Work-order parts and WIP (3 ACs) |
| FR-019 | Yes | T005 | T026 | Excluded commercial lines (2 ACs) |
| FR-020 | Yes | T007 | T023, T026 | Original customer cost entitlement (2 ACs) |
| FR-021 | Yes | T007 | T023, T026 | Historical return quantity and unit (3 ACs) |
| FR-022 | Yes | T007 | T018, T023, T026 | Restored layer position (3 ACs) |
| FR-023 | Yes | T002, T007, T008 | T018, T021, T023, T025, T026 | Partial and out-of-order compensation (5 ACs) |
| FR-024 | Yes | T007, T008 | T023, T025, T026 | Customer return previews (2 ACs) |
| FR-025 | Yes | T007, T009 | T023, T026, T027 | Physical batch and serial restoration (3 ACs) |
| FR-026 | Yes | T008 | T016, T020, T021, T023, T025, T031 | Supplier returns (15 ACs) |
| FR-027 | Yes | T008 | T021, T023, T025 | Purchase cancellation and eligible deletion (6 ACs) |
| FR-028 | Yes | T010 | T021, T028 | Standalone waste (3 ACs) |
| FR-029 | Yes | T010 | T021, T022, T023, T026, T028 | Customer return as waste (5 ACs) |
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
| FR-046 | Yes | T010, T012 | T021, T022, T023, T026, T028 | Customer compensation against deficits (9 ACs) |
| FR-047 | Yes | T008, T012 | T022, T023, T025 | Supplier compensation against settled supply (3 ACs) |
| FR-048 | Yes | T002, T006 | T018, T021 | Exact cumulative cost allocation (3 ACs) |
| FR-049 | Yes | T006 | T019, T021 | One movement-level rounding owner (3 ACs) |
| FR-050 | Yes | T006 | T020, T021 | Dedicated account validation (5 ACs) |
| FR-051 | Yes | T006 | T018, T021 | Both signs of stock rounding (3 ACs) |
| FR-052 | Yes | T005, T006 | T021, T025, T026 | Ordinary posting and rounding independence (6 ACs) |
| FR-053 | Yes | T006 | T021, T023 | Historical account identity (3 ACs) |
| FR-054 | Yes | T002, T006 | T018, T021 | Currency precision (3 ACs) |
| FR-055 | Yes | T014 | T019, T021 | Atomic business posting (3 ACs) |
| FR-056 | Yes | T014 | T019, T025, T026 | Replay and duplicate prevention (4 ACs) |
| FR-057 | Yes | T015 | T019, T026, T028 | Concurrent consumption (4 ACs) |
| FR-058 | Yes | T004, T014 | T019, T026, T029 | Reservation integrity (3 ACs) |
| FR-059 | Yes | T014 | T019, T025, T026 | Read-only valuation evidence (4 ACs) |
| FR-060 | Yes | T003, T014 | T016, T017, T030 | Immutable financial history (3 ACs) |
| FR-061 | Yes | T013 | T030, T031 | Remaining inventory value (4 ACs) |
| FR-062 | Yes | T013 | T030, T031 | Historical profitability (4 ACs) |
| FR-063 | Yes | T013 | T021, T030, T031 | Financial statement classification (5 ACs) |
| FR-064 | Yes | T013 | T030, T031 | Layer traceability (3 ACs) |
| FR-065 | Yes | T013 | T030 | Independent reconciliation (6 ACs) |
| FR-066 | Yes | T013, T014 | T016, T019, T030, T031 | Cost permissions and branch scope (7 ACs) |
| FR-067 | Yes | T013, T015 | T030, T031 | Export integrity (4 ACs) |
| FR-068 | Yes | T013, T015 | T030, T031 | Arabic and English presentation (3 ACs) |
| FR-069 | Yes | T003 | T016, T017 | Cutover valuation source (5 ACs) |
| FR-070 | Yes | T003, T012 | T016, T017, T022 | Zero and negative openings (5 ACs) |
| FR-071 | Yes | T003, T007 | T017, T023, T026 | Historical documents and pre-FIFO returns (4 ACs) |
| FR-072 | Yes | T003, T015 | T016, T017, T019 | Safe activation and idempotence (3 ACs) |
| FR-073 | Yes | T003 | T016, T017 | Tenant erasure and historical preservation (2 ACs) |
| SC-001 | Yes | T005, T014 | T018, T019, T026 | Issue quantity conservation |
| SC-002 | Yes | T005 | T018, T026, T028 | F across sale channels |
| SC-003 | Yes | T002, T006 | T018, T021 | C partition invariance |
| SC-004 | Yes | T006, T010 | T021, T028 | Full disposal reconciliation |
| SC-005 | Yes | T006, T010 | T019, T021 | Movement cardinality |
| SC-006 | Yes | T006, T008, T010, T012 | T020, T021 | Dedicated 5910 |
| SC-007 | Yes | T007, T012 | T022, T023, T026 | Historical effective reversal |
| SC-008 | Yes | T010 | T023, T028 | Waste return ownership |
| SC-009 | Yes | T002, T007, T008 | T018, T023 | Smaller-side allocation |
| SC-010 | Yes | T009 | T019, T027 | FEFO independence |
| SC-011 | Yes | T011 | T029 | Transit and loss |
| SC-012 | Yes | T005, T010 | T026, T028 | Recipes and WIP |
| SC-013 | Yes | T012 | T021, T022 | Settlement trace and period |
| SC-014 | Yes | T009, T012 | T019, T022, T027 | Authority and exclusions |
| SC-015 | Yes | T003, T015 | T016, T017, T019 | Opening idempotence |
| SC-016 | Yes | T003, T007 | T016, T017, T023 | Legacy preservation |
| SC-017 | Yes | T005, T013 | T026, T030 | Historical profitability |
| SC-018 | Yes | T013 | T030 | Signed discrepancy detection |
| SC-019 | Yes | T006, T014 | T019, T021 | Rollback |
| SC-020 | Yes | T015 | T019, T022, T023 | Serial outcomes |
| SC-021 | Yes | T003, T013, T014 | T016, T019, T030 | Isolation |
| SC-022 | Yes | T013, T015 | T030, T031 | Export precision and responsive UI |
| SC-023 | Yes | T008, T012, T013 | T020, T021, T023, T025, T030 | Exclusive PPV classification |
| SC-024 | Yes | T006, T008, T010, T012 | T016, T021, T022, T023, T025, T028 | Residual uniqueness and replay |

## Constitution alignment and metrics

- Principles I–VI are reflected in plan controls and planned tests. Principle VII prevents plan acceptance while decisions remain pending. No waiver or approval is inferred.
- 73 functional requirements and 24 buildable success criteria give **97/97 covered (100%)**. All nine stories and **315/315 distinct numbered acceptance criteria** map to both tests and implementation. Every numbered criterion has Given, When and Then. No duplicate matrix IDs or unmatched numbered criteria.
- 33 tasks, zero unmapped. T002–T031 appear in the matrix. T001, T032 and T033 govern entry and release.
- Remaining document findings by severity are **0 Critical, 0 High, 0 Medium and 0 Low**. Unresolved wording ambiguities 0, duplicate requirements 0. The explicit decision gate is tracked separately.
- This documentation review ran no application suites, migration, UI checks, CI gates or independent re-review.

## Next actions

1. Record dated owner confirmation of the existing Q1–Q3 choices and OQ-01. Keep dedicated 5910 with no fallback. Preserve PPV exclusively for replacement price differences.
2. Verify the approved 025 monetary extension, settings and fiscal locks, reconcile confirmed 027 behaviour and check the integration head under T001.
3. Reconcile any resulting changes and rerun `/speckit-analyze` before plan acceptance and `/speckit-implement`.
