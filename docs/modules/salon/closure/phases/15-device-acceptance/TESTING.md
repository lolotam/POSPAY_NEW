# SAL-P15-PHONE · TESTING

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

15.01–15.03 in the [field guide](../../SALON-TESTING-AND-FIXING.md). Desktop Chromium and database work provide no physical timing samples. See `executionEvidence.phases.SAL-P15-PHONE` in the trace for matching receipts. File overlap does not prove manual cases.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

Path evidence 3/4 (75.0%) across earlier runs. Unmatched in the original 41 receipts — ‘e2e/tests/attendance/salon-qr-attendance.spec.ts’. This does not establish correctness on an integrated candidate. [Run boundaries](../../SALON-TESTING.md).

Arm both clocks before each action. Record versions, attempts and failures on physical iPhone Safari and Android. Obtain operator signatures.

Prior refusal receipts do not close the armed stopwatch requirement.

Use [controlled environments](../../SALON-TESTING.md). Seed separate disposable companies A and B with restricted staff, owner and revoked user. Exercise `src/app/c/[slug]/attendance/page.tsx`.

1. Time armed in and out through visible confirmation separately per platform and action. 011 SC-001 starts at valid QR presentation (95% within 10s). 012 SC-001 starts at scan initiation (at least 19/20 within 15s). Keep denominators separate.
2. Reject camera and GPS, retry safely, test real receipt printer if used. Prior refusal evidence does not prove timing.
3. Compare read-back, persisted records and audit before and after. Attach sanitized input, expected and actual results with SHA. Repeat affected browser workflows in both directions. Never count a skipped suite.

## Related test leads

Use the applicable command in the testing index after checking each fixture guard. Full package associations live in TRACEABILITY.json.

- `e2e/tests/attendance/salon-qr-attendance.spec.ts`
- `src/app/api/__tests__/attendance-location.pglite.test.ts`
- `src/components/commissions/__tests__/payroll-allocation.test.tsx`
- `src/lib/attendance/__tests__/location.test.ts`

## Device worksheet

Use the [timing evidence helper](../../../../../../src/lib/attendance/test-support/real-device-timing-evidence.ts), [QR quickstart](../../../../../../specs/011-salon-qr-attendance/quickstart.md) and [location quickstart](../../../../../../specs/012-salon-location-shifts-lateness/quickstart.md). Confirm build SHA, tester authorization, synthetic branch, signed-in eligible staff, valid QR, supported device, OS/browser and clock synchronization. Arm the on-device timer before acting. Stop on the observable confirmation. Keep retries and failures.

| Family | Action | 011-SC-001 valid presentation | 012-SC-001 scan initiation |
| --- | --- | --- | --- |
| iPhone Safari | In | pending | pending |
| iPhone Safari | Out | pending | pending |
| Android | In | pending | pending |
| Android | Out | pending | pending |

Per cell record eligible denominator, successes, durations in ms, within-target count and share. For location perform at least 20 eligible trials per action with usable in-area readings, plus 30 adverse or boundary attempts per action. Test stale or inaccurate readings, denial, wrong site, duplicate retry and lost connection. Separate refusals from timing cohorts. For 011 SC-013 require no jsqr in initial bundles, no fallback fetch on native success and deferred decoder success on unsupported-native devices. Verify both modes. Attach only sanitized aggregates and operator disposition. No QR values, precise positions or identifiers.
