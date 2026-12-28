# SAL-P09-CLOCK · TESTING

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

09.01–09.04 in the [field guide](../../SALON-TESTING-AND-FIXING.md). Presentation 6/6 closes the missing local receipt. QR policy and roster checks 83/83. Native roster 4/4 shared with 10. The 4.8 non-device browser case passed on 666ec242. The QR browser fixture passed 10/10 across both locales, four widths and simulated native and fallback paths. Route interception and fake camera inputs cannot certify a physical clock. Five previously unmatched staff, clock, correction, permission and period files passed 41/41 on isolated PG 18.7 (shared phases 03/09/10). See `executionEvidence.phases.SAL-P09-CLOCK` in the trace for matching receipts. File overlap does not prove manual cases.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

Path evidence 73/75 (97.3%) across earlier runs. Unmatched in the original 41 receipts — ‘e2e/tests/attendance/salon-qr-attendance.spec.ts’, ‘src/components/attendance/__tests__/presentation.test.ts’. This does not establish correctness on an integrated candidate. [Run boundaries](../../SALON-TESTING.md).

Test denial, QR reuse, location edge, server time and correction read-back in browser. Keep phone clocks in P15.

SALON413 · 38 pass / 0 fail / 0 skipped. Period locks · 5 pass / 0 fail / 0 skipped. JOB #35e is historical.

Use [controlled environments](../../SALON-TESTING.md). Seed separate disposable companies A and B with restricted staff, owner and revoked user. Exercise `src/app/c/[slug]/attendance/page.tsx`.

1. Clock in and out with fresh QR and accurate coordinates at boundary. Compare server time, branch and rest-day rules.
2. Reject reused identity, stale code, wrong branch and location refusal. Two eligible employees may share a rotating code.
3. Compare read-back, persisted records and audit before and after. Attach sanitized input, expected and actual results with SHA. Repeat affected browser workflows in both directions. Never count a skipped suite.

## Related test leads

Use the applicable command in the testing index after checking each fixture guard. Full package associations live in TRACEABILITY.json.

- `e2e/tests/attendance/salon-qr-attendance.spec.ts`
- `src/__tests__/attendance-bundle.test.ts`
- `src/__tests__/attendance-inventory.test.ts`
- `src/__tests__/session-provider-config.test.tsx`
- `src/app/api/__tests__/attendance-access.pglite.test.ts`
- `src/app/api/__tests__/attendance-app-user.pglite.test.ts`
- `src/app/api/__tests__/attendance-area.pglite.test.ts`
- `src/app/api/__tests__/attendance-clock-out.pglite.test.ts`
- `src/app/api/__tests__/attendance-clock.pglite.test.ts`
- `src/app/api/__tests__/attendance-controls-access.pglite.test.ts`
- `src/app/api/__tests__/attendance-display-token.pglite.test.ts`
- `src/app/api/__tests__/attendance-history.pglite.test.ts`
- `src/app/api/__tests__/attendance-limits.pglite.test.ts`
- `src/app/api/__tests__/attendance-location.pglite.test.ts`
- `src/app/api/__tests__/attendance-manager-correction.pglite.test.ts`
- `src/app/api/__tests__/attendance-navigation.pglite.test.ts`
- `src/app/api/__tests__/attendance-past-corrections.pglite.test.ts`
- `src/app/api/__tests__/attendance-punch-policy.pglite.test.ts`
- `src/app/api/__tests__/attendance-replay.pglite.test.ts`
- `src/app/api/__tests__/attendance-results.pglite.test.ts`
- `src/app/api/__tests__/attendance-roster.pglite.test.ts`
- `src/app/api/__tests__/attendance-settings.pglite.test.ts`
- `src/app/api/__tests__/payroll-runs-attendance.pglite.test.ts`
- `src/app/api/__tests__/salary-slip-pdf.pglite.test.ts`
- `src/app/api/account/companies/__tests__/delete-attendance-controls.pglite.test.ts`
- `src/app/c/[slug]/__tests__/layout-tenant-binding.test.tsx`
- `src/components/attendance/__tests__/AttendanceArea.test.tsx`
- `src/components/attendance/__tests__/AttendanceAreaUnset.test.tsx`
- `src/components/attendance/__tests__/AttendanceClockOut.test.tsx`
- `src/components/attendance/__tests__/AttendanceDecoder.test.tsx`
- `src/components/attendance/__tests__/AttendanceDisplay.test.tsx`
- `src/components/attendance/__tests__/AttendanceManagerCorrection.test.tsx`
- `src/components/attendance/__tests__/AttendanceNavigation.test.tsx`
- `src/components/attendance/__tests__/AttendancePolicy.test.tsx`
- `src/components/attendance/__tests__/AttendanceRecovery.test.tsx`
- `src/components/attendance/__tests__/AttendanceResults.test.tsx`
- `src/components/attendance/__tests__/AttendanceRoster.test.tsx`
- `src/components/attendance/__tests__/AttendanceRotationSettings.test.tsx`
- `src/components/attendance/__tests__/AttendanceScanner.test.tsx`
- `src/components/attendance/__tests__/AttendanceStatus.test.tsx`
- `src/components/attendance/__tests__/PastCorrection.test.tsx`
- `src/components/attendance/__tests__/presentation.test.ts`
- `src/components/pos/__tests__/BookingDraft.test.tsx`
- `src/components/pos/__tests__/ShiftStatus.test.tsx`
- `src/lib/attendance/__tests__/attendance-regression.pglite.test.ts`
- `src/lib/attendance/__tests__/clock-concurrency.pg.test.ts`
- `src/lib/attendance/__tests__/clock-out.pglite.test.ts`
- `src/lib/attendance/__tests__/clock.pglite.test.ts`
- `src/lib/attendance/__tests__/controls-fixture.pglite.test.ts`
- `src/lib/attendance/__tests__/historical-facts.pglite.test.ts`
- `src/lib/attendance/__tests__/history-controls.pglite.test.ts`
- `src/lib/attendance/__tests__/leave-results.pglite.test.ts`
- `src/lib/attendance/__tests__/location.test.ts`
- `src/lib/attendance/__tests__/manager-correction.pglite.test.ts`
- `src/lib/attendance/__tests__/past-correction.pg.test.ts`
- `src/lib/attendance/__tests__/period-protection.pg.test.ts`
- `src/lib/attendance/__tests__/period-protection.pglite.test.ts`
- `src/lib/attendance/__tests__/policy.pglite.test.ts`
- `src/lib/attendance/__tests__/privacy.test.ts`
- `src/lib/attendance/__tests__/punch-policy.test.ts`
- `src/lib/attendance/__tests__/rate-limit.pglite.test.ts`
- `src/lib/attendance/__tests__/results.test.ts`
- `src/lib/attendance/__tests__/roster-time.test.ts`
- `src/lib/attendance/__tests__/roster.pg.test.ts`
- `src/lib/attendance/__tests__/token.test.ts`
- `src/lib/attendance/__tests__/windows.pglite.test.ts`
- `src/lib/attendance/test-support/__tests__/real-device-timing-evidence.test.ts`
- `src/lib/auth/__tests__/attendance-controls-permission.pglite.test.ts`
- `src/lib/auth/__tests__/attendance-permission.pglite.test.ts`
- `src/lib/billing/__tests__/delete-tenant-attendance-controls.pglite.test.ts`
- `src/lib/billing/__tests__/delete-tenant-attendance.pglite.test.ts`
- `src/lib/db/__tests__/attendance-controls-migration.pglite.test.ts`
- `src/lib/db/__tests__/attendance-controls-rls.pglite.test.ts`
- `src/lib/db/__tests__/attendance-migration.pglite.test.ts`
- `src/lib/db/__tests__/attendance-rls.pglite.test.ts`

[Scoped receipt](../../SALON-TESTING.md#2026-12-28-scoped-rechecks) — clock09leave10ui13. Count only applicable cases. Browser and phase acceptance remain open.
