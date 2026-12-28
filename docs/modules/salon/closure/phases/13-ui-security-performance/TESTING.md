# SAL-P13-VIEW · TESTING

## 2026-12-28 - Read-only browser evidence

Authorized interactive login validated required fields and the disabled submit state, then reached the Arabic RTL dashboard. No tenant data was modified. One navigation showed seven HTTP 502 responses, including customers and subscription followed by successful retries, with 13 console errors. A separate owner-role read returned 200 for staff documents and subscription. The tenant privacy link returned 404 in both sessions. The host revision and database isolation were not established. Neither successful retries nor these observations certify the integrated build. Reproduce with isolated data before assigning a cause.

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 - Peer handoff

See [010:T077 navigation evidence](../03-staff-management/TESTING.md). This is the same test receipt. Independent integrated browser checks remain open.

## 2026-12-28 · Isolated candidate

13.01–13.03 in the [field guide](../../SALON-TESTING-AND-FIXING.md). 14 suites, 138 passes on access and UI. Offline Next compilation exposed seven unrecognized account font URLs. Strict allowlist fixed in ddb3479c with five passing regression checks. Offline build, deferred jsqr bundle check (chunk 9173) and T089 warm openings passed on 666ec242. T096 and the commission matrix passed. Subscription 404s and console output remain under investigation. See `executionEvidence.phases.SAL-P13-VIEW` in the trace for matching receipts. File overlap does not prove manual cases.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

Path evidence 14/14 (100.0%) across earlier runs. Every phase path has at least one historical pass. This does not establish correctness on an integrated candidate. [Run boundaries](../../SALON-TESTING.md).

Record console, network, translation, RTL/LTR and measured bundle and interaction timing at 390/820/1024/1440 widths.

Navigation suite 245 and access 45 at 572c28de. No current device acceptance.

Use [controlled environments](../../SALON-TESTING.md). Seed separate disposable companies A and B with restricted staff, owner and revoked user. Exercise `src/app/c/[slug]/service-appointments/page.tsx`.

1. Measure each affected target, tab order, focus trap and error live region. Capture AR and EN layout, console, network and bundle delta.
2. Revoke permission mid-session, retry without sensitive data and reject stale submissions. Verify no overflow at small widths.
3. Compare read-back, persisted records and audit before and after. Attach sanitized input, expected and actual results with SHA. Repeat affected browser workflows in both directions. Never count a skipped suite.

## Related test leads

Use the applicable command in the testing index after checking each fixture guard. Full package associations live in TRACEABILITY.json.

- `src/__tests__/attendance-bundle.test.ts`
- `src/app/api/__tests__/attendance-access.pglite.test.ts`
- `src/app/api/__tests__/attendance-controls-access.pglite.test.ts`
- `src/app/api/__tests__/attendance-navigation.pglite.test.ts`
- `src/app/api/__tests__/payroll-runs-money-guard.pglite.test.ts`
- `src/app/api/__tests__/salon-4-6-access.pglite.test.ts`
- `src/app/api/__tests__/salon-payroll-access.pglite.test.ts`
- `src/app/api/__tests__/salon-qa-guards.pglite.test.ts`
- `src/app/c/[slug]/__tests__/layout-tenant-binding.test.tsx`
- `src/components/attendance/__tests__/AttendanceNavigation.test.tsx`
- `src/lib/commissions/__tests__/salon-4-5-rule-guard.pglite.test.ts`
- `src/lib/navigation/__tests__/module-sidebar.salon-only.test.ts`
- `src/lib/navigation/__tests__/module-sidebar.salon.test.ts`
- `src/lib/navigation/__tests__/salon-4-6-navigation.test.ts`

[Scoped receipt](../../SALON-TESTING.md#2026-12-28-scoped-rechecks) — clock09leave10ui13. Count only applicable cases. Browser and phase acceptance remain open.
