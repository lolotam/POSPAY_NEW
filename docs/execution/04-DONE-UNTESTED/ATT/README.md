# ATT · الحضور

[Start](../../START-HERE.md) · [Timeline](../../PROJECT-TIMELINE.html) · [Unit records](../../execution-index.json) · [Evidence rules](../../evidence/README.md)

[Module](../../../modules/attendance/README.md) · [Rules](../../../engineering/BUSINESS-INVARIANTS.md) · [Delivery policy](../../../delivery-pipeline.md)

Candidate `6ab399e143d1f5a3d0221fd940b2cd7f77fa3851` · original 02 → Existing workflows · T2 · milestone A · acceptance pending. No admission.

## Boundary

Connect rolling QR and location evidence to authorized punches, corrections and shift dates.

QR attendance, shift locality and corrections

No direct product delta identified. Carry prior provisional classification, no new acceptance.

Historical evidence only · No scoped pass credited here.

Original source · [specs/011-salon-qr-attendance/spec.md](../../../../specs/011-salon-qr-attendance/spec.md) · [specs/011-salon-qr-attendance/plan.md](../../../../specs/011-salon-qr-attendance/plan.md) · [specs/011-salon-qr-attendance/tasks.md](../../../../specs/011-salon-qr-attendance/tasks.md) · [specs/012-salon-location-shifts-lateness/spec.md](../../../../specs/012-salon-location-shifts-lateness/spec.md) · [specs/012-salon-location-shifts-lateness/plan.md](../../../../specs/012-salon-location-shifts-lateness/plan.md) · [specs/012-salon-location-shifts-lateness/tasks.md](../../../../specs/012-salon-location-shifts-lateness/tasks.md)

Input packages · [HR](../HR/README.md)

Decision IDs · 032:D1, 032:D2, G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order · Issues — · Gates B7

## Work contract

Capture armed mobile end-to-end timing, location denial and cross-midnight attendance



Read before proposing writes · [drizzle/0170_salon_qr_attendance.sql](../../../../drizzle/0170_salon_qr_attendance.sql) · [drizzle/0174_salon_attendance_controls.sql](../../../../drizzle/0174_salon_attendance_controls.sql) · [src/app/api/attendance/area/route.ts](../../../../src/app/api/attendance/area/route.ts) · [src/app/api/attendance/clock/route.ts](../../../../src/app/api/attendance/clock/route.ts) · [src/app/api/attendance/display-token/route.ts](../../../../src/app/api/attendance/display-token/route.ts) · [src/app/api/attendance/manager-correction/route.ts](../../../../src/app/api/attendance/manager-correction/route.ts) · [src/app/api/attendance/past-corrections/preview/route.ts](../../../../src/app/api/attendance/past-corrections/preview/route.ts) · [src/app/api/attendance/past-corrections/route.ts](../../../../src/app/api/attendance/past-corrections/route.ts) · [src/app/api/attendance/past-grants/route.ts](../../../../src/app/api/attendance/past-grants/route.ts) · [src/app/api/attendance/policy/route.ts](../../../../src/app/api/attendance/policy/route.ts) · [src/app/api/attendance/results/route.ts](../../../../src/app/api/attendance/results/route.ts) · [src/app/api/attendance/roster/preview/route.ts](../../../../src/app/api/attendance/roster/preview/route.ts) · [src/app/api/attendance/roster/route.ts](../../../../src/app/api/attendance/roster/route.ts) · [src/app/api/attendance/settings/route.ts](../../../../src/app/api/attendance/settings/route.ts) · [src/app/api/attendance/shifts/route.ts](../../../../src/app/api/attendance/shifts/route.ts) · [src/app/api/my/attendance/navigation/route.ts](../../../../src/app/api/my/attendance/navigation/route.ts) · [src/app/api/my/attendance/results/route.ts](../../../../src/app/api/my/attendance/results/route.ts) · [src/app/api/my/attendance/roster/route.ts](../../../../src/app/api/my/attendance/roster/route.ts) · [src/app/api/my/attendance/route.ts](../../../../src/app/api/my/attendance/route.ts) · [src/app/c/(presentation)/(slug)/attendance/display/layout.tsx](../../../../src/app/c/%28presentation%29/%5Bslug%5D/attendance/display/layout.tsx) · [src/app/c/(presentation)/(slug)/attendance/display/page.tsx](../../../../src/app/c/%28presentation%29/%5Bslug%5D/attendance/display/page.tsx) · [src/app/c/(slug)/attendance/manager-correction/page.tsx](../../../../src/app/c/%5Bslug%5D/attendance/manager-correction/page.tsx) · [src/app/c/(slug)/attendance/page.tsx](../../../../src/app/c/%5Bslug%5D/attendance/page.tsx) · [src/app/c/(slug)/attendance/past-corrections/page.tsx](../../../../src/app/c/%5Bslug%5D/attendance/past-corrections/page.tsx) · [src/app/c/(slug)/attendance/results/page.tsx](../../../../src/app/c/%5Bslug%5D/attendance/results/page.tsx) · [src/app/c/(slug)/attendance/roster/page.tsx](../../../../src/app/c/%5Bslug%5D/attendance/roster/page.tsx) · [src/app/c/(slug)/attendance/settings/page.tsx](../../../../src/app/c/%5Bslug%5D/attendance/settings/page.tsx) · [src/components/attendance/AttendanceArea.tsx](../../../../src/components/attendance/AttendanceArea.tsx) · [src/components/attendance/AttendanceDisplay.tsx](../../../../src/components/attendance/AttendanceDisplay.tsx) · [src/components/attendance/AttendanceManagerCorrection.tsx](../../../../src/components/attendance/AttendanceManagerCorrection.tsx) · [src/components/attendance/AttendancePolicy.tsx](../../../../src/components/attendance/AttendancePolicy.tsx) · [src/components/attendance/AttendanceResults.tsx](../../../../src/components/attendance/AttendanceResults.tsx) · [src/components/attendance/AttendanceRoster.tsx](../../../../src/components/attendance/AttendanceRoster.tsx) · [src/components/attendance/AttendanceRotationSettings.tsx](../../../../src/components/attendance/AttendanceRotationSettings.tsx) · [src/components/attendance/AttendanceScanner.tsx](../../../../src/components/attendance/AttendanceScanner.tsx) · [src/components/attendance/AttendanceStatus.tsx](../../../../src/components/attendance/AttendanceStatus.tsx) · [src/components/attendance/PastCorrection.tsx](../../../../src/components/attendance/PastCorrection.tsx) · [src/components/attendance/navigation.ts](../../../../src/components/attendance/navigation.ts) · [src/components/attendance/presentation.ts](../../../../src/components/attendance/presentation.ts) · [src/components/attendance/submission.ts](../../../../src/components/attendance/submission.ts) · [src/components/attendance/test-support.tsx](../../../../src/components/attendance/test-support.tsx) · [src/components/pos/ShiftStatus.tsx](../../../../src/components/pos/ShiftStatus.tsx) · [src/lib/attendance/access.ts](../../../../src/lib/attendance/access.ts) · [src/lib/attendance/area.ts](../../../../src/lib/attendance/area.ts) · [src/lib/attendance/cleanup.ts](../../../../src/lib/attendance/cleanup.ts) · [src/lib/attendance/clock.ts](../../../../src/lib/attendance/clock.ts) · [src/lib/attendance/diagnostics.ts](../../../../src/lib/attendance/diagnostics.ts) · [src/lib/attendance/enablement.ts](../../../../src/lib/attendance/enablement.ts) · [src/lib/attendance/history.ts](../../../../src/lib/attendance/history.ts) · [src/lib/attendance/http.ts](../../../../src/lib/attendance/http.ts) · [src/lib/attendance/limit-response.ts](../../../../src/lib/attendance/limit-response.ts) · [src/lib/attendance/limits.ts](../../../../src/lib/attendance/limits.ts) · [src/lib/attendance/location.ts](../../../../src/lib/attendance/location.ts) · [src/lib/attendance/manager-correction.ts](../../../../src/lib/attendance/manager-correction.ts) · [src/lib/attendance/navigation.ts](../../../../src/lib/attendance/navigation.ts) · [src/lib/attendance/past-correction.ts](../../../../src/lib/attendance/past-correction.ts) · [src/lib/attendance/past-grants.ts](../../../../src/lib/attendance/past-grants.ts) · [src/lib/attendance/period-protection.ts](../../../../src/lib/attendance/period-protection.ts) · [src/lib/attendance/policy.ts](../../../../src/lib/attendance/policy.ts) · [src/lib/attendance/punch-policy.ts](../../../../src/lib/attendance/punch-policy.ts) · [src/lib/attendance/rate-limit.ts](../../../../src/lib/attendance/rate-limit.ts) · [src/lib/attendance/results.ts](../../../../src/lib/attendance/results.ts) · [src/lib/attendance/roster-time.ts](../../../../src/lib/attendance/roster-time.ts) · [src/lib/attendance/roster.ts](../../../../src/lib/attendance/roster.ts) · [src/lib/attendance/settings.ts](../../../../src/lib/attendance/settings.ts) · [src/lib/attendance/test-support/attendance-controls.ts](../../../../src/lib/attendance/test-support/attendance-controls.ts) · [src/lib/attendance/test-support/deletion.ts](../../../../src/lib/attendance/test-support/deletion.ts) · [src/lib/attendance/test-support/fixtures.ts](../../../../src/lib/attendance/test-support/fixtures.ts) · [src/lib/attendance/test-support/real-device-timing-evidence.ts](../../../../src/lib/attendance/test-support/real-device-timing-evidence.ts) · [src/lib/attendance/test-support/routes.ts](../../../../src/lib/attendance/test-support/routes.ts) · [src/lib/attendance/token.ts](../../../../src/lib/attendance/token.ts) · [src/lib/attendance/windows.ts](../../../../src/lib/attendance/windows.ts) · [src/lib/leave/test-support/shifts.ts](../../../../src/lib/leave/test-support/shifts.ts) · [src/lib/validation/schemas/attendance.ts](../../../../src/lib/validation/schemas/attendance.ts)

UI · [src/app/c/(slug)/attendance/page.tsx](../../../../src/app/c/%5Bslug%5D/attendance/page.tsx) · [src/app/c/(slug)/attendance/roster/page.tsx](../../../../src/app/c/%5Bslug%5D/attendance/roster/page.tsx) · [src/app/c/(slug)/attendance/results/page.tsx](../../../../src/app/c/%5Bslug%5D/attendance/results/page.tsx) · [src/app/c/(slug)/attendance/settings/page.tsx](../../../../src/app/c/%5Bslug%5D/attendance/settings/page.tsx) · [src/app/c/(slug)/attendance/past-corrections/page.tsx](../../../../src/app/c/%5Bslug%5D/attendance/past-corrections/page.tsx) · [src/app/c/(slug)/attendance/manager-correction/page.tsx](../../../../src/app/c/%5Bslug%5D/attendance/manager-correction/page.tsx) · [src/app/c/(presentation)/(slug)/attendance/display/page.tsx](../../../../src/app/c/%28presentation%29/%5Bslug%5D/attendance/display/page.tsx)

API · [src/app/api/my/attendance/route.ts](../../../../src/app/api/my/attendance/route.ts) · [src/app/api/attendance/area/route.ts](../../../../src/app/api/attendance/area/route.ts) · [src/app/api/attendance/clock/route.ts](../../../../src/app/api/attendance/clock/route.ts) · [src/app/api/attendance/policy/route.ts](../../../../src/app/api/attendance/policy/route.ts) · [src/app/api/attendance/roster/route.ts](../../../../src/app/api/attendance/roster/route.ts) · [src/app/api/attendance/shifts/route.ts](../../../../src/app/api/attendance/shifts/route.ts) · [src/app/api/attendance/results/route.ts](../../../../src/app/api/attendance/results/route.ts) · [src/app/api/attendance/settings/route.ts](../../../../src/app/api/attendance/settings/route.ts) · [src/app/api/my/attendance/roster/route.ts](../../../../src/app/api/my/attendance/roster/route.ts) · [src/app/api/my/attendance/results/route.ts](../../../../src/app/api/my/attendance/results/route.ts) · [src/app/api/attendance/past-grants/route.ts](../../../../src/app/api/attendance/past-grants/route.ts) · [src/app/api/attendance/display-token/route.ts](../../../../src/app/api/attendance/display-token/route.ts) · [src/app/api/my/attendance/navigation/route.ts](../../../../src/app/api/my/attendance/navigation/route.ts) · [src/app/api/attendance/roster/preview/route.ts](../../../../src/app/api/attendance/roster/preview/route.ts) · [src/app/api/attendance/past-corrections/route.ts](../../../../src/app/api/attendance/past-corrections/route.ts) · [src/app/api/attendance/manager-correction/route.ts](../../../../src/app/api/attendance/manager-correction/route.ts) · [src/app/api/attendance/past-corrections/preview/route.ts](../../../../src/app/api/attendance/past-corrections/preview/route.ts)

Data · attendance_areas, attendance_occurrences, attendance_past_corrections, attendance_past_grants, attendance_policies, attendance_qr_settings, attendance_rate_limits, attendance_records, attendance_shift_definitions, attendance_window_consumptions · history 0170_salon_qr_attendance, 0174_salon_attendance_controls. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.

Coordination · —. Proposed paths are review leads only. No write is permitted until a named task, exact file allowlist and lease are approved. Preserve caller compatibility, branch access and the original transaction lock order.

Candidate receipts · src/app/api/__tests__/salary-slip-pdf.pglite.test.ts ('passed', {'passed': 15})

## Independent testing

Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only. desktop and narrow viewport, Arabic RTL and English LTR, keyboard and touch. isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks. paired device, disconnect/reconnect and physical evidence where applicable.

Existing or adjacent suite leads · [src/__tests__/attendance-bundle.test.ts](../../../../src/__tests__/attendance-bundle.test.ts) · [src/__tests__/attendance-inventory.test.ts](../../../../src/__tests__/attendance-inventory.test.ts) · [src/lib/attendance/__tests__/token.test.ts](../../../../src/lib/attendance/__tests__/token.test.ts) · [src/lib/attendance/__tests__/privacy.test.ts](../../../../src/lib/attendance/__tests__/privacy.test.ts) · [src/lib/attendance/__tests__/results.test.ts](../../../../src/lib/attendance/__tests__/results.test.ts) · [src/lib/attendance/__tests__/location.test.ts](../../../../src/lib/attendance/__tests__/location.test.ts) · [src/lib/attendance/__tests__/roster.pg.test.ts](../../../../src/lib/attendance/__tests__/roster.pg.test.ts) · [e2e/tests/attendance/salon-qr-attendance.spec.ts](../../../../e2e/tests/attendance/salon-qr-attendance.spec.ts) · [src/lib/attendance/__tests__/roster-time.test.ts](../../../../src/lib/attendance/__tests__/roster-time.test.ts) · [src/lib/attendance/__tests__/clock.pglite.test.ts](../../../../src/lib/attendance/__tests__/clock.pglite.test.ts) · [src/lib/attendance/__tests__/punch-policy.test.ts](../../../../src/lib/attendance/__tests__/punch-policy.test.ts) · [src/lib/attendance/__tests__/policy.pglite.test.ts](../../../../src/lib/attendance/__tests__/policy.pglite.test.ts) · [src/lib/db/__tests__/attendance-rls.pglite.test.ts](../../../../src/lib/db/__tests__/attendance-rls.pglite.test.ts) · [src/lib/attendance/__tests__/windows.pglite.test.ts](../../../../src/lib/attendance/__tests__/windows.pglite.test.ts) · [src/app/api/__tests__/attendance-area.pglite.test.ts](../../../../src/app/api/__tests__/attendance-area.pglite.test.ts) · [src/app/api/__tests__/attendance-clock.pglite.test.ts](../../../../src/app/api/__tests__/attendance-clock.pglite.test.ts) · [src/lib/attendance/__tests__/clock-out.pglite.test.ts](../../../../src/lib/attendance/__tests__/clock-out.pglite.test.ts) · [src/app/api/__tests__/attendance-access.pglite.test.ts](../../../../src/app/api/__tests__/attendance-access.pglite.test.ts) · [src/app/api/__tests__/attendance-limits.pglite.test.ts](../../../../src/app/api/__tests__/attendance-limits.pglite.test.ts) · [src/app/api/__tests__/attendance-replay.pglite.test.ts](../../../../src/app/api/__tests__/attendance-replay.pglite.test.ts) · [src/app/api/__tests__/attendance-roster.pglite.test.ts](../../../../src/app/api/__tests__/attendance-roster.pglite.test.ts) · [src/lib/attendance/__tests__/rate-limit.pglite.test.ts](../../../../src/lib/attendance/__tests__/rate-limit.pglite.test.ts) · [src/app/api/__tests__/attendance-history.pglite.test.ts](../../../../src/app/api/__tests__/attendance-history.pglite.test.ts) · [src/app/api/__tests__/attendance-results.pglite.test.ts](../../../../src/app/api/__tests__/attendance-results.pglite.test.ts) · [src/lib/attendance/__tests__/past-correction.pg.test.ts](../../../../src/lib/attendance/__tests__/past-correction.pg.test.ts) · [src/app/api/__tests__/attendance-app-user.pglite.test.ts](../../../../src/app/api/__tests__/attendance-app-user.pglite.test.ts) · [src/app/api/__tests__/attendance-location.pglite.test.ts](../../../../src/app/api/__tests__/attendance-location.pglite.test.ts) · [src/app/api/__tests__/attendance-settings.pglite.test.ts](../../../../src/app/api/__tests__/attendance-settings.pglite.test.ts) · [src/components/attendance/__tests__/presentation.test.ts](../../../../src/components/attendance/__tests__/presentation.test.ts) · [src/lib/db/__tests__/attendance-migration.pglite.test.ts](../../../../src/lib/db/__tests__/attendance-migration.pglite.test.ts) · [src/app/api/__tests__/attendance-clock-out.pglite.test.ts](../../../../src/app/api/__tests__/attendance-clock-out.pglite.test.ts) · [src/lib/attendance/__tests__/clock-concurrency.pg.test.ts](../../../../src/lib/attendance/__tests__/clock-concurrency.pg.test.ts) · [src/lib/attendance/__tests__/leave-results.pglite.test.ts](../../../../src/lib/attendance/__tests__/leave-results.pglite.test.ts) · [src/lib/attendance/__tests__/period-protection.pg.test.ts](../../../../src/lib/attendance/__tests__/period-protection.pg.test.ts) · [src/app/api/__tests__/attendance-navigation.pglite.test.ts](../../../../src/app/api/__tests__/attendance-navigation.pglite.test.ts) · [src/components/attendance/__tests__/AttendanceArea.test.tsx](../../../../src/components/attendance/__tests__/AttendanceArea.test.tsx) · [src/components/attendance/__tests__/PastCorrection.test.tsx](../../../../src/components/attendance/__tests__/PastCorrection.test.tsx) · [src/lib/auth/__tests__/attendance-permission.pglite.test.ts](../../../../src/lib/auth/__tests__/attendance-permission.pglite.test.ts) · [src/lib/db/__tests__/attendance-controls-rls.pglite.test.ts](../../../../src/lib/db/__tests__/attendance-controls-rls.pglite.test.ts) · [src/app/api/__tests__/attendance-punch-policy.pglite.test.ts](../../../../src/app/api/__tests__/attendance-punch-policy.pglite.test.ts) · [src/app/api/__tests__/payroll-runs-attendance.pglite.test.ts](../../../../src/app/api/__tests__/payroll-runs-attendance.pglite.test.ts) · [src/lib/attendance/__tests__/controls-fixture.pglite.test.ts](../../../../src/lib/attendance/__tests__/controls-fixture.pglite.test.ts) · [src/lib/attendance/__tests__/historical-facts.pglite.test.ts](../../../../src/lib/attendance/__tests__/historical-facts.pglite.test.ts) · [src/lib/attendance/__tests__/history-controls.pglite.test.ts](../../../../src/lib/attendance/__tests__/history-controls.pglite.test.ts) · [src/app/api/__tests__/attendance-display-token.pglite.test.ts](../../../../src/app/api/__tests__/attendance-display-token.pglite.test.ts) · [src/components/attendance/__tests__/AttendancePolicy.test.tsx](../../../../src/components/attendance/__tests__/AttendancePolicy.test.tsx) · [src/components/attendance/__tests__/AttendanceRoster.test.tsx](../../../../src/components/attendance/__tests__/AttendanceRoster.test.tsx) · [src/components/attendance/__tests__/AttendanceStatus.test.tsx](../../../../src/components/attendance/__tests__/AttendanceStatus.test.tsx) · [src/lib/attendance/__tests__/period-protection.pglite.test.ts](../../../../src/lib/attendance/__tests__/period-protection.pglite.test.ts) · [src/components/attendance/__tests__/AttendanceDecoder.test.tsx](../../../../src/components/attendance/__tests__/AttendanceDecoder.test.tsx) · [src/components/attendance/__tests__/AttendanceDisplay.test.tsx](../../../../src/components/attendance/__tests__/AttendanceDisplay.test.tsx) · [src/components/attendance/__tests__/AttendanceResults.test.tsx](../../../../src/components/attendance/__tests__/AttendanceResults.test.tsx) · [src/components/attendance/__tests__/AttendanceScanner.test.tsx](../../../../src/components/attendance/__tests__/AttendanceScanner.test.tsx) · [src/lib/attendance/__tests__/manager-correction.pglite.test.ts](../../../../src/lib/attendance/__tests__/manager-correction.pglite.test.ts) · [src/app/api/__tests__/attendance-controls-access.pglite.test.ts](../../../../src/app/api/__tests__/attendance-controls-access.pglite.test.ts) · [src/components/attendance/__tests__/AttendanceClockOut.test.tsx](../../../../src/components/attendance/__tests__/AttendanceClockOut.test.tsx) · [src/components/attendance/__tests__/AttendanceRecovery.test.tsx](../../../../src/components/attendance/__tests__/AttendanceRecovery.test.tsx) · [src/app/api/__tests__/attendance-past-corrections.pglite.test.ts](../../../../src/app/api/__tests__/attendance-past-corrections.pglite.test.ts) · [src/components/attendance/__tests__/AttendanceAreaUnset.test.tsx](../../../../src/components/attendance/__tests__/AttendanceAreaUnset.test.tsx) · [src/components/attendance/__tests__/AttendanceNavigation.test.tsx](../../../../src/components/attendance/__tests__/AttendanceNavigation.test.tsx) · [src/lib/attendance/__tests__/attendance-regression.pglite.test.ts](../../../../src/lib/attendance/__tests__/attendance-regression.pglite.test.ts) · [src/lib/billing/__tests__/delete-tenant-attendance.pglite.test.ts](../../../../src/lib/billing/__tests__/delete-tenant-attendance.pglite.test.ts) · [src/lib/db/__tests__/attendance-controls-migration.pglite.test.ts](../../../../src/lib/db/__tests__/attendance-controls-migration.pglite.test.ts) · [src/app/api/__tests__/attendance-manager-correction.pglite.test.ts](../../../../src/app/api/__tests__/attendance-manager-correction.pglite.test.ts) · [src/lib/auth/__tests__/attendance-controls-permission.pglite.test.ts](../../../../src/lib/auth/__tests__/attendance-controls-permission.pglite.test.ts) · [src/components/attendance/__tests__/AttendanceRotationSettings.test.tsx](../../../../src/components/attendance/__tests__/AttendanceRotationSettings.test.tsx) · [src/components/attendance/__tests__/AttendanceManagerCorrection.test.tsx](../../../../src/components/attendance/__tests__/AttendanceManagerCorrection.test.tsx) · [src/lib/billing/__tests__/delete-tenant-attendance-controls.pglite.test.ts](../../../../src/lib/billing/__tests__/delete-tenant-attendance-controls.pglite.test.ts) · [src/lib/attendance/test-support/__tests__/real-device-timing-evidence.test.ts](../../../../src/lib/attendance/test-support/__tests__/real-device-timing-evidence.test.ts) · [src/app/api/account/companies/__tests__/delete-attendance-controls.pglite.test.ts](../../../../src/app/api/account/companies/__tests__/delete-attendance-controls.pglite.test.ts) · [src/components/pos/__tests__/ShiftStatus.test.tsx](../../../../src/components/pos/__tests__/ShiftStatus.test.tsx) · [src/__tests__/session-provider-config.test.tsx](../../../../src/__tests__/session-provider-config.test.tsx) · [src/app/api/__tests__/salary-slip-pdf.pglite.test.ts](../../../../src/app/api/__tests__/salary-slip-pdf.pglite.test.ts) · [src/app/c/(slug)/__tests__/layout-tenant-binding.test.tsx](../../../../src/app/c/%5Bslug%5D/__tests__/layout-tenant-binding.test.tsx) · [src/components/pos/__tests__/BookingDraft.test.tsx](../../../../src/components/pos/__tests__/BookingDraft.test.tsx)

Missing proof · Inspect linked assertions and supplement missing journey coverage before execution. Candidate execution results in evidence apply only to the named cases.

- [ ] Functional · Submit a rolling QR twice across its expiry with location denied. Check assistance and correction privacy, real device timing and no duplicate attendance.
- [ ] Integration · Capture armed mobile end-to-end timing, location denial and cross-midnight attendance Check inputs HR against the same revision.
- [ ] Isolation · Repeat the primary request with a foreign tenant ID, wrong branch and revoked permission. Expect denial and no foreign changes.
- [ ] Failure · Reject an invalid boundary and simulate interruption. Re-read state and prove no partial write or private error disclosure.
- [ ] Regression · Repeat the original behavior with a clean session and the affected downstream consumer. Compare with approved reference evidence.
- [ ] Where applicable · issue duplicate requests and a linked reversal. Match minor units, physical stock and journals exactly once. Prove rollback under contention.

Observed result · unaccepted. Capture actual values, environment, revision, fixture and redacted receipt separately. Preserve a failing reproduction in the linked PM issue or submit a bounded defect to the owning developer. Retest a new head independently.

## Definition of done

- [ ] Implementation or scope disposition
- [ ] Developer verification
- [ ] Independent review
- [ ] Independent testing
- [ ] Bug correction or evidenced N/A
- [ ] Retest or evidenced N/A
- [ ] Integration
- [ ] Acceptance

DoD · Capture armed mobile end-to-end timing, location denial and cross-midnight attendance All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.

## Acceptance references

Use the package exit above. PM must resolve missing source links before admission.

## Execution units

Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. 121 units across all phases.

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `X-ATT-011-T001` | P1 · PM | BACKLOG | — | investigate · Phase 1 — Setup · 011:T001 |
| `X-ATT-011-T002` | P1 · T2 | BACKLOG | — | investigate · Phase 1 — Setup · 011:T002 |
| `X-ATT-011-T003` | P2 · T2 | BACKLOG | — | verify · Phase 1 — Setup · 011:T003 |
| `X-ATT-011-T004` | P2 · T2 | BACKLOG | — | verify · Tests first · 011:T004, 011:T005, 011:T006, 011:T007 |
| `X-ATT-011-T008` | P2 · T2 | BACKLOG | — | verify · Tests first · 011:T008, 011:T009, 011:T010, 011:T011 |
| `ATT-011-T012` | P2 · T2 | BACKLOG | — | verify · Tests first · 011:T012, 011:T102, 011:T121 |
| `X-ATT-011-T013` | P1 · PM | BACKLOG | — | investigate · Tests first · 011:T013 |
| `X-ATT-011-T014` | P2 · T2 | BACKLOG | — | verify · Implementation · 011:T014, 011:T015, 011:T103, 011:T016 |
| `X-ATT-011-T017` | P2 · T2 | BACKLOG | — | verify · Implementation · 011:T017 |
| `X-ATT-011-T018` | P2 · T2 | BACKLOG | — | verify · Implementation · 011:T018 |
| `X-ATT-011-T019` | P2 · T2 | BACKLOG | — | verify · Implementation · 011:T019, 011:T020, 011:T021, 011:T022 |
| `X-ATT-011-T023` | P2 · T2 | BACKLOG | — | verify · Implementation · 011:T023, 011:T104, 011:T024, 011:T025 |
| `X-ATT-011-T122` | P2 · T2 | BACKLOG | — | verify · Implementation · 011:T122 |
| `X-ATT-011-T026` | P1 · PM | BACKLOG | — | investigate · Implementation · 011:T026 |
| `ATT-011-T123` | P2 · T2 | BACKLOG | — | verify · B2 prerequisite — correct B1 access and token purpose before routes · 011:T123, 011:T124, 011:T125, 011:T126 |
| `X-ATT-011-T027` | P2 · T2 | BACKLOG | — | verify · Tests first · 011:T027, 011:T028, 011:T029, 011:T030 |
| `X-ATT-011-T031` | P2 · T2 | BACKLOG | — | verify · Tests first · 011:T031, 011:T032, 011:T105 |
| `X-ATT-011-T033` | P1 · PM | BACKLOG | — | investigate · Tests first · 011:T033 |
| `X-ATT-011-T034` | P1 · T2 | BACKLOG | — | investigate · Implementation · 011:T034 |
| `X-ATT-011-T035` | P2 · T2 | BACKLOG | — | verify · Implementation · 011:T035, 011:T036, 011:T037, 011:T038 |
| `X-ATT-011-T039` | P2 · T2 | BACKLOG | — | verify · Implementation · 011:T039, 011:T040, 011:T041, 011:T042 |
| `X-ATT-011-T106` | P2 · T2 | BACKLOG | — | verify · Implementation · 011:T106, 011:T043 |
| `X-ATT-011-T044` | P1 · PM | BACKLOG | — | investigate · Implementation · 011:T044 |
| `ATT-011-T045` | P2 · T2 | BACKLOG | — | verify · Tests first · 011:T045, 011:T046, 011:T047 |
| `X-ATT-011-T048` | P1 · PM | BACKLOG | — | investigate · Tests first · 011:T048 |
| `ATT-011-T049` | P2 · T2 | BACKLOG | — | verify · Implementation · 011:T049, 011:T050, 011:T051, 011:T052 |
| `X-ATT-011-T053` | P1 · PM | BACKLOG | — | investigate · Implementation · 011:T053 |
| `X-ATT-011-T054` | P2 · T2 | BACKLOG | — | verify · Tests first · 011:T054, 011:T055, 011:T056, 011:T057 |
| `X-ATT-011-T058` | P2 · T2 | BACKLOG | — | verify · Tests first · 011:T058 |
| `X-ATT-011-T059` | P1 · PM | BACKLOG | — | investigate · Tests first · 011:T059 |
| `X-ATT-011-T060` | P2 · T2 | BACKLOG | — | verify · Implementation · 011:T060, 011:T061, 011:T062, 011:T063 |
| `X-ATT-011-T064` | P2 · T2 | BACKLOG | — | verify · Implementation · 011:T064, 011:T065, 011:T066, 011:T067 |
| `ATT-011-T068` | P2 · T2 | BACKLOG | — | verify · Implementation · 011:T068 |
| `X-ATT-011-T069` | P1 · PM | BACKLOG | — | investigate · Implementation · 011:T069 |
| `ATT-011-T070` | P2 · T2 | BACKLOG | — | verify · Tests first · 011:T070, 011:T071, 011:T072, 011:T073 |
| `X-ATT-011-T074` | P1 · PM | BACKLOG | — | investigate · Tests first · 011:T074 |
| `ATT-011-T075` | P2 · T2 | BACKLOG | — | verify · Implementation · 011:T075, 011:T076, 011:T077 |
| `X-ATT-011-T078` | P1 · PM | BACKLOG | — | investigate · Implementation · 011:T078 |
| `ATT-011-T079` | P2 · T2 | BACKLOG | — | verify · Tests first · 011:T079, 011:T080, 011:T081 |
| `X-ATT-011-T082` | P1 · PM | BACKLOG | — | investigate · Tests first · 011:T082 |
| `ATT-011-T083` | P2 · T2 | BACKLOG | — | verify · Implementation · 011:T083, 011:T084, 011:T085, 011:T086 |
| `X-ATT-011-T087` | P1 · PM | BACKLOG | — | investigate · Implementation · 011:T087 |
| `ATT-011-T107` | P2 · T2 | BACKLOG | — | verify · Tests first · 011:T107, 011:T108, 011:T109, 011:T110 |
| `X-ATT-011-T111` | P1 · PM | BACKLOG | — | investigate · Tests first · 011:T111 |
| `X-ATT-011-T112` | P2 · T2 | BACKLOG | — | verify · Implementation · 011:T112, 011:T113, 011:T114, 011:T115 |
| `X-ATT-011-T116` | P2 · T2 | BACKLOG | — | verify · Implementation · 011:T116, 011:T117, 011:T118, 011:T119 |
| `X-ATT-011-T120` | P1 · PM | BACKLOG | — | investigate · Implementation · 011:T120 |
| `ATT-011-T088` | P2 · T2 | BACKLOG | — | verify · Cross-cutting tests first · 011:T088, 011:T089, 011:T090 |
| `X-ATT-011-T091` | P1 · PM | BACKLOG | — | investigate · Cross-cutting tests first · 011:T091 |
| `X-ATT-011-T092` | P2 · T2 | BACKLOG | — | verify · Integration and verification · 011:T092 |
| `X-ATT-011-T093` | P1 · T2 | BACKLOG | — | investigate · Integration and verification · 011:T093, 011:T094 |
| `X-ATT-011-T095` | P1 · T2 | BACKLOG | — | investigate · Integration and verification · 011:T095 |
| `X-ATT-011-T096` | P2 · T2 | BACKLOG | — | verify · Integration and verification · 011:T096 |
| `X-ATT-011-T097` | P1 · T2 | BACKLOG | — | investigate · Integration and verification · 011:T097 |
| `X-ATT-011-T098` | P1 · PM | BACKLOG | — | investigate · Integration and verification · 011:T098, 011:T099 |
| `X-ATT-011-T100` | P1 · PM | BACKLOG | — | investigate · Integration and verification · 011:T100 |
| `X-ATT-011-T101` | P1 · T2 | BACKLOG | — | investigate · Integration and verification · 011:T101 |
| `X-ATT-012-T001` | P2 · T2 | BACKLOG | — | verify · Delivery · 012:T001 |
| `X-ATT-012-T001a` | P2 · T2 | BACKLOG | — | verify · Delivery · 012:T001a |
| `X-ATT-012-T002` | P1 · T2 | BACKLOG | — | investigate · Delivery · 012:T002 |
| `X-ATT-012-T003` | P2 · T2 | BACKLOG | — | verify · Delivery · 012:T003 |
| `X-ATT-012-T003a` | P2 · T2 | BACKLOG | — | verify · Delivery · 012:T003a |
| `X-ATT-012-T004` | P2 · T2 | BACKLOG | — | verify · Tests first · 012:T004, 012:T005, 012:T006, 012:T007 |
| `X-ATT-012-T007a` | P2 · T2 | BACKLOG | — | verify · Tests first · 012:T007a |
| `X-ATT-012-T008` | P2 · T2 | BACKLOG | — | verify · Tests first · 012:T008, 012:T009, 012:T010, 012:T011 |
| `X-ATT-012-T012` | P1 · T2 | BACKLOG | — | investigate · Tests first · 012:T012 |
| `X-ATT-012-T013` | P2 · T2 | BACKLOG | — | verify · Tests first · 012:T013 |
| `X-ATT-012-T014` | P2 · T2 | BACKLOG | — | verify · Delivery · 012:T014, 012:T015, 012:T016, 012:T017 |
| `X-ATT-012-T018` | P2 · T2 | BACKLOG | — | verify · Delivery · 012:T018 |
| `X-ATT-012-T018a` | P2 · T2 | BACKLOG | — | verify · Delivery · 012:T018a |
| `X-ATT-012-T019` | P2 · T2 | BACKLOG | — | verify · Delivery · 012:T019 |
| `X-ATT-012-T019a` | P2 · T2 | BACKLOG | — | verify · Delivery · 012:T019a |
| `X-ATT-012-T020` | P2 · T2 | BACKLOG | — | verify · Delivery · 012:T020, 012:T021, 012:T022, 012:T023 |
| `X-ATT-012-T024` | P2 · T2 | BACKLOG | — | verify · Delivery · 012:T024 |
| `X-ATT-012-T025` | P2 · T2 | BACKLOG | — | verify · Tests first · 012:T025 |
| `X-ATT-012-T025a` | P2 · T2 | BACKLOG | — | verify · Tests first · 012:T025a |
| `X-ATT-012-T026` | P2 · T2 | BACKLOG | — | verify · Tests first · 012:T026 |
| `X-ATT-012-T026a` | P1 · T2 | BACKLOG | — | investigate · Tests first · 012:T026a |
| `X-ATT-012-T027` | P2 · T2 | BACKLOG | — | verify · Tests first · 012:T027 |
| `X-ATT-012-T027a` | P2 · T2 | BACKLOG | — | verify · Tests first · 012:T027a |
| `X-ATT-012-T028` | P2 · T2 | BACKLOG | — | verify · Tests first · 012:T028 |
| `ATT-012-T029` | P2 · T2 | BACKLOG | — | verify · Delivery · 012:T029, 012:T030, 012:T031, 012:T032 |
| `X-ATT-012-T033` | P2 · T2 | BACKLOG | — | verify · Tests first · 012:T033, 012:T034 |
| `X-ATT-012-T035` | P1 · T2 | BACKLOG | — | investigate · Tests first · 012:T035 |
| `X-ATT-012-T036` | P2 · T2 | BACKLOG | — | verify · Tests first · 012:T036 |
| `ATT-012-T037` | P2 · T2 | BACKLOG | — | verify · Delivery · 012:T037, 012:T038, 012:T039, 012:T040 |
| `ATT-012-T041` | P2 · T2 | BACKLOG | — | verify · Tests first · 012:T041, 012:T042, 012:T043 |
| `ATT-012-T044` | P2 · T2 | BACKLOG | — | verify · Delivery · 012:T044, 012:T045, 012:T046, 012:T047 |
| `X-ATT-012-T048` | P2 · T2 | BACKLOG | — | verify · Tests first · 012:T048, 012:T049 |
| `X-ATT-012-T050` | P1 · T2 | BACKLOG | — | investigate · Tests first · 012:T050 |
| `X-ATT-012-T051` | P2 · T2 | BACKLOG | — | verify · Tests first · 012:T051 |
| `ATT-012-T052` | P2 · T2 | BACKLOG | — | verify · Delivery · 012:T052, 012:T053, 012:T054, 012:T055 |
| `X-ATT-012-T056` | P2 · T2 | BACKLOG | — | verify · Delivery · 012:T056 |
| `X-ATT-012-T057` | P1 · T2 | BACKLOG | — | investigate · Delivery · 012:T057, 012:T058 |
| `X-ATT-012-T059` | P1 · T2 | BACKLOG | — | investigate · Delivery · 012:T059 |
| `X-ATT-012-T060` | P1 · PM | BACKLOG | — | investigate · Delivery · 012:T060 |
| `REQ-ATT-011-FR-001` | P1 · PM | BACKLOG | — | Resolve 011:FR-001, 011:FR-002, 011:FR-003, 011:FR-004, 011:FR-005, 011:FR-006 |
| `REQ-ATT-011-FR-007` | P1 · PM | BACKLOG | — | Resolve 011:FR-007, 011:FR-008, 011:FR-009, 011:FR-010, 011:FR-011, 011:FR-012 |
| `REQ-ATT-011-FR-013` | P1 · PM | BACKLOG | — | Resolve 011:FR-013, 011:FR-014, 011:FR-015, 011:FR-016, 011:FR-017, 011:FR-018 |
| `REQ-ATT-011-FR-019` | P1 · PM | BACKLOG | — | Resolve 011:FR-019, 011:FR-020, 011:FR-021, 011:FR-022, 011:FR-023, 011:FR-024 |
| `REQ-ATT-011-FR-025` | P1 · PM | BACKLOG | — | Resolve 011:FR-025, 011:FR-026, 011:FR-027, 011:FR-028, 011:FR-029, 011:FR-030 |
| `REQ-ATT-011-FR-031` | P1 · PM | BACKLOG | — | Resolve 011:FR-031, 011:FR-032, 011:FR-033, 011:FR-034, 011:FR-035, 011:FR-036 |
| `REQ-ATT-011-FR-037` | P1 · PM | BACKLOG | — | Resolve 011:FR-037, 011:FR-038, 011:FR-039, 011:FR-040, 011:FR-041, 011:FR-042 |
| `REQ-ATT-011-FR-043` | P1 · PM | BACKLOG | — | Resolve 011:FR-043, 011:FR-044, 011:FR-045, 011:FR-046, 011:FR-047, 011:FR-048 |
| `REQ-ATT-011-FR-049` | P1 · PM | BACKLOG | — | Resolve 011:FR-049, 011:FR-050, 011:FR-051, 011:FR-052, 011:FR-053, 011:FR-055 |
| `REQ-ATT-011-FR-056` | P1 · PM | BACKLOG | — | Resolve 011:FR-056, 011:FR-057, 011:FR-058, 011:FR-059, 011:FR-060, 011:FR-061 |
| `REQ-ATT-011-FR-062` | P1 · PM | BACKLOG | — | Resolve 011:FR-062, 011:FR-063, 011:FR-064, 011:FR-065, 011:FR-066, 011:FR-067 |
| `REQ-ATT-011-FR-068` | P1 · PM | BACKLOG | — | Resolve 011:FR-068, 011:SC-001, 011:SC-002, 011:SC-003, 011:SC-004, 011:SC-005 |
| `REQ-ATT-011-SC-006` | P1 · PM | BACKLOG | — | Resolve 011:SC-006, 011:SC-007, 011:SC-008, 011:SC-009, 011:SC-010, 011:SC-011 |
| `REQ-ATT-011-SC-012` | P1 · PM | BACKLOG | — | Resolve 011:SC-012, 011:SC-013, 011:SC-014, 011:SC-015, 011:SC-016, 011:SC-017 |
| `REQ-ATT-011-SC-018` | P1 · PM | BACKLOG | — | Resolve 011:SC-018, 011:SC-019 |
| `REQ-ATT-012-FR-001` | P1 · PM | BACKLOG | — | Resolve 012:FR-001, 012:FR-002, 012:FR-003, 012:FR-004, 012:FR-005, 012:FR-006 |
| `REQ-ATT-012-FR-007` | P1 · PM | BACKLOG | — | Resolve 012:FR-007, 012:FR-008, 012:FR-009, 012:FR-010, 012:FR-011, 012:FR-012 |
| `REQ-ATT-012-FR-013` | P1 · PM | BACKLOG | — | Resolve 012:FR-013, 012:FR-014, 012:FR-015, 012:FR-016, 012:FR-017, 012:FR-018 |
| `REQ-ATT-012-FR-019` | P1 · PM | BACKLOG | — | Resolve 012:FR-019, 012:FR-020, 012:FR-021, 012:FR-022, 012:FR-023, 012:FR-024 |
| `REQ-ATT-012-FR-025` | P1 · PM | BACKLOG | — | Resolve 012:FR-025, 012:FR-026, 012:FR-027, 012:FR-028, 012:FR-029, 012:FR-030 |
| `REQ-ATT-012-FR-031` | P1 · PM | BACKLOG | — | Resolve 012:FR-031, 012:FR-032, 012:FR-033, 012:FR-034, 012:FR-035, 012:FR-036 |
| `REQ-ATT-012-FR-037` | P1 · PM | BACKLOG | — | Resolve 012:FR-037, 012:FR-038, 012:FR-039, 012:FR-040, 012:FR-041, 012:FR-042 |
| `REQ-ATT-012-SC-001` | P1 · PM | BACKLOG | — | Resolve 012:SC-001, 012:SC-002, 012:SC-003, 012:SC-004, 012:SC-005, 012:SC-006 |
| `REQ-ATT-012-SC-007` | P1 · PM | BACKLOG | — | Resolve 012:SC-007, 012:SC-008, 012:SC-009, 012:SC-010 |
| `ATT-ACCEPT` | P2 · T2 | HELD | ATT-011-T012, ATT-011-T045, ATT-011-T049, ATT-011-T068, ATT-011-T070, ATT-011-T075, ATT-011-T079, ATT-011-T083, ATT-011-T088, ATT-011-T107, ATT-011-T123, ATT-012-T029, ATT-012-T037, ATT-012-T041, ATT-012-T044, ATT-012-T052, HR-ACCEPT, REQ-ATT-011-FR-001, REQ-ATT-011-FR-007, REQ-ATT-011-FR-013, REQ-ATT-011-FR-019, REQ-ATT-011-FR-025, REQ-ATT-011-FR-031, REQ-ATT-011-FR-037, REQ-ATT-011-FR-043, REQ-ATT-011-FR-049, REQ-ATT-011-FR-056, REQ-ATT-011-FR-062, REQ-ATT-011-FR-068, REQ-ATT-011-SC-006, REQ-ATT-011-SC-012, REQ-ATT-011-SC-018, REQ-ATT-012-FR-001, REQ-ATT-012-FR-007, REQ-ATT-012-FR-013, REQ-ATT-012-FR-019, REQ-ATT-012-FR-025, REQ-ATT-012-FR-031, REQ-ATT-012-FR-037, REQ-ATT-012-SC-001, REQ-ATT-012-SC-007, X-ATT-011-T001, X-ATT-011-T002, X-ATT-011-T003, X-ATT-011-T004, X-ATT-011-T008, X-ATT-011-T013, X-ATT-011-T014, X-ATT-011-T017, X-ATT-011-T018, X-ATT-011-T019, X-ATT-011-T023, X-ATT-011-T026, X-ATT-011-T027, X-ATT-011-T031, X-ATT-011-T033, X-ATT-011-T034, X-ATT-011-T035, X-ATT-011-T039, X-ATT-011-T044, X-ATT-011-T048, X-ATT-011-T053, X-ATT-011-T054, X-ATT-011-T058, X-ATT-011-T059, X-ATT-011-T060, X-ATT-011-T064, X-ATT-011-T069, X-ATT-011-T074, X-ATT-011-T078, X-ATT-011-T082, X-ATT-011-T087, X-ATT-011-T091, X-ATT-011-T092, X-ATT-011-T093, X-ATT-011-T095, X-ATT-011-T096, X-ATT-011-T097, X-ATT-011-T098, X-ATT-011-T100, X-ATT-011-T101, X-ATT-011-T106, X-ATT-011-T111, X-ATT-011-T112, X-ATT-011-T116, X-ATT-011-T120, X-ATT-011-T122, X-ATT-012-T001, X-ATT-012-T001a, X-ATT-012-T002, X-ATT-012-T003, X-ATT-012-T003a, X-ATT-012-T004, X-ATT-012-T007a, X-ATT-012-T008, X-ATT-012-T012, X-ATT-012-T013, X-ATT-012-T014, X-ATT-012-T018, X-ATT-012-T018a, X-ATT-012-T019, X-ATT-012-T019a, X-ATT-012-T020, X-ATT-012-T024, X-ATT-012-T025, X-ATT-012-T025a, X-ATT-012-T026, X-ATT-012-T026a, X-ATT-012-T027, X-ATT-012-T027a, X-ATT-012-T028, X-ATT-012-T033, X-ATT-012-T035, X-ATT-012-T036, X-ATT-012-T048, X-ATT-012-T050, X-ATT-012-T051, X-ATT-012-T056, X-ATT-012-T057, X-ATT-012-T059, X-ATT-012-T060 | Capture armed mobile end-to-end timing, location denial and cross-midnight attendance |
