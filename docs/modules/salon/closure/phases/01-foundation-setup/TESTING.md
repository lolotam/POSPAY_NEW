# SAL-P01-ACCESS · TESTING

## 2026-12-28 - Read-only browser evidence

Authorized interactive login validated required fields and the disabled submit state, then reached the Arabic RTL dashboard. No tenant data was modified. One navigation showed seven HTTP 502 responses, including customers and subscription followed by successful retries, with 13 console errors. A separate owner-role read returned 200 for staff documents and subscription. The tenant privacy link returned 404 in both sessions. The host revision and database isolation were not established. Neither successful retries nor these observations certify the integrated build. Reproduce with isolated data before assigning a cause.

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

01.01–01.03 in the [field guide](../../SALON-TESTING-AND-FIXING.md). 19 suites, 197 passes for setup, entitlements and related access. A separate synthetic Salon registration ran 6/6 on 666ec242 (reg2). Fresh Arabic default, API registration and company creation and UI sign-in passed. Initial dashboard navigation redirected to setup, so a visible main area alone cannot certify dashboard readiness. SETUP-salon-000–002 passed. The database confirmed setup_completed_at for the one synthetic Salon. The settings test timed out on networkidle, leaving eight cases unexecuted in setup1. SETUP-salon-003 repeated the 30 s timeout. The independent 004–011 run passed all eight. The probe then failed on a glob treated as literal. The final slug and exact pathname assertions passed in 7.6 s with no console errors (setup5). This gives 12 distinct passing Salon checks across runs. Other business types were not rerun. See `executionEvidence.phases.SAL-P01-ACCESS` in the trace for matching receipts. File overlap does not prove manual cases.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

Path evidence 14/14 (100.0%) across earlier runs. Every phase path has at least one historical pass. This does not establish correctness on an integrated candidate. [Run boundaries](../../SALON-TESTING.md).

Exercise owner, receptionist, cashier, disabled branch and direct URL denial in disposable tenants.

setup02 and setupServiceAccess on 56d90481 cover seed, navigation, revocation, access and setup contracts. Browser roles still open.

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

[Scoped receipt](../../SALON-TESTING.md#2026-12-28-scoped-rechecks) — setup02, setupServiceAccess. Count only applicable cases. Browser and phase acceptance remain open.
