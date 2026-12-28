# SAL-P11-PAY · TESTING

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

11.01–11.04 in the [field guide](../../SALON-TESTING-AND-FIXING.md). F5 at d23c3d33 has two recorded approvals. The previous 82 checks belong to F5 and do not prove staging. The assembled QA export passed 52/52 in a supervised disposable PostgreSQL 18.7 cluster (20 process, 14 settlement, 10 locks, 8 salary). The 26-file payroll and GL batch returned 575/575, shared with phase 12. Preserve the T068 F5 receipt at d23c3d33 separately from this combined 52. See `executionEvidence.phases.SAL-P11-PAY` in the trace for matching receipts. File overlap does not prove manual cases.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

Path evidence 27/27 (100.0%) across earlier runs. Every phase path has at least one historical pass. This does not establish correctness on an integrated candidate. [Run boundaries](../../SALON-TESTING.md).

Compare HR, employee and PDF in AR and EN, with and without structure. Repeat rollback, swapped reversal legs, event timing and 52 interleavings on integration.

On d23c3d33 F5 passed 28 local checks, 52 supervised interleavings and two PG void checks. Both reviewers approved F5. T069/T041 remain on hold.

Use [controlled environments](../../SALON-TESTING.md). Seed separate disposable companies A and B with restricted staff, owner and revoked user. Exercise `src/app/c/[slug]/hr/payroll-runs/page.tsx`.

1. Preview a scoped period, confirm absences, deduct an advance and include approved commission once. Submit, cancel and rerun, verify slip and ledger.
2. Reject stale source, duplicate slip, cross-tenant access, revoked approval and competing leave, advance or commission.
3. Compare read-back, persisted records and audit before and after. Attach sanitized input, expected and actual results with SHA. Repeat affected browser workflows in both directions. Never count a skipped suite.

## Related test leads

Use the applicable command in the testing index after checking each fixture guard. Full package associations live in TRACEABILITY.json.

- `src/app/api/__tests__/payroll-pending-items.pglite.test.ts`
- `src/app/api/__tests__/payroll-runs-attendance.pglite.test.ts`
- `src/app/api/__tests__/payroll-runs-money-guard.pglite.test.ts`
- `src/app/api/__tests__/payroll-runs-warnings.pglite.test.ts`
- `src/app/api/__tests__/salary-slip-pdf.pglite.test.ts`
- `src/app/api/__tests__/salary-slips-warnings.pglite.test.ts`
- `src/app/api/__tests__/salon-payroll-access.pglite.test.ts`
- `src/app/api/__tests__/salon-payroll-draft.pglite.test.ts`
- `src/app/api/__tests__/salon-payroll-process.pglite.test.ts`
- `src/components/commissions/__tests__/payroll-allocation.test.tsx`
- `src/components/leave/__tests__/PayrollPendingItems.test.tsx`
- `src/components/payroll/__tests__/Payslip.test.tsx`
- `src/components/payroll/__tests__/Review.test.tsx`
- `src/lib/accounting/__tests__/salon-payroll.pglite.test.ts`
- `src/lib/db/__tests__/salon-payroll.pglite.test.ts`
- `src/lib/payroll/__tests__/compute-salary-slip-proration.test.ts`
- `src/lib/payroll/__tests__/compute-salary-slip.money.test.ts`
- `src/lib/payroll/__tests__/compute-salary-slip.test.ts`
- `src/lib/payroll/__tests__/formula-engine.test.ts`
- `src/lib/payroll/__tests__/monthly.test.ts`
- `src/lib/payroll/__tests__/period.pglite.test.ts`
- `src/lib/payroll/__tests__/process.pg.test.ts`
- `src/lib/payroll/__tests__/settlement.pg.test.ts`
- `src/lib/payroll/__tests__/statements.pglite.test.ts`
- `src/lib/payroll/__tests__/transaction-locks.pg.test.ts`
- `src/lib/payroll/__tests__/transaction.pglite.test.ts`
- `src/lib/payroll/__tests__/payslip-selection.test.ts`

[Scoped receipt](../../SALON-TESTING.md#2026-12-28-scoped-rechecks) — f5round2, payF5round2, voidsalon. Count only applicable cases. Browser and phase acceptance remain open.
