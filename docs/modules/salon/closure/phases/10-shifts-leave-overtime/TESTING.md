# SAL-P10-RACE · TESTING

## 2026-12-29 - Main 6b789bd3

Leave and overtime fixtures passed 83/83 in isolated PostgreSQL 18.7. See the [test ledger](../../SALON-TESTING.md).

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

10.01–10.04 in the [field guide](../../SALON-TESTING-AND-FIXING.md). Real PG leave/overtime 85/85. Roster 4/4 also covers phase 09. Roster scratch disposal removes fixtures left after pool teardown. T097 passed 8/8 in Chromium on 666ec242 including notices, employee transfer, roster changes, cross-year leave, overtime, role denial, competing approvals and payroll protection. See the PG-B follow-up for period and access checks. See `executionEvidence.phases.SAL-P10-RACE` in the trace for matching receipts. File overlap does not prove manual cases.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

Path evidence 111/114 (97.4%) across earlier runs. Unmatched in the original 41 receipts — ‘e2e/tests/attendance/salon-qr-attendance.spec.ts’, ‘e2e/tests/salon/leave-overtime-t097.spec.ts’, ‘src/components/attendance/__tests__/presentation.test.ts’. This does not establish correctness on an integrated candidate. [Run boundaries](../../SALON-TESTING.md).

Repeat concurrent approval and debit, cancellations, cross-month rest days and revoked-manager cases via an authenticated journey.

Initial PG · 78 pass / 7 fail / 0 skipped. After test harness correction · 85 pass / 0 fail / 0 skipped.

Use [controlled environments](../../SALON-TESTING.md). Seed separate disposable companies A and B with restricted staff, owner and revoked user. Exercise `src/lib/leave/__tests__/leave-decisions.pg.test.ts`.

1. Submit across month boundary, skip rest date, race approval and overtime against payroll in both orders. Verify balance and period lock.
2. Revoked approver, concurrent debit, protected period or cancelled payroll must preserve expected status and ledger.
3. Compare read-back, persisted records and audit before and after. Attach sanitized input, expected and actual results with SHA. Repeat affected browser workflows in both directions. Never count a skipped suite.

## Related test leads

Use the applicable command in the testing index after checking each fixture guard. Full package associations live in TRACEABILITY.json.

- `e2e/tests/attendance/salon-qr-attendance.spec.ts`
- `e2e/tests/salon/leave-overtime-t097.spec.ts`
- `src/__tests__/attendance-bundle.test.ts`
- `src/__tests__/attendance-inventory.test.ts`
- `src/__tests__/leave-overtime-inventory.test.ts`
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
- `src/app/api/__tests__/leave-allowances.pglite.test.ts`
- `src/app/api/__tests__/leave-decisions.pglite.test.ts`
- `src/app/api/__tests__/leave-notifications.pglite.test.ts`
- `src/app/api/__tests__/leave-overtime.pglite.test.ts`
- `src/app/api/__tests__/leave-period.pglite.test.ts`
- `src/app/api/__tests__/leave-personal.pglite.test.ts`
- `src/app/api/__tests__/leave-retirement.pglite.test.ts`
- `src/app/api/__tests__/leave-transfer.pglite.test.ts`
- `src/app/api/__tests__/payroll-runs-attendance.pglite.test.ts`
- `src/app/api/__tests__/salary-slip-pdf.pglite.test.ts`
- `src/app/api/account/companies/__tests__/delete-attendance-controls.pglite.test.ts`
- `src/app/api/account/companies/__tests__/delete-leave-overtime.pglite.test.ts`
- `src/app/c/[slug]/__tests__/layout-leave-approver-routes.test.tsx`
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
- `src/components/leave/__tests__/LeaveAllowances.test.tsx`
- `src/components/leave/__tests__/LeaveDecisions.test.tsx`
- `src/components/leave/__tests__/MyLeave.test.tsx`
- `src/components/leave/__tests__/Overtime.test.tsx`
- `src/components/leave/__tests__/PayrollPendingItems.test.tsx`
- `src/components/leave/__tests__/PeriodFacts.test.tsx`
- `src/components/leave/__tests__/StationScreens.test.tsx`
- `src/components/pos/__tests__/BookingDraft.test.tsx`
- `src/components/pos/__tests__/ShiftStatus.test.tsx`
- `src/lib/accounting/__tests__/salon-4-6-gl-interleave.pg.test.ts`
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
- `src/lib/auth/__tests__/leave-overtime-permission.pglite.test.ts`
- `src/lib/auth/__tests__/require-fresh-permission-interleave.pg.test.ts`
- `src/lib/billing/__tests__/delete-tenant-attendance-controls.pglite.test.ts`
- `src/lib/billing/__tests__/delete-tenant-attendance.pglite.test.ts`
- `src/lib/billing/__tests__/delete-tenant-leave-overtime.pglite.test.ts`
- `src/lib/commissions/__tests__/salon-4-6-payment-interleave.pg.test.ts`
- `src/lib/db/__tests__/attendance-controls-migration.pglite.test.ts`
- `src/lib/db/__tests__/attendance-controls-rls.pglite.test.ts`
- `src/lib/db/__tests__/attendance-migration.pglite.test.ts`
- `src/lib/db/__tests__/attendance-rls.pglite.test.ts`
- `src/lib/db/__tests__/leave-overtime-migration.pglite.test.ts`
- `src/lib/db/__tests__/leave-overtime-rls.pglite.test.ts`
- `src/lib/leave/__tests__/access-leave-overtime.pglite.test.ts`
- `src/lib/leave/__tests__/allowances.pglite.test.ts`
- `src/lib/leave/__tests__/approval-grants.pg.test.ts`
- `src/lib/leave/__tests__/calendar.test.ts`
- `src/lib/leave/__tests__/leave-decisions.pg.test.ts`
- `src/lib/leave/__tests__/notices.pglite.test.ts`
- `src/lib/leave/__tests__/overtime.pg.test.ts`
- `src/lib/leave/__tests__/overtime.test.ts`
- `src/lib/leave/__tests__/period-facts.pglite.test.ts`
- `src/lib/leave/__tests__/period-protection.pglite.test.ts`
- `src/lib/leave/__tests__/preview.pglite.test.ts`
- `src/lib/leave/__tests__/roster-coverage.pglite.test.ts`
- `src/lib/navigation/__tests__/leave-overtime-sidebar.test.ts`

[Scoped receipt](../../SALON-TESTING.md#2026-12-28-scoped-rechecks) — clock09leave10ui13. Count only applicable cases. Browser and phase acceptance remain open.
