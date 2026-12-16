# Tasks: Station 4.8 — Attendance Location, Shifts and Lateness

**Input** [spec](spec.md), [plan](plan.md), [research](research.md), [model](data-model.md), [quickstart](quickstart.md) and [contracts](contracts/). Constitution 1.1.1. Reviewed against merged 4.7 on 2026-12-16. Where an original item mixed shipped and new work, its `a` follow-up carries the outstanding delta. See [Phase 7 evidence](quickstart.md#phase-7-local-verification) for the scope of the local checks and outstanding verification.

**Order** — Work top to bottom. In each phase capture failing tests before corresponding implementation. Run them again after each change. No mocked persistence, weakening, skipping or deletion. [P] denotes independent files within a ready test batch only. Expand path braces into the indicated sibling files. Keep one station migration.

## Phase 1 — Setup

Confirm the implementation baseline and isolate fixtures.

### Delivery

- [x] T001 Source audit completed here. Compared 011's model and clock contract with `drizzle/0170_salon_qr_attendance.sql`, `src/lib/db/schema.ts`, `src/lib/attendance/` and both API trees. See [integration evidence](quickstart.md#integration-evidence).
- [x] T001a Recorded the [owner decision of 2026-12-16](spec.md) for all business types. Applied the shared `isAttendanceEnabledFor` gate and lazy HR navigation to the plan, model, contracts, fixtures and backlog.
- [x] T002 Verify `package.json`, `node_modules/next/dist/docs/`, `.agents/skills/ui-sdk/SKILL.md` and `node_modules/@ui-sdk/react/docs/{llms.txt,core.md,rendering.md}` for touched routes and components. Confirm `drizzle/0174_salon_attendance_controls.sql` follows the journal entry and snapshot for `0173_offline_pos_credit_decisions`.
- [x] T003 **Done by 4.7** — `attendanceFixture`, `interval`, `evidence`, controlled `setTime`, two mixed tenants and authority fixtures in `src/lib/attendance/test-support/fixtures.ts`, route helpers in `src/lib/attendance/test-support/routes.ts` and rollback cases in `src/lib/attendance/__tests__/clock.pglite.test.ts`.
- [x] T003a Extend those fixtures for quickstart §§1–2 in `src/lib/attendance/test-support/attendance-controls.ts`. Include restaurant activities in both tenants, a mixed company, employees and managers scoped to the restaurant, and a test-only way to exercise disabled gate results. Add synthetic areas, optional readings, grants, roster, gap and payroll data and 4.8 rollback probes. Adapt successful `scan` and direct QR cases in existing library, API, UI and race suites without masking missing samples, pre-upgrade receipts or original failure assertions.

**Checkpoint** — Reproduce existing behaviour without real employee data or shared databases.

## Phase 2 — Foundational prerequisites

Block all stories until the data, identity and lock boundaries are proved.

### Tests first

- [x] T004 [P] Write failing replay, upgraded history, table, FK, CHECK, null variant, enum, index and grant tests in `src/lib/db/__tests__/attendance-controls-migration.pglite.test.ts` covering every field constraint in the model. Check the 16-column `attendance_window_consumptions` baseline on a fixture pinned to 0170 in `src/lib/db/__tests__/attendance-migration.pglite.test.ts` and assert 17 columns on the upgraded fixture at 0174, including nullable `area_version`, with unchanged endpoint keys. Test upgrading populated rows and receipts from 0172 through `0173_offline_pos_credit_decisions` to 0174.
- [x] T005 [P] Prove two-tenant reads/writes, missing context, composite foreign IDs, forced policies, existing 0170 grant boundaries and unchanged platform grants in `src/lib/db/__tests__/attendance-controls-rls.pglite.test.ts`.
- [x] T006 [P] Cover current owner, base/custom overrides, module closure, revocation, reset and non-owner grant refusal in `src/lib/auth/__tests__/attendance-controls-permission.pglite.test.ts` for `correctPastAttendance`.
- [x] T007 **Done by 4.7** — `src/app/api/__tests__/attendance-{access,replay}.pglite.test.ts` cover existing identity, profile, membership, mixed activities, inactive parents, branch grants and retained endpoint checks.
- [x] T007a [P] Extend coverage for all six business types, document-only users, hidden totals, new authority boundaries and revoked replays in `src/app/api/__tests__/attendance-controls-access.pglite.test.ts`. Verify `isAttendanceEnabledFor` receives the verified restaurant activity in a mixed company. Test enabled access, disabled tenant, disabled activity, unaffected retail sibling, and refusal of direct reads, writes and replay. Preserve 4.7 assertions.
- [x] T008 [P] Extend `src/lib/billing/__tests__/delete-tenant-attendance.pglite.test.ts` coverage. Prove both deletion entry points with normal triggers for feature cleanup, legacy replica sweep, rollback, retained history and surviving tenant in `src/lib/billing/__tests__/delete-tenant-attendance-controls.pglite.test.ts` and `src/app/api/account/companies/__tests__/delete-attendance-controls.pglite.test.ts`.
- [x] T009 [P] Extend `src/__tests__/attendance-inventory.test.ts`, `src/app/api/__tests__/attendance-navigation.pglite.test.ts` and `src/lib/navigation/__tests__/module-sidebar-scope.test.ts` for new tables, methods and independent capabilities. Exercise a restaurant employee, manager and past-correction grantee. Verify lazy `GET /api/my/attendance/navigation` on HR or dashboard panel visibility, authorised links, disabled gate, revocation and company switch. Preserve `personal`, `display` and `correction` flags. Cover the lazy client in `src/components/attendance/__tests__/AttendanceNavigation.test.tsx`. Run `src/__tests__/tenant-isolation-inventory.test.ts`. Preserve all eight existing handler dispositions.
- [x] T010 [P] Test role-only, personal-only, both, deny, revoked grant, owner-only lookback, explicit zero and grace authority in `src/lib/attendance/__tests__/policy.pglite.test.ts`.
- [x] T011 [P] Test all run and slip states, filters, uncertain periods, cross-month dates and payroll reversal in `src/lib/attendance/__tests__/period-protection.pglite.test.ts`.
- [ ] T012 [P] Prove real protection races against creation, processing, submission, payment and cancellation in `src/lib/attendance/__tests__/period-protection.pg.test.ts` with both lock orders.
- [x] T013 [P] Test owner settings controls, stale saves, direct grants, HR disabled and Arabic labels in `src/components/attendance/__tests__/AttendancePolicy.test.tsx`.

### Delivery

- [x] T014 Extend `attendanceWindowConsumptions` with nullable `areaVersion` mapped to `area_version`. Declare the six new tables and every new model column, CHECK, enum, composite reference, partial unique key and index in `src/lib/db/schema.ts`. Include conditional null checks. Use the field matrix in `specs/012-salon-location-shifts-lateness/data-model.md`.
- [x] T015 Create only `drizzle/0174_salon_attendance_controls.sql`, including policies, least grants and transactional DDL. Append `idx: 174`, tag `0174_salon_attendance_controls` and a strictly greater `when` after `0173_offline_pos_credit_decisions` in `drizzle/meta/_journal.json`. Generate `drizzle/meta/0174_snapshot.json`. Replay empty and upgraded schemas. Require `npm run db:generate` to report no changes.
- [x] T016 Add `correctPastAttendance` defaults, HR group, label and fresh HR mapping in `src/lib/auth/{roles,require-fresh-permission}.ts`. Preserve owner behaviour and existing permission keys.
- [x] T017 Enforce owner-controlled changes for the grant in `src/app/api/{role-permissions,role-permissions/reset,custom-roles,custom-roles/[id]}/route.ts`. Preserve grant validation, invalidation and session refresh. Expose the effective role in `src/app/c/[slug]/settings/role-permissions/page.tsx` with `messages/{ar,en}/settings.json`.
- [x] T018 **Done by 4.7** — `src/lib/attendance/access.ts` supplies `resolveActor`, `activeProfile`, `eligibleEmployee`, `authorizeAttendance` and `hasRecordedEndpoint`. The active branch/activity join calls `isAttendanceEnabledFor` in `enablement.ts`. Existing QR, manual and display rules remain distinct.
- [ ] T018a Extend the shared checks in `src/lib/attendance/access.ts` for new resources, current tenant, actor/subject scope, active tenant-qualified branch/activity join, management authority, no self-correction and stored-resource replay. Reuse `src/lib/branches/{scope,staff}.ts` and `requireFreshPermission`. Gate all business types through `isAttendanceEnabledFor` using `{ tenantId }` for company operations and `{ tenantId, activityId }` for verified branch targets. Apply before lists, counts, details, previews, writes and replay, including the 013 reader. Never filter on business type.
- [x] T019 **Done by 4.7** — strict 011 schemas in `src/lib/validation/schemas/attendance.ts`, `attendanceResponse`, `jsonBody` and `failure` in `src/lib/attendance/http.ts`, authenticated retry and manual `logActivityTx` wiring in `clock.ts`.
- [x] T019a Reuse those helpers for each new contract. Add strict validators. For mutations use `parseIdempotencyKey`, `hashRequest`, `runIdempotentWrite` from `src/lib/idempotency/server.ts` and a scoped `authorizeReplay` callback. Use `logActivityTx` from `src/lib/utils/activity-log.ts` once per actual management change. Test no-store errors and rollback.
- [x] T020 Implement direct grant lookup in the fresh decision for this permission in `src/lib/auth/require-fresh-permission.ts` and role/individual precedence in `src/lib/attendance/past-grants.ts`. Keep every other permission unchanged.
- [x] T021 Implement versioned grace/lookback, owner grant management, audit and retry in `src/lib/attendance/policy.ts` and `src/app/api/attendance/{policy,past-grants}/route.ts`. Create the new controls page in `src/app/c/[slug]/attendance/settings/page.tsx` and `src/components/attendance/AttendancePolicy.tsx` with `messages/{ar,en}/staff.json`.
- [x] T022 Implement the shared transaction barrier before any user locks and repeat date-union protection after waits in `src/lib/attendance/period-protection.ts`. Integrate lock ordering only in `src/app/api/{payroll-runs,salary-slips}/route.ts`, `src/app/api/salary-slips/[id]/route.ts`, `src/app/api/payroll-runs/[id]/{process,cancel}/route.ts` and `src/app/api/salary-slips/[id]/{submit,cancel}/route.ts`. The payroll run detail route is GET-only. Recheck payment and deletion writers for changes before claiming coverage.
- [x] T023 In `src/lib/attendance/clock.ts` acquire T022's barrier before `validatePunch` at `authorize` for current manual writes. Recheck affected dates inside the new-write callback after window waits. Preserve `manageEmployees`, distinct actors and the same-day check in `punch-policy.ts`. `manager-correction.ts` supplies GET options. Keep QR and authorised receipt recovery independent of period eligibility.
- [x] T024 Extend `EARLY_TENANT_TABLES` and receipt scopes for ordered target-only cleanup from the model in `src/lib/attendance/cleanup.ts`, `src/lib/billing/delete-tenant.ts` and `src/app/api/account/companies/route.ts`. Preserve billing, staff files, unrelated notices and legacy sweep behaviour.

**Checkpoint** — FR-001–006, FR-034 and shared FR-037–040 have a tested foundation. Permission, period, storage and cleanup suites pass. Navigation and handler inventories remain release checks.

## Phase 3 — User Story 1 — Clock in and out at the right branch (P1)

FR-007–014. Independently test an employee with no roster and two nearby branches.

### Tests first

- [x] T025 [P] [US1] Write boundary, antimeridian, quality, invalid coordinate, stale, future, precision and no-epsilon vectors in `src/lib/attendance/__tests__/location.test.ts`.
- [x] T025a [P] [US1] Extend `src/lib/attendance/__tests__/punch-policy.test.ts` and `src/app/api/__tests__/attendance-punch-policy.pglite.test.ts`. Prove both QR actions reach one `validatePunch(ctx)`, location runs only at QR `write` after window validation, failures skip `onVerified`, the only new evidence on success is `areaVersion`, and admission, authorisation, replay and manual paths never evaluate a fix.
- [x] T026 [P] [US1] Test configuration ACL, limits, default, version, no-op and audit rollback in `src/app/api/__tests__/attendance-area.pglite.test.ts`. Test the area editor's default, validation, stale save and display-only denial in `src/components/attendance/__tests__/AttendanceArea.test.tsx`.
- [ ] T026a [P] [US1] Extend `src/lib/attendance/__tests__/clock-concurrency.pg.test.ts` for first area save, replacement versus both punches, rotation, manual competition and expiry during waits. Demonstrate both commit orders and the [0170 lock sequence](data-model.md#atomic-transitions-and-derived-results).
- [x] T027 [P] [US1] Test both actions, old receipts, lost responses, changed intent, failed scans, hidden state, window, signing and manual separation in `src/app/api/__tests__/attendance-location.pglite.test.ts`. Run the [restaurant flow](quickstart.md#restaurant-punch) through `POST /api/attendance/clock`. Verify outside refusal, in-area Clock In, positive `area_version`, reading-free replay, refusal after disablement and expected-ID Clock Out after re-enablement.
- [x] T027a [P] [US1] Extend `src/lib/attendance/__tests__/privacy.test.ts` to cover page and submission handling, a single deliberate location acquisition, and no collection elsewhere. Preserve all frame, storage, analytics and diagnostics prohibitions. Verify no sample or sample hash in receipts, audits or logs and unchanged 011 request hashes.
- [x] T028 [P] [US1] Test denied location, cancellation, stale callbacks, no display/replay prompt, retry, manager guidance and no stored reading in `src/components/attendance/__tests__/Attendance{Scanner,ClockOut,Recovery}.test.tsx`. Inspect first request versus reading-free retry with the identical key and token.

### Delivery

- [x] T029 [US1] Implement server comparison and transient evidence validation in `src/lib/attendance/location.ts`. Extend both `clockSchema` variants with the optional strict `reading` object and add area schemas in `src/lib/validation/schemas/attendance.ts`.
- [x] T030 [US1] Implement locked area saves and manager-only reads in `src/lib/attendance/area.ts` and `src/app/api/attendance/area/route.ts`. Use `admitAttendance(session, 'attendance-settings')`, lock the updater and tenant default before `lockBranchSettings(tx, tenantId, branchId, true)` without altering rotation or the current window. Include versioned audits, no-op handling and receipt privacy.
- [x] T031 [US1] Implement the [QR write context and evidence extension](contracts/clock.md#single-punch-policy) in `src/lib/attendance/punch-policy.ts` inside `validatePunch(ctx)`. Keep `src/app/api/attendance/clock/route.ts` as the only QR punch handler. In `src/lib/attendance/clock.ts` exclude `reading` from the `attendance.clock.v1` hash, resources and replay. Pass it only at QR `write`. Use `verifyToken` (purpose `'attendance'`), `validateWindow` and the coordinated area before `onVerified`. Store `areaVersion` on the existing consumption. Roll back refusals and keep `diagnostics.ts` free of readings.
- [x] T032 [US1] Keep camera decoding in `src/components/attendance/AttendanceScanner.tsx`. Bind the one-shot fix to the confirmed scan in `src/app/c/[slug]/attendance/page.tsx`. In `src/components/attendance/submission.ts` separate first-send evidence from the reading-free retry. Require a fresh location for both new QR actions at every enabled branch, including the open branch for Clock Out. Never prompt for replay. Map location errors before generic access failures. Integrate new `src/components/attendance/AttendanceArea.tsx` on T021's settings page with `messages/{ar,en}/staff.json`. Keep 011 display and rotation independent.

**Checkpoint** — Quickstart §3. Both QR directions enforce the same area. No new reading on committed replay.

## Phase 4 — User Story 2 — Publish a roster (P1)

FR-015–021. Test two-week overnight publication without any punches.

### Tests first

- [x] T033 [P] [US2] Write expansion, leap, weekly, midnight, timezone fallback, DST gap and fold tests in `src/lib/attendance/__tests__/roster-time.test.ts`.
- [x] T034 [P] [US2] Test staff scope using `loadBranchStaff` plus `eligibleEmployee`, publication, retirement, atomic replacement, version conflicts, grace snapshot, same-date uniqueness and personal privacy in `src/app/api/__tests__/attendance-roster.pglite.test.ts`.
- [ ] T035 [P] [US2] Race hidden-branch publication and overnight overlaps in `src/lib/attendance/__tests__/roster.pg.test.ts`.
- [x] T036 [P] [US2] Test local preview, conflict messages, offset selection and personal schedule in `src/components/attendance/__tests__/AttendanceRoster.test.tsx`.

### Delivery

- [x] T037 [US2] Reuse `resolveEffectiveTimeZone` from `src/lib/utils/date-format.ts`. Implement local-time round trips, weekday expansion and immutable occurrence snapshots in `src/lib/attendance/roster-time.ts`. Add strict intent schemas in `src/lib/validation/schemas/attendance.ts`.
- [x] T038 [US2] Implement definitions, sorted `users` locks after the payroll barrier, candidate and existing conflict checks, protected-period check, cancel/replace and batch audit in `src/lib/attendance/roster.ts`.
- [x] T039 [US2] Expose scoped `src/app/api/attendance/{shifts,roster,roster/preview}/route.ts` and `src/app/api/my/attendance/roster/route.ts` with filtered selections, `attendance-settings` admission on definition writes and replay checks for every affected subject.
- [x] T040 [US2] Build `src/app/c/[slug]/attendance/roster/page.tsx` and `src/components/attendance/AttendanceRoster.tsx` for manager and personal views with `messages/{ar,en}/staff.json`.

**Checkpoint** — Quickstart §4. Four occurrences, no overlaps or partial publication, immutable worked dates.

## Phase 5 — User Story 3 — Explain exceptions (P1)

FR-022–028. Use independent fixed occurrence and mixed visit fixtures.

### Tests first

- [x] T041 [P] [US3] Write exact elapsed sum, grace remainders, end states, ambiguous matches, gap visits and overnight allocation tests in `src/lib/attendance/__tests__/results.test.ts`.
- [x] T042 [P] [US3] Test tenant filters before pagination, source identity, checked/unchecked QR and manual evidence, revision stability, personal omissions and 013 projection in `src/app/api/__tests__/attendance-results.pglite.test.ts`.
- [x] T043 [P] [US3] Cover labels, corrected states, hidden details and multi-zone formatting in `src/components/attendance/__tests__/AttendanceResults.test.tsx`.

### Delivery

- [x] T044 [US3] Extend `src/lib/attendance/history.ts` to read `attendanceRecords` with `attendanceWindowConsumptions` joined by tenant, interval, user, branch and action. Union only `kind = 'visit'` adjustments, including boundary-crossing candidates. Preserve `personalStatus`, `openInterval` and effective endpoint ordering. Count single historical manual actions once.
- [x] T045 [US3] Implement unique matching, exact duration and exception projection, source hash, cancelled identities and transaction-bound consumer reader in `src/lib/attendance/results.ts`.
- [x] T046 [US3] Validate ranges, cursors and narrowing filters in `src/lib/validation/schemas/attendance.ts`. Serve `src/app/api/attendance/results/route.ts` and `src/app/api/my/attendance/results/route.ts`.
- [x] T047 [US3] Render `src/app/c/[slug]/attendance/results/page.tsx` and `src/components/attendance/AttendanceResults.tsx` with `messages/{ar,en}/staff.json` including provisional and review states.

**Checkpoint** — Quickstart §5. One result per working date and exact handoff to 013.

## Phase 6 — User Story 4 — Recover earlier attendance (P2)

FR-029–038. Test prior open interval, missing gap and protected months separately.

### Tests first

- [x] T048 [P] [US4] Test historical range, self-denial, reason limits, expected closure, real window, complete gap, stale preview, audit rollback and receipt in `src/app/api/__tests__/attendance-past-corrections.pglite.test.ts`.
- [x] T049 [P] [US4] Test unchanged `CORRECTION_OUTSIDE_BUSINESS_DAY` and `CORRECTION_IN_FUTURE` refusals, period protection on today's manual POST, live chronology and gap/interval deduplication in `src/lib/attendance/__tests__/history-controls.pglite.test.ts`.
- [ ] T050 [P] [US4] Race two recorders, live scan versus gap, grant revocation and midnight waits in `src/lib/attendance/__tests__/past-correction.pg.test.ts`.
- [x] T051 [P] [US4] Test eligibility, preview, confirmation, uncertain response and private reason display in `src/components/attendance/__tests__/PastCorrection.test.tsx`.

### Delivery

- [x] T052 [US4] Define the three strict correction variants in `src/lib/validation/schemas/attendance.ts`. Implement eligibility, preview digest, union chronology, period recheck and affected revisions in `src/lib/attendance/past-correction.ts`.
- [x] T053 [US4] Extend the shared manual path in `src/lib/attendance/{access,punch-policy,clock,windows,history}.ts` per [past correction](contracts/past-correction.md#commit-and-recovery). Reuse `authorizeAttendance` checks with the distinct fresh grant, `coordinateWindow` and `transition` for single endpoints. Keep today's authority and date check intact. Use T022 before user locks and preserve T026a order. Check union chronology for every writer. One manual consumption per single action, none for a gap.
- [x] T054 [US4] Commit correction evidence, before/after facts, audit and receipt in `src/lib/attendance/past-correction.ts`. Expose `src/app/api/attendance/{past-corrections,past-corrections/preview}/route.ts` with scoped history, one `attendance-correction` admission per confirmation, one audit and authorised replay.
- [x] T055 [US4] Build `src/app/c/[slug]/attendance/past-corrections/page.tsx` and `src/components/attendance/PastCorrection.tsx` with `messages/{ar,en}/staff.json`. Provide policy bounds, recovery and protected-period guidance.

**Checkpoint** — Quickstart §§6–7. Originals unchanged, one audit and current revision, hidden conflicts remain private.

## Phase 7 — Cross-cutting verification and release

Run every story together. Reuse foundational tests without weakening them.

### Delivery

- [x] T056 Complete `HANDLER_DISPOSITIONS`, branch/child inventories and `SCOPE_AWARE_LIBRARIES` in `src/lib/branches/scope-coverage.ts`. Extend `src/lib/attendance/navigation.ts`, `src/app/api/my/attendance/navigation/route.ts`, `src/components/attendance/navigation.ts` and `src/lib/navigation/module-sidebar.ts`. Extend the existing lazy `GET /api/my/attendance/navigation` via `attendanceNavigation` and `useAttendanceNavigation`. Gate all business types with `isAttendanceEnabledFor`. Omit `salonOnly`. Show authorised settings, roster, results and past corrections under HR in `src/app/c/[slug]/dashboard/page.tsx` and the sidebar independently of display and same-day correction. Verify `src/components/layout/{Navbar,ModuleSidebar}.tsx` and `src/components/pospay/TenantShell.tsx` with `messages/{ar,en}/nav.json`. Run T009. No exemption growth.
- [ ] T057 Run all two-tenant route, permission, audience, retry, race and deletion cases in `src/lib/attendance/__tests__/`, `src/app/api/__tests__/`, `src/lib/{db,auth}/__tests__/`, `src/components/attendance/__tests__/` and both T008 deletion suites. Rerun 011 clock, access, recovery, display, settings, history, correction, navigation, privacy and `src/__tests__/attendance-bundle.test.ts`. Use only local throwaway Postgres for genuine races PGlite cannot reproduce. Record anonymised counts in `specs/012-salon-location-shifts-lateness/quickstart.md`.
- [ ] T058 Verify every touched `src/app/c/[slug]/` screen and `src/components/attendance/` component plus unchanged display/rotation at `src/app/c/(presentation)/[slug]/attendance/display/page.tsx` using quickstart SC-001–010, both languages, 390/820/1024/1440 px, ≥44 px touch below 1024, table columns, no page overflow, translations and ui-sdk parity. Record measurements and failures in `specs/012-salon-location-shifts-lateness/quickstart.md`.
  - Browser measurements await a production-build slot.
- [x] T059 Compare `src/lib/db/schema.ts`, `drizzle/0174_salon_attendance_controls.sql`, `drizzle/meta/_journal.json` and `drizzle/meta/0174_snapshot.json`. Verify immediately after `0173_offline_pos_credit_decisions` with increasing `when`, one migration, no transaction wrapper, no applied-file edits and exact CHECK/enum parity. Require `npm run db:generate` to report no changes.
- [ ] T060 Run `npx tsc --noEmit --incremental false -p .`, `npx eslint .` (0 errors), `npm run validate:migrations` and `npx jest --ci` from `package.json` project root. Document any load-only isolated rerun. Follow `docs/pospay/PIPELINE.md` heavy cross-family review and PM merge gates.
  - Batch 6 used scoped checks only. **full gates run in CI**

**Checkpoint** — Retain acceptance evidence, review disposition and read-only ops handoff. No production action or implementer commit.

## Dependencies and execution order

Setup precedes foundation. T007a and T018a cover new access, T019a covers shared HTTP and receipts. US1 is the scanner increment. US2 can be tested with no attendance. US3 requires US2 and 011 fixtures. US4 uses US3, current windows and the shared period guard. Close all stories before release. Each story checkpoint is an independent fixture-based acceptance test. T009 is a release ratchet, run it after registering each new handler and again in T056.

## Parallel examples and implementation strategy

T004 and T005 exercise separate suites using isolated databases. Within each story run the marked tests together only after dependencies are ready. Serialise shared schema, route and message edits. Validate the first P1 path before expanding scope. Do not release partial controls.

## Task summary

| Phase | IDs | Count |
|---|---|---:|
| Setup | T001–T003, T001a, T003a | 5 |
| Foundational prerequisites | T004–T024, T007a, T018a, T019a | 24 |
| US1 | T025–T032, T025a, T026a, T027a | 11 |
| US2 | T033–T040 | 8 |
| US3 | T041–T047 | 7 |
| US4 | T048–T055 | 8 |
| Cross-cutting verification and release | T056–T060 | 5 |
| **Total** | T001–T060 plus eight follow-ups | **68** |

## Cross-artifact verification · 2026-12-16

| Requirements | Contract and implementation evidence | Acceptance |
|---|---|---|
| FR-001–006 | [Settings](contracts/settings.md), T001a, T003a, T004–T010, T007a, T016–T021, T018a, T019a, T026–T027, T048 | SC-008–009 |
| FR-007–014 | [Clock](contracts/clock.md), T025–T032, T025a, T026a, T027a | SC-001–003 |
| FR-015–021 | [Roster](contracts/roster.md), T033–T040 | SC-004 |
| FR-022–028 | [Results](contracts/results.md), T041–T047 | SC-005–006 |
| FR-029–036 | [Past correction](contracts/past-correction.md), T011–T012, T022–T023, T048–T055 | SC-007–008 |
| FR-037–040 | [Model](data-model.md), T004–T009, T007a, T014–T019, T018a, T019a, T024, T056–T059 | SC-007–009 |
| FR-041–042 | T013, T028, T032, T036, T040, T043, T047, T051, T055–T058 | SC-010 |

The source audit covers all 60 original IDs. T003, T007, T018 and T019 identify shipped portions only. T001 records this comparison. T001a records the owner decision. The checkboxes above track remaining work. Apply [Constitution Check](plan.md#constitution-check) I–VII throughout. Verify the migration chain and delivery gates in T059–T060.
