# Implementation Plan: Salon 4.7 — QR Attendance

**Branch**: `feat/salon-4-7`  
**Date**: 2026-12-13  
**Spec**: [spec.md](./spec.md)  
**Station**: 4.7  
**Migration**: `0170`  
**Constitution**: POSPAY_NEW 1.1.1  
**Review tier**: HEAVY

## Summary

Implement authenticated branch QR attendance and approved manager correction for missing attendance endpoints across all business types with employees.

Use PostgreSQL for authoritative time, durable consumption, idempotency and concurrency coordination.

Reuse station 1.7 timezone validation, station 1.9 branch scope, station 1.10 idempotency, station 2.7 formatting and effective timezone resolution, existing employee eligibility and transactional activity logging.

Keep attendance independent of financial operations and POS assignments.

## Binding Decisions

| Area | Decision |
|---|---|
| Personal eligibility | Active existing local user, active employee profile and applicable active membership |
| Display | Fresh `displayAttendanceQr` with current branch scope |
| Display defaults | `owner`, `manager`, `hr_manager` |
| Correction authority | Fresh existing `manageEmployees` and branch access |
| Correction subject | Another eligible employee authorized to work at the branch |
| Correction approval | PM, 2026-12-13 |
| Correction bound | Current business day only |
| Effective timezone | Existing `resolveEffectiveTimeZone({ branchTimeZone, tenantTimeZone })` |
| Business day | Gregorian calendar date in the resolved timezone, beginning at local midnight |
| Historical corrections | Excluded, follow-up for 4.8/4.9 |
| Rotation | Numeric 30, 45 or 60 seconds, default 30 |
| Storage | Tenant default and branch override in one settings table |
| Window transition | Preserve established windows until original expiry |
| Time | PostgreSQL `clock_timestamp()` after relevant locks |
| Replay | Atomic personal window consumption and station 1.10 |
| Rate limiting | Dedicated tenant-owned attendance counters |
| Rendering | Existing `bwip-js/browser` |
| Decoding | Native QR-capable `BarcodeDetector` followed by scan-only dynamic `jsqr` |
| Dependency | Exact `jsqr@1.4.0`, Apache-2.0 verification |
| Camera failure | Localized recovery, another supported device and manager assistance |
| Employee-entered codes | Forbidden |
| Correction audit | Await `logActivityTx` inside the attendance transaction |
| Review | HEAVY |

### Implementation choices

- Explicit offset-bearing effective instant or database recording time.
- Trimmed reason of 1–500 Unicode code points.
- No manager self-correction.
- Ten correction write attempts per recorder per tenant per 60 seconds.
- Manager-only correction screen with scoped selection data.
- One shared submission window across QR and manual sources.

## Technical Context

**Language and runtime**: TypeScript 5, Next.js `^16.4.6`, React `19.2.3`, Node.js server runtime.

**Dependencies**: Drizzle ORM `^0.45.4`, Zod 4, next-intl 4, `@ui-sdk/react`, `bwip-js`, Node.js `crypto` and `jsqr@1.4.0`.

**Storage**: PostgreSQL 18, four new tenant tables and existing identity, hierarchy, idempotency and activity-log tables.

**Testing**: Jest 30, Testing Library, PGlite, controlled clocks, isolated concurrency tests and production-build browser verification.

**Platform**: Authenticated tenant web application over HTTPS.

**Scope**: Three primary screens, operator configuration, five API route files, seven HTTP operations, four attendance tables and one numbered migration.

## Architecture

### Identity and authorization

Implement attendance-specific identity resolution in `src/lib/attendance/access.ts`.

Resolve a unique existing tenant-local user without provisioning or linking. Require active membership where applicable and reject ambiguous relationships.

Resolve current branch scope from the verified local actor inside the protected operation transaction. Re-evaluate after any preceding admission-control transaction.

Use `requireFreshPermission` for display, settings and manager authorization, supplying the account identity required for membership verification.

| Operation | Authenticated actor | Attendance subject |
|---|---|---|
| Personal QR | Eligible employee | Same employee |
| Display or configuration | Authorized display operator | None |
| Manager correction | Authorized `manageEmployees` holder | Another eligible employee |

Reuse `src/lib/branches/staff.ts` where appropriate. Independently enforce employee profile, membership and target branch eligibility.

Reject unresolved scope, ambiguous identity, inactive targets, self-correction, inactive branches or parent activities and disabled attendance.

### Attendance enablement and navigation (owner, 2026-12-14)

Use `isAttendanceEnabledFor(tenant/activity)` in `src/lib/attendance/enablement.ts` as the only enablement check. It returns `true` for every business type in 4.7. Future module control will supply a per-company toggle here. Keep migration `0170` unchanged.

In B2, remove the B1 salon predicate at `src/lib/attendance/access.ts:89`. Use tenant-scoped data for the helper. Apply it to branch lists, settings, display, personal status, punches, corrections and replay authorization. No route or query filters attendance by business type. Keep `validatePunch(ctx)` as the shared write policy.

Place personal status and QR display/configuration under HR for every business type without `salonOnly`. Retain employee eligibility for personal access and fresh `displayAttendanceQr` with existing scope for operators. Preserve `manageEmployees` for corrections.

Issue and verify only purpose `attendance` in `src/lib/attendance/token.ts`. No production tokens have been issued, so `salon-attendance` needs no transitional support.

### API surface

| Method | Path | Contract |
|---|---|---|
| POST | `/api/attendance/clock` | [clock.md](./contracts/clock.md) |
| POST | `/api/attendance/display-token` | [display-token.md](./contracts/display-token.md) |
| GET | `/api/attendance/settings` | [settings.md](./contracts/settings.md) |
| PUT | `/api/attendance/settings` | [settings.md](./contracts/settings.md) |
| GET | `/api/my/attendance` | [personal-history.md](./contracts/personal-history.md) |
| GET | `/api/attendance/manager-correction` | [manager-correction.md](./contracts/manager-correction.md) |
| POST | `/api/attendance/manager-correction` | [manager-correction.md](./contracts/manager-correction.md) |

Use strict schemas and stable machine-readable errors.

Apply `Cache-Control: private, no-store` on successes, failures and replays.

Personal routes reject substitute identity and correction fields.

### Persistence

| Export | Table | Responsibility |
|---|---|---|
| `attendanceRecords` | `attendance_records` | Open and completed intervals |
| `attendanceWindowConsumptions` | `attendance_window_consumptions` | Immutable source attribution and shared personal-window evidence |
| `attendanceQrSettings` | `attendance_qr_settings` | Configuration and branch-window coordination |
| `attendanceRateLimits` | `attendance_rate_limits` | Atomic tenant-local admission counters |

Migration `0138` prevents tenant-context writes to `rate_limit_attempts`. Preserve existing platform grants, privileged connection inventories and tenant exemptions.

Store `source`, `recorded_by`, `reason` and `recorded_at` on each action consumption.

The effective instant is `occurred_at`. The authoritative submission instant is `recorded_at`.

### Shared business timezone and calendar

**PM decision, 2026-12-13**

Existing schema inputs:

| Field | Definition | Source |
|---|---|---|
| `branches.timezone` | Nullable `text` | `src/lib/db/schema.ts:894` |
| `tenants.timezone` | Non-null `varchar(50)`, default `Asia/Kuwait` | `src/lib/db/schema.ts:324` |

Read both candidates through authorized tenant-scoped queries.

Import the existing station 2.7 resolver:

```ts
import { resolveEffectiveTimeZone } from '@/lib/utils/date-format'
```

Use exactly the relevant candidates:

```ts
const effectiveTimeZone = resolveEffectiveTimeZone({
  branchTimeZone: branch.timezone,
  tenantTimeZone: tenant.timezone,
})
```

`src/lib/utils/date-format.ts:48` already delegates to `resolveTimeZone` in `src/i18n/formatting.ts`, which uses `isValidTimeZone` from `src/lib/branches/timezone.ts`.

The first valid branch candidate wins. Otherwise the tenant candidate applies. Existing deterministic final fallback behavior remains unchanged.

Do not pass document, aggregate, browser, device or request-supplied timezone candidates.

Do not add another timezone resolver, duplicate IANA validation, change global formatting behavior or modify either existing timezone column.

Use the resolved value for:

1. QR Clock In endpoint evidence.
2. QR Clock Out endpoint evidence.
3. Manager correction selection `timeZone` and `businessDate`.
4. Manager correction date validation.
5. Manual endpoint evidence.
6. Effective-time confirmation in the manager interface.

Use Gregorian calendar parts in the resolved timezone when deriving machine-readable dates and wall-clock evidence. Keep presentation preferences separate from authorization comparisons.

For each new write, obtain current authorized timezone inputs inside the protected transaction. Resolve the effective timezone once for that operation and use it consistently.

Historical endpoints retain their stored timezone, date, time and offset.

### Issuance and shared window coordination

1. Authenticate and resolve the local operator.
2. Commit the issuance allowance independently.
3. Revalidate identity, permission, scope, active branch and parent activity, and attendance enablement under FR-006.
4. Establish or read the tenant settings row.
5. Acquire the tenant-default read lock before the branch lock.
6. Capture authoritative time.
7. Reuse an active established window or establish the next aligned window.
8. Sign the validated payload with the active attendance key.
9. Return issued duration, authoritative time and branch information.

Concurrent operators share window boundaries.

A settings change cannot reset an active window.

Implement reusable window establishment in `src/lib/attendance/windows.ts`. Authorized corrections can establish or reuse a submission window without issuing a token.

A correction cannot change rotation configuration, extend an active window or obtain signing material.

Subsequent display issuance reuses the established window for its remaining validity.

QR actions require authenticated challenges matching established windows.

Both sources consume the same personal uniqueness resource.

Window alignment, expiry and consumption use absolute instants. Business-day boundaries do not reset submission windows.

### Shared punch policy

QR Clock In, QR Clock Out and manager correction POST must each call `validatePunch(ctx)` in `src/lib/attendance/punch-policy.ts` before writing attendance. The function returns `{ ok: true }` or `{ ok: false, code, status }`. Routes pass through a refusal's code and HTTP status without repeating policy checks.

Compose only the existing 4.7 rules in the order required by [clock.md](./contracts/clock.md) and [manager-correction.md](./contracts/manager-correction.md).

- Resolve the local actor and commit the applicable rate limit independently. Revalidate identity, eligibility and scope inside the protected transaction, including both recorder and subject for corrections.
- For new QR writes, validate the token against the established branch window. For corrections, coordinate the shared window without a token and enforce the current-business-day bound using post-lock database time and the existing timezone resolver.
- Reauthorize committed replays without rechecking token expiry or the correction date. Preserve the original result.

A refusal leaves intervals, consumptions and correction audits unchanged. The independently committed allowance stands. The transition service retains chronology, uniqueness and conditional closure.

Station 4.8 adds its geofence rule inside `validatePunch` without changing routes. Station 4.7 adds no location columns, fields or request parameters. FR-054 remains in force.

### Shared attendance transitions

Implement common transitions in `src/lib/attendance/clock.ts`.

Serialize each employee's attendance through the existing subject `users` row.

Lock multiple participating user rows in deterministic identifier order, followed by applicable tenant settings, branch coordination and attendance rows.

Use `validatePunch(ctx)` for identity, membership, profile, branch scope and applicable permissions inside the attendance transaction.

Use `runIdempotentWrite` with distinct scopes.

| Operation | Scope | Header |
|---|---|---|
| Employee QR | `attendance.clock.v1` | Station 1.10 optional-header behavior |
| Manager correction | `attendance.manager-correction.v1` | Required UUID |

Authorize committed replays against persisted branch, interval and subject evidence before disclosure.

For new operations, capture authoritative time after blocking locks.

Apply the shared state machine:

- Clock In requires no open interval for the subject in the company.
- Clock Out requires the expected open interval belonging to the subject and selected branch.
- Preserve original Clock In evidence.
- Reject effective instants preceding the subject's latest endpoint.
- Refuse Clock Out earlier than Clock In.
- Reject an already consumed personal submission window.
- Use database uniqueness and conditional closure predicates as concurrent-write protection.

Construct endpoint calendar evidence using the existing timezone resolver.

For QR, `occurredAt` equals `recordedAt`. Employee-supplied timestamps are forbidden.

Write interval and consumption in one transaction. Complete the applicable retry reservation in that transaction.

Map named database conflicts after rollback.

### Manager correction

Implement correction orchestration in `src/lib/attendance/manager-correction.ts`.

The manager form uses `GET /api/attendance/manager-correction` for authorized branch choices, eligible employees and permitted actions.

Return the expected interval identifier only when authorized for that employee and branch.

Selection responses obtain their business date from authoritative database time and the existing effective timezone resolver. Selection data is advisory and grants no reservation.

The write accepts a validated subject, branch, explicit action, trimmed mandatory reason, optional effective instant and expected attendance ID for Clock Out.

After relevant blocking locks:

1. Revalidate current authorization and timezone inputs.
2. Capture `recordedAt` using PostgreSQL `clock_timestamp()`.
3. Resolve the effective timezone through `resolveEffectiveTimeZone({ branchTimeZone, tenantTimeZone })`.
4. Use supplied `occurredAt` or `recordedAt`.
5. In `validatePunch(ctx)`, reject a future effective instant.
6. In the same policy, compare both Gregorian local calendar dates in that timezone.
7. Enforce append-only chronological order and interval validity.
8. Coordinate the submission window containing `recordedAt`.
9. Persist endpoint evidence and transactional audit.

Required invariants:

```text
occurredAt <= recordedAt

localDate(occurredAt, effectiveTimeZone)
  = localDate(recordedAt, effectiveTimeZone)

occurredAt >= latestEffectiveEndpoint
  when an earlier endpoint exists

occurredAt >= clockInAt
  when closing an interval
```

An overnight interval can be closed today. A manager cannot supply yesterday's effective Clock Out.

Do not subtract a fixed 24-hour duration, compare UTC date prefixes, trust device dates or reuse an earlier GET business date.

An explicit offset identifies the submitted instant. The resolved branch business timezone determines eligibility.

Use `CORRECTION_IN_FUTURE` for future instants, including future instants on another date. Use `CORRECTION_OUTSIDE_BUSINESS_DAY` for earlier business dates.

Store the effective endpoint and recording instant independently.

Use the same coordinated submission window as QR attendance. Manual actions contain no QR signing evidence.

Await `logActivityTx` from `src/lib/utils/activity-log.ts` using the attendance transaction.

| Attendance action | Activity action |
|---|---|
| `clock_in` | `create` |
| `clock_out` | `update` |

Use `entityType: 'attendance_record'`, interval ID as `entityId` and authenticated manager's local ID as `userId`.

Include subject, branch, action, source, normalized reason, effective instant and recording instant in structured audit metadata.

Audit failure aborts the transaction. Authorized successful replay bypasses mutation, date revalidation and audit insertion.

### Personal status

Provide the complete personal-read contract during US1 to support branch selection and expected interval identification.

US5 completes dedicated status presentation and visibility scenarios.

Return current personal status and the latest authorized endpoint from either source.

Protect the tenant-wide personal open-state check through explicit tenant and user predicates.

Use stored endpoint calendar evidence for historical presentation. Current formatting preferences may change presentation without changing historical business dates.

Exclude manager-only metadata.

### Scanner

Use a client-only scanner component.

Request camera access after explicit action and branch confirmation.

Prefer supported native QR detection. Dynamically import `jsqr` exclusively from the active fallback path in `AttendanceScanner.tsx`.

Avoid static runtime imports, shared re-exports and prefetching.

Stop tracks and pending decoding operations at the end of the scanning lifecycle.

Camera and decoder failures have distinct translated recovery states. Decoder fallback requires usable camera frames.

Camera denial and unavailability provide retry, status refresh, suitable-device guidance and explicit manager assistance.

Employee-entered codes, pasted challenges, image upload and automatic correction requests remain unavailable.

### Display

Render QR locally through `bwip-js/browser` and canvas.

Keep configuration outside presentation.

Suppress unrelated interface elements while preserving authentication, company validation and subscription controls.

Use conservative monotonic countdown handling against authoritative remaining validity.

Discard previous branch responses and clear expired content even when refresh fails.

### Manager interface

Provide `/c/[slug]/attendance/manager-correction`.

Allow independently authorized managers without employee profiles.

Use ui-sdk controls and existing translation and formatting facilities.

Provide:

- Scoped branch and employee selection.
- Explicit permitted action.
- Expected interval binding for Clock Out.
- Mandatory reason with validation and length feedback.
- Effective time defaulting to server now.
- Effective IANA timezone and current business-date identification.
- Confirmation showing employee, branch, action and effective time.
- Volatile idempotency key and identical retry after uncertain submission.
- Refresh after success, authorization changes or date-bound rejection.

Use the server-provided effective timezone when selecting a local time. Reject nonexistent local times and require explicit offset selection for ambiguous local times.

Clear selected employee and interval data on branch changes. Discard stale responses.

Never expose correction controls in the scanner or active presentation.

### Dependency and bundle evidence

Pin `"jsqr": "1.4.0"` in `package.json` and resolve the same version in `package-lock.json`.

Verify installed metadata, distributed license and lockfile integrity.

Identify the decoder module and emitted chunks through production build analysis.

Confirm absence from all initial application and route bundles, including scanner and manager correction routes.

Verify through browser requests that successful native scanning and ordinary manager correction never load the decoder.

Exercise unsupported-native fallback and confirm successful local decoding.

Record actual results in the implementation PR.

## Performance and Acceptance Goals

- At least 95% completion within 10 seconds for each QR action.
- Thirty independent employee actions using one current challenge.
- Zero invalid transitions in at least 100 repeated and concurrent trials.
- Zero invalid transitions in at least 50 additional mixed-source or competing-manager races.
- Twenty consecutive automatic rotations per supported duration.
- Zero initial-bundle decoder inclusion.
- Zero employee camera-failure attendance submissions.
- Exactly one transactional activity-log entry per committed manual endpoint.
- Zero attendance effects following an injected audit failure.
- Zero accepted earlier-business-day corrections.
- Consistent shared-resolution results for QR, manager selection and manager mutation.

## Constitution Check

| Principle | Design and required proof |
|---|---|
| I. Tenant Isolation | Tenant wrappers, explicit predicates, composite references, standard RLS and two-tenant PGlite tests |
| II. Money Correctness | No financial calculations or writes. Verify unchanged financial and HR state. |
| III. Test-Backed Delivery | Failing tests precede implementation. Use PGlite for persistence. Verify all three paths call `validatePunch(ctx)` and block writes on refusal with two-tenant route tests. Disposable local PostgreSQL only for genuine races. |
| IV. Migration Discipline | PM-assigned `0170`, contiguous numbering, newer journal timestamp, applicable snapshot and clean generation |
| V. Arabic-First, Responsive UI | Existing translations, ui-sdk, Gregorian dates, Latin digits, existing timezone resolution, company preferences and all viewport combinations |
| VI. Production and Secret Safety | Dedicated server-only signing material and sanitized diagnostics. No production configuration or deployment authorization. |
| VII. Spec-Driven Delivery | One station and one shared `validatePunch` for three current write paths. FR-054 excludes location data in 4.7. Station 4.8 extends the policy without route changes. Preserve dated decisions, test-first tasks and independent HEAVY review. |

## Project Structure

```text
specs/011-salon-qr-attendance/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── tasks.md
└── contracts/
    ├── clock.md
    ├── display-token.md
    ├── manager-correction.md
    ├── personal-history.md
    └── settings.md
```

Implementation paths:

```text
package.json
package-lock.json
next.config.ts
drizzle/0170_salon_qr_attendance.sql
drizzle/meta/_journal.json
drizzle/meta/0170_snapshot.json
scripts/check-attendance-bundle.mjs
e2e/tests/attendance/salon-qr-attendance.spec.ts
messages/{ar,en}/{staff,settings,nav}.json
src/app/api/attendance/{clock,display-token,settings,manager-correction}/route.ts
src/app/api/my/attendance/route.ts
src/app/api/__tests__/attendance-*.pglite.test.ts
src/app/c/[slug]/layout.tsx
src/app/c/[slug]/dashboard/page.tsx
src/app/c/[slug]/settings/role-permissions/page.tsx
src/app/c/[slug]/attendance/page.tsx
src/app/c/[slug]/attendance/display/page.tsx
src/app/c/[slug]/attendance/manager-correction/page.tsx
src/components/attendance/AttendanceScanner.tsx
src/components/attendance/AttendanceStatus.tsx
src/components/attendance/AttendanceDisplay.tsx
src/components/attendance/AttendanceRotationSettings.tsx
src/components/attendance/AttendanceManagerCorrection.tsx
src/components/attendance/__tests__/
src/lib/attendance/access.ts
src/lib/attendance/enablement.ts
src/lib/attendance/punch-policy.ts
src/lib/attendance/token.ts
src/lib/attendance/windows.ts
src/lib/attendance/clock.ts
src/lib/attendance/history.ts
src/lib/attendance/settings.ts
src/lib/attendance/manager-correction.ts
src/lib/attendance/rate-limit.ts
src/lib/attendance/diagnostics.ts
src/lib/attendance/test-support/fixtures.ts
src/lib/attendance/__tests__/
src/lib/auth/roles.ts
src/lib/auth/__tests__/attendance-permission.pglite.test.ts
src/lib/branches/scope-coverage.ts
src/lib/billing/delete-tenant.ts
src/lib/billing/__tests__/delete-tenant-attendance.pglite.test.ts
src/lib/db/schema.ts
src/lib/db/__tests__/attendance-migration.pglite.test.ts
src/lib/db/__tests__/attendance-rls.pglite.test.ts
src/lib/navigation/module-sidebar.ts
src/lib/navigation/__tests__/module-sidebar-scope.test.ts
src/lib/validation/schemas/attendance.ts
src/__tests__/attendance-inventory.test.ts
src/__tests__/attendance-bundle.test.ts
```

Existing unchanged dependencies:

```text
src/lib/utils/date-format.ts
src/lib/branches/timezone.ts
src/i18n/formatting.ts
src/i18n/formatting-server.ts
src/lib/branches/scope.ts
src/lib/branches/staff.ts
src/lib/utils/activity-log.ts
src/lib/idempotency/server.ts
```

The PM reserved `0169` for another station and assigned `0170` to station 4.7. Never renumber `0170` after merge.

## Delivery Sequence

1. Validate conventions, installed documentation, existing timezone resolution and dependency evidence.
2. Write foundational failing tests, including attribution, shared-window constraints and punch policy refusals on all three write paths.
3. Implement schema, isolation, authorization, signing, coordination, counters, lifecycle and `validatePunch(ctx)` before the write routes.
4. Start B2 (Phase 3) with T123–T126. Reproduce the B1 access and purpose failures, correct them and pass both suites before routes. Implement US1 Clock In with personal-read prerequisites and camera assistance.
5. Implement US2 Clock Out. Verify the retail Clock In and Clock Out pair and two-tenant isolation with PGlite.
6. Implement US3 presentation and configuration.
7. Implement US4 recovery and concurrency proof.
8. Implement US5 personal attendance presentation.
9. Implement US6 manager correction, transactional audit and mixed-source races.
10. Complete production bundle, calendar-boundary, privacy, regression and responsive verification.
11. Pass targeted and full constitutional gates.
12. Follow independent HEAVY review and merge requirements.

## Deferred Follow-up

Stations 4.8/4.9 must evaluate earlier-business-day corrections alongside attendance reports and payroll implications.

Historical approval rules, adjustment records, reporting revisions and payroll-period treatment remain outside this implementation.

Do not add historical correction flags, tables, permission overrides or bypasses in station 4.7.

## Complexity Tracking

| Decision | Reason |
|---|---|
| Separate consumption table | Database uniqueness across both actions and sources |
| Per-endpoint attribution | Mixed-source intervals retain independent evidence |
| Combined configuration and coordination table | Branch overrides and stable windows without another configuration table |
| Dedicated attendance counters | Platform grants prohibit tenant-role writes to the existing limiter |
| Dedicated correction route | Privileged subject selection remains separate from employee scanning |
| Deferred decoder dependency | Native detection is unavailable in some supported browsers |
| Existing shared timezone resolver | Both sources require identical calendar semantics without another fallback implementation |

No constitutional exception is authorized.

The existing tenant deletion trigger issue requires explicit verification. SC-010 depends on the normal-trigger deletion test passing.

No implementation, migration, deployment or verification execution is claimed by this plan.

