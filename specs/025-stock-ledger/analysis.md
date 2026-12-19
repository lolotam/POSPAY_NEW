# Specification Analysis Report — 025 Stock Ledger

**2026-12-19 · Station 6.2 · Final `/speckit-analyze` pass**

Reviewed [spec.md](spec.md), [plan.md](plan.md) and [tasks.md](tasks.md) against Constitution 1.1.1 and the project lock order. This is design and planned test coverage. No application or migration tests were run.

## Final findings

| ID | Category | Severity | Location | Finding | Disposition |
|---|---|---|---|---|---|
| C01 | Constitution | CRITICAL | Plan and task structure | Earlier non-English preambles and outer task fence | Closed. English documents and executable checklist structure verified. |
| I01 | Consistency | HIGH | FR-061, FR-077, T003, T026, T044 | Negative purchase authority | Closed. No POS entitlement inheritance. Test refusal unless the operation has independent authority. |
| I02 | Scope | HIGH | Q7, FR-079–082, plan R5, T008, T016–018, T037 | Ownership and recognition of the residual | Closed by owner option B. 6.2 posts the difference per movement. 6.1 preserves the original invoice. |
| U01 | Evidence | HIGH | W12–W14, T043, T053–055 | Partial and unposted GRN reversals | Closed. Receipt-line identity and actual posted quantity govern compensation. |
| I03 | Lock order | HIGH | FR-034, T048, T053 | GRN counter after stock | Closed. Counter precedes all stock locks and tracked inserts. |
| U02 | Concurrency | HIGH | W10, T048, T052 | Reservation lock order | Closed. Sorted reserve and release passes have opposite-order race tests. |
| U03 | Integrity | HIGH | FR-068, T013, T018 | Arithmetic obscured duplicate errors | Closed. Immediate uniqueness precedes arithmetic validation. |
| U04 | Access | HIGH | FR-067, T080, T085 | Audit selector refusal precedence | Closed. Explicit branch scope precedes company-only checks. |
| I04 | Contract | HIGH | FR-058, T012, T064 | Mutation refusal on a GET-only route | Closed. SQLSTATE `42501` and unchanged history are tested at the appropriate boundaries. |
| U05 | Reporting | HIGH | FR-070, T044, T064 | Repeated receipt rows after compensation | Closed. One row per movement across pages, counts and totals. |
| U06 | Reconciliation | HIGH | FR-051, T078, T082 | Missing position with correct balances | Closed. Independent gap fixture and detection for positions 1, 3, 4. |
| I05 | Sequencing | MEDIUM | T066, T082, T091 | Early reconciliation dependency | Closed. Quickstart reconciliation follows US4. |
| I06 | Structure | MEDIUM | Plan, Project Structure | References to missing companion artifacts | Closed. Research, model, contracts and Quickstart are embedded in the plan. |
| D01 | Duplication | LOW | FR-036, FR-044, T011 | Repeated no-history opening | Closed. One fixture covers the opening and a subsequent sale. |
| U07 | Allocation | HIGH | FR-082, plan Valuation and GL finalisation, T008 | Independently prorating cost and a negative difference could yield a negative partial value | Closed. Allocate the smaller magnitude and absolute difference cumulatively, then reconstruct the larger. |
| I07 | Replay | HIGH | FR-018, FR-082.3, T027, T031 | A receipt route need not support HTTP replay | Closed. Test the shared posting key directly and preserve the route's transition contract. |

Severity denotes the original finding. **Open findings** — CRITICAL 0, HIGH 0, MEDIUM 0, LOW 0. No outstanding owner questions, constitutional conflicts, ambiguities or duplicate requirements.

## Coverage

| Requirement key | Mapped | Test tasks and evidence |
|---|---:|---|
| FR-001–079 | 79/79 | Per-requirement matrix in tasks.md, including FR-051's ten table fixtures in T078 |
| FR-080–082 | 3/3 | T006–008, T010–011, T013, T025, T027–028, T031, T042–045, T079, T093. Each of the 15 numbered checks has a test row. |
| SC-001–021 | 21/21 | Success criteria matrix, including SC-021 and T089's integrated voucher check |
| US1–US5 | 38/38 | User-story acceptance matrix |
| W01–W20 | 20/20 | T006, writer-specific tests and T089 |
| HTTP status and stable identifier | 40/40 | T007 and the refusal matrix, including the distinct 6.1 unit-total refusal |
| Q7 checks | 15/15 | FR-080.1–6, FR-081.1–4 and FR-082.1–5 |

**103/103 requirements mapped (100%)** across 97 sequential tasks. No undefined task references or unmapped work. Setup, integration and delivery tasks support the corresponding gates. No separate `data-model.md` exists, so standalone field citations do not apply. The embedded model covers valuation snapshots, tenant-safe account references and deferred pairing.

## Verification and next steps

- The carton gives 417 fils per piece, 10,008 fils extended and 10,000 fils on the invoice. The receipt debits Stock and credits Stock rounding differences by 8 fils. The inverse movement reverses those legs. The zero and opposite one-fils fixtures also reconcile.
- An independent integer arithmetic check covered 2,424 combinations of 0–100 minor units and 1–24 pieces. Cumulative one-piece allocations stayed non-negative and exhausted both the smaller amount and the absolute difference.
- The GL plan covers ordinary vouchers and movement pairs together. Deferred account references preserve stock, storage, fiscal-year and account lock order. The design keeps document auto-posting and cash rules independent of Q7.
- Proceed with T001's independent heavy plan critique, then T002's 6.1 integration and PM migration assignment. Repeat `/speckit-analyze` after material changes. Implementation gates and execution evidence remain pending.
