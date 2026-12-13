# Implementation Plan: Salon 4.7 — QR Attendance

**Branch**: `feat/salon-4-7`  
**Date**: 2026-12-13  
**Spec**: [spec.md](./spec.md)  
**Station**: 4.7  
**Migration**: M-47 (number assigned by PM)  
**Constitution**: POSPAY_NEW 1.1.1  
**Review tier**: HEAVY

## Summary

Implement authenticated branch QR attendance with current employee eligibility, tenant isolation, server-controlled rotating challenges and atomic personal attendance transitions.

Use PostgreSQL for authoritative time, durable replay protection and concurrency coordination.

Reuse station 1.9 branch scope and station 1.10 idempotency.

Keep attendance independent of financial operations and POS assignments.

## Binding Decisions

| Area | Decision |
|---|---|
| Personal eligibility | Active existing local user, active employee profile and applicable active membership |
| Display | Fresh `displayAttendanceQr` permission with current branch scope |
| Permission defaults | `owner`, `manager`, `hr_manager` |
| Rotation | Numeric 30, 45 or 60 seconds, default 30 |
| Storage | Tenant default and branch override in one settings table |
| Window transition | Preserve already-issued windows until their original expiry |
| Time | PostgreSQL `clock_timestamp()` after relevant locks |
| Replay | Atomic personal window consumption and station 1.10 |
| Rate limiting | Dedicated tenant-owned attendance counters |
| Rendering | Existing `bwip-js/browser` |
| Decoding | Native QR-capable `BarcodeDetector`, followed by scan-only dynamic `jsqr` fallback |
| Dependency | Exact `jsqr@1.4.0`, Apache-2.0 verification |
| Camera failure | Localized recovery and another supported camera-equipped device |
| Manual entry | Forbidden |
| Review | HEAVY |

## Technical Context

**Language and runtime**: TypeScript 5, Next.js `^16.4.6`, React `19.2.3`, Node.js server runtime.

**Dependencies**: Drizzle ORM `^0.45.4`, Zod 4, next-intl 4, `@ui-sdk/react`, `bwip-js`, Node.js `crypto` and `jsqr@1.4.0`.

**Storage**: PostgreSQL 18, four new tenant tables and existing identity, hierarchy, idempotency and audit tables.

**Testing**: Jest 30, Testing Library, PGlite, controlled clocks, isolated concurrency tests and production-build browser verification.

**Platform**: Authenticated tenant web application over HTTPS.

**Scope**: Two primary screens, operator configuration, four API route files, five HTTP operations, four attendance tables and one numbered migration.

## Architecture

### Identity and authorization

Implement the attendance-specific identity resolver in `src/lib/attendance/access.ts`.

Resolve a unique existing tenant-local user without account provisioning or linking.

Require active membership where applicable and reject ambiguous account or membership relationships.

Resolve current branch scope from the verified local actor within the operation transaction. Re-evaluate it after any earlier admission-control transaction.

Use fresh permission decisions for display and settings.

Account-backed actor authorization must supply the account identity needed for current membership verification.

### API surface

| Method | Path | Contract |
|---|---|---|
| POST | `/api/attendance/clock` | [clock.md](./contracts/clock.md) |
| POST | `/api/attendance/display-token` | [display-token.md](./contracts/display-token.md) |
| GET | `/api/attendance/settings` | [settings.md](./contracts/settings.md) |
| PUT | `/api/attendance/settings` | [settings.md](./contracts/settings.md) |
| GET | `/api/my/attendance` | [personal-history.md](./contracts/personal-history.md) |

Use strict schemas and stable machine-readable errors.

Apply `Cache-Control: private, no-store` on success, failure and replay.

### Persistence

| Export | Table | Responsibility |
|---|---|---|
| `attendanceRecords` | `attendance_records` | Open and completed attendance intervals |
| `attendanceWindowConsumptions` | `attendance_window_consumptions` | Immutable personal action evidence |
| `attendanceQrSettings` | `attendance_qr_settings` | Configuration and branch-window coordination |
| `attendanceRateLimits` | `attendance_rate_limits` | Atomic tenant-local admission counters |

The platform table `rate_limit_attempts` cannot support tenant-context attendance writes under migration `0138`.

Use the fourth table without changing platform grants, privileged connection inventories or tenant exemptions.

### Issuance

1. Authenticate and resolve the local operator.
2. Commit the issuance allowance decision independently.
3. Revalidate identity, permission, scope and active salon eligibility.
4. Establish or read the tenant settings row.
5. Acquire the tenant-default read lock before the branch row lock.
6. Capture authoritative time.
7. Reuse an active issued window or establish the next aligned window.
8. Sign the validated payload with the active attendance key.
9. Return the issued duration, authoritative time and rendered branch information.

Concurrent operators share window boundaries.

A settings change cannot reset an active window.

### Clock transitions

Serialize each employee's attendance operations through the existing local user row.

Revalidate identity, membership, profile and scope within the attendance transaction.

Use `runIdempotentWrite` with operation scope `attendance.clock.v1`.

A committed replay must pass fresh authorization against stored evidence before disclosure.

For new actions, verify the challenge, lock the established branch window against concurrent change, validate the expected attendance state and capture authoritative time after blocking locks.

Write the interval and consumption under one transaction.

Complete the applicable retry reservation in that transaction.

Map database conflicts after transaction rollback.

### Personal status

Provide the complete personal-read contract during US1 to support branch selection and expected interval identification.

US5 completes the dedicated status interface and visibility scenarios.

Return only current personal status and latest authorized action.

Protect the tenant-wide personal open-state check through explicit tenant and user predicates.

### Scanner

Use a client-only scanner component.

Request camera access after explicit action and branch confirmation.

Prefer supported native QR detection.

Load the decoder exclusively through a dynamic import from the fallback path in `AttendanceScanner.tsx`.

Do not statically import its runtime, re-export it through shared modules or prefetch its implementation.

Stop tracks and pending decoding operations at the end of the scanning lifecycle.

Camera failure and decoder failure are distinct states. Decoder fallback requires usable camera frames.

Manual code entry is prohibited.

### Display

Use the existing QR rendering dependency directly with a local canvas.

Keep operator configuration outside presentation.

Suppress unrelated tenant interface elements while preserving authentication, company validation and subscription controls.

Use authoritative remaining validity with conservative monotonic countdown handling.

Discard previous branch responses and clear expired QR content even when refresh fails.

### Dependency and bundle evidence

Pin `"jsqr": "1.4.0"` in `package.json` and resolve the same version in `package-lock.json`.

Verify the installed package metadata, distributed license and lockfile integrity.

Use a production build with local analysis evidence that identifies the decoder module and its emitted chunks.

Confirm absence from all initial application and route bundles, including the scanner route.

Use browser requests to establish that a successful native scan never loads the fallback implementation.

Exercise fallback scanning with unavailable native detection and verify successful local decoding.

Record results in the implementation PR.

## Performance Goals

- At least 95% completion within 10 seconds for each attendance action.
- Thirty independent employee actions using one active challenge.
- Zero invalid transitions in at least 100 repeated and concurrent trials.
- Twenty consecutive automatic rotations per supported duration.
- Zero initial-bundle decoder inclusion.
- Zero camera-failure attendance submissions.

## Constitution Check

| Principle | Design and required proof |
|---|---|
| I. Tenant Isolation | Tenant wrappers, explicit predicates, composite references, standard RLS and two-tenant PGlite tests for all four tables |
| II. Money Correctness | No financial calculations or writes. Verify unchanged financial and HR state. |
| III. Test-Backed Delivery | Tests precede implementation. PGlite for persistence. Local disposable PostgreSQL only for genuine races. All mandatory gates remain. |
| IV. Migration Discipline | PM-assigned M-47, contiguous numbering, newer journal timestamp, applicable snapshot and clean generation. |
| V. Arabic-First, Responsive UI | Existing translations, ui-sdk, Gregorian dates, Latin digits, company preferences and all required viewport combinations. |
| VI. Production and Secret Safety | Dedicated server-only signing material. No production configuration or deployment authorization. |
| VII. Spec-Driven Delivery | One station, dated decisions, test-first tasks and independent HEAVY review under the pipeline. |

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
    ├── personal-history.md
    └── settings.md

package.json
package-lock.json
next.config.ts

drizzle/
├── <PM-number>_salon_qr_attendance.sql
└── meta/
    ├── _journal.json
    └── <PM-number>_snapshot.json

scripts/
└── check-attendance-bundle.mjs

e2e/tests/
└── attendance/
    └── salon-qr-attendance.spec.ts

messages/
├── ar/
│   ├── staff.json
│   ├── settings.json
│   └── nav.json
└── en/
    ├── staff.json
    ├── settings.json
    └── nav.json

src/
├── app/
│   ├── api/
│   │   ├── attendance/
│   │   │   ├── display-token/route.ts
│   │   │   ├── clock/route.ts
│   │   │   └── settings/route.ts
│   │   ├── my/attendance/route.ts
│   │   └── __tests__/
│   │       ├── attendance-access.pglite.test.ts
│   │       ├── attendance-clock.pglite.test.ts
│   │       ├── attendance-clock-out.pglite.test.ts
│   │       ├── attendance-display-token.pglite.test.ts
│   │       ├── attendance-settings.pglite.test.ts
│   │       ├── attendance-replay.pglite.test.ts
│   │       └── attendance-history.pglite.test.ts
│   └── c/[slug]/
│       ├── layout.tsx
│       ├── dashboard/page.tsx
│       ├── settings/role-permissions/page.tsx
│       └── attendance/
│           ├── page.tsx
│           └── display/page.tsx
├── components/attendance/
│   ├── AttendanceScanner.tsx
│   ├── AttendanceStatus.tsx
│   ├── AttendanceDisplay.tsx
│   ├── AttendanceRotationSettings.tsx
│   └── __tests__/
│       ├── AttendanceScanner.test.tsx
│       ├── AttendanceDecoder.test.tsx
│       ├── AttendanceClockOut.test.tsx
│       ├── AttendanceDisplay.test.tsx
│       ├── AttendanceRotationSettings.test.tsx
│       ├── AttendanceRecovery.test.tsx
│       └── AttendanceStatus.test.tsx
├── lib/
│   ├── attendance/
│   │   ├── access.ts
│   │   ├── token.ts
│   │   ├── windows.ts
│   │   ├── clock.ts
│   │   ├── history.ts
│   │   ├── settings.ts
│   │   ├── rate-limit.ts
│   │   ├── diagnostics.ts
│   │   ├── test-support/fixtures.ts
│   │   └── __tests__/
│   │       ├── token.test.ts
│   │       ├── windows.pglite.test.ts
│   │       ├── clock.pglite.test.ts
│   │       ├── clock-out.pglite.test.ts
│   │       ├── clock-concurrency.pg.test.ts
│   │       ├── rate-limit.pglite.test.ts
│   │       ├── attendance-regression.pglite.test.ts
│   │       └── privacy.test.ts
│   ├── auth/
│   │   ├── roles.ts
│   │   └── __tests__/attendance-permission.pglite.test.ts
│   ├── branches/scope-coverage.ts
│   ├── billing/
│   │   ├── delete-tenant.ts
│   │   └── __tests__/delete-tenant-attendance.pglite.test.ts
│   ├── db/
│   │   ├── schema.ts
│   │   └── __tests__/
│   │       ├── attendance-migration.pglite.test.ts
│   │       └── attendance-rls.pglite.test.ts
│   ├── navigation/
│   │   ├── module-sidebar.ts
│   │   └── __tests__/module-sidebar-scope.test.ts
│   └── validation/schemas/attendance.ts
└── __tests__/
    ├── attendance-inventory.test.ts
    └── attendance-bundle.test.ts
```

The PM supplies the migration prefix in merge order. Do not reserve a speculative number.

## Delivery Sequence

1. Validate project conventions, installed documentation and dependency evidence.
2. Write foundational failing tests.
3. Implement schema, isolation, authorization, signing, windows, counters and lifecycle.
4. Implement US1 Clock In with personal-read prerequisites.
5. Implement US2 Clock Out.
6. Implement US3 presentation and configuration.
7. Implement US4 recovery and prove concurrency.
8. Implement US5 personal attendance presentation.
9. Complete production bundle, privacy, regression and responsive verification.
10. Pass targeted and full constitutional gates.
11. Follow the existing independent HEAVY review and merge process.

## Complexity Tracking

| Decision | Reason |
|---|---|
| Separate consumption table | Database uniqueness across Clock In and Clock Out requires a common personal-window resource. |
| Combined configuration and issuance table | Supports inexpensive branch overrides and stable window coordination without another configuration table. |
| Dedicated attendance counter table | Existing platform grants prohibit tenant-role writes to `rate_limit_attempts`. A tenant-owned table preserves isolation without broadening privileges. |
| Deferred decoder dependency | Native QR detection is unavailable in some supported browser environments. |

No constitutional exception is authorized.

The existing tenant deletion trigger issue requires explicit verification. Completion of SC-010 depends on the normal-trigger deletion test passing.

No implementation, migration, deployment or verification execution is claimed by this plan.

