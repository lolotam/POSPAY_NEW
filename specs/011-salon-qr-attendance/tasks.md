---
description: "Test-first implementation tasks for Salon 4.7 QR Attendance and manager correction"
---

# Tasks: Salon 4.7 — QR Attendance

**Input**: `specs/011-salon-qr-attendance/`  
**Branch**: `feat/salon-4-7`  
**Review tier**: HEAVY  
**Constitution**: POSPAY_NEW 1.1.1  
**Migration**: `0170`

**Prerequisites**: `spec.md`, `plan.md`, `research.md`, `data-model.md`, `quickstart.md`, `contracts/`

**Tests**: Mandatory. Write and execute failing tests before corresponding implementation. Never weaken, remove or skip tests to obtain a passing run.

**Organization**: Six independently verifiable stories, shared foundations and final acceptance gates.

**Revision**: PM 2026-12-13 approved manager correction and restricted backdating to the current business day. Reuse the existing station 2.7 timezone resolver for QR and manual attendance. PM 2026-12-14 assigned migration `0170` and approved the shared punch policy. T121–T122 extend the foundation and preserve T001–T120. The owner decision of 2026-12-14 extends attendance to every business type with employees. T123–T126 correct B1 in B2 before any routes. Migration `0170`, FR-054 and the station 4.8 geofence extension through `validatePunch(ctx)` remain unchanged.

## Format

- `[P]` identifies concurrent opportunities after prerequisites.
- `[US1]` through `[US6]` identify user stories.
- Paths are repository-relative.
- The PM assigned `0170` to 4.7 and reserved `0169` for another station. Never renumber `0170` after merge.
- `data-model.md` citations refer to `specs/011-salon-qr-attendance/data-model.md`.
- Phase order and explicit dependencies determine execution order.
- Each checkpoint requires applicable tests to pass before dependent implementation.

## Binding Calendar Rule

Use the existing:

```ts
import { resolveEffectiveTimeZone } from '@/lib/utils/date-format'

const effectiveTimeZone = resolveEffectiveTimeZone({
  branchTimeZone: branch.timezone,
  tenantTimeZone: tenant.timezone,
})
```

`src/lib/utils/date-format.ts:48` already resolves valid branch timezone, tenant fallback and existing deterministic fallback through the formatting layer and station 1.7 IANA validation.

Do not introduce another resolver or modify shared resolver behavior.

Apply the result to QR Clock In, QR Clock Out, manager GET, manager POST, current-business-day validation and new endpoint calendar evidence.

Older-business-day correction is excluded from station 4.7 and deferred to 4.8/4.9 attendance reporting and payroll follow-up.

## Phase 1 — Setup

**Purpose**: Establish conventions, fixtures and dependency approval evidence.

- [x] T001 Read `.specify/memory/constitution.md`, `docs/pospay/PIPELINE.md`, `AGENTS.md`, `.agents/skills/ui-sdk/SKILL.md`, `node_modules/@ui-sdk/react/docs/llms.txt`, `node_modules/@ui-sdk/react/docs/core.md`, `node_modules/@ui-sdk/react/docs/rendering.md` and applicable `node_modules/next/dist/docs/` guides. Inspect `src/lib/utils/date-format.ts:48`, `src/i18n/formatting.ts`, `src/lib/branches/timezone.ts` and existing timezone columns in `src/lib/db/schema.ts`. Confirm shared resolver reuse without modifying these helpers.
- [x] T002 [P] Verify `jsqr@1.4.0` metadata, distributed Apache-2.0 license and notice requirements against `research.md` §11. Establish expected package and lockfile checks without adding the runtime yet.
- [x] T003 [P] Establish isolated two-tenant fixtures in `src/lib/attendance/test-support/fixtures.ts` using `src/lib/db/test-support/replay-migrations.ts`. Include current and inactive identities, authorized branches, managers with and without profiles, distinct subjects, controlled database time and ephemeral signing fixtures. Include null branch timezone, valid branch override, non-Kuwait tenant fallback, differing local dates and daylight-saving fixtures from `quickstart.md` §§3 and 11.

**Checkpoint**: Guidance reviewed, dependency decision recorded, timezone reuse confirmed and fixtures available.

## Phase 2 — Foundational Prerequisites

**Purpose**: Establish persistence, authorization, issuance primitives, attribution and lifecycle protection.

### Tests first

- [x] T004 [P] Write failing from-empty migration, four-table catalog, checks, indexes, nullability, defaults and foreign-key tests in `src/lib/db/__tests__/attendance-migration.pglite.test.ts`. Assert unchanged existing branch and tenant timezone definitions.
- [x] T005 [P] Write failing application-role RLS, two-tenant read/write, missing-context, composite-reference and unchanged-platform-grant tests in `src/lib/db/__tests__/attendance-rls.pglite.test.ts`.
- [x] T006 [P] Write failing default-role, custom-role, override precedence, fresh permission and owner behavior tests in `src/lib/auth/__tests__/attendance-permission.pglite.test.ts`.
- [x] T007 [P] Write failing local identity, membership ambiguity, active profile, mixed-business, activity/direct grants, empty scope and refreshed-scope tests in `src/app/api/__tests__/attendance-access.pglite.test.ts`.
- [x] T008 [P] Write failing claim, encoding, signature, boundary, duration, retired-key, revoked-key and unavailable-configuration tests in `src/lib/attendance/__tests__/token.test.ts`.
- [x] T009 [P] Write failing aligned-window, shared-display, six duration changes, clock regression, exact expiry, inherited-setting and local-midnight window-continuity tests in `src/lib/attendance/__tests__/windows.pglite.test.ts`.
- [x] T010 [P] Write failing atomic limit, actor separation, tenant isolation, four categories, period reset, refusal persistence, `429`, `Retry-After` and fail-closed tests in `src/lib/attendance/__tests__/rate-limit.pglite.test.ts`.
- [x] T011 [P] Write failing normal-trigger two-tenant deletion and foreign-key ordering tests in `src/lib/billing/__tests__/delete-tenant-attendance.pglite.test.ts`. Include recorder references, mixed-source consumptions, correction audits and both retry scopes. Preserve billing safeguards.
- [x] T012 [P] Write failing positive table and seven-handler inventory expectations in `src/__tests__/attendance-inventory.test.ts` against `src/lib/branches/scope-coverage.ts` and existing tenant exemption boundaries.
- [x] T102 Extend T004, T005 and T009 after initial test definitions. Add failing endpoint source, recorder FK, reason normalization, Unicode boundary, signing-evidence nullability, effective versus recording time, cross-source uniqueness, correction-created window and active-window preservation tests. Follow `quickstart.md` §§4 and 6.
- [x] T121 [P] Write failing policy tests in `src/lib/attendance/__tests__/punch-policy.test.ts` and two-tenant route tests in `src/app/api/__tests__/attendance-punch-policy.pglite.test.ts`. Cover source-specific rules and both policy results. For otherwise valid QR Clock In, QR Clock Out and manager correction POST requests, assert each path calls `validatePunch(ctx)` with the correct actor, subject, branch and action. Force a refusal on each path and verify the returned code and HTTP status, unchanged intervals, no new consumption and no correction audit. Exercise both manager actions.
- [x] T013 Execute T004–T012, T102 and T121 with `npx jest --maxWorkers=1 --runTestsByPath` using the specified test paths. Record expected missing-feature failures before implementation in the verification evidence.

### Implementation

- [x] T014 Implement interval schema, composite references, endpoint consistency checks and indexes in `src/lib/db/schema.ts` from `data-model.md` §2 for `attendance_records.id`, `attendance_records.tenant_id`, `attendance_records.user_id`, `attendance_records.branch_id`, `attendance_records.clock_in_at`, `attendance_records.clock_in_timezone`, `attendance_records.clock_in_local_date`, `attendance_records.clock_in_local_time`, `attendance_records.clock_in_offset_minutes`, `attendance_records.clock_out_at`, `attendance_records.clock_out_timezone`, `attendance_records.clock_out_local_date`, `attendance_records.clock_out_local_time`, `attendance_records.clock_out_offset_minutes`.
- [x] T015 Implement immutable endpoint consumption schema, composite interval relationship, shared personal uniqueness, endpoint uniqueness and checks in `src/lib/db/schema.ts` from `data-model.md` §3 for `attendance_window_consumptions.id`, `attendance_window_consumptions.tenant_id`, `attendance_window_consumptions.user_id`, `attendance_window_consumptions.branch_id`, `attendance_window_consumptions.attendance_id`, `attendance_window_consumptions.action`, `attendance_window_consumptions.occurred_at`, `attendance_window_consumptions.window_start`, `attendance_window_consumptions.window_end`, `attendance_window_consumptions.window_seconds`, `attendance_window_consumptions.signing_key_id`, `attendance_window_consumptions.token_version`. Signing fields are conditionally nullable. Depends on T014.
- [x] T103 Complete the consumption schema in `src/lib/db/schema.ts` from `data-model.md` §3 for `attendance_window_consumptions.source`, `attendance_window_consumptions.recorded_by`, `attendance_window_consumptions.reason`, `attendance_window_consumptions.recorded_at`, `attendance_window_consumptions.occurred_at`, `attendance_window_consumptions.signing_key_id`, `attendance_window_consumptions.token_version`, `attendance_window_consumptions.window_start` and `attendance_window_consumptions.window_end`. Implement composite recorder FK, source-specific null-safe CHECKs, reason bounds, recorder differences, recording-time window check and recorder index. Depends on T015 and T102.
- [x] T016 Implement configuration and branch-window coordination schema in `src/lib/db/schema.ts` from `data-model.md` §4 for `attendance_qr_settings.id`, `attendance_qr_settings.tenant_id`, `attendance_qr_settings.branch_id`, `attendance_qr_settings.rotation_seconds`, `attendance_qr_settings.current_window_start`, `attendance_qr_settings.current_window_seconds`, `attendance_qr_settings.updated_by`, `attendance_qr_settings.updated_at`. Serialize after T103.
- [x] T017 Implement tenant-owned counter schema and compound primary key in `src/lib/db/schema.ts` from `data-model.md` §5 for `attendance_rate_limits.tenant_id`, `attendance_rate_limits.user_id`, `attendance_rate_limits.category`, `attendance_rate_limits.window_started_at`, `attendance_rate_limits.attempts`. Include all four categories. Serialize after T016.
- [ ] T018 Create migration `0170` in `drizzle/0170_salon_qr_attendance.sql`, update `drizzle/meta/_journal.json` and generate `drizzle/meta/0170_snapshot.json`. Apply `data-model.md` §§2–7 and §11, standard RLS, grants, revocations, contiguous numbering and increasing `when`. No backfill, timezone-column changes or migration-local transaction. Depends on T014–T017 and T103.
- [x] T019 [P] Add `displayAttendanceQr` defaults, labels and categories in `src/lib/auth/roles.ts`, preserving `src/lib/auth/require-fresh-permission.ts` compatibility and company/custom-role overrides. Implement labels in `messages/ar/settings.json` and `messages/en/settings.json`. Preserve `manageEmployees` semantics.
- [x] T020 [P] Implement existing-local-user resolution and authorization in `src/lib/attendance/access.ts` from `data-model.md` §1 for `users.id`, `users.tenant_id`, `users.account_id`, `users.is_active`, `users.role`, `users.custom_role_id`, `users.access_mode`, `account_tenants.id`, `account_tenants.tenant_id`, `account_tenants.account_id`, `account_tenants.is_active`, `employee_profiles.tenant_id`, `employee_profiles.user_id`, `employee_profiles.employment_status`, `activities.id`, `activities.tenant_id`, `activities.business_type`, `activities.is_active`, `branches.id`, `branches.tenant_id`, `branches.activity_id`, `branches.is_active`. Reuse `src/lib/branches/scope.ts` without provisioning or cached authorization decisions.
- [x] T021 [P] Implement dedicated server-only signing, strict token decoding, canonical serialization, bounded key lifecycle and signature verification in `src/lib/attendance/token.ts` according to `research.md` §5.
- [x] T022 [P] Implement atomic admission counters in `src/lib/attendance/rate-limit.ts` from `data-model.md` §5 for `attendance_rate_limits.tenant_id`, `attendance_rate_limits.user_id`, `attendance_rate_limits.category`, `attendance_rate_limits.window_started_at`, `attendance_rate_limits.attempts`. Preserve independent transaction commits, recorder-specific correction limits and platform grants. Depends on T018.
- [x] T023 [P] Implement locked tenant-then-branch resolution, authoritative time, inheritance, stable boundaries and signed-duration validation in `src/lib/attendance/windows.ts` from `data-model.md` §4 for `attendance_qr_settings.tenant_id`, `attendance_qr_settings.branch_id`, `attendance_qr_settings.rotation_seconds`, `attendance_qr_settings.current_window_start`, `attendance_qr_settings.current_window_seconds`. Preserve instant-based boundaries across local midnight. Depends on T018.
- [x] T104 Implement shared submission-window establishment in `src/lib/attendance/windows.ts` from `data-model.md` §§3–4 for `attendance_qr_settings.current_window_start`, `attendance_qr_settings.current_window_seconds`, `attendance_window_consumptions.window_start`, `attendance_window_consumptions.window_end`, `attendance_window_consumptions.window_seconds` and `attendance_window_consumptions.recorded_at`. Allow authorized corrections to coordinate windows without signing. Preserve active windows, rotation configuration and audit fields. Depends on T023 and T102.
- [x] T024 [P] Extend `src/lib/billing/delete-tenant.ts` using `data-model.md` §10 for both retry scopes, counters, consumptions, intervals, settings, correction audits and HR dependency ordering. Preserve existing transaction, payment safeguards and unrelated tenants. Depends on T018.
- [x] T025 [P] Register attendance table classifications in `src/lib/branches/scope-coverage.ts` according to `data-model.md` §8. Preserve `src/__tests__/fixtures/tenant-isolation-allowlist.json` boundaries. Register handlers when their routes exist.
- [x] T122 Implement `validatePunch(ctx)` in `src/lib/attendance/punch-policy.ts`. Return `{ ok: true }` or `{ ok: false, code, status }`. Compose only the existing 4.7 rules for identity and scope, rate limiting, QR token validity and window checks, and the current-business-day bound for corrections. Preserve independent admission, in-transaction reauthorization, post-lock time, shared windows without a token for corrections and authorized replay semantics. Routes must not duplicate policy checks. Station 4.8 adds its geofence rule here without changing routes. Add no location columns, fields or request parameters in 4.7 (FR-054). Depends on T013, T020–T023, T104 and T121.
- [x] T026 Run the T121 policy unit suite after T122. Execute foundational persistence, source checks, authorization, token, limiter and window suites from T004–T011 and T102. Execute the table portion of `src/__tests__/attendance-inventory.test.ts` and `src/lib/db/__tests__/app-user-grants.pglite.test.ts`. Record inherited deletion failures separately.

**Checkpoint**: Shared primitives, source constraints and persistence tests pass. Handler inventory and T121 route assertions complete as routes are introduced at T044, T053 and T120. Full-deletion failure remains a release blocker for SC-010.

## Phase 3 — User Story 1: Clock In (Priority: P1)

**Goal**: Complete one deliberate scanned Clock In.

**Independent test**: Seed an issued branch window and authenticated employee. Verify one open interval and one QR consumption without operational display or POS shift.

### B2 prerequisite — correct B1 access and token purpose before routes

- [ ] T123 [P] [US1] Extend `src/app/api/__tests__/attendance-access.pglite.test.ts` after T026. Exercise `authorizeAttendance` with active branches of every business type. Replace the obsolete denial of `a.shop` for a company-scoped employee with a positive retail assertion. Exercise retail access for QR, display and manual correction within their existing permissions. Use two tenants including retail tenant B and prove foreign branches and employees remain inaccessible in both directions. Preserve inactive branch, inactive parent, profile and scope denials. Run against B1 and record the retail access failure (FR-001, FR-006, SC-008).
- [ ] T124 [P] [US1] Extend `src/lib/attendance/__tests__/token.test.ts` after T026. Assert exact issued purpose `attendance`, successful verification of that purpose and rejection of correctly signed `salon-attendance` and unrelated purposes. Preserve version, signature, tenant, branch and window checks. Run against B1 and record the expected failure (FR-012).
- [ ] T125 [P] [US1] Add `isAttendanceEnabledFor(tenant/activity)` in `src/lib/attendance/enablement.ts`. Return `true` for every business type now. Future module control will use this helper for a per-company toggle. Replace the B1 `activities.businessType = 'salon'` predicate at `src/lib/attendance/access.ts:89` with the helper using tenant-scoped data. Preserve tenant ownership, active hierarchy, identity, permission and branch checks. No attendance route or query may filter by business type. Run T123 to green. Depends on T020, T123 and T124.
- [ ] T126 [P] [US1] Update `src/lib/attendance/token.ts` to issue and verify only `purpose: 'attendance'`. No production tokens have been issued, so remove the B1 `salon-attendance` purpose without a compatibility window. Keep version 1 and existing signing rules. Run T124 to green. Depends on T021, T123 and T124.

**B2 checkpoint**: Record both failing suites before either fix. Both must pass after T125 and T126 before route implementation. Verify the retail Clock In and Clock Out flow incrementally at T044 and T053.

### Tests first

- [ ] T027 [P] [US1] Write failing Clock In contract tests in `src/app/api/__tests__/attendance-clock.pglite.test.ts` covering `contracts/clock.md`, strict fields, prohibited correction and timezone inputs, eligibility, invalid challenges, branch mismatch, no-store responses and independent employees. Include retail tenant B Clock In and two-tenant isolation from `quickstart.md` §8.
- [ ] T028 [P] [US1] Write failing interval, QR attribution, same-window uniqueness, open-state, local evidence, append-only chronology and rollback tests in `src/lib/attendance/__tests__/clock.pglite.test.ts`. Exercise `quickstart.md` §11 with valid branch override, null and invalid branch fallback, non-Kuwait tenant, numeric-offset rejection, different branch/tenant dates and incorrect device clocks. Cover FR-027 and SC-007.
- [ ] T029 [P] [US1] Write failing personal-read contract tests in `src/app/api/__tests__/attendance-history.pglite.test.ts` for `contracts/personal-history.md`, eligible branch selection across business types, current interval, personal filtering, assistance and absence of foreign branches and endpoints in both tenants.
- [ ] T030 [P] [US1] Write failing explicit-intent, branch confirmation, camera lifecycle, denied/unavailable recovery, offline and duplicate-callback tests in `src/components/attendance/__tests__/AttendanceScanner.test.tsx`.
- [ ] T031 [P] [US1] Write failing native detector, unsupported format, native error, iOS-compatible fallback, decoder failure and no-employee-manual-entry tests in `src/components/attendance/__tests__/AttendanceDecoder.test.tsx`.
- [ ] T032 [P] [US1] Write failing dependency pin, import isolation, eager-import and production chunk ownership checks in `src/__tests__/attendance-bundle.test.ts` against `package.json`, `package-lock.json` and `scripts/check-attendance-bundle.mjs`.
- [ ] T105 [US1] Extend `src/components/attendance/__tests__/AttendanceScanner.test.tsx` after T030 with failing Arabic and English manager-assistance assertions for denied and unavailable cameras. Assert no code entry, image upload, QR mutation or correction request occurs.
- [ ] T033 [US1] Run T027–T032 and T105 with `npx jest --maxWorkers=1 --runTestsByPath`. Establish expected failing assertions before implementation.

### Implementation

- [ ] T034 [US1] Add exactly `jsqr@1.4.0` to `package.json` and `package-lock.json`. Verify `node_modules/jsqr/package.json` and `node_modules/jsqr/LICENSE` against `research.md` §11. Preserve applicable notices.
- [ ] T035 [P] [US1] Implement strict Clock In and Clock Out request schemas and personal-read parameter rejection in `src/lib/validation/schemas/attendance.ts` according to `contracts/clock.md` and `contracts/personal-history.md`.
- [ ] T036 [P] [US1] Apply T125 to branch selection and visibility. Implement self-only status, authorized options, latest authorized action from either source and protected open-state lookup in `src/lib/attendance/history.ts` using `data-model.md` §§1–3 for `branches.name`, `branches.name_ar`, `branches.code`, `attendance_records.id`, `attendance_records.tenant_id`, `attendance_records.user_id`, `attendance_records.branch_id`, `attendance_records.clock_in_at`, `attendance_records.clock_out_at`, `attendance_window_consumptions.occurred_at`, `attendance_window_consumptions.recorded_at` and `attendance_window_consumptions.action`. Depends on T125.
- [ ] T037 [US1] Implement `GET /api/my/attendance` in `src/app/api/my/attendance/route.ts`, including tenant wrapper, eligibility, strict request handling and `private, no-store`. Register `F` in `src/lib/branches/scope-coverage.ts`. Depends on T035–T036 and T125–T126.
- [ ] T038 [US1] Implement the common subject-serialized Clock In transaction, station 1.10 reservation, authorized replay, window validation through `validatePunch(ctx)`, chronology, endpoint construction and atomic consumption in `src/lib/attendance/clock.ts` using `data-model.md` §§1–3 and §9 for `tenants.id`, `tenants.timezone`, `branches.timezone`, `attendance_records.clock_in_at`, `attendance_records.clock_in_timezone`, `attendance_records.clock_in_local_date`, `attendance_records.clock_in_local_time`, `attendance_records.clock_in_offset_minutes`, `attendance_window_consumptions.occurred_at`, `attendance_window_consumptions.recorded_at`, `attendance_window_consumptions.source`, `attendance_window_consumptions.recorded_by`, `attendance_window_consumptions.reason`, `attendance_window_consumptions.signing_key_id` and `attendance_window_consumptions.token_version`. Import existing `resolveEffectiveTimeZone({ branchTimeZone, tenantTimeZone })` from `src/lib/utils/date-format.ts:48` using authorized branch and tenant values. Construct Gregorian date, wall time and offset from the captured instant and resolved timezone. Use database time for QR effective and recording instants. Do not add a resolver or modify the existing one. Depends on T020, T023, T033, T122 and T125–T126.
- [ ] T039 [US1] Implement Clock In handling in `src/app/api/attendance/clock/route.ts`, including strict parsing, domain mapping, no-store responses and rollback-safe conflicts. Call `validatePunch(ctx)` through the shared write path and stop on refusal. Register `B` in `src/lib/branches/scope-coverage.ts`. Depends on T035, T038, T122 and T125–T126.
- [ ] T040 [P] [US1] Implement camera lifecycle and first-result-only detection in `src/components/attendance/AttendanceScanner.tsx`. Prefer native detection and dynamically import `jsqr` only inside active fallback. Provide localized failure hooks and prohibit manual entry, pasted input and image upload. Depends on T034.
- [ ] T041 [P] [US1] Implement module-to-chunk verification in `scripts/check-attendance-bundle.mjs`. Use repository-compatible production analysis in `next.config.ts` only where required. Fail on missing evidence, eager decoder inclusion or initial chunk inclusion. Depends on T034.
- [ ] T042 [P] [US1] Add Arabic and English attendance, Clock In, camera, decoder, branch and failure translations in `messages/ar/staff.json` and `messages/en/staff.json`.
- [ ] T106 [US1] Implement denied and unavailable camera manager-assistance messages in `src/components/attendance/AttendanceScanner.tsx`, `messages/ar/staff.json` and `messages/en/staff.json` according to `quickstart.md` §12. Preserve permission recovery, retry, status refresh and alternative-device guidance. Depends on T040, T042 and T105.
- [ ] T043 [US1] Integrate authenticated status loading, branch confirmation, deliberate Clock In, volatile key, scanner and authoritative local confirmation in `src/app/c/[slug]/attendance/page.tsx`. Depends on T037, T039, T040, T042 and T106.
- [ ] T044 [US1] Run T027–T032, T105, T123–T124 and the T121 QR Clock In cases. Verify retail Clock In and two-tenant branch and status isolation. Validate seeded Clock In using `quickstart.md` §§5, 8, 11 and 12. Verify no POS dependency and correct branch-versus-tenant timezone precedence.

**Checkpoint**: Clock In works using issued fixtures. Native and fallback detection have separate evidence. Camera failures direct employees to manager assistance. Calendar evidence follows the existing shared resolver.

## Phase 4 — User Story 2: Clock Out (Priority: P1)

**Goal**: Close exactly the expected interval at its original branch.

**Independent test**: Seed an earlier open interval and later current window. Verify a single closure and unchanged start evidence.

### Tests first

- [ ] T045 [P] [US2] Write failing Clock Out contract tests for mandatory expected ID, stale ID, another employee's ID, another branch, closed interval and no open interval in `src/app/api/__tests__/attendance-clock-out.pglite.test.ts`. Cover retail tenant B Clock In followed by later-window Clock Out, one closed interval, two QR consumptions and two-way rejection of foreign branch, QR and interval references without attendance changes (`quickstart.md` §8).
- [ ] T046 [P] [US2] Write failing conditional closure, same-window refusal, negative chronology, multiple intervals and manually opened interval tests in `src/lib/attendance/__tests__/clock-out.pglite.test.ts`. Cover branch override, tenant fallback, midnight, overnight closure, differing branch/tenant dates, timezone changes, daylight-saving changes and immutable start evidence using `quickstart.md` §11.
- [ ] T047 [P] [US2] Write failing explicit Clock Out, expected ID propagation, authoritative local confirmation and no-toggle tests in `src/components/attendance/__tests__/AttendanceClockOut.test.tsx`.
- [ ] T048 [US2] Execute T045–T047 using `npx jest --maxWorkers=1 --runTestsByPath` and verify expected failures before Clock Out implementation.

### Implementation

- [ ] T049 [US2] Implement expected-interval locking and tenant/user/branch/open conditional closure in `src/lib/attendance/clock.ts` from `data-model.md` §§1–3 for `branches.timezone`, `tenants.timezone`, `attendance_records.id`, `attendance_records.tenant_id`, `attendance_records.user_id`, `attendance_records.branch_id`, `attendance_records.clock_out_at`, `attendance_records.clock_out_timezone`, `attendance_records.clock_out_local_date`, `attendance_records.clock_out_local_time`, `attendance_records.clock_out_offset_minutes`, `attendance_window_consumptions.attendance_id`, `attendance_window_consumptions.action`, `attendance_window_consumptions.occurred_at`, `attendance_window_consumptions.recorded_at` and `attendance_window_consumptions.source`. Reuse T038 endpoint construction and existing `resolveEffectiveTimeZone({ branchTimeZone, tenantTimeZone })` for the new endpoint. Preserve original start attribution and calendar evidence. Permit chronological overnight closure. Depends on T038 and T048.
- [ ] T050 [US2] Enable Clock Out responses and stable stale-target, missing-interval, wrong-branch, chronology and consumption errors in `src/app/api/attendance/clock/route.ts` according to `contracts/clock.md`. Call `validatePunch(ctx)` through the same write path as Clock In and stop on refusal. Depends on T049, T122 and T125–T126.
- [ ] T051 [P] [US2] Add Clock Out, changed attendance, missing attendance and calendar confirmation translations in `messages/ar/staff.json` and `messages/en/staff.json`.
- [ ] T052 [US2] Integrate expected open ID, original branch restriction, explicit Clock Out and end confirmation in `src/app/c/[slug]/attendance/page.tsx` and `src/components/attendance/AttendanceScanner.tsx`. Depends on T050–T051.
- [ ] T053 [US2] Run T045–T047, both T121 QR paths and US1 regression paths T027–T031 and T105. Verify `quickstart.md` §§8 and 11, including the retail Clock In and Clock Out pair, two-tenant isolation and independent start and end timezone evidence.

**Checkpoint**: Seeded intervals close once. Earlier evidence remains unchanged, including overnight and manually opened intervals.

## Phase 5 — User Story 3: Display and Configure QR (Priority: P1)

**Goal**: Authorized operators configure rotation and present automatic branch challenges.

**Independent test**: Use an operator without an employee profile and controlled windows. Verify authorization, presentation, expiry and settings independently of attendance writes.

### Tests first

- [ ] T054 [P] [US3] Write failing `contracts/display-token.md` tests in `src/app/api/__tests__/attendance-display-token.pglite.test.ts`, including authorized retail issuance with purpose `attendance`, fresh permission, scope, inactive hierarchy, signing failure, shared windows, throttling and no-store.
- [ ] T055 [P] [US3] Write failing GET/PUT `contracts/settings.md` tests in `src/app/api/__tests__/attendance-settings.pglite.test.ts`, including authorized retail branch selection and updates, exact numeric validation, inheritance, scoped edits, unchanged PUT and atomic audit.
- [ ] T056 [P] [US3] Write failing countdown, automatic rotation, branch switch, delayed response, authorization loss, privacy and expiry tests in `src/components/attendance/__tests__/AttendanceDisplay.test.tsx`.
- [ ] T057 [P] [US3] Write failing default, override, inheritance, operator capability and localized configuration tests in `src/components/attendance/__tests__/AttendanceRotationSettings.test.tsx`.
- [ ] T058 [P] [US3] Extend `src/lib/attendance/__tests__/windows.pglite.test.ts` with all six duration changes and 20-window-per-duration acceptance assertions using independent displays and correction-established windows.
- [ ] T059 [US3] Execute T054–T058 using `npx jest --maxWorkers=1 --runTestsByPath`. Confirm expected contract and interface failures.

### Implementation

- [ ] T060 [US3] Add strict display-token and configuration request schemas in `src/lib/validation/schemas/attendance.ts`, including exact rotation literals, tenant/branch discrimination, inheritance exclusion and unknown-field rejection.
- [ ] T061 [US3] Apply T125 to authorized GET, tenant default update, branch override, inheritance, stable active windows and transactional change audit in `src/lib/attendance/settings.ts` from `data-model.md` §4 for `attendance_qr_settings.id`, `attendance_qr_settings.tenant_id`, `attendance_qr_settings.branch_id`, `attendance_qr_settings.rotation_seconds`, `attendance_qr_settings.current_window_start`, `attendance_qr_settings.current_window_seconds`, `attendance_qr_settings.updated_by`, `attendance_qr_settings.updated_at`. Depends on T125.
- [ ] T062 [US3] Implement GET and PUT in `src/app/api/attendance/settings/route.ts` with fresh permission, scoped filtering, company-only tenant edits, write throttling and no-store. Register `F` and `B` in `src/lib/branches/scope-coverage.ts`. Depends on T060–T061 and T125–T126.
- [ ] T063 [US3] Implement `POST /api/attendance/display-token` in `src/app/api/attendance/display-token/route.ts` with fresh permission, issuance allowance, authoritative window coordination and signing. Register `B` in `src/lib/branches/scope-coverage.ts`. Serialize inventory edits after T062. Depends on T104 and T125–T126.
- [ ] T064 [P] [US3] Implement local `bwip-js/browser` canvas rendering, conservative countdown, refresh, visibility revalidation, stale-response cancellation and safe clearing in `src/components/attendance/AttendanceDisplay.tsx`.
- [ ] T065 [P] [US3] Implement operator-only tenant and branch configuration controls with ui-sdk in `src/components/attendance/AttendanceRotationSettings.tsx`.
- [ ] T066 [P] [US3] Add translated presentation, configuration, inheritance, countdown, unavailable and operator capability labels in `messages/ar/staff.json`, `messages/en/staff.json`, `messages/ar/settings.json` and `messages/en/settings.json`.
- [ ] T067 [US3] Integrate operator setup and attended presentation in `src/app/c/[slug]/attendance/display/page.tsx` and `src/app/c/[slug]/layout.tsx`. Preserve authenticated providers, company and subscription checks while suppressing unrelated controls. Depends on T062–T066.
- [ ] T068 [US3] Verify permission-management integration in `src/app/c/[slug]/settings/role-permissions/page.tsx`, `src/app/api/role-permissions/route.ts`, `src/app/api/custom-roles/route.ts` and `src/app/api/custom-roles/[id]/route.ts`. Apply only changes required for `displayAttendanceQr`.
- [ ] T069 [US3] Run T054–T058 and the implemented-handler portion of `src/__tests__/attendance-inventory.test.ts`. Validate `quickstart.md` §§5–7. Final correction handler assertions remain assigned to T120.

**Checkpoint**: The three P1 stories form an integrated QR workflow. Release authorization remains separate.

## Phase 6 — User Story 4: Interrupted and Repeated Scan Recovery (Priority: P2)

**Goal**: Recover committed results and prevent duplicate or unintended transitions.

**Independent test**: Suppress a successful response, retry after expiry and verify original evidence and current status without another transition.

### Tests first

- [ ] T070 [P] [US4] Write failing retained-key, absent-key, changed-request, expired retry, local-midnight retry, revoked identity/profile/scope, stored-resource authorization and retention cleanup tests in `src/app/api/__tests__/attendance-replay.pglite.test.ts`.
- [ ] T071 [P] [US4] Extend `src/lib/attendance/__tests__/clock.pglite.test.ts` with failure injection after every mutation stage and successful reservation completion before commit.
- [ ] T072 [P] [US4] Write independent-connection race tests in `src/lib/attendance/__tests__/clock-concurrency.pg.test.ts` for competing transitions, cross-branch opens, stale closures, shared issuance, configuration changes, idempotent submissions and atomic counters. Use disposable local PostgreSQL only for genuine races.
- [ ] T073 [P] [US4] Write failing lost-response, identical retry, explicit refresh, volatile-state disposal, duplicate callback and offline recovery tests in `src/components/attendance/__tests__/AttendanceRecovery.test.tsx`.
- [ ] T074 [US4] Run T070–T073 using `npx jest --maxWorkers=1 --runTestsByPath`. Establish failures for remaining recovery behavior and preserve passing foundational protections.

### Implementation

- [ ] T075 [US4] Complete retained-result authorization and rollback behavior in `src/lib/attendance/clock.ts` and `src/app/api/attendance/clock/route.ts` using `src/lib/idempotency/server.ts`. Preserve `attendance.clock.v1`, stored resource checks, request fingerprinting, replay headers and original endpoint calendar evidence.
- [ ] T076 [US4] Implement volatile request retention, original-key retry, uncertainty, recovered-response indication, authenticated status refresh and cleanup in `src/app/c/[slug]/attendance/page.tsx` and `src/components/attendance/AttendanceScanner.tsx`.
- [ ] T077 [P] [US4] Add translated uncertain outcome, recovered action, retry, consumed-window, conflict and rate-limit states in `messages/ar/staff.json` and `messages/en/staff.json`.
- [ ] T078 [US4] Run T070–T073, at least 100 repeated/concurrent trials and the 30-employee shared-network scenario in `quickstart.md` §§9–10. Record actual outcomes and race-specific corrective changes.

**Checkpoint**: Recovery produces no duplicate transitions, unauthorized result disclosure or offline queueing.

## Phase 7 — User Story 5: Personal Attendance Status (Priority: P2)

**Goal**: Present the employee's current state and latest authorized action safely.

**Independent test**: Seed two companies and multiple employees with accessible, inaccessible, manual, QR and closed attendance. Verify personal status independently of clock actions.

### Tests first

- [ ] T079 [P] [US5] Extend `src/app/api/__tests__/attendance-history.pglite.test.ts` with colleague isolation, latest visible action, manual endpoint visibility, recorder/reason omission, revoked branch, inactive activity, empty scope, unresolved scope and preserved calendar evidence after timezone changes.
- [ ] T080 [P] [US5] Write failing loading, open, closed, empty, assistance-required, translated status and formatting tests in `src/components/attendance/__tests__/AttendanceStatus.test.tsx`.
- [ ] T081 [P] [US5] Write failing navigation tests in `src/lib/navigation/__tests__/module-sidebar-scope.test.ts` for HR entries across every business type without `salonOnly`. Verify personal status for eligible employees, QR display/configuration for `displayAttendanceQr` holders within scope, denied access and absence of HR-management or payroll prerequisites for personal status.
- [ ] T082 [US5] Run T079–T081 using `npx jest --maxWorkers=1 --runTestsByPath` before implementing dedicated personal presentation.

### Implementation

- [ ] T083 [US5] Complete historical endpoint selection, visibility, equal-effective-time ordering and assistance redaction in `src/lib/attendance/history.ts` and `src/app/api/my/attendance/route.ts` from `data-model.md` §§2–3 for `attendance_records.clock_in_local_date`, `attendance_records.clock_in_local_time`, `attendance_records.clock_in_timezone`, `attendance_records.clock_in_offset_minutes`, `attendance_records.clock_out_local_date`, `attendance_records.clock_out_local_time`, `attendance_records.clock_out_timezone`, `attendance_records.clock_out_offset_minutes`, `attendance_window_consumptions.occurred_at`, `attendance_window_consumptions.recorded_at` and `attendance_window_consumptions.id`. Preserve stored endpoint calendar evidence and exclude manager-only metadata.
- [ ] T084 [P] [US5] Implement `src/components/attendance/AttendanceStatus.tsx` with personal status, latest authorized action, assistance and refresh behavior using `src/i18n/formatting.ts` and ui-sdk. Format stored evidence without recalculating historical business dates against current configuration.
- [ ] T085 [P] [US5] Add personal status, assistance, navigation and latest-action translations in `messages/ar/staff.json`, `messages/en/staff.json`, `messages/ar/nav.json` and `messages/en/nav.json`.
- [ ] T086 [US5] Integrate personal status and independent attendance navigation in `src/app/c/[slug]/attendance/page.tsx`, `src/app/c/[slug]/dashboard/page.tsx` and `src/lib/navigation/module-sidebar.ts`. Place personal status and QR display/configuration under HR across business types without `salonOnly`. Preserve employee eligibility, `displayAttendanceQr`, branch scope and unrelated permissions. Depends on T081, T083–T085 and T125.
- [ ] T087 [US5] Run T079–T081 and T029. Validate self-only history, assistance, current branch filtering, manual endpoint visibility and historical evidence against `contracts/personal-history.md`.

**Checkpoint**: Personal status cannot expose colleagues, manager-only metadata or inaccessible branch evidence.

## Phase 8 — User Story 6: Manager Correction (Priority: P2)

**Goal**: An authorized manager records a missing current-business-day endpoint for another eligible employee without a camera or QR challenge.

**Independent test**: Use Manager A and Employee 1 at A1. Record Clock In and Clock Out in separate windows without an active display. Verify one completed interval, two attributed manual consumptions, two activity-log entries and correct personal status. Repeat with a branch timezone override.

### Tests first

- [ ] T107 [P] [US6] Write failing GET and POST contract tests in `src/app/api/__tests__/attendance-manager-correction.pglite.test.ts` against `contracts/manager-correction.md`. Cover strict requests, fresh `manageEmployees`, module and override decisions, branch scope, authorized retail corrections, target eligibility, self-correction, cross-tenant selection, minimal GET projections, expected interval ID, required key, reason bounds, effective `timeZone` and `businessDate`, forbidden client timezone fields, date-bound errors, replay authorization, no-store and recorder-specific throttling. Cover FR-061–FR-064 and FR-068.
- [ ] T108 [P] [US6] Write failing transaction tests in `src/lib/attendance/__tests__/manager-correction.pglite.test.ts` for both actions, reason normalization, Unicode boundaries, database recording time, current-business-day validation, branch precedence, null and invalid branch fallback, non-Kuwait tenant, differing branch/tenant dates, exact midnight, previous-date rejection within 24 hours, daylight-saving changes, overnight closure, chronology, all four source combinations, activity-log content, missing signing configuration, audit failure, post-audit rollback and identical replay after midnight. Use `quickstart.md` §§11 and 19–20. Cover FR-064–FR-067 and SC-007, SC-016–SC-019.
- [ ] T109 [P] [US6] Extend `src/lib/attendance/__tests__/clock-concurrency.pg.test.ts` after T072 with genuine independent-connection races from `quickstart.md` §20. Include QR versus manager actions, competing managers, same-window opposite actions, cross-branch opens, stale closures, correction-window coordination, identical retries, deterministic user locking and a correction blocked across local midnight. Verify the post-lock recording instant controls eligibility.
- [ ] T110 [P] [US6] Write failing tests in `src/components/attendance/__tests__/AttendanceManagerCorrection.test.tsx` and extend `src/lib/navigation/__tests__/module-sidebar-scope.test.ts` after T081. Cover permission visibility, managers without profiles, scoped options, stale response cancellation, branch changes, expected interval propagation, reason validation, server-provided business timezone and date, ambiguous/nonexistent local times, translated confirmation, earlier-day rejection, refresh after midnight, offline prevention and identical retry. Extend `src/app/api/__tests__/attendance-history.pglite.test.ts` with mixed-source privacy assertions.
- [ ] T111 [US6] Execute T107–T110 with `npx jest --maxWorkers=1 --runTestsByPath`. Confirm expected failures before implementation and preserve passing QR protections.

### Implementation

- [ ] T112 [US6] Implement strict correction GET and POST validation in `src/lib/validation/schemas/attendance.ts` following `contracts/manager-correction.md` and `data-model.md` §3 for `attendance_window_consumptions.action`, `attendance_window_consumptions.reason`, `attendance_window_consumptions.occurred_at` and `attendance_window_consumptions.attendance_id`. Require the single UUID key, trimmed 1–500 Unicode code-point reason, optional offset-bearing effective instant and action-specific expected interval. Reject supplied source, recorder, timezone and business-date fields. Depends on T111.
- [ ] T113 [US6] Extend `src/lib/attendance/access.ts` using `src/lib/auth/require-fresh-permission.ts`, `src/lib/branches/scope.ts` and `src/lib/branches/staff.ts`. Implement recorder and subject authorization from `data-model.md` §1 for `users.id`, `users.tenant_id`, `users.account_id`, `users.full_name`, `users.is_active`, `users.access_mode`, `account_tenants.account_id`, `account_tenants.tenant_id`, `account_tenants.is_active`, `employee_profiles.tenant_id`, `employee_profiles.user_id`, `employee_profiles.employment_status`, `branches.id`, `branches.tenant_id`, `branches.activity_id`, `branches.is_active`, `activities.id`, `activities.tenant_id` and `activities.is_active`. Use T125 for selection, writes and replay. Require distinct recorder and subject, fresh `manageEmployees` and both branch checks. Use these checks through `validatePunch(ctx)` for POST. Depends on T020, T111 and T125.
- [ ] T114 [US6] Implement scoped branch, employee and selection reads in `src/lib/attendance/manager-correction.ts` and GET in `src/app/api/attendance/manager-correction/route.ts` according to `contracts/manager-correction.md`. Use `data-model.md` §§1–2 for `users.full_name`, `branches.name`, `branches.name_ar`, `branches.code`, `branches.timezone`, `tenants.timezone`, `attendance_records.id`, `attendance_records.tenant_id`, `attendance_records.user_id`, `attendance_records.branch_id` and `attendance_records.clock_out_at`. Reuse existing `resolveEffectiveTimeZone({ branchTimeZone, tenantTimeZone })` from `src/lib/utils/date-format.ts:48`. Derive `businessDate` from authoritative `serverNow` in that timezone. Return minimum data and redact inaccessible intervals. Register `F` in `src/lib/branches/scope-coverage.ts`. Depends on T112–T113.
- [ ] T115 [US6] Implement correction in `src/lib/attendance/manager-correction.ts` using shared transitions in `src/lib/attendance/clock.ts`, coordination in `src/lib/attendance/windows.ts`, existing `src/lib/idempotency/server.ts` and `logActivityTx` from `src/lib/utils/activity-log.ts`. Follow `data-model.md` §§1–3 and §9 for `branches.timezone`, `tenants.timezone`, `attendance_records.user_id`, `attendance_records.branch_id`, `attendance_records.clock_in_at`, `attendance_records.clock_out_at`, `attendance_window_consumptions.tenant_id`, `attendance_window_consumptions.user_id`, `attendance_window_consumptions.attendance_id`, `attendance_window_consumptions.branch_id`, `attendance_window_consumptions.action`, `attendance_window_consumptions.source`, `attendance_window_consumptions.recorded_by`, `attendance_window_consumptions.reason`, `attendance_window_consumptions.recorded_at`, `attendance_window_consumptions.occurred_at`, `attendance_window_consumptions.window_start`, `attendance_window_consumptions.window_end`, `attendance_window_consumptions.window_seconds`, `attendance_window_consumptions.signing_key_id` and `attendance_window_consumptions.token_version`. Reuse `resolveEffectiveTimeZone({ branchTimeZone, tenantTimeZone })` from `src/lib/utils/date-format.ts:48` with current authorized candidates. Capture recording time after blocking locks. Use `validatePunch(ctx)` to reject future instants and earlier Gregorian business dates in the same resolved timezone. Enforce chronology, shared subject locking, mixed-source uniqueness, manual attribution, null signing evidence, transactional audit, authorized replay and complete rollback. Do not apply the new-write date bound to committed authorized replays. Do not create another timezone resolver. Depends on T038, T049, T075, T104, T114 and T122.
- [ ] T116 [US6] Implement POST in `src/app/api/attendance/manager-correction/route.ts`, including authenticated tenant transaction, strict input, required key, `attendance.manager-correction.v1`, stable errors, no-store and rollback-safe mapping. Call `validatePunch(ctx)` through T115 for both actions, including independent `attendance-correction` admission. Stop on refusal. Return `422 CORRECTION_OUTSIDE_BUSINESS_DAY` for earlier business dates and `422 CORRECTION_IN_FUTURE` for future instants. Register `B` in `src/lib/branches/scope-coverage.ts`. Use `data-model.md` §5 for `attendance_rate_limits.category`, `attendance_rate_limits.user_id` and `attendance_rate_limits.tenant_id`. Depends on T112, T113, T115 and T122.
- [ ] T117 [P] [US6] Add Arabic and English manager navigation, employee selection, mandatory reason, current-business-day bound, resolved timezone, earlier-date and future-time rejection, confirmation, invalid chronology, uncertain outcome, replay and authorization translations in `messages/ar/staff.json`, `messages/en/staff.json`, `messages/ar/nav.json` and `messages/en/nav.json`. Serialize after previous catalog updates. Depends on T111.
- [ ] T118 [US6] Implement ui-sdk controls in `src/components/attendance/AttendanceManagerCorrection.tsx` and integrate `src/app/c/[slug]/attendance/manager-correction/page.tsx`. Require explicit confirmation, scoped selection, interval binding, trimmed reason feedback, server-provided effective timezone and business date, offset-safe time selection, current-date restriction, server-now behavior, volatile key, identical retry, refresh after date-bound rejection, offline prevention and stale-response cancellation. No scanner or decoder dependency. Depends on T114, T116 and T117.
- [ ] T119 [US6] Integrate manager navigation in `src/lib/navigation/module-sidebar.ts` and applicable authenticated navigation using existing `manageEmployees` semantics. Preserve personal and display routing, manager access without a profile and server enforcement. Verify `src/lib/attendance/history.ts` and `src/app/api/my/attendance/route.ts` preserve mixed-source status and omit correction metadata. Depends on T118 and T086.
- [ ] T120 [US6] Run T107–T110, T102, T105, all T121 cases, QR regressions and all seven handler assertions in `src/__tests__/attendance-inventory.test.ts`. Execute `quickstart.md` §§11 and 19–20, including at least 50 additional mixed-source and competing-manager race trials. Record branch override, tenant fallback, midnight, after-lock validation and replay evidence for SC-007 and SC-016–SC-019. Depends on T112–T119.

**Checkpoint**: Both manager actions work without a camera or active display. Every committed manual action has one matching audit. Earlier-business-day corrections are rejected. Unauthorized operations, failed audits and competing writes preserve attendance invariants.

## Phase 9 — Polish, Cross-Cutting Verification and Release Gates

**Purpose**: Complete privacy, financial regression, responsive, browser, migration and delivery evidence.

### Cross-cutting tests first

- [ ] T088 [P] Write failing sanitized diagnostic, token omission, response cache, error-report, correction reason, manager identity and camera-data privacy assertions in `src/lib/attendance/__tests__/privacy.test.ts`.
- [ ] T089 [P] Write two-tenant financial and HR regression tests in `src/lib/attendance/__tests__/attendance-regression.pglite.test.ts` covering both sources and unchanged POS opening/closing entries, sales, refunds, cash, commissions, salary slips, payroll and leave.
- [ ] T090 [P] Write browser tests in `e2e/tests/attendance/salon-qr-attendance.spec.ts` for native and deferred scanning, camera manager-assistance recovery, manager-only correction, differing branch and tenant dates, interrupted submissions, mixed-source status, display privacy, responsiveness and production network loading.
- [ ] T091 Run T088–T090 against the integrated six-story feature. Confirm missing privacy or browser behavior before corrective implementation. Preserve passing regression assertions.

### Integration and verification

- [ ] T092 Implement sanitized diagnostic classification in `src/lib/attendance/diagnostics.ts` and integrate with `src/app/api/attendance/clock/route.ts`, `src/app/api/attendance/display-token/route.ts`, `src/app/api/attendance/settings/route.ts` and `src/app/api/attendance/manager-correction/route.ts`. Verify `src/app/api/my/attendance/route.ts` preserves response privacy. Exclude correction reasons from diagnostics.
- [ ] T093 Verify `src/lib/branches/scope-coverage.ts`, `src/__tests__/attendance-inventory.test.ts`, `src/__tests__/branch-scope-ratchet.test.ts`, `src/__tests__/tenant-isolation-inventory.test.ts` and `src/__tests__/rls-coverage.test.ts`. Require all seven operations and preserve existing exemptions and ratchet requirements.
- [ ] T094 Verify `src/lib/db/schema.ts`, `drizzle/meta/_journal.json`, `drizzle/0170_salon_qr_attendance.sql` and `drizzle/meta/0170_snapshot.json` against `src/lib/db/__tests__/schema-catalog.pglite.test.ts`, `src/lib/db/__tests__/schema-indexes.pglite.test.ts`, `src/lib/db/__tests__/schema-nullability.pglite.test.ts` and `src/lib/db/__tests__/app-user-grants.pglite.test.ts`. Verify clean `npm run db:generate` output without database mutation. Include source-specific constraints, recorder references and unchanged timezone columns.
- [ ] T095 Verify complete normal-trigger deletion in `src/lib/billing/__tests__/delete-tenant-attendance.pglite.test.ts` and preserve `src/lib/billing/__tests__/delete-tenant-salon-commissions.pglite.test.ts`. Include mixed-source evidence and manager audits. A trigger-disabled diagnostic cannot establish SC-010.
- [ ] T096 Run `npm run build` followed by `node scripts/check-attendance-bundle.mjs`. Verify positive module ownership and zero initial `jsqr` inclusion using `scripts/check-attendance-bundle.mjs` and `src/__tests__/attendance-bundle.test.ts`, including the manager route.
- [ ] T097 Execute `e2e/tests/attendance/salon-qr-attendance.spec.ts`, verify native-capable and iOS Safari camera behavior, measure SC-001 independently for both QR actions, and record all changed-screen checks from `quickstart.md` §§11–14 and 19.
- [ ] T098 Run every affected Jest path using `npx jest --maxWorkers=1 --runTestsByPath` according to the batches below. Include manager suites, shared timezone cases, `src/lib/attendance/__tests__/attendance-regression.pglite.test.ts` and `src/lib/attendance/__tests__/privacy.test.ts`. Preserve individual failure and rerun evidence.
- [ ] T099 Run `npx tsc --noEmit --incremental false -p .` against `tsconfig.json` and `npx eslint .` using repository lint configuration. Require successful TypeScript validation and zero ESLint errors.
- [ ] T100 Run `npm run validate:migrations` against `drizzle/meta/_journal.json` and full constitutional `npx jest --ci` using `jest.config.js`. Document isolated load-only reruns without weakening coverage.
- [ ] T101 Reconcile SC-001–SC-019 against `quickstart.md`. Prepare the PR body with `New dependencies`, exact pin, installed license evidence, bundle evidence, migration number, data-change disclosure, approved current-business-day correction rule, shared resolver reuse, transactional audit evidence and remaining limitations. Record earlier-business-day corrections as 4.8/4.9 attendance reporting and payroll follow-up. Follow `docs/pospay/PIPELINE.md` HEAVY review, independent reviewer-family, local round and GitHub bot requirements. Lead commits, PM merges, ops verifies after merge.

**Checkpoint**: Every release acceptance criterion has actual evidence. No unresolved mandatory test, migration, bundle, isolation, deletion or review gate remains.

## Dependencies and Execution Order

| Phase | Prerequisites |
|---|---|
| Setup | Existing repository checkout |
| Foundation | T001–T003 |
| US1 | Foundation including T102–T104 and T121–T122. B2 starts with T123–T124, then T125–T126 before routes |
| US2 | US1 shared transaction and scanner |
| US3 | Foundation, T104, T125–T126 and shared validation conventions |
| US4 | US1 and US2 transitions, US3 for integrated issuance races |
| US5 | US1 personal-read service and US2 status semantics |
| US6 | Foundation, shared transitions, US3 coordination, US4 replay and US5 visibility |
| Polish | All six stories, including T120 |

### Blocking dependencies

- T013 records failures for T102 and T121 before foundational implementation.
- T018 uses PM-assigned `0170` after `0169` in journal order.
- T014, T015, T103, T016 and T017 modify the schema sequentially.
- T019 completes before protected display integration.
- T020 and T021 supply the B1 baseline. After T026, record failing T123 and T124 before T125 and T126. Complete both fixes and pass both suites before implementing any attendance route, starting with T037 and T039.
- T021–T023 and T104 supply signing, counters and coordinated windows.
- T122 follows T013, T020–T023, T104 and T121. Complete it before US1 T039, US2 T050 and US6 T116.
- T026 verifies the T121 unit tests. T044 verifies Clock In, T053 verifies both QR paths and T120 verifies all three paths including manager correction POST.
- T024 and T095 require complete lifecycle handling.
- T033 includes T105 before scanner implementation.
- T106 completes before T043.
- T037 supplies branch options and the expected interval for employee Clock Out.
- T038 establishes shared endpoint construction using the existing timezone resolver.
- T049 reuses T038 while preserving original endpoint evidence.
- T037, T039, T062, T063, T114 and T116 update shared handler inventory sequentially.
- T034 precedes decoder runtime implementation.
- T041 precedes production bundle verification.
- T111 establishes manager failures before T112–T119.
- T114 supplies scoped selection and resolved business date.
- T115 uses T122 to re-evaluate the bound after blocking locks and provides transactional correction and audit.
- T120 completes before Phase 9.
- T096 requires a successful production build.
- T101 requires all mandatory verification gates.

### Parallel opportunities

| Group | Eligible tasks |
|---|---|
| Setup | T002 and T003 |
| Foundational tests | T004–T012 and T121, with T102 after T004, T005 and T009 |
| Foundation implementation | T019–T025 after individual prerequisites |
| B2 prerequisites | T123 and T124 after T026, then T125 and T126 after both failing runs |
| US1 tests | T027–T032, followed by T105 |
| US1 implementation | T035, T036, T040, T041 and T042 where prerequisites permit |
| US2 tests | T045–T047 |
| US3 tests | T054–T058 |
| US3 interface | T064–T066 |
| US4 tests | T070–T073 |
| US5 tests | T079–T081 |
| US5 presentation | T084–T085 |
| US6 tests | T107–T110 |
| US6 translations | T117 alongside independent backend work |
| Cross-cutting tests | T088–T090 |

Serialize shared-file modifications, including translation catalogs, `clock.ts`, `windows.ts`, `attendance/page.tsx`, `schema.ts`, `manager-correction.ts` and `scope-coverage.ts`.

## Parallel Execution Examples

- US1 API and persistence tests T027–T028 can proceed alongside scanner and dependency tests T030–T032. T105 follows T030.
- US2 contract T045, persistence T046 and interface T047 are independent.
- US3 contract tests T054–T055 can proceed alongside interface tests T056–T057.
- US4 T070–T073 cover replay, rollback, genuine races and client recovery.
- US5 T079–T081 cover visibility, status presentation and navigation.
- US6 T107–T110 cover requests, calendar and audit persistence, genuine races, interaction and personal privacy.

## Targeted Gate Batches

Run after the relevant files exist and repeat at T098.

### Database and authorization

```bash
npx jest --maxWorkers=1 --runTestsByPath src/lib/db/__tests__/attendance-migration.pglite.test.ts src/lib/db/__tests__/attendance-rls.pglite.test.ts src/lib/auth/__tests__/attendance-permission.pglite.test.ts src/app/api/__tests__/attendance-access.pglite.test.ts src/lib/attendance/__tests__/rate-limit.pglite.test.ts src/lib/billing/__tests__/delete-tenant-attendance.pglite.test.ts
```

### Domain and API

```bash
npx jest --maxWorkers=1 --runTestsByPath src/lib/attendance/__tests__/punch-policy.test.ts src/app/api/__tests__/attendance-punch-policy.pglite.test.ts src/lib/attendance/__tests__/token.test.ts src/lib/attendance/__tests__/windows.pglite.test.ts src/lib/attendance/__tests__/clock.pglite.test.ts src/lib/attendance/__tests__/clock-out.pglite.test.ts src/app/api/__tests__/attendance-clock.pglite.test.ts src/app/api/__tests__/attendance-clock-out.pglite.test.ts src/app/api/__tests__/attendance-display-token.pglite.test.ts src/app/api/__tests__/attendance-settings.pglite.test.ts src/app/api/__tests__/attendance-replay.pglite.test.ts src/app/api/__tests__/attendance-history.pglite.test.ts
```

### Manager correction

```bash
npx jest --maxWorkers=1 --runTestsByPath src/app/api/__tests__/attendance-manager-correction.pglite.test.ts src/lib/attendance/__tests__/manager-correction.pglite.test.ts src/components/attendance/__tests__/AttendanceManagerCorrection.test.tsx
```

### Scanner and presentation

```bash
npx jest --maxWorkers=1 --runTestsByPath src/components/attendance/__tests__/AttendanceScanner.test.tsx src/components/attendance/__tests__/AttendanceDecoder.test.tsx src/components/attendance/__tests__/AttendanceClockOut.test.tsx src/components/attendance/__tests__/AttendanceDisplay.test.tsx src/components/attendance/__tests__/AttendanceRotationSettings.test.tsx src/components/attendance/__tests__/AttendanceRecovery.test.tsx src/components/attendance/__tests__/AttendanceStatus.test.tsx src/lib/navigation/__tests__/module-sidebar-scope.test.ts src/__tests__/attendance-bundle.test.ts
```

### Inventory, lifecycle and regression

```bash
npx jest --maxWorkers=1 --runTestsByPath src/__tests__/attendance-inventory.test.ts src/__tests__/branch-scope-ratchet.test.ts src/__tests__/tenant-isolation-inventory.test.ts src/__tests__/rls-coverage.test.ts src/lib/db/__tests__/app-user-grants.pglite.test.ts src/lib/db/__tests__/schema-catalog.pglite.test.ts src/lib/db/__tests__/schema-indexes.pglite.test.ts src/lib/db/__tests__/schema-nullability.pglite.test.ts src/lib/billing/__tests__/delete-tenant-salon-commissions.pglite.test.ts src/lib/attendance/__tests__/attendance-regression.pglite.test.ts src/lib/attendance/__tests__/privacy.test.ts
```

### Real concurrency

Use only a disposable local PostgreSQL instance for the race-specific suite.

```bash
npx jest --maxWorkers=1 --runTestsByPath src/lib/attendance/__tests__/clock-concurrency.pg.test.ts
```

Include the original 100 repeated/concurrent trials and 50 additional manager or mixed-source race trials.

### Full constitutional gates

```bash
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

Targeted execution supplements the complete constitutional Jest gate.

## Implementation Strategy

### First independently testable increment

Complete Phases 1–3, including T102–T106 and T121–T126 in their assigned positions.

Validate Clock In with issued-window fixtures, two-tenant persistence and effective business timezone evidence.

### Integrated P1 workflow

Complete T045–T069 after the first increment.

Validate Clock In, Clock Out, operator settings and rotating presentation together.

### Complete station

Complete T070–T087, then T107–T120, followed by T088–T101.

Validate recovery, personal status, approved manager correction, same-business-day eligibility, transactional audit, privacy, concurrency, lifecycle, bundle isolation and all constitutional gates.

### Delivery authority

Implementers do not commit or push.

The lead reviews and commits.

The PM coordinates HEAVY review and merges after required approvals and CI.

Production writes, signing material changes and deployment remain independently controlled by the owner.

## Task Summary

| Phase | Tasks | Count |
|---|---|---:|
| Setup | T001–T003 | 3 |
| Foundation | T004–T026, T102–T104, T121–T122 | 28 |
| US1 | T123–T126, T027–T044, T105–T106 | 24 |
| US2 | T045–T053 | 9 |
| US3 | T054–T069 | 16 |
| US4 | T070–T078 | 9 |
| US5 | T079–T087 | 9 |
| US6 | T107–T120 | 14 |
| Polish | T088–T101 | 14 |
| Total | T001–T126 | 126 |

