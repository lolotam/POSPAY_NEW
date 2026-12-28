# SAL-P15-PHONE · TESTING

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

Prior refusal receipts do not close the armed stopwatch requirement.

Use [controlled environments](../../SALON-TESTING.md). Seed separate disposable companies A and B with restricted staff, owner and revoked user. Exercise `src/app/c/[slug]/attendance/page.tsx`.

1. Time armed in and out through visible confirmation separately per platform and action. Require at least 95% within 10 seconds in each required population.
2. Reject camera and GPS, retry safely, test real receipt printer if used. Prior refusal evidence does not prove timing.
3. Compare read-back, persisted records and audit before and after. Attach sanitized input, expected and actual results with SHA. Repeat affected browser workflows in both directions. Never count a skipped suite.

## Related test leads

Use the applicable command in the testing index after checking each fixture guard. Full package associations live in TRACEABILITY.json.

- `e2e/tests/attendance/salon-qr-attendance.spec.ts`
- `src/app/api/__tests__/attendance-location.pglite.test.ts`
- `src/components/commissions/__tests__/payroll-allocation.test.tsx`
- `src/lib/attendance/__tests__/location.test.ts`
