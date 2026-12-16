# Tasks: Salon 4.9 — Leave and Overtime

**Input** [spec](spec.md), [plan](plan.md), [research](research.md), [model](data-model.md), [quickstart](quickstart.md) and [contracts](contracts/). Constitution 1.1.1. This is an implementation backlog, not completed work.

**Order** — During foundation deliver T018 and T021 helpers after T017 and before wiring grant and allowance writes in T016 and T020. Start the shared reader in T045 after T015 and complete that part before T016–T017. Follow story order thereafter. In each phase capture failing tests before corresponding implementation. Run them again after each change. No mocked persistence, weakening, skipping or deletion. [P] denotes independent files within a ready test batch only. Expand path braces into the indicated sibling files. Keep one station migration. Every station `*.pg.test.ts` follows [the concurrency protocol](quickstart.md#concurrency-protocol) without exception.

## Phase 1 — Setup

Confirm the implementation baseline and isolate fixtures.

### Delivery

- [ ] T001 Map the merged 4.7/4.8 baseline in `src/lib/db/schema.ts` and `src/lib/attendance/{access,enablement,history,limits,past-grants,roster,results,windows,period-protection}.ts` to the [contracts](contracts/). Use `writeRoster`, `readAttendanceFacts` and `projectResults`. Retain the actual caller and transaction.
- [ ] T002 Verify `package.json`, `node_modules/next/dist/docs/`, `.agents/skills/ui-sdk/SKILL.md` and `node_modules/@ui-sdk/react/docs/{llms.txt,core.md,rendering.md}` for touched routes and components. Keep the PM-reserved `drizzle/0177_salon_leave_overtime.sql`. Coordinate the 0175/0176 metadata dependency before final generation and replay.
- [ ] T003 Build tenant A/B, all-business-type, role/person grant, branch, controlled time and rollback fixtures from quickstart §§1–2 in `src/lib/leave/test-support/leave-overtime.ts` using `src/lib/db/test-support/replay-migrations.ts`.

**Checkpoint** — Reproduce existing behaviour without real employee data or shared databases.

## Phase 2 — Foundational prerequisites

Block all stories until the data, identity and lock boundaries are proved.

### Tests first

- [ ] T004 [P] Write failing replay, upgraded history, table, FK, CHECK, null variant, enum, index and grant tests in `src/lib/db/__tests__/leave-overtime-migration.pglite.test.ts` covering every field constraint in the model.
- [ ] T005 [P] Prove two-tenant reads/writes, missing context, composite foreign IDs, forced policies and unchanged existing and global table/column grants in `src/lib/db/__tests__/leave-overtime-rls.pglite.test.ts`.
- [ ] T006 [P] Cover current owner, base/custom overrides, module closure, revocation, reset and non-owner grant refusal in `src/lib/auth/__tests__/leave-overtime-permission.pglite.test.ts` for `approveLeaveOvertime`. Test role-only, person-only, explicit denial over a personal grant, disabled personal grant with a valid role, stale version and independence from `correctPastAttendance`.
- [ ] T007 [P] Write identity, active profile, membership, document-only user, all business types, mixed tenants, disabled `isAttendanceEnabledFor` at both levels, branch grants, inactive parents, hidden totals and replay failures in `src/lib/leave/__tests__/access-leave-overtime.pglite.test.ts`.
- [ ] T008 [P] Prove both deletion entry points with normal triggers for feature cleanup, legacy replica sweep, rollback, retained history and surviving tenant in `src/lib/billing/__tests__/delete-tenant-leave-overtime.pglite.test.ts` and `src/app/api/account/companies/__tests__/delete-leave-overtime.pglite.test.ts`.
- [ ] T009 [P] Write handler, branch table, tenant inventory and sidebar visibility regressions in `src/__tests__/leave-overtime-inventory.test.ts` and `src/lib/navigation/__tests__/leave-overtime-sidebar.test.ts`.
- [ ] T010 [P] Test HR-entered openings for every paid and unpaid type, unset versus zero, refusal beyond remaining balance, immutable openings, year splits, sum, stale adjustments, carryover and company-level isolation in `src/lib/leave/__tests__/allowances.pglite.test.ts`.
- [ ] T011 [P] Test verified event-only publication, inbox privileges, unrelated account, rollback and dismissal in `src/lib/leave/__tests__/notices.pglite.test.ts` before adding the migration trigger.
- [ ] T012 [P] Test `lockAttendancePeriods` and `periodsProtected` integration for all dated writes, `PERIOD_PROTECTED`, missing settings, days off, overnight endpoints across months, post-wait rechecks and shared actor/subject locks in `src/lib/leave/__tests__/period-protection.pglite.test.ts`.

### Delivery

- [ ] T013 Declare every model column, CHECK, enum, composite reference, partial unique key and index in `src/lib/db/schema.ts`. Include conditional null checks, `leaveApprovalGrants`, company-wide `(tenant_id,user_id,type_id,calendar_year)` uniqueness, active employee/date uniqueness and `attendance_occurrences_subject` references. Use the field matrix in `specs/013-salon-leave-overtime/data-model.md`.
- [ ] T014 Create ONE `drizzle/0177_salon_leave_overtime.sql` with forced tenant policies, minimum `app_user` grants on new tables only, the restricted notice publication trigger, execution revocations and transactional DDL. Update `drizzle/meta/_journal.json` with increasing when and `drizzle/meta/0177_snapshot.json`. Never grant UPDATE or any other privilege on existing or global tables. Replay from empty and upgrade from integrated 0176. Require `npm run db:generate` to report no changes.
- [ ] T015 Register `approveLeaveOvertime` with built-in owner access only by default, HR group, label and `PERMISSION_MODULE` HR mapping in `src/lib/auth/{roles,require-fresh-permission}.ts`. No implicit HR or branch-manager grant. Start the T045 shared reader here.
- [ ] T016 Enforce actual owner control for role, bulk edit, reset, custom-role creation and base/override changes in `src/app/api/{role-permissions,role-permissions/reset,custom-roles,custom-roles/[id]}/route.ts` following `mayChangePastRole`. Preserve invalidation and session refresh. Implement owner-only GET/PUT `src/app/api/leave/approval-grants/route.ts` and `src/lib/leave/approval-grants.ts` with version, audit, receipt and effective access via T045. Show role and person controls in `src/app/c/[slug]/settings/role-permissions/page.tsx` with typed `messages/{ar,en}/settings.json`.
- [ ] T017 Implement fresh tenant/actor, profile, active tenant-qualified branch/activity join, `isAttendanceEnabledFor` for company and verified activity across all business types, employee and branch scope, self-action rules and replay checks in `src/lib/leave/access.ts`. Reuse `src/lib/branches/{scope,staff}.ts` and `src/lib/auth/require-fresh-permission.ts`.
- [ ] T018 Add strict shared validators, `MAX_ATTENDANCE_PAGE_SIZE` pages, `exceedsRosterDays` bounds on `factsQuery` and no-store error shapes in `src/lib/validation/schemas/leave.ts` and `src/lib/leave/http.ts`. Bind authenticated receipts through `src/lib/idempotency/server.ts` and audits through `src/lib/utils/activity-log.ts`.
- [ ] T019 Verify event, tenant and account checks and direct execution revocations on the publication trigger in `drizzle/0177_salon_leave_overtime.sql`. Verify the platform grants and 4.13 reminder trigger remain intact.
- [ ] T020 Implement company HR and employee access projections, immutable company type/opening lookup, signed movement aggregation, ordered advisory allowance locks, refusal of borrowing and credit/debit invariants in `src/lib/leave/{types,allowances}.ts`.
- [ ] T021 Enforce [atomic transition order](data-model.md#atomic-transition-order) in `src/lib/leave/access.ts`. Take `lockAttendancePeriods` in its own statement before ascending users, tenant settings row, advisory `attendance-window` then branch settings per ordered branch, attendance records, personal grants, types, requests, dates, allowances by employee/type/year and overtime decision keys. Use advisory xact locks or rows `app_user` can already update. After waits recheck scope, day and `periodsProtected` across the full range union. Return 409 `PERIOD_PROTECTED`.
- [ ] T022 Implement ordered target-only cleanup from the model in `src/lib/leave/cleanup.ts`, `src/lib/billing/delete-tenant.ts` and `src/app/api/account/companies/route.ts`. Delete personal grants and all dependent 4.9 rows before `attendanceTables` and `deleteAttendance` with normal triggers. Preserve pre-0177 fixtures, billing, staff files, unrelated notices and legacy sweep behaviour.

**Checkpoint** — FR-001–014 and FR-038–044 foundations are available for seeded story tests. No payroll write or unscoped account access.

## Phase 3 — User Story 1 — Check leave and submit (P1)

FR-007–008, FR-012–020. Use seeded types and annual openings without a decision maker.

### Tests first

- [ ] T023 [P] [US1] Test all-day inclusive expansion, days off, leap year, overnight, cross-year splits, different zones, seven-date cut-off and DST in `src/lib/leave/__tests__/calendar.test.ts`.
- [ ] T024 [P] [US1] Test personal scope, foreign references, pending overlap, withdrawal replay, no debit, approval-independent history and payroll protection in `src/app/api/__tests__/leave-personal.pglite.test.ts`.
- [ ] T025 [P] [US1] Test type choices, all dates, projected quantity, unset, zero and insufficient balances, private reason, withdrawal and lost-response recovery in `src/components/leave/__tests__/MyLeave.test.tsx`.

### Delivery

- [ ] T026 [US1] Implement resolver-based calendar arithmetic for today, future and at most seven previous branch dates, binding revision and explicit date rows in `src/lib/leave/calendar.ts`. Define strict personal/preview inputs in `src/lib/validation/schemas/leave.ts`.
- [ ] T027 [US1] Implement scoped preview, subject locks, separate branch ranges, per-year sufficiency at submission for every type, pending claims, withdrawal, transactional events, audit and receipts in `src/lib/leave/requests.ts`.
- [ ] T028 [US1] Serve `src/app/api/my/leave/route.ts`, `src/app/api/my/leave/preview/route.ts`, `src/app/api/my/leave/[id]/withdraw/route.ts` and `src/app/api/my/leave/balances/route.ts` with scoped lists and replays.
- [ ] T029 [US1] Extract `touchTarget` from `button` in `src/components/attendance/presentation.ts` and reuse both throughout all touched screens including T016. Use typed `ar`/`en` i18n keys for all controls, outcomes, limits and errors. Build `src/app/c/[slug]/leave/page.tsx` and `src/components/leave/MyLeave.tsx` including preview, pending history, availability and recovery in `messages/{ar,en}/staff.json`.

**Checkpoint** — Quickstart §4. A four-calendar-day request against five available projects one, preserves five until approval and can be withdrawn once.

## Phase 4 — User Story 2 — Decide leave (P1)

FR-017–025, FR-031–033. Exercise two branches against one balance and a shared account.

### Tests first

- [ ] T030 [P] [US2] Test approval, rejection, cancellation, self-action, hidden dates, overdraw rollback, cross-year credits, audit failure and stale key handling in `src/app/api/__tests__/leave-decisions.pglite.test.ts`.
- [ ] T031 [P] [US2] Test coverage preventing roster changes, changed pending bindings, days off and reassessment after cancellation in `src/lib/leave/__tests__/roster-coverage.pglite.test.ts`.
- [ ] T032 [P] [US2] In `src/lib/leave/__tests__/leave-decisions.pg.test.ts` cover double approval, approval vs balance edit and two overlapping requests per [quickstart §5](quickstart.md#concurrency-protocol). Also fix the order for two branches spending one balance, withdrawal, cancellation/retry and payroll processing. Assert exact responses and side effects.
- [ ] T033 [P] [US2] Test generic recipient locale, notice destination and client type reservation in `src/app/api/__tests__/leave-notifications.pglite.test.ts` and queue permissions in `src/components/leave/__tests__/LeaveDecisions.test.tsx`.

### Delivery

- [ ] T034 [US2] Implement authoritative request state transitions, all-year atomic movement, protection, scoped history and single audit in `src/lib/leave/decisions.ts`. Add decision schemas in `src/lib/validation/schemas/leave.ts`.
- [ ] T035 [US2] Integrate approved date protection and pending binding conflicts, including moves across branches, into `src/lib/attendance/roster.ts` and `src/lib/leave/calendar.ts` under the same subject lock.
- [ ] T036 [US2] Create qualifying notice claims in `src/lib/leave/notices.ts`. Render translated generic copy and reserve station type in `src/app/api/account/notifications/route.ts`. Recheck destination scope in `src/app/c/[slug]/leave/page.tsx`.
- [ ] T037 [US2] Expose filtered queue, detail, decision and replay in `src/app/api/leave/{requests,requests/[id],requests/[id]/decision}/route.ts`.
- [ ] T038 [US2] Render `src/app/c/[slug]/leave/requests/page.tsx` and `src/components/leave/LeaveDecisions.tsx` with translated outcomes, cancellation warnings and reasons in `messages/{ar,en}/staff.json`.

**Checkpoint** — Quickstart §5. One transition, original-year reversal, one notice per eligible decision and no other-branch details.

## Phase 5 — User Story 3 — Maintain balances (P1)

FR-009–014. Exercise HR setup from an empty catalogue and after branch transfer.

### Tests first

- [ ] T039 [P] [US3] Test company HR versus approver rights, type creation, self-denial, zero, missing, insufficient days for unpaid types, balance history privacy and stale adjustment receipts in `src/app/api/__tests__/leave-allowances.pglite.test.ts`.
- [ ] T040 [P] [US3] Test HR creation, adjustment, employee reconciliation and filtered movement display in `src/components/leave/__tests__/LeaveAllowances.test.tsx`.

### Delivery

- [ ] T041 [US3] Implement company type and annual opening creation, reasoned adjustment, revision and authorised history with audit in `src/lib/leave/{types,allowances}.ts`. Add strict schemas in `src/lib/validation/schemas/leave.ts`.
- [ ] T042 [US3] Serve company administration in `src/app/api/leave/{types,allowances,allowances/[id]/adjustments}/route.ts` and verify personal and approver projections use the same balances.
- [ ] T043 [US3] Build `src/app/c/[slug]/leave/allowances/page.tsx`, `src/components/leave/LeaveAllowances.tsx` and personal explanations in `src/components/leave/MyLeave.tsx` with `messages/{ar,en}/staff.json`.

**Checkpoint** — Quickstart §3. Quantities reconcile after approval and reversal. Branch access never creates a new annual opening.

## Phase 6 — User Story 4 — Approve extra time (P1)

FR-026–033. Exercise corrected 012 input independent of payroll setup.

### Tests first

- [ ] T044 [P] [US4] Test exact difference, `gapsUs` excluded once, fractional minutes, zero, grace, `without_shift` review only, unmatched and provisional shifts in `src/lib/leave/__tests__/overtime.test.ts`.
- [ ] T045 [Foundation + US4] **Fold in 4.8 T018a here.** After T006 and T015, extend `requireFreshPermission` in `src/lib/auth/require-fresh-permission.ts` as one shared permission reader used by attendance (`correctPastAttendance`) and leave/overtime (`approveLeaveOvertime`). Preserve one fresh snapshot, independent personal grant sources, effective deny over grant, module, scope and stored-resource replay checks through `src/lib/attendance/{access,past-grants}.ts` and `src/lib/leave/access.ts`. Prove parity and separation in T006 before T016–T017. In US4 retain decision tests in `src/app/api/__tests__/leave-overtime.pglite.test.ts` for mandatory reduction reason, zero and increases, stale evidence, pending and approved leave, rejected and superseded results.
- [ ] T046 [P] [US4] Prove overtime approval vs payroll lock (`lockPayrollPeriods`), correction, rollback, leave cancellation and duplicate decisions in `src/lib/leave/__tests__/overtime.pg.test.ts` using [quickstart §5](quickstart.md#concurrency-protocol). Include 50 correction/approval races.
- [ ] T047 [P] [US4] Test full, reduced and rejected UI, visible comparison and stale refresh in `src/components/leave/__tests__/Overtime.test.tsx`.

### Delivery

- [ ] T048 [US4] Use `readAttendanceFacts` from `src/lib/attendance/results.ts` in `src/lib/leave/overtime.ts`. Require `complete` with `occurrenceId`. Calculate `floor(max(0, workedUs − scheduledUs) / 60000000)` with exact integers. Combine `revision` with leave history including released claims and terminal events. Supersede stale decisions and prevent cancellation from reviving an approval.
- [ ] T049 [US4] Implement strict full/partial/reject union in `src/lib/validation/schemas/leave.ts`. Use T021, re-evaluate the revision and persist one full, reasoned positive partial or reasoned rejection decision, audit and receipt in `src/lib/leave/overtime.ts`.
- [ ] T050 [US4] Expose `src/app/api/leave/overtime/route.ts`, `src/app/api/leave/overtime/[occurrenceId]/decision/route.ts` and `src/app/api/my/leave/overtime/route.ts` with distinct audiences.
- [ ] T051 [US4] Build `src/app/c/[slug]/leave/overtime/page.tsx` and `src/components/leave/Overtime.tsx` showing scheduled, worked, gap, proposed and approved minutes separately in `messages/{ar,en}/staff.json`.

**Checkpoint** — Quickstart §6. Of 20 proposed only the approved 12 contribute after a reduction. Changed evidence requires fresh approval.

## Phase 7 — User Story 5 — Reconcile period facts (P2)

FR-034–039. Compare authorised period and 4.12 reads without salaries.

### Tests first

- [ ] T052 [P] [US5] Test same snapshot, overnight month boundary, no-shift leave, uncovered absence, unresolved evidence, revisions, tombstones and replacement in `src/lib/leave/__tests__/period-facts.pglite.test.ts`.
- [ ] T053 [P] [US5] Test independent authority, narrowing, stable pagination, privacy and no payroll side effects in `src/app/api/__tests__/leave-period.pglite.test.ts`.
- [ ] T054 [P] [US5] Test tenant aggregate zone, local row dates and null-versus-zero rendering in `src/components/leave/__tests__/PeriodFacts.test.tsx`.

### Delivery

- [ ] T055 [US5] Implement the transaction-bound 4.12 reader using `readAttendanceFacts` with verified caller scope and one `asOf`, dated join, conflict precedence, snapshot-bound cursor, exact contributions and replacement semantics in `src/lib/leave/period-facts.ts`.
- [ ] T056 [US5] Add range and cursor validation in `src/lib/validation/schemas/leave.ts` and scoped review in `src/app/api/leave/period/route.ts`. Exclude private and monetary fields.
- [ ] T057 [US5] Render `src/app/c/[slug]/leave/period/page.tsx` and `src/components/leave/PeriodFacts.tsx` with dated reconciliation, provisional states and translated labels in `messages/{ar,en}/staff.json`.

**Checkpoint** — Quickstart §7. Repeated totals agree, only clear missed work is a possible absence and no money changes.

## Phase 8 — Cross-cutting verification and release

Run every story together. Reuse foundational tests without weakening them.

### Delivery

- [ ] T058 Complete handler dispositions, branch/child inventories and enforcement markers in `src/lib/branches/scope-coverage.ts` and scoped navigation in `src/lib/navigation/module-sidebar.ts` and `src/app/c/[slug]/layout.tsx` with `messages/{ar,en}/nav.json`. Run `src/__tests__/leave-overtime-inventory.test.ts`. No exemption growth.
- [ ] T059 Run two-tenant route, audience, grant, retry, race and deletion cases. Exercise **every application write and lock path under `SET ROLE app_user`**, including absent rows, failed writes and trigger publication. For every `*.pg.test.ts` use local disposable Postgres, real production code, unique tenant/user/branch per case, observed `pg_stat_activity` and `pg_blocking_pids` interleaves, no sleeps or accept-either-outcome. Remove the tested guard to prove failure, restore it and require 10/10 cold runs per case. Record evidence in [quickstart](quickstart.md#concurrency-protocol).
- [ ] T060 Verify every touched `src/app/c/[slug]/` screen and `src/components/leave/` component using quickstart SC-001–010, Arabic RTL and English LTR at 390, 820, 1024 and 1440 px, ≥44 × 44 px touch at every width, table columns, no page overflow, typed `ar`/`en` i18n keys and ui-sdk parity. Record measurements and failures in `specs/013-salon-leave-overtime/quickstart.md`.
- [ ] T061 Compare `src/lib/db/schema.ts`, `drizzle/0177_salon_leave_overtime.sql`, `drizzle/meta/_journal.json` and `drizzle/meta/0177_snapshot.json`. Verify 0175 and 0176 precede the one contiguous migration, no transaction wrapper and exact CHECK/enum parity. Run `npm run db:generate` and require no changes. Fail on any drift or extra migration.
- [ ] T062 Run `npx tsc --noEmit --incremental false -p .`, `npx eslint .` (0 errors), `npm run validate:migrations` and `npx jest --ci` from `package.json` project root. Document any load-only isolated rerun. Follow `docs/pospay/PIPELINE.md` heavy cross-family review and PM merge gates.

**Checkpoint** — Retain acceptance evidence, review disposition and read-only ops handoff. No production action or implementer commit.

## Dependencies and execution order

Setup precedes foundation. US1 uses seeded company types and balances. US2 depends on US1. US3 uses the same foundational balance functions and can be tested with seeded movements. US4 needs 012 and leave coverage. US5 reconciles US2–US4. Close all stories before release. Each story checkpoint is an independent fixture-based acceptance test.

## Parallel examples and implementation strategy

T004 and T005 exercise separate suites using isolated databases. Within each story run the marked tests together only after dependencies are ready. Serialise shared schema, route and message edits. Validate the first P1 path before expanding scope. Do not release partial controls.

## Task summary

| Phase | IDs | Count |
|---|---|---:|
| Setup | T001–T003 | 3 |
| Foundational prerequisites | T004–T022 | 19 |
| US1 | T023–T029 | 7 |
| US2 | T030–T038 | 9 |
| US3 | T039–T043 | 5 |
| US4 | T044–T051 | 8 |
| US5 | T052–T057 | 6 |
| Cross-cutting verification and release | T058–T062 | 5 |
| **Total** | T001–T062 | **62** |

## Cross-artifact verification · 2026-12-16

| Requirements | Contract and implementation evidence | Acceptance |
|---|---|---|
| FR-001–008 | [Access](contracts/leave.md#access), T004–T009, T015–T018, T023–T024 | SC-003, SC-009 |
| FR-009–014 | [Allowances](contracts/allowances.md), T010, T020, T039–T043 | SC-002–004 |
| FR-015–020 | [Requests](contracts/leave.md), T023–T029, T037 | SC-001, SC-003 |
| FR-021–025 | [Decisions](contracts/leave.md), [notices](contracts/notices.md), T011, T014, T019, T030–T038 | SC-004–005 |
| FR-026–033 | [Overtime](contracts/overtime.md), T031–T035, T044–T051 | SC-006–007 |
| FR-034–039 | [Period facts](contracts/period-facts.md), T012, T021, T032, T052–T057 | SC-008 |
| FR-040–044 | [Model](data-model.md), T004–T022, T027, T034, T041, T049, T058–T061 | SC-004–005, SC-009 |
| FR-047 | [Shared reader](contracts/leave.md#access), T006–T007, T015–T017, T045 | SC-009 |
| FR-048 | [Storage](data-model.md), T004–T005, T013–T014, T021, T059, T061 | SC-009 |
| FR-045–046 | T025, T029, T033, T038, T040, T043, T047, T051, T054, T057–T060 | SC-010 |

The design review reconciled days without shifts, cross-year reversal, the fixed leave window versus the attendance setting, terminal event revisions and both notification cleanup paths. No FR or story lacks a test path. Apply [Constitution Check](plan.md#constitution-check) I–VII through T001–T022 and T058–T062. T045 is counted once under US4 and supplies the shared reader during foundation. Release verification remains pending.
