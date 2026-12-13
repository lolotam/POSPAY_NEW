# Implementation Plan: Salon 4.7 — QR Attendance

**Branch**: `feat/salon-4-7`  
**Date**: 2026-12-13  
**Spec**: [spec.md](./spec.md)  
**Station**: 4.7  
**Migration**: M-47 (number assigned by PM)  
**Constitution**: POSPAY_NEW 1.1.1  
**Review tier**: HEAVY

## Summary

Implement authenticated branch QR attendance and a minimal manager correction workflow.

Use PostgreSQL for authoritative time, durable replay protection and concurrency coordination.

Reuse station 1.9 branch scope, station 1.10 idempotency, existing employee eligibility and transactional activity logging.

Keep attendance independent of financial operations and POS assignments.

The PM decision dated 2026-12-13 extends this station with manager correction. The earlier QR-only research remains applicable to employee scanning, signing and decoder behavior. The revised specification, data model and manager contract govern the additional operation and shared transition behavior.

## Binding Decisions

| Area | Decision |
|---|---|
| Personal eligibility | Active existing local user, active employee profile and applicable active membership |
| Display | Fresh `displayAttendanceQr` permission with current branch scope |
| Display defaults | `owner`, `manager`, `hr_manager` |
| Correction authority | Existing `manageEmployees`, freshly evaluated for the authenticated actor, plus station 1.9 branch access |
| Correction subject | Another eligible employee authorized to work at the branch |
| Rotation | Numeric 30, 45 or 60 seconds, default 30 |
| Storage | Tenant default and branch override in one settings table |
| Window transition | Preserve established windows until their original expiry |
| Time | PostgreSQL `clock_timestamp()` after relevant locks |
| Replay | Atomic personal window consumption and station 1.10 |
| Rate limiting | Dedicated tenant-owned attendance counters |
| Rendering | Existing `bwip-js/browser` |
| Decoding | Native QR-capable `BarcodeDetector`, followed by scan-only dynamic `jsqr` fallback |
| Dependency | Exact `jsqr@1.4.0`, Apache-2.0 verification |
| Camera failure | Localized recovery, another supported camera-equipped device and manager assistance |
| Employee-entered codes | Forbidden |
| Correction audit | Await `logActivityTx` inside the attendance transaction |
| Review | HEAVY |

### Implementation choices subject to owner override

- Same effective branch business date, beginning at local midnight.
- Explicit offset-bearing effective instant or database recording time.
- Trimmed reason of 1–500 Unicode code points.
- No manager self-correction.
- Ten correction write attempts per local recorder per tenant per 60 seconds.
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

Implement the attendance-specific identity resolver in `src/lib/attendance/access.ts`.

Resolve a unique existing tenant-local user without account provisioning or linking.

Require active membership where applicable and reject ambiguous account or membership relationships.

Resolve current branch scope from the verified local actor within the operation transaction. Re-evaluate it after any earlier admission-control transaction.

Use `requireFreshPermission` for display, settings and manager authorization, supplying the account identity required for membership verification.

Keep three roles distinct.

| Operation | Authenticated actor | Attendance subject |
|---|---|---|
| Personal QR action | Eligible employee | Same employee |
| Display or configuration | Authorized display operator | None |
| Manager correction | Authorized `manageEmployees` holder | Another eligible employee |

Manager authorization requires the existing HR permission and current branch access. No additional permission or role defaults are introduced.

Use `src/lib/branches/staff.ts` for branch staff eligibility where appropriate. Apply active employee profile and applicable membership checks separately. The generic branch staff helper alone does not establish attendance eligibility.

Reject unresolved scope, ambiguous identity, inactive target, self-correction and inactive or non-salon hierarchy.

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

Apply `Cache-Control: private, no-store` on success, failure and replay.

Personal routes accept neither substitute identity nor correction fields.

### Persistence

| Export | Table | Responsibility |
|---|---|---|
| `attendanceRecords` | `attendance_records` | Open and completed attendance intervals |
| `attendanceWindowConsumptions` | `attendance_window_consumptions` | Immutable endpoint attribution and shared personal-window evidence |
| `attendanceQrSettings` | `attendance_qr_settings` | Configuration and branch-window coordination |
| `attendanceRateLimits` | `attendance_rate_limits` | Atomic tenant-local admission counters |

The existing platform table `rate_limit_attempts` cannot support tenant-context attendance writes under migration `0138`.

Use the fourth table without changing platform grants, privileged connection inventories or tenant exemptions.

Store `source`, `recorded_by`, `reason` and `recorded_at` on each action consumption.

This preserves independent attribution for mixed-source intervals without another attendance table or duplicate attribution on interval rows.

The effective instant is `occurred_at`. The authoritative submission instant is `recorded_at`.

### Issuance and shared window coordination

1. Authenticate and resolve the local operator.
2. Commit the issuance allowance independently.
3. Revalidate identity, permission, scope and active salon eligibility.
4. Establish or read the tenant settings row.
5. Acquire the tenant-default read lock before the branch row lock.
6. Capture authoritative time.
7. Reuse an active established window or establish the next aligned window.
8. Sign the validated payload with the active attendance key.
9. Return the issued duration, authoritative time and branch information.

Concurrent operators share window boundaries.

A settings change cannot reset an active window.

Extract the existing window establishment operation in `src/lib/attendance/windows.ts` so an authorized correction can establish or reuse the same submission window without issuing a token.

The correction cannot change rotation configuration, extend an active window or obtain signing material.

A subsequent display reuses the established window for its remaining validity.

A QR action requires an authenticated challenge matching an established window. A correction requires manager authorization and a reason.

Both consume the same personal uniqueness resource.

### Shared attendance transitions

Implement the common transition logic in `src/lib/attendance/clock.ts`.

Serialize each employee's attendance operations through the existing subject `users` row.

Use a consistent lock order across both sources. Lock multiple participating user rows in deterministic identifier order, then the applicable settings rows and attendance rows.

Revalidate identity, membership, profile, branch scope and applicable permissions inside the attendance transaction.

Use `runIdempotentWrite` with distinct operation scopes.

| Operation | Scope | Header |
|---|---|---|
| Employee QR | `attendance.clock.v1` | Station 1.10 optional-header behavior |
| Manager correction | `attendance.manager-correction.v1` | Required UUID |

A committed replay must pass fresh authorization against persisted branch and interval evidence before disclosure.

For new actions, obtain authoritative time after blocking locks.

Apply the shared state machine.

- Clock In requires no open interval for the subject in the company.
- Clock Out requires the expected open interval belonging to the subject and selected branch.
- Preserve original Clock In evidence.
- Reject effective instants preceding the subject's most recent endpoint.
- Refuse an effective Clock Out earlier than its Clock In.
- Reject an already consumed personal submission window.
- Use database uniqueness and conditional closure predicates as the final concurrent-write protection.

Write the interval and consumption under one transaction.

Complete the applicable retry reservation in that transaction.

Map named database conflicts after rollback.

### Manager correction

Implement correction-specific orchestration in `src/lib/attendance/manager-correction.ts`.

The manager form uses `GET /api/attendance/manager-correction` for authorized branch choices, eligible employees and the selected employee's permitted action.

Return the expected open interval identifier only when authorized for that employee and branch.

The write accepts a validated subject, branch, explicit action, trimmed mandatory reason, optional effective instant and the expected interval ID for Clock Out.

Capture `recordedAt` from PostgreSQL after the applicable locks.

Resolve the effective timezone independently using the validated branch timezone, tenant timezone and `Asia/Kuwait` fallback.

Use the submitted `occurredAt` or `recordedAt`.

Require:

```text
localDate(occurredAt, effectiveTimezone)
  = localDate(recordedAt, effectiveTimezone)

occurredAt <= recordedAt
```

Compare absolute instants for ordering. Avoid subtracting a fixed 24-hour duration or trusting a device-derived date.

Persist the effective endpoint and the manager's recording instant independently.

Use the coordinated submission window containing `recordedAt`. Never fabricate QR signing evidence for a manual action.

After the interval and consumption are written, await `logActivityTx` from `src/lib/utils/activity-log.ts` using the same transaction handle.

Use existing supported activity actions.

| Attendance action | Activity action |
|---|---|
| `clock_in` | `create` |
| `clock_out` | `update` |

Use `entityType: 'attendance_record'`, the interval ID as `entityId` and the authenticated manager's local ID as `userId`.

Include the subject, branch, endpoint action, source, reason, effective instant and recording instant in structured audit metadata.

Never use best-effort `logActivity` for correction auditing.

Audit failure aborts the attendance transaction. A successful replay bypasses the mutation and audit callback.

### Personal status

Provide the complete personal-read contract during US1 to support branch selection and expected interval identification.

US5 completes the dedicated status interface and visibility scenarios.

Return current personal status and the latest authorized endpoint from either source.

Protect the tenant-wide personal open-state check through explicit tenant and user predicates.

Keep manager-only metadata out of the personal response.

### Scanner

Use a client-only scanner component.

Request camera access after explicit action and branch confirmation.

Prefer supported native QR detection.

Load the decoder exclusively through a dynamic import from the fallback path in `AttendanceScanner.tsx`.

Do not statically import its runtime, re-export it through shared modules or prefetch its implementation.

Stop tracks and pending decoding operations at the end of the scanning lifecycle.

Camera failure and decoder failure are distinct states. Decoder fallback requires usable camera frames.

Camera denial and camera unavailability provide retry, status refresh, suitable-device guidance and an explicit instruction to ask a manager to record attendance.

No employee-entered code, pasted challenge, image upload or automatic correction request is available.

### Display

Use the existing QR rendering dependency directly with a local canvas.

Keep operator configuration outside presentation.

Suppress unrelated tenant interface elements while preserving authentication, company validation and subscription controls.

Use authoritative remaining validity with conservative monotonic countdown handling.

Discard previous branch responses and clear expired QR content even when refresh fails.

### Manager interface

Provide `/c/[slug]/attendance/manager-correction`.

Make it independently accessible to authorized managers, including managers without employee profiles.

Use ui-sdk controls and existing formatting and translation facilities.

Provide:

- Scoped branch selection.
- Eligible employee selection.
- Explicit permitted action.
- Expected open interval binding for Clock Out.
- Mandatory reason with validation and length feedback.
- Effective time defaulting to server now.
- Branch timezone identification and calendar-bound validation.
- Confirmation showing employee, branch, action and effective time.
- Volatile idempotency key and identical retry after uncertain submission.
- Refresh after success or authorization changes.

For an explicitly selected local time, resolve the corresponding offset-bearing instant in the branch timezone. Reject nonexistent local times and require an explicit offset choice when a local time is ambiguous.

Clear selected employee and interval data when the branch changes. Discard stale selection responses.

Never expose correction controls in the scanner or active QR presentation.

### Dependency and bundle evidence

Pin `"jsqr": "1.4.0"` in `package.json` and resolve the same version in `package-lock.json`.

Verify installed package metadata, distributed license and lockfile integrity.

Use a production build with local analysis evidence that identifies the decoder module and emitted chunks.

Confirm absence from all initial application and route bundles, including the scanner and manager correction routes.

Use browser requests to establish that a successful native scan and ordinary manager correction never load the fallback implementation.

Exercise fallback scanning with unavailable native detection and verify successful local decoding.

Record results in the implementation PR.

## Performance and Acceptance Goals

- At least 95% completion within 10 seconds for each QR attendance action.
- Thirty independent employee actions using one active challenge.
- Zero invalid transitions in at least 100 repeated and concurrent trials.
- Zero invalid transitions in at least 50 additional mixed-source or competing-manager race trials.
- Twenty consecutive automatic rotations per supported duration.
- Zero initial-bundle decoder inclusion.
- Zero employee camera-failure attendance submissions.
- Exactly one transactional activity-log entry per committed manual endpoint.
- Zero attendance effects following an injected audit failure.

## Constitution Check

| Principle | Design and required proof |
|---|---|
| I. Tenant Isolation | Tenant wrappers, explicit predicates, composite subject and recorder references, standard RLS and two-tenant PGlite tests for all tables and correction operations |
| II. Money Correctness | No financial calculations or writes. Verify unchanged financial and HR state for both sources. |
| III. Test-Backed Delivery | Tests precede implementation. PGlite for persistence. Disposable local PostgreSQL only for genuine races. All mandatory gates remain. |
| IV. Migration Discipline | PM-assigned M-47, contiguous numbering, newer journal timestamp, applicable snapshot and clean generation. |
| V. Arabic-First, Responsive UI | Existing translations, ui-sdk, Gregorian dates, Latin digits, company preferences and all required viewport combinations. |
| VI. Production and Secret Safety | Dedicated server-only signing material and sanitized diagnostics. No production configuration or deployment authorization. |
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
    ├── manager-correction.md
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

e2e/tests/attendance/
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
│   │   │   ├── manager-correction/route.ts
│   │   │   └── settings/route.ts
│   │   ├── my/attendance/route.ts
│   │   └── __tests__/
│   │       ├── attendance-access.pglite.test.ts
│   │       ├── attendance-clock.pglite.test.ts
│   │       ├── attendance-clock-out.pglite.test.ts
│   │       ├── attendance-display-token.pglite.test.ts
│   │       ├── attendance-settings.pglite.test.ts
│   │       ├── attendance-replay.pglite.test.ts
│   │       ├── attendance-manager-correction.pglite.test.ts
│   │       └── attendance-history.pglite.test.ts
│   └── c/[slug]/
│       ├── layout.tsx
│       ├── dashboard/page.tsx
│       ├── settings/role-permissions/page.tsx
│       └── attendance/
│           ├── page.tsx
│           ├── display/page.tsx
│           └── manager-correction/page.tsx
├── components/attendance/
│   ├── AttendanceScanner.tsx
│   ├── AttendanceStatus.tsx
│   ├── AttendanceDisplay.tsx
│   ├── AttendanceRotationSettings.tsx
│   ├── AttendanceManagerCorrection.tsx
│   └── __tests__/
│       ├── AttendanceScanner.test.tsx
│       ├── AttendanceDecoder.test.tsx
│       ├── AttendanceClockOut.test.tsx
│       ├── AttendanceDisplay.test.tsx
│       ├── AttendanceRotationSettings.test.tsx
│       ├── AttendanceRecovery.test.tsx
│       ├── AttendanceManagerCorrection.test.tsx
│       └── AttendanceStatus.test.tsx
├── lib/
│   ├── attendance/
│   │   ├── access.ts
│   │   ├── token.ts
│   │   ├── windows.ts
│   │   ├── clock.ts
│   │   ├── history.ts
│   │   ├── settings.ts
│   │   ├── manager-correction.ts
│   │   ├── rate-limit.ts
│   │   ├── diagnostics.ts
│   │   ├── test-support/fixtures.ts
│   │   └── __tests__/
│   │       ├── token.test.ts
│   │       ├── windows.pglite.test.ts
│   │       ├── clock.pglite.test.ts
│   │       ├── clock-out.pglite.test.ts
│   │       ├── manager-correction.pglite.test.ts
│   │       ├── clock-concurrency.pg.test.ts
│   │       ├── rate-limit.pglite.test.ts
│   │       ├── attendance-regression.pglite.test.ts
│   │       └── privacy.test.ts
│   ├── auth/
│   │   ├── roles.ts
│   │   └── __tests__/attendance-permission.pglite.test.ts
│   ├── branches/
│   │   ├── scope-coverage.ts
│   │   └── staff.ts
│   ├── utils/activity-log.ts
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

The PM supplies the migration prefix in merge order.

## Delivery Sequence

1. Validate project conventions, installed documentation and dependency evidence.
2. Write foundational failing tests, including source attribution and shared-window constraints.
3. Implement schema, isolation, authorization, signing, windows, counters and lifecycle.
4. Implement US1 Clock In with personal-read prerequisites and camera assistance.
5. Implement US2 Clock Out.
6. Implement US3 presentation and configuration.
7. Implement US4 recovery and prove concurrency.
8. Implement US5 personal attendance presentation.
9. Implement US6 manager correction with transactional audit and mixed-source races.
10. Complete production bundle, privacy, regression and responsive verification.
11. Pass targeted and full constitutional gates.
12. Follow the existing independent HEAVY review and merge process.

## Complexity Tracking

| Decision | Reason |
|---|---|
| Separate consumption table | Database uniqueness across both actions and sources requires a common personal-window resource. |
| Per-endpoint attribution | A QR start and manager-recorded end must retain independent evidence. |
| Combined configuration and coordination table | Supports branch overrides and stable windows without another configuration table. |
| Dedicated attendance counter table | Existing platform grants prohibit tenant-role writes to `rate_limit_attempts`. |
| Dedicated correction route | Separates privileged subject selection from employee-controlled scanning. |
| Deferred decoder dependency | Native QR detection is unavailable in some supported browsers. |

No constitutional exception is authorized.

The existing tenant deletion trigger issue requires explicit verification. Completion of SC-010 depends on the normal-trigger deletion test passing.

No implementation, migration, deployment or verification execution is claimed by this plan.

