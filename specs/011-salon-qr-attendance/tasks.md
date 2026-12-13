---
description: "Test-first implementation tasks for Salon 4.7 QR Attendance"
---

# Tasks: Salon 4.7 — QR Attendance

**Input**: `specs/011-salon-qr-attendance/`  
**Branch**: `feat/salon-4-7`  
**Review tier**: HEAVY  
**Constitution**: POSPAY_NEW 1.1.1  
**Migration**: M-47 (number assigned by PM)

**Prerequisites**: `spec.md`, `plan.md`, `research.md`, `data-model.md`, `quickstart.md`, `contracts/`

**Tests**: Mandatory. Write and execute failing tests before implementing their corresponding behavior. Never weaken, remove or skip tests to obtain a passing run.

**Organization**: Five independently verifiable user stories, shared foundations and final acceptance gates.

## Format

- `[P]` identifies tasks eligible for concurrent execution after their prerequisites.
- `[US1]` through `[US5]` identify user stories.
- Paths are repository-relative.
- `<PM-number>` is the sole intentional migration filename placeholder.
- `data-model.md` citations refer to `specs/011-salon-qr-attendance/data-model.md`.
- A phase checkpoint requires applicable tests to pass before dependent implementation proceeds.

## Phase 1 — Setup

**Purpose**: Establish implementation conventions, test fixtures and dependency approval evidence.

- [ ] T001 Read `.specify/memory/constitution.md`, `docs/pospay/PIPELINE.md`, `AGENTS.md`, `.agents/skills/ui-sdk/SKILL.md`, `node_modules/@ui-sdk/react/docs/llms.txt`, `node_modules/@ui-sdk/react/docs/core.md`, `node_modules/@ui-sdk/react/docs/rendering.md` and applicable guides under `node_modules/next/dist/docs/` before implementation.
- [ ] T002 [P] Verify `jsqr@1.4.0` package metadata, distributed Apache-2.0 license and notice requirements against `specs/011-salon-qr-attendance/research.md` §11. Establish the expected checks for `package.json` and `package-lock.json` without adding the runtime yet.
- [ ] T003 [P] Establish isolated two-tenant fixtures, current and inactive identity combinations, authorized branches, controlled time and ephemeral signing fixtures in `src/lib/attendance/test-support/fixtures.ts` using `src/lib/db/test-support/replay-migrations.ts`.

**Checkpoint**: Repository guidance reviewed, dependency decision recorded, test fixtures available.

## Phase 2 — Foundational Prerequisites

**Purpose**: Establish shared persistence, authorization, issuance primitives and lifecycle protection.

### Tests first

- [ ] T004 [P] Write failing from-empty migration, four-table catalog, checks, indexes, nullability, default and foreign-key tests in `src/lib/db/__tests__/attendance-migration.pglite.test.ts`.
- [ ] T005 [P] Write failing application-role RLS, two-tenant read/write, missing-context, composite-reference and unchanged-platform-grant tests in `src/lib/db/__tests__/attendance-rls.pglite.test.ts`.
- [ ] T006 [P] Write failing default-role, custom-role, override precedence, fresh permission and owner behavior tests in `src/lib/auth/__tests__/attendance-permission.pglite.test.ts`.
- [ ] T007 [P] Write failing existing-local-identity, membership ambiguity, active profile, mixed-business, activity/direct grants, empty scope and refreshed-scope tests in `src/app/api/__tests__/attendance-access.pglite.test.ts`.
- [ ] T008 [P] Write failing claim, encoding, signature, boundary, duration, retired-key, revoked-key and unavailable-configuration tests in `src/lib/attendance/__tests__/token.test.ts`.
- [ ] T009 [P] Write failing aligned window, shared display, all six duration changes, clock regression, exact expiry and inherited-setting tests in `src/lib/attendance/__tests__/windows.pglite.test.ts`.
- [ ] T010 [P] Write failing atomic limit, actor separation, tenant isolation, period reset, refusal persistence, `429`, `Retry-After` and fail-closed tests in `src/lib/attendance/__tests__/rate-limit.pglite.test.ts`.
- [ ] T011 [P] Write failing normal-trigger two-tenant deletion and foreign-key ordering tests in `src/lib/billing/__tests__/delete-tenant-attendance.pglite.test.ts`, preserving the existing billing safeguards.
- [ ] T012 [P] Write failing positive table and handler inventory expectations in `src/__tests__/attendance-inventory.test.ts` against `src/lib/branches/scope-coverage.ts` and existing tenant exemption boundaries.
- [ ] T013 Execute T004–T012 with `npx jest --maxWorkers=2 --runTestsByPath` using the exact test paths above. Record expected missing-feature failures before implementation in `specs/011-salon-qr-attendance/quickstart.md` verification evidence.

### Implementation

- [ ] T014 Implement the interval schema, composite references, complete endpoint consistency checks and indexes in `src/lib/db/schema.ts` from `data-model.md` §2 for `attendance_records.id`, `attendance_records.tenant_id`, `attendance_records.user_id`, `attendance_records.branch_id`, `attendance_records.clock_in_at`, `attendance_records.clock_in_timezone`, `attendance_records.clock_in_local_date`, `attendance_records.clock_in_local_time`, `attendance_records.clock_in_offset_minutes`, `attendance_records.clock_out_at`, `attendance_records.clock_out_timezone`, `attendance_records.clock_out_local_date`, `attendance_records.clock_out_local_time`, `attendance_records.clock_out_offset_minutes`.
- [ ] T015 Implement immutable consumption schema, composite interval relationship, personal uniqueness, endpoint uniqueness and checks in `src/lib/db/schema.ts` from `data-model.md` §3 for `attendance_window_consumptions.id`, `attendance_window_consumptions.tenant_id`, `attendance_window_consumptions.user_id`, `attendance_window_consumptions.branch_id`, `attendance_window_consumptions.attendance_id`, `attendance_window_consumptions.action`, `attendance_window_consumptions.occurred_at`, `attendance_window_consumptions.window_start`, `attendance_window_consumptions.window_end`, `attendance_window_consumptions.window_seconds`, `attendance_window_consumptions.signing_key_id`, `attendance_window_consumptions.token_version`. Depends on T014.
- [ ] T016 Implement configuration and branch-window coordination schema in `src/lib/db/schema.ts` from `data-model.md` §4 for `attendance_qr_settings.id`, `attendance_qr_settings.tenant_id`, `attendance_qr_settings.branch_id`, `attendance_qr_settings.rotation_seconds`, `attendance_qr_settings.current_window_start`, `attendance_qr_settings.current_window_seconds`, `attendance_qr_settings.updated_by`, `attendance_qr_settings.updated_at`. Serialize after T015.
- [ ] T017 Implement tenant-owned rate counter schema and compound primary key in `src/lib/db/schema.ts` from `data-model.md` §5 for `attendance_rate_limits.tenant_id`, `attendance_rate_limits.user_id`, `attendance_rate_limits.category`, `attendance_rate_limits.window_started_at`, `attendance_rate_limits.attempts`. Serialize after T016.
- [ ] T018 Create migration M-47 **number assigned by PM** in `drizzle/<PM-number>_salon_qr_attendance.sql`, update `drizzle/meta/_journal.json` and generate `drizzle/meta/<PM-number>_snapshot.json`. Apply `data-model.md` §§2–7 and §11, standard RLS, grants, revocations, contiguous numbering and increasing `when`. No backfill or migration-local transaction. Depends on T014–T017.
- [ ] T019 [P] Add `displayAttendanceQr` defaults, labels and categories in `src/lib/auth/roles.ts`, preserving fresh permission compatibility in `src/lib/auth/require-fresh-permission.ts` and company/custom-role override behavior. Implement translated permission labels in `messages/ar/settings.json` and `messages/en/settings.json`.
- [ ] T020 [P] Implement existing-local-user resolution and current authorization in `src/lib/attendance/access.ts` from `data-model.md` §1 for `users.id`, `users.tenant_id`, `users.account_id`, `users.is_active`, `users.role`, `users.custom_role_id`, `users.access_mode`, `account_tenants.id`, `account_tenants.tenant_id`, `account_tenants.account_id`, `account_tenants.is_active`, `employee_profiles.tenant_id`, `employee_profiles.user_id`, `employee_profiles.employment_status`, `activities.id`, `activities.tenant_id`, `activities.business_type`, `activities.is_active`, `branches.id`, `branches.tenant_id`, `branches.activity_id`, `branches.is_active`. Reuse `src/lib/branches/scope.ts` without provisioning or cached authorization decisions.
- [ ] T021 [P] Implement dedicated server-only signing, strict token decoding, canonical serialization, bounded key lifecycle and signature verification in `src/lib/attendance/token.ts` according to `specs/011-salon-qr-attendance/research.md` §5.
- [ ] T022 [P] Implement atomic admission counters in `src/lib/attendance/rate-limit.ts` from `data-model.md` §5 for `attendance_rate_limits.tenant_id`, `attendance_rate_limits.user_id`, `attendance_rate_limits.category`, `attendance_rate_limits.window_started_at`, `attendance_rate_limits.attempts`. Preserve separate transaction commits and existing platform grants. Depends on T018.
- [ ] T023 [P] Implement locked tenant-then-branch resolution, authoritative time, inherited configuration, stable boundaries and signed-duration validation in `src/lib/attendance/windows.ts` from `data-model.md` §4 for `attendance_qr_settings.tenant_id`, `attendance_qr_settings.branch_id`, `attendance_qr_settings.rotation_seconds`, `attendance_qr_settings.current_window_start`, `attendance_qr_settings.current_window_seconds`. Depends on T018.
- [ ] T024 [P] Extend `src/lib/billing/delete-tenant.ts` using `data-model.md` §10 for retry, counter, consumption, interval, settings and required HR dependency ordering. Preserve the existing transaction, payment safeguards and unrelated tenants. Depends on T018.
- [ ] T025 [P] Register attendance table classifications in `src/lib/branches/scope-coverage.ts` according to `data-model.md` §8. Preserve `src/__tests__/fixtures/tenant-isolation-allowlist.json` exemption boundaries. Register each handler when its route exists.
- [ ] T026 Execute foundational persistence, permission, token, limiter and window suites from T004–T011. Execute the table portion of `src/__tests__/attendance-inventory.test.ts` and the existing grant suite `src/lib/db/__tests__/app-user-grants.pglite.test.ts`. Record deletion dependencies separately if inherited failures remain.

**Checkpoint**: Shared primitives and persistence tests pass. Handler-level inventory assertions complete as their routes are introduced. An unresolved full-deletion failure remains a release blocker for SC-010.

## Phase 3 — User Story 1: Clock In (Priority: P1)

**Goal**: An eligible employee can complete one deliberate scanned Clock In.

**Independent test**: Seed the issued branch window and authenticated employee. Verify one open interval and one consumption without an operational display or POS shift.

### Tests first

- [ ] T027 [P] [US1] Write failing Clock In contract tests in `src/app/api/__tests__/attendance-clock.pglite.test.ts` covering `contracts/clock.md`, strict fields, eligibility, invalid challenges, branch mismatch, no-store responses and independent employees.
- [ ] T028 [P] [US1] Write failing interval, same-window uniqueness, open-state, local evidence and rollback tests in `src/lib/attendance/__tests__/clock.pglite.test.ts`.
- [ ] T029 [P] [US1] Write failing personal-read contract tests in `src/app/api/__tests__/attendance-history.pglite.test.ts` for `contracts/personal-history.md`, eligible branch selection, current open interval, personal filtering and assistance responses.
- [ ] T030 [P] [US1] Write failing explicit-intent, branch confirmation, camera lifecycle, denied/unavailable recovery, offline and duplicate callback tests in `src/components/attendance/__tests__/AttendanceScanner.test.tsx`.
- [ ] T031 [P] [US1] Write failing native detector, unsupported QR format, native error, iOS-compatible fallback, decoder failure and no-manual-entry tests in `src/components/attendance/__tests__/AttendanceDecoder.test.tsx`.
- [ ] T032 [P] [US1] Write failing dependency pin, import isolation, eager-import and production chunk ownership checks in `src/__tests__/attendance-bundle.test.ts` against `package.json`, `package-lock.json` and `scripts/check-attendance-bundle.mjs`.
- [ ] T033 [US1] Run T027–T032 with `npx jest --maxWorkers=2 --runTestsByPath` and establish expected failing assertions before implementing US1.

### Implementation

- [ ] T034 [US1] Add exactly `jsqr@1.4.0` to `package.json` and `package-lock.json`. Verify `node_modules/jsqr/package.json` and `node_modules/jsqr/LICENSE` against `specs/011-salon-qr-attendance/research.md` §11. Preserve applicable notices.
- [ ] T035 [P] [US1] Implement strict Clock In and Clock Out request schemas and personal-read parameter rejection in `src/lib/validation/schemas/attendance.ts` according to `specs/011-salon-qr-attendance/contracts/clock.md` and `specs/011-salon-qr-attendance/contracts/personal-history.md`.
- [ ] T036 [P] [US1] Implement self-only status, authorized options, latest authorized action and protected open-state lookup in `src/lib/attendance/history.ts` using `data-model.md` §§1–3 for `branches.name`, `branches.name_ar`, `branches.code`, `attendance_records.id`, `attendance_records.tenant_id`, `attendance_records.user_id`, `attendance_records.branch_id`, `attendance_records.clock_in_at`, `attendance_records.clock_out_at`, `attendance_window_consumptions.occurred_at`, `attendance_window_consumptions.action`.
- [ ] T037 [US1] Implement `GET /api/my/attendance` in `src/app/api/my/attendance/route.ts`, including tenant wrapper, current eligibility, strict request handling and `private, no-store`. Register the `F` disposition in `src/lib/branches/scope-coverage.ts`. Depends on T035–T036.
- [ ] T038 [US1] Implement Clock In transaction, station 1.10 reservation, authorized replay callback, user serialization, branch-window validation, endpoint construction and atomic consumption in `src/lib/attendance/clock.ts` using `data-model.md` §§2–3 and §9, including `tenants.id`, `tenants.timezone`, `branches.timezone`, `attendance_records.clock_in_at`, `attendance_records.clock_in_timezone`, `attendance_records.clock_in_local_date`, `attendance_records.clock_in_local_time`, `attendance_records.clock_in_offset_minutes` and `attendance_window_consumptions.occurred_at`.
- [ ] T039 [US1] Implement `POST /api/attendance/clock` Clock In handling in `src/app/api/attendance/clock/route.ts`, including strict parsing, independent allowance, domain mapping, no-store responses and rollback-safe conflict handling. Register the `B` disposition in `src/lib/branches/scope-coverage.ts`. Depends on T035 and T038.
- [ ] T040 [P] [US1] Implement camera lifecycle and first-result-only detection in `src/components/attendance/AttendanceScanner.tsx`. Prefer native QR detection and dynamically import `jsqr` only inside active fallback. Provide localized failure hooks and prohibit manual entry, pasted input and image upload. Depends on T034.
- [ ] T041 [P] [US1] Implement module-to-chunk verification in `scripts/check-attendance-bundle.mjs`. Use repository-compatible local production analysis in `next.config.ts` only where required. Fail on missing evidence, eager decoder inclusion or initial chunk inclusion. Depends on T034.
- [ ] T042 [P] [US1] Add Arabic and English attendance, Clock In, camera, decoder, branch and failure translations in `messages/ar/staff.json` and `messages/en/staff.json`.
- [ ] T043 [US1] Integrate authenticated status loading, branch confirmation, deliberate Clock In, volatile action key, scanner and authoritative confirmation in `src/app/c/[slug]/attendance/page.tsx`. Depends on T037, T039, T040 and T042.
- [ ] T044 [US1] Run T027–T032 and validate the seeded Clock In journey using `specs/011-salon-qr-attendance/quickstart.md` §§5, 8 and 12. Verify no POS or cashier dependency.

**Checkpoint**: US1 can be demonstrated using an issued QR fixture. Native and fallback scanning have separate test evidence.

## Phase 4 — User Story 2: Clock Out (Priority: P1)

**Goal**: Close exactly the expected interval at its original branch.

**Independent test**: Seed a prior open interval and a later current window. Verify exactly one closure with unchanged start evidence.

### Tests first

- [ ] T045 [P] [US2] Write failing Clock Out contract tests for mandatory expected ID, stale ID, other employee ID, another branch, closed interval and no open interval in `src/app/api/__tests__/attendance-clock-out.pglite.test.ts`.
- [ ] T046 [P] [US2] Write failing conditional closure, same-window refusal, negative chronology, midnight, timezone changes, daylight-saving and multiple-interval tests in `src/lib/attendance/__tests__/clock-out.pglite.test.ts`.
- [ ] T047 [P] [US2] Write failing UI tests for explicit Clock Out, expected ID propagation, authoritative end confirmation and prevention of opposite-action toggling in `src/components/attendance/__tests__/AttendanceClockOut.test.tsx`.
- [ ] T048 [US2] Execute T045–T047 using `npx jest --maxWorkers=2 --runTestsByPath` and verify expected failures before Clock Out implementation.

### Implementation

- [ ] T049 [US2] Implement expected-interval locking and tenant/user/branch/open conditional closure in `src/lib/attendance/clock.ts` from `data-model.md` §2 for `attendance_records.id`, `attendance_records.tenant_id`, `attendance_records.user_id`, `attendance_records.branch_id`, `attendance_records.clock_out_at`, `attendance_records.clock_out_timezone`, `attendance_records.clock_out_local_date`, `attendance_records.clock_out_local_time`, `attendance_records.clock_out_offset_minutes`, and §3 for `attendance_window_consumptions.attendance_id`, `attendance_window_consumptions.action`, `attendance_window_consumptions.occurred_at`.
- [ ] T050 [US2] Enable Clock Out response handling and stable stale-target, missing-interval, wrong-branch and consumption conflicts in `src/app/api/attendance/clock/route.ts` according to `specs/011-salon-qr-attendance/contracts/clock.md`. Depends on T049.
- [ ] T051 [P] [US2] Add Clock Out, changed attendance, missing attendance and calendar confirmation translations in `messages/ar/staff.json` and `messages/en/staff.json`.
- [ ] T052 [US2] Integrate expected open ID, original branch restriction, explicit Clock Out and end confirmation in `src/app/c/[slug]/attendance/page.tsx` and `src/components/attendance/AttendanceScanner.tsx`. Depends on T050–T051.
- [ ] T053 [US2] Run T045–T047 and the US1 regression paths defined in T027–T031. Verify `specs/011-salon-qr-attendance/quickstart.md` §§8 and 11.

**Checkpoint**: Seeded intervals close once. Previous evidence remains unchanged, including overnight intervals.

## Phase 5 — User Story 3: Display and Configure QR (Priority: P1)

**Goal**: Authorized operators can configure rotation and present automatic branch challenges.

**Independent test**: Use an operator without an employee profile and controlled windows. Verify authorization, presentation, expiry and settings independently of attendance writes.

### Tests first

- [ ] T054 [P] [US3] Write failing issuance contract tests for `contracts/display-token.md` in `src/app/api/__tests__/attendance-display-token.pglite.test.ts`, including current permission, scope, inactive hierarchy, signing failure, shared windows, throttling and no-store.
- [ ] T055 [P] [US3] Write failing GET/PUT contract tests for `contracts/settings.md` in `src/app/api/__tests__/attendance-settings.pglite.test.ts`, including exact numeric validation, inheritance, scoped edits, unchanged PUT and atomic audit.
- [ ] T056 [P] [US3] Write failing countdown, automatic rotation, branch switch, delayed response, authorization loss, screen privacy and expiry tests in `src/components/attendance/__tests__/AttendanceDisplay.test.tsx`.
- [ ] T057 [P] [US3] Write failing default, branch override, inheritance, operator capability and localized configuration tests in `src/components/attendance/__tests__/AttendanceRotationSettings.test.tsx`.
- [ ] T058 [P] [US3] Extend `src/lib/attendance/__tests__/windows.pglite.test.ts` with complete six-change and 20-window-per-duration acceptance assertions using independent displays.
- [ ] T059 [US3] Execute T054–T058 using `npx jest --maxWorkers=2 --runTestsByPath`. Confirm expected contract and interface failures.

### Implementation

- [ ] T060 [US3] Add strict display-token and configuration request schemas in `src/lib/validation/schemas/attendance.ts`, including exact rotation literals, tenant/branch discrimination, inheritance exclusion and unknown-field rejection.
- [ ] T061 [US3] Implement authorized GET, tenant default update, branch override, inheritance, stable active windows and transactional change audit in `src/lib/attendance/settings.ts` from `data-model.md` §4 for `attendance_qr_settings.id`, `attendance_qr_settings.tenant_id`, `attendance_qr_settings.branch_id`, `attendance_qr_settings.rotation_seconds`, `attendance_qr_settings.current_window_start`, `attendance_qr_settings.current_window_seconds`, `attendance_qr_settings.updated_by`, `attendance_qr_settings.updated_at`.
- [ ] T062 [US3] Implement `GET` and `PUT` in `src/app/api/attendance/settings/route.ts` with fresh permission, scoped filtering, company-only tenant edits, write throttling and no-store. Register `F` and `B` dispositions in `src/lib/branches/scope-coverage.ts`. Depends on T060–T061.
- [ ] T063 [US3] Implement `POST /api/attendance/display-token` in `src/app/api/attendance/display-token/route.ts` with fresh permission, issuance allowance, authoritative window coordination and signing. Register `B` in `src/lib/branches/scope-coverage.ts`. Serialize inventory edits after T062.
- [ ] T064 [P] [US3] Implement local `bwip-js/browser` canvas rendering, conservative countdown, refresh, visibility revalidation, stale-response cancellation and safe clearing in `src/components/attendance/AttendanceDisplay.tsx`.
- [ ] T065 [P] [US3] Implement operator-only tenant and branch configuration controls with existing ui-sdk conventions in `src/components/attendance/AttendanceRotationSettings.tsx`.
- [ ] T066 [P] [US3] Add translated presentation, configuration, inheritance, countdown, unavailable state and operator capability labels in `messages/ar/staff.json`, `messages/en/staff.json`, `messages/ar/settings.json` and `messages/en/settings.json`.
- [ ] T067 [US3] Integrate operator setup and attended presentation in `src/app/c/[slug]/attendance/display/page.tsx` and `src/app/c/[slug]/layout.tsx`. Preserve authenticated providers, company and subscription checks while suppressing unrelated visible controls. Depends on T062–T066.
- [ ] T068 [US3] Verify the existing permission-management interface in `src/app/c/[slug]/settings/role-permissions/page.tsx` and existing APIs `src/app/api/role-permissions/route.ts`, `src/app/api/custom-roles/route.ts` and `src/app/api/custom-roles/[id]/route.ts`. Apply only the integration changes required for `displayAttendanceQr`.
- [ ] T069 [US3] Run T054–T058 and `src/__tests__/attendance-inventory.test.ts`. Validate `specs/011-salon-qr-attendance/quickstart.md` §§5–7.

**Checkpoint**: The three P1 stories form an integrated QR attendance workflow. This checkpoint is not release authorization.

## Phase 6 — User Story 4: Interrupted and Repeated Scan Recovery (Priority: P2)

**Goal**: Recover committed results and prevent duplicate or unintended transitions.

**Independent test**: Suppress a successful response, retry it after expiry and verify original evidence and current status without another transition.

### Tests first

- [ ] T070 [P] [US4] Write failing retained-key, absent-key, changed-request, expired retry, revoked membership/profile/scope, stored-resource authorization and retention cleanup tests in `src/app/api/__tests__/attendance-replay.pglite.test.ts`.
- [ ] T071 [P] [US4] Extend `src/lib/attendance/__tests__/clock.pglite.test.ts` with failure injection after each mutation stage and successful reservation completion before commit.
- [ ] T072 [P] [US4] Write independent-connection race tests in `src/lib/attendance/__tests__/clock-concurrency.pg.test.ts` for competing transitions, cross-branch opens, stale closures, shared issuance, configuration changes, idempotent submissions and atomic counters. Use disposable local PostgreSQL only for genuine concurrency races.
- [ ] T073 [P] [US4] Write failing lost-response, identical retry, explicit refresh, volatile-state disposal, duplicate callback and offline recovery tests in `src/components/attendance/__tests__/AttendanceRecovery.test.tsx`.
- [ ] T074 [US4] Run T070–T073 using `npx jest --maxWorkers=2 --runTestsByPath`. Establish failures for remaining recovery behavior and preserve passing foundational protections.

### Implementation

- [ ] T075 [US4] Complete retained-result authorization and rollback behavior in `src/lib/attendance/clock.ts` and `src/app/api/attendance/clock/route.ts` using `src/lib/idempotency/server.ts`. Preserve `attendance.clock.v1`, stored branch/resource checks, request fingerprinting and replay headers.
- [ ] T076 [US4] Implement volatile request retention, original-key retry, uncertainty, recovered-response indication, authenticated status refresh and cleanup in `src/app/c/[slug]/attendance/page.tsx` and `src/components/attendance/AttendanceScanner.tsx`.
- [ ] T077 [P] [US4] Add translated uncertain outcome, recovered action, retry, consumed-window, conflict and rate-limit states in `messages/ar/staff.json` and `messages/en/staff.json`.
- [ ] T078 [US4] Run T070–T073, execute at least 100 repeated/concurrent trials and the 30-employee shared-network scenario in `specs/011-salon-qr-attendance/quickstart.md` §§9–10. Record actual outcomes and any race-specific corrective changes.

**Checkpoint**: Recovery produces no duplicate transitions, unauthorized result disclosure or offline queueing.

## Phase 7 — User Story 5: Personal Attendance Status (Priority: P2)

**Goal**: Present the employee's current state and latest authorized action safely.

**Independent test**: Seed two companies and several employees with accessible, inaccessible and closed attendance. Verify personal status without executing a clock action.

### Tests first

- [ ] T079 [P] [US5] Extend `src/app/api/__tests__/attendance-history.pglite.test.ts` with colleague isolation, latest visible action, revoked branch, inactive activity, empty scope, unresolved scope and preserved local-evidence cases.
- [ ] T080 [P] [US5] Write failing loading, open, closed, empty, assistance-required, translated status and formatting tests in `src/components/attendance/__tests__/AttendanceStatus.test.tsx`.
- [ ] T081 [P] [US5] Write failing navigation tests in `src/lib/navigation/__tests__/module-sidebar-scope.test.ts` for independent attendance access, display visibility and absence of payroll prerequisites.
- [ ] T082 [US5] Run T079–T081 using `npx jest --maxWorkers=2 --runTestsByPath` before implementing the dedicated personal presentation.

### Implementation

- [ ] T083 [US5] Complete historical endpoint selection, visibility and assistance redaction in `src/lib/attendance/history.ts` and `src/app/api/my/attendance/route.ts` from `data-model.md` §§2–3, preserving `attendance_records.clock_in_local_date`, `attendance_records.clock_in_local_time`, `attendance_records.clock_in_timezone`, `attendance_records.clock_in_offset_minutes`, `attendance_records.clock_out_local_date`, `attendance_records.clock_out_local_time`, `attendance_records.clock_out_timezone`, `attendance_records.clock_out_offset_minutes`, `attendance_window_consumptions.occurred_at` and `attendance_window_consumptions.id`.
- [ ] T084 [P] [US5] Implement `src/components/attendance/AttendanceStatus.tsx` with personal status, latest authorized action, assistance and refresh behavior using `src/i18n/formatting.ts` and existing ui-sdk conventions.
- [ ] T085 [P] [US5] Add personal status, assistance, navigation and latest-action translations in `messages/ar/staff.json`, `messages/en/staff.json`, `messages/ar/nav.json` and `messages/en/nav.json`.
- [ ] T086 [US5] Integrate personal status and independent attendance navigation in `src/app/c/[slug]/attendance/page.tsx`, `src/app/c/[slug]/dashboard/page.tsx` and `src/lib/navigation/module-sidebar.ts`. Preserve existing permissions on unrelated screens. Depends on T083–T085.
- [ ] T087 [US5] Run T079–T081 and the personal contract suite from T029. Validate self-only history, assistance, current branch filtering and historical evidence against `specs/011-salon-qr-attendance/contracts/personal-history.md`.

**Checkpoint**: Personal status is independently usable and cannot expose colleagues or inaccessible branch evidence.

## Phase 8 — Polish, Cross-Cutting Verification and Release Gates

**Purpose**: Complete privacy, financial regression, responsive, browser, migration and delivery evidence.

### Cross-cutting tests first

- [ ] T088 [P] Write failing sanitized diagnostic, token omission, response cache, error-report and camera-data privacy assertions in `src/lib/attendance/__tests__/privacy.test.ts`.
- [ ] T089 [P] Write two-tenant financial and HR regression tests in `src/lib/attendance/__tests__/attendance-regression.pglite.test.ts` covering POS opening/closing entries, sales, refunds, cash, commissions, salary slips, payroll and leave.
- [ ] T090 [P] Write browser tests in `e2e/tests/attendance/salon-qr-attendance.spec.ts` for native and deferred scanning, camera recovery, interrupted submissions, display privacy, responsive behavior and production network loading.
- [ ] T091 Run T088–T090 against the integrated feature. Confirm missing privacy or browser behavior before corrective implementation. Preserve existing passing regression assertions.

### Integration and verification

- [ ] T092 Implement sanitized diagnostic classification in `src/lib/attendance/diagnostics.ts` and integrate with `src/app/api/attendance/clock/route.ts`, `src/app/api/attendance/display-token/route.ts` and `src/app/api/attendance/settings/route.ts`. Verify `src/app/api/my/attendance/route.ts` also preserves response privacy.
- [ ] T093 Verify `src/lib/branches/scope-coverage.ts`, `src/__tests__/attendance-inventory.test.ts`, `src/__tests__/branch-scope-ratchet.test.ts`, `src/__tests__/tenant-isolation-inventory.test.ts` and `src/__tests__/rls-coverage.test.ts`. Preserve every existing exemption and ratchet requirement.
- [ ] T094 Verify `src/lib/db/schema.ts`, `drizzle/meta/_journal.json`, `drizzle/<PM-number>_salon_qr_attendance.sql` and `drizzle/meta/<PM-number>_snapshot.json` against `src/lib/db/__tests__/schema-catalog.pglite.test.ts`, `src/lib/db/__tests__/schema-indexes.pglite.test.ts`, `src/lib/db/__tests__/schema-nullability.pglite.test.ts` and `src/lib/db/__tests__/app-user-grants.pglite.test.ts`. Verify clean `npm run db:generate` output without database mutation.
- [ ] T095 Verify complete normal-trigger tenant deletion in `src/lib/billing/__tests__/delete-tenant-attendance.pglite.test.ts` and preserve `src/lib/billing/__tests__/delete-tenant-salon-commissions.pglite.test.ts`. Do not claim SC-010 from a trigger-disabled diagnostic fixture.
- [ ] T096 Run `npm run build` followed by `node scripts/check-attendance-bundle.mjs`. Verify positive module ownership and zero initial `jsqr` inclusion using `scripts/check-attendance-bundle.mjs` and `src/__tests__/attendance-bundle.test.ts`.
- [ ] T097 Execute `e2e/tests/attendance/salon-qr-attendance.spec.ts`, verify actual native-capable and iOS Safari camera behavior, measure SC-001 independently for both actions, and record all changed-screen checks from `specs/011-salon-qr-attendance/quickstart.md` §§12–14.
- [ ] T098 Run every affected Jest path using `npx jest --maxWorkers=2 --runTestsByPath` according to the targeted gate batches below, including `src/lib/attendance/__tests__/attendance-regression.pglite.test.ts` and `src/lib/attendance/__tests__/privacy.test.ts`. Preserve individual failure and rerun evidence.
- [ ] T099 Run `npx tsc --noEmit --incremental false -p .` against `tsconfig.json` and `npx eslint .` using the repository lint configuration. Require successful TypeScript validation and zero ESLint errors.
- [ ] T100 Run `npm run validate:migrations` against `drizzle/meta/_journal.json` and the full constitutional `npx jest --ci` using `jest.config.js`. Document any isolated load-only reruns without weakening coverage.
- [ ] T101 Reconcile all acceptance evidence against `specs/011-salon-qr-attendance/quickstart.md`. Prepare the PR body with `New dependencies`, exact pin, installed license evidence, bundle evidence, migration number, data-change disclosure and remaining limitations. Follow `docs/pospay/PIPELINE.md` HEAVY review, independent reviewer-family, local round and GitHub bot requirements. Lead commits, PM merges, ops verifies after merge.

**Checkpoint**: Every release acceptance criterion has actual evidence. No unresolved mandatory test, migration, bundle, isolation, deletion or review gate remains.

## Dependencies and Execution Order

### Phase dependencies

| Phase | Prerequisites |
|---|---|
| Setup | Existing repository checkout |
| Foundation | T001–T003 |
| US1 | Foundation, with route inventory assertions completed as routes are added |
| US2 | US1 shared transaction and scanner implementation |
| US3 | Foundation and shared validation conventions |
| US4 | US1 and US2 transitions, US3 for integrated issuance races |
| US5 | US1 personal-read service, US2 status semantics |
| Polish | All five stories |

### Blocking dependencies

- T018 requires the PM's migration assignment.
- T015 follows T014 because consumption references the interval.
- T014–T017 modify the same schema file sequentially.
- T019 completes before protected display integration.
- T020 supplies current eligibility and scope to every protected operation.
- T021–T023 supply signing, counters and authoritative windows.
- T024 and T095 require complete lifecycle handling.
- T037 supplies branch options and the expected ID required by Clock Out.
- T039, T062 and T063 update the shared handler inventory sequentially.
- T034 precedes decoder runtime implementation.
- T041 precedes final production bundle verification.
- T096 requires a successful production build.
- T101 requires completion of all mandatory verification gates.

### Parallel opportunities

| Group | Eligible tasks |
|---|---|
| Setup | T002 and T003 |
| Foundational tests | T004–T012 |
| Foundation implementation | T019–T025 after their individual prerequisites |
| US1 tests | T027–T032 |
| US1 implementation | T035, T036, T040, T041 and T042 where prerequisites permit |
| US2 tests | T045–T047 |
| US3 tests | T054–T058 |
| US3 interface | T064–T066 |
| US4 tests | T070–T073 |
| US5 tests | T079–T081 |
| US5 presentation | T084 and T085 |
| Cross-cutting tests | T088–T090 |

Serialize shared-file modifications, including translation catalogs, `clock.ts`, `attendance/page.tsx`, `schema.ts` and `scope-coverage.ts`.

## Parallel Execution Examples

### US1

T027 and T028 establish API and storage expectations while T030–T032 establish scanner and dependency expectations.

### US2

T045 validates the HTTP contract, T046 validates persistence and T047 validates the employee interface.

### US3

T054 and T055 cover independent contracts. T056 and T057 cover distinct interface components.

### US4

T070–T073 independently cover replay, transaction rollback, actual races and client recovery.

### US5

T079–T081 independently cover personal visibility, status presentation and navigation.

## Targeted Gate Batches

Run after the relevant files exist and repeat at T098.

### Database and authorization

```bash
npx jest --maxWorkers=2 --runTestsByPath src/lib/db/__tests__/attendance-migration.pglite.test.ts src/lib/db/__tests__/attendance-rls.pglite.test.ts src/lib/auth/__tests__/attendance-permission.pglite.test.ts src/app/api/__tests__/attendance-access.pglite.test.ts src/lib/attendance/__tests__/rate-limit.pglite.test.ts src/lib/billing/__tests__/delete-tenant-attendance.pglite.test.ts
```

### Domain and API

```bash
npx jest --maxWorkers=2 --runTestsByPath src/lib/attendance/__tests__/token.test.ts src/lib/attendance/__tests__/windows.pglite.test.ts src/lib/attendance/__tests__/clock.pglite.test.ts src/lib/attendance/__tests__/clock-out.pglite.test.ts src/app/api/__tests__/attendance-clock.pglite.test.ts src/app/api/__tests__/attendance-clock-out.pglite.test.ts src/app/api/__tests__/attendance-display-token.pglite.test.ts src/app/api/__tests__/attendance-settings.pglite.test.ts src/app/api/__tests__/attendance-replay.pglite.test.ts src/app/api/__tests__/attendance-history.pglite.test.ts
```

### Scanner and presentation

```bash
npx jest --maxWorkers=2 --runTestsByPath src/components/attendance/__tests__/AttendanceScanner.test.tsx src/components/attendance/__tests__/AttendanceDecoder.test.tsx src/components/attendance/__tests__/AttendanceClockOut.test.tsx src/components/attendance/__tests__/AttendanceDisplay.test.tsx src/components/attendance/__tests__/AttendanceRotationSettings.test.tsx src/components/attendance/__tests__/AttendanceRecovery.test.tsx src/components/attendance/__tests__/AttendanceStatus.test.tsx src/lib/navigation/__tests__/module-sidebar-scope.test.ts src/__tests__/attendance-bundle.test.ts
```

### Inventory, lifecycle and regression

```bash
npx jest --maxWorkers=2 --runTestsByPath src/__tests__/attendance-inventory.test.ts src/__tests__/branch-scope-ratchet.test.ts src/__tests__/tenant-isolation-inventory.test.ts src/__tests__/rls-coverage.test.ts src/lib/db/__tests__/app-user-grants.pglite.test.ts src/lib/db/__tests__/schema-catalog.pglite.test.ts src/lib/db/__tests__/schema-indexes.pglite.test.ts src/lib/db/__tests__/schema-nullability.pglite.test.ts src/lib/billing/__tests__/delete-tenant-salon-commissions.pglite.test.ts src/lib/attendance/__tests__/attendance-regression.pglite.test.ts src/lib/attendance/__tests__/privacy.test.ts
```

### Real concurrency

Use only a disposable local PostgreSQL instance for this race-specific suite.

```bash
npx jest --maxWorkers=2 --runTestsByPath src/lib/attendance/__tests__/clock-concurrency.pg.test.ts
```

### Full constitutional gates

```bash
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

Targeted path execution supplements the complete constitutional Jest gate.

## Implementation Strategy

### First independently testable increment

Complete T001–T044.

Validate Clock In with issued-window fixtures and two-tenant persistence.

### Integrated P1 workflow

Complete T045–T069.

Validate Clock In, Clock Out, operator settings and rotating presentation together.

### Complete station

Complete T070–T101.

Validate recovery, personal status, privacy, concurrency, tenant deletion, bundle isolation and constitutional gates.

### Delivery authority

Implementers do not commit or push.

The lead reviews and commits.

The PM assigns migration numbering, coordinates HEAVY review and merges after required approvals and CI.

Production writes, signing material changes and deployment remain independently controlled by the owner.

## Task Summary

| Phase | Tasks | Count |
|---|---|---:|
| Setup | T001–T003 | 3 |
| Foundation | T004–T026 | 23 |
| US1 | T027–T044 | 18 |
| US2 | T045–T053 | 9 |
| US3 | T054–T069 | 16 |
| US4 | T070–T078 | 9 |
| US5 | T079–T087 | 9 |
| Polish | T088–T101 | 14 |
| Total | T001–T101 | 101 |

