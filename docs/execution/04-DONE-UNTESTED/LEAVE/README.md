# LEAVE · الإجازات والإضافي

[Start](../../START-HERE.md) · [Timeline](../../PROJECT-TIMELINE.html) · [Unit records](../../execution-index.json) · [Evidence rules](../../evidence/README.md)

[Module](../../../modules/leave/README.md) · [Rules](../../../engineering/BUSINESS-INVARIANTS.md) · [Delivery policy](../../../delivery-pipeline.md)

Candidate `6613847dab4890613798e88b46a9987d183c8380` · original 02 → Existing workflows · T2 · milestone A · acceptance pending. No admission.

## Boundary

Keep approvals, cancellation and worked minutes consistent across rosters and closed payroll.

Leave and overtime decisions

No direct product delta identified. Carry prior provisional classification, no new acceptance.

Historical evidence only · No scoped pass credited here.

Original source · [specs/013-salon-leave-overtime/spec.md](../../../../specs/013-salon-leave-overtime/spec.md) · [specs/013-salon-leave-overtime/plan.md](../../../../specs/013-salon-leave-overtime/plan.md) · [specs/013-salon-leave-overtime/tasks.md](../../../../specs/013-salon-leave-overtime/tasks.md)

Input packages · [ATT](../ATT/README.md)

Decision IDs · 032:D1, 032:D2, G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order · Issues — · Gates B7

## Work contract

Exercise retroactive cancellation, roster and payroll locks



Read before proposing writes · [drizzle/0176_salon_leave_overtime.sql](../../../../drizzle/0176_salon_leave_overtime.sql) · [src/app/api/leave/allowances/(id)/adjustments/route.ts](../../../../src/app/api/leave/allowances/%5Bid%5D/adjustments/route.ts) · [src/app/api/leave/allowances/route.ts](../../../../src/app/api/leave/allowances/route.ts) · [src/app/api/leave/approval-grants/route.ts](../../../../src/app/api/leave/approval-grants/route.ts) · [src/app/api/leave/overtime/(occurrenceId)/decision/route.ts](../../../../src/app/api/leave/overtime/%5BoccurrenceId%5D/decision/route.ts) · [src/app/api/leave/overtime/route.ts](../../../../src/app/api/leave/overtime/route.ts) · [src/app/api/leave/period/route.ts](../../../../src/app/api/leave/period/route.ts) · [src/app/api/leave/requests/(id)/decision/route.ts](../../../../src/app/api/leave/requests/%5Bid%5D/decision/route.ts) · [src/app/api/leave/requests/(id)/route.ts](../../../../src/app/api/leave/requests/%5Bid%5D/route.ts) · [src/app/api/leave/requests/route.ts](../../../../src/app/api/leave/requests/route.ts) · [src/app/api/leave/types/(id)/retire/route.ts](../../../../src/app/api/leave/types/%5Bid%5D/retire/route.ts) · [src/app/api/leave/types/route.ts](../../../../src/app/api/leave/types/route.ts) · [src/app/api/my/leave/(id)/withdraw/route.ts](../../../../src/app/api/my/leave/%5Bid%5D/withdraw/route.ts) · [src/app/api/my/leave/balances/route.ts](../../../../src/app/api/my/leave/balances/route.ts) · [src/app/api/my/leave/overtime/route.ts](../../../../src/app/api/my/leave/overtime/route.ts) · [src/app/api/my/leave/preview/route.ts](../../../../src/app/api/my/leave/preview/route.ts) · [src/app/api/my/leave/route.ts](../../../../src/app/api/my/leave/route.ts) · [src/app/c/(slug)/leave/allowances/page.tsx](../../../../src/app/c/%5Bslug%5D/leave/allowances/page.tsx) · [src/app/c/(slug)/leave/overtime/page.tsx](../../../../src/app/c/%5Bslug%5D/leave/overtime/page.tsx) · [src/app/c/(slug)/leave/page.tsx](../../../../src/app/c/%5Bslug%5D/leave/page.tsx) · [src/app/c/(slug)/leave/period/page.tsx](../../../../src/app/c/%5Bslug%5D/leave/period/page.tsx) · [src/app/c/(slug)/leave/requests/page.tsx](../../../../src/app/c/%5Bslug%5D/leave/requests/page.tsx) · [src/components/leave/LeaveAllowances.tsx](../../../../src/components/leave/LeaveAllowances.tsx) · [src/components/leave/LeaveDecisions.tsx](../../../../src/components/leave/LeaveDecisions.tsx) · [src/components/leave/MovementHistory.tsx](../../../../src/components/leave/MovementHistory.tsx) · [src/components/leave/MyLeave.tsx](../../../../src/components/leave/MyLeave.tsx) · [src/components/leave/Overtime.tsx](../../../../src/components/leave/Overtime.tsx) · [src/components/leave/PayrollPendingItems.tsx](../../../../src/components/leave/PayrollPendingItems.tsx) · [src/components/leave/PeriodFacts.tsx](../../../../src/components/leave/PeriodFacts.tsx) · [src/components/leave/shared.tsx](../../../../src/components/leave/shared.tsx) · [src/lib/leave/access.ts](../../../../src/lib/leave/access.ts) · [src/lib/leave/allowances.ts](../../../../src/lib/leave/allowances.ts) · [src/lib/leave/approval-grants.ts](../../../../src/lib/leave/approval-grants.ts) · [src/lib/leave/calendar.ts](../../../../src/lib/leave/calendar.ts) · [src/lib/leave/cleanup.ts](../../../../src/lib/leave/cleanup.ts) · [src/lib/leave/decisions.ts](../../../../src/lib/leave/decisions.ts) · [src/lib/leave/http.ts](../../../../src/lib/leave/http.ts) · [src/lib/leave/notices.ts](../../../../src/lib/leave/notices.ts) · [src/lib/leave/overtime-source.ts](../../../../src/lib/leave/overtime-source.ts) · [src/lib/leave/overtime.ts](../../../../src/lib/leave/overtime.ts) · [src/lib/leave/period-cursor.ts](../../../../src/lib/leave/period-cursor.ts) · [src/lib/leave/period-facts.ts](../../../../src/lib/leave/period-facts.ts) · [src/lib/leave/requests.ts](../../../../src/lib/leave/requests.ts) · [src/lib/leave/test-support/decisions.ts](../../../../src/lib/leave/test-support/decisions.ts) · [src/lib/leave/test-support/deletion.ts](../../../../src/lib/leave/test-support/deletion.ts) · [src/lib/leave/test-support/leave-overtime.ts](../../../../src/lib/leave/test-support/leave-overtime.ts) · [src/lib/leave/test-support/routes.ts](../../../../src/lib/leave/test-support/routes.ts) · [src/lib/leave/test-support/shifts.ts](../../../../src/lib/leave/test-support/shifts.ts) · [src/lib/leave/types.ts](../../../../src/lib/leave/types.ts) · [src/lib/validation/schemas/leave.ts](../../../../src/lib/validation/schemas/leave.ts)

UI · [src/app/c/(slug)/leave/page.tsx](../../../../src/app/c/%5Bslug%5D/leave/page.tsx) · [src/app/c/(slug)/leave/period/page.tsx](../../../../src/app/c/%5Bslug%5D/leave/period/page.tsx) · [src/app/c/(slug)/leave/overtime/page.tsx](../../../../src/app/c/%5Bslug%5D/leave/overtime/page.tsx) · [src/app/c/(slug)/leave/requests/page.tsx](../../../../src/app/c/%5Bslug%5D/leave/requests/page.tsx) · [src/app/c/(slug)/leave/allowances/page.tsx](../../../../src/app/c/%5Bslug%5D/leave/allowances/page.tsx)

API · [src/app/api/my/leave/route.ts](../../../../src/app/api/my/leave/route.ts) · [src/app/api/leave/types/route.ts](../../../../src/app/api/leave/types/route.ts) · [src/app/api/leave/period/route.ts](../../../../src/app/api/leave/period/route.ts) · [src/app/api/leave/overtime/route.ts](../../../../src/app/api/leave/overtime/route.ts) · [src/app/api/leave/requests/route.ts](../../../../src/app/api/leave/requests/route.ts) · [src/app/api/leave/allowances/route.ts](../../../../src/app/api/leave/allowances/route.ts) · [src/app/api/my/leave/preview/route.ts](../../../../src/app/api/my/leave/preview/route.ts) · [src/app/api/my/leave/balances/route.ts](../../../../src/app/api/my/leave/balances/route.ts) · [src/app/api/my/leave/overtime/route.ts](../../../../src/app/api/my/leave/overtime/route.ts) · [src/app/api/leave/requests/(id)/route.ts](../../../../src/app/api/leave/requests/%5Bid%5D/route.ts) · [src/app/api/leave/approval-grants/route.ts](../../../../src/app/api/leave/approval-grants/route.ts) · [src/app/api/my/leave/(id)/withdraw/route.ts](../../../../src/app/api/my/leave/%5Bid%5D/withdraw/route.ts) · [src/app/api/leave/types/(id)/retire/route.ts](../../../../src/app/api/leave/types/%5Bid%5D/retire/route.ts) · [src/app/api/leave/requests/(id)/decision/route.ts](../../../../src/app/api/leave/requests/%5Bid%5D/decision/route.ts) · [src/app/api/leave/allowances/(id)/adjustments/route.ts](../../../../src/app/api/leave/allowances/%5Bid%5D/adjustments/route.ts) · [src/app/api/leave/overtime/(occurrenceId)/decision/route.ts](../../../../src/app/api/leave/overtime/%5BoccurrenceId%5D/decision/route.ts)

Data · leave_allowances, leave_approval_grants, leave_dates, leave_decision_notices, leave_events, leave_movements, leave_requests, leave_types, overtime_decisions · history 0176_salon_leave_overtime. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.

Coordination · —. Proposed paths are review leads only. No write is permitted until a named task, exact file allowlist and lease are approved. Preserve caller compatibility, branch access and the original transaction lock order.

Candidate receipts · No direct candidate receipt linked.

## Independent testing

Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only. desktop and narrow viewport, Arabic RTL and English LTR, keyboard and touch. isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks.

Existing or adjacent suite leads · [src/lib/leave/__tests__/calendar.test.ts](../../../../src/lib/leave/__tests__/calendar.test.ts) · [src/lib/leave/__tests__/overtime.test.ts](../../../../src/lib/leave/__tests__/overtime.test.ts) · [e2e/tests/salon/leave-overtime-t097.spec.ts](../../../../e2e/tests/salon/leave-overtime-t097.spec.ts) · [src/lib/leave/__tests__/overtime.pg.test.ts](../../../../src/lib/leave/__tests__/overtime.pg.test.ts) · [src/__tests__/leave-overtime-inventory.test.ts](../../../../src/__tests__/leave-overtime-inventory.test.ts) · [src/lib/leave/__tests__/notices.pglite.test.ts](../../../../src/lib/leave/__tests__/notices.pglite.test.ts) · [src/lib/leave/__tests__/preview.pglite.test.ts](../../../../src/lib/leave/__tests__/preview.pglite.test.ts) · [src/components/leave/__tests__/MyLeave.test.tsx](../../../../src/components/leave/__tests__/MyLeave.test.tsx) · [src/components/leave/__tests__/Overtime.test.tsx](../../../../src/components/leave/__tests__/Overtime.test.tsx) · [src/app/api/__tests__/leave-period.pglite.test.ts](../../../../src/app/api/__tests__/leave-period.pglite.test.ts) · [src/lib/leave/__tests__/allowances.pglite.test.ts](../../../../src/lib/leave/__tests__/allowances.pglite.test.ts) · [src/lib/leave/__tests__/approval-grants.pg.test.ts](../../../../src/lib/leave/__tests__/approval-grants.pg.test.ts) · [src/lib/leave/__tests__/leave-decisions.pg.test.ts](../../../../src/lib/leave/__tests__/leave-decisions.pg.test.ts) · [src/app/api/__tests__/leave-overtime.pglite.test.ts](../../../../src/app/api/__tests__/leave-overtime.pglite.test.ts) · [src/app/api/__tests__/leave-personal.pglite.test.ts](../../../../src/app/api/__tests__/leave-personal.pglite.test.ts) · [src/app/api/__tests__/leave-transfer.pglite.test.ts](../../../../src/app/api/__tests__/leave-transfer.pglite.test.ts) · [src/components/leave/__tests__/PeriodFacts.test.tsx](../../../../src/components/leave/__tests__/PeriodFacts.test.tsx) · [src/lib/leave/__tests__/period-facts.pglite.test.ts](../../../../src/lib/leave/__tests__/period-facts.pglite.test.ts) · [src/app/api/__tests__/leave-decisions.pglite.test.ts](../../../../src/app/api/__tests__/leave-decisions.pglite.test.ts) · [src/app/api/__tests__/leave-allowances.pglite.test.ts](../../../../src/app/api/__tests__/leave-allowances.pglite.test.ts) · [src/app/api/__tests__/leave-retirement.pglite.test.ts](../../../../src/app/api/__tests__/leave-retirement.pglite.test.ts) · [src/components/leave/__tests__/LeaveDecisions.test.tsx](../../../../src/components/leave/__tests__/LeaveDecisions.test.tsx) · [src/components/leave/__tests__/StationScreens.test.tsx](../../../../src/components/leave/__tests__/StationScreens.test.tsx) · [src/lib/db/__tests__/leave-overtime-rls.pglite.test.ts](../../../../src/lib/db/__tests__/leave-overtime-rls.pglite.test.ts) · [src/lib/leave/__tests__/roster-coverage.pglite.test.ts](../../../../src/lib/leave/__tests__/roster-coverage.pglite.test.ts) · [src/components/leave/__tests__/LeaveAllowances.test.tsx](../../../../src/components/leave/__tests__/LeaveAllowances.test.tsx) · [src/app/api/__tests__/leave-notifications.pglite.test.ts](../../../../src/app/api/__tests__/leave-notifications.pglite.test.ts) · [src/lib/leave/__tests__/period-protection.pglite.test.ts](../../../../src/lib/leave/__tests__/period-protection.pglite.test.ts) · [src/lib/attendance/__tests__/leave-results.pglite.test.ts](../../../../src/lib/attendance/__tests__/leave-results.pglite.test.ts) · [src/components/leave/__tests__/PayrollPendingItems.test.tsx](../../../../src/components/leave/__tests__/PayrollPendingItems.test.tsx) · [src/lib/navigation/__tests__/leave-overtime-sidebar.test.ts](../../../../src/lib/navigation/__tests__/leave-overtime-sidebar.test.ts) · [src/lib/db/__tests__/leave-overtime-migration.pglite.test.ts](../../../../src/lib/db/__tests__/leave-overtime-migration.pglite.test.ts) · [src/lib/leave/__tests__/access-leave-overtime.pglite.test.ts](../../../../src/lib/leave/__tests__/access-leave-overtime.pglite.test.ts) · [src/lib/accounting/__tests__/salon-4-6-gl-interleave.pg.test.ts](../../../../src/lib/accounting/__tests__/salon-4-6-gl-interleave.pg.test.ts) · [src/lib/auth/__tests__/leave-overtime-permission.pglite.test.ts](../../../../src/lib/auth/__tests__/leave-overtime-permission.pglite.test.ts) · [src/app/c/(slug)/__tests__/layout-leave-approver-routes.test.tsx](../../../../src/app/c/%5Bslug%5D/__tests__/layout-leave-approver-routes.test.tsx) · [src/lib/auth/__tests__/require-fresh-permission-interleave.pg.test.ts](../../../../src/lib/auth/__tests__/require-fresh-permission-interleave.pg.test.ts) · [src/lib/billing/__tests__/delete-tenant-leave-overtime.pglite.test.ts](../../../../src/lib/billing/__tests__/delete-tenant-leave-overtime.pglite.test.ts) · [src/lib/commissions/__tests__/salon-4-6-payment-interleave.pg.test.ts](../../../../src/lib/commissions/__tests__/salon-4-6-payment-interleave.pg.test.ts) · [src/app/api/account/companies/__tests__/delete-leave-overtime.pglite.test.ts](../../../../src/app/api/account/companies/__tests__/delete-leave-overtime.pglite.test.ts)

Missing proof · Inspect linked assertions and supplement missing journey coverage before execution. Candidate execution results in evidence apply only to the named cases.

- [ ] Functional · Approve leave concurrently with overtime, then cancel retroactively. Compare roster minutes, approvals and payroll inclusion across period boundaries.
- [ ] Integration · Exercise retroactive cancellation, roster and payroll locks Check inputs ATT against the same revision.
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

DoD · Exercise retroactive cancellation, roster and payroll locks All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.

## Acceptance references

Use the package exit above. PM must resolve missing source links before admission.

## Execution units

Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. 49 units across all phases.

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `X-LEAVE-013-T001` | P2 · T2 | BACKLOG | — | verify · Delivery · 013:T001 |
| `X-LEAVE-013-T002` | P1 · T2 | BACKLOG | — | investigate · Delivery · 013:T002 |
| `X-LEAVE-013-T003` | P2 · T2 | BACKLOG | — | verify · Delivery · 013:T003 |
| `X-LEAVE-013-T004` | P2 · T2 | BACKLOG | — | verify · Tests first · 013:T004, 013:T005, 013:T006, 013:T007 |
| `X-LEAVE-013-T008` | P2 · T2 | BACKLOG | — | verify · Tests first · 013:T008, 013:T009, 013:T010, 013:T011 |
| `X-LEAVE-013-T012` | P2 · T2 | BACKLOG | — | verify · Tests first · 013:T012 |
| `X-LEAVE-013-T012a` | P2 · T2 | BACKLOG | — | verify · Tests first · 013:T012a |
| `X-LEAVE-013-T013` | P2 · T2 | BACKLOG | — | verify · Delivery · 013:T013, 013:T014, 013:T015 |
| `X-LEAVE-013-T015a` | P2 · T2 | BACKLOG | — | verify · Delivery · 013:T015a |
| `X-LEAVE-013-T015b` | P2 · T2 | BACKLOG | — | verify · Delivery · 013:T015b |
| `X-LEAVE-013-T016` | P2 · T2 | BACKLOG | — | verify · Delivery · 013:T016, 013:T017, 013:T018, 013:T019 |
| `X-LEAVE-013-T020` | P2 · T2 | BACKLOG | — | verify · Delivery · 013:T020, 013:T021, 013:T022 |
| `X-LEAVE-013-T023` | P2 · T2 | BACKLOG | — | verify · Tests first · 013:T023, 013:T024, 013:T025 |
| `X-LEAVE-013-T025a` | P2 · T2 | BACKLOG | — | verify · Tests first · 013:T025a |
| `X-LEAVE-013-T026` | P2 · T2 | BACKLOG | — | verify · Delivery · 013:T026, 013:T027, 013:T028, 013:T029 |
| `X-LEAVE-013-T029a` | P2 · T2 | BACKLOG | — | verify · Delivery · 013:T029a |
| `X-LEAVE-013-T030` | P2 · T2 | BACKLOG | — | verify · Tests first · 013:T030, 013:T031, 013:T032, 013:T033 |
| `X-LEAVE-013-T033a` | P2 · T2 | BACKLOG | — | verify · Tests first · 013:T033a |
| `X-LEAVE-013-T034` | P2 · T2 | BACKLOG | — | verify · Delivery · 013:T034, 013:T035 |
| `X-LEAVE-013-T035a` | P2 · T2 | BACKLOG | — | verify · Delivery · 013:T035a |
| `X-LEAVE-013-T036` | P2 · T2 | BACKLOG | — | verify · Delivery · 013:T036, 013:T037, 013:T038 |
| `X-LEAVE-013-T039` | P2 · T2 | BACKLOG | — | verify · Tests first · 013:T039 |
| `X-LEAVE-013-T039a` | P2 · T2 | BACKLOG | — | verify · Tests first · 013:T039a |
| `X-LEAVE-013-T040` | P2 · T2 | BACKLOG | — | verify · Tests first · 013:T040 |
| `LEAVE-013-T041` | P2 · T2 | BACKLOG | — | verify · Delivery · 013:T041, 013:T042, 013:T043 |
| `LEAVE-013-T044` | P2 · T2 | BACKLOG | — | verify · Tests first · 013:T044, 013:T045, 013:T046, 013:T047 |
| `LEAVE-013-T048` | P2 · T2 | BACKLOG | — | verify · Delivery · 013:T048, 013:T049, 013:T050, 013:T051 |
| `X-LEAVE-013-T052` | P2 · T2 | BACKLOG | — | verify · Tests first · 013:T052 |
| `X-LEAVE-013-T052a` | P2 · T2 | BACKLOG | — | verify · Tests first · 013:T052a |
| `X-LEAVE-013-T053` | P2 · T2 | BACKLOG | — | verify · Tests first · 013:T053, 013:T054 |
| `X-LEAVE-013-T054a` | P2 · T2 | BACKLOG | — | verify · Tests first · 013:T054a |
| `X-LEAVE-013-T055a` | P2 · T2 | BACKLOG | — | verify · Delivery · 013:T055a |
| `X-LEAVE-013-T055` | P2 · T2 | BACKLOG | — | verify · Delivery · 013:T055, 013:T056, 013:T057 |
| `X-LEAVE-013-T057a` | P2 · T2 | BACKLOG | — | verify · Delivery · 013:T057a |
| `X-LEAVE-013-T058` | P2 · T2 | BACKLOG | — | verify · Delivery · 013:T058 |
| `X-LEAVE-013-T059` | P1 · T2 | BACKLOG | — | investigate · Delivery · 013:T059, 013:T060 |
| `X-LEAVE-013-T061` | P1 · T2 | BACKLOG | — | investigate · Delivery · 013:T061 |
| `X-LEAVE-013-T062` | P1 · PM | BACKLOG | — | investigate · Delivery · 013:T062 |
| `REQ-LEAVE-013-FR-001` | P1 · PM | BACKLOG | — | Resolve 013:FR-001, 013:FR-002, 013:FR-003, 013:FR-004, 013:FR-005, 013:FR-006 |
| `REQ-LEAVE-013-FR-007` | P1 · PM | BACKLOG | — | Resolve 013:FR-007, 013:FR-008, 013:FR-009, 013:FR-010, 013:FR-011, 013:FR-012 |
| `REQ-LEAVE-013-FR-013` | P1 · PM | BACKLOG | — | Resolve 013:FR-013, 013:FR-014, 013:FR-015, 013:FR-016, 013:FR-017, 013:FR-018 |
| `REQ-LEAVE-013-FR-019` | P1 · PM | BACKLOG | — | Resolve 013:FR-019, 013:FR-020, 013:FR-021, 013:FR-022, 013:FR-023, 013:FR-024 |
| `REQ-LEAVE-013-FR-025` | P1 · PM | BACKLOG | — | Resolve 013:FR-025, 013:FR-026, 013:FR-027, 013:FR-028, 013:FR-029, 013:FR-030 |
| `REQ-LEAVE-013-FR-031` | P1 · PM | BACKLOG | — | Resolve 013:FR-031, 013:FR-032, 013:FR-033, 013:FR-034, 013:FR-035, 013:FR-036 |
| `REQ-LEAVE-013-FR-037` | P1 · PM | BACKLOG | — | Resolve 013:FR-037, 013:FR-038, 013:FR-039, 013:FR-040, 013:FR-041, 013:FR-042 |
| `REQ-LEAVE-013-FR-043` | P1 · PM | BACKLOG | — | Resolve 013:FR-043, 013:FR-044, 013:FR-045, 013:FR-046, 013:SC-001, 013:SC-002 |
| `REQ-LEAVE-013-SC-003` | P1 · PM | BACKLOG | — | Resolve 013:SC-003, 013:SC-004, 013:SC-005, 013:SC-006, 013:SC-007, 013:SC-008 |
| `REQ-LEAVE-013-SC-009` | P1 · PM | BACKLOG | — | Resolve 013:SC-009, 013:SC-010 |
| `LEAVE-ACCEPT` | P2 · T2 | HELD | ATT-ACCEPT, LEAVE-013-T041, LEAVE-013-T044, LEAVE-013-T048, REQ-LEAVE-013-FR-001, REQ-LEAVE-013-FR-007, REQ-LEAVE-013-FR-013, REQ-LEAVE-013-FR-019, REQ-LEAVE-013-FR-025, REQ-LEAVE-013-FR-031, REQ-LEAVE-013-FR-037, REQ-LEAVE-013-FR-043, REQ-LEAVE-013-SC-003, REQ-LEAVE-013-SC-009, X-LEAVE-013-T001, X-LEAVE-013-T002, X-LEAVE-013-T003, X-LEAVE-013-T004, X-LEAVE-013-T008, X-LEAVE-013-T012, X-LEAVE-013-T012a, X-LEAVE-013-T013, X-LEAVE-013-T015a, X-LEAVE-013-T015b, X-LEAVE-013-T016, X-LEAVE-013-T020, X-LEAVE-013-T023, X-LEAVE-013-T025a, X-LEAVE-013-T026, X-LEAVE-013-T029a, X-LEAVE-013-T030, X-LEAVE-013-T033a, X-LEAVE-013-T034, X-LEAVE-013-T035a, X-LEAVE-013-T036, X-LEAVE-013-T039, X-LEAVE-013-T039a, X-LEAVE-013-T040, X-LEAVE-013-T052, X-LEAVE-013-T052a, X-LEAVE-013-T053, X-LEAVE-013-T054a, X-LEAVE-013-T055, X-LEAVE-013-T055a, X-LEAVE-013-T057a, X-LEAVE-013-T058, X-LEAVE-013-T059, X-LEAVE-013-T061, X-LEAVE-013-T062 | Exercise retroactive cancellation, roster and payroll locks |
