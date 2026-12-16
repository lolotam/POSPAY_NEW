# Tasks: Salon 4.9 — Leave and Overtime

**Input** [spec](spec.md), [plan](plan.md), [research](research.md), [model](data-model.md), [quickstart](quickstart.md) and [contracts](contracts/). Constitution 1.1.1. This is an implementation backlog, not completed work.

**Order** — Apply the [2026-12-16 owner decisions](spec.md#decisions) (Q1–Q6). Capture expected test failures before delivery and restore green in the same phase. Never defer a failing assertion. Foundation order is T013–T015, T015a and T015b, T017–T019, T021, then T016, T020 and T022. Register each new handler and its enforcement marker alongside the route and extend T009 in that phase. Run inventory at every checkpoint. No mocked persistence, weakening, skipping or deletion. [P] denotes independent files within a ready test batch only. Expand braces into sibling files. Every station `*.pg.test.ts` follows [the concurrency protocol](quickstart.md#concurrency-protocol).

## Phase 1 — Setup

Confirm the implementation baseline and isolate fixtures.

### Delivery

- [x] T001 Map the merged 4.7/4.8 baseline in `src/lib/db/schema.ts` and `src/lib/attendance/{access,enablement,history,limits,past-grants,roster,results,windows,period-protection}.ts` to the [contracts](contracts/). Use `writeRoster`, `readAttendanceFacts` and `projectResults`. Distinguish live readers from T055a history. Retain the actual caller and transaction.
- [x] T002 Verify `package.json`, `node_modules/next/dist/docs/`, `.agents/skills/ui-sdk/SKILL.md` and `node_modules/@ui-sdk/react/docs/{llms.txt,core.md,rendering.md}` for touched routes and components. Use provisional `drizzle/0175_salon_leave_overtime.sql` after 0174 on `main`. Recheck numbering on merge-time rebase in T061.
- [x] T003 Build tenant A/B, all-business-type, role/person grant, branch, controlled time and rollback fixtures from quickstart §§1–2 in `src/lib/leave/test-support/leave-overtime.ts` with a required local disposable `SALON49_PG_URL` for pg suites (fail gate if missing, never skip) using `src/lib/db/test-support/replay-migrations.ts`.

**Baseline map (T001)**

| Contract boundary | Existing implementation and caller |
|---|---|
| Identity, branches and grants | `attendance/access.ts` resolves active local users, linked membership and profiles. `history.ts` intersects the active parent and branch with fresh scope and `enablement.ts`. `past-grants.ts` distinguishes missing permission from denial. Approval has its own personal source. |
| Dated changes | Follow `writeRoster` in `roster.ts`. Call `lockAttendancePeriods` in `period-protection.ts` before ordered users, then check the complete range union with `employeePeriodsProtected`. Do not call the settings or window locks in `windows.ts`. Reuse `limits.ts` for the 366-day cap and 50-row pages. |
| Evidence | Keep the caller's session, scope and transaction in `results.ts` → `readAttendanceFacts` → `projectResults`. The live reader requires an eligible subject. Only T055a will add the history-preserving reader for transfers and inactive staff. Dates and decisions reference the immutable subject key of `attendanceOccurrences` in `schema.ts`. |

**Checkpoint** — Reproduce existing behaviour without real employee data or shared databases.

## Phase 2 — Foundational prerequisites

Block all stories until the data, identity and lock boundaries are proved.

### Tests first

- [x] T004 [P] Write failing replay, upgraded history, table, FK, CHECK, null variant, enum, index and grant tests in `src/lib/db/__tests__/leave-overtime-migration.pglite.test.ts` covering every field constraint in the model. Include 366/367 dates, whitespace, plain case-sensitive name uniqueness, retirement, decision chains, predecessor constraints and digest format.
- [x] T005 [P] Prove two-tenant reads/writes, missing context, composite foreign IDs, forced policies and unchanged existing and global table/column grants in `src/lib/db/__tests__/leave-overtime-rls.pglite.test.ts`.
- [x] T006 [P] Cover current owner, base/custom overrides, module closure, revocation, reset and non-owner grant refusal in `src/lib/auth/__tests__/leave-overtime-permission.pglite.test.ts` for `approveLeaveOvertime`. Test role-only, person-only, explicit denial over a personal grant, disabled personal grant with a valid role, stale version and independence from `correctPastAttendance`. Cover `manageLeaveBalances` role/custom-role grants, owner control, module and denials separately.
- [x] T007 [P] Write identity, active profile, membership, document-only user, all business types, mixed tenants, disabled `isAttendanceEnabledFor` at both levels, branch grants, inactive parents, hidden totals and replay failures in `src/lib/leave/__tests__/access-leave-overtime.pglite.test.ts`. Test both company HR paths, scoped HR denial and approval-only denial. Test the live decision-branch resolver with a transfer, concurrent assignments, empty scope and inactive destination.
- [x] T008 [P] Prove both deletion entry points with normal triggers for feature cleanup, legacy replica sweep, rollback, retained history and surviving tenant in `src/lib/billing/__tests__/delete-tenant-leave-overtime.pglite.test.ts` and `src/app/api/account/companies/__tests__/delete-leave-overtime.pglite.test.ts`.
- [x] T009 [P] Test only foundation tables, tenant inventory and grant handlers in `src/__tests__/leave-overtime-inventory.test.ts`. Register tables in T013 and grants in T016 using `src/lib/branches/scope-coverage.ts`. Add story handlers with their own tests before delivery, never assert future routes here.
- [x] T010 [P] Test seeded paid and unpaid openings, unset versus zero, remaining balance, year slices, signed aggregation, borrowing refusal and company isolation in `src/lib/leave/__tests__/allowances.pglite.test.ts` against T020. Creation and edit cases belong to T039.
- [x] T011 [P] Test verified event-only publication, inbox privileges, unrelated account, rollback and dismissal in `src/lib/leave/__tests__/notices.pglite.test.ts` before adding the migration trigger.
- [x] T012 [P] Unit-test the shared transaction helpers against real rows in `src/lib/leave/__tests__/period-protection.pglite.test.ts` for barrier order, protected employee months and excluded colleagues, pending-release exception, missing settings, days off, overnight endpoints, ordered users and range union. Defer route assertions to T024, T030 and T045 in their own phases.
- [x] T012a [P] Assert `min-h-[44px]` and `min-w-[44px]` tokens on `touchTarget`, `button` and `primary` in `src/components/attendance/__tests__/presentation.test.ts`.

### Delivery

- [x] T013 Declare every model column, CHECK, enum, composite reference, partial unique key and index in `src/lib/db/schema.ts`. Include conditional null checks, `leaveApprovalGrants`, company-wide `(tenant_id,user_id,type_id,calendar_year)` uniqueness, active employee/date uniqueness and `attendance_occurrences_subject` references. Use the field matrix in `specs/013-salon-leave-overtime/data-model.md`. Register branch/child and tenant inventories. Include type retirement, trimmed unique names, date cap and immutable decision replacement chains. Include the tenant/user pending queue index.
- [x] T014 Create ONE `drizzle/0175_salon_leave_overtime.sql` with forced tenant policies, minimum `app_user` grants on new tables only, the restricted notice publication trigger, execution revocations and transactional DDL. Update `drizzle/meta/_journal.json` with `idx: 175`, increasing `when` and `drizzle/meta/0175_snapshot.json` whose `prevId` equals the `id` in `drizzle/meta/0174_snapshot.json` on `main`. Never grant UPDATE or any other privilege on existing or global tables. Replay from empty and upgrade from 0174 (or the immediate predecessor after renumbering). Require `npm run db:generate` to report no changes.
- [x] T015 Register `approveLeaveOvertime` with built-in owner access only by default, HR group, label and `PERMISSION_MODULE` HR mapping in `src/lib/auth/{roles,require-fresh-permission}.ts`. No implicit HR or branch-manager grant. Register `manageLeaveBalances` separately per [company HR](contracts/allowances.md).
- [x] T015a Select the personal-grant source by permission in `src/lib/auth/require-fresh-permission.ts:386–404,530–536`. Reuse one fresh snapshot and denial logic with `attendance_past_grants` for `correctPastAttendance` and `leave_approval_grants` for `approveLeaveOvertime`. Prove T006 parity and separation before T016–T017. 4.8 T018a concerns resource access, reused in T017.
- [x] T015b Verify and reuse the existing `main` exports `touchTarget` and `button` from `src/components/attendance/presentation.ts` before T016. Require T012a. Apply the shared classes throughout touched screens.
- [x] T016 Enforce actual owner control for role, bulk edit, reset, custom-role creation and base/override changes in `src/app/api/{role-permissions,role-permissions/reset,custom-roles,custom-roles/[id]}/route.ts` following `mayChangePastRole`. Preserve invalidation and session refresh. Implement owner-only GET/PUT `src/app/api/leave/approval-grants/route.ts` and `src/lib/leave/approval-grants.ts` with version, audit, receipt and effective access via T015a. Show role and person controls in `src/app/c/[slug]/settings/role-permissions/page.tsx` with typed `messages/{ar,en}/settings.json`. Cover both owner-controlled role keys, with person controls only for approval. Register grant handlers.
- [x] T017 Implement fresh tenant/actor, profile, active tenant-qualified branch/activity join, `isAttendanceEnabledFor` for company and verified activity across all business types, employee and branch scope, self-action rules and replay checks in `src/lib/leave/access.ts`. Reuse `src/lib/branches/{scope,staff}.ts` and `src/lib/auth/require-fresh-permission.ts`. Resolve [company HR](contracts/allowances.md) independently of branch approval. Resolve [pending decision scope](contracts/leave.md#pending-requests-after-transfer) separately from original coverage, including revalidation after waits and on replay.
- [x] T018 Add strict shared validators, `MAX_ATTENDANCE_PAGE_SIZE` pages, `exceedsRosterDays` bounds on `factsQuery`, preview and submission (366 inclusive days) and no-store error shapes in `src/lib/validation/schemas/leave.ts` and `src/lib/leave/http.ts`. Bind authenticated receipts through `src/lib/idempotency/server.ts` and audits through `src/lib/utils/activity-log.ts`.
- [x] T019 Verify event, tenant and account checks and direct execution revocations on the publication trigger in `drizzle/0175_salon_leave_overtime.sql`. Verify the platform grants and 4.13 reminder trigger remain intact.
- [x] T020 Implement company HR and employee access projections, active and retired type lookup and immutable opening lookup, signed movement aggregation, ordered advisory allowance locks, refusal of borrowing and credit/debit invariants in `src/lib/leave/{types,allowances}.ts`.
- [x] T021 Enforce [atomic transition order](data-model.md#atomic-transition-order) in `src/lib/leave/access.ts`. Take `lockAttendancePeriods` separately before ordered users. Read attendance under the subject `users` lock, then take ordered 4.9 locks. Recheck authority and evidence after waits. Use `employeePeriodsProtected` in `src/lib/attendance/period-protection.ts` for employees with slips linked to processing or completed runs only (Q3). Preserve 4.8 `periodsProtected`. Apply the employee check for submission, approval, cancellation and overtime changes. Pending withdrawal and rejection take the barrier but skip `employeePeriodsProtected`.
- [x] T022 Implement ordered target-only cleanup from the model in `src/lib/leave/cleanup.ts`, `src/lib/billing/delete-tenant.ts` and `src/app/api/account/companies/route.ts`. Delete personal grants and all dependent 4.9 rows before `attendanceTables` and `deleteAttendance` with normal triggers. Preserve pre-0175 fixtures, billing, staff files, unrelated notices and legacy sweep behaviour.

**Implementation evidence (Phases 1 and 2)**

Before implementation, 10 of 11 new suites failed on the missing migration, services, route and inventory. The three existing presentation token checks passed. PGlite now exercises fresh replay, the 0174 upgrade, forced tenant isolation, the existing ACLs, owner control, notice publication, period protection and both permanent deletion paths. The schema-to-0175 snapshot comparison produced no SQL changes. T014 closed on coordinator evidence. `npm run db:generate` reported "No schema changes" and migration validation covered 0000?0175.

The additional grant concurrency suite is `src/lib/leave/__tests__/approval-grants.pg.test.ts`. It requires a local disposable `SALON49_PG_URL` with a database name containing `test`, `disposable` or `throwaway` and no query or fragment. The coordinator owns PostgreSQL execution, negative controls and repeatability evidence. No PostgreSQL run is claimed here.

**Checkpoint** — FR-001–014 and FR-038–044 foundations are available for seeded story tests. No payroll write or unscoped account access.

## Phase 3 — User Story 1 — Check leave and submit (P1)

FR-007–008, FR-012–020. Use seeded types and annual openings without a decision maker.

### Tests first

- [x] T023 [P] [US1] Test all-day inclusive expansion, days off, leap year, overnight, cross-year splits, different zones, seven-date cut-off and DST in `src/lib/leave/__tests__/calendar.test.ts`. Accept 366 days and reject 367 before expansion.
- [x] T024 [P] [US1] Test personal scope, foreign references, pending overlap, withdrawal replay, no debit, approval-independent history and payroll protection in `src/app/api/__tests__/leave-personal.pglite.test.ts`. Cover preview and submit cap, protected withdrawal without debit, filtered run on the 25th blocking the 26th–31st only for included employees, and stale preview. After transfer out of the submitted branch, refuse withdrawal and preserve pending claims.
- [x] T025 [P] [US1] Test type choices, all dates, projected quantity, unset, zero and insufficient balances, private reason, withdrawal and lost-response recovery in `src/components/leave/__tests__/MyLeave.test.tsx`.
- [x] T025a [P] [US1] Test the `myLeave` flag, HR route mapping and sidebar visibility for eligible, scoped, inactive and disabled cases in `src/lib/navigation/__tests__/leave-overtime-sidebar.test.ts`.

### Delivery

- [x] T026 [US1] Implement resolver-based calendar arithmetic for a maximum of 366 days, today, future and at most seven previous branch dates, binding revision and explicit date rows in `src/lib/leave/calendar.ts`. Define strict personal/preview inputs in `src/lib/validation/schemas/leave.ts`.
- [x] T027 [US1] Implement scoped preview, subject locks, separate branch ranges, per-year sufficiency at submission for every type, pending claims, withdrawal, transactional events, audit and receipts in `src/lib/leave/requests.ts`. Guard withdrawal by current eligibility at the submitted branch. A transfer alone makes no transition.
- [x] T028 [US1] Serve `src/app/api/my/leave/route.ts`, `src/app/api/my/leave/preview/route.ts`, `src/app/api/my/leave/[id]/withdraw/route.ts` and `src/app/api/my/leave/balances/route.ts` with scoped lists and replays.
- [x] T029 [US1] Reuse T015b. Include the bilingual employee-month guidance. Use typed `ar`/`en` i18n keys for all controls, outcomes, limits and errors. Build `src/app/c/[slug]/leave/page.tsx` and `src/components/leave/MyLeave.tsx` including preview, pending history, availability and recovery in `messages/{ar,en}/staff.json`.
- [x] T029a [US1] Add `myLeave` for eligible personal access in `src/lib/attendance/navigation.ts`, `AttendanceNavigation`, `/leave` to HR mapping and My Leave sidebar link in `src/lib/navigation/module-sidebar.ts`. Wire `src/app/c/[slug]/layout.tsx` and `messages/{ar,en}/nav.json`.

**Checkpoint** — Quickstart §4. A four-calendar-day request against five available projects one, preserves five until approval and can be withdrawn once.

## Phase 4 — User Story 2 — Decide leave (P1)

FR-017–025, FR-031–033. Exercise two branches against one balance and a shared account.

### Tests first

- [x] T030 [P] [US2] Test approval, rejection, cancellation, self-action, hidden dates, overdraw rollback, cross-year credits, audit failure and stale key handling in `src/app/api/__tests__/leave-decisions.pglite.test.ts`. Test protected rejection without debit, protected approval/cancellation refusal and cancellation beyond seven days in an open period (Q4). Cover included and excluded employees in the same month.
  - Seed entered 2026 carryover. Cancel a 2025 approval twice with the same key. Assert one original-year credit, exact audit balances and no 2026 write or revision change.
  - In `src/app/api/__tests__/leave-transfer.pglite.test.ts` test A-to-B queue, filter, count, cursor and detail visibility. Test B-only approval and reasoned rejection separately, A-only denial, no bypass, preserved submitted branch, no automatic cancellation and replay denial after another transfer.
- [x] T031 [P] [US2] Test coverage preventing roster changes, changed pending bindings, days off and reassessment after cancellation in `src/lib/leave/__tests__/roster-coverage.pglite.test.ts`. Cover same-branch rebind, cross-branch refusal, old and new overnight endpoints and scoped `LEAVE_COVERED` pairs.
- [x] T032 [P] [US2] In `src/lib/leave/__tests__/leave-decisions.pg.test.ts` cover double approval and two overlapping requests per [quickstart §5](quickstart.md#concurrency-protocol). Also fix the order for two branches spending one balance, withdrawal, cancellation/retry and payroll processing with a linked slip for the subject. Assert exact responses and side effects. Add roster write vs approval/submission, post-wait grant revocation and protected pending releases. Exercise both real HR edit schedules in T039a. Include the transfer-during-decision schedule from quickstart.
- [x] T033 [P] [US2] Test generic recipient locale, notice destination and client type reservation in `src/app/api/__tests__/leave-notifications.pglite.test.ts` and queue permissions in `src/components/leave/__tests__/LeaveDecisions.test.tsx`. Assert transferred request appears once for the new approver and disappears for the former approver.
- [x] T033a [P] [US2] Test personal and management overlay, worked conflicts, cancellation, hidden rows and unchanged raw revisions in `src/lib/attendance/__tests__/leave-results.pglite.test.ts`. Test scoped and generic roster refusal and overlay copy in `src/components/attendance/__tests__/{AttendanceRoster,AttendanceResults}.test.tsx`.

### Delivery

- [x] T034 [US2] Implement authoritative request state transitions, all-year atomic movement, protection, scoped history and single audit in `src/lib/leave/decisions.ts`. Add decision schemas in `src/lib/validation/schemas/leave.ts`. Rebind current shifts and days off at approval. Refuse a roster change only for work elsewhere. Apply T021 pending exceptions and Q4 cancellation. Recheck the employee’s current branch for both pending decisions and audit it separately from the submitted branch. On cancellation credit each original allowance exactly once with its year, signed change and before/after balance in audit. Never adjust later carryover.
- [x] T035 [US2] Under the subject lock in `src/lib/attendance/roster.ts` and `src/lib/leave/calendar.ts` allow pending roster changes and return 409 `LEAVE_COVERED` for approved conflicts with scoped employee/date pairs. Map the code and list in `src/components/attendance/AttendanceRoster.tsx` with typed ar/en keys per [attendance integration](contracts/leave.md#attendance-integration).
- [x] T035a [US2] Batch the approved-leave overlay in `src/lib/attendance/results.ts` for `readResults`, render coverage and worked-on-leave in `src/components/attendance/AttendanceResults.tsx` and add both sets of typed keys to `messages/{ar,en}/staff.json`.
- [x] T036 [US2] Create qualifying notice claims in `src/lib/leave/notices.ts`. Render translated generic copy and reserve station type in `src/app/api/account/notifications/route.ts`. Recheck destination scope in `src/app/c/[slug]/leave/page.tsx`.
- [x] T037 [US2] Expose filtered queue, detail, decision and replay in `src/app/api/leave/{requests,requests/[id],requests/[id]/decision}/route.ts`. Apply the same live decision scope to pending lists, counts, filters, cursors, detail, approval and rejection. Limit transferred detail per contract and reauthorise the stored decision branch on replay.
- [x] T038 [US2] Render `src/app/c/[slug]/leave/requests/page.tsx` and `src/components/leave/LeaveDecisions.tsx` with translated outcomes, cancellation warnings and reasons in `messages/{ar,en}/staff.json`. Add scoped decision navigation. Verify `src/app/account/notifications/page.tsx` inbox and reuse T015b for its controls. Refresh the pending queue by current decision branch after transfer.

**Checkpoint** — Quickstart §5. One transition, original-year reversal, one notice per eligible decision and current-branch queue routing without unrelated branch details.

**Implementation evidence (Phases 3 and 4)**

The initial US1 tests failed on missing calendar, routes, navigation, UI and handler registrations. The initial US2 tests failed on missing decision handlers, inventory and UI, including the roster refusal and results overlay. The final scoped run passed 195 tests in 28 explicit suites with `--maxWorkers=1`. It included PGlite migration and RLS checks, branch and tenant ratchets and the affected attendance suites. ESLint and scoped TypeScript passed on the changed TypeScript files.

T032 records test implementation only. The 21 schedules and negative-control guard map are in `src/lib/leave/__tests__/leave-decisions.pg.test.ts`. No real PostgreSQL schedule or negative control was executed in this phase. T039a retains the two real HR edit schedules against T041. T059 retains real PostgreSQL execution and repeatability. Browser measurements remain in T060.

### Owner card follow-up (2026-12-16)

- [x] Q3–Q4 Update T012, T021, T024, T029, T030, T032 and T034. Keep the payroll barrier and pending releases. Verify employee-specific refusal and older cancellation. T032 covers authoring only.
- [x] Q5 Verify a 4.8 past visit followed by retroactive roster publication in `src/app/api/__tests__/leave-overtime.pglite.test.ts`. Require a different revision and an approvable positive proposal.
- [x] Q6 Implement the retirement write from T041/T042 and cover it in `src/app/api/__tests__/leave-retirement.pglite.test.ts`. Preserve pending use and history. Implement T049 and the decision POST from T050 with mandatory reason, tip check and retained predecessors. The remaining HR and overtime reads, screens and broader tests stay in their respective phases.

**Delta verification.** The excluded employee initially received 409 instead of 200 on submission and approval. The new write tests initially lacked their route and source modules. After implementation the scoped gate passed 155 tests in 21 explicit suites, including the original 4.8 protection suite. The final retirement body and overtime protection checks passed a focused rerun of 14 tests in three of those suites. ESLint and scoped TypeScript passed on 19 files. The payroll-first PostgreSQL schedule now requires a linked slip and one submitted slip. It and its negative control remain unexecuted.

## Phase 5 — User Story 3 — Maintain balances (P1)

FR-009–014. Exercise HR setup from an empty catalogue and after branch transfer.

### Tests first

- [x] T039 [P] [US3] Test company HR versus approver rights, type creation, self-denial, zero, missing, insufficient days for unpaid types, balance history privacy and stale adjustment receipts in `src/app/api/__tests__/leave-allowances.pglite.test.ts`. Include trimmed case-sensitive names, retirement, preserved pending and historic records, opening immutability, carryover and stale adjustments. Verify prior-year cancellation history on HR and personal reads, then prove a separate manual HR adjustment alone changes carryover.
- [x] T039a [US3] Add both real balance edit vs approval schedules to `src/lib/leave/__tests__/leave-decisions.pg.test.ts` against T041.
- [x] T040 [P] [US3] Test HR creation, adjustment, employee reconciliation and filtered movement display in `src/components/leave/__tests__/LeaveAllowances.test.tsx`. Include retirement workflow. Test the original-year credit entry in Arabic and English here and in `src/components/leave/__tests__/MyLeave.test.tsx`, including before/after values.

### Delivery

- [x] T041 [US3] Implement company type creation, retirement and annual opening creation, reasoned adjustment, revision and authorised history with audit in `src/lib/leave/{types,allowances}.ts`. Add strict schemas in `src/lib/validation/schemas/leave.ts`. Expose [original-year credits](contracts/allowances.md#prior-year-cancellation) in both history projections and keep manual carryover changes independent.
- [x] T042 [US3] Serve company administration in `src/app/api/leave/{types,types/[id]/retire,allowances,allowances/[id]/adjustments}/route.ts` and verify personal and approver projections use the same balances.
- [x] T043 [US3] Build `src/app/c/[slug]/leave/allowances/page.tsx`, `src/components/leave/LeaveAllowances.tsx` and personal explanations in `src/components/leave/MyLeave.tsx` with `messages/{ar,en}/staff.json`. Wire company HR navigation. Render `staff.leave.history.cancellationCredit` in both histories and locales.

**Checkpoint** — Quickstart §3. Quantities reconcile after approval and reversal. Branch access never creates a new annual opening.

**Verification scope.** The owner verified the 21 pre-existing leave schedules ten times on PG18 at the preceding checkpoint and reported that disabling the employee check failed payroll-first approval and cancellation. T039a adds two schedules after that verification. Its negative controls are the post-wait insufficiency refusal in `decisions.ts` and the revision comparison in `allowances.ts`. The new schedules are authored only.

## Phase 6 — User Story 4 — Approve extra time (P1)

FR-026–033. Exercise corrected 012 input independent of payroll setup.

### Tests first

- [x] T044 [P] [US4] Test exact difference, `gapsUs` excluded once, fractional minutes, zero, grace, `without_shift` review only, unmatched and provisional shifts in `src/lib/leave/__tests__/overtime.test.ts`. Pin the v1 serialisation and literal digest in a golden test. Prove pending, rejected and withdrawn events do not change it. Cover approved/cancelled history including inactive claims.
- [x] T045 [P] [US4] In `src/app/api/__tests__/leave-overtime.pglite.test.ts` test reduction reason, zero, increases, stale evidence, pending and approved leave, rejection, supersession, reasoned reversal, stale predecessor, late-month protection and frozen decisions. Prove `readAttendanceFactsBatch` parity, scope, signed pages and bounded query count.
- [x] T046 [P] [US4] Prove overtime approval vs payroll lock (`lockPayrollPeriods`), correction, rollback, leave cancellation and duplicate decisions in `src/lib/leave/__tests__/overtime.pg.test.ts` using [quickstart §5](quickstart.md#concurrency-protocol). Include 50 correction/approval races. Repeat grant revocation for overtime. Add same-date overtime approval vs leave approval/submission with post-wait `sourceRevision` and eligibility checks.
- [x] T047 [P] [US4] Test full, reduced and rejected UI, visible comparison and stale refresh in `src/components/leave/__tests__/Overtime.test.tsx`. Include reasoned replacement, informational no-shift guidance and protected refusal.

### Delivery

- [x] T048 [US4] Export `readAttendanceFactsBatch` in `src/lib/attendance/results.ts` over `src/lib/attendance/history.ts` for active scoped subjects. In `src/lib/leave/overtime.ts` use it for queues and `readAttendanceFacts` for one employee. Follow [calculation and v1 digest](contracts/overtime.md#calculation), including exact floor, gaps, informational no-shift review and recomputation on a new 4.8 shift, approved/cancelled events only, independent pending block and protected freeze.
- [x] T049 [US4] Implement strict full/partial/reject union in `src/lib/validation/schemas/leave.ts`. Use T021, re-evaluate the revision and persist one full, reasoned positive partial or reasoned rejection decision, audit and receipt in `src/lib/leave/overtime.ts`. Implement Q6 immutable supersession with predecessor and reason. Recheck pending separately after waits.
- [x] T050 [US4] Expose `src/app/api/leave/overtime/route.ts`, `src/app/api/leave/overtime/[occurrenceId]/decision/route.ts` and `src/app/api/my/leave/overtime/route.ts` with distinct audiences. Use `readAttendanceFactsBatch` for the queue, signed `asOf` and one statement for leave and decisions.
- [x] T051 [US4] Build `src/app/c/[slug]/leave/overtime/page.tsx` and `src/components/leave/Overtime.tsx` showing scheduled, worked, gap, proposed and approved minutes separately in `messages/{ar,en}/staff.json`. Include Q5 review, Q6 correction and Q3 guidance. Wire approver navigation.

**Checkpoint** — Quickstart §6. Of 20 proposed only the approved 12 contribute after a reduction. Changed evidence requires fresh approval.

**Verification scope.** T046 covers 50 interleaved correction cases and ten other schedules. Guard names are in `overtime.pg.test.ts`. The new PostgreSQL schedules and negative controls have not been executed. T052a and T055a were brought forward to verify the historical attendance reader separately from the live batch. The period projection and period routes remain in Phase 7.

**Implementation evidence (Phases 5 and 6).** The initial tests failed on missing routes, components, navigation, history projections and readers. The targeted Jest gate passed 242 tests in 35 explicit files with `--maxWorkers=1`. The final focused rerun passed 92 tests in ten files after additional scope, snapshot and history checks. Scoped TypeScript and ESLint passed for 40 TypeScript files. These counts exclude real PostgreSQL execution.

## Phase 7 — User Story 5 — Reconcile period facts (P2)

FR-034–039. Compare authorised period and 4.12 reads without salaries.

### Tests first

- [x] T052 [P] [US5] Test one-statement leave and decisions, same snapshot, overnight month boundary, no-shift leave, uncovered absence, unresolved evidence, revisions, tombstones and replacement in `src/lib/leave/__tests__/period-facts.pglite.test.ts`.
- [x] T052a [P] [US5] In `src/lib/attendance/__tests__/historical-facts.pglite.test.ts` cover mid-month termination, A-to-B transfer and inactive branch under both caller authorities. Assert original branch, amounts of time, unchanged live restrictions and no cross-scope disclosure.
- [x] T053 [P] [US5] Test independent authority, narrowing, signed `asOf`, tampering, finished-date stability, provisional refresh, `PERIOD_CHANGED`, privacy and no payroll side effects in `src/app/api/__tests__/leave-period.pglite.test.ts`.
- [x] T054 [P] [US5] Test tenant aggregate zone, local row dates and null-versus-zero rendering in `src/components/leave/__tests__/PeriodFacts.test.tsx`.
- [x] T054a [P] [US5] Test monthly distinct counts, permission, zero, failure, both locales, pre-confirmation copy and unchanged processing in `src/app/api/__tests__/payroll-pending-items.pglite.test.ts` and `src/components/leave/__tests__/PayrollPendingItems.test.tsx`.

### Delivery

- [x] T055a [US5] Export caller-authorised `readHistoricalAttendanceFacts` in `src/lib/attendance/results.ts` with the history-preserving variant in `src/lib/attendance/history.ts` per [period facts](contracts/period-facts.md#callers-and-query). Preserve original subjects and branches under current caller scope.
- [x] T055 [US5] Use T055a in `src/lib/leave/period-facts.ts` for both review and 4.12. Use a consistent snapshot, one statement for leave and decisions, signed `asOf`, finished-date stability, dated joins, precedence, exact contributions and replacement semantics.
- [x] T056 [US5] Add range and cursor validation in `src/lib/validation/schemas/leave.ts` and scoped review in `src/app/api/leave/period/route.ts`. Exclude private and monetary fields.
- [x] T057 [US5] Render `src/app/c/[slug]/leave/period/page.tsx` and `src/components/leave/PeriodFacts.tsx` with dated reconciliation, provisional states, scoped review navigation and translated labels in `messages/{ar,en}/staff.json`.
- [x] T057a [US5] Add the [read-only warning](contracts/period-facts.md#pre-processing-warning) in `src/app/api/payroll-runs/[id]/pending-items/route.ts` and `src/app/c/[slug]/hr/payroll-runs/[id]/page.tsx` before processing with typed `messages/{ar,en}/staff.json` counts and 4.12 pay guidance.

**Checkpoint** — Quickstart §7. Repeated unchanged finished-date totals agree, only clear missed work is a possible absence and no money changes.

## Phase 8 — Cross-cutting verification and release

Run every story together. Reuse foundational tests without weakening them.

### Delivery

- [x] T058 Recheck all per-phase handler dispositions, branch/child inventories and enforcement markers in `src/lib/branches/scope-coverage.ts` and verify scoped navigation delivered alongside each story in `src/lib/navigation/module-sidebar.ts` and `src/app/c/[slug]/layout.tsx` with `messages/{ar,en}/nav.json`. Run `src/__tests__/leave-overtime-inventory.test.ts`. No exemption growth.
- [ ] T059 Run two-tenant route, audience, grant, retry, race and deletion cases. Exercise **every application write and lock path under `SET ROLE app_user`**, including absent rows, failed writes and trigger publication. For every `*.pg.test.ts` use local disposable Postgres, real production code, unique tenant/user/branch per case, observed `pg_stat_activity` and `pg_blocking_pids` interleaves, no sleeps or accept-either-outcome. Fail on missing `SALON49_PG_URL`. Temporarily remove the named guard in the working tree, verify the intended failure, revert that edit and verify byte restoration. Require 10/10 cold runs per case. Record evidence in [quickstart](quickstart.md#concurrency-protocol).
- [ ] T060 Verify every touched `src/app/c/[slug]/` screen including payroll confirmation, `src/app/account/notifications/page.tsx`, `src/components/leave/` and `src/components/attendance/` components including `AttendanceRoster.tsx` (`LEAVE_COVERED` list) and `AttendanceResults.tsx` (coverage overlay) using quickstart SC-001–010, Arabic RTL and English LTR at 390, 820, 1024 and 1440 px, ≥44 × 44 px touch at every width, table columns, no page overflow, typed `ar`/`en` i18n keys and ui-sdk parity. Record measurements and failures in `specs/013-salon-leave-overtime/quickstart.md`. Require T012a and class assertions on rendered controls, plus measured target sizes.
- [ ] T061 Compare `src/lib/db/schema.ts`, `drizzle/0175_salon_leave_overtime.sql`, `drizzle/meta/_journal.json` and `drizzle/meta/0175_snapshot.json`. Provisional journal `idx: 175`, snapshot parent 0174. On merge-time rebase take the next free number on `main` as for 0174. If changed, renumber the unapplied SQL, journal index/tag, snapshot and references together. Set `prevId` to the immediate predecessor’s `id`, verify increasing `when`, replay clean and upgrade paths, no transaction wrapper and exact CHECK/enum parity. Run `npm run db:generate` and require no changes. Fail on any drift or extra migration.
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
| Foundational prerequisites | T004–T022, T012a, T015a, T015b | 22 |
| US1 | T023–T029, T025a, T029a | 9 |
| US2 | T030–T038, T033a, T035a | 11 |
| US3 | T039–T043, T039a | 6 |
| US4 | T044–T051 | 8 |
| US5 | T052–T057, T052a, T054a, T055a, T057a | 10 |
| Cross-cutting verification and release | T058–T062 | 5 |
| **Total** | T001–T062 and 12 lettered tasks | **74** |
## Cross-artifact verification · 2026-12-16

| Requirements | Contract and implementation evidence | Acceptance |
|---|---|---|
| FR-001–008 | [Access](contracts/leave.md#access), T004–T009, T015–T018, T015a, T023–T024 | SC-003, SC-009 |
| FR-009–014 | [Allowances](contracts/allowances.md), T010, T020, T039–T043, T039a | SC-002–004 |
| FR-015–020 | [Requests](contracts/leave.md), T023–T029, T025a, T029a, T037 | SC-001, SC-003 |
| FR-021–025 | [Decisions](contracts/leave.md), [notices](contracts/notices.md), T011, T014, T019, T030–T038, T033a, T035a | SC-004–005 |
| FR-026–033 | [Overtime](contracts/overtime.md), T031–T035, T044–T051 | SC-006–007 |
| FR-034–039 | [Period facts](contracts/period-facts.md), T012, T021, T032, T052–T057, T052a, T054a, T055a, T057a | SC-008 |
| FR-040–044 | [Model](data-model.md), T004–T022, T027, T034, T041, T049, T058–T061 | SC-004–005, SC-009 |
| FR-047 | [Shared reader](contracts/leave.md#access), T006–T007, T015–T017, T015a | SC-009 |
| FR-048 | [Storage](data-model.md), T004–T005, T013–T014, T021, T059, T061 | SC-009 |
| FR-045–046 | T012a, T015b, T025, T033a, T035a, T054a, T057a, T029, T033, T038, T040, T043, T047, T051, T054, T057–T060 | SC-010 |

Apply [Constitution Check](plan.md#constitution-check) I–VII throughout. T015a supplies the shared reader in foundation. T045 is US4 tests only. The owner decisions are applied. Outstanding release checks are tracked in [quickstart](quickstart.md#release-evidence).
