# Tasks: Salon 4.8 — Attendance Location, Shifts and Lateness

**Input** [spec](spec.md), [plan](plan.md), [research](research.md), [model](data-model.md), [quickstart](quickstart.md) and [contracts](contracts/). Constitution 1.1.1. This is an implementation backlog, not completed work.

**Order** — Work top to bottom. In each phase capture failing tests before corresponding implementation. Run them again after each change. No mocked persistence, weakening, skipping or deletion. [P] denotes independent files within a ready test batch only. Expand path braces into the indicated sibling files. Keep one station migration.

## Phase 1 — Setup

Confirm the implementation baseline and isolate fixtures.

### Delivery

- [ ] T001 Compare `src/lib/db/schema.ts` and `src/lib/attendance/access.ts` against `specs/011-salon-qr-attendance/data-model.md` and `specs/011-salon-qr-attendance/contracts/clock.md`. Record integration evidence in `specs/012-salon-location-shifts-lateness/quickstart.md`. Stop dependent implementation if prerequisites are missing.
- [ ] T002 Verify `package.json`, `node_modules/next/dist/docs/`, `.agents/skills/ui-sdk/SKILL.md` and `node_modules/@ui-sdk/react/docs/{llms.txt,core.md,rendering.md}` for touched routes and components. Obtain the single PM prefix for `drizzle/<PM-number>_salon_attendance_controls.sql`.
- [ ] T003 Build tenant A/B, authority, branch, controlled time and rollback fixtures from quickstart §§1–2 in `src/lib/attendance/test-support/attendance-controls.ts` using `src/lib/db/test-support/replay-migrations.ts`.

**Checkpoint** — Reproduce existing behaviour without real employee data or shared databases.

## Phase 2 — Foundational prerequisites

Block all stories until the data, identity and lock boundaries are proved.

### Tests first

- [ ] T004 [P] Write failing replay, upgraded history, table, FK, CHECK, null variant, enum, index and grant tests in `src/lib/db/__tests__/attendance-controls-migration.pglite.test.ts` covering every field constraint in the model.
- [ ] T005 [P] Prove two-tenant reads/writes, missing context, composite foreign IDs, forced policies and unchanged platform grants in `src/lib/db/__tests__/attendance-controls-rls.pglite.test.ts`.
- [ ] T006 [P] Cover current owner, base/custom overrides, module closure, revocation, reset and non-owner grant refusal in `src/lib/auth/__tests__/attendance-controls-permission.pglite.test.ts` for `correctPastAttendance`.
- [ ] T007 [P] Write identity, active profile, membership, document-only user, mixed business, branch grants, inactive parents, hidden totals and replay failures in `src/lib/attendance/__tests__/access-attendance-controls.pglite.test.ts`.
- [ ] T008 [P] Prove both deletion entry points with normal triggers for feature cleanup, legacy replica sweep, rollback, retained history and surviving tenant in `src/lib/billing/__tests__/delete-tenant-attendance-controls.pglite.test.ts` and `src/app/api/account/companies/__tests__/delete-attendance-controls.pglite.test.ts`.
- [ ] T009 [P] Write handler, branch table, tenant inventory and sidebar visibility regressions in `src/__tests__/attendance-controls-inventory.test.ts` and `src/lib/navigation/__tests__/attendance-controls-sidebar.test.ts`.
- [ ] T010 [P] Test role-only, personal-only, both, deny, revoked grant, owner-only lookback, explicit zero and grace authority in `src/lib/attendance/__tests__/policy.pglite.test.ts`.
- [ ] T011 [P] Test all run and slip states, filters, uncertain periods, cross-month dates and payroll reversal in `src/lib/attendance/__tests__/period-protection.pglite.test.ts`.
- [ ] T012 [P] Prove real protection races against creation, processing, submission, payment and cancellation in `src/lib/attendance/__tests__/period-protection.pg.test.ts` with both lock orders.
- [ ] T013 [P] Test owner settings controls, stale saves, direct grants, HR disabled and Arabic labels in `src/components/attendance/__tests__/AttendancePolicy.test.tsx`.

### Delivery

- [ ] T014 Declare every model column, CHECK, enum, composite reference, partial unique key and index in `src/lib/db/schema.ts`. Include conditional null checks. Use the field matrix in `specs/012-salon-location-shifts-lateness/data-model.md`.
- [ ] T015 Create ONE `drizzle/<PM-number>_salon_attendance_controls.sql` with policies, least grants and transactional DDL. Update `drizzle/meta/_journal.json` with increasing when and `drizzle/meta/<PM-number>_snapshot.json`. Replay from empty and upgrade. Require `npm run db:generate` to report no changes.
- [ ] T016 Add `correctPastAttendance` defaults, HR group, label and fresh HR mapping in `src/lib/auth/{roles,require-fresh-permission}.ts`. Preserve owner behaviour and existing permission keys.
- [ ] T017 Enforce owner-controlled changes for the grant in `src/app/api/{role-permissions,role-permissions/reset,custom-roles,custom-roles/[id]}/route.ts`. Preserve grant validation, invalidation and session refresh. Expose the effective role in `src/app/c/[slug]/settings/role-permissions/page.tsx` with `messages/{ar,en}/settings.json`.
- [ ] T018 Implement fresh tenant/actor, profile, active salon join, employee and branch scope, self-action rules and replay checks in `src/lib/attendance/access.ts`. Reuse `src/lib/branches/{scope,staff}.ts` and `src/lib/auth/require-fresh-permission.ts`.
- [ ] T019 Add strict shared validators and no-store error shapes in `src/lib/validation/schemas/attendance.ts` and `src/lib/attendance/http.ts`. Bind authenticated receipts through `src/lib/idempotency/server.ts` and audits through `src/lib/utils/activity-log.ts`.
- [ ] T020 Implement direct grant lookup in the fresh decision for this permission in `src/lib/auth/require-fresh-permission.ts` and role/individual precedence in `src/lib/attendance/past-grants.ts`. Keep every other permission unchanged.
- [ ] T021 Implement versioned grace/lookback, owner grant management, audit and retry in `src/lib/attendance/policy.ts` and `src/app/api/attendance/{policy,past-grants}/route.ts`. Render the controls in `src/app/c/[slug]/attendance/settings/page.tsx` and `src/components/attendance/AttendancePolicy.tsx` with `messages/{ar,en}/staff.json`.
- [ ] T022 Implement the shared transaction barrier before any user locks and repeat date-union protection after waits in `src/lib/attendance/period-protection.ts`. Integrate lock ordering only in `src/app/api/{payroll-runs,salary-slips}/route.ts`, `src/app/api/{payroll-runs,salary-slips}/[id]/route.ts`, `src/app/api/payroll-runs/[id]/{process,cancel}/route.ts` and `src/app/api/salary-slips/[id]/{submit,cancel}/route.ts`. Inventory payment writers before claiming coverage.
- [ ] T023 Apply the guard to 011 manual operations in `src/lib/attendance/manager-correction.ts`. Preserve current-day bounds, distinct actor and original permission. Keep live QR independent.
- [ ] T024 Implement ordered target-only cleanup from the model in `src/lib/attendance/cleanup.ts`, `src/lib/billing/delete-tenant.ts` and `src/app/api/account/companies/route.ts`. Preserve billing, staff files, unrelated notices and legacy sweep behaviour.

**Checkpoint** — FR-001–006, FR-034 and shared FR-037–040 have a tested foundation. Permission, period, storage and cleanup suites pass. Navigation and handler inventories remain release checks.

## Phase 3 — User Story 1 — Clock in and out at the right salon (P1)

FR-007–014. Independently test an employee with no roster and two nearby salons.

### Tests first

- [ ] T025 [P] [US1] Write boundary, antimeridian, quality, invalid coordinate, stale, future, precision and no-epsilon vectors in `src/lib/attendance/__tests__/location.test.ts`.
- [ ] T026 [P] [US1] Test configuration ACL, limits, default, version, no-op and audit rollback in `src/app/api/__tests__/attendance-area.pglite.test.ts`.
- [ ] T027 [P] [US1] Test both actions, old receipts, lost responses, changed intent, failed scans, hidden state, window, signing and manual separation in `src/app/api/__tests__/attendance-location.pglite.test.ts`.
- [ ] T028 [P] [US1] Test denied location, cancellation, stale callbacks, no display/replay prompt, retry, manager guidance and no stored reading in `src/components/attendance/__tests__/AttendanceScanner-location.test.tsx`.

### Delivery

- [ ] T029 [US1] Implement server comparison and transient evidence validation in `src/lib/attendance/location.ts`. Add strict location and area union schemas in `src/lib/validation/schemas/attendance.ts`.
- [ ] T030 [US1] Implement locked area saves and manager-only reads in `src/lib/attendance/area.ts` and `src/app/api/attendance/area/route.ts`. Include versioned audits, 011 settings admission, no-op handling and receipt privacy.
- [ ] T031 [US1] Extend `src/app/api/attendance/clock/route.ts`, `src/lib/attendance/clock.ts` and `src/lib/attendance/diagnostics.ts`. Preserve 011 hash scope, authorise replay first, validate new samples after locks, persist only area version and roll back on refusal.
- [ ] T032 [US1] Add one-shot acquisition in `src/components/attendance/AttendanceScanner.tsx`, area editor in `src/components/attendance/AttendanceArea.tsx` and integrate `src/app/c/[slug]/attendance/{page.tsx,settings/page.tsx}` with `messages/{ar,en}/staff.json`.

**Checkpoint** — Quickstart §3. Both QR directions enforce the same area. No new reading on committed replay.

## Phase 4 — User Story 2 — Publish a roster (P1)

FR-015–021. Test two-week overnight publication without any punches.

### Tests first

- [ ] T033 [P] [US2] Write expansion, leap, weekly, midnight, timezone fallback, DST gap and fold tests in `src/lib/attendance/__tests__/roster-time.test.ts`.
- [ ] T034 [P] [US2] Test staff scope, publication, retirement, atomic replacement, version conflicts, grace snapshot, same-date uniqueness and personal privacy in `src/app/api/__tests__/attendance-roster.pglite.test.ts`.
- [ ] T035 [P] [US2] Race hidden-branch publication and overnight overlaps in `src/lib/attendance/__tests__/roster.pg.test.ts`.
- [ ] T036 [P] [US2] Test local preview, conflict messages, offset selection and personal schedule in `src/components/attendance/__tests__/AttendanceRoster.test.tsx`.

### Delivery

- [ ] T037 [US2] Implement shared resolver round trips, weekday expansion and immutable occurrence snapshots in `src/lib/attendance/roster-time.ts`. Add strict intent schemas in `src/lib/validation/schemas/attendance.ts`.
- [ ] T038 [US2] Implement definitions, subject locks, candidate and existing conflict checks, protected-period check, cancel/replace and batch audit in `src/lib/attendance/roster.ts`.
- [ ] T039 [US2] Expose scoped `src/app/api/attendance/{shifts,roster,roster/preview}/route.ts` and `src/app/api/my/attendance/roster/route.ts` with filtered selections and replay checks.
- [ ] T040 [US2] Build `src/app/c/[slug]/attendance/roster/page.tsx` and `src/components/attendance/AttendanceRoster.tsx` for manager and personal views with `messages/{ar,en}/staff.json`.

**Checkpoint** — Quickstart §4. Four occurrences, no overlaps or partial publication, immutable worked dates.

## Phase 5 — User Story 3 — Explain exceptions (P1)

FR-022–028. Use independent fixed occurrence and mixed visit fixtures.

### Tests first

- [ ] T041 [P] [US3] Write exact elapsed sum, grace remainders, end states, ambiguous matches, gap visits and overnight allocation tests in `src/lib/attendance/__tests__/results.test.ts`.
- [ ] T042 [P] [US3] Test tenant filters before pagination, source identity, revision stability, personal omissions and 013 projection in `src/app/api/__tests__/attendance-results.pglite.test.ts`.
- [ ] T043 [P] [US3] Cover labels, corrected states, hidden details and multi-zone formatting in `src/components/attendance/__tests__/AttendanceResults.test.tsx`.

### Delivery

- [ ] T044 [US3] Read the interval and adjustment union including boundary-crossing candidates in `src/lib/attendance/history.ts`. Preserve 011 latest live status and avoid duplicate manual endpoints.
- [ ] T045 [US3] Implement unique matching, exact duration and exception projection, source hash, cancelled identities and transaction-bound consumer reader in `src/lib/attendance/results.ts`.
- [ ] T046 [US3] Validate ranges, cursors and narrowing filters in `src/lib/validation/schemas/attendance.ts`. Serve `src/app/api/attendance/results/route.ts` and `src/app/api/my/attendance/results/route.ts`.
- [ ] T047 [US3] Render `src/app/c/[slug]/attendance/results/page.tsx` and `src/components/attendance/AttendanceResults.tsx` with `messages/{ar,en}/staff.json` including provisional and review states.

**Checkpoint** — Quickstart §5. One result per working date and exact handoff to 013.

## Phase 6 — User Story 4 — Recover earlier attendance (P2)

FR-029–038. Test prior open interval, missing gap and protected months separately.

### Tests first

- [ ] T048 [P] [US4] Test historical range, self-denial, reason limits, expected closure, real window, complete gap, stale preview, audit rollback and receipt in `src/app/api/__tests__/attendance-past-corrections.pglite.test.ts`.
- [ ] T049 [P] [US4] Test unchanged same-day 011 bounds, live chronology and gap/interval deduplication in `src/lib/attendance/__tests__/history-controls.pglite.test.ts`.
- [ ] T050 [P] [US4] Race two recorders, live scan versus gap, grant revocation and midnight waits in `src/lib/attendance/__tests__/past-correction.pg.test.ts`.
- [ ] T051 [P] [US4] Test eligibility, preview, confirmation, uncertain response and private reason display in `src/components/attendance/__tests__/PastCorrection.test.tsx`.

### Delivery

- [ ] T052 [US4] Define the three strict correction variants in `src/lib/validation/schemas/attendance.ts`. Implement eligibility, preview digest, union chronology, period recheck and affected revisions in `src/lib/attendance/past-correction.ts`.
- [ ] T053 [US4] Share ordered append and conditional closure across `src/lib/attendance/{clock,manager-correction,windows,history}.ts`. Keep today strict. Use one manual consumption for a single action and none for a complete adjustment. Require the shared period barrier before user locks on all protected paths.
- [ ] T054 [US4] Commit correction evidence, before/after facts, audit and receipt in `src/lib/attendance/past-correction.ts`. Expose `src/app/api/attendance/{past-corrections,past-corrections/preview}/route.ts` with scoped history, actor admission and replay.
- [ ] T055 [US4] Build `src/app/c/[slug]/attendance/past-corrections/page.tsx` and `src/components/attendance/PastCorrection.tsx` with `messages/{ar,en}/staff.json`. Provide policy bounds, recovery and protected-period guidance.

**Checkpoint** — Quickstart §§6–7. Originals unchanged, one audit and current revision, hidden conflicts remain private.

## Phase 7 — Cross-cutting verification and release

Run every story together. Reuse foundational tests without weakening them.

### Delivery

- [ ] T056 Complete handler dispositions, branch/child inventories and enforcement markers in `src/lib/branches/scope-coverage.ts` and scoped navigation in `src/lib/navigation/module-sidebar.ts` and `src/app/c/[slug]/layout.tsx` with `messages/{ar,en}/nav.json`. Run `src/__tests__/attendance-controls-inventory.test.ts`. No exemption growth.
- [ ] T057 Run all two-tenant route, permission, audience, retry, race and deletion cases in `src/lib/attendance/__tests__/`, `src/app/api/__tests__/` and `src/lib/billing/__tests__/delete-tenant-attendance-controls.pglite.test.ts`. Use only local throwaway Postgres for genuine races PGlite cannot reproduce. Record anonymised counts in `specs/012-salon-location-shifts-lateness/quickstart.md`.
- [ ] T058 Verify every touched `src/app/c/[slug]/` screen and `src/components/attendance/` component using quickstart SC-001–010, both languages, 390/820/1024/1440 px, ≥44 px touch below 1024, table columns, no page overflow, translations and ui-sdk parity. Record measurements and failures in `specs/012-salon-location-shifts-lateness/quickstart.md`.
- [ ] T059 Compare `src/lib/db/schema.ts`, `drizzle/<PM-number>_salon_attendance_controls.sql`, `drizzle/meta/_journal.json` and matching snapshot. Verify one contiguous migration, no transaction wrapper and exact CHECK/enum parity. Run `npm run db:generate` and require no changes.
- [ ] T060 Run `npx tsc --noEmit --incremental false -p .`, `npx eslint .` (0 errors), `npm run validate:migrations` and `npx jest --ci` from `package.json` project root. Document any load-only isolated rerun. Follow `docs/pospay/PIPELINE.md` heavy cross-family review and PM merge gates.

**Checkpoint** — Retain acceptance evidence, review disposition and read-only ops handoff. No production action or implementer commit.

## Dependencies and execution order

Setup precedes foundation. US1 is the scanner increment. US2 can be tested with no attendance. US3 requires US2 and 011 fixtures. US4 uses US3, current windows and the shared period guard. Close all stories before release. Each story checkpoint is an independent fixture-based acceptance test. T009 is a release ratchet, run it after registering each new handler and again in T056.

## Parallel examples and implementation strategy

T004 and T005 exercise separate suites using isolated databases. Within each story run the marked tests together only after dependencies are ready. Serialise shared schema, route and message edits. Validate the first P1 path before expanding scope. Do not release partial controls.

## Task summary

| Phase | IDs | Count |
|---|---|---:|
| Setup | T001–T003 | 3 |
| Foundational prerequisites | T004–T024 | 21 |
| US1 | T025–T032 | 8 |
| US2 | T033–T040 | 8 |
| US3 | T041–T047 | 7 |
| US4 | T048–T055 | 8 |
| Cross-cutting verification and release | T056–T060 | 5 |
| **Total** | T001–T060 | **60** |

## Cross-artifact verification · 2026-12-14

| Requirements | Contract and implementation evidence | Acceptance |
|---|---|---|
| FR-001–006 | [Settings](contracts/settings.md), T004–T010, T016–T021, T026–T027, T048 | SC-008–009 |
| FR-007–014 | [Clock](contracts/clock.md), T025–T032 | SC-001–003 |
| FR-015–021 | [Roster](contracts/roster.md), T033–T040 | SC-004 |
| FR-022–028 | [Results](contracts/results.md), T041–T047 | SC-005–006 |
| FR-029–036 | [Past correction](contracts/past-correction.md), T011–T012, T022–T023, T048–T055 | SC-007–008 |
| FR-037–040 | [Model](data-model.md), T004–T009, T014–T019, T024, T056–T059 | SC-007–009 |
| FR-041–042 | T013, T028, T032, T036, T040, T043, T047, T051, T055–T058 | SC-010 |

The design review reconciled the 011 QR contract change, manual date boundary, lock order, adjustment identity and pre-upgrade replay. No FR or story lacks a test path. Apply [Constitution Check](plan.md#constitution-check) I–VII through T001–T024 and T056–T060. The implementation gate remains open until T001 confirms the actual 011 code and T059–T060 pass.
