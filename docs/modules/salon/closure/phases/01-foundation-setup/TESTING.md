# SAL-P01-ACCESS · TESTING

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

Historical access and navigation run at 572c28de. No signed-in tenant walkthrough in this pass.

Use [controlled environments](../../SALON-TESTING.md). Seed separate disposable companies A and B with restricted staff, owner and revoked user. Exercise `src/app/c/[slug]/setup/page.tsx`.

1. Sign in via account, create a disposable salon, complete setup twice and compare defaults, roles and sidebar with a restricted second branch.
2. Inactive subscription, disabled branch, copied deep link or foreign slug must not grant access.
3. Compare read-back, persisted records and audit before and after. Attach sanitized input, expected and actual results with SHA. Repeat affected browser workflows in both directions. Never count a skipped suite.

## Related test leads

Use the applicable command in the testing index after checking each fixture guard. Full package associations live in TRACEABILITY.json.

- `src/app/api/__tests__/attendance-access.pglite.test.ts`
- `src/app/api/__tests__/attendance-controls-access.pglite.test.ts`
- `src/app/api/__tests__/attendance-navigation.pglite.test.ts`
- `src/app/api/__tests__/salon-4-6-access.pglite.test.ts`
- `src/app/api/__tests__/salon-payroll-access.pglite.test.ts`
- `src/app/c/[slug]/setup/_components/__tests__/SalonConfig.test.tsx`
- `src/components/attendance/__tests__/AttendanceNavigation.test.tsx`
- `src/lib/auth/__tests__/attendance-controls-permission.pglite.test.ts`
- `src/lib/auth/__tests__/attendance-permission.pglite.test.ts`
- `src/lib/navigation/__tests__/module-sidebar.salon-only.test.ts`
- `src/lib/navigation/__tests__/module-sidebar.salon.test.ts`
- `src/lib/navigation/__tests__/salon-4-6-navigation.test.ts`
- `src/lib/navigation/__tests__/staff-documents.test.ts`
- `src/lib/setup/__tests__/create-seed-data.salon.pglite.test.ts`
