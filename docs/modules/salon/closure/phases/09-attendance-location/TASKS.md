# SAL-P09-CLOCK · TASKS

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

Repeat clock and recovery with real device and geofence permissions.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

Check QR, correction audit and branch clock against the amended OQ-10 rule. Track the stale contract separately.

P — 011:T002, 011:T034, 011:T093, 011:T094, 011:T095, 011:T097, 011:T101, 012:T002, 012:T012, 012:T026a, 012:T050, 012:T057, 012:T058, 012:T059

U — 011:T001, 011:T013, 011:T026, 011:T033, 011:T044, 011:T048, 011:T053, 011:T059, 011:T069, 011:T074, 011:T078, 011:T082, 011:T087, 011:T111, 011:T120, 011:T091, 011:T098, 011:T099, 011:T100, 012:T060

[Open work by phase](../../SALON-TASKS.md). P, U and B signal partial, unresolved and blocked registry evidence respectively. They do not determine the number of code changes needed.

## SAL-P09-CLOCK · QR issuance, attendance, geofence and corrections

P1 · Heavy · Agent 2 / T2 · PARTIAL · ATT · existing implementation verification

Sources `011:SC-001`, `012:SC-001`, `033:T100`. Start at `src/app/c/[slug]/attendance/page.tsx`. Dependencies — 03, branch time zone and OQ-10. Review, tests, proof and exit requirements are linked above. See the [candidate ledger](../../SALON-STATUS.md#2026-12-28-separate-candidates). No independent phase acceptance.

### A. Previously implemented and verified

SALON413 · 38 pass / 0 fail / 0 skipped. Period locks · 5 pass / 0 fail / 0 skipped. JOB #35e is historical.

### B. Previously implemented but needs regression

Clock in and out with fresh QR and accurate coordinates at boundary. Compare server time, branch and rest-day rules.

### C. Previously implemented but not sufficiently tested

Reject reused identity, stale code, wrong branch and location refusal. Two eligible employees may share a rotating code.

### D. Confirmed defects

No additional defect confirmed beyond the central register.

### E. Suspected defects

Investigate only where the negative scenario above fails. Reproduce before classifying.

### F. Partial implementation

clock09leave10ui13 covers manager corrections, policy and recovery on 56d90481. Check browser denial and audit read-back. Physical timing remains P15.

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
| [011:T001](../../../../../../specs/011-salon-qr-attendance/tasks.md#L56) | checked | U | X-ATT-011-T001 | `T001 Read .specify/memory/constitution.md, docs/pospay/PIPELINE.md, AGENTS.md, .agents/sk` |
| [011:T002](../../../../../../specs/011-salon-qr-attendance/tasks.md#L57) | checked | P | X-ATT-011-T002 | `T002 [P] Verify jsqr@1.4.0 metadata, distributed Apache-2.0 license and notice requirements ag` |
| [011:T003](../../../../../../specs/011-salon-qr-attendance/tasks.md#L58) | checked | I | X-ATT-011-T003 | `T003 [P] Establish isolated two-tenant fixtures in src/lib/attendance/test-support/fixtures.ts` |
| [011:T004](../../../../../../specs/011-salon-qr-attendance/tasks.md#L68) | checked | I | X-ATT-011-T004 | `T004 [P] Write failing from-empty migration, four-table catalog, checks, indexes, nullability, d` |
| [011:T005](../../../../../../specs/011-salon-qr-attendance/tasks.md#L69) | checked | I | X-ATT-011-T004 | `T005 [P] Write failing application-role RLS, two-tenant read/write, missing-context, composite-r` |
| [011:T006](../../../../../../specs/011-salon-qr-attendance/tasks.md#L70) | checked | I | X-ATT-011-T004 | `T006 [P] Write failing default-role, custom-role, override precedence, fresh permission and owne` |
| [011:T007](../../../../../../specs/011-salon-qr-attendance/tasks.md#L71) | checked | I | X-ATT-011-T004 | `T007 [P] Write failing local identity, membership ambiguity, active profile, mixed-business, act` |
| [011:T008](../../../../../../specs/011-salon-qr-attendance/tasks.md#L72) | checked | I | X-ATT-011-T008 | `T008 [P] Write failing claim, encoding, signature, boundary, duration, retired-key, revoked-key ` |
| [011:T009](../../../../../../specs/011-salon-qr-attendance/tasks.md#L73) | checked | I | X-ATT-011-T008 | `T009 [P] Write failing aligned-window, shared-display, six duration changes, clock regression, e` |
| [011:T010](../../../../../../specs/011-salon-qr-attendance/tasks.md#L74) | checked | I | X-ATT-011-T008 | `T010 [P] Write failing atomic limit, actor separation, tenant isolation, four categories, period` |
| [011:T011](../../../../../../specs/011-salon-qr-attendance/tasks.md#L75) | checked | I | X-ATT-011-T008 | `T011 [P] Write failing normal-trigger two-tenant deletion and foreign-key ordering tests in src` |
| [011:T012](../../../../../../specs/011-salon-qr-attendance/tasks.md#L76) | checked | I | ATT-011-T012 | `T012 [P] Write failing positive table and seven-handler inventory expectations in src/__tests__` |
| [011:T102](../../../../../../specs/011-salon-qr-attendance/tasks.md#L77) | checked | I | ATT-011-T012 | `T102 Extend T004, T005 and T009 after initial test definitions. Add failing endpoint source, rec` |
| [011:T121](../../../../../../specs/011-salon-qr-attendance/tasks.md#L78) | checked | I | ATT-011-T012 | `T121 [P] Write failing policy tests in src/lib/attendance/__tests__/punch-policy.test.ts and t` |
| [011:T013](../../../../../../specs/011-salon-qr-attendance/tasks.md#L79) | checked | U | X-ATT-011-T013 | `T013 Execute T004–T012, T102 and T121 with npx jest --maxWorkers=1 --runTestsByPath using the ` |
| [011:T014](../../../../../../specs/011-salon-qr-attendance/tasks.md#L83) | checked | I | X-ATT-011-T014 | `T014 Implement interval schema, composite references, endpoint consistency checks and indexes in` |
| [011:T015](../../../../../../specs/011-salon-qr-attendance/tasks.md#L84) | checked | I | X-ATT-011-T014 | `T015 Implement immutable endpoint consumption schema, composite interval relationship, shared pe` |
| [011:T103](../../../../../../specs/011-salon-qr-attendance/tasks.md#L85) | checked | I | X-ATT-011-T014 | `T103 Complete the consumption schema in src/lib/db/schema.ts from data-model.md §3 for atte` |
| [011:T016](../../../../../../specs/011-salon-qr-attendance/tasks.md#L86) | checked | I | X-ATT-011-T014 | `T016 Implement configuration and branch-window coordination schema in src/lib/db/schema.ts fro` |
| [011:T017](../../../../../../specs/011-salon-qr-attendance/tasks.md#L87) | checked | I | X-ATT-011-T017 | `T017 Implement tenant-owned counter schema and compound primary key in src/lib/db/schema.ts fr` |
| [011:T018](../../../../../../specs/011-salon-qr-attendance/tasks.md#L88) | open | I | X-ATT-011-T018 | `T018 Create migration 0170 in drizzle/0170_salon_qr_attendance.sql, update drizzle/meta/_jo` |
| [011:T019](../../../../../../specs/011-salon-qr-attendance/tasks.md#L89) | checked | I | X-ATT-011-T019 | `T019 [P] Add displayAttendanceQr defaults, labels and categories in src/lib/auth/roles.ts, p` |
| [011:T020](../../../../../../specs/011-salon-qr-attendance/tasks.md#L90) | checked | I | X-ATT-011-T019 | `T020 [P] Implement existing-local-user resolution and authorization in src/lib/attendance/acces` |
| [011:T021](../../../../../../specs/011-salon-qr-attendance/tasks.md#L91) | checked | I | X-ATT-011-T019 | `T021 [P] Implement dedicated server-only signing, strict token decoding, canonical serialization` |
| [011:T022](../../../../../../specs/011-salon-qr-attendance/tasks.md#L92) | checked | I | X-ATT-011-T019 | `T022 [P] Implement atomic admission counters in src/lib/attendance/rate-limit.ts from data-mo` |
| [011:T023](../../../../../../specs/011-salon-qr-attendance/tasks.md#L93) | checked | I | X-ATT-011-T023 | `T023 [P] Implement locked tenant-then-branch resolution, authoritative time, inheritance, stable` |
| [011:T104](../../../../../../specs/011-salon-qr-attendance/tasks.md#L94) | checked | I | X-ATT-011-T023 | `T104 Implement shared submission-window establishment in src/lib/attendance/windows.ts from d` |
| [011:T024](../../../../../../specs/011-salon-qr-attendance/tasks.md#L95) | checked | I | X-ATT-011-T023 | `T024 [P] Extend src/lib/billing/delete-tenant.ts using data-model.md §10 for both retry scop` |
| [011:T025](../../../../../../specs/011-salon-qr-attendance/tasks.md#L96) | checked | I | X-ATT-011-T023 | `T025 [P] Register attendance table classifications in src/lib/branches/scope-coverage.ts accor` |
| [011:T122](../../../../../../specs/011-salon-qr-attendance/tasks.md#L97) | checked | I | X-ATT-011-T122 | `T122 Implement validatePunch(ctx) in src/lib/attendance/punch-policy.ts. Return { ok: true ` |
| [011:T026](../../../../../../specs/011-salon-qr-attendance/tasks.md#L98) | checked | U | X-ATT-011-T026 | `T026 Run the T121 policy unit suite after T122. Execute foundational persistence, source checks,` |
| [011:T123](../../../../../../specs/011-salon-qr-attendance/tasks.md#L110) | checked | I | ATT-011-T123 | `T123 [P] [US1] Extend src/app/api/__tests__/attendance-access.pglite.test.ts after T026. Exerc` |
| [011:T124](../../../../../../specs/011-salon-qr-attendance/tasks.md#L111) | checked | I | ATT-011-T123 | `T124 [P] [US1] Extend src/lib/attendance/__tests__/token.test.ts after T026. Assert exact issu` |
| [011:T125](../../../../../../specs/011-salon-qr-attendance/tasks.md#L112) | checked | I | ATT-011-T123 | `T125 [P] [US1] Add isAttendanceEnabledFor(tenant/activity) in src/lib/attendance/enablement.t` |
| [011:T126](../../../../../../specs/011-salon-qr-attendance/tasks.md#L113) | checked | I | ATT-011-T123 | `T126 [P] [US1] Update src/lib/attendance/token.ts to issue and verify only purpose: 'attendan` |
| [011:T027](../../../../../../specs/011-salon-qr-attendance/tasks.md#L119) | checked | I | X-ATT-011-T027 | `T027 [P] [US1] Write failing Clock In contract tests in src/app/api/__tests__/attendance-clock.` |
| [011:T028](../../../../../../specs/011-salon-qr-attendance/tasks.md#L120) | checked | I | X-ATT-011-T027 | `T028 [P] [US1] Write failing interval, QR attribution, same-window uniqueness, open-state, local` |
| [011:T029](../../../../../../specs/011-salon-qr-attendance/tasks.md#L121) | checked | I | X-ATT-011-T027 | `T029 [P] [US1] Write failing personal-read contract tests in src/app/api/__tests__/attendance-h` |
| [011:T030](../../../../../../specs/011-salon-qr-attendance/tasks.md#L122) | checked | I | X-ATT-011-T027 | `T030 [P] [US1] Write failing explicit-intent, branch confirmation, camera lifecycle, denied/unav` |
| [011:T031](../../../../../../specs/011-salon-qr-attendance/tasks.md#L123) | checked | I | X-ATT-011-T031 | `T031 [P] [US1] Write failing native detector, unsupported format, native error, iOS-compatible f` |
| [011:T032](../../../../../../specs/011-salon-qr-attendance/tasks.md#L124) | checked | I | X-ATT-011-T031 | `T032 [P] [US1] Write failing dependency pin, import isolation, eager-import and production chunk` |
| [011:T105](../../../../../../specs/011-salon-qr-attendance/tasks.md#L125) | checked | I | X-ATT-011-T031 | `T105 [US1] Extend src/components/attendance/__tests__/AttendanceScanner.test.tsx after T030 wi` |
| [011:T033](../../../../../../specs/011-salon-qr-attendance/tasks.md#L126) | checked | U | X-ATT-011-T033 | `T033 [US1] Run T027–T032 and T105 with npx jest --maxWorkers=1 --runTestsByPath. Establish exp` |
| [011:T034](../../../../../../specs/011-salon-qr-attendance/tasks.md#L130) | checked | P | X-ATT-011-T034 | `T034 [US1] Add exactly jsqr@1.4.0 to package.json and package-lock.json. Verify node_modu` |
| [011:T035](../../../../../../specs/011-salon-qr-attendance/tasks.md#L131) | checked | I | X-ATT-011-T035 | `T035 [P] [US1] Implement strict Clock In and Clock Out request schemas and personal-read paramet` |
| [011:T036](../../../../../../specs/011-salon-qr-attendance/tasks.md#L132) | checked | I | X-ATT-011-T035 | `T036 [P] [US1] Apply T125 to branch selection and visibility. Implement self-only status, author` |
| [011:T037](../../../../../../specs/011-salon-qr-attendance/tasks.md#L133) | checked | I | X-ATT-011-T035 | `T037 [US1] Implement GET /api/my/attendance in src/app/api/my/attendance/route.ts, including` |
| [011:T038](../../../../../../specs/011-salon-qr-attendance/tasks.md#L134) | checked | I | X-ATT-011-T035 | `T038 [US1] Implement the common subject-serialized Clock In transaction, station 1.10 reservatio` |
| [011:T039](../../../../../../specs/011-salon-qr-attendance/tasks.md#L135) | checked | I | X-ATT-011-T039 | `T039 [US1] Implement Clock In handling in src/app/api/attendance/clock/route.ts, including str` |
| [011:T040](../../../../../../specs/011-salon-qr-attendance/tasks.md#L136) | checked | I | X-ATT-011-T039 | `T040 [P] [US1] Implement camera lifecycle and first-result-only detection in src/components/att` |
| [011:T041](../../../../../../specs/011-salon-qr-attendance/tasks.md#L137) | checked | I | X-ATT-011-T039 | `T041 [P] [US1] Implement module-to-chunk verification in scripts/check-attendance-bundle.mjs. ` |
| [011:T042](../../../../../../specs/011-salon-qr-attendance/tasks.md#L138) | checked | I | X-ATT-011-T039 | `T042 [P] [US1] Add Arabic and English attendance, Clock In, camera, decoder, branch and failure ` |
| [011:T106](../../../../../../specs/011-salon-qr-attendance/tasks.md#L139) | checked | I | X-ATT-011-T106 | `T106 [US1] Implement denied and unavailable camera manager-assistance messages in src/component` |
| [011:T043](../../../../../../specs/011-salon-qr-attendance/tasks.md#L140) | checked | I | X-ATT-011-T106 | `T043 [US1] Integrate authenticated status loading, branch confirmation, deliberate Clock In, vol` |
| [011:T044](../../../../../../specs/011-salon-qr-attendance/tasks.md#L141) | checked | U | X-ATT-011-T044 | `T044 [US1] Run T027–T032, T105, T123–T124 and the T121 QR Clock In cases. Verify retail Clock In` |
| [011:T045](../../../../../../specs/011-salon-qr-attendance/tasks.md#L153) | checked | I | ATT-011-T045 | `T045 [P] [US2] Write failing Clock Out contract tests for mandatory expected ID, stale ID, anoth` |
| [011:T046](../../../../../../specs/011-salon-qr-attendance/tasks.md#L154) | checked | I | ATT-011-T045 | `T046 [P] [US2] Write failing conditional closure, same-window refusal, negative chronology, mult` |
| [011:T047](../../../../../../specs/011-salon-qr-attendance/tasks.md#L155) | checked | I | ATT-011-T045 | `T047 [P] [US2] Write failing explicit Clock Out, expected ID propagation, authoritative local co` |
| [011:T048](../../../../../../specs/011-salon-qr-attendance/tasks.md#L156) | checked | U | X-ATT-011-T048 | `T048 [US2] Execute T045–T047 using npx jest --maxWorkers=1 --runTestsByPath and verify expecte` |
| [011:T049](../../../../../../specs/011-salon-qr-attendance/tasks.md#L160) | checked | I | ATT-011-T049 | `T049 [US2] Implement expected-interval locking and tenant/user/branch/open conditional closure i` |
| [011:T050](../../../../../../specs/011-salon-qr-attendance/tasks.md#L161) | checked | I | ATT-011-T049 | `T050 [US2] Enable Clock Out responses and stable stale-target, missing-interval, wrong-branch, c` |
| [011:T051](../../../../../../specs/011-salon-qr-attendance/tasks.md#L162) | checked | I | ATT-011-T049 | `T051 [P] [US2] Add Clock Out, changed attendance, missing attendance and calendar confirmation t` |
| [011:T052](../../../../../../specs/011-salon-qr-attendance/tasks.md#L163) | checked | I | ATT-011-T049 | `T052 [US2] Integrate expected open ID, original branch restriction, explicit Clock Out and end c` |
| [011:T053](../../../../../../specs/011-salon-qr-attendance/tasks.md#L164) | checked | U | X-ATT-011-T053 | `T053 [US2] Run T045–T047, both T121 QR paths and US1 regression paths T027–T031 and T105. Verify` |
| [011:T054](../../../../../../specs/011-salon-qr-attendance/tasks.md#L176) | checked | I | X-ATT-011-T054 | `T054 [P] [US3] Write failing contracts/display-token.md tests in src/app/api/__tests__/attend` |
| [011:T055](../../../../../../specs/011-salon-qr-attendance/tasks.md#L177) | checked | I | X-ATT-011-T054 | `T055 [P] [US3] Write failing GET/PUT contracts/settings.md tests in src/app/api/__tests__/att` |
| [011:T056](../../../../../../specs/011-salon-qr-attendance/tasks.md#L178) | checked | I | X-ATT-011-T054 | `T056 [P] [US3] Write failing countdown, automatic rotation, branch switch, delayed response, aut` |
| [011:T057](../../../../../../specs/011-salon-qr-attendance/tasks.md#L179) | checked | I | X-ATT-011-T054 | `T057 [P] [US3] Write failing default, override, inheritance, operator capability and localized c` |
| [011:T058](../../../../../../specs/011-salon-qr-attendance/tasks.md#L180) | checked | I | X-ATT-011-T058 | `T058 [P] [US3] Extend src/lib/attendance/__tests__/windows.pglite.test.ts with all six duratio` |
| [011:T059](../../../../../../specs/011-salon-qr-attendance/tasks.md#L181) | checked | U | X-ATT-011-T059 | `T059 [US3] Execute T054–T058 using npx jest --maxWorkers=1 --runTestsByPath. Confirm expected ` |
| [011:T060](../../../../../../specs/011-salon-qr-attendance/tasks.md#L185) | checked | I | X-ATT-011-T060 | `T060 [US3] Add strict display-token and configuration request schemas in src/lib/validation/sch` |
| [011:T061](../../../../../../specs/011-salon-qr-attendance/tasks.md#L186) | checked | I | X-ATT-011-T060 | `T061 [US3] Apply T125 to authorized GET, tenant default update, branch override, inheritance, st` |
| [011:T062](../../../../../../specs/011-salon-qr-attendance/tasks.md#L187) | checked | I | X-ATT-011-T060 | `T062 [US3] Implement GET and PUT in src/app/api/attendance/settings/route.ts with fresh permis` |
| [011:T063](../../../../../../specs/011-salon-qr-attendance/tasks.md#L188) | checked | I | X-ATT-011-T060 | `T063 [US3] Implement POST /api/attendance/display-token in src/app/api/attendance/display-tok` |
| [011:T064](../../../../../../specs/011-salon-qr-attendance/tasks.md#L189) | checked | I | X-ATT-011-T064 | `T064 [P] [US3] Implement local bwip-js/browser canvas rendering, conservative countdown, refre` |
| [011:T065](../../../../../../specs/011-salon-qr-attendance/tasks.md#L190) | checked | I | X-ATT-011-T064 | `T065 [P] [US3] Implement operator-only tenant and branch configuration controls with ui-sdk in ` |
| [011:T066](../../../../../../specs/011-salon-qr-attendance/tasks.md#L191) | checked | I | X-ATT-011-T064 | `T066 [P] [US3] Add translated presentation, configuration, inheritance, countdown, unavailable a` |
| [011:T067](../../../../../../specs/011-salon-qr-attendance/tasks.md#L192) | checked | I | X-ATT-011-T064 | `T067 [US3] Integrate operator setup and attended presentation in src/app/c/[slug]/attendance/di` |
| [011:T068](../../../../../../specs/011-salon-qr-attendance/tasks.md#L193) | checked | I | ATT-011-T068 | `T068 [US3] Verify permission-management integration in src/app/c/[slug]/settings/role-permissio` |
| [011:T069](../../../../../../specs/011-salon-qr-attendance/tasks.md#L194) | checked | U | X-ATT-011-T069 | `T069 [US3] Run T054–T058 and the implemented-handler portion of src/__tests__/attendance-invent` |
| [011:T070](../../../../../../specs/011-salon-qr-attendance/tasks.md#L206) | checked | I | ATT-011-T070 | `T070 [P] [US4] Write failing retained-key, absent-key, changed-request, expired retry, local-mid` |
| [011:T071](../../../../../../specs/011-salon-qr-attendance/tasks.md#L207) | checked | I | ATT-011-T070 | `T071 [P] [US4] Extend src/lib/attendance/__tests__/clock.pglite.test.ts with failure injection` |
| [011:T072](../../../../../../specs/011-salon-qr-attendance/tasks.md#L208) | checked | I | ATT-011-T070 | `T072 [P] [US4] Write independent-connection race tests in src/lib/attendance/__tests__/clock-co` |
| [011:T073](../../../../../../specs/011-salon-qr-attendance/tasks.md#L209) | checked | I | ATT-011-T070 | `T073 [P] [US4] Write failing lost-response, identical retry, explicit refresh, volatile-state di` |
| [011:T074](../../../../../../specs/011-salon-qr-attendance/tasks.md#L210) | open | U | X-ATT-011-T074 | `T074 [US4] Run T070–T073 using npx jest --maxWorkers=1 --runTestsByPath. Establish failures fo` |
| [011:T075](../../../../../../specs/011-salon-qr-attendance/tasks.md#L214) | checked | I | ATT-011-T075 | `T075 [US4] Complete retained-result authorization and rollback behavior in src/lib/attendance/c` |
| [011:T076](../../../../../../specs/011-salon-qr-attendance/tasks.md#L215) | checked | I | ATT-011-T075 | `T076 [US4] Implement volatile request retention, original-key retry, uncertainty, recovered-resp` |
| [011:T077](../../../../../../specs/011-salon-qr-attendance/tasks.md#L216) | checked | I | ATT-011-T075 | `T077 [P] [US4] Add translated uncertain outcome, recovered action, retry, consumed-window, confl` |
| [011:T078](../../../../../../specs/011-salon-qr-attendance/tasks.md#L217) | open | U | X-ATT-011-T078 | `T078 [US4] Run T070–T073, at least 100 repeated/concurrent trials and the 30-employee shared-net` |
| [011:T079](../../../../../../specs/011-salon-qr-attendance/tasks.md#L229) | checked | I | ATT-011-T079 | `T079 [P] [US5] Extend src/app/api/__tests__/attendance-history.pglite.test.ts with colleague i` |
| [011:T080](../../../../../../specs/011-salon-qr-attendance/tasks.md#L230) | checked | I | ATT-011-T079 | `T080 [P] [US5] Write failing loading, open, closed, empty, assistance-required, translated statu` |
| [011:T081](../../../../../../specs/011-salon-qr-attendance/tasks.md#L231) | checked | I | ATT-011-T079 | `T081 [P] [US5] Write failing navigation tests in src/lib/navigation/__tests__/module-sidebar-sc` |
| [011:T082](../../../../../../specs/011-salon-qr-attendance/tasks.md#L232) | checked | U | X-ATT-011-T082 | `T082 [US5] Run T079–T081 using npx jest --maxWorkers=1 --runTestsByPath before implementing de` |
| [011:T083](../../../../../../specs/011-salon-qr-attendance/tasks.md#L236) | checked | I | ATT-011-T083 | `T083 [US5] Complete historical endpoint selection, visibility, equal-effective-time ordering and` |
| [011:T084](../../../../../../specs/011-salon-qr-attendance/tasks.md#L237) | checked | I | ATT-011-T083 | `T084 [P] [US5] Implement src/components/attendance/AttendanceStatus.tsx with personal status, ` |
| [011:T085](../../../../../../specs/011-salon-qr-attendance/tasks.md#L238) | checked | I | ATT-011-T083 | `T085 [P] [US5] Add personal status, assistance, navigation and latest-action translations in me` |
| [011:T086](../../../../../../specs/011-salon-qr-attendance/tasks.md#L239) | checked | I | ATT-011-T083 | `T086 [US5] Integrate personal status and independent attendance navigation in src/app/c/[slug]/` |
| [011:T087](../../../../../../specs/011-salon-qr-attendance/tasks.md#L240) | checked | U | X-ATT-011-T087 | `T087 [US5] Run T079–T081 and T029. Validate self-only history, assistance, current branch filter` |
| [011:T107](../../../../../../specs/011-salon-qr-attendance/tasks.md#L252) | checked | I | ATT-011-T107 | `T107 [P] [US6] Write failing GET and POST contract tests in src/app/api/__tests__/attendance-ma` |
| [011:T108](../../../../../../specs/011-salon-qr-attendance/tasks.md#L253) | checked | I | ATT-011-T107 | `T108 [P] [US6] Write failing transaction tests in src/lib/attendance/__tests__/manager-correcti` |
| [011:T109](../../../../../../specs/011-salon-qr-attendance/tasks.md#L254) | checked | I | ATT-011-T107 | `T109 [P] [US6] Extend src/lib/attendance/__tests__/clock-concurrency.pg.test.ts after T072 wit` |
| [011:T110](../../../../../../specs/011-salon-qr-attendance/tasks.md#L255) | checked | I | ATT-011-T107 | `T110 [P] [US6] Write failing tests in src/components/attendance/__tests__/AttendanceManagerCorr` |
| [011:T111](../../../../../../specs/011-salon-qr-attendance/tasks.md#L256) | open | U | X-ATT-011-T111 | `T111 [US6] Execute T107–T110 with npx jest --maxWorkers=1 --runTestsByPath. Confirm expected f` |
| [011:T112](../../../../../../specs/011-salon-qr-attendance/tasks.md#L260) | checked | I | X-ATT-011-T112 | `T112 [US6] Implement strict correction GET and POST validation in src/lib/validation/schemas/at` |
| [011:T113](../../../../../../specs/011-salon-qr-attendance/tasks.md#L261) | checked | I | X-ATT-011-T112 | `T113 [US6] Extend src/lib/attendance/access.ts using src/lib/auth/require-fresh-permission.ts` |
| [011:T114](../../../../../../specs/011-salon-qr-attendance/tasks.md#L262) | checked | I | X-ATT-011-T112 | `T114 [US6] Implement scoped branch, employee and selection reads in src/lib/attendance/manager-` |
| [011:T115](../../../../../../specs/011-salon-qr-attendance/tasks.md#L263) | checked | I | X-ATT-011-T112 | `T115 [US6] Implement correction in src/lib/attendance/manager-correction.ts using shared trans` |
| [011:T116](../../../../../../specs/011-salon-qr-attendance/tasks.md#L264) | checked | I | X-ATT-011-T116 | `T116 [US6] Implement POST in src/app/api/attendance/manager-correction/route.ts, including aut` |
| [011:T117](../../../../../../specs/011-salon-qr-attendance/tasks.md#L265) | checked | I | X-ATT-011-T116 | `T117 [P] [US6] Add Arabic and English manager navigation, employee selection, mandatory reason, ` |
| [011:T118](../../../../../../specs/011-salon-qr-attendance/tasks.md#L266) | checked | I | X-ATT-011-T116 | `T118 [US6] Implement ui-sdk controls in src/components/attendance/AttendanceManagerCorrection.t` |
| [011:T119](../../../../../../specs/011-salon-qr-attendance/tasks.md#L267) | checked | I | X-ATT-011-T116 | `T119 [US6] Integrate manager navigation in src/lib/navigation/module-sidebar.ts and applicable` |
| [011:T120](../../../../../../specs/011-salon-qr-attendance/tasks.md#L268) | open | U | X-ATT-011-T120 | `T120 [US6] Run T107–T110, T102, T105, all T121 cases, QR regressions and all seven handler asser` |
| [011:T088](../../../../../../specs/011-salon-qr-attendance/tasks.md#L278) | checked | I | ATT-011-T088 | `T088 [P] Write failing sanitized diagnostic, token omission, response cache, error-report, corre` |
| [011:T089](../../../../../../specs/011-salon-qr-attendance/tasks.md#L279) | checked | I | ATT-011-T088 | `T089 [P] Write two-tenant financial and HR regression tests in src/lib/attendance/__tests__/att` |
| [011:T090](../../../../../../specs/011-salon-qr-attendance/tasks.md#L280) | checked | I | ATT-011-T088 | `T090 [P] Write browser tests in e2e/tests/attendance/salon-qr-attendance.spec.ts for native an` |
| [011:T091](../../../../../../specs/011-salon-qr-attendance/tasks.md#L281) | open | U | X-ATT-011-T091 | `T091 Run T088–T090 against the integrated six-story feature. Confirm missing privacy or browser ` |
| [011:T092](../../../../../../specs/011-salon-qr-attendance/tasks.md#L285) | checked | I | X-ATT-011-T092 | `T092 Implement sanitized diagnostic classification in src/lib/attendance/diagnostics.ts and in` |
| [011:T093](../../../../../../specs/011-salon-qr-attendance/tasks.md#L286) | checked | P | X-ATT-011-T093 | `T093 Verify src/lib/branches/scope-coverage.ts, src/__tests__/attendance-inventory.test.ts, ` |
| [011:T094](../../../../../../specs/011-salon-qr-attendance/tasks.md#L287) | checked | P | X-ATT-011-T093 | `T094 Verify src/lib/db/schema.ts, drizzle/meta/_journal.json, drizzle/0170_salon_qr_attenda` |
| [011:T095](../../../../../../specs/011-salon-qr-attendance/tasks.md#L288) | checked | P | X-ATT-011-T095 | `T095 Verify complete normal-trigger deletion in src/lib/billing/__tests__/delete-tenant-attenda` |
| [011:T096](../../../../../../specs/011-salon-qr-attendance/tasks.md#L289) | open | I | X-ATT-011-T096 | `T096 Run npm run build followed by node scripts/check-attendance-bundle.mjs. Verify positive` |
| [011:T097](../../../../../../specs/011-salon-qr-attendance/tasks.md#L290) | open | P | X-ATT-011-T097 | `T097 Execute e2e/tests/attendance/salon-qr-attendance.spec.ts, verify native-capable and iOS S` |
| [011:T098](../../../../../../specs/011-salon-qr-attendance/tasks.md#L291) | open | U | X-ATT-011-T098 | `T098 Run every affected Jest path using npx jest --maxWorkers=1 --runTestsByPath according to ` |
| [011:T099](../../../../../../specs/011-salon-qr-attendance/tasks.md#L292) | open | U | X-ATT-011-T098 | `T099 Run npx tsc --noEmit --incremental false -p . against tsconfig.json and npx eslint . ` |
| [011:T100](../../../../../../specs/011-salon-qr-attendance/tasks.md#L293) | open | U | X-ATT-011-T100 | `T100 Run npm run validate:migrations against drizzle/meta/_journal.json and full constitutio` |
| [011:T101](../../../../../../specs/011-salon-qr-attendance/tasks.md#L294) | open | P | X-ATT-011-T101 | `T101 Reconcile SC-001–SC-019 against quickstart.md. Prepare the PR body with New dependencies` |
| [012:T001](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L13) | checked | I | X-ATT-012-T001 | `T001 Source audit completed here. Compared 011's model and clock contract with drizzle/0170_sal` |
| [012:T001a](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L14) | checked | I | X-ATT-012-T001a | `T001a Recorded the [owner decision of 2026-12-16](spec.md) for all business types. Applied the s` |
| [012:T002](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L15) | checked | P | X-ATT-012-T002 | `T002 Verify package.json, node_modules/next/dist/docs/, .agents/skills/ui-sdk/SKILL.md and` |
| [012:T003](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L16) | checked | I | X-ATT-012-T003 | `T003 **Done by 4.7** — attendanceFixture, interval, evidence, controlled setTime, two mi` |
| [012:T004](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L27) | checked | I | X-ATT-012-T004 | `T004 [P] Write failing replay, upgraded history, table, FK, CHECK, null variant, enum, index and` |
| [012:T005](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L28) | checked | I | X-ATT-012-T004 | `T005 [P] Prove two-tenant reads/writes, missing context, composite foreign IDs, forced policies,` |
| [012:T006](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L29) | checked | I | X-ATT-012-T004 | `T006 [P] Cover current owner, base/custom overrides, module closure, revocation, reset and non-o` |
| [012:T007](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L30) | checked | I | X-ATT-012-T004 | `T007 **Done by 4.7** — src/app/api/__tests__/attendance-{access,replay}.pglite.test.ts cover e` |
| [012:T007a](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L31) | checked | I | X-ATT-012-T007a | `T007a [P] Extend coverage for all six business types, document-only users, hidden totals, new au` |
| [012:T008](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L32) | checked | I | X-ATT-012-T008 | `T008 [P] Extend src/lib/billing/__tests__/delete-tenant-attendance.pglite.test.ts coverage. Pr` |
| [012:T009](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L33) | checked | I | X-ATT-012-T008 | `T009 [P] Extend src/__tests__/attendance-inventory.test.ts, src/app/api/__tests__/attendance-` |
| [012:T010](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L34) | checked | I | X-ATT-012-T008 | `T010 [P] Test role-only, personal-only, both, deny, revoked grant, owner-only lookback, explicit` |
| [012:T011](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L35) | checked | I | X-ATT-012-T008 | `T011 [P] Test all run and slip states, filters, uncertain periods, cross-month dates and payroll` |
| [012:T012](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L36) | open | P | X-ATT-012-T012 | `T012 [P] Prove real protection races against creation, processing, submission, payment and cance` |
| [012:T013](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L37) | checked | I | X-ATT-012-T013 | `T013 [P] Test owner settings controls, stale saves, direct grants, HR disabled and Arabic labels` |
| [012:T014](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L41) | checked | I | X-ATT-012-T014 | `T014 Extend attendanceWindowConsumptions with nullable areaVersion mapped to area_version.` |
| [012:T015](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L42) | checked | I | X-ATT-012-T014 | `T015 Create only drizzle/0174_salon_attendance_controls.sql, including policies, least grants ` |
| [012:T016](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L43) | checked | I | X-ATT-012-T014 | `T016 Add correctPastAttendance defaults, HR group, label and fresh HR mapping in src/lib/auth` |
| [012:T017](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L44) | checked | I | X-ATT-012-T014 | `T017 Enforce owner-controlled changes for the grant in src/app/api/{role-permissions,role-permi` |
| [012:T018](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L45) | checked | I | X-ATT-012-T018 | `T018 **Done by 4.7** — src/lib/attendance/access.ts supplies resolveActor, activeProfile, ` |
| [012:T018a](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L46) | open | I | X-ATT-012-T018a | `T018a Extend the shared checks in src/lib/attendance/access.ts for new resources, current tena` |
| [012:T019](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L47) | checked | I | X-ATT-012-T019 | `T019 **Done by 4.7** — strict 011 schemas in src/lib/validation/schemas/attendance.ts, attend` |
| [012:T019a](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L48) | checked | I | X-ATT-012-T019a | `T019a Reuse those helpers for each new contract. Add strict validators. For mutations use parse` |
| [012:T020](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L49) | checked | I | X-ATT-012-T020 | `T020 Implement direct grant lookup in the fresh decision for this permission in src/lib/auth/re` |
| [012:T021](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L50) | checked | I | X-ATT-012-T020 | `T021 Implement versioned grace/lookback, owner grant management, audit and retry in src/lib/att` |
| [012:T022](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L51) | checked | I | X-ATT-012-T020 | `T022 Implement the shared transaction barrier before any user locks and repeat date-union protec` |
| [012:T023](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L52) | checked | I | X-ATT-012-T020 | `T023 In src/lib/attendance/clock.ts acquire T022's barrier before validatePunch at authoriz` |
| [012:T024](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L53) | checked | I | X-ATT-012-T024 | `T024 Extend EARLY_TENANT_TABLES and receipt scopes for ordered target-only cleanup from the mo` |
| [012:T025](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L63) | checked | I | X-ATT-012-T025 | `T025 [P] [US1] Write boundary, antimeridian, quality, invalid coordinate, stale, future, precisi` |
| [012:T025a](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L64) | checked | I | X-ATT-012-T025a | `T025a [P] [US1] Extend src/lib/attendance/__tests__/punch-policy.test.ts and src/app/api/__te` |
| [012:T026](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L65) | checked | I | X-ATT-012-T026 | `T026 [P] [US1] Test configuration ACL, limits, default, version, no-op and audit rollback in sr` |
| [012:T026a](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L66) | open | P | X-ATT-012-T026a | `T026a [P] [US1] Extend src/lib/attendance/__tests__/clock-concurrency.pg.test.ts for first are` |
| [012:T027](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L67) | checked | I | X-ATT-012-T027 | `T027 [P] [US1] Test both actions, old receipts, lost responses, changed intent, failed scans, hi` |
| [012:T027a](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L68) | checked | I | X-ATT-012-T027a | `T027a [P] [US1] Extend src/lib/attendance/__tests__/privacy.test.ts to cover page and submissi` |
| [012:T028](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L69) | checked | I | X-ATT-012-T028 | `T028 [P] [US1] Test denied location, cancellation, stale callbacks, no display/replay prompt, re` |
| [012:T029](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L73) | checked | I | ATT-012-T029 | `T029 [US1] Implement server comparison and transient evidence validation in src/lib/attendance/` |
| [012:T030](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L74) | checked | I | ATT-012-T029 | `T030 [US1] Implement locked area saves and manager-only reads in src/lib/attendance/area.ts an` |
| [012:T031](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L75) | checked | I | ATT-012-T029 | `T031 [US1] Implement the [QR write context and evidence extension](contracts/clock.md#single-pun` |
| [012:T032](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L76) | checked | I | ATT-012-T029 | `T032 [US1] Keep camera decoding in src/components/attendance/AttendanceScanner.tsx. Bind the o` |
| [012:T041](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L106) | checked | I | ATT-012-T041 | `T041 [P] [US3] Write exact elapsed sum, grace remainders, end states, ambiguous matches, gap vis` |
| [012:T042](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L107) | checked | I | ATT-012-T041 | `T042 [P] [US3] Test tenant filters before pagination, source identity, checked/unchecked QR and ` |
| [012:T043](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L108) | checked | I | ATT-012-T041 | `T043 [P] [US3] Cover labels, corrected states, hidden details and multi-zone formatting in src/` |
| [012:T044](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L112) | checked | I | ATT-012-T044 | `T044 [US3] Extend src/lib/attendance/history.ts to read attendanceRecords with attendanceWi` |
| [012:T045](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L113) | checked | I | ATT-012-T044 | `T045 [US3] Implement unique matching, exact duration and exception projection, source hash, canc` |
| [012:T046](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L114) | checked | I | ATT-012-T044 | `T046 [US3] Validate ranges, cursors and narrowing filters in src/lib/validation/schemas/attenda` |
| [012:T047](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L115) | checked | I | ATT-012-T044 | `T047 [US3] Render src/app/c/[slug]/attendance/results/page.tsx and src/components/attendance/` |
| [012:T048](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L125) | checked | I | X-ATT-012-T048 | `T048 [P] [US4] Test historical range, self-denial, reason limits, expected closure, real window,` |
| [012:T049](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L126) | checked | I | X-ATT-012-T048 | `T049 [P] [US4] Test unchanged CORRECTION_OUTSIDE_BUSINESS_DAY and CORRECTION_IN_FUTURE refus` |
| [012:T050](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L127) | open | P | X-ATT-012-T050 | `T050 [P] [US4] Race two recorders, live scan versus gap, grant revocation and midnight waits in ` |
| [012:T051](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L128) | checked | I | X-ATT-012-T051 | `T051 [P] [US4] Test eligibility, preview, confirmation, uncertain response and private reason di` |
| [012:T052](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L132) | checked | I | ATT-012-T052 | `T052 [US4] Define the three strict correction variants in src/lib/validation/schemas/attendance` |
| [012:T053](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L133) | checked | I | ATT-012-T052 | `T053 [US4] Extend the shared manual path in src/lib/attendance/{access,punch-policy,clock,windo` |
| [012:T054](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L134) | checked | I | ATT-012-T052 | `T054 [US4] Commit correction evidence, before/after facts, audit and receipt in src/lib/attenda` |
| [012:T055](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L135) | checked | I | ATT-012-T052 | `T055 [US4] Build src/app/c/[slug]/attendance/past-corrections/page.tsx and src/components/att` |
| [012:T057](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L146) | open | P | X-ATT-012-T057 | `T057 Run all two-tenant route, permission, audience, retry, race and deletion cases in src/lib/` |
| [012:T058](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L147) | open | P | X-ATT-012-T057 | `T058 Verify every touched src/app/c/[slug]/ screen and src/components/attendance/ component ` |
| [012:T059](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L149) | checked | P | X-ATT-012-T059 | `T059 Compare src/lib/db/schema.ts, drizzle/0174_salon_attendance_controls.sql, drizzle/meta` |
| [012:T060](../../../../../../specs/012-salon-location-shifts-lateness/tasks.md#L150) | open | U | X-ATT-012-T060 | `T060 Run npx tsc --noEmit --incremental false -p ., npx eslint . (0 errors), npm run valida` |

## Primary unit IDs

`X-ATT-011-T001`, `X-ATT-011-T002`, `X-ATT-011-T003`, `X-ATT-011-T004`, `X-ATT-011-T008`, `ATT-011-T012`, `X-ATT-011-T013`, `X-ATT-011-T014`, `X-ATT-011-T017`, `X-ATT-011-T018`, `X-ATT-011-T019`, `X-ATT-011-T023`, `X-ATT-011-T122`, `X-ATT-011-T026`, `ATT-011-T123`, `X-ATT-011-T027`, `X-ATT-011-T031`, `X-ATT-011-T033`, `X-ATT-011-T034`, `X-ATT-011-T035`, `X-ATT-011-T039`, `X-ATT-011-T106`, `X-ATT-011-T044`, `ATT-011-T045`, `X-ATT-011-T048`, `ATT-011-T049`, `X-ATT-011-T053`, `X-ATT-011-T054`, `X-ATT-011-T058`, `X-ATT-011-T059`, `X-ATT-011-T060`, `X-ATT-011-T064`, `ATT-011-T068`, `X-ATT-011-T069`, `ATT-011-T070`, `X-ATT-011-T074`, `ATT-011-T075`, `X-ATT-011-T078`, `ATT-011-T079`, `X-ATT-011-T082`, `ATT-011-T083`, `X-ATT-011-T087`, `ATT-011-T107`, `X-ATT-011-T111`, `X-ATT-011-T112`, `X-ATT-011-T116`, `X-ATT-011-T120`, `ATT-011-T088`, `X-ATT-011-T091`, `X-ATT-011-T092`, `X-ATT-011-T093`, `X-ATT-011-T095`, `X-ATT-011-T096`, `X-ATT-011-T097`, `X-ATT-011-T098`, `X-ATT-011-T100`, `X-ATT-011-T101`, `X-ATT-012-T001`, `X-ATT-012-T001a`, `X-ATT-012-T002`, `X-ATT-012-T003`, `X-ATT-012-T004`, `X-ATT-012-T007a`, `X-ATT-012-T008`, `X-ATT-012-T012`, `X-ATT-012-T013`, `X-ATT-012-T014`, `X-ATT-012-T018`, `X-ATT-012-T018a`, `X-ATT-012-T019`, `X-ATT-012-T019a`, `X-ATT-012-T020`, `X-ATT-012-T024`, `X-ATT-012-T025`, `X-ATT-012-T025a`, `X-ATT-012-T026`, `X-ATT-012-T026a`, `X-ATT-012-T027`, `X-ATT-012-T027a`, `X-ATT-012-T028`, `ATT-012-T029`, `ATT-012-T041`, `ATT-012-T044`, `X-ATT-012-T048`, `X-ATT-012-T050`, `X-ATT-012-T051`, `ATT-012-T052`, `X-ATT-012-T057`, `X-ATT-012-T059`, `X-ATT-012-T060`, `REQ-ATT-011-FR-001`, `REQ-ATT-011-FR-007`, `REQ-ATT-011-FR-013`, `REQ-ATT-011-FR-019`, `REQ-ATT-011-FR-025`, `REQ-ATT-011-FR-031`, `REQ-ATT-011-FR-037`, `REQ-ATT-011-FR-043`, `REQ-ATT-011-FR-049`, `REQ-ATT-011-FR-056`, `REQ-ATT-011-FR-062`, `REQ-ATT-011-FR-068`, `REQ-ATT-011-SC-006`, `REQ-ATT-011-SC-012`, `REQ-ATT-011-SC-018`, `REQ-ATT-012-FR-001`, `REQ-ATT-012-FR-007`, `REQ-ATT-012-FR-013`, `REQ-ATT-012-FR-019`, `REQ-ATT-012-FR-025`, `REQ-ATT-012-FR-031`, `REQ-ATT-012-FR-037`, `REQ-ATT-012-SC-001`, `REQ-ATT-012-SC-007`
