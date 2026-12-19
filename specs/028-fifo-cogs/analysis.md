# Specification Analysis Report

**028 FIFO COGS · 2026-12-19 · Design and planned test coverage**

## Change note — 2026-12-19

The [owner answers](spec.md#clarifications) retain same-sale late COGS and change customer restock priority, supplier eligibility and monetary correction reporting. [Option (b)](research.md) separates “rounding differences settlement” within cost of sales. Physical rounding stays on 5910. Waste uses the existing 5500 mapping under 027. No new chart setup is planned. The [changed-scope critique](critique.md) closed R1 on single-use restored offsets and R2 on zero-net settlement reporting. The final coverage check includes both fixes.

## Scope and method

Ran the read-only `speckit-analyze` checks against [spec.md](spec.md), [plan.md](plan.md), [tasks.md](tasks.md), [research.md](research.md) and Constitution 1.1.1. The repository prerequisite script ran with `--json --require-spec --require-tasks --include-tasks`, passing `--no-persist` to the resolver in memory. It resolved `specs/028-fifo-cogs` and listed research and tasks. No extension hooks were present.

Checked numbering, duplicate IDs, definitions, references, story actions, task phases, all acceptance and success criteria, stable refusals, accounting ownership and constitutional controls. Compared 026 FR-016 and FR-024–026, 027 FR-033 and FR-052, the common chart, accounting settings and profit-and-loss aggregation. This report records the analysis separately from document edits.

There is no standalone `data-model.md` in this directory. Spec §7 and plan Phase 2 define the model. T016 covers tenant keys, immutable segment order, bounds and typed links. T018–T019 and T023 enforce interval priority and source limits. T021–T022 own signed posting and inverse identity. T030 reads scoped expense legs. Standalone field-citation checks do not apply.

## Prior stage 3 findings and design disposition

The [original critique](critique.md) concerns an earlier draft. The table preserves its original severity. Task references describe planned verification.

| ID | Category | Original severity | Revised location | Resolution and verification |
| --- | --- | --- | --- | --- |
| F01 | Compensation | Critical | §§3.6, 3.8, FR-046 | Bound original, provisional and actual pools independently. Preserve parent FR-082 and reconcile its signed difference. T007/T012 test both signs, partial releases and exhaustion. |
| F02 | Conservation | Critical | §3.9, AC-FR-026.8 | T008 checks 23 remaining units, 12 fils physical debit and a one-fil settlement credit. Excess claims fail before posting. |
| F03 | Commercial entitlement | Critical | §3.9, FR-023.5 | Track K, Ah and Af independently. T008 checks every voucher after cancellation, replacement and final exhaustion. |
| F04 | Paired waste | Critical | §3.8, FR-029.5 | Preserve both historical physical legs. Invert released residuals and clear the disposal difference on the settlement line. T010 verifies suppression, both signs and rollback. |
| F05 | Opening value | Critical | FR-069, plan Phase 2 | Reconstruct item totals, isolate transit and fixed exposures, then allocate A/V by ordered warehouse prefixes. T003 checks fractional transfers and GL ties. |
| F06 | Purchase timing | Critical | §3.4.1, FR-004 | Invoice owns ordinary Inventory and payable. Physical owner posts D. T004/T008 verify billed and unbilled balances through undo. |
| F07 | Split cost | High | §1.2, FR-017 | Supersede 018 cost freeze prospectively, preserve v1 evidence, bind v2 cost at issue. T005/T007 test intervening depletion and replacement. |
| F08 | Kitchen coverage | High | FR-031, T028 | Include individual withdrawal, whole cancellation, both bill paths, retained consumption, offline replay and acknowledgement. T010 proves one ingredient recognition. |
| F09 | Cost ownership | High | FR-014, FR-018 | Fulfilment invoice owns cost. Only proven live WIP enters release. T005 covers payment, suppression and reversal. |
| F10 | Posting trigger | High | FR-050, FR-052 | Positive cost triggers both sale paths independently of revenue. T005/T006 cover free items, gift cards and mandatory distinct accounts. |
| F11 | Money inputs | High | §3.10, T021/T025 | Supply exact components through GL without reconstruction, numeric coercion or purchase COGS fallback. T006/T008 cover tax and precision. |
| F12 | Voucher lifecycle | High | §3.10, FR-046.9 | Separate Q1 adjustments, residuals and inverses. W16 owns ordinary K. T008/T012 verify retry and open-period reversal without blanket overlap. |
| F13 | Permissions | High | §9.1, plan Phase 2 | Serialize on stock keys, read immutable evidence with SELECT. T003/T014 verify operational posting, forced RLS and denial of mutation and truncate. |
| F14 | Lock order | High | §§9.2–9.3, plan Phase 3 | Require 025 settings-first edits and conflicting year locks on both closure paths. T015 races remapping and closing against posting and undo. |
| F15 | Activation | High | FR-070–072 | Preserve draw and match provenance. Separate scoped preflight, drained SQL migration and compatible restart. T003/T015 cover both sale orders. |
| F16 | Branch history | High | FR-066, §7 | Stamp all financial events and retain both ends. T013/T014 check reassignment, unassigned scope, links and replay under tenant RLS. |
| F17 | Report inputs | High | FR-062, T030/T031 | Both service reports separate issued cost, WIP and billed amounts. T013 expects 34.000 profit from 48.000 billed less 14.000 cost. |
| F18 | Export precision | Medium | FR-067, T031 | Carry decimal text to shared client exporter. T013/T015 inspect actual CSV and XLSX values and formats across report pages. |
| F19 | Precedence | Medium | §§1.2, 3.8, FR-027 | Distinguish zero before void from 24 after. Apply 025 Q3 and FR-061 to eligible unpaid pending deletion with source safeguards. T008/T012. |

## Independent arithmetic checks

- Checked 216 combinations of provisional and actual totals of 9,600, 10,000 and 11,000 fils over 24 units, using every prefix of 1–24. Matched Inventory clears after the signed settlement correction. The opposite release restores actual carrying value and the paired disposal removes it.
- Recomputed all six signed rows of §3.9. For each row `−K − (Vh − Ah) − E − ΔR = −Vf`. Cumulative physical 5910 credits are 11, 11, 12, 11, 11 and 0 fils. Settlement credits are 1, 0, −1, 0, 0 and 0. K, Ah and Af each total 9,996. Vh and Vf each total 10,008.

## Coverage summary

The [AC matrix](tasks.md#ac-to-test-matrix) maps every story and requirement to named suites and implementation tasks. T001 and T032–T033 govern all rows. T043–T046 belong to 027.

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
| FR-009 | Yes | T005 | T018, T026 | First available financial layer (2 ACs) |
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
| FR-022 | Yes | T007 | T018, T023, T026 | Restored layer position (4 ACs) |
| FR-023 | Yes | T002, T007, T008 | T018, T021, T023, T025, T026 | Partial and out-of-order compensation (5 ACs) |
| FR-024 | Yes | T007, T008 | T023, T025, T026 | Customer return previews (2 ACs) |
| FR-025 | Yes | T007, T009 | T023, T026, T027 | Physical batch and serial restoration (3 ACs) |
| FR-026 | Yes | T008 | T019, T021, T023, T025, T031 | Supplier returns (8 ACs) |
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
| FR-038 | Yes | T009 | T018, T023, T027 | Independent physical and financial allocation (6 ACs) |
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
| FR-063 | Yes | T013, T015 | T021, T030, T031 | Financial statement classification (7 ACs) |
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
| SC-006 | Yes | T006, T008, T010, T012, T013 | T020, T021, T030 | Physical rounding and settlement split |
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
| SC-023 | Yes | T008, T012 | T019, T023, T025 | Original supply bounds and atomic refusal |
| SC-024 | Yes | T006, T008, T010, T012 | T016, T021, T022, T023, T025, T028 | Residual uniqueness and replay |

## Constitution alignment and metrics

| Check | Result |
| --- | --- |
| Requirements with tasks | 73 functional requirements and 24 buildable success criteria, 97/97 (100%) |
| Acceptance criteria | 41 story and 273 requirement criteria, 314/314 covered by at least one test task and one implementation task |
| Numbering | US1–US9, FR-001–073, SC-001–024 and T001–T033 contiguous. Each AC group starts at 1 with no gaps. |
| Traceability | 82 matrix rows. No duplicate ACs, missing Given/When/Then clauses, unmatched IDs, unmapped tasks or obsolete account references. |
| Constitution | No conflicts identified. Plan controls retain tenant isolation, exact money, red tests, migration discipline, bilingual UI, production safety and the delivery gates. |
| Open findings | 0 critical, 0 high, 0 medium, 0 low. No unresolved ambiguities or duplicate requirements identified. |

## Next actions

T001 verifies integration-head dependencies, locks and writer paths. Rerun `/speckit-analyze` if the contracts change. This pass checks documentation and arithmetic only. Application tests, migrations, UI checks and implementation gates remain future work.
