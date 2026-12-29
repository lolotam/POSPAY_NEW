# SAL-P10-RACE · TASKS

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

Verify cross-module shift, payroll and linked visit behavior on the integrated build.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

Keep the real tenant helpers in the race tests. Verify roster, leave and overtime with payroll locks.

P — 012:T035, 013:T002, 013:T059, 013:T060, 013:T061

U — 013:T062

[Open work by phase](../../SALON-TASKS.md). P, U and B signal partial, unresolved and blocked registry evidence respectively. They do not determine the number of code changes needed.

## SAL-P10-RACE · Roster, shifts, leave ledger, overtime and payroll exclusion

P1 · Medium · Agent 2 / D1 + independent T3 · PARTIAL · LEAVE ATT · defect correction and regression

Sources `013:FR-046`, `013:SC-001`, `033:T097`. Start at `src/lib/leave/__tests__/leave-decisions.pg.test.ts`. Dependencies — 09, payroll periods and manager grants. Review, tests, proof and exit requirements are linked above. [PR #552 (SAL-P04-CLEAN / SAL-P10-RACE)](https://github.com/lolotam/POSPAY_NEW/pull/552) at 2ed3e8c3. R4 on 2ed3e8c3: Gemini APPROVE, GPT REQUEST_CHANGES (P2, stale T068 unit). Local correction pending independent verification. No merge or deployment.

### A. Previously implemented and verified

Initial PG · 78 pass / 7 fail / 0 skipped. After test harness correction · 85 pass / 0 fail / 0 skipped.

### B. Previously implemented but needs regression

Submit across month boundary, skip rest date, race approval and overtime against payroll in both orders. Verify balance and period lock.

### C. Previously implemented but not sufficiently tested

Revoked approver, concurrent debit, protected period or cancelled payroll must preserve expected status and ledger.

### D. Confirmed defects

Stale payroll DB mocks prevented seven lock checks.

### E. Suspected defects

Investigate only where the negative scenario above fails. Reproduce before classifying.

### F. Partial implementation

Review the repaired PG preconditions, then verify leave and overtime in a signed-in journey. Component and decision checks passed in clock09leave10ui13.

### G. Missing implementation

No further unsupported feature addition. Verify unresolved source obligations below before coding.

### H. Testing work

Follow [testing](TESTING.md) including controlled negative cases.

### I. Review work

Check [review](REVIEW.md) on the final patch and document dispositions.

### J. Acceptance and closure

Satisfy [acceptance](ACCEPTANCE.md) and link evidence to each original obligation.

## Primary original rows

Source checkbox and registry signal are distinct. I = implementation evidence, P = partial, U = unresolved, B = blocked. Read the whole line and linked unit before acting.

| Task | Source | Signal | Unit | Obligation lead |
| --- | --- | --- | --- | --- |
| [012:T003a](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L17) | checked | I | X-ATT-012-T003a | `T003a Extend those fixtures for quickstart §§1–2 in src/lib/attendance/test-support/attendance-` |
| [012:T033](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L86) | checked | I | X-ATT-012-T033 | `T033 [P] [US2] Write expansion, leap, weekly, midnight, timezone fallback, DST gap and fold test` |
| [012:T034](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L87) | checked | I | X-ATT-012-T033 | `T034 [P] [US2] Test staff scope using loadBranchStaff plus eligibleEmployee, publication, re` |
| [012:T035](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L88) | open | P | X-ATT-012-T035 | `T035 [P] [US2] Race hidden-branch publication and overnight overlaps in src/lib/attendance/__te` |
| [012:T036](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L89) | checked | I | X-ATT-012-T036 | `T036 [P] [US2] Test local preview, conflict messages, offset selection and personal schedule in ` |
| [012:T037](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L93) | checked | I | ATT-012-T037 | `T037 [US2] Reuse resolveEffectiveTimeZone from src/lib/utils/date-format.ts. Implement local` |
| [012:T038](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L94) | checked | I | ATT-012-T037 | `T038 [US2] Implement definitions, sorted users locks after the payroll barrier, candidate and ` |
| [012:T039](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L95) | checked | I | ATT-012-T037 | `T039 [US2] Expose scoped src/app/api/attendance/{shifts,roster,roster/preview}/route.ts and s` |
| [012:T040](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L96) | checked | I | ATT-012-T037 | `T040 [US2] Build src/app/c/[slug]/attendance/roster/page.tsx and src/components/attendance/At` |
| [012:T056](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L145) | checked | I | X-ATT-012-T056 | `T056 Complete HANDLER_DISPOSITIONS, branch/child inventories and SCOPE_AWARE_LIBRARIES in s` |
| [013:T001](../../../../../../specs/013-salon-leave-overtime/tasks.md#L13) | checked | I | X-LEAVE-013-T001 | `T001 Map the merged 4.7/4.8 baseline in src/lib/db/schema.ts and src/lib/attendance/{access,e` |
| [013:T002](../../../../../../specs/013-salon-leave-overtime/tasks.md#L14) | checked | P | X-LEAVE-013-T002 | `T002 Verify package.json, node_modules/next/dist/docs/, .agents/skills/ui-sdk/SKILL.md and` |
| [013:T003](../../../../../../specs/013-salon-leave-overtime/tasks.md#L15) | checked | I | X-LEAVE-013-T003 | `T003 Build tenant A/B, all-business-type, role/person grant, branch, controlled time and rollbac` |
| [013:T004](../../../../../../specs/013-salon-leave-overtime/tasks.md#L33) | checked | I | X-LEAVE-013-T004 | `T004 [P] Write failing replay, upgraded history, table, FK, CHECK, null variant, enum, index and` |
| [013:T005](../../../../../../specs/013-salon-leave-overtime/tasks.md#L34) | checked | I | X-LEAVE-013-T004 | `T005 [P] Prove two-tenant reads/writes, missing context, composite foreign IDs, forced policies ` |
| [013:T006](../../../../../../specs/013-salon-leave-overtime/tasks.md#L35) | checked | I | X-LEAVE-013-T004 | `T006 [P] Cover current owner, base/custom overrides, module closure, revocation, reset and non-o` |
| [013:T007](../../../../../../specs/013-salon-leave-overtime/tasks.md#L36) | checked | I | X-LEAVE-013-T004 | `T007 [P] Write identity, active profile, membership, document-only user, all business types, mix` |
| [013:T008](../../../../../../specs/013-salon-leave-overtime/tasks.md#L37) | checked | I | X-LEAVE-013-T008 | `T008 [P] Prove both deletion entry points with normal triggers for feature cleanup, legacy repli` |
| [013:T009](../../../../../../specs/013-salon-leave-overtime/tasks.md#L38) | checked | I | X-LEAVE-013-T008 | `T009 [P] Test only foundation tables, tenant inventory and grant handlers in src/__tests__/leav` |
| [013:T010](../../../../../../specs/013-salon-leave-overtime/tasks.md#L39) | checked | I | X-LEAVE-013-T008 | `T010 [P] Test seeded paid and unpaid openings, unset versus zero, remaining balance, year slices` |
| [013:T011](../../../../../../specs/013-salon-leave-overtime/tasks.md#L40) | checked | I | X-LEAVE-013-T008 | `T011 [P] Test verified event-only publication, inbox privileges, unrelated account, rollback and` |
| [013:T012](../../../../../../specs/013-salon-leave-overtime/tasks.md#L41) | checked | I | X-LEAVE-013-T012 | `T012 [P] Unit-test the shared transaction helpers against real rows in src/lib/leave/__tests__/` |
| [013:T012a](../../../../../../specs/013-salon-leave-overtime/tasks.md#L42) | checked | I | X-LEAVE-013-T012a | `T012a [P] Assert min-h-[44px] and min-w-[44px] tokens on touchTarget, button and primar` |
| [013:T013](../../../../../../specs/013-salon-leave-overtime/tasks.md#L46) | checked | I | X-LEAVE-013-T013 | `T013 Declare every model column, CHECK, enum, composite reference, partial unique key and index ` |
| [013:T014](../../../../../../specs/013-salon-leave-overtime/tasks.md#L47) | checked | I | X-LEAVE-013-T013 | `T014 Create ONE drizzle/0176_salon_leave_overtime.sql with forced tenant policies, minimum ap` |
| [013:T015](../../../../../../specs/013-salon-leave-overtime/tasks.md#L48) | checked | I | X-LEAVE-013-T013 | `T015 Register approveLeaveOvertime with built-in owner access only by default, HR group, label` |
| [013:T015a](../../../../../../specs/013-salon-leave-overtime/tasks.md#L49) | checked | I | X-LEAVE-013-T015a | `T015a Select the personal-grant source by permission in src/lib/auth/require-fresh-permission.t` |
| [013:T015b](../../../../../../specs/013-salon-leave-overtime/tasks.md#L50) | checked | I | X-LEAVE-013-T015b | `T015b Verify and reuse the existing main exports touchTarget and button from src/componen` |
| [013:T016](../../../../../../specs/013-salon-leave-overtime/tasks.md#L51) | checked | I | X-LEAVE-013-T016 | `T016 Enforce actual owner control for role, bulk edit, reset, custom-role creation and base/over` |
| [013:T017](../../../../../../specs/013-salon-leave-overtime/tasks.md#L52) | checked | I | X-LEAVE-013-T016 | `T017 Implement fresh tenant/actor, profile, active tenant-qualified branch/activity join, isAtt` |
| [013:T018](../../../../../../specs/013-salon-leave-overtime/tasks.md#L53) | checked | I | X-LEAVE-013-T016 | `T018 Add strict shared validators, MAX_ATTENDANCE_PAGE_SIZE pages, exceedsRosterDays bounds ` |
| [013:T019](../../../../../../specs/013-salon-leave-overtime/tasks.md#L54) | checked | I | X-LEAVE-013-T016 | `T019 Verify event, tenant and account checks and direct execution revocations on the publication` |
| [013:T020](../../../../../../specs/013-salon-leave-overtime/tasks.md#L55) | checked | I | X-LEAVE-013-T020 | `T020 Implement company HR and employee access projections, active and retired type lookup and im` |
| [013:T021](../../../../../../specs/013-salon-leave-overtime/tasks.md#L56) | checked | I | X-LEAVE-013-T020 | `T021 Enforce [atomic transition order](data-model.md#atomic-transition-order) in src/lib/leave/` |
| [013:T022](../../../../../../specs/013-salon-leave-overtime/tasks.md#L57) | checked | I | X-LEAVE-013-T020 | `T022 Implement ordered target-only cleanup from the model in src/lib/leave/cleanup.ts, src/li` |
| [013:T023](../../../../../../specs/013-salon-leave-overtime/tasks.md#L73) | checked | I | X-LEAVE-013-T023 | `T023 [P] [US1] Test all-day inclusive expansion, days off, leap year, overnight, cross-year spli` |
| [013:T024](../../../../../../specs/013-salon-leave-overtime/tasks.md#L74) | checked | I | X-LEAVE-013-T023 | `T024 [P] [US1] Test personal scope, foreign references, pending overlap, withdrawal replay, no d` |
| [013:T025](../../../../../../specs/013-salon-leave-overtime/tasks.md#L75) | checked | I | X-LEAVE-013-T023 | `T025 [P] [US1] Test type choices, all dates, projected quantity, unset, zero and insufficient ba` |
| [013:T025a](../../../../../../specs/013-salon-leave-overtime/tasks.md#L76) | checked | I | X-LEAVE-013-T025a | `T025a [P] [US1] Test the myLeave flag, HR route mapping and sidebar visibility for eligible, s` |
| [013:T026](../../../../../../specs/013-salon-leave-overtime/tasks.md#L80) | checked | I | X-LEAVE-013-T026 | `T026 [US1] Implement resolver-based calendar arithmetic for a maximum of 366 days, today, future` |
| [013:T027](../../../../../../specs/013-salon-leave-overtime/tasks.md#L81) | checked | I | X-LEAVE-013-T026 | `T027 [US1] Implement scoped preview, subject locks, separate branch ranges, per-year sufficiency` |
| [013:T028](../../../../../../specs/013-salon-leave-overtime/tasks.md#L82) | checked | I | X-LEAVE-013-T026 | `T028 [US1] Serve src/app/api/my/leave/route.ts, src/app/api/my/leave/preview/route.ts, src/` |
| [013:T029](../../../../../../specs/013-salon-leave-overtime/tasks.md#L83) | checked | I | X-LEAVE-013-T026 | `T029 [US1] Reuse T015b. Include the bilingual employee-month guidance. Use typed ar/en i18n ` |
| [013:T029a](../../../../../../specs/013-salon-leave-overtime/tasks.md#L84) | checked | I | X-LEAVE-013-T029a | `T029a [US1] Add myLeave for eligible personal access in src/lib/attendance/navigation.ts, A` |
| [013:T030](../../../../../../specs/013-salon-leave-overtime/tasks.md#L94) | checked | I | X-LEAVE-013-T030 | `T030 [P] [US2] Test approval, rejection, cancellation, self-action, hidden dates, overdraw rollb` |
| [013:T031](../../../../../../specs/013-salon-leave-overtime/tasks.md#L97) | checked | I | X-LEAVE-013-T030 | `T031 [P] [US2] Test coverage preventing roster changes, changed pending bindings, days off and r` |
| [013:T032](../../../../../../specs/013-salon-leave-overtime/tasks.md#L98) | checked | I | X-LEAVE-013-T030 | `T032 [P] [US2] In src/lib/leave/__tests__/leave-decisions.pg.test.ts cover double approval and` |
| [013:T033](../../../../../../specs/013-salon-leave-overtime/tasks.md#L99) | checked | I | X-LEAVE-013-T030 | `T033 [P] [US2] Test generic recipient locale, notice destination and client type reservation in ` |
| [013:T033a](../../../../../../specs/013-salon-leave-overtime/tasks.md#L100) | checked | I | X-LEAVE-013-T033a | `T033a [P] [US2] Test personal and management overlay, worked conflicts, cancellation, hidden row` |
| [013:T034](../../../../../../specs/013-salon-leave-overtime/tasks.md#L104) | checked | I | X-LEAVE-013-T034 | `T034 [US2] Implement authoritative request state transitions, all-year atomic movement, protecti` |
| [013:T035](../../../../../../specs/013-salon-leave-overtime/tasks.md#L105) | checked | I | X-LEAVE-013-T034 | `T035 [US2] Under the subject lock in src/lib/attendance/roster.ts and src/lib/leave/calendar.` |
| [013:T035a](../../../../../../specs/013-salon-leave-overtime/tasks.md#L106) | checked | I | X-LEAVE-013-T035a | `T035a [US2] Batch the approved-leave overlay in src/lib/attendance/results.ts for readResults` |
| [013:T036](../../../../../../specs/013-salon-leave-overtime/tasks.md#L107) | checked | I | X-LEAVE-013-T036 | `T036 [US2] Create qualifying notice claims in src/lib/leave/notices.ts. Render translated gene` |
| [013:T037](../../../../../../specs/013-salon-leave-overtime/tasks.md#L108) | checked | I | X-LEAVE-013-T036 | `T037 [US2] Expose filtered queue, detail, decision and replay in src/app/api/leave/{requests,re` |
| [013:T038](../../../../../../specs/013-salon-leave-overtime/tasks.md#L109) | checked | I | X-LEAVE-013-T036 | `T038 [US2] Render src/app/c/[slug]/leave/requests/page.tsx and src/components/leave/LeaveDeci` |
| [013:T039](../../../../../../specs/013-salon-leave-overtime/tasks.md#L133) | checked | I | X-LEAVE-013-T039 | `T039 [P] [US3] Test company HR versus approver rights, type creation, self-denial, zero, missing` |
| [013:T039a](../../../../../../specs/013-salon-leave-overtime/tasks.md#L134) | checked | I | X-LEAVE-013-T039a | `T039a [US3] Add both real balance edit vs approval schedules to src/lib/leave/__tests__/leave-d` |
| [013:T040](../../../../../../specs/013-salon-leave-overtime/tasks.md#L135) | checked | I | X-LEAVE-013-T040 | `T040 [P] [US3] Test HR creation, adjustment, employee reconciliation and filtered movement displ` |
| [013:T041](../../../../../../specs/013-salon-leave-overtime/tasks.md#L139) | checked | I | LEAVE-013-T041 | `T041 [US3] Implement company type creation, retirement and annual opening creation, reasoned adj` |
| [013:T042](../../../../../../specs/013-salon-leave-overtime/tasks.md#L140) | checked | I | LEAVE-013-T041 | `T042 [US3] Serve company administration in src/app/api/leave/{types,types/[id]/retire,allowance` |
| [013:T043](../../../../../../specs/013-salon-leave-overtime/tasks.md#L141) | checked | I | LEAVE-013-T041 | `T043 [US3] Build src/app/c/[slug]/leave/allowances/page.tsx, src/components/leave/LeaveAllowa` |
| [013:T044](../../../../../../specs/013-salon-leave-overtime/tasks.md#L153) | checked | I | LEAVE-013-T044 | `T044 [P] [US4] Test exact difference, gapsUs excluded once, fractional minutes, zero, grace, ` |
| [013:T045](../../../../../../specs/013-salon-leave-overtime/tasks.md#L154) | checked | I | LEAVE-013-T044 | `T045 [P] [US4] In src/app/api/__tests__/leave-overtime.pglite.test.ts test reduction reason, z` |
| [013:T046](../../../../../../specs/013-salon-leave-overtime/tasks.md#L155) | checked | I | LEAVE-013-T044 | `T046 [P] [US4] Prove overtime approval vs payroll lock (lockPayrollPeriods), correction, rollb` |
| [013:T047](../../../../../../specs/013-salon-leave-overtime/tasks.md#L156) | checked | I | LEAVE-013-T044 | `T047 [P] [US4] Test full, reduced and rejected UI, visible comparison and stale refresh in src/` |
| [013:T048](../../../../../../specs/013-salon-leave-overtime/tasks.md#L160) | checked | I | LEAVE-013-T048 | `T048 [US4] Export readAttendanceFactsBatch in src/lib/attendance/results.ts over src/lib/at` |
| [013:T049](../../../../../../specs/013-salon-leave-overtime/tasks.md#L161) | checked | I | LEAVE-013-T048 | `T049 [US4] Implement strict full/partial/reject union in src/lib/validation/schemas/leave.ts. ` |
| [013:T050](../../../../../../specs/013-salon-leave-overtime/tasks.md#L162) | checked | I | LEAVE-013-T048 | `T050 [US4] Expose src/app/api/leave/overtime/route.ts, src/app/api/leave/overtime/[occurrence` |
| [013:T051](../../../../../../specs/013-salon-leave-overtime/tasks.md#L163) | checked | I | LEAVE-013-T048 | `T051 [US4] Build src/app/c/[slug]/leave/overtime/page.tsx and src/components/leave/Overtime.t` |
| [013:T052](../../../../../../specs/013-salon-leave-overtime/tasks.md#L177) | checked | I | X-LEAVE-013-T052 | `T052 [P] [US5] Test one-statement leave and decisions, same snapshot, overnight month boundary, ` |
| [013:T052a](../../../../../../specs/013-salon-leave-overtime/tasks.md#L178) | checked | I | X-LEAVE-013-T052a | `T052a [P] [US5] In src/lib/attendance/__tests__/historical-facts.pglite.test.ts cover mid-mont` |
| [013:T053](../../../../../../specs/013-salon-leave-overtime/tasks.md#L179) | checked | I | X-LEAVE-013-T053 | `T053 [P] [US5] Test independent authority, narrowing, signed asOf, tampering, finished-date st` |
| [013:T054](../../../../../../specs/013-salon-leave-overtime/tasks.md#L180) | checked | I | X-LEAVE-013-T053 | `T054 [P] [US5] Test tenant aggregate zone, local row dates and null-versus-zero rendering in sr` |
| [013:T054a](../../../../../../specs/013-salon-leave-overtime/tasks.md#L181) | checked | I | X-LEAVE-013-T054a | `T054a [P] [US5] Test monthly distinct counts, permission, zero, failure, both locales, pre-confi` |
| [013:T055a](../../../../../../specs/013-salon-leave-overtime/tasks.md#L185) | checked | I | X-LEAVE-013-T055a | `T055a [US5] Export caller-authorised readHistoricalAttendanceFacts in src/lib/attendance/resu` |
| [013:T055](../../../../../../specs/013-salon-leave-overtime/tasks.md#L186) | checked | I | X-LEAVE-013-T055 | `T055 [US5] Use T055a in src/lib/leave/period-facts.ts for both review and 4.12. Use a consiste` |
| [013:T056](../../../../../../specs/013-salon-leave-overtime/tasks.md#L187) | checked | I | X-LEAVE-013-T055 | `T056 [US5] Add range and cursor validation in src/lib/validation/schemas/leave.ts and scoped r` |
| [013:T057](../../../../../../specs/013-salon-leave-overtime/tasks.md#L188) | checked | I | X-LEAVE-013-T055 | `T057 [US5] Render src/app/c/[slug]/leave/period/page.tsx and src/components/leave/PeriodFacts` |
| [013:T057a](../../../../../../specs/013-salon-leave-overtime/tasks.md#L189) | checked | I | X-LEAVE-013-T057a | `T057a [US5] Add the [read-only warning](contracts/period-facts.md#pre-processing-warning) in sr` |
| [013:T058](../../../../../../specs/013-salon-leave-overtime/tasks.md#L199) | checked | I | X-LEAVE-013-T058 | `T058 Recheck all per-phase handler dispositions, branch/child inventories and enforcement marker` |
| [013:T059](../../../../../../specs/013-salon-leave-overtime/tasks.md#L200) | open | P | X-LEAVE-013-T059 | `T059 Run two-tenant route, audience, grant, retry, race and deletion cases. Exercise **every app` |
| [013:T060](../../../../../../specs/013-salon-leave-overtime/tasks.md#L201) | open | P | X-LEAVE-013-T059 | `T060 Verify every touched src/app/c/[slug]/ screen including payroll confirmation, src/app/ac` |
| [013:T061](../../../../../../specs/013-salon-leave-overtime/tasks.md#L202) | open | P | X-LEAVE-013-T061 | `T061 Compare src/lib/db/schema.ts, drizzle/0176_salon_leave_overtime.sql, drizzle/meta/_jou` |
| [013:T062](../../../../../../specs/013-salon-leave-overtime/tasks.md#L205) | open | U | X-LEAVE-013-T062 | `T062 Run npx tsc --noEmit --incremental false -p ., npx eslint . (0 errors), npm run valida` |

## Primary unit IDs

`X-ATT-012-T003a`, `X-ATT-012-T033`, `X-ATT-012-T035`, `X-ATT-012-T036`, `ATT-012-T037`, `X-ATT-012-T056`, `X-LEAVE-013-T001`, `X-LEAVE-013-T002`, `X-LEAVE-013-T003`, `X-LEAVE-013-T004`, `X-LEAVE-013-T008`, `X-LEAVE-013-T012`, `X-LEAVE-013-T012a`, `X-LEAVE-013-T013`, `X-LEAVE-013-T015a`, `X-LEAVE-013-T015b`, `X-LEAVE-013-T016`, `X-LEAVE-013-T020`, `X-LEAVE-013-T023`, `X-LEAVE-013-T025a`, `X-LEAVE-013-T026`, `X-LEAVE-013-T029a`, `X-LEAVE-013-T030`, `X-LEAVE-013-T033a`, `X-LEAVE-013-T034`, `X-LEAVE-013-T035a`, `X-LEAVE-013-T036`, `X-LEAVE-013-T039`, `X-LEAVE-013-T039a`, `X-LEAVE-013-T040`, `LEAVE-013-T041`, `LEAVE-013-T044`, `LEAVE-013-T048`, `X-LEAVE-013-T052`, `X-LEAVE-013-T052a`, `X-LEAVE-013-T053`, `X-LEAVE-013-T054a`, `X-LEAVE-013-T055a`, `X-LEAVE-013-T055`, `X-LEAVE-013-T057a`, `X-LEAVE-013-T058`, `X-LEAVE-013-T059`, `X-LEAVE-013-T061`, `X-LEAVE-013-T062`, `REQ-LEAVE-013-FR-001`, `REQ-LEAVE-013-FR-007`, `REQ-LEAVE-013-FR-013`, `REQ-LEAVE-013-FR-019`, `REQ-LEAVE-013-FR-025`, `REQ-LEAVE-013-FR-031`, `REQ-LEAVE-013-FR-037`, `REQ-LEAVE-013-FR-043`, `REQ-LEAVE-013-SC-003`, `REQ-LEAVE-013-SC-009`
