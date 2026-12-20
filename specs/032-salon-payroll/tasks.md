# Tasks — Salon 4.12

**Input** [Spec](spec.md), [plan](plan.md), [research](research.md), [model](data-model.md), [operations](contracts/operations.md), [calculation](contracts/calculation.md) and [validation](quickstart.md).
**TDD** Test authoring and implementation remain on **HOLD** until the PM confirms the documentation merge and releases the next slice. In each phase run the new tests first and record the intended failure. Implement only after red, rerun to green and refactor. Preserve existing tests except assertions superseded by the explicit Q3 unlock. Paths are repo-relative. Braces expand to each named file.

## Phase 1 — Setup

- [x] T001 Reconcile the 2026-12-20 `owner (card)` decisions (A for D1–D5) in `specs/032-salon-payroll/spec.md` across all affected artifacts, fixtures and expected results. The PM granted the slot and conditionally approved the direction on 2026-12-20. The lead addressed the critique and recorded the 2026-12-20 `/speckit-analyze` results in `specs/032-salon-payroll/checklists/analysis.md`. The PM granted final document approval on 2026-12-20.

- [x] T002 Completed read-only on 2026-12-20. Reviewed `AGENTS.md`, `.agents/skills/ui-sdk/SKILL.md` and `src/lib/branches/scope-coverage.ts` locally. The package guides came from a separate checkout with matching manifest and lockfile: Next.js 16.4.6 route handlers in `node_modules/next/dist/docs/` and `@ui-sdk/react` 0.1.0-beta.23 in `node_modules/@ui-sdk/react/docs/{llms.txt,core.md,rendering.md}`. The inventory found 12 company-only payroll and slip handlers and two own-slip reads. T008 must register company-only review and HR PDF routes and the own-slip PDF route.
- [ ] T003 Build synthetic two-company fixtures and lock barriers in `src/lib/payroll/test-support/fixtures.ts` per `specs/032-salon-payroll/quickstart.md`.

## Phase 2 — Foundation

Apply [D1–D5](spec.md#session-2026-12-20) to T003–T008 fixtures, storage and locks.

- [D1](owner-questions.md#d1), [D2](owner-questions.md#d2) — Date confirmations, calendar-day reductions and overtime inputs in `Slip.evidence` and `Slip.amounts`.
- [D3](owner-questions.md#d3), [D4](owner-questions.md#d4) — Submission-time allocation, release and the processing-day posting or skip record in `Allocation.*` and `Run.posting`.
- [D5](owner-questions.md#d5) — A first-use snapshot in `Pool.salaryBasis`.

- [ ] T004 [P] Red migration, RLS, composite references, duplicate active records, frozen evidence and both cleanup paths in `src/lib/db/__tests__/salon-payroll.pglite.test.ts`.
- [ ] T005 [P] Red fresh permission, scope, membership, forged references, missing keys, replay after revocation and payload mismatch in `src/app/api/__tests__/salon-payroll-access.pglite.test.ts`.
- [ ] T006 Implement `src/lib/db/schema.ts` and `drizzle/NNNN_salon_payroll.sql` with `drizzle/meta/{_journal.json,NNNN_snapshot.json}` using the migration number assigned by the PM in merge order. Apply [data-model.md](data-model.md) `Run.branchId`, `Run.reviewVersion`, `Run.posting`, `Slip.evidence`, `Slip.period`, `Slip.amounts`, `Allocation.identity`, `Allocation.amounts`, `Allocation.releasedAt`, `Recovery.identity`, `Recovery.reversedAt` and `Pool.salaryBasis`.
- [ ] T007 Update `src/__tests__/tenant-isolation-inventory.test.ts`, `src/lib/billing/delete-tenant.ts` and `src/app/api/account/companies/route.ts` for isolation and cleanup order.
- [ ] T008 Implement scoped actors, replay, abort, audit and lock ordering in `src/lib/payroll/transaction.ts`. Register HR and personal handlers in `src/lib/branches/scope-coverage.ts`. Re-run T004–T005.

## Phase 3 — US1 · Review drafts (P1)

**Goal and independent test** — Reconcile two Basic-only profiles and a transferred employee without posting.

- [D1](owner-questions.md#d1) — T009–T016 use the calendar-day divisor and separate reductions for confirmed absence and approved unpaid leave including rest days. Count each date once.
- [D2](owner-questions.md#d2) — T009–T016 pay only effective approved minutes at 1× using calendar days and 480 minutes. Round once per shift.

- [ ] T009 [P] [US1] Red multiple pages, replacement, historical scope, tombstones, overnight corrections, partial and blocked overtime in `src/lib/payroll/__tests__/period.pglite.test.ts`.
- [ ] T010 [P] [US1] Red D1/D2, formula precision, double proration, nulls, rounding caps, all GCC currencies and overflow in `src/lib/payroll/__tests__/monthly.test.ts`.
- [ ] T011 [P] [US1] Red roster, individual run link, filtered duplicates, unsupported inputs and changed review in `src/app/api/__tests__/salon-payroll-draft.pglite.test.ts`.
- [ ] T012 [P] [US1] Red review, warnings, unavailable counts, confirmation and retry UI in `src/components/payroll/__tests__/Review.test.tsx`.
- [ ] T013 [US1] Implement preview and locked projection in `src/lib/payroll/period.ts` with [data-model.md](data-model.md) `Slip.evidence` and the 013 reader.
- [ ] T014 [US1] Extend `src/lib/payroll/{compute-salary-slip,formula-engine}.ts` with exact monthly evaluation and explicit tenant joins per [data-model.md](data-model.md) `Slip.amounts`.
- [ ] T015 [US1] Implement `src/lib/payroll/draft.ts`, `src/lib/validation/schemas/hr.ts`, `src/app/api/{payroll-runs,salary-slips}/route.ts` and `src/app/api/payroll-runs/[id]/review/route.ts` per [data-model.md](data-model.md) `Run.branchId`, `Run.reviewVersion` and `Slip.period`.
- [ ] T016 [US1] Wire `src/app/api/{payroll-runs,salary-slips}/[id]/route.ts`, `src/app/c/[slug]/hr/{payroll-runs,salary-slips}/page.tsx`, `src/app/c/[slug]/hr/payroll-runs/[id]/page.tsx` and `src/components/leave/PayrollPendingItems.tsx` with `messages/{ar,en}/staff.json`. Protect edits, update warning copy and verify T009–T012.

## Phase 4 — US2 · Commission ownership (P1)

**Goal and independent test** — Two eligible editions total 25.000. Exercise competing writers with a seeded run.

[D3](owner-questions.md#d3) — T015–T022 preview both editions without reservation. Test stale submission rejection and refresh after bank settlement during draft, allocation on submission and release on valid cancellation.

- [ ] T017 [P] [US2] Red eligibility, per-edition rounding, carry, supplement, bank exclusions, allocation and release in `src/lib/payroll/__tests__/statements.pglite.test.ts`.
- [ ] T018 [P] [US2] Red bank versus claim and concurrent approval in `src/lib/payroll/__tests__/settlement.pg.test.ts`.
- [ ] T019 [P] [US2] Red payable list, detail and payroll explanations in `src/components/commissions/__tests__/payroll-allocation.test.tsx`.
- [ ] T020 [US2] Build locked selection, allocation and release in `src/lib/payroll/statements.ts` and integrate `src/lib/payroll/draft.ts` per [data-model.md](data-model.md) `Allocation.identity`, `Allocation.amounts` and `Allocation.releasedAt`.
- [ ] T021 [US2] Enforce reciprocal exclusion in `src/lib/commissions/statements/{pay,read}.ts` and `src/app/api/salon-statements/[id]/pay/route.ts`. Verify `src/lib/commissions/statements/outstanding.ts` still guards switch-away.
- [ ] T022 [US2] Show allocation in `src/components/commissions/{SalonStatementDetailScreen,StatementSettlement}.tsx` and `messages/{ar,en}/commissions.json`. Re-run T017–T019.

## Phase 5 — US3 · Process and reverse (P1)

**Goal and independent test** — Submit, replay, reverse and reissue a salary-only run with an instalment.

- [D1](owner-questions.md#d1), [D2](owner-questions.md#d2) — T024–T025 and T028–T029 recheck confirmed deductions and overtime amounts before submission.
- [D3](owner-questions.md#d3) — T024–T025 and T028–T029 acquire claims on submission and release them on valid cancellation.
- [D4](owner-questions.md#d4) — T023–T025 and T027–T029 require strict boolean validation before posting or zero handling, balanced nonzero ON posting on the company processing day, distinct ON zero-accrual and explicit OFF outcomes, and cancellation from frozen posting evidence.

- [ ] T023 [P] [US3] Red locked `autoPostSales` validation before `postIfEnabled`, absent/null/non-boolean refusal even at zero, explicit false with recorded reason, true zero accrual without helper callback or GL entries, nonzero ON voucher balance, null or empty posting result rejection, account validation, closed year, failure rollback and reversal after setting changes in `src/lib/accounting/__tests__/salon-payroll.pglite.test.ts`.
- [ ] T024 [P] [US3] Red individual and bulk lifecycle, changed inputs, protected employees, instalments, retry and paid cancellation. Cover atomic refusal of missing or non-boolean settings even at zero, explicit OFF reason, distinct ON zero accrual without posting, rollback on null or empty nonzero posting results and cancellation after setting changes using frozen outcomes in `src/app/api/__tests__/salon-payroll-process.pglite.test.ts`.
- [ ] T025 [P] [US3] Red competing submissions, cancellation, advance and attendance writes in `src/lib/payroll/__tests__/process.pg.test.ts`.
- [ ] T026 [US3] Implement recovery and reversal in `src/lib/payroll/recovery.ts` and guard `src/app/api/employee-advances/[id]/cancel/route.ts` per [data-model.md](data-model.md) `Recovery.identity` and `Recovery.reversedAt`.
- [ ] T027 [US3] Build exact posting and reversal in `src/lib/accounting/salon-payroll.ts` per [data-model.md](data-model.md) `Run.posting` and [operations](contracts/operations.md#serialisation-and-accounting) steps 4–7. Validate locked settings in the payroll caller and leave shared helpers unchanged.
- [ ] T028 [US3] Compose guarded recomputation, submission and cancellation in `src/lib/payroll/process.ts` and `src/app/api/payroll-runs/[id]/{process,cancel}/route.ts`. Wire T020, T026 and T027 in one transaction.
- [ ] T029 [US3] Delegate individual actions in `src/app/api/salary-slips/[id]/{submit,cancel}/route.ts`. Wire confirmation, receipts and rollback feedback in `src/app/c/[slug]/hr/{salary-slips,payroll-runs}/[id]/page.tsx` and `messages/{ar,en}/staff.json`. Re-run T023–T025.

## Phase 6 — US4 · Salary multiples (P1)

**Goal and independent test** — Price and reverse the 590.000 to 620.000 example without a slip.

[D5](owner-questions.md#d5) — T031–T032 and T034–T035 freeze profile Basic, including explicit zero, at the first eligible salary-multiple calculation each pool month, even for a zero award. Race that read against a salary change.

- [ ] T030 [P] [US4] Red Q3 acceptance, invalid combinations, assignment and bulk reapplication in `src/app/api/__tests__/commission-plans.pglite.test.ts`.
- [ ] T031 [P] [US4] Red exact boundaries, missing versus zero, frozen basis, override, pool zone, reversal and void in `src/lib/commissions/__tests__/salary-multiple.pglite.test.ts`. Add a separate positive-Basic regression. Freeze 300.000 on the first eligible 590.000 sales calculation with zero award. Raise Basic to 305.000 before reaching 620.000 in the same month. At 10% above 2.00× frozen Basic expect 2.000, reject 1.000 and preserve prior pricing.
- [ ] T032 [P] [US4] Red concurrent first use versus salary change in `src/lib/commissions/__tests__/salary-multiple.pg.test.ts`.
- [ ] T033 [P] [US4] Red editor round-trip and privacy in `src/components/commissions/__tests__/{plan-body.test.ts,plan-rule-editor.test.tsx}`.
- [ ] T034 [US4] Implement locked basis and exact resolver in `src/lib/commissions/posting.ts` using `src/lib/commissions/engine/salary-thresholds.ts` per [data-model.md](data-model.md) `Pool.salaryBasis`.
- [ ] T035 [US4] Unlock `src/lib/commissions/rules.ts`, verify `src/lib/validation/schemas/commissions.ts` and `src/lib/commissions/versions.ts`, update `src/components/commissions/{plan-body.ts,plan-rule-editor.tsx}` and `messages/{ar,en}/commissions.json`. Re-run T030–T033.

## Phase 7 — US5 · Private PDF (P2)

**Goal and independent test** — Download a seeded submitted payslip in both languages under HR and self permissions.

[D1](owner-questions.md#d1), [D2](owner-questions.md#d2), [D3](owner-questions.md#d3) — T037–T038 use the agreed reduction, overtime and commission lines for the sample slip. Rendering always follows the frozen slip.

- [ ] T036 [P] [US5] Red own-only lists, foreign IDs, revoked grants, status, headers and multi-page bytes in `src/app/api/__tests__/salary-slip-pdf.pglite.test.ts`.
- [ ] T037 [P] [US5] Red translated breakdown, PDF actions, long names and error recovery in `src/components/payroll/__tests__/Payslip.test.tsx`.
- [ ] T038 [US5] Prove local font availability, licensing, Arabic shaping, embedding and deployment packaging before adopting PDFKit. Update `package.json`, `package-lock.json` and `src/lib/payroll/pdf.ts` for the proven renderer. Share sanitised projection in `src/lib/payroll/payslip.ts`.
- [ ] T039 [US5] Align `src/app/api/my/salary-slips/route.ts` and `src/app/api/my/salary-slips/[id]/route.ts`. Add `src/app/api/{salary-slips,my/salary-slips}/[id]/pdf/route.ts` and wire `src/app/c/[slug]/{hr,my}/salary-slips/[id]/page.tsx` with `messages/{ar,en}/staff.json`. Re-run T036–T037.

## Phase 8 — Release checks

[D1](owner-questions.md#d1), [D2](owner-questions.md#d2), [D3](owner-questions.md#d3), [D4](owner-questions.md#d4), [D5](owner-questions.md#d5) — T040 uses the quickstart amounts, settlement races, posting outcomes and salary thresholds under D1–D5.

- [ ] T040 Verify `specs/032-salon-payroll/quickstart.md` including both tenant deletion paths, races, PDF visual inspection, eight layouts per screen and existing `src/app/api/__tests__/payroll-runs-attendance.pglite.test.ts`. Run legacy payroll, 003 and 011–013 regressions.
- [ ] T041 Verify `drizzle/meta/_journal.json`, clean generation and all four constitution gates. Record evidence in `specs/032-salon-payroll/quickstart.md`. Follow `docs/pospay/PIPELINE.md` for independent review, debate and GitHub Codex review.

## Dependencies and implementation strategy

T001–T008 precede every story. US1 draft review is the first demonstration. US2 uses US1. US3 requires both. US4 and US5 can use seeded fixtures after foundation. Integrate shared screens sequentially and release the completed station together.
Parallel red examples within each phase are T009/T010, T017/T018, T023/T024, T030/T031 and T036/T037. Each green checkpoint includes all prior affected suites.
