# Tasks: Salon 4.9 — Leave and Overtime

**Input** [spec](spec.md), [plan](plan.md), [research](research.md), [model](data-model.md), [quickstart](quickstart.md) and [contracts](contracts/). Constitution 1.1.1. This is an implementation backlog, not completed work.

**Order** — Work top to bottom. In each phase capture failing tests before corresponding implementation. Run them again after each change. No mocked persistence, weakening, skipping or deletion. [P] denotes independent files within a ready test batch only. Expand path braces into the indicated sibling files. Keep one station migration.

## Phase 1 — Setup

Confirm the implementation baseline and isolate fixtures.

### Delivery

- [ ] T001 Compare `src/lib/db/schema.ts` and `src/lib/attendance/access.ts` against `specs/011-salon-qr-attendance/data-model.md` and `specs/012-salon-location-shifts-lateness/contracts/results.md`. Verify `src/lib/attendance/{results,roster,period-protection}.ts`. Record integration evidence in `specs/013-salon-leave-overtime/quickstart.md`. Stop dependent implementation if prerequisites are missing.
- [ ] T002 Verify `package.json`, `node_modules/next/dist/docs/`, `.agents/skills/ui-sdk/SKILL.md` and `node_modules/@ui-sdk/react/docs/{llms.txt,core.md,rendering.md}` for touched routes and components. Obtain the single PM prefix for `drizzle/<PM-number>_salon_leave_overtime.sql`.
- [ ] T003 Build tenant A/B, authority, branch, controlled time and rollback fixtures from quickstart §§1–2 in `src/lib/leave/test-support/leave-overtime.ts` using `src/lib/db/test-support/replay-migrations.ts`.

**Checkpoint** — Reproduce existing behaviour without real employee data or shared databases.

## Phase 2 — Foundational prerequisites

Block all stories until the data, identity and lock boundaries are proved.

### Tests first

- [ ] T004 [P] Write failing replay, upgraded history, table, FK, CHECK, null variant, enum, index and grant tests in `src/lib/db/__tests__/leave-overtime-migration.pglite.test.ts` covering every field constraint in the model.
- [ ] T005 [P] Prove two-tenant reads/writes, missing context, composite foreign IDs, forced policies and unchanged platform grants in `src/lib/db/__tests__/leave-overtime-rls.pglite.test.ts`.
- [ ] T006 [P] Cover current owner, base/custom overrides, module closure, revocation, reset and non-owner grant refusal in `src/lib/auth/__tests__/leave-overtime-permission.pglite.test.ts` for `approveLeaveOvertime`.
- [ ] T007 [P] Write identity, active profile, membership, document-only user, mixed business, branch grants, inactive parents, hidden totals and replay failures in `src/lib/leave/__tests__/access-leave-overtime.pglite.test.ts`.
- [ ] T008 [P] Prove both deletion entry points with normal triggers for feature cleanup, legacy replica sweep, rollback, retained history and surviving tenant in `src/lib/billing/__tests__/delete-tenant-leave-overtime.pglite.test.ts` and `src/app/api/account/companies/__tests__/delete-leave-overtime.pglite.test.ts`.
- [ ] T009 [P] Write handler, branch table, tenant inventory and sidebar visibility regressions in `src/__tests__/leave-overtime-inventory.test.ts` and `src/lib/navigation/__tests__/leave-overtime-sidebar.test.ts`.
- [ ] T010 [P] Test limited/unlimited and paid/unpaid independence, immutable openings, year splits, sum, stale adjustments, carryover and company-level isolation in `src/lib/leave/__tests__/allowances.pglite.test.ts`.
- [ ] T011 [P] Test verified event-only publication, inbox privileges, unrelated account, rollback and dismissal in `src/lib/leave/__tests__/notices.pglite.test.ts` before adding the migration trigger.
- [ ] T012 [P] Test 012 guard integration for every state, affected dates across months and shared actor/subject locks in `src/lib/leave/__tests__/period-protection.pglite.test.ts`.

### Delivery

- [ ] T013 Declare every model column, CHECK, enum, composite reference, partial unique key and index in `src/lib/db/schema.ts`. Include conditional null checks. Use the field matrix in `specs/013-salon-leave-overtime/data-model.md`.
- [ ] T014 Create ONE `drizzle/<PM-number>_salon_leave_overtime.sql` with policies, least grants, the restricted notice publication trigger, execution revocations and transactional DDL. Update `drizzle/meta/_journal.json` with increasing when and `drizzle/meta/<PM-number>_snapshot.json`. Replay from empty and upgrade. Require `npm run db:generate` to report no changes.
- [ ] T015 Add `approveLeaveOvertime` defaults, HR group, label and fresh HR mapping in `src/lib/auth/{roles,require-fresh-permission}.ts`. Preserve owner behaviour and existing permission keys.
- [ ] T016 Enforce owner-controlled changes for the grant in `src/app/api/{role-permissions,role-permissions/reset,custom-roles,custom-roles/[id]}/route.ts`. Preserve grant validation, invalidation and session refresh. Expose the effective role in `src/app/c/[slug]/settings/role-permissions/page.tsx` with `messages/{ar,en}/settings.json`.
- [ ] T017 Implement fresh tenant/actor, profile, active salon join, employee and branch scope, self-action rules and replay checks in `src/lib/leave/access.ts`. Reuse `src/lib/branches/{scope,staff}.ts` and `src/lib/auth/require-fresh-permission.ts`.
- [ ] T018 Add strict shared validators and no-store error shapes in `src/lib/validation/schemas/leave.ts` and `src/lib/leave/http.ts`. Bind authenticated receipts through `src/lib/idempotency/server.ts` and audits through `src/lib/utils/activity-log.ts`.
- [ ] T019 Verify event, tenant and account checks and direct execution revocations on the publication trigger in `drizzle/<PM-number>_salon_leave_overtime.sql`. Verify the platform grants and 4.13 reminder trigger remain intact.
- [ ] T020 Implement company HR and employee access projections, immutable company type/opening lookup, signed movement aggregation, allowance locks and credit/debit invariants in `src/lib/leave/{types,allowances}.ts`.
- [ ] T021 Connect `src/lib/leave/access.ts` to the 012 transaction barrier and date-set guard in `src/lib/attendance/period-protection.ts`. Take the shared payroll barrier before ascending user locks. Recheck the branch day, scope and protected date union after waits.
- [ ] T022 Implement ordered target-only cleanup from the model in `src/lib/leave/cleanup.ts`, `src/lib/billing/delete-tenant.ts` and `src/app/api/account/companies/route.ts`. Preserve billing, staff files, unrelated notices and legacy sweep behaviour.

**Checkpoint** — FR-001–014 and FR-038–044 foundations are available for seeded story tests. No payroll write or unscoped account access.

## Phase 3 — User Story 1 — Check leave and submit (P1)

FR-007–008, FR-012–020. Use seeded types and annual openings without a decision maker.

### Tests first

- [ ] T023 [P] [US1] Test all-day inclusive expansion, days off, leap year, overnight, cross-year splits, different zones, seven-date cut-off and DST in `src/lib/leave/__tests__/calendar.test.ts`.
- [ ] T024 [P] [US1] Test personal scope, foreign references, pending overlap, withdrawal replay, no debit, approval-independent history and payroll protection in `src/app/api/__tests__/leave-personal.pglite.test.ts`.
- [ ] T025 [P] [US1] Test type choices, all dates, projected quantity, unset and unlimited, private reason, withdrawal and lost-response recovery in `src/components/leave/__tests__/MyLeave.test.tsx`.

### Delivery

- [ ] T026 [US1] Implement resolver-based calendar arithmetic, binding revision and explicit date rows in `src/lib/leave/calendar.ts`. Define strict personal/preview inputs in `src/lib/validation/schemas/leave.ts`.
- [ ] T027 [US1] Implement scoped preview, subject locks, separate branch ranges, all-year checks, pending claims, withdrawal, transactional events, audit and receipts in `src/lib/leave/requests.ts`.
- [ ] T028 [US1] Serve `src/app/api/my/leave/route.ts`, `src/app/api/my/leave/preview/route.ts`, `src/app/api/my/leave/[id]/withdraw/route.ts` and `src/app/api/my/leave/balances/route.ts` with scoped lists and replays.
- [ ] T029 [US1] Build `src/app/c/[slug]/leave/page.tsx` and `src/components/leave/MyLeave.tsx` including preview, pending history, availability and recovery in `messages/{ar,en}/staff.json`.

**Checkpoint** — Quickstart §4. A four-calendar-day request against five available projects one, preserves five until approval and can be withdrawn once.

## Phase 4 — User Story 2 — Decide leave (P1)

FR-017–025, FR-031–033. Exercise two branches against one balance and a shared account.

### Tests first

- [ ] T030 [P] [US2] Test approval, rejection, cancellation, self-action, hidden dates, overdraw rollback, cross-year credits, audit failure and stale key handling in `src/app/api/__tests__/leave-decisions.pglite.test.ts`.
- [ ] T031 [P] [US2] Test coverage preventing roster changes, changed pending bindings, days off and reassessment after cancellation in `src/lib/leave/__tests__/roster-coverage.pglite.test.ts`.
- [ ] T032 [P] [US2] Race two branches, withdrawal, cancellation, adjustments and payroll processing in `src/lib/leave/__tests__/leave-decisions.pg.test.ts`. Use quickstart §5 counts.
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

- [ ] T039 [P] [US3] Test company HR versus approver rights, type creation, self-denial, zero, missing, unlimited, balance history privacy and stale adjustment receipts in `src/app/api/__tests__/leave-allowances.pglite.test.ts`.
- [ ] T040 [P] [US3] Test HR creation, adjustment, employee reconciliation and filtered movement display in `src/components/leave/__tests__/LeaveAllowances.test.tsx`.

### Delivery

- [ ] T041 [US3] Implement company type and annual opening creation, reasoned adjustment, revision and authorised history with audit in `src/lib/leave/{types,allowances}.ts`. Add strict schemas in `src/lib/validation/schemas/leave.ts`.
- [ ] T042 [US3] Serve company administration in `src/app/api/leave/{types,allowances,allowances/[id]/adjustments}/route.ts` and verify personal and approver projections use the same balances.
- [ ] T043 [US3] Build `src/app/c/[slug]/leave/allowances/page.tsx`, `src/components/leave/LeaveAllowances.tsx` and personal explanations in `src/components/leave/MyLeave.tsx` with `messages/{ar,en}/staff.json`.

**Checkpoint** — Quickstart §3. Quantities reconcile after approval and reversal. Branch access never creates a new annual opening.

## Phase 6 — User Story 4 — Approve extra time (P1)

FR-026–033. Exercise corrected 012 input independent of payroll setup.

### Tests first

- [ ] T044 [P] [US4] Test exact difference, gaps, partial minutes, zero, grace, unmatched and provisional shifts in `src/lib/leave/__tests__/overtime.test.ts`.
- [ ] T045 [P] [US4] Test decisions, reduction reason, zero and increases, current evidence, pending and approved leave, rejected and superseded results in `src/app/api/__tests__/leave-overtime.pglite.test.ts`.
- [ ] T046 [P] [US4] Race decision against 012 correction, rollback, leave cancellation and duplicate decisions in `src/lib/leave/__tests__/overtime.pg.test.ts`. Exercise 50 races.
- [ ] T047 [P] [US4] Test full, reduced and rejected UI, visible comparison and stale refresh in `src/components/leave/__tests__/Overtime.test.tsx`.

### Delivery

- [ ] T048 [US4] Use `src/lib/attendance/results.ts` in `src/lib/leave/overtime.ts`. Compute exact excess, eligibility, combined leave/source revision including released claims and terminal events, supersession and current contribution. Verify cancellation cannot revive prior approvals.
- [ ] T049 [US4] Implement strict full/partial/reject union in `src/lib/validation/schemas/leave.ts`. Lock, re-evaluate and persist one decision, audit and receipt in `src/lib/leave/overtime.ts`.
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

- [ ] T055 [US5] Implement the transaction-bound 4.12 reader, dated join, conflict precedence, snapshot-bound cursor, exact contributions and replacement semantics in `src/lib/leave/period-facts.ts`.
- [ ] T056 [US5] Add range and cursor validation in `src/lib/validation/schemas/leave.ts` and scoped review in `src/app/api/leave/period/route.ts`. Exclude private and monetary fields.
- [ ] T057 [US5] Render `src/app/c/[slug]/leave/period/page.tsx` and `src/components/leave/PeriodFacts.tsx` with dated reconciliation, provisional states and translated labels in `messages/{ar,en}/staff.json`.

**Checkpoint** — Quickstart §7. Repeated totals agree, only clear missed work is a possible absence and no money changes.

## Phase 8 — Cross-cutting verification and release

Run every story together. Reuse foundational tests without weakening them.

### Delivery

- [ ] T058 Complete handler dispositions, branch/child inventories and enforcement markers in `src/lib/branches/scope-coverage.ts` and scoped navigation in `src/lib/navigation/module-sidebar.ts` and `src/app/c/[slug]/layout.tsx` with `messages/{ar,en}/nav.json`. Run `src/__tests__/leave-overtime-inventory.test.ts`. No exemption growth.
- [ ] T059 Run all two-tenant route, permission, audience, retry, race and deletion cases in `src/lib/leave/__tests__/`, `src/app/api/__tests__/` and `src/lib/billing/__tests__/delete-tenant-leave-overtime.pglite.test.ts`. Use only local throwaway Postgres for genuine races PGlite cannot reproduce. Record anonymised counts in `specs/013-salon-leave-overtime/quickstart.md`.
- [ ] T060 Verify every touched `src/app/c/[slug]/` screen and `src/components/leave/` component using quickstart SC-001–010, both languages, 390/820/1024/1440 px, ≥44 px touch below 1024, table columns, no page overflow, translations and ui-sdk parity. Record measurements and failures in `specs/013-salon-leave-overtime/quickstart.md`.
- [ ] T061 Compare `src/lib/db/schema.ts`, `drizzle/<PM-number>_salon_leave_overtime.sql`, `drizzle/meta/_journal.json` and matching snapshot. Verify one contiguous migration, no transaction wrapper and exact CHECK/enum parity. Run `npm run db:generate` and require no changes.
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

## Cross-artifact verification · 2026-12-14

| Requirements | Contract and implementation evidence | Acceptance |
|---|---|---|
| FR-001–008 | [Access](contracts/leave.md#access), T004–T009, T015–T018, T023–T024 | SC-003, SC-009 |
| FR-009–014 | [Allowances](contracts/allowances.md), T010, T020, T039–T043 | SC-002–004 |
| FR-015–020 | [Requests](contracts/leave.md), T023–T029, T037 | SC-001, SC-003 |
| FR-021–025 | [Decisions](contracts/leave.md), [notices](contracts/notices.md), T011, T014, T019, T030–T038 | SC-004–005 |
| FR-026–033 | [Overtime](contracts/overtime.md), T031–T035, T044–T051 | SC-006–007 |
| FR-034–039 | [Period facts](contracts/period-facts.md), T012, T021, T032, T052–T057 | SC-008 |
| FR-040–044 | [Model](data-model.md), T004–T022, T027, T034, T041, T049, T058–T061 | SC-004–005, SC-009 |
| FR-045–046 | T025, T029, T033, T038, T040, T043, T047, T051, T054, T057–T060 | SC-010 |

The design review reconciled days without shifts, cross-year reversal, the fixed leave window versus the attendance setting, terminal event revisions and both notification cleanup paths. No FR or story lacks a test path. Apply [Constitution Check](plan.md#constitution-check) I–VII through T001–T022 and T058–T062. Confirm actual 012 interfaces in T001 before implementation. Release verification remains pending.
