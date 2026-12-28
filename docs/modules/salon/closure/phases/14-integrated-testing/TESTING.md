# SAL-P14-DAY · TESTING

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

14.01–14.03 in the [field guide](../../SALON-TESTING-AND-FIXING.md). Temporary candidate d75db948 combines the three snapshots without changing an integration branch. Additional 666ec242 checks were separate fixture runs. They do not constitute a single day or an integrated trace. See `executionEvidence.phases.SAL-P14-DAY` in the trace for matching receipts. File overlap does not prove manual cases.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

Path evidence 0/7 (0.0%) across earlier runs. Unmatched in the original 41 receipts — ‘e2e/tests/attendance/salon-qr-attendance.spec.ts’, ‘e2e/tests/salon-commission-statements.spec.ts’, ‘e2e/tests/salon/deposits.spec.ts’, ‘e2e/tests/salon/leave-overtime-t097.spec.ts’, ‘e2e/tests/salon/phase4-closure.spec.ts’, ‘e2e/tests/salon/staff-file-t096.spec.ts’, ‘e2e/tests/salon/stations-48-410-t089.spec.ts’. This does not establish correctness on an integrated candidate. [Run boundaries](../../SALON-TESTING.md).

Run the seven named browser suites as applicable across both locales with two tenants. Reconcile sale, deposit, commission, payroll and teardown.

JOB #37b/c 9/9 and 56/56 historical. Current closure runtime requires verified outbound denial.

Use [controlled environments](../../SALON-TESTING.md). Seed separate disposable companies A and B with restricted staff, owner and revoked user. Exercise `e2e/tests/salon/phase4-closure.spec.ts`.

1. Trace a staff day from roster and booking to sale, tender, deposit, commission and payroll. Match every seeded balance and event count.
2. Disallow external network, real customer data, replay side effects, skipped cases and leaked fixture state.
3. Compare read-back, persisted records and audit before and after. Attach sanitized input, expected and actual results with SHA. Repeat affected browser workflows in both directions. Never count a skipped suite.

## Related test leads

Use the applicable command in the testing index after checking each fixture guard. Full package associations live in TRACEABILITY.json.

- `e2e/tests/attendance/salon-qr-attendance.spec.ts`
- `e2e/tests/salon-commission-statements.spec.ts`
- `e2e/tests/salon/deposits.spec.ts`
- `e2e/tests/salon/leave-overtime-t097.spec.ts`
- `e2e/tests/salon/phase4-closure.spec.ts`
- `e2e/tests/salon/staff-file-t096.spec.ts`
- `e2e/tests/salon/stations-48-410-t089.spec.ts`
