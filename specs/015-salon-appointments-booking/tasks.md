# Tasks: Salon 4.10 — Staff appointments and booking

**Input** [spec](spec.md), [plan](plan.md), [research](research.md), [model](data-model.md), [contracts](contracts/) and [quickstart](quickstart.md). Conditional implementation backlog. No completed tasks.

**Order** — Constitution VII holds implementation at T001. Each test batch records the expected failure before delivery and ends green. [P] means independent files within a ready batch. Expand braces into sibling files. Exercise real persistence. Register each handler and enforcement marker in `src/lib/branches/scope-coverage.ts` when added. Keep legacy guards intact.

## Phase 1 — Setup

- [ ] T001 Record dated owner answers Q1–Q10 in `specs/015-salon-appointments-booking/spec.md`. Update affected contracts, model, plan and tasks. Repeat analysis and obtain PM technical disposition before code.
- [ ] T002 Confirm base, predecessor, PM migration slot, journal and snapshot chain in `drizzle/meta/`. Read `AGENTS.md`, `docs/pospay/PIPELINE.md`, installed Next guides and ui-sdk instructions. Check package evidence against `package-lock.json`.
- [ ] T003 Inventory legacy routes, permissions, scope writers and all journal replay constructors in `src/__tests__/service-appointments-inventory.test.ts`. Include both tenant cleanup paths and negative assertions for legacy deep links.

## Phase 2 — Foundational prerequisites

**Checkpoint** — Replayed database enforces A1 without service locks. No booking screen released.

- [ ] T004 [P] Write empty, upgrade, drift, overlap guard and rollback tests in `src/lib/db/__tests__/service-appointments-migration.pglite.test.ts` using the [migration rehearsal](quickstart.md#2-migration-rehearsal--sc-006).
- [ ] T005 [P] Write two-tenant RLS, CHECK, FK, role and pre/post ACL tests in `src/lib/db/__tests__/service-appointments-rls.pglite.test.ts`. Include direct conflict, reactivation and malformed ranges.
- [ ] T006 [P] Define independent pinned-session fixtures and D1–D3 in `src/lib/appointments/booking/__tests__/booking.pg.test.ts`. Require real app role, blocker observations and nonblocking controls.
- [ ] T007 Register the verified PGlite extension in `src/lib/db/test-support/replay-migrations.ts` and every alternate full-journal constructor found by T003. Preserve cutoff replay and test actual extension installation.
- [ ] T008 Declare four tenant tables, CHECKs, existing enum reuse, references, indexes and constraint documentation in `src/lib/db/schema.ts` per [model](data-model.md).
- [ ] T009 Generate provisional `drizzle/0177_service_appointments.sql` and `drizzle/meta/` entries after PM confirmation. Include owner-run extension, guarded validation, immediate GiST exclusion, forced RLS and new-table ACLs only. Re-run generation to zero changes.
- [ ] T010 Run T004–T006 and prove D1 fails without the exclusion in the isolated fixture. Restore clean replay and capture evidence against `specs/015-salon-appointments-booking/quickstart.md`.
- [ ] T011 Write deletion tests in `src/app/api/account/companies/__tests__/delete-service-appointments.pglite.test.ts` and `src/lib/billing/__tests__/delete-tenant-service-appointments.pglite.test.ts` including absent tables, rollback and neighbour preservation.
- [ ] T012 Implement scoped permanent cleanup in `src/lib/appointments/booking/cleanup.ts`, `src/app/api/account/companies/route.ts` and `src/lib/billing/delete-tenant.ts`. Register tables in `src/lib/branches/scope-coverage.ts`.
- [ ] T013 Write permission and scope fixtures in `src/lib/auth/__tests__/service-appointments-permission.pglite.test.ts` and `src/lib/appointments/booking/test-support/fixtures.ts`. Cover all business types, mixed activities, missing membership, deny, hidden conflicts and retired catalogue.
- [ ] T014 Implement confirmed permission mapping and admin labels in `src/lib/auth/{roles,require-fresh-permission}.ts`, `src/app/c/[slug]/settings/role-permissions/page.tsx` and `messages/{ar,en}/`. Add shared eligibility and actor/subject checks in `src/lib/appointments/booking/{access,enablement}.ts` per [access](contracts/access.md).
- [ ] T015 Implement strict schemas, error mapping, common lock order, audit and keyed receipts in `src/lib/validation/schemas/service-appointments.ts` and `src/lib/appointments/booking/{http,transaction}.ts`. Verify fresh checks and rollback under `app_user`.

## Phase 3 — User Story 1 — Book a service (P1)

**Independent test** — Create and reload with two desks, two staff members and adjacent service intervals. Keep public delivery coupled to US3.

- [ ] T016 [P] Add boundary, aggregation, folds, gaps and zone-change tests in `src/lib/appointments/booking/__tests__/time.test.ts`.
- [ ] T017 [P] Add options, agenda, buffer edits, forged inputs, preview, conflict redaction, retries and cross-tenant cases in `src/app/api/__tests__/service-appointments.pglite.test.ts`.
- [ ] T018 [P] Add agenda, editor, legacy navigation and no-vehicle tests in `src/components/appointments/__tests__/ServiceAppointments.test.tsx` and `src/lib/navigation/__tests__/service-appointments-sidebar.test.ts`.
- [ ] T019 Extend `src/lib/appointments/booking/__tests__/booking.pg.test.ts` with W1 and H5 using distinct operators and real writer calls.
- [ ] T020 Implement tenant time conversion, immutable service snapshots, ordered item locking and buffer revisions in `src/lib/appointments/booking/{time,services}.ts`. Add `src/app/api/service-appointments/buffers/[itemId]/route.ts` with company authority.
- [ ] T021 Implement common preview and save calendar validation in `src/lib/appointments/booking/calendar.ts` using existing roster occurrences and active approved coverage. Include interval and working-date checks from [calendar](contracts/calendar.md).
- [ ] T022 Implement scoped read models and atomic create in `src/lib/appointments/booking/{read,create}.ts`. Check current revision, line totals, named `23P01` and rollback. Wire `src/app/api/service-appointments/route.ts` and `{options,preview,[id]}/route.ts` beneath that directory.
- [ ] T023 Build `src/components/appointments/{ServiceAppointments,BookingEditor,ServiceBufferEditor}.tsx` and `messages/{ar,en}/` entries per [screen](contracts/screen.md). Include accessible uncertainty and conflict recovery.
- [ ] T024 Wire guarded `src/app/c/[slug]/service-appointments/page.tsx` and `src/app/(dashboard)/service-appointments/page.tsx`, company buffer entry and `src/lib/navigation/module-sidebar.ts`. Verify legacy URLs and module control. Do not ship before T034.

## Phase 4 — User Story 2 — Move and release (P1)

**Independent test** — Seed two visits. Verify failed move, valid transfer, late replay and cancellation history from separate sessions.

- [ ] T025 [P] Add lifecycle, invalid action, stale version, transfer, event scope and failure injection tests in `src/app/api/__tests__/service-appointment-changes.pglite.test.ts`.
- [ ] T026 [P] Add W2, role revocation and opposite employee moves to `src/lib/appointments/booking/__tests__/booking.pg.test.ts`.
- [ ] T027 [P] Add reason, history, release and retry interactions in `src/components/appointments/__tests__/BookingActions.test.tsx`.
- [ ] T028 Implement `src/lib/appointments/booking/change.ts` and `src/app/api/service-appointments/[id]/{move,status}/route.ts` under [bookings](contracts/bookings.md). Reuse T015 and T021. Recheck both branches and original receipt scope.
- [ ] T029 Implement `src/components/appointments/BookingActions.tsx`, integrate `ServiceAppointments.tsx` and update `messages/{ar,en}/`. Show only permitted actions and events. Refresh both affected agenda views.

## Phase 5 — User Story 3 — Protect the calendar (P1)

**Independent test** — Exercise both writer orders with leave, roster replacement, scope changes and payroll. Existing 4.7–4.9 protections must still pass.

- [ ] T030 [P] Add overnight, cross-zone leave, transfer, retroactive HR and protected-period cases in `src/lib/appointments/booking/__tests__/calendar.pglite.test.ts`. Compare untouched HR and payroll records.
- [ ] T031 [P] Add H1–H4 in `src/lib/appointments/booking/__tests__/calendar.pg.test.ts` using actual approval, roster, scope and payroll writers. Require both directions and rollback cases.
- [ ] T032 Add projected change checks in `src/lib/appointments/booking/calendar.ts`, `src/lib/leave/decisions.ts` and `src/lib/attendance/roster.ts` after existing user locks. Translate generic dependency errors in `messages/{ar,en}/` and affected attendance/leave clients.
- [ ] T033 Serialise scope replacement in `src/app/api/users/[id]/scope/route.ts` before grant edits. Verify other eligibility writers from T003. Derive resolution flags in `src/lib/appointments/booking/read.ts` and present them in `src/components/appointments/ServiceAppointments.tsx`.
- [ ] T034 Run H1–H5, lock and barrier removal controls and `src/lib/{attendance,leave}/__tests__/` regressions. Verify payroll separation in `src/app/api/__tests__/payroll-runs-attendance.pglite.test.ts`. Block exposure until green.

## Phase 6 — User Story 4 — Prepare POS draft (P2, conditional Q9)

**Independent test** — Open and abandon an arrived booking. Complete a normal sale separately. No booking-side postings.

- [ ] T035 [P] Test draft access, freshness and performer mapping in `src/app/api/__tests__/service-appointment-pos.pglite.test.ts`.
- [ ] T036 [P] Test protected basket, refresh, repeat lines and abandonment in `src/components/pos/__tests__/BookingDraft.test.tsx`.
- [ ] T037 Implement `src/app/api/service-appointments/[id]/pos-draft/route.ts` with scoped `createSales` and [handoff](contracts/pos.md) checks. Preserve normal sale processing.
- [ ] T038 Wire `src/components/appointments/BookingActions.tsx`, `src/components/pos/BookingDraft.tsx` and both `src/app/c/[slug]/pos/page.tsx` and `src/app/(dashboard)/pos/page.tsx`. Translate feedback. Run performer, sales and commission regressions.

## Phase 7 — Cross-cutting verification and release

- [ ] T039 Run `e2e/service-appointments.spec.ts` after writing the journey and viewport matrix. Capture all eight cells, keyboard, overflow, touch sizes and both legacy route families. Recheck Arabic and English dictionaries.
- [ ] T040 Run the [concurrency protocol](quickstart.md#concurrency-protocol) and complete PGlite suites. Attach 100 W1 outcomes, blocker evidence, negative failures and restored green. Mark unexecuted checks explicitly.
- [ ] T041 Recheck final PM numbering, `drizzle/meta/_journal.json`, snapshot chain, clean generation and ACL diff. Run four `docs/pospay/PIPELINE.md` gates and heavy independent review. Re-run affected checks after fixes.
- [ ] T042 Provide ops the [read-only preflight](plan.md#preflight-and-rollout), owner decisions and stop conditions. Record evidence and separately authorised post-deploy checks in the release report. No production repair without explicit approval.

## Dependencies and execution order

T001–T015 precede stories. US1 supplies time and access services to US2 and US3. US2 supplies the resolution flow. US1–US3 form one release boundary. US4 depends on US1 and US2 and a positive Q9 decision. If deferred, amend FR-010, SC-005, tasks and journey acceptance before approval. T039–T042 follow all approved stories.

## Parallel examples and implementation strategy

T004/T005/T006, T016/T017/T018, T025/T026/T027, T030/T031 and T035/T036 are disjoint test files within their phases. Integrate changes to shared dictionaries, schema, navigation and calendar serially. Follow pipeline authorship and review separation. Only the coordinator commits.

## Task summary

42 proposed tasks including four conditional POS tasks. Setup 3, foundation 12, US1 9, US2 5, US3 5, US4 4, verification 4.

## Cross-artifact verification · 2026-12-17

| Requirement | Contract / model and tasks | Acceptance |
|---|---|---|
| FR-001–002 | Access, screen · T003, T013–T014, T017–T018, T022–T024 | SC-001, SC-004 |
| FR-003–005 | Bookings, calendar, service defaults · T015–T023 | SC-001–002 |
| FR-006 | Reservation, partial predicate · T004–T010, T019, T022, T026, T040 | SC-002–003 |
| FR-007 | Calendar · T021, T030–T034 | SC-004 |
| FR-008–009 | Transitions, events, access · T015, T025–T034 | SC-003–004 |
| FR-010 | POS · T035–T038 | SC-005 |
| FR-011 | Screen · T018, T023–T024, T027, T029, T032–T033, T038–T039 | SC-005 |
| FR-012 | RLS, grants, cleanup · T003–T005, T008–T015, T041 | SC-004, SC-006 |
| FR-013 | Preflight, upgrade · T001–T002, T004, T007–T010, T041–T042 | SC-006 |
| FR-014 | Quickstart · T005–T006, T010, T019, T026, T031, T034, T040 | SC-002, SC-004 |
