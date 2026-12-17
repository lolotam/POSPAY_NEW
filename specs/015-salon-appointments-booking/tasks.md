# Tasks: Salon 4.10 — Staff appointments and booking

**Input** [spec](spec.md), [plan](plan.md), [research](research.md), [model](data-model.md), [contracts](contracts/) and [quickstart](quickstart.md). Conditional implementation backlog. Phase 1 and Phase 2 progress is recorded below.

**Order** — Phases 1–5 are independent of the three owner choices. This is a dependency map, not implementation authority. Constitution VII requires settled questions and a final plan before code. Keep the original task IDs for review. Each test batch records the expected failure before delivery and ends green. [P] means independent files within a ready batch. Expand braces into sibling files. Exercise real persistence with two-tenant PGlite coverage for every tenant path. Migrate touched UI components to ui-sdk with stable props and exports. Use it for new components wherever available. Register each handler in `src/lib/branches/scope-coverage.ts` when added. Keep legacy guards intact.

## Phase 1 — Setup

- [x] T001 Check the seven dated PM decisions against `specs/015-salon-appointments-booking/spec.md`, preserve Q10b and verify the independent policy interfaces below. Owner dispositions are tracked separately after Phase 5.
- [x] T002 Confirm base, predecessor, PM migration slot, journal and snapshot chain in `drizzle/meta/`. Read `AGENTS.md`, `docs/pospay/PIPELINE.md`, installed Next guides and ui-sdk instructions. Check package evidence against `package-lock.json`.
- [x] T003 Inventory legacy routes, permissions, scope writers and all journal replay paths in `src/__tests__/service-appointments-inventory.test.ts`. Trace `_journal.json` readers and their constructors, helpers, aliases, native loaders and static PGlite creation across source, scripts and all test suffixes. Add a failing check for any path bypassing T007, including new direct replays. Include both tenant cleanup paths and negative assertions for legacy deep links.

## Phase 2 — Foundational prerequisites

**Checkpoint** — Replayed database enforces A1 without service locks. No booking screen released.

- [x] T004 [P] Write empty, upgrade, drift, overlap guard and rollback tests in `src/lib/db/__tests__/service-appointments-migration.pglite.test.ts` including nonfinite preflight counts and a missing or altered exclusion as negative controls using the [migration rehearsal](quickstart.md#2-migration-rehearsal--sc-006).
- [x] T005 [P] Write two-tenant RLS, CHECK, FK, role and pre/post ACL tests in `src/lib/db/__tests__/service-appointments-rls.pglite.test.ts`. Include direct conflict, reactivation, malformed ranges, both infinities (23514), and the −720/+840 boundaries and neighbours.
- [x] T006 [P] Define independent pinned-session fixtures and D1–D3 in `src/lib/appointments/booking/__tests__/booking.pg.test.ts`. Require real app role, blocker observations and nonblocking controls.
- [x] T007 Implement the [shared construction factory](plan.md#verification-strategy) in `src/lib/db/test-support/replay-pglite.ts` with `Module._load(require.resolve('@electric-sql/pglite/contrib/btree_gist'), null, false)` and merged `extensions`. Route **every** T003 path through it, including `src/lib/db/test-support/replay-migrations.ts`, `src/__tests__/migrations-from-empty.pglite.test.ts`, `src/lib/db/__tests__/{schema-indexes,schema-catalog,recount-storage,platform-storage-functions}.pglite.test.ts` and all independent API, library and nonstandard test loops. Preserve parsers, other options, cutoffs and callbacks. Verify no unregistered journal path remains.
- [x] T008 Declare four tenant tables, CHECKs with CASE-guarded finite arithmetic, existing enum reuse, references, indexes and constraint documentation in `src/lib/db/schema.ts`. In `src/lib/db/__tests__/schema-indexes.pglite.test.ts` use `AND NOT ix.indisexclusion` for ordinary parity and assert the complete `contype = 'x'` inventory and matching GiST indexes separately per [model](data-model.md#reservation). Implement every field below with the constraints in [data-model.md](data-model.md#canonical-field-names).
  - [data-model.md](data-model.md#canonical-field-names) — `service_booking_buffers.tenant_id`, `service_booking_buffers.item_id`, `service_booking_buffers.updated_by`, `service_booking_buffers.updated_at`, `service_booking_buffers.version`, `service_booking_buffers.buffer_minutes`.
  - [data-model.md](data-model.md#canonical-field-names) — `service_appointment_lines.tenant_id`, `service_appointment_lines.appointment_id`, `service_appointment_lines.item_id`, `service_appointment_lines.position`, `service_appointment_lines.service_name`, `service_appointment_lines.duration_minutes`, `service_appointment_lines.buffer_minutes`.
  - [data-model.md](data-model.md#canonical-field-names) — `service_appointments.tenant_id`, `service_appointments.id`, `service_appointments.branch_id`, `service_appointments.staff_user_id`, `service_appointments.customer_id`, `service_appointments.created_by`, `service_appointments.version`, `service_appointments.created_at`, `service_appointments.updated_at`, `service_appointments.status`, `service_appointments.scheduled_date`, `service_appointments.scheduled_time`, `service_appointments.time_zone`, `service_appointments.offset_minutes`, `service_appointments.starts_at`, `service_appointments.duration_minutes`, `service_appointments.buffer_minutes`, `service_appointments.blocked_until`.
  - [data-model.md](data-model.md#canonical-field-names) — `service_appointment_events.tenant_id`, `service_appointment_events.appointment_id`, `service_appointment_events.version`, `service_appointment_events.actor_id`, `service_appointment_events.branch_id`, `service_appointment_events.staff_user_id`, `service_appointment_events.status`, `service_appointment_events.starts_at`, `service_appointment_events.blocked_until`, `service_appointment_events.recorded_at`, `service_appointment_events.kind`, `service_appointment_events.reason`.
- [x] T009 Generate provisional `drizzle/0177_service_appointments.sql` and `drizzle/meta/` entries after PM confirmation. Include owner-run extension, guarded validation, immediate GiST exclusion with its implicit index only, forced RLS and new-table ACLs only. Require `schema-indexes.pglite.test.ts` parity and re-run generation to zero changes.
- [ ] T010 Run the T003 inventory, empty and cutoff-to-head replays, independent catalogue and storage loops, exclusion parity including drift controls, and T004–T006. Prove D1 fails without the exclusion in the isolated fixture. Restore clean replay and capture evidence against `specs/015-salon-appointments-booking/quickstart.md`.
- [x] T011 Write deletion tests in `src/app/api/account/companies/__tests__/delete-service-appointments.pglite.test.ts` and `src/lib/billing/__tests__/delete-tenant-service-appointments.pglite.test.ts` including absent tables, rollback and neighbour preservation.
- [x] T012 Implement scoped permanent cleanup in `src/lib/appointments/booking/cleanup.ts`, `src/app/api/account/companies/route.ts` and `src/lib/billing/delete-tenant.ts`. Register reservations/events in `BRANCH_STAMPED_TABLES` and document application filtering for tenant-wide conflict and replay checks in `NON_RLS_BRANCH_TABLES` and `serviceAppointmentLines` in `BRANCH_CHILD_TABLES` in `src/lib/branches/scope-coverage.ts`. Add only `src/lib/appointments/booking/cleanup.ts` to `CHILD_SYSTEM_PATHS` in `src/__tests__/branch-writers-ratchet.test.ts`, outside `EXPECTED_CHILD_MUTATIONS`. Verify both deletion callers and tenant predicates. Update `TENANT_TABLES_WITHOUT_APP_USER_UPDATE` for lines/events in `src/lib/db/test-support/app-user-grant-expectations.ts`. Run the no-update lock ratchet.
- [x] T013 Create explicit allow/deny policy fixtures in `src/lib/appointments/booking/test-support/fixtures.ts` and test scope and fail-closed defaults in `src/lib/appointments/booking/__tests__/access.pglite.test.ts`. Cover all business types, mixed activities, missing membership, hidden conflicts and retired catalogue. Keep real tenant, branch, calendar and identity checks.
- [x] T014 Implement shared Q4 eligibility, actor/subject checks and one booking access function in `src/lib/appointments/booking/{access,enablement}.ts` per [access](contracts/access.md). Deny booking operations and hide navigation without a resolved grant. All callers including replay use this function. Only test composition supplies fixture grants. Keep company `manageItems` independent.
- [x] T015 Implement strict schemas, error mapping, common lock order, audit and keyed receipts in `src/lib/validation/schemas/service-appointments.ts` and `src/lib/appointments/booking/{http,transaction}.ts`. Use stable request-only hashes and route resources. After the shared period barrier and sorted locks pass action, original/proposed staff, intervals and months to one close-policy function before new booking effects. Refuse unresolved policy in production. Verify rollback under `app_user`.

T006 fixtures are written. Real PostgreSQL D1–D3 and the corresponding negative control in T010 are pending owner execution with `SERVICE_APPOINTMENTS_TEST_DATABASE_URL`.

**Fixture rule** — Through T034 exercise actual handlers, readers and writers with explicit access and close-policy outcomes in the test harness only. No public bypass, role defaults, payroll-close assumptions, runtime switches or POS wiring. Test isolation replaces only the two unresolved decisions. Final integrated runs use real policy.

## Phase 3 — User Story 1 — Book a service (P1)

**Independent test** — Create and reload with two desks, two staff members and adjacent service intervals. Keep public delivery coupled to US3.

- [x] T016 [P] Add boundary, aggregation, folds, gaps, midnight day bounds in Beirut/Havana, invalid tenant zone and zone-change tests in `src/lib/appointments/booking/__tests__/time.test.ts`.
- [x] T017 [P] Add options, 60-row agenda pagination, scoped navigation read and redaction, buffer edits, forged inputs, preview, conflict redaction, retries, cross-tenant cases, both DELETE dependency matrices (zero buffers, historical lines, all customer states with/without credit history), customer `appointment` dependencies with and without the error contract, fallback 23503 and early company refusal in `src/app/api/__tests__/service-appointments.pglite.test.ts`.
- [x] T018 [P] Test partial agenda, next page, retry and scope reset, editor, slug and subdomain guards, navigation invalidation including stale responses in all three shells, legacy navigation and no-vehicle tests in `src/components/appointments/__tests__/ServiceAppointments.test.tsx` and `src/lib/navigation/__tests__/service-appointments-sidebar.test.ts`.
- [ ] T019 Extend `src/lib/appointments/booking/__tests__/booking.pg.test.ts` with W1 and the create/buffer cases of H5–H8 (assert H8 waits before checking dependencies) using distinct operators and real writer calls.
- [x] T020 Implement raw zone validation, civil day bounds, snapshots, sorted advisory then item `FOR SHARE` locks and buffer revisions in `src/lib/appointments/booking/{time,services}.ts`. Add C GET/PUT `src/app/api/service-appointments/buffers/[itemId]/route.ts`. Call `requireCompanyScreen(scopeOf(session))` in both before parsing or writes, recheck fresh company `manageItems`, register in `C_ROUTES_WITHOUT_A_COMPANY_ONLY_SCREEN` in `src/__tests__/company-only-ratchet.test.ts` and run `node scripts/generate-company-only.mjs` for `src/lib/navigation/company-only.ts`.
- [x] T021 Implement common preview and save calendar validation in `src/lib/appointments/booking/calendar.ts` using existing roster occurrences and active approved coverage. Share working-date, touched-day, bound interval and captured leave-zone checks from [calendar](contracts/calendar.md).
- [x] T022 Implement scoped reads and create in `src/lib/appointments/booking/{read,create}.ts`. Lock branch then activity, performer profile and customer `FOR SHARE` before T020 locks. Recheck scope, active flags and destination zone per [atomic order](data-model.md#atomic-transition-order). Recheck eligibility, version, snapshots, live coverage independent of occurrence UUID and line totals. Translate named 23P01 after rollback. Call `requireBranchAccess` inside `create.ts` before inserting lines and add that file to `EXPECTED_CHILD_WRITERS` in `src/__tests__/branch-writers-ratchet.test.ts`. Wire `src/app/api/service-appointments/route.ts` and `{options,preview,[id]}/route.ts` beneath it. Pass `scopeOf(session)` to F readers registered in `SCOPE_AWARE_LIBRARIES`. Extend DELETE in `src/app/api/{items,customers}/[id]/route.ts` per [dependency rules](data-model.md#existing-delete-handlers), and publish post-commit `service` invalidations for catalogue changes and branch-bound `service-appointment` invalidations for creates. Include tenant item `FOR UPDATE` before fresh dependency queries, pre-archive `kind: 'appointment'` counts and fallback FK errors.
- [x] T023 Build `src/components/appointments/{ServiceAppointments,BookingEditor,ServiceBufferEditor}.tsx` and `messages/{ar,en}/` entries per [screen](contracts/screen.md). While `nextCursor` remains, show an incomplete-day warning and accessible Load more. Append in order, reset on filter/scope changes and handle retry without suggesting availability. Include accessible uncertainty and conflict recovery.
- [x] T024 Subscribe to `service` and branch-bound `service-appointment` invalidations as specified in the navigation contract. Wire guarded `src/app/c/[slug]/service-appointments/page.tsx` and company-only buffer editor in `src/app/c/[slug]/items/page.tsx`. Implement F `src/app/api/my/service-appointments/navigation/route.ts` using T014, `scopeOf(session)` and a registered scope-aware reader. Implement [navigation](contracts/bookings.md#navigation) in `src/components/appointments/navigation.ts` using `useMyScope`, local invalidation on item save in `src/components/modals/ItemFormModal.tsx`, deletion on the items page, booking changes and remote updates. Pass the flag into `NavScope` in `src/components/layout/{ModuleSidebar,Navbar}.tsx` and `src/components/pospay/TenantShell.tsx`. Keep `src/lib/navigation/module-sidebar.ts` independent of the Q5 permission name. Verify `src/app/c/[slug]/__tests__/layout-tenant-binding.test.tsx` stays green without a layout lookup. Verify rewrite, legacy URLs, company-only generation and [ratchets](contracts/access.md#enforcement-inventories).

## Phase 4 — User Story 2 — Move and release (P1)

**Independent test** — Seed two visits. Verify failed move, valid transfer, late replay and cancellation history from separate sessions.

- [x] T025 [P] Test eligible late confirmation, refused service attribution after transfer or termination and future-only edits, invalid action, stale version, identical East-to-West move replay before/after East revocation, West-only v1/v3 history with hidden East v2 and failure injection in `src/app/api/__tests__/service-appointment-changes.pglite.test.ts`.
- [ ] T026 [P] Add W2, H7 move cases, fixture access revocation and opposite employee moves to `src/lib/appointments/booking/__tests__/booking.pg.test.ts`.
- [x] T027 [P] Test `needsResolution` before and after start, ordinary sale guidance, reason, disconnected v1/v3 snapshots, release and retry interactions in `src/components/appointments/__tests__/BookingActions.test.tsx`.
- [x] T028 Implement `src/lib/appointments/booking/change.ts` and `src/app/api/service-appointments/[id]/{move,status}/route.ts` under [bookings](contracts/bookings.md). Reuse T015 and T021. Publish branch-bound booking invalidation after commit for both sides of a move and for the recorded branch on status changes. Lock both branches in ID order then parent activities `FOR SHARE` per T022. Verify both scopes, destination zone and profile after waits. Recheck the locked profile on confirm/arrive/complete and reject ineligible attribution. Use Q10a clock cutoffs, increment once and verify both branches from adjacent events on move replay before stale checks.
- [x] T029 Implement `src/components/appointments/BookingActions.tsx`, integrate `ServiceAppointments.tsx` and update `messages/{ar,en}/`. Show only permitted scheduling actions and events. Never infer across version gaps. Explain the ordinary sale option for a departed performer. Leave POS unwired. Refresh both affected agenda views.

## Phase 5 — User Story 3 — Protect the calendar (P1)

**Independent test** — Exercise both writer orders with leave, roster replacement, scope changes and existing HR protections. Existing 4.7–4.9 protections must still pass.

- [x] T030 [P] Add overnight, unbound New York leave versus Kuwait in both orders after zone edits, roster preview/write parity, transfer, retroactive HR and existing HR protection cases in `src/lib/appointments/booking/__tests__/calendar.pglite.test.ts`. Compare untouched HR and payroll records. In `src/app/api/__tests__/branches-api.pglite.test.ts` test deactivation against every live and released status, expiry, moved-out visits, other tenants and existing hierarchy guards.
- [ ] T031 [P] Add H1–H3 and H9 in `src/lib/appointments/booking/__tests__/calendar.pg.test.ts` using actual approval, roster, scope and branch PATCH writers. Require both directions and rollback cases.
- [x] T032 Reuse T021 in `src/lib/appointments/booking/calendar.ts` and `src/lib/leave/decisions.ts` before approval debit, including proposed unbound days in the captured zone. In `src/lib/attendance/roster.ts` check projected coverage in shared `evaluate()` for `previewRoster` and `writeRoster` before previewRevision. Recheck under existing user locks on both HR write paths. Return 409 `BOOKING_DEPENDENCY` for booking conflicts. Translate in `messages/{ar,en}/` and affected clients.
- [ ] T033 Serialise scope replacement in `src/app/api/users/[id]/scope/route.ts` before grant edits. Verify T020/T022/T028 waits against `src/app/api/employee-profiles/[id]/route.ts` PUT/DELETE and item PUT. In `src/app/api/branches/[id]/route.ts` take tenant branch `FOR UPDATE` after `lockHierarchy` and before dependency checks. Extend `assertCanDeactivateBranch` in `src/lib/branches/service.ts` with a separate fresh [live booking check](data-model.md#branch-deactivation). Add 409 `BRANCH_HAS_LIVE_BOOKINGS` in `src/lib/branches/errors.ts` and translate in `messages/{ar,en}/`. Verify other eligibility writers from T003. Derive resolution flags in `src/lib/appointments/booking/read.ts` and present them in `src/components/appointments/ServiceAppointments.tsx`.
- [ ] T034 Run H1–H3 and H5–H9, user and branch lock removal controls and `src/lib/{attendance,leave}/__tests__/` regressions. Confirm unchanged payroll facts and existing HR protections. No exposure before integration.

Real PostgreSQL fixtures for T019, T026 and T031 are in `booking.pg.test.ts` and `calendar.pg.test.ts`. T033 lock-wait verification and T034 require a disposable PostgreSQL run by the owner, including the isolated lock-removal controls.

`SALON-410-SCOPE-RACE` is owned by the platform users/scope lane. Enable the skipped `H3/H9 scope waits for booking, rollback=false` test after scope replacement takes `FOR NO KEY UPDATE` on the tenant's actor and target user rows in ascending user ID order before reading or replacing grants. The booking-waits-for-scope direction remains enabled in `calendar.pg.test.ts`.

The PM superseded the provisional T015/T020 lock plan. Booking uses one exclusive transaction advisory key per tenant and affected staff member, in ascending staff ID order before user row locks. Booking reads take item `FOR SHARE` and buffer edits take item `FOR NO KEY UPDATE` before reading defaults. Q7 integration must settle payroll-close coordination with this lock order. The current booking policy remains fail-closed.

## Blocked on owner: Q5/Q7/Q9

Record each dated owner answer in [spec.md](spec.md#open-questions-for-the-owner) and update only its policy contract and acceptance before final plan approval. These are separate dependencies. One answer never grants another. Before final plan approval check all dated answers, PM technical disposition, constitution and cross-artifact analysis. The common integration and release tasks below require all three dispositions.

### Q5 — Booking permission

- [ ] T043 On Q5, test the selected permission, defaults, delegation, explicit denial, disabled module, revocation on replay and navigation, custom-role-only access and explicit overrides for the booking sidebar entry in all shells, plus the existing Selling tab and landing routes, permission discoverability for all six business types, and unchanged legacy rights in `src/lib/auth/__tests__/service-appointments-permission.pglite.test.ts`.
- [ ] T044 Bind T014 to fresh authority in `src/lib/auth/{roles,require-fresh-permission}.ts` and booking `access.ts`. If selected, register `manageServiceAppointments` under selling with owner/manager defaults. Bind the approved permission to the booking sidebar entry in `src/lib/navigation/module-sidebar.ts`. Preserve the existing unrestricted Selling tab and its current landing selection. In `src/components/pospay/TenantShell.tsx` pass the `useEffectivePermissions()` resolver as sixth argument to `isModuleTabVisible`, `getModuleTabHref` and `getModuleSidebar` as in Navbar and ModuleSidebar. Honour module disablement. If reusing `manageAppointments`, resolve module/default access without broadening legacy rights and expose it outside `PERMISSION_CATEGORIES['Restaurant']` so `getCategoriesForBusinessType('salon')` and all eligible types include it. Update `src/app/c/[slug]/settings/role-permissions/page.tsx` and `messages/{ar,en}/`. Repeat authority tests with real permission reads.

### Q7 — Payroll close and bookings

- [ ] T045 On Q7, extend T030/T031 to test approved close outcomes for create, move across months/employees, cancel and status actions with and without linked slips in `src/lib/appointments/booking/__tests__/calendar.pglite.test.ts`. Add H4 and its missing-barrier control to `calendar.pg.test.ts`.
- [ ] T046 Bind the T015 policy in `src/lib/appointments/booking/transaction.ts` to the approved rule. If operational, permit changes irrespective of close. If frozen, apply recorded employee/month coverage and action exceptions under lock. Repeat H4 both ways and `src/app/api/__tests__/payroll-runs-attendance.pglite.test.ts`. Keep 4.8/4.9 protections independent.

### Q9 — User Story 4 — Prepare POS draft (P2)

- [ ] T047 On Q9, record check 13 inclusion or explicit owner exception in `spec.md`, FR-010, SC-005 and `contracts/pos.md`. On deferral omit T035–T038 and verify no action, route or POS import. On inclusion run T035–T038 after US1/US2 with the common access interface. Final authority checks require T044.

**Independent test** — Open and abandon arrived and completed visits. Complete a normal sale separately. No booking-side postings.

- [ ] T035 [P] Test `needsResolution` refusal, arrived/completed access, stale pre-completion versions, invalid states and performer mapping in `src/app/api/__tests__/service-appointment-pos.pglite.test.ts`.
- [ ] T036 [P] Test protected basket, refresh, repeat lines and abandonment in `src/components/pos/__tests__/BookingDraft.test.tsx`.
- [ ] T037 Implement `src/app/api/service-appointments/[id]/pos-draft/route.ts` as F passing `scopeOf(session)` to a `SCOPE_AWARE_LIBRARIES` reader with fresh `createSales` and [handoff](contracts/pos.md) checks. Preserve normal sale processing.
- [ ] T038 Wire `src/components/appointments/BookingActions.tsx`, `src/components/pos/BookingDraft.tsx` and `src/app/c/[slug]/pos/page.tsx`. Translate feedback. Run performer, sales and commission regressions.

### Integration and release — requires Q5, Q7 and Q9 disposition

- [ ] T048 After T034, T044, T046 and the selected Q9 path, verify production bindings and rerun all access, payroll and applicable handoff cases from [quickstart.md](quickstart.md) without interim fixture decisions.

- [ ] T039 Run `e2e/service-appointments.spec.ts` after writing the journey and viewport matrix. Capture all eight cells, keyboard, overflow, touch sizes, slug and subdomain routes and legacy behaviour. Recheck Arabic and English dictionaries.
- [ ] T040 Using approved policies run the [concurrency protocol](quickstart.md#concurrency-protocol) and complete PGlite suites. Reconcile the T003 inventory with executed suites, including all independent journal replay paths regardless of file suffix. Attach 100 W1 outcomes, blocker evidence, negative failures and restored green. Mark unexecuted checks explicitly.
- [ ] T041 Recheck final PM numbering, `drizzle/meta/_journal.json`, snapshot chain, clean generation and ACL diff. Run four `docs/pospay/PIPELINE.md` gates and heavy independent review. Re-run affected checks after fixes.
- [ ] T042 Provide ops the [read-only preflight](plan.md#preflight-and-rollout), owner decisions and Q10b stop conditions. On existing overlaps or invalid candidates stop before startup until separate owner approval and revalidation. Record evidence and separately authorised post-deploy checks in the release report. No production repair without explicit approval.

## Dependencies and execution order

T001–T015 precede stories. US1 supplies time and access to US2/US3. US2 supplies resolution. US1–US3 ship together. Owner answers are recorded before implementation under VII. Q5 and Q7 adapters depend on their respective interfaces. T045 extends T030/T031 after those tests exist. T044 and T046 can be verified independently using fixture outcomes for the other policy. Q9 inclusion adds US4, deferral skips it. T048 verifies the integrated result. T039–T042 follow successful integration. The Q10b stop is independent of all three answers.

## Parallel examples and implementation strategy

T004/T005/T006, T016/T017/T018, T025/T026/T027, T030/T031 and T035/T036 are disjoint test files within their phases. Integrate changes to shared dictionaries, schema, navigation and calendar serially. Follow pipeline authorship and review separation. Only the coordinator commits.

## Task summary

48 proposed tasks. 34 policy-independent tasks in phases 1–5, two tasks each for Q5 and Q7, one Q9 disposition and four inclusion-only tasks, then five shared checks. With Q9 deferred, 44 apply.

## Cross-artifact verification · 2026-12-17

| Requirement | Contract / model and tasks | Acceptance |
|---|---|---|
| FR-001–002 | Access, screen · T003, T013–T014, T017–T018, T022–T024, T043–T044 | SC-001, SC-004 |
| FR-003–005 | Bookings, calendar, service defaults · T015–T023 | SC-001–002 |
| FR-006 | Reservation, partial predicate · T004–T010, T019, T022, T026, T040 | SC-002–003 |
| FR-007 | Calendar · T021, T030–T034, T045–T046 | SC-004 |
| FR-008–009 | Transitions, events, access · T015, T022, T025–T034 | SC-003–004 |
| FR-010 | POS · T047, T035–T038 if included | SC-005 |
| FR-011 | Screen · T018, T023–T024, T027, T029, T032–T033, T038–T039, T044 | SC-005 |
| FR-012 | RLS, grants, cleanup · T003–T005, T008–T015, T017, T022, T041, T048 | SC-004, SC-006 |
| FR-013 | Preflight, upgrade · T001–T002, T003–T004, T007–T010, T041–T042 | SC-006 |
| FR-014 | Quickstart · T005–T006, T010, T019, T026, T031, T034, T040, T045–T046 | SC-002, SC-004 |
