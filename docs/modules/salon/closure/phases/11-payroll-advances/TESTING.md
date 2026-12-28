# SAL-P11-PAY · TESTING

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

Historical JOB #73b and separate 52/52 reruns on af00b109 and the F5 product blobs in f29fa5af. See [supervised receipt](../../SALON-TESTING.md#windows-supervised-rerun). T069/T041 HOLD for staging, review and acceptance.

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
