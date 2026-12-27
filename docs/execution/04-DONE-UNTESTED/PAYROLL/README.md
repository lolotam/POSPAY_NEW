# PAYROLL · الرواتب

[Start](../../START-HERE.md) · [Timeline](../../PROJECT-TIMELINE.html) · [Unit records](../../execution-index.json) · [Evidence rules](../../evidence/README.md)

[Module](../../../modules/payroll/README.md) · [Rules](../../../engineering/BUSINESS-INVARIANTS.md) · [Delivery policy](../../../delivery-pipeline.md)

Candidate `6ab399e143d1f5a3d0221fd940b2cd7f77fa3851` · original 02 → Existing workflows · T2 · milestone A · acceptance pending. No admission.

## Boundary

Translate approved attendance, leave and commissions into a controlled monthly slip and posting.

Draft, finalize, slip and reversal services

033 HR, employee and PDF payslip selection reconciled. Payroll correctness and operator acceptance remain separate.

Historical evidence only · No scoped pass credited here.

Original source · [specs/032-salon-payroll/spec.md](../../../../specs/032-salon-payroll/spec.md) · [specs/032-salon-payroll/plan.md](../../../../specs/032-salon-payroll/plan.md) · [specs/032-salon-payroll/tasks.md](../../../../specs/032-salon-payroll/tasks.md)

Input packages · [LEAVE](../LEAVE/README.md) · [COMM](../COMM/README.md)

Decision IDs · 032:D1, 032:D2, 032:D3, 032:D4, 032:D5, G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order, Review receipt, Payroll cleanup · Issues — · Gates B7

## Work contract

Reconcile approved inputs, interleavings, duplicate payout and GL



Read before proposing writes · [specs/033-salon-phase4-e2e-closure/payroll-corrections.md](../../../../specs/033-salon-phase4-e2e-closure/payroll-corrections.md) · [src/app/c/(slug)/hr/salary-slips/(id)/page.tsx](../../../../src/app/c/%5Bslug%5D/hr/salary-slips/%5Bid%5D/page.tsx) · [src/app/c/(slug)/my/salary-slips/(id)/page.tsx](../../../../src/app/c/%5Bslug%5D/my/salary-slips/%5Bid%5D/page.tsx) · [src/lib/payroll/payslip-selection.ts](../../../../src/lib/payroll/payslip-selection.ts) · [src/lib/payroll/payslip.ts](../../../../src/lib/payroll/payslip.ts) · [src/lib/payroll/pdf.ts](../../../../src/lib/payroll/pdf.ts) · [drizzle/0051_hr_payroll_module.sql](../../../../drizzle/0051_hr_payroll_module.sql) · [drizzle/0186_salon_payroll.sql](../../../../drizzle/0186_salon_payroll.sql) · [src/app/(dashboard)/hr/payroll-runs/page.tsx](../../../../src/app/%28dashboard%29/hr/payroll-runs/page.tsx) · [src/app/(dashboard)/hr/salary-slips/page.tsx](../../../../src/app/%28dashboard%29/hr/salary-slips/page.tsx) · [src/app/api/my/salary-slips/(id)/pdf/route.ts](../../../../src/app/api/my/salary-slips/%5Bid%5D/pdf/route.ts) · [src/app/api/my/salary-slips/(id)/route.ts](../../../../src/app/api/my/salary-slips/%5Bid%5D/route.ts) · [src/app/api/my/salary-slips/route.ts](../../../../src/app/api/my/salary-slips/route.ts) · [src/app/api/payroll-runs/(id)/cancel/route.ts](../../../../src/app/api/payroll-runs/%5Bid%5D/cancel/route.ts) · [src/app/api/payroll-runs/(id)/pending-items/route.ts](../../../../src/app/api/payroll-runs/%5Bid%5D/pending-items/route.ts) · [src/app/api/payroll-runs/(id)/process/route.ts](../../../../src/app/api/payroll-runs/%5Bid%5D/process/route.ts) · [src/app/api/payroll-runs/(id)/review/route.ts](../../../../src/app/api/payroll-runs/%5Bid%5D/review/route.ts) · [src/app/api/payroll-runs/(id)/route.ts](../../../../src/app/api/payroll-runs/%5Bid%5D/route.ts) · [src/app/api/payroll-runs/route.ts](../../../../src/app/api/payroll-runs/route.ts) · [src/app/api/salary-components/(id)/route.ts](../../../../src/app/api/salary-components/%5Bid%5D/route.ts) · [src/app/api/salary-components/route.ts](../../../../src/app/api/salary-components/route.ts) · [src/app/api/salary-slips/(id)/cancel/route.ts](../../../../src/app/api/salary-slips/%5Bid%5D/cancel/route.ts) · [src/app/api/salary-slips/(id)/pdf/route.ts](../../../../src/app/api/salary-slips/%5Bid%5D/pdf/route.ts) · [src/app/api/salary-slips/(id)/route.ts](../../../../src/app/api/salary-slips/%5Bid%5D/route.ts) · [src/app/api/salary-slips/(id)/submit/route.ts](../../../../src/app/api/salary-slips/%5Bid%5D/submit/route.ts) · [src/app/api/salary-slips/options/route.ts](../../../../src/app/api/salary-slips/options/route.ts) · [src/app/api/salary-slips/route.ts](../../../../src/app/api/salary-slips/route.ts) · [src/app/api/salary-structures/(id)/route.ts](../../../../src/app/api/salary-structures/%5Bid%5D/route.ts) · [src/app/api/salary-structures/route.ts](../../../../src/app/api/salary-structures/route.ts) · [src/app/c/(slug)/hr/payroll-runs/(id)/page.tsx](../../../../src/app/c/%5Bslug%5D/hr/payroll-runs/%5Bid%5D/page.tsx) · [src/app/c/(slug)/hr/payroll-runs/page.tsx](../../../../src/app/c/%5Bslug%5D/hr/payroll-runs/page.tsx) · [src/app/c/(slug)/hr/salary-components/page.tsx](../../../../src/app/c/%5Bslug%5D/hr/salary-components/page.tsx) · [src/app/c/(slug)/hr/salary-slips/page.tsx](../../../../src/app/c/%5Bslug%5D/hr/salary-slips/page.tsx) · [src/app/c/(slug)/hr/salary-structures/page.tsx](../../../../src/app/c/%5Bslug%5D/hr/salary-structures/page.tsx) · [src/app/c/(slug)/my/salary-slips/page.tsx](../../../../src/app/c/%5Bslug%5D/my/salary-slips/page.tsx) · [src/components/landing/home/previews/PayrollPreview.tsx](../../../../src/components/landing/home/previews/PayrollPreview.tsx) · [src/components/leave/PayrollPendingItems.tsx](../../../../src/components/leave/PayrollPendingItems.tsx) · [src/components/payroll/PayslipDownloadButton.tsx](../../../../src/components/payroll/PayslipDownloadButton.tsx) · [src/components/payroll/SalonCreateRunDialog.tsx](../../../../src/components/payroll/SalonCreateRunDialog.tsx) · [src/components/payroll/SalonCreateSlipDialog.tsx](../../../../src/components/payroll/SalonCreateSlipDialog.tsx) · [src/components/payroll/SalonPayrollReviewPanel.tsx](../../../../src/components/payroll/SalonPayrollReviewPanel.tsx) · [src/components/payroll/salon-payroll-types.ts](../../../../src/components/payroll/salon-payroll-types.ts) · [src/lib/accounting/salon-payroll.ts](../../../../src/lib/accounting/salon-payroll.ts) · [src/lib/payroll/compute-salary-slip.ts](../../../../src/lib/payroll/compute-salary-slip.ts) · [src/lib/payroll/draft.ts](../../../../src/lib/payroll/draft.ts) · [src/lib/payroll/formula-engine.ts](../../../../src/lib/payroll/formula-engine.ts) · [src/lib/payroll/period.ts](../../../../src/lib/payroll/period.ts) · [src/lib/payroll/process.ts](../../../../src/lib/payroll/process.ts) · [src/lib/payroll/recovery.ts](../../../../src/lib/payroll/recovery.ts) · [src/lib/payroll/statements.ts](../../../../src/lib/payroll/statements.ts) · [src/lib/payroll/test-support/fixtures.ts](../../../../src/lib/payroll/test-support/fixtures.ts) · [src/lib/payroll/transaction.ts](../../../../src/lib/payroll/transaction.ts)

UI · [src/app/c/(slug)/hr/payroll-runs/page.tsx](../../../../src/app/c/%5Bslug%5D/hr/payroll-runs/page.tsx) · [src/app/(dashboard)/hr/payroll-runs/page.tsx](../../../../src/app/%28dashboard%29/hr/payroll-runs/page.tsx) · [src/app/c/(slug)/hr/payroll-runs/(id)/page.tsx](../../../../src/app/c/%5Bslug%5D/hr/payroll-runs/%5Bid%5D/page.tsx) · [src/app/c/(slug)/hr/salary-slips/page.tsx](../../../../src/app/c/%5Bslug%5D/hr/salary-slips/page.tsx) · [src/app/c/(slug)/my/salary-slips/page.tsx](../../../../src/app/c/%5Bslug%5D/my/salary-slips/page.tsx) · [src/app/(dashboard)/hr/salary-slips/page.tsx](../../../../src/app/%28dashboard%29/hr/salary-slips/page.tsx) · [src/app/c/(slug)/hr/salary-slips/(id)/page.tsx](../../../../src/app/c/%5Bslug%5D/hr/salary-slips/%5Bid%5D/page.tsx) · [src/app/c/(slug)/my/salary-slips/(id)/page.tsx](../../../../src/app/c/%5Bslug%5D/my/salary-slips/%5Bid%5D/page.tsx) · [src/app/c/(slug)/hr/salary-structures/page.tsx](../../../../src/app/c/%5Bslug%5D/hr/salary-structures/page.tsx) · [src/app/c/(slug)/hr/salary-components/page.tsx](../../../../src/app/c/%5Bslug%5D/hr/salary-components/page.tsx)

API · [src/app/api/payroll-runs/(id)/process/route.ts](../../../../src/app/api/payroll-runs/%5Bid%5D/process/route.ts) · [src/app/api/payroll-runs/route.ts](../../../../src/app/api/payroll-runs/route.ts) · [src/app/api/payroll-runs/(id)/route.ts](../../../../src/app/api/payroll-runs/%5Bid%5D/route.ts) · [src/app/api/payroll-runs/(id)/cancel/route.ts](../../../../src/app/api/payroll-runs/%5Bid%5D/cancel/route.ts) · [src/app/api/payroll-runs/(id)/review/route.ts](../../../../src/app/api/payroll-runs/%5Bid%5D/review/route.ts) · [src/app/api/payroll-runs/(id)/pending-items/route.ts](../../../../src/app/api/payroll-runs/%5Bid%5D/pending-items/route.ts) · [src/app/api/salary-slips/route.ts](../../../../src/app/api/salary-slips/route.ts) · [src/app/api/my/salary-slips/route.ts](../../../../src/app/api/my/salary-slips/route.ts) · [src/app/api/salary-slips/(id)/route.ts](../../../../src/app/api/salary-slips/%5Bid%5D/route.ts) · [src/app/api/my/salary-slips/(id)/route.ts](../../../../src/app/api/my/salary-slips/%5Bid%5D/route.ts) · [src/app/api/salary-slips/options/route.ts](../../../../src/app/api/salary-slips/options/route.ts) · [src/app/api/salary-slips/(id)/pdf/route.ts](../../../../src/app/api/salary-slips/%5Bid%5D/pdf/route.ts) · [src/app/api/my/salary-slips/(id)/pdf/route.ts](../../../../src/app/api/my/salary-slips/%5Bid%5D/pdf/route.ts) · [src/app/api/salary-slips/(id)/cancel/route.ts](../../../../src/app/api/salary-slips/%5Bid%5D/cancel/route.ts) · [src/app/api/salary-slips/(id)/submit/route.ts](../../../../src/app/api/salary-slips/%5Bid%5D/submit/route.ts) · [src/app/api/salary-structures/route.ts](../../../../src/app/api/salary-structures/route.ts) · [src/app/api/salary-structures/(id)/route.ts](../../../../src/app/api/salary-structures/%5Bid%5D/route.ts) · [src/app/api/salary-components/route.ts](../../../../src/app/api/salary-components/route.ts) · [src/app/api/salary-components/(id)/route.ts](../../../../src/app/api/salary-components/%5Bid%5D/route.ts)

Data · advance_recovery_records, payroll_runs, salary_components, salary_slip_components, salary_slips, salary_structure_components, salary_structures, salon_payroll_allocations · history 0186_salon_payroll, 0051_hr_payroll_module. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.

Coordination · Finance. Proposed paths are review leads only. No write is permitted until a named task, exact file allowlist and lease are approved. Preserve caller compatibility, branch access and the original transaction lock order.

Candidate receipts · src/components/payroll/__tests__/Payslip.test.tsx ('passed', {'passed': 28}) · src/app/api/__tests__/salary-slip-pdf.pglite.test.ts ('passed', {'passed': 15}) · src/lib/payroll/__tests__/payslip-selection.test.ts ('passed', {'passed': 9})

## Independent testing

Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only. desktop and narrow viewport, Arabic RTL and English LTR, keyboard and touch. isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks.

Existing or adjacent suite leads · [src/lib/payroll/__tests__/monthly.test.ts](../../../../src/lib/payroll/__tests__/monthly.test.ts) · [src/lib/payroll/__tests__/process.pg.test.ts](../../../../src/lib/payroll/__tests__/process.pg.test.ts) · [src/lib/payroll/__tests__/period.pglite.test.ts](../../../../src/lib/payroll/__tests__/period.pglite.test.ts) · [src/lib/payroll/__tests__/settlement.pg.test.ts](../../../../src/lib/payroll/__tests__/settlement.pg.test.ts) · [src/components/payroll/__tests__/Review.test.tsx](../../../../src/components/payroll/__tests__/Review.test.tsx) · [src/lib/payroll/__tests__/formula-engine.test.ts](../../../../src/lib/payroll/__tests__/formula-engine.test.ts) · [src/components/payroll/__tests__/Payslip.test.tsx](../../../../src/components/payroll/__tests__/Payslip.test.tsx) · [src/lib/db/__tests__/salon-payroll.pglite.test.ts](../../../../src/lib/db/__tests__/salon-payroll.pglite.test.ts) · [src/lib/payroll/__tests__/statements.pglite.test.ts](../../../../src/lib/payroll/__tests__/statements.pglite.test.ts) · [src/lib/payroll/__tests__/transaction.pglite.test.ts](../../../../src/lib/payroll/__tests__/transaction.pglite.test.ts) · [src/lib/payroll/__tests__/compute-salary-slip.test.ts](../../../../src/lib/payroll/__tests__/compute-salary-slip.test.ts) · [src/lib/payroll/__tests__/transaction-locks.pg.test.ts](../../../../src/lib/payroll/__tests__/transaction-locks.pg.test.ts) · [src/app/api/__tests__/salon-payroll-draft.pglite.test.ts](../../../../src/app/api/__tests__/salon-payroll-draft.pglite.test.ts) · [src/app/api/__tests__/salon-payroll-access.pglite.test.ts](../../../../src/app/api/__tests__/salon-payroll-access.pglite.test.ts) · [src/lib/accounting/__tests__/salon-payroll.pglite.test.ts](../../../../src/lib/accounting/__tests__/salon-payroll.pglite.test.ts) · [src/app/api/__tests__/payroll-pending-items.pglite.test.ts](../../../../src/app/api/__tests__/payroll-pending-items.pglite.test.ts) · [src/app/api/__tests__/payroll-runs-warnings.pglite.test.ts](../../../../src/app/api/__tests__/payroll-runs-warnings.pglite.test.ts) · [src/app/api/__tests__/salon-payroll-process.pglite.test.ts](../../../../src/app/api/__tests__/salon-payroll-process.pglite.test.ts) · [src/components/leave/__tests__/PayrollPendingItems.test.tsx](../../../../src/components/leave/__tests__/PayrollPendingItems.test.tsx) · [src/lib/payroll/__tests__/compute-salary-slip.money.test.ts](../../../../src/lib/payroll/__tests__/compute-salary-slip.money.test.ts) · [src/app/api/__tests__/payroll-runs-attendance.pglite.test.ts](../../../../src/app/api/__tests__/payroll-runs-attendance.pglite.test.ts) · [src/app/api/__tests__/payroll-runs-money-guard.pglite.test.ts](../../../../src/app/api/__tests__/payroll-runs-money-guard.pglite.test.ts) · [src/lib/payroll/__tests__/compute-salary-slip-proration.test.ts](../../../../src/lib/payroll/__tests__/compute-salary-slip-proration.test.ts) · [src/components/commissions/__tests__/payroll-allocation.test.tsx](../../../../src/components/commissions/__tests__/payroll-allocation.test.tsx) · [src/app/api/__tests__/salary-slips-warnings.pglite.test.ts](../../../../src/app/api/__tests__/salary-slips-warnings.pglite.test.ts) · [src/app/api/__tests__/salary-slip-pdf.pglite.test.ts](../../../../src/app/api/__tests__/salary-slip-pdf.pglite.test.ts) · [src/lib/payroll/__tests__/payslip-selection.test.ts](../../../../src/lib/payroll/__tests__/payslip-selection.test.ts) · [e2e/tests/critical/hr.spec.ts](../../../../e2e/tests/critical/hr.spec.ts)

Missing proof · Inspect linked assertions and supplement missing journey coverage before execution. Candidate execution results in evidence apply only to the named cases.

- [ ] Functional · Freeze approved inputs, retry transfer and reverse one settlement path. Reconcile journal, employee net and exclusion of unapproved changes.
- [ ] Integration · Reconcile approved inputs, interleavings, duplicate payout and GL Check inputs LEAVE, COMM against the same revision.
- [ ] Isolation · Repeat the primary request with a foreign tenant ID, wrong branch and revoked permission. Expect denial and no foreign changes.
- [ ] Failure · Reject an invalid boundary and simulate interruption. Re-read state and prove no partial write or private error disclosure.
- [ ] Regression · Repeat the original behavior with a clean session and the affected downstream consumer. Compare with approved reference evidence.
- [ ] Where applicable · issue duplicate requests and a linked reversal. Match minor units, physical stock and journals exactly once. Prove rollback under contention.

Observed result · unaccepted. Capture actual values, environment, revision, fixture and redacted receipt separately. Preserve a failing reproduction in the linked PM issue or submit a bounded defect to the owning developer. Retest a new head independently.

## Definition of done

- [ ] Implementation or scope disposition
- [ ] Developer verification
- [ ] Independent review
- [ ] Independent testing
- [ ] Bug correction or evidenced N/A
- [ ] Retest or evidenced N/A
- [ ] Integration
- [ ] Acceptance

DoD · Reconcile approved inputs, interleavings, duplicate payout and GL All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.

## Acceptance references

Use the package exit above. PM must resolve missing source links before admission.

## Execution units

Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. 19 units across all phases.

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `X-PAYROLL-032-T001` | P2 · T2 | BACKLOG | — | verify · Phase 1 — Setup · 032:T001, 032:T002 |
| `X-PAYROLL-032-T003` | P2 · T2 | BACKLOG | — | verify · Phase 1 — Setup · 032:T003 |
| `X-PAYROLL-032-T004` | P2 · T2 | BACKLOG | — | verify · Phase 2 — Foundation · 032:T004, 032:T005, 032:T006, 032:T007 |
| `X-PAYROLL-032-T008` | P2 · T2 | BACKLOG | — | verify · Phase 2 — Foundation · 032:T008 |
| `X-PAYROLL-032-T009` | P2 · T2 | BACKLOG | — | verify · Phase 3 — US1 · Review drafts (P1) · 032:T009, 032:T010, 032:T011, 032:T012 |
| `X-PAYROLL-032-T013` | P2 · T2 | BACKLOG | — | verify · Phase 3 — US1 · Review drafts (P1) · 032:T013, 032:T014, 032:T015, 032:T016 |
| `X-PAYROLL-032-T017` | P2 · T2 | BACKLOG | — | verify · Phase 4 — US2 · Commission ownership (P1) · 032:T017, 032:T018, 032:T019, 032:T020 |
| `X-PAYROLL-032-T021` | P2 · T2 | BACKLOG | — | verify · Phase 4 — US2 · Commission ownership (P1) · 032:T021, 032:T022 |
| `X-PAYROLL-032-T023` | P2 · T2 | BACKLOG | — | verify · Phase 5 — US3 · Process and reverse (P1) · 032:T023, 032:T024, 032:T025, 032:T026 |
| `X-PAYROLL-032-T027` | P2 · T2 | BACKLOG | — | verify · Phase 5 — US3 · Process and reverse (P1) · 032:T027, 032:T028, 032:T029 |
| `X-PAYROLL-032-T030` | P2 · T2 | BACKLOG | — | verify · Phase 6 — US4 · Salary multiples (P1) · 032:T030, 032:T031, 032:T032, 032:T033 |
| `X-PAYROLL-032-T034` | P2 · T2 | BACKLOG | — | verify · Phase 6 — US4 · Salary multiples (P1) · 032:T034, 032:T035 |
| `PAYROLL-032-T036` | P2 · T2 | BACKLOG | — | verify · Phase 7 — US5 · Private PDF (P2) · 032:T036, 032:T037, 032:T038, 032:T039 |
| `X-PAYROLL-032-T040` | P1 · T2 | BACKLOG | — | investigate · Phase 8 — Release checks · 032:T040, 032:T041 |
| `REQ-PAYROLL-032-FR-001` | P1 · PM | BACKLOG | — | Resolve 032:FR-001, 032:FR-002, 032:FR-003, 032:FR-004, 032:FR-005, 032:FR-006 |
| `REQ-PAYROLL-032-FR-007` | P1 · PM | BACKLOG | — | Resolve 032:FR-007, 032:FR-008, 032:FR-009, 032:FR-010, 032:FR-011, 032:FR-012 |
| `REQ-PAYROLL-032-FR-013` | P1 · PM | BACKLOG | — | Resolve 032:FR-013, 032:FR-014, 032:SC-001, 032:SC-002, 032:SC-003, 032:SC-004 |
| `REQ-PAYROLL-032-SC-005` | P1 · PM | BACKLOG | — | Resolve 032:SC-005 |
| `PAYROLL-ACCEPT` | P2 · T2 | HELD | COMM-ACCEPT, LEAVE-ACCEPT, PAYROLL-032-T036, REQ-PAYROLL-032-FR-001, REQ-PAYROLL-032-FR-007, REQ-PAYROLL-032-FR-013, REQ-PAYROLL-032-SC-005, X-PAYROLL-032-T001, X-PAYROLL-032-T003, X-PAYROLL-032-T004, X-PAYROLL-032-T008, X-PAYROLL-032-T009, X-PAYROLL-032-T013, X-PAYROLL-032-T017, X-PAYROLL-032-T021, X-PAYROLL-032-T023, X-PAYROLL-032-T027, X-PAYROLL-032-T030, X-PAYROLL-032-T034, X-PAYROLL-032-T040 | Reconcile approved inputs, interleavings, duplicate payout and GL |
